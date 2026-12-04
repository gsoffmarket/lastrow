import { z } from 'zod'

const payments = z.object({
  PAY_TO_ACCOUNT: z.string().regex(/^0\.0\.\d+$/),
  PAY_NETWORK: z.enum(['mainnet', 'testnet']),
  PRICE_TINYBARS: z.coerce.bigint().positive(),
  X402_FACILITATOR_URL: z.url(),
})

const schema = z.object({
  DATABASE_URL: z.url(),
  APP_URL: z.url(),
  SMTP_URL: z.url(),
  MAIL_FROM: z.string().min(3),
  PORT: z.coerce.number().int().default(4000),
})

/** config is the validated environment. A missing or malformed value stops the process at startup. */
export const config = {
  ...schema.parse(process.env),
  /** payments is null when no receiving account is set. Comparisons are then free and say so. */
  payments: process.env.PAY_TO_ACCOUNT ? payments.parse(process.env) : null,
}
