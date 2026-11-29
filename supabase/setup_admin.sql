-- Verwaltungszugang freischalten.
-- 1. In Supabase: Authentication -> Users -> "Add user" (E-Mail + Passwort).
-- 2. Unten die E-Mail-Adresse eintragen und dieses Skript im SQL Editor ausführen.
insert into admin_users (user_id)
select id from auth.users where email = 'DEINE-EMAIL@example.com'
on conflict do nothing;

-- Kontrolle:
select u.email from admin_users a join auth.users u on u.id = a.user_id;
