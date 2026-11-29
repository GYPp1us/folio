#!/usr/bin/env python3
"""Loopback-only Docker service gateway. No shell, arbitrary destination or host mount API."""
import calendar, http.server, http.client, json, os, re, select, socket, subprocess, threading, time, secrets, tempfile
from pathlib import Path
from urllib.parse import urlsplit

TOKEN = '/etc/cc-sandbox/token'
PREFIX = 'folio-report-'
ID = re.compile(r'^[a-f0-9-]{36}$')
REPO = re.compile(r'^[a-z0-9][a-z0-9_-]{0,47}$')
LOCK = threading.Lock()
STATE_DIR = Path(os.environ.get('STATE_DIRECTORY', '/var/lib/folio-reports'))

def expiry(info):
    labels = info['Config']['Labels']
    original = int(labels['folio.expires'])
    try:
        record = json.loads((STATE_DIR / labels['folio.publication']).read_text())
        if record['container'] == info['Id']:
            return min(int(record['expires']), started(info) + 86400)
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return original

def started(info):
    # Docker inspect timestamps are UTC; older containers have no folio.started label.
    label = info['Config']['Labels'].get('folio.started')
    return int(label) if label else calendar.timegm(time.strptime(info['Created'][:19], '%Y-%m-%dT%H:%M:%S'))

def renew(info, expected, now):
    old = expiry(info)
    if not info['State']['Running'] or old <= now:
        raise ValueError('服务已停止或到期，请重新发布')
    if old != expected:
        raise ValueError('有效期已更新，请刷新后重试')
    new = min(old + 7200, started(info) + 86400)
    if new <= old:
        raise ValueError('服务已达到 24 小时上限')
    STATE_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    name = None
    try:
        with tempfile.NamedTemporaryFile(mode='w', dir=STATE_DIR, delete=False) as f:
            name = f.name
            json.dump({'container': info['Id'], 'expires': new}, f)
            f.flush()
            os.fsync(f.fileno())
        os.replace(name, STATE_DIR / info['Config']['Labels']['folio.publication'])
    finally:
        if name and os.path.exists(name): os.unlink(name)
    return new

def docker(args):
    p = subprocess.run(['docker', *args], capture_output=True, timeout=40)
    if p.returncode: raise ValueError('Container operation failed')
    return p.stdout + p.stderr if args[0] == 'logs' else p.stdout

def inspect(id):
    if not ID.fullmatch(id): raise ValueError('Invalid publication')
    return json.loads(docker(['inspect', PREFIX + id]))[0]

def owned(id):
    info = inspect(id)
    if info['Config'].get('Labels', {}).get('folio.publication') != id: raise ValueError('Unknown publication')
    return info

def existing_publication(id):
    # An empty successful lookup means the container is gone. Daemon failures
    # must propagate so the application can retry without recording a false stop.
    names = docker(['ps', '-aq', '--filter', 'name=^/' + PREFIX + id + '$'])
    return owned(id) if names.strip() else None

def target(id):
    info = owned(id)
    if not info['State']['Running']: raise ValueError('Service is stopped')
    labels = info['Config']['Labels']
    if expiry(info) <= time.time(): raise ValueError('Service expired')
    return info['NetworkSettings']['Networks']['cc-sandbox']['IPAddress'], int(labels['folio.port'])

class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def log_message(self, *args): pass
    def auth(self):
        try:
            token = open(TOKEN).read().strip()
            return bool(token) and secrets.compare_digest(self.headers.get('Authorization', ''), 'Bearer ' + token)
        except OSError: return False
    def answer(self, code, data):
        body = json.dumps(data).encode()
        self.send_response(code); self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_POST(self):
        if not self.auth(): return self.answer(401, {'error': 'Unauthorized'})
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if size > 12000: raise ValueError('Body too large')
            b = json.loads(self.rfile.read(size))
            if self.path in ('/network/cut', '/network/restore'):
                repo = b['repo']
                if not REPO.fullmatch(repo): raise ValueError('Invalid repository')
                names = docker(['ps', '-aq', '--filter', 'label=folio.repo=' + repo]).splitlines()
                for name in names:
                    info = json.loads(docker(['inspect', name.decode()]))[0]
                    pub = info['Config']['Labels'].get('folio.publication', '')
                    if not ID.fullmatch(pub): continue
                    connected = 'cc-sandbox' in info['NetworkSettings']['Networks']
                    if self.path.endswith('/cut') and connected: docker(['network', 'disconnect', '-f', 'cc-sandbox', PREFIX + pub])
                    if self.path.endswith('/restore') and not connected and info['State']['Running']: docker(['network', 'connect', 'cc-sandbox', PREFIX + pub])
                return self.answer(200, {'ok': True})
            id = b['id']
            if not ID.fullmatch(id): raise ValueError('Invalid publication')
            if self.path == '/start':
                repo, cwd, port = b['repo'], b['cwd'], int(b['port'])
                if not REPO.fullmatch(repo) or not (cwd == '/work' or cwd.startswith('/work/')) or '..' in cwd.split('/') or not 1024 <= port <= 65535: raise ValueError('Invalid configuration')
                source = json.loads(docker(['inspect', 'ccsb-' + repo]))[0]
                if not source['State']['Running'] or 'cc-sandbox' not in source['NetworkSettings']['Networks']: raise ValueError('Start the sandbox and restore its network before publishing a service')
                with LOCK:
                    active = docker(['ps', '-q', '--filter', 'label=folio.publication']).splitlines()
                    if len(active) >= 6: raise ValueError('Maximum six active services')
                    created = int(time.time())
                    expires = created + min(max(int(b.get('ttl', 7200)), 300), 86400)
                    docker(['volume', 'inspect', 'cc-work-' + repo])
                    args = ['run', '-d', '--name', PREFIX + id, '--label', 'folio.publication=' + id, '--label', 'folio.repo=' + repo,
                            '--label', 'folio.expires=' + str(expires), '--label', 'folio.started=' + str(created), '--label', 'folio.port=' + str(port),
                            '--network', 'cc-sandbox', '--memory', '384m', '--cpus', '0.5', '--pids-limit', '128',
                            '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--read-only',
                            '--tmpfs', '/tmp:rw,nosuid,nodev,size=128m,mode=1777',
                            '--mount', 'type=volume,src=cc-work-' + repo + ',dst=/work,readonly',
                            '--workdir', cwd, '-e', 'HOME=/tmp', '-e', 'CLAUDE_CONFIG_DIR=/tmp/.claude',
                            '-e', 'PORT=' + str(port), '-e', 'BASE_PATH=./', 'cc-sandbox:1', 'sh', '-c', b['command']]
                    docker(args)
                # A successful publish means the service actually accepts connections.
                try:
                    deadline = time.time() + 25
                    while True:
                        try:
                            host, p = target(id)
                            with socket.create_connection((host, p), timeout=1): break
                        except (OSError, ValueError):
                            if time.time() >= deadline: raise ValueError('Service did not become ready')
                            time.sleep(.3)
                except Exception:
                    docker(['rm', '-f', PREFIX + id]); raise
                return self.answer(200, {'state': 'running', 'expiresAt': expires})
            if self.path == '/stop':
                with LOCK:
                    if existing_publication(id): docker(['rm', '-f', PREFIX + id])
                    (STATE_DIR / id).unlink(missing_ok=True)
                return self.answer(200, {'ok': True})
            if self.path == '/renew':
                with LOCK:
                    expires = renew(owned(id), int(b['expected']), time.time())
                return self.answer(200, {'state': 'running', 'expiresAt': expires})
            if self.path == '/status':
                info = existing_publication(id)
                if not info: return self.answer(200, {'state': 'stopped'})
                expires = expiry(info)
                return self.answer(200, {'state': 'running' if info['State']['Running'] and expires > time.time() else 'stopped', 'expiresAt': expires})
            if self.path == '/logs':
                owned(id); return self.answer(200, {'text': docker(['logs', '--tail', '100', PREFIX + id]).decode(errors='replace')[-32000:]})
            return self.answer(404, {'error': 'Not found'})
        except Exception as e: return self.answer(400, {'error': str(e) if isinstance(e, ValueError) else 'Gateway operation failed'})
    def do_CONNECT(self):
        if not self.auth(): return self.answer(401, {'error': 'Unauthorized'})
        try:
            id = self.path.removeprefix('/')
            host, port = target(id)
            upstream = socket.create_connection((host, port), timeout=15)
        except Exception: return self.answer(502, {'error': 'Service unavailable'})
        self.send_response(200); self.end_headers(); self.wfile.flush()
        self.close_connection = True
        self.connection.settimeout(None); upstream.settimeout(None)
        try:
            while True:
                ready, _, _ = select.select([self.connection, upstream], [], [], 600)
                if not ready: break
                for source in ready:
                    data = source.recv(65536)
                    if not data: return
                    (upstream if source is self.connection else self.connection).sendall(data)
        finally: upstream.close()

def reap():
    while True:
        try:
            names = docker(['ps', '-aq', '--filter', 'label=folio.publication']).splitlines()
            for name in names:
                info = json.loads(docker(['inspect', name.decode()]))[0]
                id = info['Config']['Labels'].get('folio.publication', '')
                if ID.fullmatch(id) and expiry(info) <= time.time():
                    with LOCK:
                        if expiry(owned(id)) <= time.time():
                            docker(['rm', '-f', PREFIX + id])
                            (STATE_DIR / id).unlink(missing_ok=True)
        except Exception: pass
        time.sleep(30)

if __name__ == '__main__':
    threading.Thread(target=reap, daemon=True).start()
    http.server.ThreadingHTTPServer(('127.0.0.1', 8124), Handler).serve_forever()
