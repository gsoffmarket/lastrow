import { z } from 'zod'

const payments = z.object({
  PAY_TO_ACCOUNT: z.string().regex(/^0\.0\.\d+$/),
  PAY_NETWORK: z.enum(['mainnet', 'testnet']),
  PRICE_TINYBARS: z.coerce.bigint().positive(),
  X402_FACILITATOR_URL: z.url(),
})

const inference = z.object({
  INFERENCE_URL: z.url(),
  INFERENCE_MODEL: z.string().min(1),
})

const operator = z.object({
  /** The wallet addresses allowed in, separated by commas. */
  OPERATOR_ADDRESSES: z.string().transform((list) =>
    list
      .toLowerCase()
      .split(',')
      .map((address) => address.trim()),
  ),
  /** The authenticator secret, in base32. */
  OPERATOR_SECRET: z.string().regex(/^[A-Z2-7]{32,}$/),
})

const schema = z.object({
  DATABASE_URL: z.url(),
  APP_URL: z.url(),
  PORT: z.coerce.number().int().default(4000),
  /** PROXY_SECRET proves that a request came through the website when it runs on another server. */
  PROXY_SECRET: z.string().min(32).optional(),
})

/** config is the validated environment. A missing or malformed value stops the process at startup. */
export const config = {
  ...schema.parse(process.env),
  /** payments is null when no receiving account is set. Comparisons are then free and say so. */
  payments: process.env.PAY_TO_ACCOUNT ? payments.parse(process.env) : null,
  /** operator is null when nobody is allowed into the operator site. */
  operator: process.env.OPERATOR_ADDRESSES ? operator.parse(process.env) : null,
  /** inference is null when no seller of AI calls is set. Findings then get no suggestions. */
  inference: process.env.INFERENCE_URL ? inference.parse(process.env) : null,
}
