"""Checks the crash-vs-manual-stop logic. Run with `python test_docker_events.py` (or pytest)."""
from DockerManager import classify


def ev(action, t, cid="abc", **attrs):
    return {"Action": action, "time": t, "Actor": {"ID": cid, "Attributes": {"name": "jellyfin", **attrs}}}


def test_crash_then_auto_restart_alerts_twice():
    killed, crashed = {}, set()
    assert "unexpectedly (exit code 137)" in classify(ev("die", 100, exitCode="137"), killed, crashed)
    assert "restarted" in classify(ev("start", 101), killed, crashed)


def test_manual_stop_and_restart_are_silent():
    killed, crashed = {}, set()
    assert classify(ev("kill", 100), killed, crashed) is None
    assert classify(ev("die", 110, exitCode="143"), killed, crashed) is None
    assert classify(ev("start", 111), killed, crashed) is None


def test_old_kill_does_not_hide_a_later_crash():
    killed, crashed = {}, set()
    classify(ev("kill", 100), killed, crashed)  # e.g. `docker kill -s HUP`, container keeps running
    assert classify(ev("die", 1000, exitCode="1"), killed, crashed) is not None


def test_compose_project_in_message():
    msg = classify(ev("die", 100, exitCode="1", **{"com.docker.compose.project": "media"}), {}, set())
    assert "jellyfin (compose: media)" in msg


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
    print("all docker event tests passed")
