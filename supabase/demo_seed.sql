-- =====================================================================
-- DEMO-DATEN (fiktiv) – nur für Entwicklung und Tests.
--
-- * Alle Einträge sind mit is_demo = true markiert.
-- * Demo-Termine werden ausschließlich der Demo-Einladung angezeigt,
--   niemals der echten Einladung (serverseitig erzwungen).
-- * Entfernen mit supabase/demo_remove.sql.
-- Empfehlung: Demo am besten in einem separaten Supabase-Projekt testen.
-- =====================================================================
do $$
declare
    v_today date := (now() at time zone 'Europe/Berlin')::date;
    v_inv bigint;
    v_token text;
    v_slot bigint;
    rec record;
begin
    -- Alte Demodaten entfernen (idempotent).
    delete from invitations where is_demo;
    delete from slots where is_demo;

    for rec in select * from (values
        (2, '17:00', '19:00', array['Minigolf', 'Spaziergang', 'Café & Lernen'], 'Demo-Termin'),
        (3, '15:00', '20:00', array['Weihnachtsmarkt', 'Spaziergang', 'Kino', 'Café & Lernen'], 'Demo-Termin (Weihnachtsmarkt frei)'),
        (5, '18:30', '19:30', array['Minigolf', 'Spaziergang'], 'Demo: kurzes Zeitfenster'),
        (9, '10:00', '13:00', array['Café & Lernen', 'Spaziergang', 'Minigolf'], 'Demo-Termin')
    ) as t(days, t_start, t_end, acts, note) loop
        insert into slots (start_at, end_at, note, is_demo)
        values (((v_today + rec.days) + rec.t_start::time) at time zone 'Europe/Berlin',
                ((v_today + rec.days) + rec.t_end::time) at time zone 'Europe/Berlin',
                rec.note, true)
        returning id into v_slot;
        insert into slot_activities (slot_id, activity_id)
            select v_slot, id from activities where kind = 'concrete' and name = any(rec.acts);
    end loop;

    -- Ein Termin in der Sommerzeit (nächster Juni), um die Zeitumstellung zu prüfen.
    insert into slots (start_at, end_at, note, is_demo)
    values ((make_date(extract(year from v_today)::int + 1, 6, 12) + time '17:00') at time zone 'Europe/Berlin',
            (make_date(extract(year from v_today)::int + 1, 6, 12) + time '20:00') at time zone 'Europe/Berlin',
            'Demo: Sommerzeit', true)
    returning id into v_slot;
    insert into slot_activities (slot_id, activity_id)
        select v_slot, id from activities where kind = 'concrete' and name in ('Minigolf', 'Spaziergang', 'Kino');

    insert into invitations (is_demo) values (true) returning id into v_inv;
    v_token := _new_token();
    insert into invitation_tokens (invitation_id, token, token_hash) values (v_inv, v_token, _hash_token(v_token));

    raise notice 'DEMO-Einladung angelegt. Link: <deine-pages-url>/#%', v_token;
    raise notice 'Im Verwaltungsbereich über "Demomodus" sichtbar.';
end $$;
