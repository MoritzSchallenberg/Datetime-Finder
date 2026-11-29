-- =====================================================================
-- Datetool: Treffen mit Lara planen
-- Schema + serverseitige Terminlogik für Supabase (Postgres 15+).
--
-- Sicherheitsmodell:
--  * Alle Tabellen haben RLS ohne Policies -> kein direkter Tabellenzugriff
--    über die öffentliche API.
--  * Laras Seite ruft nur guest_*-Funktionen mit ihrem Einladungstoken auf.
--  * Der Verwaltungsbereich ruft admin_*-Funktionen auf; diese prüfen
--    serverseitig, ob der angemeldete Supabase-Benutzer in admin_users steht.
--  * Zeiten werden als timestamptz (eindeutige Zeitpunkte) gespeichert und
--    fachlich in Europe/Berlin interpretiert.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Tabellen
-- ---------------------------------------------------------------------
create table if not exists app_settings (
    key text primary key,
    value text not null
);

create table if not exists admin_users (
    user_id uuid primary key
);

create table if not exists activities (
    id bigint generated always as identity primary key,
    kind text not null check (kind in ('concrete', 'surprise', 'custom')),
    name text not null,
    description text not null default '',
    icon text not null default '',
    duration_min int check (duration_min is null or duration_min between 5 and 1440),
    location text not null default '',
    default_allowed boolean not null default false,
    sort_order int not null default 0,
    active boolean not null default true,
    updated_at timestamptz not null default now()
);

create table if not exists slots (
    id bigint generated always as identity primary key,
    start_at timestamptz not null,
    end_at timestamptz not null,
    note text not null default '',
    active boolean not null default true,
    is_demo boolean not null default false,
    updated_at timestamptz not null default now(),
    check (end_at > start_at)
);

create table if not exists slot_activities (
    slot_id bigint not null references slots(id) on delete cascade,
    activity_id bigint not null references activities(id) on delete cascade,
    primary key (slot_id, activity_id)
);

create table if not exists invitations (
    id bigint generated always as identity primary key,
    is_demo boolean not null default false,
    status text not null default 'active' check (status in ('active', 'disabled')),
    guest_notice text not null default '',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists invitation_tokens (
    id bigint generated always as identity primary key,
    invitation_id bigint not null references invitations(id) on delete cascade,
    token text not null,
    token_hash text not null unique,
    created_at timestamptz not null default now(),
    revoked_at timestamptz
);

create table if not exists responses (
    invitation_id bigint primary key references invitations(id) on delete cascade,
    slot_ids bigint[] not null default '{}',
    activity_ids bigint[] not null default '{}',
    custom_activity text not null default '',
    message text not null default '',
    alt_date date,
    alt_start time,
    alt_end time,
    surprise_picks jsonb not null default '{}',
    updated_at timestamptz not null default now()
);

create table if not exists meetings (
    id bigint generated always as identity primary key,
    invitation_id bigint not null references invitations(id) on delete cascade,
    status text not null check (status in ('confirmed', 'cancelled')),
    uid text not null unique,
    sequence int not null default 0,
    start_at timestamptz not null,
    end_at timestamptz not null,
    activity_id bigint,
    activity_name text not null,
    location text not null default '',
    slot_id bigint,
    source text not null,
    message text not null default '',
    idempotency_key text unique,
    change_note text not null default '',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    cancelled_at timestamptz,
    check (end_at > start_at)
);
-- Höchstens ein aktiver festgelegter Termin pro Einladung.
create unique index if not exists one_confirmed_meeting
    on meetings (invitation_id) where status = 'confirmed';

create table if not exists proposals (
    id bigint generated always as identity primary key,
    invitation_id bigint not null references invitations(id) on delete cascade,
    direction text not null check (direction in ('guest', 'host')),
    status text not null check (status in ('open', 'accepted', 'rejected', 'withdrawn')),
    option_key text not null default '',
    slot_id bigint,
    start_at timestamptz,
    end_at timestamptz,
    activity_kind text not null default 'concrete' check (activity_kind in ('concrete', 'custom', 'open')),
    activity_id bigint,
    activity_name text not null default '',
    location text not null default '',
    message text not null default '',
    decision_note text not null default '',
    idempotency_key text unique,
    created_at timestamptz not null default now(),
    decided_at timestamptz,
    meeting_id bigint
);

create table if not exists notifications (
    id bigint generated always as identity primary key,
    invitation_id bigint,
    kind text not null,
    title text not null,
    body text not null,
    dedupe_key text not null unique,
    created_at timestamptz not null default now(),
    read_at timestamptz,
    email_status text not null
        check (email_status in ('not_configured', 'pending', 'sending', 'sent', 'failed')),
    email_attempts int not null default 0,
    email_error text not null default '',
    email_updated_at timestamptz
);

alter table app_settings enable row level security;
alter table admin_users enable row level security;
alter table activities enable row level security;
alter table slots enable row level security;
alter table slot_activities enable row level security;
alter table invitations enable row level security;
alter table invitation_tokens enable row level security;
alter table responses enable row level security;
alter table meetings enable row level security;
alter table proposals enable row level security;
alter table notifications enable row level security;

-- ---------------------------------------------------------------------
-- Grunddaten (bekannte Werte). Dauern sind anpassbare Startwerte,
-- Treffpunkte bleiben leer, bis sie hinterlegt werden.
-- ---------------------------------------------------------------------
insert into app_settings (key, value) values
    ('host_name', 'Moritz'),
    ('guest_name', 'Lara'),
    ('extra_program', ''),
    ('email_enabled', 'false')
on conflict (key) do nothing;

insert into activities (kind, name, description, icon, duration_min, default_allowed, sort_order)
select * from (values
    ('concrete', 'Minigolf', 'Gemeinsam eine Runde spielen.', '⛳', 90, true, 10),
    ('concrete', 'Café & Lernen', 'Sich im Café treffen und zusammen lernen.', '☕', 120, true, 20),
    ('concrete', 'Weihnachtsmarkt', 'Gemeinsam über einen Weihnachtsmarkt gehen.', '🎄', 90, false, 30),
    ('concrete', 'Spaziergang', 'Eine entspannte Runde spazieren gehen.', '🌳', 60, true, 40),
    ('concrete', 'Kino', 'Gemeinsam einen Film ansehen.', '🎬', 150, false, 50),
    ('surprise', 'Überrasch mich', 'Es wird eine passende Aktivität vorgeschlagen.', '🎲', null::int, false, 60),
    ('custom', 'Eigener Vorschlag', 'Trag deine eigene Idee ein.', '✏️', null::int, false, 70)
) as v(kind, name, description, icon, duration_min, default_allowed, sort_order)
where not exists (select 1 from activities);

-- ---------------------------------------------------------------------
-- Hilfsfunktionen (nicht öffentlich aufrufbar)
-- ---------------------------------------------------------------------
create or replace function _err(p_code text, p_msg text, p_field text default null)
returns void language plpgsql as $$
begin
    raise exception using errcode = 'P0001', message = p_code, hint = p_msg,
        detail = coalesce(p_field, '');
end $$;

-- Aktuelle Zeit; in Tests über die Sitzungsvariable datetool.now steuerbar.
create or replace function _now() returns timestamptz language sql stable as $$
    select coalesce(nullif(current_setting('datetool.now', true), '')::timestamptz, now())
$$;

create or replace function _iso(p_ts timestamptz) returns text language sql immutable as $$
    select case when p_ts is null then null
        else to_char(p_ts at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') end
$$;

create or replace function _setting(p_key text) returns text language sql stable as $$
    select coalesce((select value from app_settings where key = p_key), '')
$$;

-- Berliner Ortszeit -> eindeutiger Zeitpunkt. Nicht existierende Uhrzeiten
-- (Umstellung auf Sommerzeit) werden abgelehnt.
create or replace function _local_to_utc(p_date date, p_time time)
returns timestamptz language plpgsql stable as $$
declare
    v_local timestamp := p_date + p_time;
    v_ts timestamptz;
begin
    v_ts := v_local at time zone 'Europe/Berlin';
    if (v_ts at time zone 'Europe/Berlin') <> v_local then
        perform _err('invalid_time', 'Diese Uhrzeit gibt es wegen der Zeitumstellung nicht.');
    end if;
    return v_ts;
end $$;

create or replace function _parse_date(p_text text, p_field text) returns date
language plpgsql stable as $$
begin
    if p_text is null or p_text !~ '^\d{4}-\d{2}-\d{2}$' then
        perform _err('invalid_date', 'Bitte ein gültiges Datum angeben.', p_field);
    end if;
    return p_text::date;
exception when datetime_field_overflow or invalid_datetime_format then
    perform _err('invalid_date', 'Bitte ein gültiges Datum angeben.', p_field);
    return null;
end $$;

create or replace function _parse_time(p_text text, p_field text) returns time
language plpgsql stable as $$
begin
    if p_text is null or p_text !~ '^([01]\d|2[0-3]):[0-5]\d$' then
        perform _err('invalid_time', 'Bitte eine Uhrzeit (HH:MM) angeben.', p_field);
    end if;
    return p_text::time;
end $$;

create or replace function _new_token() returns text language sql volatile as $$
    -- 2 x UUIDv4 (je 122 Bit aus dem kryptografischen Zufallsgenerator).
    select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
$$;

create or replace function _hash_token(p_token text) returns text language sql immutable as $$
    select encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
$$;

-- Einladung zum Token; lehnt unbekannte, widerrufene und deaktivierte ab,
-- ohne Daten preiszugeben.
create or replace function _invitation_for_token(p_token text, p_lock boolean default false)
returns invitations language plpgsql as $$
declare
    v_inv invitations;
    v_tok invitation_tokens;
begin
    if p_token is null or length(p_token) < 32 or length(p_token) > 128 then
        perform _err('invalid_link', 'Dieser Link ist ungültig oder nicht mehr aktiv.');
    end if;
    select * into v_tok from invitation_tokens where token_hash = _hash_token(p_token);
    if not found or v_tok.revoked_at is not null then
        perform _err('invalid_link', 'Dieser Link ist ungültig oder nicht mehr aktiv.');
    end if;
    if p_lock then
        select * into v_inv from invitations where id = v_tok.invitation_id for update;
    else
        select * into v_inv from invitations where id = v_tok.invitation_id;
    end if;
    if v_inv.status <> 'active' then
        perform _err('invalid_link', 'Dieser Link ist ungültig oder nicht mehr aktiv.');
    end if;
    return v_inv;
end $$;

create or replace function _fits(p_slot slots, p_act activities) returns boolean
language sql stable as $$
    select p_act.kind = 'concrete' and p_act.active and p_act.duration_min is not null
        and exists (select 1 from slot_activities sa
                    where sa.slot_id = p_slot.id and sa.activity_id = p_act.id)
        and p_slot.start_at + make_interval(mins => p_act.duration_min) <= p_slot.end_at
$$;

create or replace function _slot_offered(p_slot slots, p_inv invitations) returns boolean
language sql stable as $$
    select p_slot.active and p_slot.start_at > _now() and p_slot.is_demo = p_inv.is_demo
$$;

create or replace function _meeting_json(p_m meetings) returns jsonb language sql stable as $$
    select case when p_m.id is null then null else jsonb_build_object(
        'id', p_m.id, 'status', p_m.status, 'uid', p_m.uid, 'sequence', p_m.sequence,
        'start', _iso(p_m.start_at), 'end', _iso(p_m.end_at),
        'activity_id', p_m.activity_id, 'activity_name', p_m.activity_name,
        'location', p_m.location, 'message', p_m.message, 'source', p_m.source,
        'change_note', p_m.change_note, 'created_at', _iso(p_m.created_at),
        'updated_at', _iso(p_m.updated_at), 'cancelled_at', _iso(p_m.cancelled_at)) end
$$;

create or replace function _proposal_json(p_p proposals) returns jsonb language sql stable as $$
    select case when p_p.id is null then null else jsonb_build_object(
        'id', p_p.id, 'direction', p_p.direction, 'status', p_p.status,
        'slot_id', p_p.slot_id, 'start', _iso(p_p.start_at), 'end', _iso(p_p.end_at),
        'activity_kind', p_p.activity_kind, 'activity_id', p_p.activity_id,
        'activity_name', p_p.activity_name, 'location', p_p.location,
        'message', p_p.message, 'decision_note', p_p.decision_note,
        'created_at', _iso(p_p.created_at), 'decided_at', _iso(p_p.decided_at)) end
$$;

create or replace function _activity_json(p_a activities) returns jsonb language sql stable as $$
    select jsonb_build_object('id', p_a.id, 'kind', p_a.kind, 'name', p_a.name,
        'description', p_a.description, 'icon', p_a.icon, 'duration_min', p_a.duration_min,
        'location', p_a.location, 'default_allowed', p_a.default_allowed,
        'sort_order', p_a.sort_order, 'active', p_a.active)
$$;

create or replace function _response_json(p_inv_id bigint) returns jsonb language sql stable as $$
    select jsonb_build_object(
        'slot_ids', to_jsonb(r.slot_ids), 'activity_ids', to_jsonb(r.activity_ids),
        'custom_activity', r.custom_activity, 'message', r.message,
        'alt_date', coalesce(to_char(r.alt_date, 'YYYY-MM-DD'), ''),
        'alt_start', coalesce(to_char(r.alt_start, 'HH24:MI'), ''),
        'alt_end', coalesce(to_char(r.alt_end, 'HH24:MI'), ''),
        'surprise_picks', r.surprise_picks, 'updated_at', _iso(r.updated_at))
    from responses r where r.invitation_id = p_inv_id
$$;

-- Dauerhafte Benachrichtigung im Verwaltungsbereich. Die E-Mail wird nur
-- vorgemerkt ('pending'), wenn der Versand eingerichtet ist; versendet wird
-- sie von der Edge Function notify-email.
create or replace function _notify(p_inv_id bigint, p_kind text, p_title text, p_body text, p_dedupe text)
returns void language plpgsql as $$
begin
    insert into notifications (invitation_id, kind, title, body, dedupe_key, email_status)
    values (p_inv_id, p_kind, p_title, p_body, p_dedupe,
            case when _setting('email_enabled') = 'true' then 'pending' else 'not_configured' end)
    on conflict (dedupe_key) do nothing;
end $$;

create or replace function _fmt_local(p_ts timestamptz) returns text language sql stable as $$
    select to_char(p_ts at time zone 'Europe/Berlin', 'DD.MM.YYYY, HH24:MI') || ' Uhr'
$$;

-- ---------------------------------------------------------------------
-- Kern: passende Kombinationen aus Laras Auswahl berechnen.
-- Liefert {options: [...], reasons: [...], picks: {...}} und speichert
-- (optional) die Überraschungswahl stabil in responses.surprise_picks.
-- ---------------------------------------------------------------------
create or replace function _compute_options(p_inv invitations, p_persist boolean)
returns jsonb language plpgsql as $$
declare
    r responses;
    s slots;
    a activities;
    v_sel_concrete bigint[];
    v_surprise boolean;
    v_custom boolean;
    v_pool bigint[] := '{}';
    v_cands bigint[];
    v_pick bigint;
    v_existing bigint;
    v_picks jsonb := '{}';
    v_opts jsonb := '[]';
    v_reasons jsonb := '[]';
    v_texts jsonb;
    v_seen text[] := '{}';
    v_key text;
    v_slot_fixed boolean;
    v_alt_start timestamptz;
    v_alt_end timestamptz;
    v_allowed boolean;
begin
    select * into r from responses where invitation_id = p_inv.id;
    if not found then
        return jsonb_build_object('options', '[]'::jsonb, 'reasons', '[]'::jsonb, 'picks', '{}'::jsonb);
    end if;

    select coalesce(array_agg(id order by sort_order, id), '{}') into v_sel_concrete
        from activities where id = any(r.activity_ids) and kind = 'concrete' and active;
    v_surprise := exists (select 1 from activities
        where id = any(r.activity_ids) and kind = 'surprise' and active);
    v_custom := exists (select 1 from activities
        where id = any(r.activity_ids) and kind = 'custom' and active)
        and length(btrim(r.custom_activity)) > 0;

    if v_surprise then
        if cardinality(v_sel_concrete) > 0 then
            v_pool := v_sel_concrete;
        else
            select coalesce(array_agg(id), '{}') into v_pool
                from activities where kind = 'concrete' and active;
        end if;
    end if;

    for s in select * from slots where id = any(r.slot_ids) order by start_at, id loop
        if not _slot_offered(s, p_inv) then
            v_reasons := v_reasons || jsonb_build_object('slot_id', s.id,
                'start', _iso(s.start_at), 'end', _iso(s.end_at),
                'texts', jsonb_build_array('Dieser Termin ist nicht mehr verfügbar.'));
            continue;
        end if;

        -- Überraschung: stabil, nur aus passenden, freigegebenen Aktivitäten.
        v_pick := null;
        if v_surprise then
            select coalesce(array_agg(x.id order by x.sort_order, x.id), '{}') into v_cands
                from activities x where x.id = any(v_pool) and _fits(s, x);
            v_existing := nullif(r.surprise_picks ->> s.id::text, '')::bigint;
            if v_existing is not null and v_existing = any(v_cands) then
                v_pick := v_existing;
            elsif cardinality(v_cands) > 0 then
                v_pick := v_cands[1 + floor(random() * cardinality(v_cands))::int];
            end if;
            if v_pick is not null then
                v_picks := v_picks || jsonb_build_object(s.id::text, v_pick);
            end if;
        end if;

        v_slot_fixed := false;
        for a in select * from activities
                 where id = any(v_sel_concrete) or id = v_pick
                 order by sort_order, id loop
            if _fits(s, a) then
                v_key := _iso(s.start_at) || '|' || a.id;
                if not (v_key = any(v_seen)) then
                    v_seen := v_seen || v_key;
                    v_opts := v_opts || jsonb_build_object(
                        'id', 'f:' || s.id || ':' || a.id, 'kind', 'fixed',
                        'slot_id', s.id, 'activity_id', a.id, 'activity_kind', 'concrete',
                        'activity_name', a.name, 'icon', a.icon,
                        'start', _iso(s.start_at),
                        'end', _iso(s.start_at + make_interval(mins => a.duration_min)),
                        'duration_min', a.duration_min, 'location', a.location,
                        'surprise', coalesce(a.id = v_pick, false));
                end if;
                v_slot_fixed := true;
            end if;
        end loop;

        if v_custom then
            v_opts := v_opts || jsonb_build_object(
                'id', 'p:s:' || s.id || ':custom', 'kind', 'proposal',
                'slot_id', s.id, 'activity_id', null, 'activity_kind', 'custom',
                'activity_name', btrim(r.custom_activity), 'icon', '✏️',
                'start', _iso(s.start_at), 'end', _iso(s.end_at),
                'duration_min', null, 'location', '', 'surprise', false);
        end if;

        if not v_slot_fixed and (cardinality(v_sel_concrete) > 0 or v_surprise) then
            v_texts := '[]';
            for a in select * from activities where id = any(v_sel_concrete) order by sort_order, id loop
                v_allowed := exists (select 1 from slot_activities sa
                    where sa.slot_id = s.id and sa.activity_id = a.id);
                if not v_allowed then
                    v_texts := v_texts || to_jsonb(a.name || ' ist zu dieser Zeit nicht vorgesehen.');
                elsif a.duration_min is null then
                    v_texts := v_texts || to_jsonb('Für ' || a.name || ' ist noch keine Dauer hinterlegt.');
                else
                    v_texts := v_texts || to_jsonb(format('%s dauert %s Min., das Zeitfenster hat nur %s Min.',
                        a.name, a.duration_min,
                        (extract(epoch from (s.end_at - s.start_at)) / 60)::int));
                end if;
            end loop;
            if v_surprise and v_pick is null then
                v_texts := v_texts || to_jsonb('Für „Überrasch mich“ passt zu dieser Zeit keine Aktivität.'::text);
            end if;
            v_reasons := v_reasons || jsonb_build_object('slot_id', s.id,
                'start', _iso(s.start_at), 'end', _iso(s.end_at), 'texts', v_texts);
        end if;
    end loop;

    -- Alternativer Termin: immer nur ein Vorschlag (Verfügbarkeit offen).
    if r.alt_date is not null and r.alt_start is not null then
        v_alt_start := _local_to_utc(r.alt_date, r.alt_start);
        v_alt_end := case when r.alt_end is not null then _local_to_utc(r.alt_date, r.alt_end) end;
        if v_alt_start <= _now() then
            v_reasons := v_reasons || jsonb_build_object('slot_id', null,
                'start', _iso(v_alt_start), 'end', _iso(v_alt_end),
                'texts', jsonb_build_array('Dein eigener Termin liegt in der Vergangenheit.'));
        else
            for a in select * from activities where id = any(v_sel_concrete) order by sort_order, id loop
                v_opts := v_opts || jsonb_build_object(
                    'id', 'p:a:' || a.id, 'kind', 'proposal', 'slot_id', null,
                    'activity_id', a.id, 'activity_kind', 'concrete',
                    'activity_name', a.name, 'icon', a.icon,
                    'start', _iso(v_alt_start), 'end', _iso(v_alt_end),
                    'duration_min', a.duration_min, 'location', a.location, 'surprise', false);
            end loop;
            if v_custom then
                v_opts := v_opts || jsonb_build_object(
                    'id', 'p:a:custom', 'kind', 'proposal', 'slot_id', null,
                    'activity_id', null, 'activity_kind', 'custom',
                    'activity_name', btrim(r.custom_activity), 'icon', '✏️',
                    'start', _iso(v_alt_start), 'end', _iso(v_alt_end),
                    'duration_min', null, 'location', '', 'surprise', false);
            end if;
            if v_surprise and cardinality(v_sel_concrete) = 0 then
                v_opts := v_opts || jsonb_build_object(
                    'id', 'p:a:open', 'kind', 'proposal', 'slot_id', null,
                    'activity_id', null, 'activity_kind', 'open',
                    'activity_name', 'Überrasch mich (Aktivität wird noch ausgewählt)', 'icon', '🎲',
                    'start', _iso(v_alt_start), 'end', _iso(v_alt_end),
                    'duration_min', null, 'location', '', 'surprise', false);
            end if;
        end if;
    end if;

    if p_persist and v_picks is distinct from r.surprise_picks then
        update responses set surprise_picks = v_picks where invitation_id = p_inv.id;
    end if;

    return jsonb_build_object('options', v_opts, 'reasons', v_reasons, 'picks', v_picks);
end $$;

-- Verständlicher Grund, warum eine feste Kombination nicht (mehr) geht.
create or replace function _unavailable_hint(p_inv invitations, p_option_id text) returns text
language plpgsql as $$
declare
    v_parts text[] := string_to_array(p_option_id, ':');
    s slots;
    a activities;
begin
    if cardinality(v_parts) <> 3 or v_parts[1] <> 'f' or v_parts[2] !~ '^\d+$' or v_parts[3] !~ '^\d+$' then
        return 'Diese Auswahl ist nicht gültig.';
    end if;
    select * into s from slots where id = v_parts[2]::bigint;
    select * into a from activities where id = v_parts[3]::bigint;
    if s.id is null or not _slot_offered(s, p_inv) then
        return 'Dieser Termin ist leider nicht mehr verfügbar. Bitte wähle neu.';
    end if;
    if a.id is null or not a.active then
        return 'Diese Aktivität wird nicht mehr angeboten. Bitte wähle neu.';
    end if;
    if not _fits(s, a) then
        return 'Diese Aktivität passt nicht mehr in das Zeitfenster. Bitte wähle neu.';
    end if;
    return 'Diese Kombination gehört nicht mehr zu deiner Auswahl. Bitte wähle neu.';
end $$;

-- =====================================================================
-- Öffentliche Funktionen für Laras Seite (Token-basiert)
-- =====================================================================
create or replace function guest_state(p_token text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_inv invitations;
    v_m meetings;
    v_hp proposals;
    v_last proposals;
begin
    v_inv := _invitation_for_token(p_token);
    select * into v_m from meetings where invitation_id = v_inv.id and status = 'confirmed';
    select * into v_hp from proposals
        where invitation_id = v_inv.id and direction = 'host' and status = 'open'
        order by id desc limit 1;
    select * into v_last from proposals
        where invitation_id = v_inv.id and direction = 'guest'
        order by id desc limit 1;
    return jsonb_build_object(
        'host_name', _setting('host_name'),
        'guest_name', _setting('guest_name'),
        'extra_program', _setting('extra_program'),
        'is_demo', v_inv.is_demo,
        'notice', v_inv.guest_notice,
        'server_time', _iso(_now()),
        'slots', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', s.id, 'start', _iso(s.start_at), 'end', _iso(s.end_at), 'note', s.note,
                'allowed', coalesce((select jsonb_agg(sa.activity_id) from slot_activities sa
                                     where sa.slot_id = s.id), '[]'::jsonb),
                'fits', coalesce((select jsonb_agg(x.id order by x.sort_order) from activities x
                                  where _fits(s, x)), '[]'::jsonb))
                order by s.start_at, s.id)
            from slots s where _slot_offered(s, v_inv)), '[]'::jsonb),
        'activities', coalesce((
            select jsonb_agg(_activity_json(x) - 'default_allowed' order by x.sort_order, x.id)
            from activities x where x.active), '[]'::jsonb),
        'response', _response_json(v_inv.id),
        'meeting', _meeting_json(v_m),
        'host_proposal', _proposal_json(v_hp),
        'open_proposals', coalesce((
            select jsonb_agg(_proposal_json(p) order by p.id desc) from proposals p
            where p.invitation_id = v_inv.id and p.direction = 'guest' and p.status = 'open'), '[]'::jsonb),
        'last_proposal', _proposal_json(v_last)
    );
end $$;

create or replace function guest_save_selection(
    p_token text,
    p_slot_ids bigint[],
    p_activity_ids bigint[],
    p_custom_activity text,
    p_message text,
    p_alt_date text,
    p_alt_start text,
    p_alt_end text
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_inv invitations;
    v_slots bigint[];
    v_acts bigint[];
    v_removed int;
    v_custom_selected boolean;
    v_custom text := btrim(coalesce(p_custom_activity, ''));
    v_message text := btrim(coalesce(p_message, ''));
    v_alt_date date;
    v_alt_start time;
    v_alt_end time;
    v_alt_ts timestamptz;
begin
    v_inv := _invitation_for_token(p_token, true);

    if length(v_message) > 1000 then
        perform _err('too_long', 'Die Nachricht ist zu lang (max. 1000 Zeichen).', 'message');
    end if;
    if length(v_custom) > 200 then
        perform _err('too_long', 'Die Idee ist zu lang (max. 200 Zeichen).', 'custom_activity');
    end if;
    if cardinality(coalesce(p_slot_ids, '{}')) > 100 or cardinality(coalesce(p_activity_ids, '{}')) > 50 then
        perform _err('invalid', 'Zu viele Einträge ausgewählt.');
    end if;

    select coalesce(array_agg(s.id order by s.start_at), '{}') into v_slots
        from slots s where s.id = any(coalesce(p_slot_ids, '{}')) and _slot_offered(s, v_inv);
    v_removed := (select count(distinct x) from unnest(coalesce(p_slot_ids, '{}')) x) - cardinality(v_slots);

    select coalesce(array_agg(x.id order by x.sort_order), '{}') into v_acts
        from activities x where x.id = any(coalesce(p_activity_ids, '{}')) and x.active;
    v_custom_selected := exists (select 1 from activities where id = any(v_acts) and kind = 'custom');
    if v_custom_selected and v_custom = '' then
        perform _err('custom_empty', 'Bitte beschreibe kurz deine Idee.', 'custom_activity');
    end if;
    if not v_custom_selected then
        v_custom := '';
    end if;

    if coalesce(p_alt_date, '') <> '' or coalesce(p_alt_start, '') <> '' or coalesce(p_alt_end, '') <> '' then
        if coalesce(p_alt_date, '') = '' then
            perform _err('alt_incomplete', 'Bitte ein Datum angeben.', 'alt_date');
        end if;
        if coalesce(p_alt_start, '') = '' then
            perform _err('alt_incomplete', 'Bitte eine Uhrzeit angeben.', 'alt_start');
        end if;
        v_alt_date := _parse_date(p_alt_date, 'alt_date');
        v_alt_start := _parse_time(p_alt_start, 'alt_start');
        v_alt_ts := _local_to_utc(v_alt_date, v_alt_start);
        if v_alt_ts <= _now() then
            perform _err('alt_past', 'Der Termin liegt in der Vergangenheit.', 'alt_date');
        end if;
        if coalesce(p_alt_end, '') <> '' then
            v_alt_end := _parse_time(p_alt_end, 'alt_end');
            if v_alt_end <= v_alt_start then
                perform _err('alt_end', 'Das Ende muss nach dem Beginn liegen.', 'alt_end');
            end if;
            perform _local_to_utc(v_alt_date, v_alt_end);
        end if;
    end if;

    insert into responses (invitation_id, slot_ids, activity_ids, custom_activity, message,
                           alt_date, alt_start, alt_end, updated_at)
    values (v_inv.id, v_slots, v_acts, v_custom, v_message, v_alt_date, v_alt_start, v_alt_end, now())
    on conflict (invitation_id) do update set
        slot_ids = excluded.slot_ids, activity_ids = excluded.activity_ids,
        custom_activity = excluded.custom_activity, message = excluded.message,
        alt_date = excluded.alt_date, alt_start = excluded.alt_start, alt_end = excluded.alt_end,
        updated_at = now();

    return jsonb_build_object('response', _response_json(v_inv.id), 'removed_slots', v_removed,
                              'result', _compute_options(v_inv, true));
end $$;

create or replace function guest_options(p_token text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_inv invitations;
begin
    v_inv := _invitation_for_token(p_token, true);
    return _compute_options(v_inv, true);
end $$;

-- Festes, freigegebenes Treffen festlegen. Transaktion + Zeilensperre +
-- Idempotenzschlüssel + Unique-Index verhindern doppelte oder widersprüchliche
-- Termine.
create or replace function guest_finalize(
    p_token text,
    p_option_id text,
    p_expected_start text,
    p_expected_end text,
    p_idempotency_key text
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_inv invitations;
    v_m meetings;
    v_r responses;
    v_res jsonb;
    v_opt jsonb;
    v_act activities;
    v_parts text[];
begin
    if p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9_-]{16,80}$' then
        perform _err('invalid', 'Ungültige Anfrage. Bitte Seite neu laden.');
    end if;
    -- Sperre auf die Einladung: parallele Abschlüsse laufen nacheinander.
    v_inv := _invitation_for_token(p_token, true);

    -- Wiederholung derselben Anfrage (Doppelklick, Netzwerkfehler).
    select * into v_m from meetings where idempotency_key = p_idempotency_key and invitation_id = v_inv.id;
    if found then
        return jsonb_build_object('status', v_m.status, 'meeting', _meeting_json(v_m), 'repeated', true);
    end if;

    v_parts := string_to_array(coalesce(p_option_id, ''), ':');
    select * into v_m from meetings where invitation_id = v_inv.id and status = 'confirmed';
    if found then
        if cardinality(v_parts) = 3 and v_m.slot_id::text = v_parts[2] and v_m.activity_id::text = v_parts[3] then
            -- Gleiche Wahl aus einem zweiten Tab: kein zweiter Termin.
            return jsonb_build_object('status', v_m.status, 'meeting', _meeting_json(v_m), 'repeated', true);
        end if;
        perform _err('already_confirmed', 'Es ist bereits ein Treffen festgelegt.');
    end if;

    if coalesce(p_option_id, '') !~ '^f:\d+:\d+$' then
        perform _err('not_fixed', 'Dieser Vorschlag muss erst von ' || _setting('host_name') || ' bestätigt werden.');
    end if;

    -- Unmittelbar vor dem Speichern erneut gegen die aktuelle Freigabe prüfen.
    v_res := _compute_options(v_inv, true);
    select e.value into v_opt from jsonb_array_elements(v_res -> 'options') as e(value)
        where e.value ->> 'id' = p_option_id and e.value ->> 'kind' = 'fixed';
    if v_opt is null then
        perform _err('unavailable', _unavailable_hint(v_inv, p_option_id));
    end if;
    if v_opt ->> 'start' is distinct from p_expected_start or v_opt ->> 'end' is distinct from p_expected_end then
        perform _err('changed', 'Die Zeiten haben sich inzwischen geändert. Bitte prüfe die Vorschläge erneut.');
    end if;

    select * into v_r from responses where invitation_id = v_inv.id;
    select * into v_act from activities where id = (v_opt ->> 'activity_id')::bigint;

    insert into meetings (invitation_id, status, uid, sequence, start_at, end_at, activity_id,
                          activity_name, location, slot_id, source, message, idempotency_key)
    values (v_inv.id, 'confirmed', gen_random_uuid()::text || '@datetool', 0,
            (v_opt ->> 'start')::timestamptz, (v_opt ->> 'end')::timestamptz, v_act.id,
            v_act.name, v_act.location, (v_opt ->> 'slot_id')::bigint, 'guest',
            coalesce(v_r.message, ''), p_idempotency_key)
    returning * into v_m;

    update proposals set status = 'withdrawn', decided_at = now()
        where invitation_id = v_inv.id and direction = 'guest' and status = 'open';
    update invitations set guest_notice = '', updated_at = now() where id = v_inv.id;

    perform _notify(v_inv.id, 'meeting_confirmed',
        _setting('guest_name') || ' hat ein Treffen festgelegt',
        format('%s: %s bis %s. Treffpunkt: %s.%s', v_m.activity_name, _fmt_local(v_m.start_at),
               to_char(v_m.end_at at time zone 'Europe/Berlin', 'HH24:MI') || ' Uhr',
               coalesce(nullif(v_m.location, ''), 'noch offen'),
               case when v_m.message <> '' then ' Nachricht: ' || v_m.message else '' end),
        'meeting:' || v_m.id || ':confirmed');

    return jsonb_build_object('status', 'confirmed', 'meeting', _meeting_json(v_m), 'repeated', false);
end $$;

-- Eigener Vorschlag (eigene Zeit und/oder eigene Idee). Erzeugt keine Zusage.
create or replace function guest_propose(
    p_token text,
    p_option_id text,
    p_idempotency_key text
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_inv invitations;
    v_p proposals;
    v_r responses;
    v_res jsonb;
    v_opt jsonb;
begin
    if p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9_-]{16,80}$' then
        perform _err('invalid', 'Ungültige Anfrage. Bitte Seite neu laden.');
    end if;
    v_inv := _invitation_for_token(p_token, true);

    select * into v_p from proposals where idempotency_key = p_idempotency_key and invitation_id = v_inv.id;
    if found then
        return jsonb_build_object('status', 'proposed', 'proposal', _proposal_json(v_p), 'repeated', true);
    end if;
    if exists (select 1 from meetings where invitation_id = v_inv.id and status = 'confirmed') then
        perform _err('already_confirmed', 'Es ist bereits ein Treffen festgelegt.');
    end if;

    v_res := _compute_options(v_inv, true);
    select e.value into v_opt from jsonb_array_elements(v_res -> 'options') as e(value)
        where e.value ->> 'id' = p_option_id and e.value ->> 'kind' = 'proposal';
    if v_opt is null then
        perform _err('unavailable', 'Dieser Vorschlag passt nicht mehr zu deiner Auswahl. Bitte prüfe sie erneut.');
    end if;

    -- Identischen offenen Vorschlag nicht doppelt anlegen.
    select * into v_p from proposals
        where invitation_id = v_inv.id and direction = 'guest' and status = 'open'
          and option_key = p_option_id and start_at = (v_opt ->> 'start')::timestamptz
          and activity_name = v_opt ->> 'activity_name';
    if found then
        return jsonb_build_object('status', 'proposed', 'proposal', _proposal_json(v_p), 'repeated', true);
    end if;

    select * into v_r from responses where invitation_id = v_inv.id;
    insert into proposals (invitation_id, direction, status, option_key, slot_id, start_at, end_at,
                           activity_kind, activity_id, activity_name, location, message, idempotency_key)
    values (v_inv.id, 'guest', 'open', p_option_id, (v_opt ->> 'slot_id')::bigint,
            (v_opt ->> 'start')::timestamptz, (v_opt ->> 'end')::timestamptz,
            v_opt ->> 'activity_kind', (v_opt ->> 'activity_id')::bigint, v_opt ->> 'activity_name',
            coalesce(v_opt ->> 'location', ''), coalesce(v_r.message, ''), p_idempotency_key)
    returning * into v_p;

    update invitations set guest_notice = '', updated_at = now() where id = v_inv.id;

    perform _notify(v_inv.id, 'proposal_sent',
        _setting('guest_name') || ' hat einen Vorschlag gesendet',
        format('%s, ab %s%s. Bitte bestätigen oder ablehnen.%s', v_p.activity_name, _fmt_local(v_p.start_at),
               case when v_p.end_at is not null
                    then ' bis ' || to_char(v_p.end_at at time zone 'Europe/Berlin', 'HH24:MI') || ' Uhr'
                    else '' end,
               case when v_p.message <> '' then ' Nachricht: ' || v_p.message else '' end),
        'proposal:' || v_p.id || ':sent');

    return jsonb_build_object('status', 'proposed', 'proposal', _proposal_json(v_p), 'repeated', false);
end $$;

-- Lara beantwortet eine von Moritz vorgeschlagene Änderung.
create or replace function guest_answer_host_proposal(p_token text, p_proposal_id bigint, p_accept boolean)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_inv invitations;
    v_p proposals;
    v_m meetings;
    v_changes text[] := '{}';
begin
    v_inv := _invitation_for_token(p_token, true);
    select * into v_p from proposals
        where id = p_proposal_id and invitation_id = v_inv.id and direction = 'host' for update;
    if not found or v_p.status <> 'open' then
        perform _err('proposal_closed', 'Dieser Vorschlag ist nicht mehr offen.');
    end if;

    if not p_accept then
        update proposals set status = 'rejected', decided_at = now() where id = v_p.id;
        perform _notify(v_inv.id, 'host_proposal_rejected',
            _setting('guest_name') || ' hat deine Änderung abgelehnt',
            format('Vorschlag: %s, %s. Der bisherige Stand bleibt bestehen.', v_p.activity_name, _fmt_local(v_p.start_at)),
            'host_proposal:' || v_p.id || ':rejected');
        return jsonb_build_object('status', 'rejected');
    end if;

    if v_p.start_at <= _now() then
        perform _err('past', 'Dieser Vorschlag liegt in der Vergangenheit.');
    end if;

    select * into v_m from meetings where invitation_id = v_inv.id and status = 'confirmed' for update;
    if found then
        if v_m.start_at <> v_p.start_at or v_m.end_at <> v_p.end_at then v_changes := v_changes || 'Zeit'::text; end if;
        if v_m.activity_name <> v_p.activity_name then v_changes := v_changes || 'Aktivität'::text; end if;
        if v_m.location <> v_p.location then v_changes := v_changes || 'Treffpunkt'::text; end if;
        update meetings set start_at = v_p.start_at, end_at = v_p.end_at, activity_id = v_p.activity_id,
            activity_name = v_p.activity_name, location = v_p.location, sequence = sequence + 1,
            change_note = case when cardinality(v_changes) = 0 then 'Bestätigt.'
                               else 'Geändert: ' || array_to_string(v_changes, ', ') || '.' end,
            updated_at = now()
            where id = v_m.id returning * into v_m;
    else
        insert into meetings (invitation_id, status, uid, start_at, end_at, activity_id, activity_name,
                              location, source)
        values (v_inv.id, 'confirmed', gen_random_uuid()::text || '@datetool', v_p.start_at, v_p.end_at,
                v_p.activity_id, v_p.activity_name, v_p.location, 'host_proposal')
        returning * into v_m;
    end if;

    update proposals set status = 'accepted', decided_at = now(), meeting_id = v_m.id where id = v_p.id;
    update invitations set guest_notice = '', updated_at = now() where id = v_inv.id;
    perform _notify(v_inv.id, 'host_proposal_accepted',
        _setting('guest_name') || ' hat deinen Vorschlag angenommen',
        format('%s, %s bis %s.', v_m.activity_name, _fmt_local(v_m.start_at),
               to_char(v_m.end_at at time zone 'Europe/Berlin', 'HH24:MI') || ' Uhr'),
        'host_proposal:' || v_p.id || ':accepted');
    return jsonb_build_object('status', 'accepted', 'meeting', _meeting_json(v_m));
end $$;

-- =====================================================================
-- Verwaltungsbereich (nur angemeldete Benutzer aus admin_users)
-- =====================================================================
create or replace function _require_admin() returns void language plpgsql stable as $$
begin
    if auth.uid() is null or not exists (select 1 from admin_users where user_id = auth.uid()) then
        perform _err('forbidden', 'Kein Zugriff. Bitte anmelden.');
    end if;
end $$;

create or replace function _current_invitation(p_demo boolean, p_lock boolean default false)
returns invitations language plpgsql as $$
declare
    v_inv invitations;
begin
    if p_lock then
        select * into v_inv from invitations where is_demo = coalesce(p_demo, false)
            order by id desc limit 1 for update;
    else
        select * into v_inv from invitations where is_demo = coalesce(p_demo, false)
            order by id desc limit 1;
    end if;
    return v_inv;
end $$;

create or replace function _require_invitation(p_demo boolean) returns invitations language plpgsql as $$
declare
    v_inv invitations;
begin
    v_inv := _current_invitation(p_demo, true);
    if v_inv.id is null then
        perform _err('no_invitation', 'Es gibt noch keine Einladung.');
    end if;
    return v_inv;
end $$;

create or replace function admin_whoami()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin
    return jsonb_build_object('is_admin',
        auth.uid() is not null and exists (select 1 from admin_users where user_id = auth.uid()));
end $$;

create or replace function admin_overview(p_demo boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_inv invitations;
    v_m meetings;
    v_token text;
begin
    perform _require_admin();
    v_inv := _current_invitation(p_demo);
    if v_inv.id is not null then
        select * into v_m from meetings where invitation_id = v_inv.id and status = 'confirmed';
        select token into v_token from invitation_tokens
            where invitation_id = v_inv.id and revoked_at is null order by id desc limit 1;
    end if;
    return jsonb_build_object(
        'demo', coalesce(p_demo, false),
        'server_time', _iso(_now()),
        'settings', jsonb_build_object(
            'host_name', _setting('host_name'), 'guest_name', _setting('guest_name'),
            'extra_program', _setting('extra_program'),
            'email_enabled', _setting('email_enabled') = 'true'),
        'activities', coalesce((select jsonb_agg(_activity_json(x) order by x.sort_order, x.id)
                                from activities x), '[]'::jsonb),
        'slots', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', s.id, 'start', _iso(s.start_at), 'end', _iso(s.end_at), 'note', s.note,
                'active', s.active, 'past', s.start_at <= _now(),
                'local_date', to_char(s.start_at at time zone 'Europe/Berlin', 'YYYY-MM-DD'),
                'local_start', to_char(s.start_at at time zone 'Europe/Berlin', 'HH24:MI'),
                'local_end', to_char(s.end_at at time zone 'Europe/Berlin', 'HH24:MI'),
                'activity_ids', coalesce((select jsonb_agg(sa.activity_id) from slot_activities sa
                                          where sa.slot_id = s.id), '[]'::jsonb),
                'fits', coalesce((select jsonb_agg(x.id) from activities x where _fits(s, x)), '[]'::jsonb))
                order by s.start_at, s.id)
            from slots s where s.is_demo = coalesce(p_demo, false)), '[]'::jsonb),
        'invitation', case when v_inv.id is null then null else jsonb_build_object(
            'id', v_inv.id, 'status', v_inv.status, 'token', v_token,
            'guest_notice', v_inv.guest_notice, 'created_at', _iso(v_inv.created_at)) end,
        'response', case when v_inv.id is null then null else _response_json(v_inv.id) end,
        'meeting', _meeting_json(v_m),
        'proposals', coalesce((select jsonb_agg(_proposal_json(p) order by p.id desc)
                               from proposals p where p.id in (
                                   select id from proposals where invitation_id = v_inv.id
                                   order by id desc limit 30)), '[]'::jsonb),
        'past_meetings', coalesce((select jsonb_agg(_meeting_json(m) order by m.id desc)
                                   from meetings m where m.id in (
                                       select id from meetings where invitation_id = v_inv.id
                                       and status = 'cancelled' order by id desc limit 5)), '[]'::jsonb),
        'notifications', coalesce((select jsonb_agg(jsonb_build_object(
                'id', n.id, 'kind', n.kind, 'title', n.title, 'body', n.body,
                'created_at', _iso(n.created_at), 'read', n.read_at is not null,
                'email_status', n.email_status, 'email_attempts', n.email_attempts,
                'email_error', n.email_error, 'email_updated_at', _iso(n.email_updated_at))
                order by n.id desc)
            from (select * from notifications order by id desc limit 50) n), '[]'::jsonb),
        'unread', (select count(*) from notifications where read_at is null)
    );
end $$;

create or replace function admin_save_activity(
    p_id bigint, p_name text, p_description text, p_icon text, p_duration_min int,
    p_location text, p_default_allowed boolean, p_active boolean
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_a activities;
    v_name text := btrim(coalesce(p_name, ''));
begin
    perform _require_admin();
    if v_name = '' or length(v_name) > 60 then
        perform _err('invalid', 'Bitte einen Namen (max. 60 Zeichen) angeben.', 'name');
    end if;
    if length(coalesce(p_description, '')) > 200 or length(coalesce(p_location, '')) > 200
       or length(coalesce(p_icon, '')) > 8 then
        perform _err('invalid', 'Eine Angabe ist zu lang.');
    end if;
    if p_id is not null then
        select * into v_a from activities where id = p_id for update;
        if not found then perform _err('not_found', 'Aktivität nicht gefunden.'); end if;
    end if;
    if (p_id is null or v_a.kind = 'concrete')
       and (p_duration_min is null or p_duration_min < 5 or p_duration_min > 1440) then
        perform _err('invalid', 'Bitte eine Dauer zwischen 5 und 1440 Minuten angeben.', 'duration_min');
    end if;

    if p_id is null then
        insert into activities (kind, name, description, icon, duration_min, location, default_allowed,
                                sort_order, active)
        values ('concrete', v_name, btrim(coalesce(p_description, '')), btrim(coalesce(p_icon, '')),
                p_duration_min, btrim(coalesce(p_location, '')), coalesce(p_default_allowed, false),
                coalesce((select max(sort_order) from activities), 0) + 10, coalesce(p_active, true))
        returning * into v_a;
    elsif v_a.kind = 'concrete' then
        update activities set name = v_name, description = btrim(coalesce(p_description, '')),
            icon = btrim(coalesce(p_icon, '')), duration_min = p_duration_min,
            location = btrim(coalesce(p_location, '')), default_allowed = coalesce(p_default_allowed, false),
            active = coalesce(p_active, true), updated_at = now()
            where id = p_id returning * into v_a;
    else
        update activities set name = v_name, description = btrim(coalesce(p_description, '')),
            icon = btrim(coalesce(p_icon, '')), active = coalesce(p_active, true), updated_at = now()
            where id = p_id returning * into v_a;
    end if;
    -- Bestätigte Termine speichern ihre Details eigenständig und bleiben unverändert.
    return _activity_json(v_a);
end $$;

create or replace function admin_reorder_activities(p_ids bigint[])
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
    i int;
begin
    perform _require_admin();
    for i in 1 .. coalesce(cardinality(p_ids), 0) loop
        update activities set sort_order = i * 10, updated_at = now() where id = p_ids[i];
    end loop;
end $$;

create or replace function admin_save_slot(
    p_id bigint, p_demo boolean, p_date text, p_start text, p_end text,
    p_activity_ids bigint[], p_note text, p_active boolean
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_date date;
    v_start timestamptz;
    v_end timestamptz;
    v_s slots;
begin
    perform _require_admin();
    v_date := _parse_date(p_date, 'date');
    v_start := _local_to_utc(v_date, _parse_time(p_start, 'start'));
    v_end := _local_to_utc(v_date, _parse_time(p_end, 'end'));
    if v_end <= v_start then
        perform _err('invalid', 'Das Ende muss nach dem Beginn liegen.', 'end');
    end if;
    if coalesce(p_active, true) and v_start <= _now() then
        perform _err('past', 'Der Termin liegt in der Vergangenheit.', 'date');
    end if;
    if length(coalesce(p_note, '')) > 200 then
        perform _err('invalid', 'Die Notiz ist zu lang.', 'note');
    end if;

    if p_id is null then
        insert into slots (start_at, end_at, note, active, is_demo)
        values (v_start, v_end, btrim(coalesce(p_note, '')), coalesce(p_active, true), coalesce(p_demo, false))
        returning * into v_s;
    else
        update slots set start_at = v_start, end_at = v_end, note = btrim(coalesce(p_note, '')),
            active = coalesce(p_active, true), updated_at = now()
            where id = p_id returning * into v_s;
        if not found then perform _err('not_found', 'Termin nicht gefunden.'); end if;
        delete from slot_activities where slot_id = v_s.id;
    end if;
    insert into slot_activities (slot_id, activity_id)
        select v_s.id, x.id from activities x
        where x.id = any(coalesce(p_activity_ids, '{}')) and x.kind = 'concrete';
    return jsonb_build_object('id', v_s.id);
end $$;

create or replace function admin_set_slot_active(p_id bigint, p_active boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
    perform _require_admin();
    update slots set active = p_active, updated_at = now() where id = p_id;
    if not found then perform _err('not_found', 'Termin nicht gefunden.'); end if;
end $$;

create or replace function admin_create_invitation(p_demo boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_inv invitations;
    v_token text;
begin
    perform _require_admin();
    v_inv := _current_invitation(p_demo, true);
    if v_inv.id is null then
        insert into invitations (is_demo) values (coalesce(p_demo, false)) returning * into v_inv;
    end if;
    if not exists (select 1 from invitation_tokens where invitation_id = v_inv.id and revoked_at is null) then
        v_token := _new_token();
        insert into invitation_tokens (invitation_id, token, token_hash)
        values (v_inv.id, v_token, _hash_token(v_token));
    end if;
    return jsonb_build_object('id', v_inv.id);
end $$;

-- Neuer Link, alter Link wird sofort ungültig. Laras Daten bleiben erhalten.
create or replace function admin_replace_link(p_demo boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_inv invitations;
    v_token text := _new_token();
begin
    perform _require_admin();
    v_inv := _require_invitation(p_demo);
    update invitation_tokens set revoked_at = now() where invitation_id = v_inv.id and revoked_at is null;
    insert into invitation_tokens (invitation_id, token, token_hash) values (v_inv.id, v_token, _hash_token(v_token));
    return jsonb_build_object('id', v_inv.id);
end $$;

create or replace function admin_set_invitation_status(p_demo boolean, p_status text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_inv invitations;
begin
    perform _require_admin();
    if p_status not in ('active', 'disabled') then perform _err('invalid', 'Ungültiger Status.'); end if;
    v_inv := _require_invitation(p_demo);
    update invitations set status = p_status, updated_at = now() where id = v_inv.id;
end $$;

-- Einladung zurücksetzen: Laras Auswahl und Vorschläge löschen, Termin aufheben.
create or replace function admin_reset_invitation(p_demo boolean default false)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_inv invitations;
begin
    perform _require_admin();
    v_inv := _require_invitation(p_demo);
    update meetings set status = 'cancelled', cancelled_at = now(), updated_at = now()
        where invitation_id = v_inv.id and status = 'confirmed';
    delete from proposals where invitation_id = v_inv.id;
    delete from responses where invitation_id = v_inv.id;
    update invitations set guest_notice = '', updated_at = now() where id = v_inv.id;
end $$;

-- Neue Abstimmung: Termin aufheben, offene Vorschläge schließen, Auswahl leeren.
create or replace function admin_new_round(p_demo boolean default false)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_inv invitations;
begin
    perform _require_admin();
    v_inv := _require_invitation(p_demo);
    update meetings set status = 'cancelled', cancelled_at = now(), updated_at = now()
        where invitation_id = v_inv.id and status = 'confirmed';
    update proposals set status = 'withdrawn', decided_at = now()
        where invitation_id = v_inv.id and status = 'open';
    delete from responses where invitation_id = v_inv.id;
    update invitations set guest_notice = 'Neue Abstimmung: Bitte wähle erneut passende Zeiten aus.',
        updated_at = now() where id = v_inv.id;
end $$;

create or replace function admin_cancel_meeting(p_demo boolean default false)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_inv invitations;
begin
    perform _require_admin();
    v_inv := _require_invitation(p_demo);
    update meetings set status = 'cancelled', cancelled_at = now(), updated_at = now()
        where invitation_id = v_inv.id and status = 'confirmed';
    if not found then perform _err('no_meeting', 'Es ist kein Treffen festgelegt.'); end if;
    update proposals set status = 'withdrawn', decided_at = now()
        where invitation_id = v_inv.id and direction = 'host' and status = 'open';
    update invitations set guest_notice = _setting('host_name') || ' hat das Treffen aufgehoben. Du kannst neu auswählen.',
        updated_at = now() where id = v_inv.id;
end $$;

-- Ausdrückliche Änderung eines festgelegten Termins.
-- Datum, Zeit oder Aktivität -> neuer Vorschlag an Lara (keine Zusage in ihrem Namen).
-- Nur Treffpunkt -> direkte Änderung, für Lara sichtbar markiert.
create or replace function admin_change_meeting(
    p_demo boolean, p_date text, p_start text, p_end text, p_activity_name text, p_location text
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_inv invitations;
    v_m meetings;
    v_date date;
    v_start timestamptz;
    v_end timestamptz;
    v_name text := btrim(coalesce(p_activity_name, ''));
    v_loc text := btrim(coalesce(p_location, ''));
    v_act_id bigint;
    v_p proposals;
begin
    perform _require_admin();
    v_inv := _require_invitation(p_demo);
    select * into v_m from meetings where invitation_id = v_inv.id and status = 'confirmed' for update;
    if not found then perform _err('no_meeting', 'Es ist kein Treffen festgelegt.'); end if;
    v_date := _parse_date(p_date, 'date');
    v_start := _local_to_utc(v_date, _parse_time(p_start, 'start'));
    v_end := _local_to_utc(v_date, _parse_time(p_end, 'end'));
    if v_end <= v_start then perform _err('invalid', 'Das Ende muss nach dem Beginn liegen.', 'end'); end if;
    if v_start <= _now() then perform _err('past', 'Der Termin liegt in der Vergangenheit.', 'date'); end if;
    if v_name = '' or length(v_name) > 80 then perform _err('invalid', 'Bitte eine Aktivität angeben.', 'activity_name'); end if;
    if length(v_loc) > 200 then perform _err('invalid', 'Der Treffpunkt ist zu lang.', 'location'); end if;

    if v_start <> v_m.start_at or v_end <> v_m.end_at or v_name <> v_m.activity_name then
        select id into v_act_id from activities where name = v_name and kind = 'concrete' limit 1;
        update proposals set status = 'withdrawn', decided_at = now()
            where invitation_id = v_inv.id and direction = 'host' and status = 'open';
        insert into proposals (invitation_id, direction, status, start_at, end_at, activity_kind,
                               activity_id, activity_name, location)
        values (v_inv.id, 'host', 'open', v_start, v_end, 'concrete', v_act_id, v_name, v_loc)
        returning * into v_p;
        return jsonb_build_object('mode', 'proposal', 'proposal', _proposal_json(v_p));
    elsif v_loc <> v_m.location then
        update meetings set location = v_loc, sequence = sequence + 1,
            change_note = 'Geändert: Treffpunkt.', updated_at = now()
            where id = v_m.id returning * into v_m;
        return jsonb_build_object('mode', 'updated', 'meeting', _meeting_json(v_m));
    end if;
    perform _err('no_change', 'Es wurde nichts geändert.');
    return null;
end $$;

-- Laras Vorschlag bestätigen: immer mit konkreten Termindetails.
create or replace function admin_accept_proposal(
    p_id bigint, p_date text, p_start text, p_end text, p_activity_id bigint,
    p_activity_name text, p_location text
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_p proposals;
    v_inv invitations;
    v_m meetings;
    v_date date;
    v_start timestamptz;
    v_end timestamptz;
    v_name text := btrim(coalesce(p_activity_name, ''));
    v_loc text := btrim(coalesce(p_location, ''));
begin
    perform _require_admin();
    select * into v_p from proposals where id = p_id and direction = 'guest';
    if not found then perform _err('not_found', 'Vorschlag nicht gefunden.'); end if;
    select * into v_inv from invitations where id = v_p.invitation_id for update;
    select * into v_p from proposals where id = p_id for update;
    if v_p.status <> 'open' then perform _err('proposal_closed', 'Dieser Vorschlag ist nicht mehr offen.'); end if;

    v_date := _parse_date(p_date, 'date');
    v_start := _local_to_utc(v_date, _parse_time(p_start, 'start'));
    v_end := _local_to_utc(v_date, _parse_time(p_end, 'end'));
    if v_end <= v_start then perform _err('invalid', 'Das Ende muss nach dem Beginn liegen.', 'end'); end if;
    if v_start <= _now() then perform _err('past', 'Der Termin liegt in der Vergangenheit.', 'date'); end if;
    if v_name = '' or length(v_name) > 80 then perform _err('invalid', 'Bitte eine konkrete Aktivität angeben.', 'activity_name'); end if;
    if length(v_loc) > 200 then perform _err('invalid', 'Der Treffpunkt ist zu lang.', 'location'); end if;

    select * into v_m from meetings where invitation_id = v_inv.id and status = 'confirmed' for update;
    if found then
        update meetings set start_at = v_start, end_at = v_end, activity_id = p_activity_id,
            activity_name = v_name, location = v_loc, sequence = sequence + 1,
            change_note = 'Geändert nach deinem Vorschlag.', updated_at = now()
            where id = v_m.id returning * into v_m;
    else
        insert into meetings (invitation_id, status, uid, start_at, end_at, activity_id, activity_name,
                              location, slot_id, source, message)
        values (v_inv.id, 'confirmed', gen_random_uuid()::text || '@datetool', v_start, v_end,
                p_activity_id, v_name, v_loc, v_p.slot_id, 'guest_proposal', v_p.message)
        returning * into v_m;
    end if;
    update proposals set status = 'accepted', decided_at = now(), meeting_id = v_m.id where id = v_p.id;
    update invitations set guest_notice = _setting('host_name') || ' hat deinen Vorschlag bestätigt.',
        updated_at = now() where id = v_inv.id;
    return jsonb_build_object('meeting', _meeting_json(v_m));
end $$;

create or replace function admin_reject_proposal(p_id bigint, p_note text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_p proposals;
    v_note text := btrim(coalesce(p_note, ''));
begin
    perform _require_admin();
    if length(v_note) > 500 then perform _err('invalid', 'Die Notiz ist zu lang.', 'note'); end if;
    select * into v_p from proposals where id = p_id and direction = 'guest' for update;
    if not found or v_p.status <> 'open' then
        perform _err('proposal_closed', 'Dieser Vorschlag ist nicht mehr offen.');
    end if;
    update proposals set status = 'rejected', decided_at = now(), decision_note = v_note where id = p_id;
    update invitations set guest_notice = _setting('host_name') || ' kann bei deinem Vorschlag leider nicht.'
        || case when v_note <> '' then ' ' || v_note else '' end, updated_at = now()
        where id = v_p.invitation_id;
end $$;

create or replace function admin_mark_read(p_ids bigint[])
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
    perform _require_admin();
    update notifications set read_at = now()
        where read_at is null and (p_ids is null or id = any(p_ids));
end $$;

create or replace function admin_save_settings(p_extra_program text, p_email_enabled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
    perform _require_admin();
    if length(coalesce(p_extra_program, '')) > 120 then
        perform _err('invalid', 'Der Programmpunkt ist zu lang.', 'extra_program');
    end if;
    insert into app_settings (key, value) values ('extra_program', btrim(coalesce(p_extra_program, '')))
        on conflict (key) do update set value = excluded.value;
    insert into app_settings (key, value) values ('email_enabled', case when p_email_enabled then 'true' else 'false' end)
        on conflict (key) do update set value = excluded.value;
end $$;

-- E-Mail für eine Benachrichtigung erneut vormerken (ohne neue
-- Benachrichtigung und ohne Terminänderung). Bereits zugestellte bleiben.
create or replace function admin_requeue_email(p_id bigint)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_n notifications;
begin
    perform _require_admin();
    if _setting('email_enabled') <> 'true' then
        perform _err('email_disabled', 'Der E-Mail-Versand ist nicht eingerichtet.');
    end if;
    select * into v_n from notifications where id = p_id for update;
    if not found then perform _err('not_found', 'Benachrichtigung nicht gefunden.'); end if;
    if v_n.email_status = 'sent' then
        perform _err('already_sent', 'Diese E-Mail wurde bereits vom Mailanbieter angenommen.');
    end if;
    if v_n.email_status = 'sending' and v_n.email_updated_at > now() - interval '5 minutes' then
        perform _err('sending', 'Der Versand läuft gerade.');
    end if;
    update notifications set email_status = 'pending', email_updated_at = now() where id = p_id;
    return jsonb_build_object('id', p_id, 'email_status', 'pending');
end $$;

-- ---------------------------------------------------------------------
-- Nur für die Edge Function (service_role): Versand beanspruchen/abschließen.
-- ---------------------------------------------------------------------
create or replace function email_claim(p_id bigint)
returns setof notifications language sql security definer set search_path = public, pg_temp as $$
    update notifications set email_status = 'sending', email_attempts = email_attempts + 1,
        email_updated_at = now()
    where email_status = 'pending' and (p_id is null or id = p_id)
      and id in (select id from notifications where email_status = 'pending'
                 and (p_id is null or id = p_id) order by id limit 10 for update skip locked)
    returning *
$$;

create or replace function email_finish(p_id bigint, p_ok boolean, p_error text)
returns void language sql security definer set search_path = public, pg_temp as $$
    update notifications set email_status = case when p_ok then 'sent' else 'failed' end,
        email_error = case when p_ok then '' else left(coalesce(p_error, ''), 300) end,
        email_updated_at = now()
    where id = p_id and email_status = 'sending'
$$;

-- ---------------------------------------------------------------------
-- Rechte: nichts direkt, nur ausgewählte Funktionen.
-- ---------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

do $$
declare
    f record;
begin
    for f in select p.oid::regprocedure as sig from pg_proc p
             join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' loop
        execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    end loop;
end $$;

grant execute on function guest_state(text) to anon, authenticated;
grant execute on function guest_save_selection(text, bigint[], bigint[], text, text, text, text, text) to anon, authenticated;
grant execute on function guest_options(text) to anon, authenticated;
grant execute on function guest_finalize(text, text, text, text, text) to anon, authenticated;
grant execute on function guest_propose(text, text, text) to anon, authenticated;
grant execute on function guest_answer_host_proposal(text, bigint, boolean) to anon, authenticated;

grant execute on function admin_whoami() to authenticated;
grant execute on function admin_overview(boolean) to authenticated;
grant execute on function admin_save_activity(bigint, text, text, text, int, text, boolean, boolean) to authenticated;
grant execute on function admin_reorder_activities(bigint[]) to authenticated;
grant execute on function admin_save_slot(bigint, boolean, text, text, text, bigint[], text, boolean) to authenticated;
grant execute on function admin_set_slot_active(bigint, boolean) to authenticated;
grant execute on function admin_create_invitation(boolean) to authenticated;
grant execute on function admin_replace_link(boolean) to authenticated;
grant execute on function admin_set_invitation_status(boolean, text) to authenticated;
grant execute on function admin_reset_invitation(boolean) to authenticated;
grant execute on function admin_new_round(boolean) to authenticated;
grant execute on function admin_cancel_meeting(boolean) to authenticated;
grant execute on function admin_change_meeting(boolean, text, text, text, text, text) to authenticated;
grant execute on function admin_accept_proposal(bigint, text, text, text, bigint, text, text) to authenticated;
grant execute on function admin_reject_proposal(bigint, text) to authenticated;
grant execute on function admin_mark_read(bigint[]) to authenticated;
grant execute on function admin_save_settings(text, boolean) to authenticated;
grant execute on function admin_requeue_email(bigint) to authenticated;

grant execute on function email_claim(bigint) to service_role;
grant execute on function email_finish(bigint, boolean, text) to service_role;
