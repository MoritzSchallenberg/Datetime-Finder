"""Testumgebung: echtes Postgres (z. B. lokales Postgres oder `supabase start`).

TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/postgres pytest

Für jeden Testlauf wird eine frische Datenbank `datetool_test` angelegt,
mit Supabase-Ersatzobjekten (Rollen anon/authenticated/service_role,
auth.uid(), auth.users) versehen und alle Migrationen der Reihe nach eingespielt.
"""
from __future__ import annotations

import json
import os
import uuid
from pathlib import Path

import psycopg
import pytest

ROOT = Path(__file__).resolve().parent.parent
MIGRATIONS = sorted((ROOT / "supabase" / "migrations").glob("*.sql"))
DEMO_SEED = ROOT / "supabase" / "demo_seed.sql"
DEMO_REMOVE = ROOT / "supabase" / "demo_remove.sql"

BASE_URL = os.environ.get("TEST_DATABASE_URL")
TEST_DB = "datetool_test"

SUPABASE_STUBS = """
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key, email text);
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
"""


def _url_for(dbname: str) -> str:
    info = psycopg.conninfo.conninfo_to_dict(BASE_URL)
    info["dbname"] = dbname
    return psycopg.conninfo.make_conninfo(**info)


@pytest.fixture(scope="session")
def db_url():
    if not BASE_URL:
        pytest.skip("TEST_DATABASE_URL nicht gesetzt – Datenbanktests übersprungen.")
    with psycopg.connect(BASE_URL, autocommit=True) as c:
        c.execute(f"drop database if exists {TEST_DB} with (force)")
        c.execute(f"create database {TEST_DB}")
    url = _url_for(TEST_DB)
    with psycopg.connect(url, autocommit=True) as c:
        c.execute(SUPABASE_STUBS)
        for m in MIGRATIONS:
            c.execute(m.read_text(encoding="utf-8"))
        # Ausgangsstand der Aktivitäten sichern, damit jeder Test damit beginnt.
        c.execute("create table _activities_seed as select * from activities")
    return url


@pytest.fixture()
def db(db_url):
    """Verbindung mit sauberem Datenstand (Aktivitäten im Ausgangszustand)."""
    conn = psycopg.connect(db_url, autocommit=True)
    conn.execute("""
        truncate notifications, proposals, meetings, guest_windows, invitation_tokens,
                 invitations, admin_users restart identity cascade;
        truncate activities cascade;
        insert into activities overriding system value select * from _activities_seed;
        delete from auth.users;
        update app_settings set value = 'false' where key = 'email_enabled';
        update app_settings set value = '' where key in ('extra_program', 'ticket_note');
    """)
    # Feste "Jetzt"-Zeit für reproduzierbare Tests.
    conn.execute("set datetool.now = '2026-11-29 12:00:00+00'")
    yield conn
    conn.close()


class Helper:
    def __init__(self, conn, url):
        self.conn = conn
        self.url = url

    def q(self, sql, *args):
        return self.conn.execute(sql, args).fetchall()

    def one(self, sql, *args):
        row = self.conn.execute(sql, args).fetchone()
        return row[0] if row and len(row) == 1 else row

    def act(self, name):
        return self.one("select id from activities where name = %s order by kind = 'concrete' desc limit 1", name)

    def set_duration(self, name, minutes):
        self.conn.execute("update activities set duration_min = %s where name = %s", (minutes, name))

    def invitation(self, demo=False):
        inv = self.one("insert into invitations (is_demo) values (%s) returning id", demo)
        token = uuid.uuid4().hex + uuid.uuid4().hex
        self.conn.execute(
            "insert into invitation_tokens (invitation_id, token, token_hash) values (%s, %s, _hash_token(%s))",
            (inv, token, token))
        return inv, token

    def wish(self, spec):
        """spec: None -> offen für alles; "Name" -> ein Wunsch; dict(acts=[...], fav=, mode=, custom=)."""
        if spec is None:
            return {"activity_ids": [], "favorite_id": None, "mode": "open", "custom_text": ""}
        if isinstance(spec, str):
            spec = {"acts": [spec]}
        return {"activity_ids": [self.act(a) for a in spec.get("acts", [])],
                "favorite_id": self.act(spec["fav"]) if spec.get("fav") else None,
                "mode": spec.get("mode"), "custom_text": spec.get("custom", "")}

    def save(self, token, windows, message="", drink=False, key=None):
        """windows: Liste von (datum, beginn, ende[, wunsch-spec])."""
        payload = []
        for w in windows:
            date, start, end = w[:3]
            spec = w[3] if len(w) > 3 else None
            payload.append({"date": date, "start": start, "end": end, **self.wish(spec)})
        return self.one("select guest_save_availability(%s, %s::jsonb, %s, %s, %s)",
                        token, json.dumps(payload), message, drink, key or uuid.uuid4().hex)

    def window_id(self, start_iso):
        return self.one("select id from guest_windows where start_at = %s::timestamptz", start_iso)

    def confirm(self, window_id, date, start, end, activity="Minigolf", location="", note="", addon=""):
        return self.one("select admin_confirm_window(%s, %s, %s, %s, %s, %s, %s, %s, %s)",
                        window_id, date, start, end, self.act(activity), activity, location, note, addon)

    def admin(self):
        uid = str(uuid.uuid4())
        self.conn.execute("insert into auth.users (id, email) values (%s, 'admin@example.com')", (uid,))
        self.conn.execute("insert into admin_users values (%s)", (uid,))
        self.conn.execute("select set_config('request.jwt.claim.sub', %s, false)", (uid,))
        return uid


@pytest.fixture()
def H(db, db_url):
    return Helper(db, db_url)
