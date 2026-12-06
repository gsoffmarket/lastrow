import { randomBytes, timingSafeEqual } from 'node:crypto'
import cookie from '@fastify/cookie'
import rateLimit from '@fastify/rate-limit'
import swagger from '@fastify/swagger'
import { HBAR } from '@lastrow/core/amount'
import {
  applyCorrections,
  changesCsv,
  type Decision,
  koinlyCsv,
  unresolvedCsv,
} from '@lastrow/core/report'
import {
  COLUMNS,
  detectColumns,
  MAX_FILE_BYTES,
  readStatement,
  readTable,
  StatementError,
  valuesIn,
} from '@lastrow/core/statement'
import { encodePaymentRequiredHeader, encodePaymentResponseHeader } from '@x402/core/http'
import Fastify, { type FastifyRequest } from 'fastify'
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod'
import { z } from 'zod'
import { config } from './config.ts'
import { readEconomy } from './economy.ts'
import { buildLedger, type Job, sha256, storedReader } from './ledger.ts'
import { fetchMirror, MirrorError, parseAccountId, parseToken, parseTokens } from './mirror.ts'
import { refundablePayments, requestRefund, useCode } from './operator.ts'
import {
  challengeFor,
  claimEthereumPayment,
  FacilitatorUnavailable,
  openPayment,
  PaymentRejected,
  receiverAddressOf,
  recognizeRevenue,
  submitPayment,
} from './payments.ts'
import { connect, migrate } from './postgres.ts'
import { readStatus } from './status.ts'
import { answerChallenge, createChallenge } from './wallet.ts'

const SESSION_COOKIE = '__Host-session'
const PERIOD_DAYS_MAX = 366
const ACCOUNTS_MAX = 10
const PAGE_SIZE_MAX = 100
// The Mirror Node trails consensus by seconds, so a period must end safely in the past.
const SETTLE_MS = 5 * 60_000

/** ApiError is an expected refusal with a stable code for clients and a message for people. */
class ApiError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

const paymentServiceDown = () =>
  new ApiError(503, 'PROVIDER_UNAVAILABLE', 'The payment service did not answer. Try again.')
const notStartable = () =>
  new ApiError(409, 'CONFLICT', 'Confirm the column mapping before starting, and start only once.')
const notFound = () => new ApiError(404, 'NOT_FOUND', 'We could not find this repair.')
const tokenHash = (token: string) => Buffer.from(sha256(token), 'hex')

const sql = connect(config.DATABASE_URL)
await migrate(sql)

const app = Fastify({
  logger: { redact: ['req.headers.cookie', 'req.headers.authorization'] },
  bodyLimit: 1024 * 1024,
  // The website forwards requests from a private address. Without this, all visitors share one rate limit.
  trustProxy: 'loopback, uniquelocal',
}).withTypeProvider<ZodTypeProvider>()
app.setValidatorCompiler(validatorCompiler)
app.setSerializerCompiler(serializerCompiler)
await app.register(cookie)
await app.register(rateLimit, { max: 120, timeWindow: '1 minute', keyGenerator: clientOf })
await app.register(swagger, {
  openapi: { info: { title: 'LastRow API', version: '1' } },
  transform: jsonSchemaTransform,
})
app.addContentTypeParser(
  'text/csv',
  { parseAs: 'buffer', bodyLimit: MAX_FILE_BYTES },
  (_request, body, done) => done(null, body),
)

app.setErrorHandler((failure: Error & { statusCode?: number }, request, reply) => {
  const error = failure instanceof FacilitatorUnavailable ? paymentServiceDown() : failure
  const status = error instanceof ApiError ? error.status : (error.statusCode ?? 500)
  if (status >= 500) request.log.error(failure)
  // Only a deliberate refusal may explain itself. Anything else could leak internals.
  const isPublic = error instanceof ApiError || status < 500
  const fallback = status === 429 ? 'RATE_LIMITED' : status < 500 ? 'INVALID' : 'INTERNAL'
  return reply.status(status).send({
    error: {
      code: error instanceof ApiError ? error.code : fallback,
      message: isPublic ? error.message : 'Something went wrong. Try again.',
      requestId: request.id,
    },
  })
})

/** clientOf is the visitor's address. Only the website, which knows the secret, may name another one. */
function clientOf(request: FastifyRequest): string {
  const expected = Buffer.from(config.PROXY_SECRET ?? '')
  const given = Buffer.from(String(request.headers['x-proxy-secret'] ?? ''))
  const isWebsite =
    expected.length > 0 && given.length === expected.length && timingSafeEqual(given, expected)
  return (isWebsite && String(request.headers['x-client-address'] ?? '')) || request.ip
}

/** userOf accepts a browser session or an API key. Agents use keys; keys cannot manage other keys. */
async function userOf(request: FastifyRequest): Promise<string> {
  const key = /^Bearer (lr_\S{1,100})$/.exec(request.headers.authorization ?? '')?.[1]
  if (key) {
    const [owner] = await sql`
      update api_keys set last_used_at = now() where token_hash = ${tokenHash(key)} returning user_id`
    if (owner) return owner.user_id
  }
  return sessionUserOf(request)
}

async function sessionUserOf(request: FastifyRequest): Promise<string> {
  const userId = await findSessionUser(request)
  if (!userId) throw new ApiError(401, 'SIGN_IN_REQUIRED', 'Sign in to continue.')
  return userId
}

async function findSessionUser(request: FastifyRequest): Promise<string | null> {
  const token = request.cookies[SESSION_COOKIE]
  if (!token) return null
  const [session] = await sql`
    update sessions set last_seen_at = now()
    where token_hash = ${tokenHash(token)}
      and last_seen_at > now() - interval '7 days' and created_at > now() - interval '30 days'
    returning user_id`
  return session?.user_id ?? null
}

/** jobOf loads a job only for its owner. A foreign job looks the same as one that does not exist. */
async function jobOf(request: FastifyRequest, id: string) {
  const userId = await userOf(request)
  const [job] = await sql<(Job & { status: string })[]>`
    select id, network, accounts, starts_at, ends_at, file, mapping, status
    from jobs where id = ${id} and user_id = ${userId}`
  if (!job) throw notFound()
  return job
}

app.get('/health', async () => {
  await sql`select 1`
  return { ok: true }
})
app.get('/v1/openapi.json', async () => app.swagger())

const PUBLIC_TTL_MS = 60_000

/** cached shares one answer for a minute, so public pages cannot flood the services they read. */
function cached<T>(read: () => Promise<T>): () => Promise<T> {
  let latest: { at: number; value: Promise<T> } | undefined
  return () => {
    if (!latest || performance.now() - latest.at > PUBLIC_TTL_MS) {
      const value = read()
      latest = { at: performance.now(), value }
      // A failed read must not be remembered for the whole minute.
      value.catch(() => {
        latest = undefined
      })
    }
    return latest.value
  }
}
const economy = cached(() => readEconomy(sql))
const status = cached(() => readStatus(sql))

app.get(
  '/v1/agent',
  { schema: { description: 'The agent, its identity and its books' } },
  async () => {
    const value = await economy()
    if (!value) throw new ApiError(404, 'NOT_FOUND', 'This server has no paying agent.')
    return value
  },
)
app.get('/v1/status', () => status())

/** operatorOf admits a listed person whose authenticator code was accepted in the last few minutes. */
async function operatorOf(request: FastifyRequest): Promise<string> {
  const userId = await sessionUserOf(request)
  const [operator] = await sql`
    select u.address from sessions s join users u on u.id = s.user_id
    where s.token_hash = ${tokenHash(request.cookies[SESSION_COOKIE] ?? '')} and u.id = ${userId}
      and s.operator_until > now()`
  if (!operator || !config.operator?.OPERATOR_ADDRESSES.includes(operator.address)) {
    throw new ApiError(403, 'CODE_REQUIRED', 'Enter your authenticator code.')
  }
  return operator.address
}
const log = (address: string, action: string) =>
  sql`insert into operator_log ${sql({ address, action })}`

app.post(
  '/v1/operator/session',
  {
    schema: { body: z.strictObject({ code: z.string().regex(/^\d{6}$/) }) },
    config: { rateLimit: { max: 5, timeWindow: '5 minutes' } },
  },
  async (request, reply) => {
    const userId = await sessionUserOf(request)
    const [user] = await sql`select address from users where id = ${userId}`
    const { operator } = config
    const isAllowed =
      operator?.OPERATOR_ADDRESSES.includes(user?.address) &&
      (await useCode(sql, operator.OPERATOR_SECRET, request.body.code))
    if (!isAllowed) throw new ApiError(403, 'FORBIDDEN', 'That code is not valid for your account.')
    await sql`
      update sessions set operator_until = now() + interval '15 minutes'
      where token_hash = ${tokenHash(request.cookies[SESSION_COOKIE] ?? '')}`
    await log(user?.address, 'signed in')
    return reply.status(204).send()
  },
)

app.get('/v1/operator', async (request) => {
  await operatorOf(request)
  const [payments, pauses, spends, history] = await Promise.all([
    refundablePayments(sql),
    sql`select scope from pauses`,
    sql`
      select id, kind, status, reason, payee, tinybars, created_at from spends
      order by created_at desc limit 20`,
    sql`select id, at, address, action from operator_log order by id desc limit 20`,
  ])
  return { payments, pauses: pauses.map(({ scope }) => scope), spends, history }
})

app.put(
  '/v1/operator/pauses/:scope',
  {
    schema: {
      params: z.strictObject({ scope: z.enum(['intake', 'purchases']) }),
      body: z.strictObject({ isPaused: z.boolean() }),
    },
  },
  async (request, reply) => {
    const address = await operatorOf(request)
    const { scope } = request.params
    if (request.body.isPaused)
      await sql`insert into pauses ${sql({ scope })} on conflict do nothing`
    else await sql`delete from pauses where scope = ${scope}`
    await log(address, `${request.body.isPaused ? 'paused' : 'resumed'} ${scope}`)
    return reply.status(204).send()
  },
)

app.post(
  '/v1/operator/refunds',
  { schema: { body: z.strictObject({ paymentId: z.uuid() }) } },
  async (request, reply) => {
    const address = await operatorOf(request)
    const { paymentId } = request.body
    if (!(await requestRefund(sql, paymentId))) {
      throw new ApiError(409, 'CONFLICT', 'This payment cannot be refunded, or already was.')
    }
    await log(address, `refunded payment ${paymentId}`)
    return reply.status(202).send()
  },
)

app.post(
  '/v1/sign-in-challenges',
  {
    schema: { body: z.strictObject({ address: z.string().regex(/^0x[0-9a-fA-F]{40}$/) }) },
    config: { rateLimit: { max: 20, timeWindow: '10 minutes' } },
  },
  async (request, reply) => {
    const challenge = await createChallenge(sql, request.body.address.toLowerCase(), config.APP_URL)
    return reply.status(201).send(challenge)
  },
)

app.post(
  '/v1/session',
  {
    schema: {
      body: z.strictObject({
        challengeId: z.uuid(),
        signature: z.string().regex(/^0x[0-9a-fA-F]{130}$/),
      }),
    },
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
  },
  async (request, reply) => {
    const { challengeId, signature } = request.body
    const address = await answerChallenge(sql, challengeId, signature)
    if (!address) {
      throw new ApiError(401, 'SIGNATURE_REJECTED', 'That signature did not work. Try again.')
    }
    const session = randomBytes(32).toString('base64url')
    await sql.begin(async (tx) => {
      const [user] = await tx`
        insert into users ${tx({ address })}
        on conflict (address) do update set address = excluded.address returning id`
      await tx`insert into sessions ${tx({ token_hash: tokenHash(session), user_id: user?.id })}`
    })
    return reply
      .setCookie(SESSION_COOKIE, session, {
        path: '/',
        secure: true,
        httpOnly: true,
        sameSite: 'lax',
        maxAge: 30 * 86_400,
      })
      .status(204)
      .send()
  },
)

// Public pages ask this on every visit, so being signed out is an answer here and not an error.
app.get('/v1/session', async (request) => {
  const userId = await findSessionUser(request)
  if (!userId) return { address: null }
  const [user] = await sql`select address from users where id = ${userId}`
  return { address: user?.address ?? null }
})

app.delete('/v1/session', async (request, reply) => {
  const token = request.cookies[SESSION_COOKIE]
  if (token) await sql`delete from sessions where token_hash = ${tokenHash(token)}`
  return reply.clearCookie(SESSION_COOKIE, { path: '/', secure: true }).status(204).send()
})

app.get('/v1/account', async (request, reply) => {
  const userId = await sessionUserOf(request)
  const [user] = await sql`select address, created_at from users where id = ${userId}`
  const jobs = await sql`
    select id, network, accounts, starts_at, ends_at, file_name, file_sha256, mapping, status,
      result, created_at from jobs where user_id = ${userId} order by id`
  return reply
    .header('content-disposition', 'attachment; filename="lastrow-account.json"')
    .send({ ...user, jobs })
})

app.delete('/v1/account', async (request, reply) => {
  const userId = await sessionUserOf(request)
  await sql`delete from users where id = ${userId}`
  return reply.clearCookie(SESSION_COOKIE, { path: '/', secure: true }).status(204).send()
})

app.get('/v1/keys', async (request) => {
  const userId = await sessionUserOf(request)
  return sql`
    select id, created_at, last_used_at from api_keys where user_id = ${userId} order by id desc`
})

app.post('/v1/keys', async (request, reply) => {
  const userId = await sessionUserOf(request)
  const key = `lr_${randomBytes(32).toString('base64url')}`
  await sql`insert into api_keys ${sql({ user_id: userId, token_hash: tokenHash(key) })}`
  return reply.status(201).send({ key })
})

app.delete(
  '/v1/keys/:id',
  { schema: { params: z.strictObject({ id: z.uuid() }) } },
  async (request, reply) => {
    const userId = await sessionUserOf(request)
    await sql`delete from api_keys where id = ${request.params.id} and user_id = ${userId}`
    return reply.status(204).send()
  },
)

app.post(
  '/v1/jobs',
  {
    bodyLimit: MAX_FILE_BYTES,
    schema: {
      description: 'Creates a draft repair. The request body is the CSV file itself.',
      consumes: ['text/csv'],
      querystring: z.strictObject({
        network: z.enum(['mainnet', 'testnet']),
        account: z
          .string()
          .max(500)
          .transform((list) => [...new Set(list.split(',').map((account) => account.trim()))])
          .pipe(z.array(z.string().regex(/^(0\.0\.\d{1,12}|0x[0-9a-fA-F]{40})$/)).max(ACCOUNTS_MAX))
          .describe('One to ten account IDs or EVM addresses, separated by commas'),
        from: z.iso.datetime(),
        to: z.iso.datetime(),
        fileName: z.string().min(1).max(200),
      }),
    },
  },
  async (request, reply) => {
    const userId = await userOf(request)
    const { network, account, fileName } = request.query
    const [from, to] = [new Date(request.query.from), new Date(request.query.to)]
    const days = (to.getTime() - from.getTime()) / 86_400_000
    if (days <= 0 || days > PERIOD_DAYS_MAX) {
      throw new ApiError(
        422,
        'SCOPE_LIMIT',
        `The last day must not be before the first, and the period can be up to ${PERIOD_DAYS_MAX} days.`,
      )
    }
    if (to.getTime() > Date.now() - SETTLE_MS) {
      throw new ApiError(
        422,
        'SCOPE_LIMIT',
        'This period is not over yet. Choose yesterday or earlier as the last day.',
      )
    }
    if (!Buffer.isBuffer(request.body)) {
      throw new ApiError(415, 'INVALID_CSV', 'Send the file as text/csv.')
    }
    try {
      const { records } = readTable(request.body)
      if (records.length === 0) throw new StatementError('The file has column names but no rows.')
    } catch (error) {
      if (error instanceof StatementError) throw new ApiError(422, 'INVALID_CSV', error.message)
      throw error
    }
    const accounts = await Promise.all(
      account.map((id) =>
        fetchMirror(network, `/api/v1/accounts/${id}?transactions=false`)
          .then(parseAccountId)
          .catch((error) => {
            if (!(error instanceof MirrorError) || error.status >= 500) throw error
            throw new ApiError(422, 'UNKNOWN_ACCOUNT', `Hedera ${network} has no account ${id}.`)
          }),
      ),
    )
    const [job] = await sql`
      insert into jobs ${sql({
        user_id: userId,
        network,
        accounts: [...new Set(accounts)],
        starts_at: from,
        ends_at: to,
        file_name: fileName,
        file: request.body,
        file_sha256: sha256(request.body),
      })} returning id`
    return reply.status(201).send({ id: job?.id })
  },
)

app.get(
  '/v1/jobs',
  {
    schema: {
      querystring: z.strictObject({
        before: z.uuid().optional(),
        search: z.string().max(200).default(''),
        status: z.string().max(40).default(''),
        since: z.union([z.literal(''), z.iso.date()]).default(''),
      }),
    },
  },
  async (request) => {
    const userId = await userOf(request)
    const { before, search, status, since } = request.query
    const jobs = await sql`
      select id, network, accounts, starts_at, ends_at, file_name, status, created_at
      from jobs where user_id = ${userId} ${before ? sql`and id < ${before}` : sql``}
        ${search ? sql`and strpos(lower(file_name || ' ' || array_to_string(accounts, ' ')), ${search.toLowerCase()}) > 0` : sql``}
        ${status ? sql`and status = ${status}` : sql``}
        ${since ? sql`and created_at >= ${since}::date` : sql``}
      order by id desc limit 25`
    return { jobs, next: jobs.length === 25 ? jobs.at(-1)?.id : null }
  },
)

const jobParams = z.strictObject({ id: z.uuid() })

app.get('/v1/jobs/:id', { schema: { params: jobParams } }, async (request) => {
  const { id } = await jobOf(request, request.params.id)
  const [job] = await sql`
    select id, network, accounts, starts_at, ends_at, file_name, file_sha256, mapping, status,
      error, result, created_at from jobs where id = ${id}`
  const events = await sql`
    select id, at, code, counts from job_events where job_id = ${id} order by id desc limit 20`
  const reports = await sql`
    select version, min(created_at) as created_at, array_agg(name order by name) as files
    from report_files where job_id = ${id} group by version order by version desc limit 20`
  const [payment] = await sql`
    select p.network, p.pay_to, p.tinybars, p.memo, p.status, p.transaction_id,
      s.status as refund, s.transaction_id as refund_id
    from payments p left join spends s on s.payment_id = p.id where p.job_id = ${id}`
  if (!payment) return { ...job, events, reports, payment: null }
  // Only an open payment needs the address, and a Mirror Node outage must not hide the job.
  const payToAddress =
    payment.status === 'awaiting'
      ? await receiverAddressOf(payment.network, payment.pay_to).catch(() => null)
      : null
  return { ...job, events, reports, payment: { ...payment, pay_to_address: payToAddress } }
})

app.delete('/v1/jobs/:id', { schema: { params: jobParams } }, async (request, reply) => {
  const { id } = await jobOf(request, request.params.id)
  await sql`delete from jobs where id = ${id}`
  return reply.status(204).send()
})

const namedColumns = z.strictObject({
  sentCurrency: z.string().max(200).optional(),
  receivedCurrency: z.string().max(200).optional(),
  feeCurrency: z.string().max(200).optional(),
  account: z.string().max(200).optional(),
})
const previewSchema = { params: jobParams, querystring: namedColumns }

app.get('/v1/jobs/:id/preview', { schema: previewSchema }, async (request) => {
  const job = await jobOf(request, request.params.id)
  const table = readTable(job.file)
  const columns = { ...detectColumns(table.header), ...request.query }
  const tokens = await Promise.all(
    job.accounts.map((account) =>
      fetchMirror(job.network, `/api/v1/tokens?account.id=${account}&limit=${PAGE_SIZE_MAX}`),
    ),
  )
  return {
    header: table.header,
    rowCount: table.records.length,
    rows: table.records.slice(0, 5),
    columns,
    labels: valuesIn(table, [columns.sentCurrency, columns.receivedCurrency, columns.feeCurrency]),
    tokens: [...new Map(tokens.flatMap(parseTokens).map((token) => [token.id, token])).values()],
    accounts: job.accounts,
    accountLabels: valuesIn(table, [columns.account]).slice(0, PAGE_SIZE_MAX),
  }
})

const mappingBody = z.strictObject({
  columns: z.partialRecord(z.enum(COLUMNS), z.string().max(200)),
  timezone: z.string().refine((zone) => {
    try {
      return Boolean(new Intl.DateTimeFormat('en', { timeZone: zone }))
    } catch {
      return false
    }
  }, 'unknown timezone'),
  dateOrder: z.enum(['ymd', 'dmy', 'mdy']),
  decimalSeparator: z.enum(['.', ',']),
  feeIncluded: z.boolean(),
  assets: z
    .array(
      z.strictObject({
        label: z.string().min(1).max(100),
        id: z.union([z.literal(HBAR), z.string().regex(/^0\.0\.\d{1,12}$/)]),
      }),
    )
    .max(100),
  accounts: z
    .array(z.strictObject({ label: z.string().max(200), id: z.string().max(40) }))
    .max(PAGE_SIZE_MAX)
    .default([]),
})

app.put(
  '/v1/jobs/:id/mapping',
  { schema: { params: jobParams, body: mappingBody } },
  async (request) => {
    const job = await jobOf(request, request.params.id)
    if (job.status !== 'draft') {
      throw new ApiError(409, 'CONFLICT', 'This repair has already started.')
    }
    // Decimals come from the network: a wrong value would silently scale every amount.
    const assets = await Promise.all(
      request.body.assets.map(async ({ label, id }) => {
        if (id === HBAR) return { label, id, decimals: 8 }
        const token = parseToken(await fetchMirror(job.network, `/api/v1/tokens/${id}`))
        return { label, id, decimals: token.decimals }
      }),
    )
    const isNamed = Boolean(request.body.columns.account)
    if (!isNamed && job.accounts.length > 1) {
      throw new ApiError(422, 'MAPPING_REQUIRED', 'Choose the column that names the account.')
    }
    const accounts = isNamed
      ? request.body.accounts
      : [{ label: '', id: job.accounts[0] as string }]
    if (accounts.some(({ id }) => !job.accounts.includes(id))) {
      throw new ApiError(
        422,
        'UNKNOWN_ACCOUNT',
        'Match each name to one of the accounts of this job.',
      )
    }
    const mapping = { ...request.body, assets, accounts }
    const { rows, invalid } = readStatement(readTable(job.file), mapping)
    await sql`update jobs set mapping = ${sql.json(mapping)} where id = ${job.id} and status = 'draft'`
    return { readableRows: rows.length, invalidRows: invalid.length, invalid: invalid.slice(0, 20) }
  },
)

app.post(
  '/v1/jobs/:id/start',
  {
    schema: {
      description:
        'Starts a repair. Answers 402 with x402 terms until a payment is signed, when payments are on.',
      params: jobParams,
    },
    config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
  },
  async (request, reply) => {
    const { id } = await jobOf(request, request.params.id)
    if (!config.payments) {
      const started = await sql`
        update jobs set status = 'queued'
        where id = ${id} and status = 'draft' and mapping is not null`
      if (started.count === 0) throw notStartable()
      return reply.status(202).send()
    }
    const paused = await sql`select 1 from pauses where scope = 'intake'`
    if (paused.length > 0) {
      throw new ApiError(503, 'SERVICE_PAUSED', 'New paid jobs are paused. Try again later.')
    }
    const payment = await openPayment(sql, id)
    if (!payment) throw notStartable()
    const header = request.headers['payment-signature']
    if (typeof header !== 'string') {
      const challenge = await challengeFor(payment, `${config.APP_URL}/v1/jobs/${id}/start`)
      return reply
        .status(402)
        .header('payment-required', encodePaymentRequiredHeader(challenge))
        .send(challenge)
    }
    const settlement = await submitPayment(sql, payment, header).catch((error) => {
      if (!(error instanceof PaymentRejected)) throw error
      throw new ApiError(422, 'PAYMENT_REJECTED', `${error.message}. No charge was made.`)
    })
    if (settlement) reply.header('payment-response', encodePaymentResponseHeader(settlement))
    return reply.status(202).send()
  },
)

app.post(
  '/v1/jobs/:id/payment/transaction',
  {
    schema: {
      description: 'Names a transfer sent from MetaMask on Hedera, which cannot carry a memo.',
      params: jobParams,
      body: z.strictObject({ hash: z.string().regex(/^0x[0-9a-fA-F]{64}$/) }),
    },
  },
  async (request, reply) => {
    const { id } = await jobOf(request, request.params.id)
    const [owner] = await sql`
      select u.address from jobs j join users u on u.id = j.user_id where j.id = ${id}`
    const outcome = await claimEthereumPayment(
      sql,
      id,
      request.body.hash.toLowerCase(),
      owner?.address,
    )
    if (outcome === 'pending') {
      throw new ApiError(409, 'NOT_RECORDED_YET', 'The ledger has not recorded this payment yet.')
    }
    if (outcome === 'refused') {
      throw new ApiError(
        422,
        'PAYMENT_NOT_ACCEPTED',
        'This transfer was not sent from your signed-in wallet to LastRow, or it already paid a job.',
      )
    }
    return reply.status(202).send()
  },
)

app.post('/v1/jobs/:id/cancel', { schema: { params: jobParams } }, async (request, reply) => {
  const { id } = await jobOf(request, request.params.id)
  // A payment being submitted has to settle first. Money that arrives later is listed for refund.
  const cancelled = await sql`
    update jobs set status = 'cancelled', lease_until = null
    where id = ${id} and status in ('awaiting_payment', 'queued', 'running')
      and not exists (select 1 from payments where job_id = ${id} and status = 'submitting')`
  if (cancelled.count === 0) {
    throw new ApiError(409, 'CONFLICT', 'This repair cannot be cancelled right now.')
  }
  return reply.status(204).send()
})

app.get(
  '/v1/jobs/:id/findings',
  {
    schema: {
      params: jobParams,
      querystring: z.strictObject({
        after: z.coerce.number().int().min(-1).default(-1),
        type: z.string().max(40).optional(),
      }),
    },
  },
  async (request) => {
    const { id } = await jobOf(request, request.params.id)
    const { after, type } = request.query
    const findings = await sql`
      select position, finding, suggestion, (
        select decision from decisions d
        where d.job_id = f.job_id and d.finding_id = f.id order by d.id desc limit 1
      ) as decision
      from findings f where job_id = ${id} and position > ${after}
        ${type ? sql`and finding->>'type' = ${type}` : sql``}
      order by position limit ${PAGE_SIZE_MAX}`
    const counts = await sql`
      select finding->>'type' as type, count(*)::int from findings
      where job_id = ${id} group by 1 order by 1`
    const next = findings.length === PAGE_SIZE_MAX ? findings.at(-1)?.position : null
    return { findings, counts, next }
  },
)

app.post(
  '/v1/jobs/:id/decisions',
  {
    schema: {
      params: jobParams,
      body: z.strictObject({
        findingIds: z.array(z.string()).min(1).max(PAGE_SIZE_MAX),
        decision: z.enum(['accept', 'keep_original']),
      }),
    },
  },
  async (request, reply) => {
    const { id } = await jobOf(request, request.params.id)
    const { findingIds, decision } = request.body
    const saved = await sql`
      insert into decisions (job_id, finding_id, decision)
      select job_id, id, ${decision} from findings
      where job_id = ${id} and id in ${sql(findingIds)}
        and (${decision} = 'keep_original' or finding->'correction' <> 'null')`
    if (saved.count !== findingIds.length) {
      throw new ApiError(422, 'UNSUPPORTED', 'Some of these records have no correction to accept.')
    }
    return reply.status(204).send()
  },
)

app.post('/v1/jobs/:id/reports', { schema: { params: jobParams } }, async (request, reply) => {
  const job = await jobOf(request, request.params.id)
  if (job.status !== 'ready') {
    throw new ApiError(409, 'CONFLICT', 'The comparison has not finished yet.')
  }
  const ledger = await buildLedger(job, storedReader(sql, job))
  const latest = await sql<{ finding_id: string; decision: Decision }[]>`
    select distinct on (finding_id) finding_id, decision from decisions
    where job_id = ${job.id} order by finding_id, id desc`
  const decisions = new Map(latest.map((row) => [row.finding_id, row.decision]))
  const { findings } = ledger.reconciliation
  const repair = applyCorrections(ledger.statement.rows, ledger.events, findings, decisions)
  const evidence = await sql`
    select path, sha256, fetched_at from evidence where job_id = ${job.id} order by fetched_at, path`

  const { network, accounts, starts_at, ends_at, mapping } = job
  const files: Record<string, string> = {
    'changes.csv': changesCsv(repair.applied),
    'unresolved.csv': unresolvedCsv(repair.unresolved, ledger.statement.invalid),
    'evidence.json': JSON.stringify(
      {
        scope: { network, accounts, from: starts_at, to: ends_at },
        originalFileSha256: sha256(job.file),
        mapping,
        isHistoryComplete: ledger.isHistoryComplete,
        balances: ledger.balances,
        decisions: Object.fromEntries(decisions),
        sources: evidence,
      },
      null,
      2,
    ),
  }
  // Koinly imports one wallet at a time, so each account gets a file of its own.
  for (const account of accounts) {
    const name = accounts.length === 1 ? 'corrected-history' : `corrected-history-${account}`
    const lines = repair.lines.filter((line) => line.account === account)
    files[`${name}.csv`] = koinlyCsv(lines, mapping.assets)
  }
  const checksums = Object.entries(files).map(([name, content]) => `${sha256(content)}  ${name}\n`)
  files.SHA256SUMS = checksums.join('')

  const version = await sql.begin(async (tx) => {
    await tx`select 1 from jobs where id = ${job.id} for update`
    const [latestReport] = await tx`
      select coalesce(max(version), 0) + 1 as version from report_files where job_id = ${job.id}`
    const next: number = latestReport?.version
    const rows = Object.entries(files).map(([name, content]) => ({
      job_id: job.id,
      version: next,
      name,
      content,
      sha256: sha256(content),
    }))
    await tx`insert into report_files ${tx(rows)}`
    return next
  })
  await recognizeRevenue(sql, job.id)
  return reply.status(201).send({
    version,
    lines: repair.lines.length,
    applied: repair.applied.length,
    unresolved: repair.unresolved.length + ledger.statement.invalid.length,
  })
})

app.get(
  '/v1/jobs/:id/reports/:version/:name',
  {
    schema: {
      params: jobParams.extend({
        version: z.coerce.number().int().positive(),
        name: z.string().max(60),
      }),
    },
  },
  async (request, reply) => {
    const { id } = await jobOf(request, request.params.id)
    const { version, name } = request.params
    const [file] = await sql`
      select content from report_files
      where job_id = ${id} and version = ${version} and name = ${name}`
    if (!file) throw notFound()
    return reply
      .header('content-disposition', `attachment; filename="${name}"`)
      .header('x-content-type-options', 'nosniff')
      .type(name.endsWith('.csv') ? 'text/csv; charset=utf-8' : 'text/plain; charset=utf-8')
      .send(file.content)
  },
)

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => app.close().then(() => sql.end()))
}
await app.listen({ port: config.PORT, host: '::' })
