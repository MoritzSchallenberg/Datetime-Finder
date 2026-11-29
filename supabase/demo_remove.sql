-- Entfernt alle Demodaten (Demo-Einladung samt Auswahl, Vorschlägen,
-- Terminen sowie alle Demo-Termine). Echte Daten bleiben unberührt.
delete from notifications where invitation_id in (select id from invitations where is_demo);
delete from invitations where is_demo;   -- kaskadiert auf Tokens, Auswahl, Termine, Vorschläge
delete from slots where is_demo;         -- kaskadiert auf slot_activities
