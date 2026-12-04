/**
 * Operator commands, run on the server itself. Access to the server is the authorisation.
 *
 *   node src/operator.ts payments            list payments that may need a refund
 *   node src/operator.ts refund <payment>    show who would be paid, and how much
 *   node src/operator.ts refund <payment> <account>    request the refund to that account
 */
import { formatUnits } from '@lastrow/core/amount'
import { config } from './config.ts'
import { findTransaction } from './payments.ts'
import { connect } from './postgres.ts'

const sql = connect(config.DATABASE_URL)
const [command, paymentId, account] = process.argv.slice(2)

if (command === 'payments') {
  console.table(
    await sql`
      select p.id, p.status as payment, j.status as job, p.tinybars, s.status as refund
      from payments p left join jobs j on j.id = p.job_id left join spends s on s.payment_id = p.id
      where p.status = 'mismatch' or (p.status = 'settled' and j.status is distinct from 'ready')
      order by p.created_at desc limit 50`,
  )
} else if (command === 'refund' && paymentId) {
  const [payment] = await sql`select * from payments where id = ${paymentId}`
  if (!payment?.transaction_id) throw new Error('that payment has not received any money')
  const credit = await findTransaction(payment.network, payment.transaction_id, payment.pay_to)
  if (!credit?.payer) throw new Error('that payment is not on the ledger')
  const amount = `${formatUnits(credit.tinybars, 8)} HBAR`
  if (!account) {
    console.log(`${amount} came from ${credit.payer}. Repeat the command with that account.`)
    console.log('If it belongs to an exchange, ask the customer before refunding it.')
  } else if (account !== credit.payer) {
    throw new Error(`the payment came from ${credit.payer}, not ${account}`)
  } else {
    const requested = await sql`
      insert into spends ${sql({
        kind: 'refund',
        job_id: payment.job_id,
        payment_id: payment.id,
        network: payment.network,
        payee: account,
        tinybars: credit.tinybars.toString(),
      })} on conflict (payment_id) do nothing`
    console.log(requested.count ? `refund of ${amount} requested` : 'already refunded or requested')
  }
} else {
  console.log('usage: operator.ts payments | refund <payment> [account]')
}
await sql.end()
