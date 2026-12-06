"""Compare executable source in two delivery archives without extracting files."""
import hashlib
import json
import sys
import tarfile
from pathlib import PurePosixPath

EXTENSIONS = {'.js', '.mjs', '.cjs', '.ps1', '.sh', '.py', '.cmd', '.bat'}


def inventory(archive):
    result = {}
    with tarfile.open(archive, 'r:gz') as package:
        for entry in package:
            path = PurePosixPath(entry.name)
            if path.is_absolute() or '..' in path.parts or '\\' in entry.name:
                raise ValueError('Unsafe archive path')
            if path.suffix not in EXTENSIONS:
                continue
            if not entry.isfile() or entry.name in result:
                raise ValueError('Non-regular or duplicate script entry')
            result[entry.name] = hashlib.sha256(package.extractfile(entry).read()).hexdigest()
    return result


def compare(before, after):
    left, right = inventory(before), inventory(after)
    return [dict(path=path, change='added' if path not in left else 'removed' if path not in right else 'modified',
                 before_sha256=left.get(path), after_sha256=right.get(path))
            for path in sorted(left.keys() | right.keys()) if left.get(path) != right.get(path)]


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit('Usage: compare-linkedin-scripts.py previous.tar.gz next.tar.gz')
    print(json.dumps({'scripts': compare(sys.argv[1], sys.argv[2])}, indent=2))
