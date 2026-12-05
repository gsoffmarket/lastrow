# LastRow

**LastRow finds missing Hedera transactions and repairs accounting CSVs for crypto accountants and treasury operators.**

[![CI](https://github.com/gsoffmarket/lastrow/actions/workflows/ci.yml/badge.svg)](https://github.com/gsoffmarket/lastrow/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node 24](https://img.shields.io/badge/node-24-brightgreen.svg)](package.json)

Upload the CSV from your accounting tool and LastRow compares every row with the account's history on the Hedera ledger. It returns a corrected file, a list of every change with its source transaction, and the few records that need a person.

![The review screen: a balance check and a list of proposed repairs](web/public/review.png)

## What it is

- A web app for uploading, reviewing and downloading repaired transaction files
- An API that software agents can use and pay for with [x402](https://www.x402.org)
- A reconciliation engine that works in exact integer units

## The problem it solves

1. Wallet imports drop older transactions, and the accounting tool only shows that a balance is wrong.
2. Finding the missing record means comparing a block explorer with a spreadsheet, line by line.
3. Fees, staking rewards and repeated rows make it easy to fix one balance and break another.

LastRow does that comparison against the public ledger and shows the evidence for each repair.

## How it works

```mermaid
flowchart LR
  CSV[Accounting CSV] --> Map[Read rows exactly]
  Mirror[Hedera Mirror Node] --> Proof[Fetch history and prove balances]
  Map --> Match[Match rows to transactions]
  Proof --> Match
  Match --> Auto[Exact repairs]
  Match --> Person[Needs review]
  Auto --> Out[Corrected CSV and evidence]
  Person --> Out
```

1. The file is read into exact integer amounts. Rows that cannot be read are reported, never dropped.
2. The account history is fetched, and the opening balance plus every movement must equal the closing balance.
3. Rows are matched by transaction reference first, then by exact amount and time if the pair is unique.
4. Missing and repeated records are repaired. Anything with two possible explanations waits for a decision.

## Key features

| Area           | Capability                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------ |
| Import         | Koinly column names detected, any other CSV mapped by hand, for up to ten accounts at once                   |
| Reconciliation | Missing, repeated, conflicting and off-chain records, with fees, rewards and proven trades separated         |
| Evidence       | Every change links to its transaction, and raw ledger responses are stored with checksums                    |
| Export         | Corrected CSV, change report, unresolved records and an evidence manifest, versioned                         |
| Payments       | x402 for agents, one approval in HashPack, or a memo transfer from any wallet, credited only from the ledger |
| Agent economy  | Buys AI calls within a budget, refunds the payer, and publishes its books on Hedera                          |
| Privacy        | Public history only. The wallet signs in and pays, and files can be deleted at any time                      |

## Verified results

Each command reads public mainnet history and needs no account or key.

| Account and period    | Events | HBAR balance         | Command, run in `server/`                                                |
| --------------------- | ------ | -------------------- | ------------------------------------------------------------------------ |
| 0.0.10571514, 61 days | 13     | Exact to the tinybar | `node examples/prove.ts 0.0.10571514 2026-10-01 2026-12-01`              |
| 0.0.9723319, 3 hours  | 11,342 | Exact to the tinybar | `node examples/prove.ts 0.0.9723319 2026-11-28T00:00Z 2026-11-28T03:00Z` |

A benchmark damages real histories in known ways and scores the repair. With transaction references in the file, it recovered 1,390 of 1,390 removed transactions and made no wrong repairs. Without them it also made none, and left more for review. Run `node examples/evaluate.ts` for the full table, or see `/evidence` in the app.

`pnpm test:integration` removes and repeats rows in a real account's export and checks that the repaired file matches the complete one.

## How it is built

- The core is pure functions over plain values, with no I/O and no floating-point money.
- Postgres holds jobs, evidence and payments, so one transaction covers a change and its record.
- Tests use a real database, real wallet signatures, the real x402 facilitator and real ledger history.

| Milestone                                                   | State |
| ----------------------------------------------------------- | ----- |
| Reconciliation, review and export                           | Built |
| Incoming payments and API keys                              | Built |
| Agent that buys AI calls within a budget, and refunds       | Built |
| Public books, identity, operator site and measured evidence | Built |
| A paid supplier of transaction evidence                     | Next  |

## Quick start

You need Node 24, pnpm and Docker.

```bash
git clone https://github.com/gsoffmarket/lastrow.git && cd lastrow
pnpm install
cp .env.example .env
docker compose up -d --wait
pnpm dev
```

Open <http://localhost:3000> and sign in with a Hedera wallet such as HashPack. Set `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` in `web/.env.local` to a free project ID from cloud.reown.com first.

## Reproduce the results

1. `pnpm test` checks the engine, including random omissions and repeats.
2. `pnpm test:integration` repairs a real account history through the API.
3. `pnpm test:e2e` walks the customer journey in Chrome, using [this example file](web/test/october-november.csv).

## Run it anywhere

| Environment | How                                                                          |
| ----------- | ---------------------------------------------------------------------------- |
| Laptop      | `pnpm dev`                                                                   |
| Server      | `docker compose up -d --build` in `deploy/`, see [the guide](docs/deploy.md) |

Settings are environment variables, listed in [.env.example](.env.example).

## API reference

The running server describes itself at `/v1/openapi.json`. Create a key under **Settings** in the app. The developer page at `/developers` walks through every step.

| Request                     | Purpose                                        |
| --------------------------- | ---------------------------------------------- |
| `POST /v1/jobs`             | Upload a CSV and choose the account and period |
| `PUT /v1/jobs/:id/mapping`  | Confirm how columns and tokens are read        |
| `POST /v1/jobs/:id/start`   | Start, or receive x402 payment terms           |
| `GET /v1/jobs/:id/findings` | List the differences                           |
| `POST /v1/jobs/:id/reports` | Create the repaired files                      |

[`server/examples/agent.ts`](server/examples/agent.ts) is an agent that buys a repair from start to finish.

## Project structure

```text
core/      Exact amounts, ledger decoding, matching and export. No I/O.
server/    API, worker, and the Postgres, Mirror Node and payment adapters
web/       Next.js interface
docs/      Architecture
```

## Documentation

- [Architecture](docs/architecture.md): how the parts fit, what must always hold, and why
- [Deploy](docs/deploy.md): run it on your own server with HTTPS

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). LastRow does not provide tax advice.
