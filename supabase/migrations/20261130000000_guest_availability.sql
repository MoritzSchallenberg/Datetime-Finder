-- =====================================================================
-- Umbau: Lara trägt selbst ein, wann sie Zeit hat.
--
-- Vorher gab Moritz Termine (slots) vor, Lara wählte daraus aus.
-- Jetzt markiert Lara in einem Wochenraster ihre freien Zeitfenster und
-- wählt je Fenster, worauf sie am meisten Lust hat. Moritz sucht in der
-- Verwaltung ein Fenster aus und bestätigt das Treffen.
--
-- Unverändert bleiben: Einladung/Token, Aktivitäten, festgelegtes Treffen
-- (meetings), Änderungsvorschläge von Moritz (proposals, direction = 'host'),
-- Benachrichtigungen und E-Mail-Versand.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Alte Auswahl-Logik entfernen (Termine von Moritz, Laras Auswahl daraus)
-- ---------------------------------------------------------------------
drop function if exists guest_save_selection(text, bigint[], bigint[], text, text, text, text, text);
drop function if exists guest_options(text);
drop function if exists guest_finalize(text, text, text, text, text);
drop function if exists guest_propose(text, text, text);
drop function if exists admin_save_slot(bigint, boolean, text, text, text, bigint[], text, boolean);
drop function if exists admin_set_slot_active(bigint, boolean);
drop function if exists admin_accept_proposal(bigint, text, text, text, bigint, text, text);
drop function if exists admin_reject_proposal(bigint, text);
drop function if exists _compute_options(invitations, boolean);
drop function if exists _unavailable_hint(invitations, text);
drop function if exists _fits(slots, activities);
drop function if exists _slot_offered(slots, invitations);
drop function if exists _response_json(bigint);

drop table if exists responses;
drop table if exists slot_activities;
drop table if exists slots;

-- Offene Vorschläge von Lara aus dem alten Ablauf schließen.
update proposals set status = 'withdrawn', decided_at = now()
    where direction = 'guest' and status = 'open';

-- ---------------------------------------------------------------------
-- Neue Daten
-- ---------------------------------------------------------------------
create table if not exists guest_windows (
    id bigint generated always as identity primary key,
    invitation_id bigint not null references invitations(id) on delete cascade,
    start_at timestamptz not null,
    end_at timestamptz not null,
    activity_id bigint references activities(id) on delete set null,
    custom_text text not null default '',
    created_at timestamptz not null default now(),
    check (end_at > start_at)
);
create index if not exists guest_windows_inv on guest_windows (invitation_id, start_at);
alter table guest_windows enable row level security;

alter table invitations add column if not exists guest_message text not null default '';
alter table invitations add column if not exists availability_updated_at timestamptz;

-- ---------------------------------------------------------------------
-- Hilfsfunktionen
-- ---------------------------------------------------------------------
-- Berliner Datum + Uhrzeit (HH:MM, zusätzlich '24:00' = Mitternacht am Folgetag).
create or replace function _local_ts(p_date date, p_time text, p_field text)
returns timestamptz language plpgsql stable as $$
begin
    if p_time = '24:00' then
        return _local_to_utc(p_date + 1, time '00:00');
    end if;
    return _local_to_utc(p_date, _parse_time(p_time, p_field));
end $$;

create or replace function _hhmm_end(p_start timestamptz, p_end timestamptz) returns text
language sql stable as $$
    -- Ende als Berliner Uhrzeit; Mitternacht am Folgetag wird als 24:00 gezeigt.
    select case when (p_end at time zone 'Europe/Berlin')::date > (p_start at time zone 'Europe/Berlin')::date
                     and to_char(p_end at time zone 'Europe/Berlin', 'HH24:MI') = '00:00'
                then '24:00' else to_char(p_end at time zone 'Europe/Berlin', 'HH24:MI') end
$$;

create or replace function _window_json(p_w guest_windows) returns jsonb language sql stable as $$
    select jsonb_build_object(
        'id', p_w.id, 'start', _iso(p_w.start_at), 'end', _iso(p_w.end_at),
        'local_date', to_char(p_w.start_at at time zone 'Europe/Berlin', 'YYYY-MM-DD'),
        'local_start', to_char(p_w.start_at at time zone 'Europe/Berlin', 'HH24:MI'),
        'local_end', _hhmm_end(p_w.start_at, p_w.end_at),
        'past', p_w.end_at <= _now(),
        'activity_id', p_w.activity_id, 'activity_kind', a.kind, 'activity_name', a.name,
        'icon', a.icon, 'duration_min', a.duration_min, 'location', a.location,
        'custom_text', p_w.custom_text)
    from (select 1) x left join activities a on a.id = p_w.activity_id
$$;

create or replace function _windows_json(p_inv_id bigint) returns jsonb language sql stable as $$
    select coalesce(jsonb_agg(_window_json(w) order by w.start_at, w.id), '[]'::jsonb)
    from guest_windows w where w.invitation_id = p_inv_id
$$;

-- =====================================================================
-- Laras Seite
-- =====================================================================
create or replace function guest_state(p_token text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_inv invitations;
    v_m meetings;
    v_hp proposals;
begin
    v_inv := _invitation_for_token(p_token);
    select * into v_m from meetings where invitation_id = v_inv.id and status = 'confirmed';
    select * into v_hp from proposals
        where invitation_id = v_inv.id and direction = 'host' and status = 'open'
        order by id desc limit 1;
    return jsonb_build_object(
        'host_name', _setting('host_name'),
        'guest_name', _setting('guest_name'),
        'extra_program', _setting('extra_program'),
        'is_demo', v_inv.is_demo,
        'notice', v_inv.guest_notice,
        'server_time', _iso(_now()),
        'activities', coalesce((
            select jsonb_agg(_activity_json(x) - 'default_allowed' order by x.sort_order, x.id)
            from activities x where x.active), '[]'::jsonb),
        'windows', _windows_json(v_inv.id),
        'message', v_inv.guest_message,
        'availability_updated_at', _iso(v_inv.availability_updated_at),
        'meeting', _meeting_json(v_m),
        'host_proposal', _proposal_json(v_hp)
    );
end $$;

-- Lara speichert ihre freien Zeiten (ersetzt die bisherigen vollständig).
-- p_windows: [{"date":"YYYY-MM-DD","start":"HH:MM","end":"HH:MM"|"24:00",
--              "activity_id":<id>|null,"custom_text":"..."}]
create or replace function guest_save_availability(p_token text, p_windows jsonb, p_message text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_inv invitations;
    v_w jsonb;
    v_date date;
    v_start timestamptz;
    v_end timestamptz;
    v_act activities;
    v_act_id bigint;
    v_custom text;
    v_msg text := btrim(coalesce(p_message, ''));
    v_first boolean;
    v_body text;
    v_count int;
begin
    v_inv := _invitation_for_token(p_token, true);
    if exists (select 1 from meetings where invitation_id = v_inv.id and status = 'confirmed') then
        perform _err('already_confirmed', 'Es ist bereits ein Treffen festgelegt.');
    end if;
    if p_windows is null or jsonb_typeof(p_windows) <> 'array' then
        perform _err('invalid', 'Ungültige Anfrage. Bitte Seite neu laden.');
    end if;
    if jsonb_array_length(p_windows) = 0 then
        perform _err('no_windows', 'Bitte markiere mindestens eine Zeit, zu der du kannst.');
    end if;
    if jsonb_array_length(p_windows) > 80 then
        perform _err('invalid', 'Zu viele Zeiten auf einmal. Bitte fasse sie etwas zusammen.');
    end if;
    if length(v_msg) > 1000 then
        perform _err('too_long', 'Die Nachricht ist zu lang (max. 1000 Zeichen).', 'message');
    end if;

    v_first := v_inv.availability_updated_at is null;
    delete from guest_windows where invitation_id = v_inv.id;

    for v_w in select value from jsonb_array_elements(p_windows) loop
        if jsonb_typeof(v_w) <> 'object' then
            perform _err('invalid', 'Ungültige Anfrage. Bitte Seite neu laden.');
        end if;
        v_date := _parse_date(v_w ->> 'date', 'windows');
        v_start := _local_ts(v_date, v_w ->> 'start', 'windows');
        v_end := _local_ts(v_date, v_w ->> 'end', 'windows');
        if v_end <= v_start then
            perform _err('invalid', 'Das Ende einer Zeit muss nach ihrem Beginn liegen.', 'windows');
        end if;
        if v_end - v_start > interval '24 hours' then
            perform _err('invalid', 'Eine Zeit ist länger als einen Tag.', 'windows');
        end if;
        if v_start < _now() then
            perform _err('past', 'Eine Zeit liegt in der Vergangenheit. Bitte entferne sie.', 'windows');
        end if;
        if v_start > _now() + interval '366 days' then
            perform _err('too_far', 'Bitte nur Zeiten innerhalb des nächsten Jahres eintragen.', 'windows');
        end if;

        v_act := null;
        v_act_id := null;
        if coalesce(v_w ->> 'activity_id', '') <> '' then
            if (v_w ->> 'activity_id') !~ '^\d{1,18}$' then
                perform _err('invalid', 'Ungültige Aktivität.', 'windows');
            end if;
            select * into v_act from activities where id = (v_w ->> 'activity_id')::bigint and active;
            if not found then
                perform _err('activity_unavailable', 'Eine gewählte Aktivität wird nicht mehr angeboten. Bitte wähle neu.', 'windows');
            end if;
            v_act_id := v_act.id;
        end if;
        v_custom := btrim(coalesce(v_w ->> 'custom_text', ''));
        if v_act.kind = 'custom' then
            if v_custom = '' then
                perform _err('custom_empty', 'Bitte beschreibe kurz deine eigene Idee.', 'windows');
            end if;
            if length(v_custom) > 200 then
                perform _err('too_long', 'Eine Idee ist zu lang (max. 200 Zeichen).', 'windows');
            end if;
        else
            v_custom := '';
        end if;

        insert into guest_windows (invitation_id, start_at, end_at, activity_id, custom_text)
        values (v_inv.id, v_start, v_end, v_act_id, v_custom);
    end loop;

    if exists (select 1 from guest_windows a join guest_windows b
               on a.invitation_id = b.invitation_id and a.id < b.id
              and a.start_at < b.end_at and b.start_at < a.end_at
               where a.invitation_id = v_inv.id) then
        perform _err('overlap', 'Zwei Zeiten überschneiden sich. Bitte prüfe deine Auswahl.', 'windows');
    end if;

    update invitations set guest_message = v_msg, availability_updated_at = now(),
        guest_notice = '', updated_at = now()
        where id = v_inv.id;

    select count(*) into v_count from guest_windows where invitation_id = v_inv.id;
    select string_agg(
               to_char(w.start_at at time zone 'Europe/Berlin', 'DD.MM.') || ' '
               || to_char(w.start_at at time zone 'Europe/Berlin', 'HH24:MI') || '–'
               || _hhmm_end(w.start_at, w.end_at) || ' Uhr'
               || coalesce(' (' || case when a.kind = 'custom' then w.custom_text else a.name end || ')', ''),
               '; ' order by w.start_at)
        into v_body
        from (select * from guest_windows where invitation_id = v_inv.id order by start_at limit 8) w
        left join activities a on a.id = w.activity_id;
    if v_count > 8 then
        v_body := v_body || format('; und %s weitere', v_count - 8);
    end if;

    perform _notify(v_inv.id, 'availability',
        _setting('guest_name') || case when v_first then ' hat eingetragen, wann sie Zeit hat'
                                       else ' hat ihre freien Zeiten geändert' end,
        v_body || '.' || case when v_msg <> '' then ' Nachricht: ' || v_msg else '' end
            || ' Bitte such einen Termin aus.',
        'availability:' || v_inv.id || ':' || extract(epoch from clock_timestamp())::text);

    return jsonb_build_object('windows', _windows_json(v_inv.id), 'message', v_msg,
                              'availability_updated_at', _iso(now()));
end $$;

-- =====================================================================
-- Verwaltung
-- =====================================================================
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
        'invitation', case when v_inv.id is null then null else jsonb_build_object(
            'id', v_inv.id, 'status', v_inv.status, 'token', v_token,
            'guest_notice', v_inv.guest_notice, 'created_at', _iso(v_inv.created_at)) end,
        'availability', case when v_inv.id is null then null else jsonb_build_object(
            'windows', _windows_json(v_inv.id),
            'message', v_inv.guest_message,
            'updated_at', _iso(v_inv.availability_updated_at)) end,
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

-- Moritz wählt aus Laras Zeitfenster ein konkretes Treffen aus.
-- Zeilensperre auf die Einladung + Unique-Index: höchstens ein Treffen.
create or replace function admin_confirm_window(
    p_window_id bigint, p_date text, p_start text, p_end text,
    p_activity_id bigint, p_activity_name text, p_location text
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_w guest_windows;
    v_inv invitations;
    v_m meetings;
    v_date date;
    v_start timestamptz;
    v_end timestamptz;
    v_act_id bigint;
    v_name text := btrim(coalesce(p_activity_name, ''));
    v_loc text := btrim(coalesce(p_location, ''));
begin
    perform _require_admin();
    select * into v_w from guest_windows where id = p_window_id;
    if not found then
        perform _err('window_gone', 'Diese Zeit gibt es nicht mehr. Bitte neu laden.');
    end if;
    select * into v_inv from invitations where id = v_w.invitation_id for update;
    -- Nach der Sperre erneut lesen: Lara könnte ihre Zeiten gerade ersetzt haben.
    select * into v_w from guest_windows where id = p_window_id;
    if not found then
        perform _err('window_gone', 'Diese Zeit gibt es nicht mehr. Bitte neu laden.');
    end if;
    if exists (select 1 from meetings where invitation_id = v_inv.id and status = 'confirmed') then
        perform _err('already_confirmed', 'Es ist bereits ein Treffen festgelegt. Ändere oder hebe es zuerst auf.');
    end if;

    v_date := _parse_date(p_date, 'date');
    v_start := _local_ts(v_date, p_start, 'start');
    v_end := _local_ts(v_date, p_end, 'end');
    if v_end <= v_start then perform _err('invalid', 'Das Ende muss nach dem Beginn liegen.', 'end'); end if;
    if v_start <= _now() then perform _err('past', 'Der Termin liegt in der Vergangenheit.', 'date'); end if;
    if v_start < v_w.start_at or v_end > v_w.end_at then
        perform _err('outside', format('Bitte innerhalb von %s–%s Uhr bleiben, nur dann hat %s sicher Zeit.',
            to_char(v_w.start_at at time zone 'Europe/Berlin', 'HH24:MI'), _hhmm_end(v_w.start_at, v_w.end_at),
            _setting('guest_name')), 'start');
    end if;
    if v_name = '' or length(v_name) > 80 then
        perform _err('invalid', 'Bitte eine konkrete Aktivität angeben.', 'activity_name');
    end if;
    if length(v_loc) > 200 then perform _err('invalid', 'Der Treffpunkt ist zu lang.', 'location'); end if;
    select id into v_act_id from activities where id = p_activity_id;

    insert into meetings (invitation_id, status, uid, start_at, end_at, activity_id, activity_name,
                          location, source, message)
    values (v_inv.id, 'confirmed', gen_random_uuid()::text || '@datetool', v_start, v_end,
            v_act_id, v_name, v_loc, 'guest_window', v_inv.guest_message)
    returning * into v_m;
    update proposals set status = 'withdrawn', decided_at = now()
        where invitation_id = v_inv.id and status = 'open';
    update invitations set guest_notice = '', updated_at = now() where id = v_inv.id;
    return jsonb_build_object('meeting', _meeting_json(v_m));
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
    update invitations set guest_notice = _setting('host_name')
        || ' hat das Treffen aufgehoben. Du kannst deine Zeiten anpassen und neu senden.',
        updated_at = now() where id = v_inv.id;
end $$;

-- Neue Abstimmung: Treffen aufheben, Vorschläge schließen, Laras Zeiten leeren.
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
    delete from guest_windows where invitation_id = v_inv.id;
    update invitations set guest_message = '', availability_updated_at = null,
        guest_notice = 'Neue Abstimmung: Bitte trag erneut ein, wann du Zeit hast.',
        updated_at = now() where id = v_inv.id;
end $$;

-- Einladung zurücksetzen: alles von Lara löschen, Treffen aufheben.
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
    delete from guest_windows where invitation_id = v_inv.id;
    update invitations set guest_message = '', availability_updated_at = null,
        guest_notice = '', updated_at = now() where id = v_inv.id;
end $$;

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
grant execute on function guest_save_availability(text, jsonb, text) to anon, authenticated;
grant execute on function guest_answer_host_proposal(text, bigint, boolean) to anon, authenticated;

grant execute on function admin_whoami() to authenticated;
grant execute on function admin_overview(boolean) to authenticated;
grant execute on function admin_save_activity(bigint, text, text, text, int, text, boolean, boolean) to authenticated;
grant execute on function admin_reorder_activities(bigint[]) to authenticated;
grant execute on function admin_create_invitation(boolean) to authenticated;
grant execute on function admin_replace_link(boolean) to authenticated;
grant execute on function admin_set_invitation_status(boolean, text) to authenticated;
grant execute on function admin_reset_invitation(boolean) to authenticated;
grant execute on function admin_new_round(boolean) to authenticated;
grant execute on function admin_cancel_meeting(boolean) to authenticated;
grant execute on function admin_change_meeting(boolean, text, text, text, text, text) to authenticated;
grant execute on function admin_confirm_window(bigint, text, text, text, bigint, text, text) to authenticated;
grant execute on function admin_mark_read(bigint[]) to authenticated;
grant execute on function admin_save_settings(text, boolean) to authenticated;
grant execute on function admin_requeue_email(bigint) to authenticated;

grant execute on function email_claim(bigint) to service_role;
grant execute on function email_finish(bigint, boolean, text) to service_role;
