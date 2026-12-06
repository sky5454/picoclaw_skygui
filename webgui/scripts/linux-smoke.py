#!/usr/bin/env python3
"""External Linux smoke for the packaged Web executable and Docker runtime."""

import argparse
import contextlib
import http.cookiejar
import json
import os
import pathlib
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

PROFILE_SETTING = 32123
PASSWORD_MOUNT = "/run/secrets/picoclaw-dashboard-password"


def wait_for(label, probe, timeout=30):
    deadline = time.monotonic() + timeout
    last_error = None
    while time.monotonic() < deadline:
        try:
            value = probe()
            if value:
                return value
        except (OSError, ValueError) as error:
            last_error = error
        time.sleep(0.2)
    raise RuntimeError(f"timed out waiting for {label}") from last_error


class Client:
    def __init__(self, base):
        self.base = base
        self.cookies = http.cookiejar.CookieJar()
        self.http = urllib.request.build_opener(
            urllib.request.ProxyHandler({}),
            urllib.request.HTTPCookieProcessor(self.cookies),
        )

    def call(self, method, path, payload=None):
        headers = {"Origin": self.base, "X-Requested-With": "XMLHttpRequest"}
        body = None
        if payload is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(payload).encode()
        request = urllib.request.Request(
            self.base + path, data=body, headers=headers, method=method,
        )
        try:
            response = self.http.open(request, timeout=3)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            return response.status, response.read()

    def expect(self, method, path, status=200, payload=None):
        actual, data = self.call(method, path, payload)
        assert actual == status, f"{method} {path}: expected {status}, got {actual}"
        return data

    def login(self, password):
        self.expect("POST", "/api/auth/login", payload={"password": password})
        assert any(cookie.name == "picoclaw_launcher_auth" for cookie in self.cookies)

    def config(self):
        return json.loads(self.expect("GET", "/api/config"))


def ready(client):
    status, body = client.call("GET", "/api/auth/status")
    if status != 200:
        return False
    value = json.loads(body)
    return value.get("initialized") is True and value.get("authenticated") is False


def check_anonymous(client, password):
    assert ready(client), "new browser must need its own login after bootstrap or restart"
    client.expect("GET", "/api/config", 401)
    client.expect("POST", "/api/auth/setup", 401, {"password": password, "confirm": password})


def assert_model_disabled(settings):
    assert not settings["agents"]["defaults"].get("model_name"), "smoke must leave the model disabled"


@contextlib.contextmanager
def running(command, environment, log_file):
    with log_file.open("wb") as output:
        child = subprocess.Popen(command, env=environment, stdout=output, stderr=output)
        try:
            yield child
        except BaseException:
            print(log_file.read_text(errors="replace")[-6_000:], flush=True)
            raise
        finally:
            if child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=12)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait(timeout=5)


def open_port():
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def tcp_listeners(pid):
    """Match TCP LISTEN socket inodes to this process, rather than parsing ps output."""
    process = pathlib.Path("/proc") / str(pid)
    sockets = set()
    for fd in (process / "fd").iterdir():
        try:
            name = os.readlink(fd)
        except FileNotFoundError:
            # The process may have closed a short-lived descriptor.
            continue
        if name.startswith("socket:["):
            sockets.add(name[8:-1])
    listening = []
    for table in ("tcp", "tcp6"):
        for entry in (process / "net" / table).read_text().splitlines()[1:]:
            fields = entry.split()
            if fields[3] == "0A" and fields[9] in sockets:
                listening.append(fields[1])
    return listening


def gateway_pid_file(home):
    return home / ".picoclaw.pid"


def check_gateway(core, env, home, client, web):
    def gateway_record():
        if web.poll() is not None:
            raise RuntimeError(f"Web stopped before Core health: exit {web.returncode}")
        record = json.loads(gateway_pid_file(home).read_text())
        status = json.loads(client.expect("GET", "/api/gateway/status"))
        if status.get("gateway_status") == "running" and status.get("pid") == record.get("pid"):
            return record
        return None

    metadata = wait_for("Web to launch its own Core and discover it over IPC", gateway_record)
    pid = metadata["pid"]
    assert isinstance(pid, int) and pid > 1 and pid != web.pid
    assert metadata["transport"] == "ipc"
    assert not metadata.get("host") and not metadata.get("port")
    process_dir = pathlib.Path("/proc") / str(pid)
    assert (process_dir / "exe").samefile(core), "gateway is not the packaged sibling binary"
    parent_line = next(line for line in (process_dir / "status").read_text().splitlines()
                       if line.startswith("PPid:"))
    assert int(parent_line.split()[1]) == web.pid, "gateway is not a child of the Web process"
    subprocess.run(
        [str(core), "gateway", "health"],
        env=env, check=True, stdout=subprocess.DEVNULL, timeout=5,
    )
    assert not tcp_listeners(pid), "Core is listening on an unexpected TCP port"
    print("PASS: Web starts and owns its packaged Core over private IPC; Core owns no TCP listener", flush=True)
    return pid


def wait_for_web_gateway_shutdown(home, gateway_pid):
    def gateway_stopped():
        return not gateway_pid_file(home).exists() and not pathlib.Path("/proc", str(gateway_pid)).exists()

    wait_for("Web shutdown removing its Core child and PID file", gateway_stopped)


def smoke_binary(binary_dir, chrome, scratch, password_file, password):
    web = binary_dir / "picoclaw-web"
    core = binary_dir / "picoclaw"
    browser = pathlib.Path(__file__).with_name("linux-browser-smoke.mjs")
    assert web.is_file() and core.is_file()
    profile = scratch / "profile"
    profile.mkdir(mode=0o700)
    path = profile / "config.json"
    path.write_text(json.dumps({
        "version": 3,
        "agents": {"defaults": {"workspace": str(profile / "workspace"), "model_name": ""}},
        "model_list": [], "channel_list": {},
        "heartbeat": {"enabled": False}, "devices": {"enabled": False},
        "plugins": {"enabled": False},
    }))
    env = {key: value for key, value in os.environ.items() if not key.startswith("PICOCLAW_")}
    env.update(PICOCLAW_HOME=str(profile), PICOCLAW_CONFIG=str(path), PICOCLAW_BINARY=str(core))
    port = open_port()
    base = f"http://127.0.0.1:{port}"
    args = [str(web), "-host", "127.0.0.1", "-port", str(port),
            "-home", str(profile), "-config", str(path)]

    rejected = subprocess.run(args, env=env, capture_output=True, timeout=12)
    error = (rejected.stdout + rejected.stderr).decode(errors="replace")
    assert rejected.returncode != 0 and "password" in error.lower(), "new profile did not require a password"
    with socket.socket() as listener:
        assert listener.connect_ex(("127.0.0.1", port)) != 0

    with running(args + ["-password-file", str(password_file)], env, scratch / "web-first.log") as web:
        client = Client(base)
        wait_for("Web bootstrap", lambda: ready(client))
        check_anonymous(client, password)
        client.login(password)
        assert_model_disabled(client.config())
        first_pid = check_gateway(core, env, profile, client, web)
        subprocess.run(["node", str(browser), chrome, base, str(password_file), "first"],
                       env=env, check=True, timeout=90)
    wait_for_web_gateway_shutdown(profile, first_pid)

    with running(args, env, scratch / "web-restart.log") as web:
        client = Client(base)
        wait_for("Web restart without password file", lambda: ready(client))
        check_anonymous(client, password)
        client.login(password)
        restarted_pid = check_gateway(core, env, profile, client, web)
        assert restarted_pid != first_pid
        subprocess.run(["node", str(browser), chrome, base, str(password_file), "restart"],
                       env=env, check=True, timeout=90)
    wait_for_web_gateway_shutdown(profile, restarted_pid)


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True, timeout=30).strip()


@contextlib.contextmanager
def container(image, volume, name, password_file=None):
    flags = [
        "--detach", "--rm", "--name", name, "--publish", "127.0.0.1::18800",
        "--mount", f"type=volume,src={volume},dst=/var/lib/picoclaw",
    ]
    command = []
    if password_file is None:
        command = ["-host", "0.0.0.0", "-port", "18800"]
    else:
        flags.extend(["--mount", f"type=bind,src={password_file},dst={PASSWORD_MOUNT},readonly"])
    docker("run", *flags, image, *command)
    try:
        published = docker("port", name, "18800/tcp")
        assert published.startswith("127.0.0.1:")
        yield Client("http://" + published)
    except BaseException:
        subprocess.run(["docker", "logs", "--tail", "80", name], check=False, timeout=10)
        raise
    finally:
        stopped = subprocess.run(["docker", "stop", "-t", "12", name],
                                 stdout=subprocess.DEVNULL, check=False, timeout=20)
        if stopped.returncode != 0:
            subprocess.run(["docker", "rm", "-f", name],
                           stdout=subprocess.DEVNULL, check=False, timeout=20)


def smoke_docker(image, password_file, password):
    marker = "picoclaw-web-smoke-" + secrets.token_hex(6)
    volume = docker("volume", "create", marker)
    # The test file remains in a private host directory, and is visible in the
    # container only through this read-only bind mount.
    password_file.chmod(0o444)
    try:
        for boot in ("first", "restart"):
            with container(image, volume, marker + "-" + boot,
                           password_file if boot == "first" else None) as client:
                wait_for("Docker " + boot, lambda: ready(client))
                check_anonymous(client, password)
                assert docker("exec", marker + "-" + boot, "id", "-u") == "10001"
                client.expect("POST", "/api/auth/login", 401, {"password": "wrong-smoke-password"})
                client.login(password)
                assert b'type="module"' in client.expect("GET", "/")
                assert_model_disabled(client.config())
                if boot == "first":
                    client.expect("PATCH", "/api/config", payload={
                        "agents": {"defaults": {"max_tokens": PROFILE_SETTING}},
                    })
                assert client.config()["agents"]["defaults"]["max_tokens"] == PROFILE_SETTING
                print(f"PASS: Docker {boot} HTTP, cookie authentication and UID 10001", flush=True)
    finally:
        subprocess.run(["docker", "volume", "rm", volume],
                       stdout=subprocess.DEVNULL, check=False, timeout=20)


def check_compose():
    model = json.load(sys.stdin)
    web = model["services"]["picoclaw-web"]
    assert any(
        binding.get("host_ip") == "127.0.0.1"
        and str(binding.get("published")) == "18800"
        and binding.get("target") == 18800
        for binding in web["ports"]
    ), "Compose must publish the dashboard on loopback"
    assert any(
        mount.get("type") == "volume" and mount.get("source") == "picoclaw-data"
        and mount.get("target") == "/var/lib/picoclaw"
        for mount in web["volumes"]
    ), "Compose must attach a named volume for persistent profile data"
    key = "picoclaw-dashboard-password"
    assert any(secret.get("source") == key for secret in web["secrets"])
    assert pathlib.Path(model["secrets"][key]["file"]).resolve() == pathlib.Path(
        os.environ["PICOCLAW_PASSWORD_FILE"]
    ).resolve()
    print("PASS: Compose uses loopback HTTP, a named persistent volume, and a file secret")


def smoke_compose_runtime(base, secret_path):
    password = secret_path.read_text().strip()
    client = Client(base)
    wait_for("Compose service first startup", lambda: ready(client))
    check_anonymous(client, password)
    client.login(password)
    assert b'type="module"' in client.expect("GET", "/")
    assert_model_disabled(client.config())
    print("PASS: docker compose up serves the dashboard and its file-secret login")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="mode", required=True)
    binary = modes.add_parser("binary")
    binary.add_argument("bin_directory", type=pathlib.Path)
    binary.add_argument("chrome")
    docker_args = modes.add_parser("docker")
    docker_args.add_argument("image")
    modes.add_parser("compose")
    compose_runtime = modes.add_parser("compose-runtime")
    compose_runtime.add_argument("base")
    compose_runtime.add_argument("password_file", type=pathlib.Path)
    args = parser.parse_args()
    if args.mode == "compose":
        check_compose()
        return
    if args.mode == "compose-runtime":
        smoke_compose_runtime(args.base, args.password_file)
        return
    with tempfile.TemporaryDirectory(prefix="picoclaw-linux-smoke-") as work:
        scratch = pathlib.Path(work)
        password = "smoke-" + secrets.token_hex(16)
        password_file = scratch / "dashboard-password"
        password_file.write_text(password + "\n")
        password_file.chmod(0o600)
        if args.mode == "binary":
            smoke_binary(args.bin_directory.resolve(), args.chrome, scratch, password_file, password)
        else:
            smoke_docker(args.image, password_file, password)


if __name__ == "__main__":
    main()
