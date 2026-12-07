# Nexora Filmworks

Film pre-production and screenwriting for directors and their teams: story documents, a screenplay editor, beat sheet, cast and crew, locations, shooting schedule, call sheets, shot list and storyboard, with per-project and per-document sharing.

| Part | Stack |
| --- | --- |
| `web/` | React 18, TypeScript, Vite, Tailwind, React Router, TanStack Query, TipTap, dnd-kit |
| `server/` | Node, Express 5, Prisma, PostgreSQL, Socket.IO, Nodemailer, Puppeteer |
| `shared/` | Validation schemas, permission rules and the screenplay formatter used by both |

## Run it locally

You need Node 22 or newer. You do not need to install PostgreSQL.

```bash
npm install
cp .env.example .env        # then set JWT_SECRET (the file shows how to generate one)
npm run db:start            # local PostgreSQL on port 5433; leave this terminal open
```

In a second terminal:

```bash
npm run db:generate         # Prisma client
npm run db:migrate          # create the tables
npm run db:seed             # optional demo project
npm run dev                 # web on http://localhost:5173, API on :4000
```

To use your own PostgreSQL instead, skip `db:start` and set `DATABASE_URL` in `.env`.

**If PDF export fails** with "Could not find Chrome", install it with `npx puppeteer browsers install chrome`. On Windows with Node 26 the download can finish without unpacking. If so, extract the zip from `~/.cache/puppeteer` by hand, or point `PUPPETEER_EXECUTABLE_PATH` at an installed Chrome or Edge.

**Without SMTP settings**, development writes each email to `server/.mail/` and prints its link in the terminal.

### Demo accounts

`npm run db:seed` creates the short film *The Last Bus*. Every account uses the password `Nexora@123`.

| Email | Access |
| --- | --- |
| `director@demo.nexora.test` | Workspace owner |
| `writer@demo.nexora.test` | Edit |
| `dop@demo.nexora.test` | View only |
| `actor@demo.nexora.test` | View only |

Do not seed a server that real people use. The seed refuses to run in production unless `SEED_ALLOW_PRODUCTION=true`.

## Tests

```bash
npm run db:start     # in another terminal
npm test
npm run typecheck
```

The tests cover the permission rules, the screenplay formatter, and the API end to end, including share, view and edit, call sheet sending and confirmation, and exports. Each run creates a new schema in the `nexora_test` database and leaves existing data alone. Set `TEST_DATABASE_URL` to use another database.

## Production

```bash
npm run build
npm run db:migrate
npm start            # one process serves the API and the web app
```

### Environment variables

`.env.example` lists them all. These matter in production:

| Variable | Notes |
| --- | --- |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | PostgreSQL connection string |
| `JWT_SECRET` | Random, 32 characters or more |
| `APP_URL` | Public address, used in emails and share links |
| `TRUST_PROXY` | `1` behind Render, Railway or Nginx |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Required for invitations, password resets and call sheets |
| `UPLOAD_DIR` or `S3_*` | Where images are stored. Use persistent disk or an S3-compatible bucket (the bucket can stay private) |
| `COOKIE_INSECURE` | `true` only when serving over plain HTTP. Login fails over HTTP otherwise (except on `localhost` in some browsers) |

Anyone who can reach the server can sign up and create their own workspace. They cannot see other workspaces. If only your team should have accounts, restrict access at your proxy or network.

### Supabase as the database

1. In the Supabase dashboard choose **Connect**, then copy the **Session pooler** string. The direct `db.<project>.supabase.co` address works over IPv6 only.
2. Put it in `DATABASE_URL`, with the database password URL-encoded.
3. Run `npm run db:migrate`. Do not run the seed there.

The migrations turn on row level security, so Supabase's public Data API cannot read the tables. A migration that adds a table must enable it for that table too.

### Render

1. Create a PostgreSQL database.
2. Create a Web Service from the repository with the **Node** runtime.
3. Build command: `npm ci --include=dev && npx puppeteer browsers install chrome && npm run build`
4. Start command: `npm run db:migrate && npm start`
5. Set `NODE_ENV=production`, `DATABASE_URL`, `JWT_SECRET`, `APP_URL` (the service URL), `TRUST_PROXY=1` and the SMTP variables.
6. Set `PUPPETEER_CACHE_DIR=/opt/render/project/src/.cache/puppeteer` so that the Chrome downloaded during the build is still there when the app runs.
7. For uploads, set the `S3_*` variables, or attach a persistent disk and point `UPLOAD_DIR` at it.

After the first deploy, export a PDF to confirm that Chrome starts.

### Railway

1. Add a PostgreSQL service, then deploy this repository as a Node service.
2. Build command: `npm run build`. Start command: `npm run db:migrate && npm start`.
3. Set the same variables as for Render (steps 5 and 7), with `DATABASE_URL=${{Postgres.DATABASE_URL}}`. For uploads on disk, add a volume and point `UPLOAD_DIR` at it.
4. For PDF export, set `RAILPACK_DEPLOY_APT_PACKAGES=chromium` and `PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium`.

### VPS (Debian 12)

1. Install Node 22 (from NodeSource or nodejs.org), then the database and the browser used for PDFs:

   ```bash
   sudo apt install postgresql chromium
   sudo -u postgres createuser --pwprompt nexora
   sudo -u postgres createdb --owner=nexora nexora
   ```

2. Copy the repository to `/opt/nexora`, create a user to run it (`sudo useradd --system --create-home nexora`) and give it the folder (`sudo chown -R nexora /opt/nexora`).
3. Create `/opt/nexora/.env`:

   ```bash
   NODE_ENV=production
   DATABASE_URL=postgresql://nexora:<password>@localhost:5432/nexora
   JWT_SECRET=<random string, 32+ characters>
   APP_URL=https://films.example.com
   TRUST_PROXY=1
   PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
   # SMTP_HOST=...
   ```

4. Build and create the tables:

   ```bash
   cd /opt/nexora
   sudo -u nexora env PUPPETEER_SKIP_DOWNLOAD=true npm ci
   sudo -u nexora npm run build
   sudo -u nexora npm run db:migrate
   ```

5. Keep it running with systemd. Save this as `/etc/systemd/system/nexora.service`, then run `sudo systemctl enable --now nexora`:

   ```ini
   [Unit]
   Description=Nexora Filmworks
   After=network.target postgresql.service

   [Service]
   User=nexora
   WorkingDirectory=/opt/nexora
   ExecStart=/usr/bin/npm start
   Restart=always

   [Install]
   WantedBy=multi-user.target
   ```

6. Put a reverse proxy with HTTPS in front. With Caddy this is the whole config, WebSockets included:

   ```
   films.example.com {
     reverse_proxy localhost:4000
   }
   ```

7. Firewall port 4000 so that traffic goes through the proxy.
8. Back up both the database and the uploads (`server/uploads`, unless you use S3):

   ```bash
   sudo -u postgres pg_dump nexora > backup.sql
   cp -r /opt/nexora/server/uploads ./uploads-backup
   ```

## How it behaves

- **Everything hangs off the script.** Scene headings become scenes, which the schedule, shot list, storyboard, locations and call sheets use. Beats can be written into the script, and cast members are linked to characters.
- **Script shortcuts:** Tab changes the element on an empty line; Ctrl+0 to Ctrl+9 picks one directly.
- **Script font** is Courier New, with the bundled Courier Prime where it is not installed.
- **Permissions** are checked on the server for every route. No access returns 404; a viewer attempting a write gets 403. A per-document share overrides the project share.
- **Two people in one document** see each other and get each other's saved changes. If both type before either save arrives, the second person is asked to load the other version or keep their own. Keystrokes are not merged live.
- **Call sheets** show recipients the version that was sent. Later edits reach them only when you send again. The WhatsApp button opens a prefilled message that you send yourself.

## Known limitations

- Page breaks in the editors move whole blocks. The screenplay PDF splits dialogue properly with `(MORE)` and `(CONT'D)`, so it is the reference for page count.
- Dual dialogue is marked in the editor and shown side by side only in the PDF.
- Scenes from every screenplay document in a project appear in the schedule. Keeping a second draft as a separate document therefore duplicates its scenes. Use version history for drafts.
- `npm audit` reports issues in packages pulled in by Puppeteer, Prisma and ExcelJS. Recheck when upgrading them.
#   N e x o r a - I n -  
 