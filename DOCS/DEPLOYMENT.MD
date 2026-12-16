# Deployment

> Applies to v1.0.0 and later.

## Target

- One Linux server with **Node.js** (22 or newer) and **MariaDB** (10.11 or newer). Any hosting control panel that offers a Node.js site and a MariaDB database works too.
- A **reverse proxy** (for example nginx) in front of the app port, terminating TLS (for example with a Let's Encrypt certificate). The app only serves HTTPS to the public.

## Environments

| Env | Purpose |
|---|---|
| **local** | Development machine |
| **dev** | A test server. Every build lands here first |
| **production** | Only after a build has been tested on dev |

## Surviving reboots and server updates: PM2 with a boot service

The app runs under **PM2** as an ordinary user account (the one that owns the app directory), not as root.
- PM2 restarts it if it crashes.
- A boot hook (below) brings PM2, and the saved app list, back after any reboot, including the reboots that follow server updates.
- Node itself can come from your distribution, NodeSource or nvm.

```sh
# as the app's user, in the app directory
npm ci --omit=dev
npm run db:migrate
npm run db:seed -- --source seed-data
pm2 start ecosystem.config.cjs     # single process, auto-restart, reads .env
pm2 save                           # remember the app list
```

Boot persistence needs one of the following:

- **No root (the usual case on shared or panel-managed hosts):** add a crontab `@reboot` entry that resurrects the saved list. Use the full path to the site's Node, because cron's `PATH` would otherwise find the system Node:

  ```
  @reboot PATH=/home/<user>/.nvm/versions/node/<version>/bin:/usr/bin:/bin pm2 resurrect >/dev/null 2>&1
  ```

  `TOOLS/deploy.sh` installs this entry automatically.
- **With root:** `pm2 startup systemd` prints one command to run as root. Run it, then run `pm2 save`.

**Verify:** run `pm2 kill`, then run the `@reboot` line by hand in a minimal environment (`env -i HOME=$HOME PATH=/usr/bin:/bin sh -c '<line>'`), then `curl https://<site>/api/health`. Do a real reboot test as well when root is available.

**Logs:** `pm2 logs funeral-quest`.

## Deploying updates

`TOOLS/deploy.sh` performs the whole process:
1. type-check, test and build locally,
2. package and upload over SSH,
3. `npm ci --omit=dev`, run the migrations and seed (idempotent: existing content and settings are never overwritten),
4. `pm2 startOrReload`, `pm2 save` and the `@reboot` entry.

The target comes from `TOOLS/deploy.env` (gitignored; the variables are listed in the script header). To give a new server account the deploy key, add the public key to that account's `~/.ssh/authorized_keys` (or through your hosting panel), or run `bash TOOLS/install-deploy-key.sh`, which asks once for the account's SSH password.

**Moving to a new server or domain:** create the new site and database, then build the new `.env` from the old one (new port, database credentials and public URL, plus a fresh `FQ_SESSION_SECRET`). Stop the old app so nothing changes mid-copy, then copy the data with `mariadb-dump --single-transaction` into the new database. Compare row counts table by table, deploy, and have the old domain permanently redirect (301/308) to the new one, either in its reverse proxy or with a small redirect app on its old port. Players must log in again on the new domain, because cookies belong to the old one. The server's `.env` must already exist; the script never creates or overwrites it.

**Note:** if your `.env` values contain `$`, don't `source` the file in a shell, because bash expands those values. Node's `--env-file` reads them literally, which is correct.

## Installing from a release package

1. Set up the site: Node.js (current LTS), and a reverse proxy that forwards your domain to the app port in `FQ_PORT`.
2. Create a MariaDB database and a user with full rights on it.
3. Download `funeral-quest-vX.Y.Z.zip` from the GitHub releases page and unzip it into the site's directory. Create `.env` from the package's `.env.example` with `NODE_ENV=production`, `FQ_TRUST_PROXY=true`, the DB credentials, a new `FQ_SESSION_SECRET` and the public URL.
4. Run `npm ci --omit=dev`, `npm run db:migrate` and `npm run db:seed -- --source seed-data`, then create the owner admin with `npm run db:admin-create -- <username>` (see `ADMINISTRATION.MD`). The seeder never overwrites content or settings that already exist.
5. Start the app under PM2 as described above.
6. **Reverse proxy:** allow the WebSocket upgrade on `/ws` (for nginx: `proxy_http_version 1.1`, `Upgrade` and `Connection` headers) and serve static assets with long cache headers. Many hosting panels' Node.js templates already pass WebSocket upgrades. `node TOOLS/ws-check.mjs https://<site>` verifies it end to end; note that it signs up two throwaway players, so remove them afterwards in the admin panel.
7. **Backups:** a nightly `mariadb-dump --single-transaction`, 14-day retention, plus your host's own backups if it has them. Do a restore drill before go-live.
8. **Upgrades:** take a backup, unzip the new package over the old one (your `.env` is not in the package, so it is kept), run `npm ci --omit=dev`, `npm run db:migrate` and `npm run db:seed -- --source seed-data`, then `pm2 reload funeral-quest`. Roll back by redeploying the previous package and restoring the pre-upgrade dump.
