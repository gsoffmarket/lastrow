import { z } from 'zod'

const schema = z.object({
  DATABASE_URL: z.url(),
  APP_URL: z.url(),
  SMTP_URL: z.url(),
  MAIL_FROM: z.string().min(3),
  PORT: z.coerce.number().int().default(4000),
})

/** config is the validated environment. A missing or malformed value stops the process at startup. */
export const config = schema.parse(process.env)
