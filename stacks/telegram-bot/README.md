# Telegram bot

Commands: `/start`, `/whats_my_ip`, `/jellyfin_url`, `/containers`. It also alerts the
owner when a container stops unexpectedly.

## Build

From this folder, in PowerShell with Docker:

```powershell
./build_linux.ps1    # creates dist-linux/main
```

## Install

1. Copy `dist-linux/main` to `/opt/telegram_bot/main` and make it executable.
2. Create `/opt/telegram_bot/.env` from `.env.example`, then `chmod 600` it.
3. Replace `youruser` in `telegram-bot.service`, copy it to `/etc/systemd/system/`, then
   `sudo systemctl daemon-reload && sudo systemctl enable --now telegram-bot`.

The user needs access to Docker.
