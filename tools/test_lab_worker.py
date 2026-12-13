"""Run on the VPS as islet after starting the worker. Uses no keys or chat data."""
import http.client
import json
import socket


def run(code):
    client = http.client.HTTPConnection('localhost')
    client.sock = socket.socket(socket.AF_UNIX)
    client.sock.settimeout(42)
    client.sock.connect('/run/islet-lab/jobs.sock')
    client.request('POST', '/run', json.dumps({'code':code}))
    result = json.load(client.getresponse())
    client.close()
    return result


result = run("""
import os, pathlib, socket
from pathlib import Path
assert os.getuid() == 65534
assert not os.getenv('OPENROUTER_KEY') and not os.getenv('ISLET_KEY')
assert not Path('/var/lib/islet-server').exists()
assert not Path('/var/run/docker.sock').exists()
assert {name for _,name in socket.if_nameindex()} == {'lo'}
assert os.statvfs('/').f_flag & os.ST_RDONLY
cg = Path('/sys/fs/cgroup')
assert int((cg/'memory.max').read_text()) <= 512*1024**2
assert int((cg/'pids.max').read_text()) <= 48
quota,period = map(int,(cg/'cpu.max').read_text().split())
assert quota/period <= 1
import numpy, scipy, statsmodels, pandas, sympy, matplotlib.pyplot as plt
plt.plot([1,2,3])
plt.savefig('/tmp/plot.png')
Path('/tmp/only_here').touch()
print(123)
""")
assert result.get('ok') and result['plot'].startswith('iVBOR') and '123' in result['output'], result.get('error') or result.get('output')
assert run("assert not __import__('os').path.exists('/tmp/only_here')")['ok']
assert not run('raise ValueError("test")')['ok']
assert '30' in run('import time; time.sleep(60)').get('error','')
assert run("print(1)")['ok']
print('isolated lab: ok')
