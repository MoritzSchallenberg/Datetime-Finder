-- =====================================================================
-- Weiterentwicklung: größerer Aktivitätskatalog, mehrere Wünsche pro
-- Zeitfenster (mit Favorit), „offen für alles“ / „Überrasch mich“ /
-- eigene Idee als eindeutige Einstellungen, Freigaben pro Einladung,
-- optionaler Getränke-Wunsch, Ticketkarte mit Notizen.
--
-- Datensicherung: Vor jeder Umwandlung werden die betroffenen Tabellen
-- vollständig nach _backup_v3_* kopiert (nur für Admins/Service sichtbar,
-- kein API-Zugriff). Die alte Spalte guest_windows.activity_id bleibt
-- erhalten; sie wird nur noch gelesen, nicht mehr geschrieben.
-- =====================================================================

create table if not exists _backup_v3_activities as select * from activities;
create table if not exists _backup_v3_guest_windows as select * from guest_windows;
create table if not exists _backup_v3_invitations as select * from invitations;
create table if not exists _backup_v3_meetings as select * from meetings;
alter table _backup_v3_activities enable row level security;
alter table _backup_v3_guest_windows enable row level security;
alter table _backup_v3_invitations enable row level security;
alter table _backup_v3_meetings enable row level security;

-- ---------------------------------------------------------------------
-- Schema-Erweiterungen (kompatibel, mit Standardwerten)
-- ---------------------------------------------------------------------
alter table activities add column if not exists categories text[] not null default '{}';
alter table activities add column if not exists requires_release boolean not null default false;
alter table activities add column if not exists available_from date;
alter table activities add column if not exists available_until date;

alter table invitations add column if not exists released_activity_ids bigint[] not null default '{}';
alter table invitations add column if not exists drink_wish boolean not null default false;
alter table invitations add column if not exists availability_version int not null default 0;
alter table invitations add column if not exists last_save_key text;

alter table guest_windows add column if not exists activity_ids bigint[] not null default '{}';
alter table guest_windows add column if not exists favorite_id bigint;
alter table guest_windows add column if not exists mode text;
alter table guest_windows drop constraint if exists guest_windows_mode_check;
alter table guest_windows add constraint guest_windows_mode_check check (mode is null or mode in ('open', 'surprise'));

alter table meetings add column if not exists host_note text not null default '';
alter table meetings add column if not exists addon_text text not null default '';

insert into app_settings (key, value) values
    ('ticket_note', ''),
    ('quick_ranges', '[{"label":"Vormittags","from":9,"to":12},{"label":"Nachmittags","from":14,"to":18},{"label":"Abends","from":18,"to":22}]'),
    ('day_start', '8'),
    ('day_end', '24')
on conflict (key) do nothing;

-- Bereits gesendete Antworten zählen als Version 1.
update invitations set availability_version = 1
    where availability_updated_at is not null and availability_version = 0;

-- ---------------------------------------------------------------------
-- Alte Einzelwünsche in das neue Format übernehmen (ohne Umdeutung):
--  * konkrete Aktivität  -> Auswahl mit genau diesem einen Element
--  * „Überrasch mich“    -> mode = 'surprise'
--  * „Eigener Vorschlag“ -> custom_text bleibt (war schon gespeichert)
--  * „Egal“ (leer)       -> mode = 'open' („Ich bin für alles offen“)
-- Nur Zeilen, die noch nicht im neuen Format sind.
-- ---------------------------------------------------------------------
update guest_windows w set activity_ids = array[w.activity_id]
    from activities a
    where a.id = w.activity_id and a.kind = 'concrete' and w.activity_ids = '{}' and w.mode is null;
update guest_windows w set mode = 'surprise'
    from activities a
    where a.id = w.activity_id and a.kind = 'surprise' and w.activity_ids = '{}' and w.mode is null;
update guest_windows set mode = 'open'
    where activity_id is null and activity_ids = '{}' and mode is null and btrim(custom_text) = '';

-- ---------------------------------------------------------------------
-- Katalog: vorhandene Einträge behalten (Dauern bleiben), Texte, Icons
-- und Kategorien ergänzen, neue Aktivitäten hinzufügen.
-- Kategorien: gemuetlich, spiel, draussen, essen
-- Icons: Schlüssel eines lokalen SVG-Symbols (docs/assets/icons.svg).
-- ---------------------------------------------------------------------
create temporary table _catalog (
    name text, description text, icon text, duration int, cats text[], release boolean, sort int
) on commit drop;
insert into _catalog values
    ('Minigolf', 'Eine kleine Runde gegeneinander?', 'minigolf', 90, '{spiel,draussen}', false, 10),
    ('Café & Lernen', 'Kaffee, ein bisschen Lernen und gute Gesellschaft.', 'study', 120, '{gemuetlich,essen}', false, 20),
    ('Weihnachtsmarkt', 'Lichter, etwas Warmes und eine Runde über den Markt.', 'xmas', 90, '{draussen,essen}', true, 30),
    ('Spaziergang', 'Einfach loslaufen und ein bisschen quatschen.', 'walk', 60, '{draussen,gemuetlich}', false, 40),
    ('Kino', 'Ein Film und vielleicht noch etwas Popcorn.', 'cinema', 150, '{gemuetlich}', false, 50),
    ('Café & Quatschen', 'Mal ohne Lernzettel zusammensitzen.', 'coffee', 90, '{gemuetlich,essen}', false, 60),
    ('Frühstück oder Brunch', 'Gemeinsam gemütlich in den Tag starten.', 'brunch', 120, '{gemuetlich,essen}', false, 70),
    ('Eis essen', 'Eine kleine Eis-Pause zusammen.', 'icecream', 45, '{essen,draussen}', false, 80),
    ('Waffeln oder Kuchen essen', 'Etwas Süßes und Zeit zum Reden.', 'cake', 60, '{essen,gemuetlich}', false, 90),
    ('Heiße Schokolade trinken', 'Etwas Warmes für kalte Tage.', 'cocoa', 45, '{essen,gemuetlich}', false, 100),
    ('Bowling', 'Mal sehen, wer die meisten Pins trifft.', 'bowling', 90, '{spiel}', false, 110),
    ('Billard', 'Eine entspannte Runde am Billardtisch.', 'billiards', 60, '{spiel}', false, 120),
    ('Darts', 'Ein paar Pfeile und ein kleiner Wettkampf.', 'darts', 60, '{spiel}', false, 130),
    ('Brettspielcafé', 'Ein Spiel aussuchen und zusammen ausprobieren.', 'boardgame', 120, '{spiel,gemuetlich}', false, 140),
    ('Escape Room', 'Gemeinsam rätseln und einen Ausweg finden.', 'key', 90, '{spiel}', false, 150),
    ('Schlittschuhlaufen', 'Ein paar Runden auf dem Eis drehen.', 'skate', 90, '{draussen,spiel}', true, 160),
    ('Museum oder Ausstellung', 'Zusammen etwas Neues entdecken.', 'museum', 120, '{gemuetlich}', false, 170),
    ('Im Buchladen stöbern', 'Bücher entdecken und Lieblingsseiten zeigen.', 'book', 60, '{gemuetlich}', false, 180),
    ('Kleine Fototour', 'Unterwegs schöne Ecken und kleine Momente festhalten.', 'camera', 90, '{draussen}', false, 190),
    ('Gemeinsam essen gehen', 'Etwas Leckeres suchen und in Ruhe zusammensitzen.', 'dinner', 90, '{essen,gemuetlich}', false, 200);

-- Vorhandene Einträge: Dauer, Treffpunkt, Aktivstatus bleiben wie im Projekt.
update activities a set description = c.description, icon = c.icon, categories = c.cats,
        requires_release = c.release, sort_order = c.sort, updated_at = now()
    from _catalog c where a.name = c.name and a.kind = 'concrete';
insert into activities (kind, name, description, icon, duration_min, categories, requires_release, sort_order, active)
    select 'concrete', c.name, c.description, c.icon, c.duration, c.cats, c.release, c.sort, true
    from _catalog c where not exists (select 1 from activities a where a.name = c.name and a.kind = 'concrete');
-- Besondere Optionen sind jetzt feste Einstellungen der Oberfläche; die alten
-- Zeilen bleiben für historische Antworten erhalten.
update activities set icon = case kind when 'surprise' then 'surprise' else 'pencil' end, sort_order = 1000 + sort_order
    where kind in ('surprise', 'custom') and sort_order < 1000;

-- ---------------------------------------------------------------------
-- Hilfsfunktionen
-- ---------------------------------------------------------------------
-- Entfernt jeden Leerraum am Anfang/Ende (auch Tabs, Zeilenumbrüche, geschützte Leerzeichen).
create or replace function _trim(p_text text) returns text language sql immutable as $$
    select regexp_replace(coalesce(p_text, ''), '^[\s\u00a0]+|[\s\u00a0]+$', '', 'g')
$$;

create or replace function _int_setting(p_key text, p_default int) returns int language sql stable as $$
    select case when _setting(p_key) ~ '^\d{1,2}$' then _setting(p_key)::int else p_default end
$$;

create or replace function _quick_ranges() returns jsonb language sql stable as $$
    select case when _setting('quick_ranges') <> '' then _setting('quick_ranges')::jsonb else '[]'::jsonb end
$$;

-- Für Lara angeboten: aktiv, konkret und (falls nötig) für die Einladung freigegeben.
create or replace function _offered(p_a activities, p_inv invitations) returns boolean language sql stable as $$
    select p_a.active and p_a.kind = 'concrete'
       and (not p_a.requires_release or p_a.id = any(p_inv.released_activity_ids))
$$;

create or replace function _in_season(p_a activities, p_day date) returns boolean language sql stable as $$
    select (p_a.available_from is null or p_day >= p_a.available_from)
       and (p_a.available_until is null or p_day <= p_a.available_until)
$$;

create or replace function _activity_json(p_a activities) returns jsonb language sql stable as $$
    select jsonb_build_object('id', p_a.id, 'kind', p_a.kind, 'name', p_a.name,
        'description', p_a.description, 'icon', p_a.icon, 'duration_min', p_a.duration_min,
        'location', p_a.location, 'default_allowed', p_a.default_allowed,
        'sort_order', p_a.sort_order, 'active', p_a.active,
        'categories', to_jsonb(p_a.categories), 'requires_release', p_a.requires_release,
        'available_from', coalesce(to_char(p_a.available_from, 'YYYY-MM-DD'), ''),
        'available_until', coalesce(to_char(p_a.available_until, 'YYYY-MM-DD'), ''))
$$;

create or replace function _meeting_json(p_m meetings) returns jsonb language sql stable as $$
    select case when p_m.id is null then null else jsonb_build_object(
        'id', p_m.id, 'status', p_m.status, 'uid', p_m.uid, 'sequence', p_m.sequence,
        'start', _iso(p_m.start_at), 'end', _iso(p_m.end_at),
        'activity_id', p_m.activity_id, 'activity_name', p_m.activity_name,
        'icon', (select icon from activities where id = p_m.activity_id),
        'location', p_m.location, 'message', p_m.message, 'source', p_m.source,
        'host_note', p_m.host_note, 'addon_text', p_m.addon_text,
        'change_note', p_m.change_note, 'created_at', _iso(p_m.created_at),
        'updated_at', _iso(p_m.updated_at), 'cancelled_at', _iso(p_m.cancelled_at)) end
$$;

-- Ein Zeitfenster mit allen Wünschen. Namen kommen auch von deaktivierten
-- Einträgen (historische Antworten bleiben verständlich). „fits“ = Dauer
-- passt ins Fenster, „offered“ = aktuell aktiv, freigegeben und in Saison.
create or replace function _window_json(p_w guest_windows) returns jsonb language sql stable as $$
    select jsonb_build_object(
        'id', p_w.id, 'start', _iso(p_w.start_at), 'end', _iso(p_w.end_at),
        'local_date', to_char(p_w.start_at at time zone 'Europe/Berlin', 'YYYY-MM-DD'),
        'local_start', to_char(p_w.start_at at time zone 'Europe/Berlin', 'HH24:MI'),
        'local_end', _hhmm_end(p_w.start_at, p_w.end_at),
        'minutes', (extract(epoch from (p_w.end_at - p_w.start_at)) / 60)::int,
        'past', p_w.end_at <= _now(),
        'activity_ids', to_jsonb(p_w.activity_ids), 'favorite_id', p_w.favorite_id,
        'mode', p_w.mode, 'custom_text', p_w.custom_text,
        'wishes', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', a.id, 'name', a.name, 'icon', a.icon, 'duration_min', a.duration_min,
                'location', a.location, 'favorite', a.id = p_w.favorite_id,
                'fits', a.duration_min is null
                        or p_w.start_at + make_interval(mins => a.duration_min) <= p_w.end_at,
                'offered', _offered(a, i) and _in_season(a, (p_w.start_at at time zone 'Europe/Berlin')::date))
                order by (a.id = p_w.favorite_id) desc, a.sort_order, a.id)
            from activities a, invitations i
            where a.id = any(p_w.activity_ids) and i.id = p_w.invitation_id), '[]'::jsonb))
$$;

create or replace function _offered_json(p_inv invitations) returns jsonb language sql stable as $$
    select coalesce(jsonb_agg(_activity_json(x) - 'default_allowed' - 'location' order by x.sort_order, x.id), '[]'::jsonb)
    from activities x where _offered(x, p_inv)
$$;

create or replace function _guest_settings() returns jsonb language sql stable as $$
    select jsonb_build_object('quick_ranges', _quick_ranges(),
        'day_start', _int_setting('day_start', 8), 'day_end', _int_setting('day_end', 24))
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
        'ticket_note', _setting('ticket_note'),
        'settings', _guest_settings(),
        'is_demo', v_inv.is_demo,
        'preview', false,
        'notice', v_inv.guest_notice,
        'server_time', _iso(_now()),
        'activities', _offered_json(v_inv),
        'windows', _windows_json(v_inv.id),
        'message', v_inv.guest_message,
        'drink_wish', v_inv.drink_wish,
        'availability_version', v_inv.availability_version,
        'availability_updated_at', _iso(v_inv.availability_updated_at),
        'meeting', _meeting_json(v_m),
        'host_proposal', _proposal_json(v_hp)
    );
end $$;

drop function if exists guest_save_availability(text, jsonb, text);

-- Lara speichert ihre Zeiten und Wünsche (ersetzt den bisherigen Stand).
-- p_windows: [{"date","start","end","activity_ids":[..],"favorite_id":n|null,
--              "mode":"open"|"surprise"|null,"custom_text":"..."}]
-- p_request_key: gleicher Schlüssel = Wiederholung (Doppelklick/Netzfehler).
create or replace function guest_save_availability(
    p_token text, p_windows jsonb, p_message text, p_drink_wish boolean, p_request_key text
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_inv invitations;
    v_w jsonb;
    v_date date;
    v_start timestamptz;
    v_end timestamptz;
    v_ids bigint[];
    v_fav bigint;
    v_mode text;
    v_custom text;
    v_bad text;
    v_msg text := _trim(p_message);
    v_body text;
    v_count int;
    v_version int;
begin
    if p_request_key is null or p_request_key !~ '^[A-Za-z0-9_-]{16,80}$' then
        perform _err('invalid', 'Ungültige Anfrage. Bitte Seite neu laden.');
    end if;
    v_inv := _invitation_for_token(p_token, true);
    if v_inv.last_save_key = p_request_key then
        return jsonb_build_object('windows', _windows_json(v_inv.id), 'message', v_inv.guest_message,
            'availability_version', v_inv.availability_version, 'repeated', true);
    end if;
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

        -- Wünsche
        if v_w -> 'activity_ids' is not null and jsonb_typeof(v_w -> 'activity_ids') not in ('array', 'null') then
            perform _err('invalid', 'Ungültige Aktivitäten.', 'windows');
        end if;
        if exists (select 1 from jsonb_array_elements_text(coalesce(v_w -> 'activity_ids', '[]')) x
                   where x !~ '^\d{1,18}$') then
            perform _err('invalid', 'Ungültige Aktivitäten.', 'windows');
        end if;
        select coalesce(array_agg(distinct x::bigint), '{}') into v_ids
            from jsonb_array_elements_text(coalesce(v_w -> 'activity_ids', '[]')) x;
        if cardinality(v_ids) > 25 then
            perform _err('invalid', 'Zu viele Wünsche für eine Zeit.', 'windows');
        end if;
        select string_agg(coalesce(a.name, '?'), ', ') into v_bad
            from unnest(v_ids) i(id) left join activities a on a.id = i.id
            where a.id is null or not _offered(a, v_inv) or not _in_season(a, v_date);
        if v_bad is not null then
            perform _err('activity_unavailable',
                format('„%s“ ist für diese Zeit nicht verfügbar. Bitte wähle neu.', v_bad), 'windows');
        end if;
        v_fav := case when coalesce(v_w ->> 'favorite_id', '') ~ '^\d{1,18}$' then (v_w ->> 'favorite_id')::bigint end;
        if coalesce(v_w ->> 'favorite_id', '') <> '' and v_fav is null then
            perform _err('invalid', 'Ungültiger Favorit.', 'windows');
        end if;
        if v_fav is not null and not (v_fav = any(v_ids)) then
            perform _err('invalid', 'Der Favorit muss zu deinen Wünschen gehören.', 'windows');
        end if;
        v_mode := nullif(v_w ->> 'mode', '');
        if v_mode is not null and v_mode not in ('open', 'surprise') then
            perform _err('invalid', 'Ungültige Einstellung.', 'windows');
        end if;
        v_custom := _trim(v_w ->> 'custom_text');
        if length(v_custom) > 200 then
            perform _err('too_long', 'Eine Idee ist zu lang (max. 200 Zeichen).', 'windows');
        end if;
        if v_mode = 'open' and (cardinality(v_ids) > 0 or v_custom <> '') then
            perform _err('invalid', '„Ich bin für alles offen“ lässt sich nicht mit konkreten Wünschen kombinieren.', 'windows');
        end if;
        if v_mode is null and cardinality(v_ids) = 0 and v_custom = '' then
            perform _err('no_wish', 'Bitte wähle für jede Zeit mindestens einen Wunsch – oder „Ich bin für alles offen“.', 'windows');
        end if;

        insert into guest_windows (invitation_id, start_at, end_at, activity_ids, favorite_id, mode, custom_text)
        values (v_inv.id, v_start, v_end, v_ids, v_fav, v_mode, v_custom);
    end loop;

    if exists (select 1 from guest_windows a join guest_windows b
               on a.invitation_id = b.invitation_id and a.id < b.id
              and a.start_at < b.end_at and b.start_at < a.end_at
               where a.invitation_id = v_inv.id) then
        perform _err('overlap', 'Zwei Zeiten überschneiden sich. Bitte prüfe deine Auswahl.', 'windows');
    end if;

    v_version := v_inv.availability_version + 1;
    update invitations set guest_message = v_msg, drink_wish = coalesce(p_drink_wish, false),
        availability_updated_at = now(), availability_version = v_version,
        last_save_key = p_request_key, guest_notice = '', updated_at = now()
        where id = v_inv.id;

    select count(*) into v_count from guest_windows where invitation_id = v_inv.id;
    select string_agg(
               to_char(w.start_at at time zone 'Europe/Berlin', 'DD.MM.') || ' '
               || to_char(w.start_at at time zone 'Europe/Berlin', 'HH24:MI') || '–'
               || _hhmm_end(w.start_at, w.end_at) || ' Uhr ('
               || concat_ws(', ',
                    case w.mode when 'open' then 'offen für alles' when 'surprise' then 'Überraschung' end,
                    (select string_agg(case when a.id = w.favorite_id then '★ ' else '' end || a.name, ', '
                                       order by (a.id = w.favorite_id) desc, a.sort_order)
                       from activities a where a.id = any(w.activity_ids)),
                    nullif('Idee: ' || w.custom_text, 'Idee: '))
               || ')',
               '; ' order by w.start_at)
        into v_body
        from (select * from guest_windows where invitation_id = v_inv.id order by start_at limit 8) w;
    if v_count > 8 then
        v_body := v_body || format('; und %s weitere', v_count - 8);
    end if;

    perform _notify(v_inv.id, 'availability',
        case when v_version = 1 then _setting('guest_name') || ' hat ihre Wünsche geschickt'
             else _setting('guest_name') || format(' hat ihre Antwort aktualisiert (Version %s)', v_version) end,
        v_body || '.'
            || case when coalesce(p_drink_wish, false) then ' Danach gern noch etwas trinken.' else '' end
            || case when v_msg <> '' then ' Nachricht: ' || v_msg else '' end
            || ' Bitte such einen Termin aus.',
        'availability:' || v_inv.id || ':v' || v_version);

    return jsonb_build_object('windows', _windows_json(v_inv.id), 'message', v_msg,
                              'availability_version', v_version, 'repeated', false);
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
            'extra_program', _setting('extra_program'), 'ticket_note', _setting('ticket_note'),
            'email_enabled', _setting('email_enabled') = 'true') || _guest_settings(),
        'activities', coalesce((select jsonb_agg(_activity_json(x) order by x.sort_order, x.id)
                                from activities x where x.kind = 'concrete'), '[]'::jsonb),
        'invitation', case when v_inv.id is null then null else jsonb_build_object(
            'id', v_inv.id, 'status', v_inv.status, 'token', v_token,
            'released_activity_ids', to_jsonb(v_inv.released_activity_ids),
            'guest_notice', v_inv.guest_notice, 'created_at', _iso(v_inv.created_at)) end,
        'availability', case when v_inv.id is null then null else jsonb_build_object(
            'windows', _windows_json(v_inv.id),
            'message', v_inv.guest_message,
            'drink_wish', v_inv.drink_wish,
            'version', v_inv.availability_version,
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

-- Vorschau für die Verwaltung: so sieht Laras Seite mit dem aktuellen
-- Katalog und den Freigaben aus. Keine Antworten, kein Token nötig.
create or replace function admin_preview_state(p_demo boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_inv invitations;
begin
    perform _require_admin();
    v_inv := _current_invitation(p_demo);
    return jsonb_build_object(
        'host_name', _setting('host_name'), 'guest_name', _setting('guest_name'),
        'extra_program', _setting('extra_program'), 'ticket_note', _setting('ticket_note'),
        'settings', _guest_settings(), 'is_demo', coalesce(p_demo, false), 'preview', true,
        'notice', '', 'server_time', _iso(_now()),
        'activities', coalesce((select jsonb_agg(_activity_json(x) - 'default_allowed' - 'location' order by x.sort_order, x.id)
                                from activities x where x.active and x.kind = 'concrete'
                                and (not x.requires_release or x.id = any(coalesce(v_inv.released_activity_ids, '{}')))), '[]'::jsonb),
        'windows', '[]'::jsonb, 'message', '', 'drink_wish', false, 'availability_version', 0,
        'availability_updated_at', null, 'meeting', null, 'host_proposal', null);
end $$;

drop function if exists admin_save_activity(bigint, text, text, text, int, text, boolean, boolean);
create or replace function admin_save_activity(
    p_id bigint, p_name text, p_description text, p_icon text, p_duration_min int,
    p_location text, p_categories text[], p_requires_release boolean,
    p_available_from text, p_available_until text, p_active boolean
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_a activities;
    v_name text := btrim(coalesce(p_name, ''));
    v_from date;
    v_until date;
    v_cats text[];
begin
    perform _require_admin();
    if v_name = '' or length(v_name) > 60 then
        perform _err('invalid', 'Bitte einen Namen (max. 60 Zeichen) angeben.', 'name');
    end if;
    if length(coalesce(p_description, '')) > 200 or length(coalesce(p_location, '')) > 200 then
        perform _err('invalid', 'Eine Angabe ist zu lang.');
    end if;
    if coalesce(p_icon, '') !~ '^[a-z0-9-]{0,40}$' then
        perform _err('invalid', 'Ungültiges Symbol.', 'icon');
    end if;
    if p_duration_min is null or p_duration_min < 5 or p_duration_min > 1440 then
        perform _err('invalid', 'Bitte eine Dauer zwischen 5 und 1440 Minuten angeben.', 'duration_min');
    end if;
    select coalesce(array_agg(distinct c), '{}') into v_cats from unnest(coalesce(p_categories, '{}')) c;
    if exists (select 1 from unnest(v_cats) c where c not in ('gemuetlich', 'spiel', 'draussen', 'essen')) then
        perform _err('invalid', 'Unbekannte Kategorie.', 'categories');
    end if;
    if coalesce(p_available_from, '') <> '' then v_from := _parse_date(p_available_from, 'available_from'); end if;
    if coalesce(p_available_until, '') <> '' then v_until := _parse_date(p_available_until, 'available_until'); end if;
    if v_from is not null and v_until is not null and v_until < v_from then
        perform _err('invalid', 'Das Enddatum liegt vor dem Startdatum.', 'available_until');
    end if;
    if p_id is not null then
        select * into v_a from activities where id = p_id and kind = 'concrete' for update;
        if not found then perform _err('not_found', 'Aktivität nicht gefunden.'); end if;
        update activities set name = v_name, description = btrim(coalesce(p_description, '')),
            icon = coalesce(p_icon, ''), duration_min = p_duration_min,
            location = btrim(coalesce(p_location, '')), categories = v_cats,
            requires_release = coalesce(p_requires_release, false),
            available_from = v_from, available_until = v_until,
            active = coalesce(p_active, true), updated_at = now()
            where id = p_id returning * into v_a;
    else
        insert into activities (kind, name, description, icon, duration_min, location, categories,
                                requires_release, available_from, available_until, sort_order, active)
        values ('concrete', v_name, btrim(coalesce(p_description, '')), coalesce(p_icon, ''), p_duration_min,
                btrim(coalesce(p_location, '')), v_cats, coalesce(p_requires_release, false), v_from, v_until,
                coalesce((select max(sort_order) from activities where kind = 'concrete'), 0) + 10,
                coalesce(p_active, true))
        returning * into v_a;
    end if;
    -- Bestätigte Termine und gespeicherte Antworten bleiben unverändert.
    return _activity_json(v_a);
end $$;

-- Freigaben für saisonale/veranstaltungsabhängige Aktivitäten pro Einladung.
create or replace function admin_set_released(p_demo boolean, p_ids bigint[])
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_inv invitations;
begin
    perform _require_admin();
    v_inv := _require_invitation(p_demo);
    update invitations set released_activity_ids = coalesce((
            select array_agg(id order by sort_order) from activities
            where id = any(coalesce(p_ids, '{}')) and kind = 'concrete'), '{}'),
        updated_at = now()
        where id = v_inv.id;
end $$;

drop function if exists admin_confirm_window(bigint, text, text, text, bigint, text, text);
-- Moritz legt aus Laras Zeitfenster ein konkretes Treffen fest.
-- Das Ende (inkl. eines optionalen Zusatzes wie „danach etwas trinken“)
-- muss innerhalb ihres Fensters liegen.
create or replace function admin_confirm_window(
    p_window_id bigint, p_date text, p_start text, p_end text,
    p_activity_id bigint, p_activity_name text, p_location text,
    p_host_note text, p_addon_text text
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
    v_note text := btrim(coalesce(p_host_note, ''));
    v_addon text := btrim(coalesce(p_addon_text, ''));
begin
    perform _require_admin();
    select * into v_w from guest_windows where id = p_window_id;
    if not found then
        perform _err('window_gone', 'Diese Zeit gibt es nicht mehr. Bitte neu laden.');
    end if;
    select * into v_inv from invitations where id = v_w.invitation_id for update;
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
    if length(v_note) > 300 then perform _err('invalid', 'Die Nachricht ist zu lang (max. 300 Zeichen).', 'host_note'); end if;
    if length(v_addon) > 120 then perform _err('invalid', 'Der Zusatz ist zu lang.', 'addon_text'); end if;
    select id into v_act_id from activities where id = p_activity_id;

    insert into meetings (invitation_id, status, uid, start_at, end_at, activity_id, activity_name,
                          location, source, message, host_note, addon_text)
    values (v_inv.id, 'confirmed', gen_random_uuid()::text || '@datetool', v_start, v_end,
            v_act_id, v_name, v_loc, 'guest_window', v_inv.guest_message, v_note, v_addon)
    returning * into v_m;
    update proposals set status = 'withdrawn', decided_at = now()
        where invitation_id = v_inv.id and status = 'open';
    update invitations set guest_notice = '', updated_at = now() where id = v_inv.id;
    return jsonb_build_object('meeting', _meeting_json(v_m));
end $$;

drop function if exists admin_save_settings(text, boolean);
create or replace function admin_save_settings(
    p_extra_program text, p_email_enabled boolean, p_ticket_note text,
    p_quick_ranges jsonb, p_day_start int, p_day_end int
) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
    r jsonb;
begin
    perform _require_admin();
    if length(coalesce(p_extra_program, '')) > 120 then
        perform _err('invalid', 'Der Programmpunkt ist zu lang.', 'extra_program');
    end if;
    if length(coalesce(p_ticket_note, '')) > 160 then
        perform _err('invalid', 'Der Zusatztext ist zu lang (max. 160 Zeichen).', 'ticket_note');
    end if;
    if p_day_start is null or p_day_end is null or p_day_start < 0 or p_day_end > 24 or p_day_end - p_day_start < 1 then
        perform _err('invalid', 'Bitte gültige Stunden angeben (0–24, Ende nach Beginn).', 'day_start');
    end if;
    if p_quick_ranges is null or jsonb_typeof(p_quick_ranges) <> 'array' or jsonb_array_length(p_quick_ranges) > 6 then
        perform _err('invalid', 'Ungültige Abkürzungen.', 'quick_ranges');
    end if;
    for r in select value from jsonb_array_elements(p_quick_ranges) loop
        if jsonb_typeof(r) <> 'object' or length(btrim(coalesce(r ->> 'label', ''))) not between 1 and 30
           or coalesce(r ->> 'from', '') !~ '^\d{1,2}$' or coalesce(r ->> 'to', '') !~ '^\d{1,2}$'
           or (r ->> 'from')::int >= (r ->> 'to')::int or (r ->> 'to')::int > 24 then
            perform _err('invalid', 'Bitte jede Abkürzung mit Namen und gültigen Stunden angeben.', 'quick_ranges');
        end if;
    end loop;
    insert into app_settings (key, value) values
        ('extra_program', btrim(coalesce(p_extra_program, ''))),
        ('email_enabled', case when p_email_enabled then 'true' else 'false' end),
        ('ticket_note', btrim(coalesce(p_ticket_note, ''))),
        ('quick_ranges', p_quick_ranges::text),
        ('day_start', p_day_start::text),
        ('day_end', p_day_end::text)
    on conflict (key) do update set value = excluded.value;
end $$;

-- Neue Abstimmung/Zurücksetzen leeren auch die neuen Felder.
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
    update invitations set guest_message = '', availability_updated_at = null, drink_wish = false,
        guest_notice = 'Neue Abstimmung: Bitte trag erneut ein, wann du Zeit hast.',
        updated_at = now() where id = v_inv.id;
end $$;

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
    update invitations set guest_message = '', availability_updated_at = null, drink_wish = false,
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
grant execute on function guest_save_availability(text, jsonb, text, boolean, text) to anon, authenticated;
grant execute on function guest_answer_host_proposal(text, bigint, boolean) to anon, authenticated;

grant execute on function admin_whoami() to authenticated;
grant execute on function admin_overview(boolean) to authenticated;
grant execute on function admin_preview_state(boolean) to authenticated;
grant execute on function admin_save_activity(bigint, text, text, text, int, text, text[], boolean, text, text, boolean) to authenticated;
grant execute on function admin_reorder_activities(bigint[]) to authenticated;
grant execute on function admin_set_released(boolean, bigint[]) to authenticated;
grant execute on function admin_create_invitation(boolean) to authenticated;
grant execute on function admin_replace_link(boolean) to authenticated;
grant execute on function admin_set_invitation_status(boolean, text) to authenticated;
grant execute on function admin_reset_invitation(boolean) to authenticated;
grant execute on function admin_new_round(boolean) to authenticated;
grant execute on function admin_cancel_meeting(boolean) to authenticated;
grant execute on function admin_change_meeting(boolean, text, text, text, text, text) to authenticated;
grant execute on function admin_confirm_window(bigint, text, text, text, bigint, text, text, text, text) to authenticated;
grant execute on function admin_mark_read(bigint[]) to authenticated;
grant execute on function admin_save_settings(text, boolean, text, jsonb, int, int) to authenticated;
grant execute on function admin_requeue_email(bigint) to authenticated;

grant execute on function email_claim(bigint) to service_role;
grant execute on function email_finish(bigint, boolean, text) to service_role;
