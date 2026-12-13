"""Container entry point. All bytes returned to the service remain untrusted."""
import base64
import json
import os
import subprocess
import sys
from pathlib import Path

job = json.load(sys.stdin)
with open('/tmp/output.txt', 'wb') as stream:
    proc = subprocess.run([sys.executable, '-I', '-B', '-'], input=job['code'].encode(),
                          stdout=stream, stderr=subprocess.STDOUT)
with open('/tmp/output.txt', 'rb') as stream:
    output = stream.read(16001).decode(errors='replace')
if len(output) > 6000:
    output = output[:6000] + '\n[输出已截短]'
plot = None
if not proc.returncode and os.path.isfile('/tmp/plot.png'):
    with Path('/tmp/plot.png').open('rb') as stream:
        raw = stream.read(350001)
    if len(raw) <= 350000:
        plot = base64.b64encode(raw).decode()
    else:
        output += '\n[图片超过350 KB，未保存，请降低分辨率]'
print(json.dumps(dict(ok=proc.returncode == 0, output=output, plot=plot)))
