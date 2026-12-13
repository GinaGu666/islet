"""Daily local snapshots of the lab only. No API credentials or companion files."""
from datetime import date
import os
from pathlib import Path
import tarfile


def backup(root):
    source = root / 'research'
    if not source.is_dir():
        return
    dest = root / 'lab-backups'
    dest.mkdir(mode=0o700, exist_ok=True)
    today = dest / (date.today().isoformat()+'.tar.gz')
    tmp = today.with_suffix('.tmp')
    with tarfile.open(tmp, 'w:gz') as out:
        for f in sorted(source.glob('*/**/*.json')):
            if f.is_file() and not f.is_symlink():
                out.add(f, arcname=str(f.relative_to(root)), recursive=False)
    with tarfile.open(tmp) as archive:
        for item in archive:
            archive.extractfile(item).read()
    tmp.replace(today)
    for old in sorted(dest.glob('????-??-??.tar.gz'), reverse=True)[14:]:
        old.unlink()


if __name__ == '__main__':
    os.umask(0o077)
    backup(Path(os.environ.get('DATA_DIR','/var/lib/islet-server')))
