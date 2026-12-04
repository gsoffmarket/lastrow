# Deploy to a server

You need a Linux server with Docker, ports 80 and 443 open, and a domain name that points to it.

```bash
git clone https://github.com/gsoffmarket/lastrow.git && cd lastrow/deploy
cp .env.example .env
docker compose up -d --build
```

Fill in `.env` and create `.env.signer` before the last command. Caddy gets the HTTPS certificate by itself. Only Caddy is reachable from outside.

## Website on Vercel

Leave `COMPOSE_PROFILES` out of `.env`, so that only the backend runs here. Set `PROXY_SECRET` in `.env` and on Vercel, and set `API_URL` on Vercel to the HTTPS address of the API. Any web server can pass that address on to port 4000 of the `api` container.

## Updates

To update, run `git pull` and then `docker compose up -d --build`. Migrations run when the API starts.

## Spending and refunds

Open `/app/operator` to refund a payment, or to pause new jobs and purchases. Add `OPERATOR_SECRET` to an authenticator app by hand, as a time-based key.

`docker compose stop signer` stops all spending, whatever the site says.

## Backups

```bash
docker compose exec -T postgres pg_dump -U lastrow -Fc lastrow > lastrow.dump
docker compose exec -T postgres pg_restore -U lastrow -d lastrow --clean < lastrow.dump
```

The first command saves the database and the second restores it.
