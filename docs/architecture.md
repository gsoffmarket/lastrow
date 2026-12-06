# Architecture

An accounting file and a public ledger describe the same account and disagree. LastRow finds where, and proposes repairs that can each be checked.

## Codemap

- `core/` holds the rules. `chain` turns a ledger record into its effect on one account. `statement` reads the customer's CSV. `reconcile` compares them. `report` applies decisions and writes files.
- `server/src/ledger.ts` joins the core to the outside: file plus evidence in, findings out.
- `server/src/api.ts` and `server/src/worker.ts` are two processes over one Postgres database. The API accepts work and the worker does it.
- `server/src/mirror.ts`, `payments.ts`, `spending.ts` and `signer.ts` are the only code that talks to Hedera services.
- `server/src/investigate.ts` decides when to buy an AI call. Exact rules in `chain` explain what they can first.
- `web/` is an interface over the API and holds no rules of its own.

## Invariants

- `core` imports nothing from `server` or `web`, and does no I/O.
- Amounts are integers in the asset's smallest unit. No JavaScript number ever holds money.
- A transaction is added to a file automatically only if no remaining row could be a distorted copy of it.
- A row is never dropped. It is kept, replaced by evidence, or removed as a proven repeat.
- A report is derived from stored evidence only, so the customer downloads what they reviewed.
- Only the public ledger can credit a payment. A facilitator's answer is never proof.
- A signed transaction can pay for one job, enforced by a unique constraint.
- Only `signer.ts` holds a private key. It has no network interface, and it checks every request against its own limits and the public ledger.
- A refund goes to the account that paid, in the amount that arrived, at most once.
- The model chooses a label from a fixed list. It never sees a key, sets an amount, or changes a file.
- At most half of a customer's fee is spent on their job.

## Key decisions

- **Postgres as the queue.** Jobs are leased with `for update skip locked` and fenced by an attempt number. Redis and BullMQ would add a second store to keep consistent, and no measurement asks for one.
- **Files in Postgres.** Uploads are capped at 20 MiB and deleted with their job in one statement. Object storage would be the choice for larger files.
- **Findings from evidence, not stored rows.** File, mapping and raw responses determine everything else, so a rule change can be replayed.
- **Balance proof.** Mirror Node snapshots are 15 minutes apart, so history is fetched from the opening snapshot itself. Snapshots list at most 50 tokens, and assets beyond that are shown as not available.
- **Fees.** Transfer lists already contain the fee. It is labelled, never added. When an Ethereum sender and relayer may share it, the record goes to review.
- **Books anyone can check.** The journal is published to a Hedera topic. The agent page reads the agent's own account with the customer engine, so its figures come from the ledger and not from the database.
- **Identity bound by the account memo.** An HCS-14 identifier is only a hash of public facts. The memo, which only the account's key can set, ties it to the account.
- **Operator access needs two things.** A listed wallet address and a one-time authenticator code open the operator site for 15 minutes. It can ask for a refund, but the signer still decides.
- **Sign-in by wallet.** A signed message proves who owns an address. It needs no passwords, emails or third-party service. WalletConnect was tried for HashPack and dropped: its current licence is not permissive, its traffic passes through one company, and its security partners flagged the site so HashPack refused to connect.
- **Paying from MetaMask on Hedera.** MetaMask reaches Hedera through the public JSON-RPC relay and sends HBAR in one approval, but it cannot add a memo. The website names the transaction hash instead, the server checks on the Mirror Node that the signed-in address sent it, and it is then credited from the ledger like any other payment. The memo transfer still works from any wallet or exchange.

## Defaults applied

UUIDv7 public IDs, `timestamptz` in UTC, hard deletes, server-side sessions in a `__Host-` cookie, structured JSON logs, environment-only configuration, hashed tokens, additive `/v1` API.

## To verify

The Koinly column names come from its published article. A corrected file was imported into Koinly by hand on 2026-12-05 and all 14 transactions were added.

## Not planned

Tax calculation, trading, custody of customer funds, and chains other than Hedera.
