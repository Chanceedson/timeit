"""Anonymous browser workspaces. Only a digest of the bearer cookie is stored."""
import hashlib
import os
import re
import secrets
from contextvars import ContextVar
from pathlib import Path
from threading import Lock

from dotenv import dotenv_values
from fastapi import HTTPException, Request
from fastapi.responses import JSONResponse
from psycopg import Error
from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool

ROOT = Path(__file__).resolve().parent.parent
URL = (os.getenv('DATABASE_URL') or dotenv_values(ROOT / '.env.local').get('DATABASE_URL')
       or dotenv_values(ROOT / '.env').get('DATABASE_URL'))
current = ContextVar('workspace', default=None)
_pool = None
_lock = Lock()


def pool():
    global _pool
    with _lock:
        if _pool is None:
            db = ConnectionPool(URL, min_size=0, max_size=4, timeout=15,
                                check=ConnectionPool.check_connection,
                                kwargs={'prepare_threshold': None, 'connect_timeout': 10})
            try:
                with db.connection() as conn:
                    conn.execute('''CREATE TABLE IF NOT EXISTS timetable_workspaces (
                        id text PRIMARY KEY, dataset jsonb, rules jsonb, schedule jsonb,
                        revision bigint NOT NULL DEFAULT 0,
                        expires timestamptz NOT NULL DEFAULT now() + interval '30 days')''')
            except Exception:
                db.close()
                raise
            _pool = db
        return _pool


async def identify(request: Request, call_next):
    api = request.url.path.startswith('/api/')
    if not URL or not (api or 'text/html' in request.headers.get('accept', '') or request.url.path == '/'):
        return await call_next(request)
    if api and request.method != 'GET' and request.headers.get('sec-fetch-site') == 'cross-site':
        return JSONResponse({'detail': 'Cross-site changes are not allowed.'}, 403)
    secure = request.url.hostname not in ('localhost', '127.0.0.1', '::1')
    name = '__Host-set-workspace' if secure else 'set-workspace'
    token = request.cookies.get(name, '')
    if not re.fullmatch('[A-Za-z0-9_-]{43}', token):
        token = secrets.token_urlsafe(32)
    state = current.set(hashlib.sha256(token.encode()).hexdigest())
    try:
        response = await call_next(request)
    except Error:
        return JSONResponse({'detail': 'Workspace storage unavailable. Please retry.'}, 503)
    finally:
        current.reset(state)
    response.headers['Cache-Control'] = 'private, no-store'
    response.set_cookie(name, token, max_age=30*86400, httponly=True, secure=secure, samesite='lax')
    return response


def read():
    with pool().connection() as conn:
        row = conn.execute('''UPDATE timetable_workspaces SET expires=now()+interval '30 days'
            WHERE id=%s AND expires>now() RETURNING dataset, rules, revision''', (current.get(),)).fetchone()
        return row or (None, None, 0)


def save(dataset=None, rules=None):
    with pool().connection() as conn:
        conn.execute('DELETE FROM timetable_workspaces WHERE expires<=now()')
        conn.execute('''INSERT INTO timetable_workspaces (id, dataset, rules, revision)
            VALUES (%s,%s,%s,1) ON CONFLICT (id) DO UPDATE SET
            dataset=coalesce(excluded.dataset,timetable_workspaces.dataset),
            rules=coalesce(excluded.rules,timetable_workspaces.rules),
            revision=timetable_workspaces.revision+1, schedule=NULL, expires=excluded.expires''',
            (current.get(), Jsonb(dataset.model_dump(mode='json')) if dataset else None,
             Jsonb(rules.model_dump(mode='json')) if rules else None))


def save_schedule(revision, snapshot):
    with pool().connection() as conn:
        if not conn.execute('''UPDATE timetable_workspaces SET schedule=%s
            WHERE id=%s AND revision=%s AND expires>now()''',
            (Jsonb(snapshot), current.get(), revision)).rowcount:
            raise HTTPException(409, 'Data changed during generation. Generate again.')


def snapshot():
    with pool().connection() as conn:
        row = conn.execute('''SELECT schedule, dataset, rules FROM timetable_workspaces
            WHERE id=%s AND expires>now()''', (current.get(),)).fetchone()
        return row or (None, None, None)
