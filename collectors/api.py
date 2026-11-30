"""Authenticated reads used by collectors and operational checks."""
import os
from urllib.parse import urlsplit, urlunsplit

import requests


def get(url, *, transport=None, **options):
    parts = urlsplit(url)
    if not parts.path.startswith('/api/'):
        raise ValueError('Collector reads require an API path')
    url = urlunsplit(parts._replace(path='/api/admin/collector' + parts.path[len('/api'):]))
    headers = {**options.pop('headers', {}), 'X-Admin-Secret': os.getenv('ADMIN_API_SECRET', '').strip()}
    return (transport or requests.get)(url, headers=headers, allow_redirects=False, **options)
