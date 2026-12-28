#!/usr/bin/env python3
"""One isolated Docker acceptance run. Only the forwarding socket sees a host port."""

import base64
import json
import os
import pathlib
import shutil
import signal
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
import uuid
from contextlib import ExitStack

ROOT = pathlib.Path(__file__).resolve().parent.parent
BASE = "node:22-alpine@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32"
PG = "postgres:17-alpine@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325"
PREFIX = "mcp-smoke-" + uuid.uuid4().hex
COMMON = [
    "--read-only",
    "--user",
    "12345:12345",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
]
DATABASE = "host=db port=5432 dbname=postgres user=postgres password=synthetic-local sslmode=disable"
CREDENTIALS = {
    "abra-flexi": "https://203.0.113.10/c/fixture|fixture:synthetic",
    "byzdata": "",
    "cnb": "",
    "fakturoid": "fixture:client:synthetic",
    "fio": "",  # Use a file for the shared credential.
    "postgres": DATABASE,
    "toggl": "synthetic_tls_fixture",
    "vies": "",
}
FINANCE = {"fio": "fioapi.fio.cz", "cnb": "api.cnb.cz", "vies": "ec.europa.eu"}
TLS_HOSTS = {"toggl": "api.track.toggl.com", **FINANCE}
MARKERS = [
    "never_return_this", "fixture_fio_account", "fixture_fio_note", "synthetic-service",
    "fioapi.fio.cz/v1/rest/",
    *(key * 64 for key in "ABCDEFGHI"),
    *(base64.urlsafe_b64encode((key * 64).encode()).decode().rstrip("=") for key in "ABCDEFGHI"),
]


def check_markers(*streams):
    if any(marker in stream for stream in streams for marker in MARKERS):
        raise RuntimeError("Private fixture data in test output")


def run(args, timeout=30, cwd=ROOT, check_output=False, **kwargs):
    with subprocess.Popen(
        args,
        cwd=cwd,
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        start_new_session=True,
        **kwargs,
    ) as child:
        try:
            out, err = child.communicate(timeout=timeout)
        except BaseException:
            if child.poll() is None:
                os.killpg(child.pid, signal.SIGKILL)
            raise
        if check_output:
            check_markers(out, err)
        if child.returncode:
            raise RuntimeError(f"{args[0]} failed: {err[-4000:]} {out[-1000:]}")
        return out.strip()


def docker(*args, timeout=30):
    return run(["docker", *args], timeout=timeout)


def build(stack, id, context="."):
    print(f"Building {id}", flush=True)
    tag = f"{PREFIX}/{id}:test"
    stack.callback(remove_image, tag)
    args = []
    if id in ("bundle", "catalog"):
        args = ["-f", f"Dockerfile.{id}"]
    elif id != "crm":
        args = ["-f", "Dockerfile.connector", "--build-arg", f"CONNECTOR={id}"]
    docker("buildx", "build", "--load", "-t", tag, *args, context, timeout=600)
    return docker("image", "inspect", tag, "--format", "{{.Id}}")


def remove_image(tag):
    if docker("image", "ls", "-q", tag):
        docker("image", "rm", tag)


def remove_container(name):
    if docker("ps", "-aq", "--filter", f"name=^/{name}$"):
        docker("rm", "-fv", name)


def start(stack, suffix, *args, network=PREFIX, interactive=False):
    name = f"{PREFIX}-{suffix}"
    stack.callback(remove_container, name)
    command = ["create", "-i"] if interactive else ["run", "-d"]
    docker(*command, "--name", name, "--network", network, *args, timeout=150)
    return name


def inspect(name, isolated=False):
    info = json.loads(docker("inspect", name))[0]
    if isolated and set(info["NetworkSettings"]["Networks"]) != {PREFIX}:
        raise RuntimeError("Expected only the internal test network")
    if (
        info["Config"]["User"] != "12345:12345"
        or not info["HostConfig"]["ReadonlyRootfs"]
        or any(m["RW"] for m in info["Mounts"])
    ):
        raise RuntimeError("Expected arbitrary UID and read-only filesystem")
    return info["Image"]


def fixtures(stack, p):
    # Only the relay joins both networks. The server alias exists on the internal network only.
    relay = start(
        stack,
        "relay",
        *COMMON,
        "-p",
        "127.0.0.1::8080",
        BASE,
        "node",
        "-e",
        """
      const net=require('node:net');
      net.createServer(socket=>{
        const upstream=net.connect(8080,'target');
        socket.on('error',()=>upstream.destroy()).on('close',()=>upstream.destroy());
        upstream.on('error',()=>socket.destroy()).on('close',()=>socket.destroy());
        socket.pipe(upstream).pipe(socket);
      }).listen(8080,'0.0.0.0');""",
        network="bridge",
    )
    docker("network", "connect", PREFIX, relay)
    port = docker("port", relay, "8080/tcp").rsplit(":", 1)[1]
    db = start(
        stack,
        "postgres-db",
        "--network-alias",
        "db",
        "--tmpfs",
        "/var/lib/postgresql/data:rw,size=256m",
        "-e",
        "POSTGRES_PASSWORD=synthetic-local",
        PG,
    )
    docker(
        "exec",
        db,
        "sh",
        "-c",
        "until pg_isready -h 127.0.0.1 -U postgres; do sleep 0.2; done",
    )
    return port, tls_fixture(stack, p)


def tls_fixture(stack, p):
    def openssl(*args):
        run(["openssl", *args], cwd=p)

    # Keep the CA key outside the only directory shared with the provider.
    openssl(
        "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
        "-keyout", "../ca.key", "-out", "ca.crt", "-subj", "/CN=Synthetic MCP smoke CA",
    )
    openssl(
        "req", "-newkey", "rsa:2048", "-nodes", "-keyout", "server.key",
        "-out", "../server.csr", "-subj", "/CN=fixture",
    )
    names = ",".join("DNS:" + host for host in TLS_HOSTS.values())
    (p.parent / "ext.cnf").write_text(f"subjectAltName={names}\n")
    openssl(
        "x509", "-req", "-in", "../server.csr", "-CA", "ca.crt", "-CAkey", "../ca.key",
        "-CAcreateserial", "-CAserial", "../ca.srl", "-out", "server.crt",
        "-days", "1", "-extfile", "../ext.cnf",
    )
    rates = "cnb-2025-01-03.json.txt"
    shutil.copyfile(ROOT / "scripts/smoke-provider.mjs", p / "server.mjs")
    shutil.copyfile(ROOT / "fixtures" / rates, p / rates)
    sample = p.parent / "fio-token"
    sample.write_text("A" * 64 + "\n")
    sample.chmod(0o644)
    files = ("server.mjs", "server.key", "server.crt", "ca.crt", rates)
    for name in files:
        (p / name).chmod(0o644)
    # Check Unix modes before Docker Desktop can mask missing access for UID 12345.
    expected = {p: 0o711, p.parent / "catalog": 0o711, p.parent / "ca.key": 0o600, sample: 0o644}
    for name in files:
        expected[p / name] = 0o644
    for path, mode in expected.items():
        actual = path.stat().st_mode & 0o777
        if actual != mode:
            raise RuntimeError(f"{path.name}: expected {mode:04o}, got {actual:04o}")
    provider = start(
        stack,
        "tls",
        *(arg for host in TLS_HOSTS.values() for arg in ("--network-alias", host)),
        *COMMON,
        "--mount",
        f"type=bind,src={p},dst=/fixture,readonly",
        BASE,
        "node",
        "/fixture/server.mjs",
    )
    if inspect(provider, isolated=True) != docker("image", "inspect", BASE, "--format", "{{.Id}}"):
        raise RuntimeError("Unexpected provider image")
    return provider


def transcript(name):
    # Check both streams. Only stdout contains protocol messages or provider events.
    return run(["docker", "logs", name], check_output=True).splitlines()


def check_stdio(name):
    lines = transcript(name)
    if not lines:
        raise RuntimeError("Missing stdio transcript")
    for line in lines:
        if json.loads(line).get("jsonrpc") != "2.0":
            raise RuntimeError("Non-JSON-RPC stdout")


def finance_calls(stack, id, image, port, args, server, provider):
    # Leave the original offline stdio check intact. This second client needs HTTPS.
    pipe = start(stack, id + "-tls", *args, image, "--stdio", interactive=True)
    observed = {"http": inspect(server, isolated=True), "stdio": inspect(pipe, isolated=True)}
    observed["calls"] = json.loads(
        run(
            ["node", "scripts/finance-smoke.mjs", id, port, pipe],
            timeout=90,
            check_output=True,
        )
    )
    transcript(server)
    check_stdio(pipe)
    # Docker can deliver the close event just after the client receives TIMEOUT.
    deadline = time.monotonic() + 2
    while f"{id}-closed" not in transcript(provider):
        if time.monotonic() >= deadline:
            raise RuntimeError(f"{id}: no provider close event after timeout")
        time.sleep(0.1)
    # Stopping the HTTP connector would also close its sockets.
    if docker("inspect", server, "--format", "{{.State.Running}}") != "true":
        raise RuntimeError(f"{id}: connector stopped before cancellation check")
    print(id, "TLS calls", observed["calls"], flush=True)
    return observed


def connector(id, image, port, paths, oauth, p, provider, receipt):
    args = [
        *COMMON,
        "-e",
        "MCP_ACCESS_TOKEN=synthetic-service-token",
        "-e",
        "MCP_ALLOWED_HOSTS=127.0.0.1",
    ]
    credential = CREDENTIALS.get(id, "synthetic-fixture")
    if not oauth and credential:
        args += ["-e", f"MCP_UPSTREAM_CREDENTIAL={credential}"]
    if id == "fio":
        args += [
            "--mount",
            f"type=bind,src={p.parent}/fio-token,dst=/fio-token,readonly",
            "-e",
            "MCP_UPSTREAM_CREDENTIAL_FILE=/fio-token",
        ]
    if id in TLS_HOSTS:
        args += [
            "--mount",
            f"type=bind,src={p}/ca.crt,dst=/ca.crt,readonly",
            "-e",
            "NODE_EXTRA_CA_CERTS=/ca.crt",
        ]
    with ExitStack() as stack:
        server = start(stack, id, "--network-alias", "target", *args, image)
        stdio = (
            ""
            if oauth
            else start(
                stack,
                id + "-stdio",
                *args,
                image,
                "--stdio",
                network="none",
                interactive=True,
            )
        )
        try:
            checks = json.loads(
                run(
                    ["node", "scripts/container-smoke.mjs", id, port, stdio, *paths],
                    timeout=100,
                    check_output=id in FINANCE,
                )
            )
        except Exception:
            try:
                logs = subprocess.run(
                    ["docker", "logs", "--tail", "10", server],
                    stderr=subprocess.STDOUT,
                    stdout=subprocess.PIPE,
                    text=True,
                    timeout=30,
                    check=False,
                )
                check_markers(logs.stdout)
                print(logs.stdout, flush=True)
            except (OSError, subprocess.TimeoutExpired) as error:
                print(f"Could not read server logs: {error}", flush=True)
            raise
        if id == "toggl":
            # Reuse the same image and endpoint without the synthetic trust root.
            docker(
                "exec",
                "-e",
                "NODE_EXTRA_CA_CERTS=",
                server,
                "node",
                "--input-type=module",
                "--eval",
                """
              try{await fetch('https://api.track.toggl.com/api/v9/me');process.exit(2)}
              catch(e){if(!['UNABLE_TO_VERIFY_LEAF_SIGNATURE','SELF_SIGNED_CERT_IN_CHAIN'].includes(e.cause?.code))throw e}""",
            )
        observed = {"http": inspect(server)}
        if stdio:
            observed["stdio"] = inspect(stdio)
            check_stdio(stdio)
        if id in FINANCE:
            receipt["finance"][id] = finance_calls(stack, id, image, port, args, server, provider)
        for check in checks:
            check["image"] = observed[
                "stdio" if check["protocol"] == "stdio" else "http"
            ]
        print(
            id,
            [(c["route"], c["protocol"], len(c["names"])) for c in checks],
            flush=True,
        )
        return checks


def catalog(image, port, ids, p):
    manifest = p / "manifest.json"
    shutil.copyfile(ROOT / "fixtures/catalog.v1.json", manifest)
    manifest.chmod(0o644)
    origin = f"http://127.0.0.1:{port}"

    def request(path, expected=200):
        req = urllib.request.Request(
            origin + path, headers={"Authorization": "Bearer synthetic-catalog-token"}
        )
        deadline = time.monotonic() + 15
        while True:
            try:
                with urllib.request.urlopen(req, timeout=2) as response:
                    if response.status == expected:
                        return json.load(response)
            except urllib.error.HTTPError as error:
                if error.code == expected:
                    return
                if path != "/health" or error.code != 503:
                    raise
            except OSError:
                if time.monotonic() >= deadline:
                    raise
            if time.monotonic() >= deadline:
                raise RuntimeError(f"Catalog did not return {expected}")
            time.sleep(0.1)

    with ExitStack() as stack:
        name = start(
            stack,
            "catalog",
            "--network-alias",
            "target",
            *COMMON,
            "--mount",
            f"type=bind,src={p},dst=/fixture,readonly",
            "-e",
            "MCP_CATALOG_MANIFEST=/fixture/manifest.json",
            "-e",
            "MCP_ACCESS_TOKEN=synthetic-catalog-token",
            "-e",
            "MCP_ALLOWED_HOSTS=127.0.0.1",
            image,
        )
        for content, status, wanted in [
            (None, 200, ids),
            ("invalid", 503, None),
            ('{"schemaVersion":1,"servers":[]}', 200, []),
        ]:
            if content:
                updated = p / "next.json"
                updated.write_text(content)
                updated.chmod(0o644)
                updated.replace(manifest)
            request("/health", status)
            data = request("/catalog/v1/servers", status)
            if wanted is not None and sorted(
                s["id"] for s in data["servers"]
            ) != sorted(wanted):
                raise RuntimeError("Unexpected catalog inventory")
        if inspect(name) != image:
            raise RuntimeError("Unexpected catalog image")


def extras(stack, port, temp):
    env = {
        **os.environ,
        "MCP_SMOKE_NETWORK": PREFIX,
        "MCP_SMOKE_PORT": port,
        "TMPDIR": str(temp),
    }
    bundle = build(stack, "bundle")
    stack.callback(remove_container, PREFIX + "-bundle")
    print(
        run(
            ["node", "scripts/test-bundle.mjs"],
            timeout=150,
            env={**env, "MCP_BUNDLE_IMAGE": bundle, "MCP_SMOKE_DATABASE": DATABASE},
        ),
        flush=True,
    )
    stack.callback(remove_image, PREFIX + "/context:test")
    print(
        run(["node", "scripts/check-template-context.mjs"], timeout=210, env=env),
        flush=True,
    )
    crm = build(stack, "crm", "templates/typescript-crm")
    # The independent template owns its CLI. Route its Docker calls through the same sandbox.
    shim = temp / "docker"
    shutil.copyfile(ROOT / "scripts/crm-smoke-docker.py", shim)
    shim.chmod(0o755)
    env.update(PATH=f"{temp}:{os.environ['PATH']}", MCP_DOCKER=shutil.which("docker"))
    stack.callback(clean_crm)
    print(
        run(
            ["bun", "run", "check:file-secret", crm],
            cwd=ROOT / "templates/typescript-crm",
            timeout=120,
            env=env,
        ),
        flush=True,
    )


def clean_crm():
    for name in docker(
        "ps", "-a", "--filter", f"label=smoke={PREFIX}", "--format", "{{.Names}}"
    ).splitlines():
        remove_container(name)
    for volume in docker(
        "volume", "ls", "--filter", f"label=smoke={PREFIX}", "-q"
    ).splitlines():
        docker("volume", "rm", volume)


def main():
    inventory = json.loads(run(["node", "scripts/image-coverage.mjs"]))
    paths = inventory["paths"]
    oauth = inventory["oauth"]
    with ExitStack() as stack:
        temp = pathlib.Path(
            stack.enter_context(tempfile.TemporaryDirectory(prefix=PREFIX))
        )
        temp.chmod(0o711)
        for folder in ("tls", "catalog"):
            (temp / folder).mkdir(mode=0o700)
            (temp / folder).chmod(0o711)
        network = docker("network", "create", "--internal", PREFIX)
        stack.callback(docker, "network", "rm", network)
        if docker("network", "inspect", network, "--format", "{{.Internal}}") != "true":
            raise RuntimeError("Expected an internal network")
        port, provider = fixtures(stack, temp / "tls")
        receipt = {"images": {}, "checks": [], "finance": {}}
        for id, routes in paths.items():
            image = build(stack, id)
            receipt["images"][id] = image
            receipt["checks"].extend(
                connector(id, image, port, routes, id in oauth, temp / "tls", provider, receipt)
            )
        if docker("inspect", provider, "--format", "{{.State.Running}}") != "true":
            raise RuntimeError("HTTPS fixture stopped")
        receipt["events"] = transcript(provider)
        result = temp / "receipt.json"
        result.write_text(json.dumps(receipt))
        run(["node", "scripts/image-coverage.mjs", str(result)])
        catalog(
            build(stack, "catalog"), port, paths.keys() - set(oauth), temp / "catalog"
        )
        extras(stack, port, temp)
    if os.environ.get("MCP_CONTAINER_RECEIPT"):
        pathlib.Path(os.environ["MCP_CONTAINER_RECEIPT"]).write_text(
            json.dumps(receipt, indent=2) + "\n"
        )
    print(
        f"Verified {len(paths)} connectors, {sum(map(len, paths.values()))} HTTP routes, {len(receipt['checks'])} sessions"
    )
    calls = sum(sum(row["calls"].values()) for row in receipt["finance"].values())
    print(f"Verified {calls} finance calls against local HTTPS fixtures")


def terminate(*_):
    raise SystemExit(143)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, terminate)
    main()
