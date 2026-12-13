"""Single worker, separate OS account and rootless daemon. No public TCP port."""
import base64
import hashlib
import http.server
import json
import os
from pathlib import Path
import re
import secrets
import selectors
import socketserver
import stat
import struct
import subprocess
import time

SOCKET = Path('/run/islet-lab/jobs.sock')
DATA = Path('/var/lib/islet-lab/datasets')
IMAGE = 'islet-python:1'
DOCKER = '/usr/bin/docker'
NAME = re.compile(r'[a-zA-Z0-9_-]{1,90}\.(csv|tsv|json|txt)')


def command(name, image, source):
    args = [DOCKER, 'run', '--name', name, '--rm', '-i', '--pull=never',
            '--network=none', '--read-only', '--cap-drop=ALL',
            '--security-opt=no-new-privileges', '--user=65534:65534',
            '--cpus=1', '--memory=512m', '--memory-swap=512m', '--pids-limit=48',
            '--ulimit', 'fsize=8388608:8388608', '--ulimit', 'nofile=128:128',
            '--log-driver=none', '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=64m,mode=1777']
    if source:
        args += ['--mount', 'type=bind,source='+str(source)+',target=/data/input,readonly']
    return args + [image]


def run(job, image):
    code = job['code']
    if not isinstance(code, str) or not 0 < len(code) <= 12000:
        raise ValueError()
    filename = job.get('dataset')
    source = digest = None
    if filename:
        if not NAME.fullmatch(filename):
            raise ValueError()
        source = DATA / filename
        meta = source.lstat()
        if not stat.S_ISREG(meta.st_mode) or meta.st_size > 64*1024**2:
            raise ValueError()
        with source.open('rb') as f:
            digest = hashlib.file_digest(f, 'sha256').hexdigest()
    name = 'islet-job-' + secrets.token_hex(12)
    proc = subprocess.Popen(command(name, image, source), stdin=subprocess.PIPE,
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    end = time.monotonic()+30
    payload = json.dumps({'code':code}).encode()
    raw = bytearray()
    try:
        with selectors.DefaultSelector() as sel:
            sel.register(proc.stdout, selectors.EVENT_READ)
            sel.register(proc.stdin, selectors.EVENT_WRITE)
            while True:
                ready = sel.select(max(0, end-time.monotonic()))
                if not ready or time.monotonic() >= end:
                    return {'error':'计算超过30秒，已请求清理'}
                for key, _ in ready:
                    if key.fileobj == proc.stdin:
                        payload = payload[os.write(proc.stdin.fileno(), payload[:4096]):]
                        if not payload:
                            sel.unregister(proc.stdin)
                            proc.stdin.close()
                        continue
                    part = os.read(proc.stdout.fileno(), 65536)
                    if not part:
                        break
                    raw.extend(part)
                    if len(raw) > 590000:
                        return {'error':'计算输出过大'}
                else:
                    continue
                break
        if proc.wait(timeout=2):
            return {'error':'容器执行失败，请检查资源或镜像'}
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait(timeout=2)
            subprocess.run([DOCKER, 'rm', '-f', name], capture_output=True, timeout=4)
        proc.stdout.close()
        proc.stdin.close()
    r = json.loads(raw)
    plot = r.get('plot')
    if plot:
        data = base64.b64decode(plot, validate=True)
        if (len(data)>350000 or data[:8]!=b'\x89PNG\r\n\x1a\n' or
                max(struct.unpack('>II', data[16:24])) > 4096):
            return {'error':'图表必须是小于350 KB、宽高不超过4096的 PNG'}
    return dict(ok=r['ok'] is True, output=str(r['output'])[:6100],
                plot=plot or None, sha256=digest, image=image)


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        self.connection.settimeout(5)
        try:
            size = int(self.headers['Content-Length'])
            if not 0 < size <= 100000:
                raise ValueError()
            job = json.loads(self.rfile.read(size))
            if job.get('list') is True:
                result = {'datasets':sorted(p.name for p in DATA.iterdir()
                          if NAME.fullmatch(p.name) and not p.is_symlink() and p.is_file())[:200]}
            else:
                result = run(job, self.server.image)
        except Exception:
            result = {'error':'计算请求失败，检查输入、数据集或隔离服务'}
        raw = json.dumps(result, ensure_ascii=False).encode()
        self.send_response(200)
        self.send_header('Content-Length',str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


def docker(*args):
    return subprocess.check_output([DOCKER,*args],text=True,timeout=10).strip()


if __name__ == '__main__':
    info = json.loads(docker('info','--format','{{json .}}'))
    if ('name=rootless' not in info['SecurityOptions'] or str(info['CgroupVersion'])!='2'
            or info['CgroupDriver']!='systemd' or not all(info.get(k) for k in
            ['MemoryLimit','CpuCfsQuota','PidsLimit'])):
        raise SystemExit('Require rootless Docker with systemd cgroup v2 limits')
    image = docker('image','inspect','--format','{{.Id}}',IMAGE)
    SOCKET.unlink(missing_ok=True)
    with socketserver.UnixStreamServer(str(SOCKET), Handler) as server:
        os.chmod(SOCKET,0o660)
        server.image = image
        server.serve_forever()
