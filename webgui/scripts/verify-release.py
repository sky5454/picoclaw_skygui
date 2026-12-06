#!/usr/bin/env python3
"""Verify exact release package contents, Go build metadata, and native web startup."""

import argparse
import json
import os
import pathlib
import runpy
import secrets
import struct
import subprocess
import tarfile
import tempfile
import zipfile


ROOT = pathlib.Path(__file__).resolve().parents[1]
CORE_MODULE = "github.com/sipeed/picoclaw"
FORK_MODULE = "github.com/sky5454/picoclaw_afj"
WEB_COMMAND = "github.com/sky5454/picoclaw_skygui/webgui/cmd/picoclaw-web"
LICENSES = {
    "share/licenses/picoclaw/" + name
    for name in ("WebGUI-LICENSE", "WebGUI-NOTICE.md", "Core-LICENSE")
}
MARKER = ".picoclaw-portable"


def go_output(*args):
    return subprocess.check_output(
        ["go", *map(str, args)], cwd=ROOT, text=True, timeout=60,
        env={**os.environ, "GOWORK": "off"},
    )


def verify_pe(path, arch, subsystem):
    with path.open("rb") as executable:
        dos = executable.read(64)
        assert dos[:2] == b"MZ", path
        executable.seek(struct.unpack_from("<I", dos, 60)[0])
        pe = executable.read(24 + 70)
    assert pe[:4] == b"PE\0\0", path
    assert struct.unpack_from("<H", pe, 4)[0] == {"amd64": 0x8664, "arm64": 0xAA64}[arch], path
    assert struct.unpack_from("<H", pe, 24)[0] == 0x20B, path
    assert struct.unpack_from("<H", pe, 24 + 68)[0] == subsystem, path


def verify_binaries(root, platform, arch, pin):
    suffix = ".exe" if platform == "windows" else ""
    core = root / "bin" / ("picoclaw" + suffix)
    web = root / "bin" / ("picoclaw-web" + suffix)
    core_info = json.loads(go_output("version", "-m", "-json", core))
    web_info = json.loads(go_output("version", "-m", "-json", web))
    assert core_info["Path"] == CORE_MODULE + "/cmd/picoclaw"
    assert web_info["Path"] == WEB_COMMAND
    for info in (core_info, web_info):
        settings = {entry["Key"]: entry["Value"] for entry in info["Settings"]}
        assert settings["GOOS"] == platform and settings["GOARCH"] == arch, settings
        assert settings["CGO_ENABLED"] == "0"
        assert info["GoVersion"] == go_output("env", "GOVERSION").strip()
    web_core = next(dep for dep in web_info["Deps"] if dep["Path"] == CORE_MODULE)
    for module in (core_info["Main"], web_core):
        assert module["Replace"]["Path"] == FORK_MODULE
        assert module["Replace"]["Version"] == pin
    if platform == "windows":
        verify_pe(core, arch, subsystem=3)
        verify_pe(web, arch, subsystem=3)
        assert (root / MARKER).read_bytes() == b"PicoClaw portable installation v1\n"
    return core, web


def unpack_release(archive, output, platform, arch):
    name = f"PicoClaw-WebGUI-{platform}-{arch}"
    suffix = ".exe" if platform == "windows" else ""
    files = LICENSES | {"bin/picoclaw" + suffix, "bin/picoclaw-web" + suffix}
    if platform == "windows":
        files.add(MARKER)
    expected = {f"{name}/{filename}" for filename in files}
    if platform == "windows":
        with zipfile.ZipFile(archive) as contents:
            actual = [entry.filename for entry in contents.infolist() if not entry.is_dir()]
            assert len(actual) == len(expected) and set(actual) == expected, actual
            for filename in sorted(expected):
                contents.extract(filename, output)
    else:
        with tarfile.open(archive, "r:gz") as contents:
            actual = [entry.name for entry in contents.getmembers() if not entry.isdir()]
            assert len(actual) == len(expected) and set(actual) == expected, actual
            for filename in sorted(expected):
                entry = contents.getmember(filename)
                assert entry.isfile(), filename
                contents.extract(entry, output, filter="data")
    return output / name


def smoke_native(core, web, platform, scratch):
    # Reuse the browser smoke's HTTP client and readiness checks without requiring Chrome.
    smoke = runpy.run_path(str(ROOT / "scripts" / "linux-smoke.py"))
    env = {key: value for key, value in os.environ.items() if not key.upper().startswith("PICOCLAW_")}
    portable = platform == "windows"
    profile = web.parent.parent / "data" if portable else scratch / "profile"
    profile.mkdir()
    (profile / "config.json").write_text(json.dumps({
        "version": 3,
        "agents": {"defaults": {"workspace": str(profile / "workspace"), "model_name": ""}},
        "model_list": [], "channel_list": {},
        "heartbeat": {"enabled": False}, "devices": {"enabled": False}, "plugins": {"enabled": False},
    }), encoding="utf-8")
    password = secrets.token_hex(20)
    password_file = scratch / "dashboard-password"
    password_file.write_text(password, encoding="utf-8")
    port = smoke["open_port"]()
    command = [str(web), "-port", str(port), "-password-file", str(password_file)]
    if not portable:
        command.extend(("-home", str(profile)))
    log = scratch / "web.log"
    with log.open("wb") as output:
        child = subprocess.Popen(command, cwd=scratch, env=env, stdout=output, stderr=output)
        try:
            client = smoke["Client"](f"http://127.0.0.1:{port}")
            smoke["wait_for"]("packaged Web startup", lambda: smoke["ready"](client))
            assert b"<html" in client.expect("GET", "/launcher-login").lower()
            smoke["check_anonymous"](client, password)
            client.login(password)
            smoke["assert_model_disabled"](client.config())

            def check_gateway():
                status = json.loads(client.expect("GET", "/api/gateway/status"))
                return status.get("gateway_status") == "running"

            smoke["wait_for"]("packaged companion Core", check_gateway)
            record = json.loads((profile / ".picoclaw.pid").read_text(encoding="utf-8"))
            assert record["transport"] == "ipc" and not record.get("host") and not record.get("port")
            # An explicit home keeps the Linux CLI out of the default profile. On Windows,
            # use the portable default for both executables and verify the isolated cache.
            health_env = env if portable else {**env, "PICOCLAW_HOME": str(profile)}
            subprocess.run([str(core), "gateway", "health"], env=health_env, cwd=scratch, check=True, timeout=10)
            if portable:
                assert (web.parent.parent / "cache" / "tmp").is_dir()
        except BaseException:
            print(log.read_text(errors="replace")[-6000:], flush=True)
            raise
        finally:
            if child.poll() is None:
                if portable:
                    subprocess.run(["taskkill", "/PID", str(child.pid), "/T", "/F"], capture_output=True, timeout=10)
                else:
                    child.terminate()
                try:
                    child.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait(timeout=5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=pathlib.Path)
    parser.add_argument("platform", choices=["linux", "windows"])
    parser.add_argument("arch", choices=["amd64", "arm64"])
    parser.add_argument("--run-native", action="store_true")
    args = parser.parse_args()
    pin = go_output("list", "-mod=readonly", "-m", "-f", "{{.Replace.Version}}", CORE_MODULE).strip()
    archive_base = f"PicoClaw-WebGUI-{args.platform}-{args.arch}"
    extension = "zip" if args.platform == "windows" else "tar.gz"
    with tempfile.TemporaryDirectory(prefix="picoclaw-release-") as temporary:
        scratch = pathlib.Path(temporary)
        root = unpack_release(args.directory / f"{archive_base}.{extension}", scratch, args.platform, args.arch)
        core, web = verify_binaries(root, args.platform, args.arch, pin)
        if args.platform == "windows" and args.arch == "amd64":
            original = (args.directory / "picoclaw.exe").read_bytes()
            assert core.read_bytes() == original, "standalone and portable Core differ"
            installer = args.directory / f"{archive_base}-setup.exe"
            verify_pe(installer, "amd64", subsystem=2)
            with zipfile.ZipFile(installer) as setup:
                assert set(setup.namelist()) == {"bin/picoclaw.exe", "bin/picoclaw-desktop.exe"}
                assert setup.read("bin/picoclaw.exe") == original, "installer and portable Core differ"
        if args.run_native:
            smoke_native(core, web, args.platform, scratch)
    print(f"Verified {archive_base}.{extension} against {pin}", flush=True)


if __name__ == "__main__":
    main()
