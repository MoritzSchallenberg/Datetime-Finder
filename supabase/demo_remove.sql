-- Entfernt alle Demodaten (Demo-Einladung samt Laras Demo-Zeiten, Treffen,
-- Vorschlägen und Benachrichtigungen). Echte Daten bleiben unberührt.
delete from notifications where invitation_id in (select id from invitations where is_demo);
delete from invitations where is_demo;   -- kaskadiert auf Tokens, Zeiten, Treffen, Vorschläge
