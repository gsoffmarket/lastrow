# Contributing

1. Follow the quick start in the [README](README.md).
2. Keep a pull request to one change, with its tests.
3. Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm test:integration`.
4. Write commit subjects as `feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `ci:` or `chore:`, and say why in the body.

Read the invariants in [docs/architecture.md](docs/architecture.md) before changing `core/`. A wrong automatic repair is worse than an unresolved one.

Never commit a customer's export. Test data must come from public ledger history.
