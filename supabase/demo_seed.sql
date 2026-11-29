-- =====================================================================
-- DEMO-DATEN (fiktiv) – nur für Entwicklung und Tests.
--
-- * Legt eine Demo-Einladung (is_demo = true) mit fiktiven freien Zeiten
--   von Lara an. Echte Einladungen bleiben unberührt.
-- * Im Verwaltungsbereich über „Demomodus“ sichtbar.
-- * Entfernen mit supabase/demo_remove.sql.
-- =====================================================================
do $$
declare
    v_today date := (now() at time zone 'Europe/Berlin')::date;
    v_inv bigint;
    v_token text;
    rec record;
begin
    -- Alte Demodaten entfernen (idempotent).
    delete from notifications where invitation_id in (select id from invitations where is_demo);
    delete from invitations where is_demo;

    insert into invitations (is_demo, guest_message, availability_updated_at, availability_version, drink_wish)
    values (true, 'Demo: Am Wochenende passt es mir am besten.', now(), 1, true)
    returning id into v_inv;
    v_token := _new_token();
    insert into invitation_tokens (invitation_id, token, token_hash) values (v_inv, v_token, _hash_token(v_token));

    -- Fiktive Wünsche im aktuellen Format (mehrere Wünsche, Favorit, Einstellungen).
    insert into guest_windows (invitation_id, start_at, end_at, activity_ids, favorite_id, mode, custom_text)
    select v_inv,
           ((v_today + t.days) + t.t_start::time) at time zone 'Europe/Berlin',
           ((v_today + t.days) + t.t_end::time) at time zone 'Europe/Berlin',
           coalesce((select array_agg(id order by array_position(t.acts, name)) from activities
                     where kind = 'concrete' and name = any(t.acts)), '{}'),
           (select id from activities where kind = 'concrete' and name = t.fav),
           t.mode, t.custom
    from (values
        (2, '17:00', '20:00', array['Minigolf', 'Bowling', 'Eis essen'], 'Minigolf', null, ''),
        (3, '14:00', '17:00', array['Café & Quatschen', 'Waffeln oder Kuchen essen'], null, 'surprise', ''),
        (5, '18:00', '21:00', array[]::text[], null, null, 'Eislaufen'),
        (9, '10:00', '13:00', array[]::text[], null, 'open', '')
    ) as t(days, t_start, t_end, acts, fav, mode, custom);

    -- Eine Zeit in der Sommerzeit (nächster Juni), um die Zeitumstellung zu prüfen.
    insert into guest_windows (invitation_id, start_at, end_at, activity_ids, mode)
    values (v_inv,
            (make_date(extract(year from v_today)::int + 1, 6, 12) + time '17:00') at time zone 'Europe/Berlin',
            (make_date(extract(year from v_today)::int + 1, 6, 12) + time '20:00') at time zone 'Europe/Berlin',
            coalesce((select array_agg(id) from activities where kind = 'concrete' and name = 'Spaziergang'), '{}'), null);

    raise notice 'DEMO-Einladung angelegt. Link: <deine-pages-url>/#%', v_token;
    raise notice 'Im Verwaltungsbereich über "Demomodus" sichtbar.';
end $$;
