# systemd units for the media stack

- `jellyfin-compose.service` starts the stack once the media drive is mounted.
- `jellyfin-recovery.timer` retries every minute, so a drive reconnect brings it back.

Replace `youruser` in `jellyfin-compose.service`, then:

```bash
sudo cp jellyfin-compose.service jellyfin-recovery.service jellyfin-recovery.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now jellyfin-compose.service jellyfin-recovery.timer
```
