"""Exercise the candidate loopback gateway on a native Folio/cc-sandbox host."""
import argparse
import http.client
import http.server
import importlib.util
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile
import threading
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from uuid import uuid4


def docker(*args):
    return subprocess.check_output(["docker", *args], timeout=45, text=True).strip()


def request(url, token, body=None, method="POST"):
    headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json"}
    req = Request(url, headers=headers, method=method,
                  data=json.dumps(body).encode() if body is not None else None)
    with urlopen(req, timeout=70) as response:
        return json.load(response)


def preview(port, token, report_id):
    with socket.create_connection(("127.0.0.1", port), timeout=10) as tunnel:
        tunnel.settimeout(10)
        tunnel.sendall(("CONNECT /" + report_id + " HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer " + token + "\r\n\r\n").encode())
        with tunnel.makefile("rb") as reply:
            assert b" 200 " in reply.readline()
            while reply.readline() not in (b"\r\n", b""):
                pass
        tunnel.sendall(b"GET /receipt.txt HTTP/1.1\r\nHost: publication\r\nConnection: close\r\n\r\n")
        response = http.client.HTTPResponse(tunnel)
        response.begin()
        assert response.status == 200
        return response.read().decode()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--gateway", type=Path, required=True)
    parser.add_argument("--temporary-directory", type=Path, required=True)
    args = parser.parse_args()
    module = importlib.util.spec_from_file_location("folio_candidate_gateway", args.gateway)
    gateway = importlib.util.module_from_spec(module)
    module.loader.exec_module(gateway)
    sandbox_token = Path("/etc/cc-sandbox/token").read_text().strip()
    sandbox_url = "http://127.0.0.1:8123"
    repo = "folio-lease-" + uuid4().hex[:12]
    service_ids = [str(uuid4()), str(uuid4())]
    volumes = ["cc-work-" + repo, "cc-state-" + repo]
    assert not docker("ps", "-aq", "--filter", "name=^/ccsb-" + repo + "$")
    assert not any(v in docker("volume", "ls", "-q").splitlines() for v in volumes)
    with tempfile.TemporaryDirectory(dir=args.temporary_directory, prefix="report-lease-") as temp:
        gateway.STATE_DIR = Path(temp, "leases")
        gateway.TOKEN = str(Path(temp, "gateway-token"))
        token = secrets.token_hex(32)
        Path(gateway.TOKEN).write_text(token)
        os.chmod(gateway.TOKEN, 0o600)
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), gateway.Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        port = server.server_port
        base = "http://127.0.0.1:" + str(port)
        print("Candidate gateway bound to loopback port", port, "for", repo, flush=True)
        try:
            request(sandbox_url + "/sandbox/start", sandbox_token, {"repo": repo})
            marker = "Folio lease fixture " + repo
            subprocess.run(["docker", "exec", "-i", "ccsb-" + repo, "python3", "-c",
                            "from pathlib import Path; import sys; Path('/work/receipt.txt').write_bytes(sys.stdin.buffer.read())"],
                           input=marker.encode(), check=True, timeout=15)
            for index, report_id in enumerate(service_ids):
                config = {"id": report_id, "repo": repo, "cwd": "/work", "port": 8080, "ttl": 300,
                          "command": "python3 -m http.server 8080 --bind 0.0.0.0"}
                started = request(base + "/start", token, config)
                assert started["state"] == "running"
                assert preview(port, token, report_id) == marker
                info = json.loads(docker("inspect", gateway.PREFIX + report_id))[0]
                assert info["Config"]["Labels"]["folio.repo"] == repo
                assert info["HostConfig"]["ReadonlyRootfs"]
                assert len(info["Mounts"]) >= 1
                assert [(m["Destination"], m["RW"]) for m in info["Mounts"] if m["Type"] == "volume"] == [("/work", False)]
                if index == 0:
                    renewed = request(base + "/renew", token, {"id": report_id, "expected": started["expiresAt"]})
                    assert renewed["expiresAt"] == started["expiresAt"] + 7200
                    status = request(base + "/status", token, {"id": report_id})
                    assert status == renewed
                    try:
                        request(base + "/renew", token, {"id": report_id, "expected": started["expiresAt"]})
                    except HTTPError as e:
                        assert e.code == 400
                    else:
                        raise AssertionError("Stale renewal extended the service twice")
                    assert preview(port, token, report_id) == marker
                    print("PASS real service HTTP, read-only workspace, renewal, persisted deadline and stale retry", flush=True)
                request(base + "/stop", token, {"id": report_id})
                assert request(base + "/status", token, {"id": report_id})["state"] == "stopped"
                assert not docker("ps", "-aq", "--filter", "name=^/" + gateway.PREFIX + report_id + "$")
            print("PASS same-workspace re-publication with a new service ID and explicit stop", flush=True)
        finally:
            try:
                for report_id in service_ids:
                    request(base + "/stop", token, {"id": report_id})
                request(sandbox_url + "/sandbox/stop", sandbox_token, {"repo": repo})
                for v in volumes:
                    if v in docker("volume", "ls", "-q").splitlines():
                        request(sandbox_url + "/volumes/" + v, sandbox_token, method="DELETE")
            finally:
                server.shutdown()
                server.server_close()
                thread.join(timeout=2)
        assert not thread.is_alive()
        for name in ["ccsb-" + repo, *(gateway.PREFIX + i for i in service_ids)]:
            assert not docker("ps", "-aq", "--filter", "name=^/" + name + "$")
        assert not any(v in docker("volume", "ls", "-q").splitlines() for v in volumes)
        assert not gateway.STATE_DIR.exists() or not list(gateway.STATE_DIR.iterdir())
        print("PASS ephemeral listener closed; two publication containers, test sandbox, volumes and leases removed", flush=True)


if __name__ == "__main__":
    main()
