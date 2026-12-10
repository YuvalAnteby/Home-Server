# שכרון (shift-salary)

A small self-hosted tracker for work shifts and net salary, with a Hebrew, mobile-first UI.
Single user, one password, no npm dependencies. Requires Node.js 22.13+ (uses the built-in `node:sqlite`) or Docker.

Figures are estimates of your monthly payslip (Israeli withholding rules). Check them against your real payslip.

## Run locally

PowerShell:
```powershell
$env:APP_PASSWORD='secret'; npm start
```

bash:
```bash
APP_PASSWORD=secret npm start
```

Open http://localhost:3000. Environment variables:

- `APP_PASSWORD` (required) - the login password.
- `PORT` (default `3000`).
- `DB_PATH` (default `./data/app.db`) - SQLite file; sessions are stored in it too.

## Tests

```bash
npm test
```

## Docker

1. `cp .env.example .env` and set `APP_PASSWORD` in `.env`.
2. If upgrading an existing Docker installation, migrate its data below **before** running `up`.
3. `docker compose up -d --build`
4. Open http://localhost:3500.

Data lives in `./data/app.db` on your PC, mounted at `/data/app.db` inside the container.
Docker creates the `data` folder next to `docker-compose.yml`. It survives container rebuilds,
removal, and `docker compose down -v`. The folder is excluded from Git and Docker builds.
Local runs use the same database by default; run only one instance against it at a time.

### Migrate an existing Docker volume

Run these from the project folder while the old container still exists. If `./data`
already contains a database, back it up separately before copying; do not overwrite it.

```powershell
docker compose stop my_salary
New-Item -ItemType Directory -Force ./data
docker compose cp my_salary:/data/. ./data/
```

Check that `./data/app.db` exists and that the copy succeeded before continuing:

```powershell
docker compose up -d --build
```

Verify your shifts and settings in the app. Keep the old `my-salary_data` volume until
you have confirmed the migration. Starting with an empty `data` folder creates a new database.

### Backup

Stop the app while copying the entire SQLite directory so the backup is consistent.
Choose a new backup folder outside the project each time:

```bash
docker compose stop my_salary
docker compose cp my_salary:/data ../my-salary-data-backup
docker compose start my_salary
```

## Deploy to Linux Mint on push to main

The workflow in [`.github/workflows/deploy-my-salary.yml`](../../.github/workflows/deploy-my-salary.yml) runs on a **GitHub-hosted Ubuntu runner**.
It tests and builds the pushed commit, publishes a private image to
`ghcr.io/yuvalanteby/my-salary`, then joins Tailscale temporarily. Over regular key-based SSH,
Mint pulls that exact image digest and starts Docker Compose. Mint does not build the app.
Deployments run one at a time.
The destination is `~/apps/my-salary` under your existing Mint user.
Your Windows PC and its self-hosted runner are no longer involved.

For the Tailscale console screens, exact fields, and GitHub secret mapping, follow the
[step-by-step Tailscale setup guide](docs/tailscale-setup.md).

### Where configuration goes

| Setting | Where to put it | Example |
| --- | --- | --- |
| `DEPLOY_HOST` | GitHub repository **Actions secret** | `youruser@homeserver.your-tailnet.ts.net` |
| `TS_OAUTH_CLIENT_ID` | GitHub repository **Actions secret** | Tailscale OAuth client ID |
| `TS_OAUTH_SECRET` | GitHub repository **Actions secret** | Tailscale OAuth client secret |
| `SSH_PRIVATE_KEY` | GitHub repository **Actions secret** | Full private deployment key, without a passphrase |
| `SSH_KNOWN_HOSTS` | GitHub repository **Actions secret** | Verified Mint SSH host-key line |
| `APP_PASSWORD` | `~/apps/my-salary/.env` on Mint | `APP_PASSWORD='your-long-password'` |
| GHCR pull token | Mint user's Docker login | Classic PAT with only `read:packages` |

Set the GitHub values under **Settings > Secrets and variables > Actions > Secrets > New repository secret**. Use the real Tailscale hostname or IP; Windows-only SSH aliases will not
exist on GitHub's runner. Regular SSH uses port 22.

The workflow publishes with its automatic `GITHUB_TOKEN` and `packages: write` permission;
you do not create that token as a secret. New GHCR packages are private by default. The image
is linked to this repository by its source label. After the first publish, confirm
its visibility is **Private** under your GitHub profile's **Packages > my-salary > Package settings**.
[GitHub Container Registry authentication and visibility](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry).

Deployment uploads only Compose configuration. The laptop's existing `.env` and `data/`
are preserved. No registry or CI credentials belong in `.env`. The deployed Compose file
pins the CI image digest; the source template is `docker-compose.production.yml`.
Local Docker development still uses `docker-compose.yml` and builds locally.

### One-time setup

1. On Mint, install Docker Engine and the Docker Compose plugin. Your existing Mint user
   must be able to run `docker info` and `docker compose version` over SSH without `sudo`
   or a password prompt. Docker access grants administrative control of the laptop.
   Ensure Docker starts on boot and the laptop stays awake while serving the app.
2. On Mint, create the app password file (use your own password):

   ```bash
   mkdir -p ~/apps/my-salary
   chmod 700 ~/apps/my-salary
   nano ~/apps/my-salary/.env
   # File contents: APP_PASSWORD='your-long-password'
   chmod 600 ~/apps/my-salary/.env
   ```

   The first deploy creates a fresh database. If moving existing shifts, stop the old app
   and transfer its entire `data/` folder here first; see the backup instructions above.
   Existing database files must be writable by the image's `node` user (UID 1000).
3. Follow the [Tailscale console setup guide](docs/tailscale-setup.md): create
   `tag:my-salary-ci`, grant it TCP 22 access to the laptop, and create a tag-scoped OAuth
   client under **Trust credentials > Credential > OAuth**. Add its ID and secret to the
   two `TS_OAUTH_*` GitHub secrets. Your existing laptop identity and Linux user stay as they are.
4. Create a separate deployment key for your existing Mint user, rather than uploading your
   personal Windows private key. On Mint, run this only if `~/.ssh/my-salary-ci` does not exist:

   ```bash
   mkdir -p ~/.ssh
   chmod 700 ~/.ssh
   ssh-keygen -t ed25519 -f ~/.ssh/my-salary-ci -C github-actions-my-salary
   # Press Enter twice for an empty passphrase; CI cannot answer prompts.
   cat ~/.ssh/my-salary-ci.pub >> ~/.ssh/authorized_keys
   chmod 600 ~/.ssh/authorized_keys
   ```

   Put the complete contents of `~/.ssh/my-salary-ci` (the private file, including its
   BEGIN/END lines) into `SSH_PRIVATE_KEY`. This key grants access as your existing user,
   including that user's Docker access. Keep it out of Git.
5. Create the `SSH_KNOWN_HOSTS` GitHub secret. This identifies **the laptop** to GitHub;
   it is different from the deployment key you generated in step 4.

   If `DEPLOY_HOST` is `youruser@homeserver`, connect to Mint through your existing trusted SSH
   connection and run these two commands **on Mint**:

   ```bash
   printf '%s ' 'homeserver'
   cat /etc/ssh/ssh_host_ed25519_key.pub
   ```

   They print one line shaped like this (the key below is only a placeholder):

   ```text
   homeserver ssh-ed25519 AAAA... root@your-laptop
   ```

   Copy your **actual whole output line**. In GitHub, go to **Settings > Secrets and
   variables > Actions > Secrets > New repository secret**. Set the name to
   **`SSH_KNOWN_HOSTS`**, paste the line as the value, and save. Do not include code fences
   or wrap the line in quotes. The final `root@...` comment can be included or omitted.

   If `DEPLOY_HOST` uses a full DNS name or IP instead of `homeserver`, replace `homeserver` in
   the `printf` command with exactly that name/IP, without the `youruser@` prefix.
   This reads only `/etc/ssh/ssh_host_ed25519_key.pub`, the server's public host key;
   do not use `~/.ssh/my-salary-ci.pub` for this secret. Host-key checking stays enabled.
6. Give Mint permission to pull the private image. In your GitHub account, open
   **Settings > Developer settings > Personal access tokens > Tokens (classic) > Generate
   new token (classic)**, or [open the creation page with read:packages selected](https://github.com/settings/tokens/new?scopes=read:packages).
   Use a name such as `my-salary-mint-pull`, choose an expiration, and select only
   **`read:packages`**. Use a classic token, not a fine-grained token.

   On Mint, as your existing `youruser` user, run:

   ```bash
   docker login ghcr.io -u YuvalAnteby
   ```

   At the Password prompt, paste the token, not your GitHub password. Look for
   **Login Succeeded**. Docker saves the login for that Linux user; do not use `sudo`
   or add this token to GitHub Actions secrets or the app's `.env`.
   Renew the login with a replacement token when it expires or is revoked.
7. Set `DEPLOY_HOST`, then push to `main` and watch **Deploy my-salary** in the Actions tab.
   Re-running an older workflow run uses its older workflow/script; push the updated files
   to start the new Ubuntu workflow. You can stop the old Windows runner when switching.

Only the Mint laptop needs to be awake and connected to Tailscale. GitHub-hosted jobs use
your repository's Actions allowance/billing settings. The workflow runs only on pushes to main.

The production Compose file publishes port 3500 on `127.0.0.1` only. To reach it from
another device, put a proxy in front of it, for example `tailscale serve --bg 3500`.
The workflow pulls the new image before replacing the deployed Compose file and waits for
the app's API before reporting success. A failed pull leaves the current config and container
in place. Container replacement causes a brief interruption; there is no automatic rollback
after a startup failure, or automatic database backup.

To deploy manually from a Linux machine already connected to Tailscale with SSH configured:

```bash
APP_IMAGE=ghcr.io/yuvalanteby/my-salary@sha256:YOUR_PUBLISHED_DIGEST \
DEPLOY_HOST=youruser@laptop.your-tailnet.ts.net bash scripts/deploy.sh
```

To run the deployment self-check without contacting the server:

```bash
bash test/deploy.test.sh
```

For a failed remote build or startup, SSH to Mint and inspect:

```bash
cd ~/apps/my-salary
docker compose ps
docker compose logs --tail 100 my_salary
```

For `unauthorized`/`denied` while pulling, repeat `docker login ghcr.io -u YuvalAnteby`
on Mint with a valid classic `read:packages` token. For an older successful run with no
container, push the updated deployment script: remote commands are now sent as an SSH
command rather than streamed on stdin, so a one-off container cannot swallow later commands.

### Docker login fails with `pass not initialized`

If the error says **error saving credentials** and **pass not initialized**, registry
authentication has passed but the local credential store cannot save the token.
Docker Desktop on Linux can use `pass` through its `desktop` helper.

Keep Docker's existing credential store. On the Mint desktop, open a terminal as `youruser`
and initialize `pass` once using Docker's normal Linux setup:

```bash
gpg --generate-key
```

Enter your name and email, then follow the passphrase prompt. Copy the GPG key fingerprint
printed below the `pub` line. Use that actual fingerprint in place of `YOUR_GPG_FINGERPRINT`:

```bash
pass init YOUR_GPG_FINGERPRINT
docker login ghcr.io -u YuvalAnteby
```

Paste the classic GitHub token at Docker's Password prompt. Expect **Login Succeeded**.
The GPG passphrase and GitHub token are separate credentials. Docker may show a desktop
prompt to unlock the GPG key when retrieving saved credentials, even with the user logged in.
[Docker's Linux credential-store setup](https://docs.docker.com/desktop/setup/install/linux/#signing-in-with-docker-desktop-for-linux).

If you previously added `"ghcr.io": ""` under `credHelpers` as a workaround, remove only
that entry so GHCR uses the existing `desktop` store again. Keep other Docker settings.

## Phone access

- Same Wi-Fi: open `http://<pc-ip>:3000` on the phone. You may need to allow port 3000 in the PC firewall.
- Over the internet: only over HTTPS, through a reverse proxy, or for example `tailscale serve --bg 3000`. When the proxy sends `X-Forwarded-Proto: https`, the session cookie is marked `Secure`.

## Yearly update

Tax brackets, the credit point value, Bituach Leumi and health-tax rates and the pension cap change over time.
Edit the `TAX` constants in `public/calc.js` and the expected numbers in `test/calc.test.js`, then run `npm test`.

Sources (checked 2026-10-18): Tax Authority monthly withholding booklet 2026 (April update), and the Bituach Leumi rates page.

## Rules the calculation follows

- **Overtime** is daily only, counted per shift (a shift belongs to its start date). Hours 1-2 beyond the daily limit are paid at 125%, hour 3 onward at 150%. There is no weekly 42-hour rule.
- **Daily limit:** `dayHours` (default 8.6, the 5-day week; use 8 for a 6-day week).
- **Night shift:** a shift with at least 2 hours between 22:00 and 06:00 uses `nightDayHours` (default 7) as its daily limit. The law gives no extra pay for it.
- **Shabbat and holidays:** hours from `shabbatStartHour` on Friday (default 16:00) to `shabbatEndHour` on Saturday (default 20:00) are paid at least 150%. Shabbat overtime (beyond the daily limit) is 175% for the next 2 hours and 200% after that.
- **Holidays** are a per-shift checkbox, charged at Shabbat rates.
- **Break:** the first `breakMinutes` of the shift are unpaid.
- **Hourly pay** = hourly wage. **Monthly pay** = monthly salary / divisor (default 182). With a monthly salary, regular hours are already covered by the salary, a regular Shabbat hour pays only the 50% premium, and overtime pays its full percentage on top.
- **Income tax:** monthly withholding brackets for 2026, plus 3% surtax on income above 60,130. Credit points (242 per point per month) and a simplified pension credit are subtracted.
- **Bituach Leumi** 1.04% up to 7,703 and 7% above, up to 51,910; **health tax** 3.23% and 5.17% on the same bands. Above 51,910 neither applies.
- **Pension (employee)** is a percentage of gross. **Keren hishtalmut** (optional) is deducted from net only, with no tax benefit.
- **Travel** is a monthly default in Settings and can be overridden per month. Additions and extra deductions are per month.

## Simplifications (shortcuts)

- Overtime is counted per shift, not per calendar day; there is no weekly 42-hour overtime rule.
- Holidays are a manual flag; there is no Jewish-holiday calendar.
- Times are wall-clock minutes. A shift that spans a daylight-saving change is off by one hour.
- The unpaid break is taken from the start of the shift.
- Shabbat overtime is additive (175% / 200%), not multiplicative (187.5% / 225%). Some rulings use the multiplicative figures; this app does not.
- Tax is monthly withholding only: no annual reconciliation (התאמת מס), no section 47 or locality benefits.
- The pension credit is simplified: 35% of min(deposit, 7% of min(base, 9,700)).
