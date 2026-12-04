# Deploy to a server

You need a Linux server with Docker, ports 80 and 443 open, and a domain name that points to it.

```bash
git clone https://github.com/gsoffmarket/lastrow.git && cd lastrow/deploy
cp .env.example .env
docker compose up -d --build
```

Fill in `.env` and create `.env.signer` before the last command. Caddy gets the HTTPS certificate by itself. Only Caddy is reachable from outside.

To update, run `git pull` and then `docker compose up -d --build`. Migrations run when the API starts.

## Spending and refunds

`docker compose stop signer` stops all spending. These commands find payments that may need a refund, and refund one:

```bash
docker compose exec worker node server/src/operator.ts payments
docker compose exec worker node server/src/operator.ts refund <payment>
```

## Backups

```bash
docker compose exec -T postgres pg_dump -U lastrow -Fc lastrow > lastrow.dump
docker compose exec -T postgres pg_restore -U lastrow -d lastrow --clean < lastrow.dump
```

The first command saves the database and the second restores it.
