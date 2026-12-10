# Media stack

| Service | Address |
| --- | --- |
| Jellyfin | port 8096 |
| qBittorrent | 127.0.0.1:8095 |
| qui | 127.0.0.1:7476 |

## Requirements

- Media mounted at `/mnt/jellyfin-media/media`, with a `downloads` folder inside.
- An archive mount at `/mnt/jellyfin-archive`.
- `/dev/dri` for hardware transcoding. `group_add: "992"` is the host's `render` group;
  check yours with `getent group render`.
- The external network: `docker network create jellyfin-migration-net`

The bind mounts refuse to start if a source folder is missing.

## Run

```bash
cp .env.example .env    # set DATA_DIR
mkdir -p <DATA_DIR>/{config,cache,qbittorrent-config,qui}    # new installs only
docker compose up -d
```

`DATA_DIR` holds all state. Pointing it at the wrong folder starts the services empty.

The Compose project name (`name:`) identifies the existing containers. Changing it
causes name conflicts with them.

Start on boot: see [host/systemd](../../host/systemd).
