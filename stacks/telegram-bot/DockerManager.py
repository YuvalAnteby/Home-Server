import time
import docker

COMPOSE_LABEL = "com.docker.compose.project"
# A container that exits within this many seconds of a stop/kill request was stopped on purpose
MANUAL_WINDOW = 60


def describe(name: str, labels: dict) -> str:
    """Container name, with its compose project when it has one."""
    project = labels.get(COMPOSE_LABEL)
    return f"{name} (compose: {project})" if project else name


def classify(event: dict, killed: dict, crashed: set) -> str | None:
    """
    Turn one docker 'kill' / 'die' / 'start' event into an alert, or None.
    `docker stop`, `docker restart` and `compose down` send 'kill' before 'die'; a crash or OOM goes straight to 'die'.
    killed (container id -> kill time) and crashed (container ids) carry state between events.
    """
    cid = event["Actor"]["ID"]
    attrs = event["Actor"]["Attributes"]
    action = event["Action"]
    if action == "kill":
        killed[cid] = event["time"]
    elif action == "die":
        if event["time"] - killed.pop(cid, 0) > MANUAL_WINDOW:
            crashed.add(cid)
            return f"⚠️ {describe(attrs['name'], attrs)} stopped unexpectedly (exit code {attrs.get('exitCode')})"
    elif action == "start" and cid in crashed:
        crashed.discard(cid)
        return f"🔄 {describe(attrs['name'], attrs)} restarted"
    return None


class DockerManager:
    """Docker helpers: list running containers and watch for unexpected stops."""

    def list_containers(self) -> str:
        """Running containers with compose project and ports published on the host."""
        try:
            client = docker.from_env()
            try:
                containers = client.containers.list()
            finally:
                client.close()
        except docker.errors.DockerException:
            return "Docker is not reachable."
        if not containers:
            return "No running containers."
        lines = []
        for c in containers:
            # Same port is listed once per host IP (IPv4 + IPv6), so dedupe
            ports = sorted({f"{b['HostPort']}->{port}" for port, binds in c.ports.items() if binds for b in binds})
            lines.append(f"• {describe(c.name, c.labels)}: {', '.join(ports) or 'no published ports'}")
        return "\n".join(lines)

    def watch(self, notify) -> None:
        """Block forever, calling notify(text) when a container stops unexpectedly or comes back up."""
        killed, crashed = {}, set()
        while True:
            try:
                client = docker.from_env()
                events = client.events(decode=True, filters={"type": "container", "event": ["kill", "die", "start"]})
                for event in events:
                    alert = classify(event, killed, crashed)
                    if alert:
                        notify(alert)
            # shortcut: events while Docker is down/reconnecting are missed, pass since= on reconnect if that matters
            except Exception as e:
                print(f"Docker watcher error, retrying in 10s: {e}")
            time.sleep(10)
