"""Run the backend tests in several pytest processes at once.

    python scripts/test_parallel.py            # four parts
    python scripts/test_parallel.py -n 2 -x    # other options go to pytest

Each file runs whole in one process. Against a shared PostgreSQL test database
use plain `pytest`: the parts would change each other's rows.
"""
import argparse
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
TESTS = ROOT / 'tests'
NO_TESTS = 5  # pytest's exit code when a filter leaves a part empty


def split(count):
    """The files, largest first, each to the part with the least so far."""
    parts = [[0, []] for _ in range(count)]
    for path in sorted(TESTS.rglob('test_*.py'), key=lambda path: (-path.stat().st_size, path)):
        smallest = min(parts, key=lambda part: part[0])
        smallest[0] += path.stat().st_size
        smallest[1].append(path.as_posix())
    return [files for _, files in parts if files]


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('-n', type=int, default=min(4, os.cpu_count() or 1), help='how many at once')
    options, extra = parser.parse_known_args(argv)
    running = []
    with tempfile.TemporaryDirectory(prefix='uz-tests-', ignore_cleanup_errors=True) as folder:
        for number, files in enumerate(split(max(1, options.n))):
            output = open(Path(folder) / f'{number}.txt', 'w+b')
            command = [sys.executable, '-m', 'pytest', '-q', f'--basetemp={Path(folder) / str(number)}',
                       '-p', 'no:cacheprovider', *extra, *files]
            running.append((output, subprocess.Popen(command, cwd=ROOT, stdout=output, stderr=subprocess.STDOUT,
                                                     env={**os.environ, 'PYTHONUTF8': '1'})))
        codes = []
        for number, (output, process) in enumerate(running, 1):
            codes.append(process.wait())
            output.seek(0)
            print(f'--- part {number} of {len(running)}, exit code {codes[-1]}', flush=True)
            print(output.read().decode('utf-8', 'replace').encode(sys.stdout.encoding or 'utf-8', 'replace')
                  .decode(sys.stdout.encoding or 'utf-8'), flush=True)
            output.close()
    ran = [code for code in codes if code != NO_TESTS]
    return 0 if ran and not any(ran) else 1


if __name__ == '__main__':
    sys.exit(main())
