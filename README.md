# Home-Server

Self-hosted services I run for personal use. Code and deployment files live here;
data, passwords and tokens stay on the server.

| Folder | What it is | Runs as |
| --- | --- | --- |
| [stacks/media](stacks/media) | Jellyfin, qBittorrent, qui | Docker Compose |
| [stacks/my-salary](stacks/my-salary) | Shift and salary tracker | Docker Compose, deployed by GitHub Actions |
| [stacks/telegram-bot](stacks/telegram-bot) | Server status bot | systemd, deployed by GitHub Actions |
| [host/systemd](host/systemd) | Boot and recovery units for the media stack | systemd |
| [host/network-watchdog](host/network-watchdog) | Reconnects or reboots when the internet is down | systemd timer |

Never commit `.env` files, databases or config folders. Each stack has a `.env.example`
where it needs one.
