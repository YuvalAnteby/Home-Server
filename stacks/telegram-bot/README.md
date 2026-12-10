# Telegram bot

Commands: `/start`, `/whats_my_ip`, `/jellyfin_url`, `/containers`. It also alerts the
owner when a container stops unexpectedly.

## Deploy

Pushing a change in this folder to `main` runs
[the workflow](../../.github/workflows/deploy-telegram-bot.yml): test, build, copy to
`/opt/telegram_bot` over Tailscale SSH, restart. If the new version does not stay up, the
previous one is restored. It is also kept as `/opt/telegram_bot/main.old`.

It uses the same repository secrets as [my-salary](../my-salary/README.md#where-configuration-goes),
including the `tag:my-salary-ci` Tailscale tag. `/opt/telegram_bot` must be writable by
the SSH user, and the service must run as that user.

## Build by hand

From this folder, in PowerShell with Docker:

```powershell
./build_linux.ps1    # creates dist-linux/main
```

## First install

1. Copy `dist-linux/main` to `/opt/telegram_bot/main` and make it executable.
2. Create `/opt/telegram_bot/.env` from `.env.example`, then `chmod 600` it.
3. Replace `youruser` in `telegram-bot.service`, copy it to `/etc/systemd/system/`, then
   `sudo systemctl daemon-reload && sudo systemctl enable --now telegram-bot`.

The user needs access to Docker.
