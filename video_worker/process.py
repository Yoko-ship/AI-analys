"""Run background tools without opening Windows console windows."""
import subprocess
from sys import platform


def run(args, **kwargs):
    flags = subprocess.CREATE_NO_WINDOW if platform == 'win32' else 0
    return subprocess.run(args, creationflags=flags, **kwargs)
