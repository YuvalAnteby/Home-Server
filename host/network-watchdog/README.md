# Network watchdog

Gets the server back online when the Wi-Fi stays connected but the internet behind it
does not recover. Checks every minute:

| Offline for | Action |
| --- | --- |
| 3 and 10 minutes | Reconnect Wi-Fi |
| 15 minutes | Restart NetworkManager |
| 20, 30, 40, 50 minutes | Reconnect Wi-Fi, then restart NetworkManager if still offline |
| 60 minutes | Reboot |

Any successful check resets the clock. If the outage continues after a reboot, the next
reboot is another full hour later.

## Install

From this folder. The script is copied to a root-owned path because it runs as root.
Run these again after changing it.

```bash
sudo install -m 755 wifi-watchdog.sh /usr/local/sbin/
sudo cp wifi-watchdog.service wifi-watchdog.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now wifi-watchdog.timer
```

## Check on it

```bash
journalctl -u wifi-watchdog --since today
```

## Turn it off

```bash
sudo systemctl disable --now wifi-watchdog.timer
```

## Test

`bash test.sh` simulates outages without touching the network.
