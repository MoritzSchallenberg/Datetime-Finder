# Übergabe: „Termin finden – Moritz & Lara“

> Für einen neuen Claude-Chat: Bitte diese Datei und danach `README.md` lesen. Hier steht der vollständige Projektstand vom 29.11.2026 (zuletzt aktualisiert im vierten Chat auf dem Linux-Rechner).

## Ziel
Eine Web-App, in der Lara über einen persönlichen Link in einem **Wochenraster einträgt, wann sie Zeit hat**, und je Zeit wählt, worauf sie am meisten Lust hat. Moritz sucht in der Verwaltung daraus einen Termin aus und legt das Treffen fest. Lara sieht es und kann es als .ics in ihren Kalender übernehmen.

**Umbau in Chat 3 (29.11.2026):** Ursprünglich gab Moritz Termine vor (slots) und Lara wählte daraus aus. Auf Wunsch des Nutzers wurde das umgedreht: „nicht dass ich etwas vorgebe, sondern dass sie etwas sagt“. Seine Entscheidungen dazu:
- Moritz bestätigt (Lara legt nicht selbst fest).
- Moritz' eigene Termine fallen ganz weg.
- Lara wählt erst Zeiten, dann je Zeit ihre Lieblingsaktivität.
- Eingabe als Wochenraster zum Antippen (nicht Monatskalender + von–bis).

**Weiterentwicklung in Chat 4 (29.11.2026, Folgeauftrag „schöner, süßer, vielseitiger“):**
- Design: Creme/Beerenrot/Rosé/Salbei, zentrale CSS-Variablen, abgerundete Systemschrift, lokales SVG-Iconset (`docs/assets/icons.svg`), Tassen-Illustration neben der unveränderten Überschrift, dezente Animationen (aus bei reduzierter Bewegung).
- Katalog: 20 konkrete Aktivitäten als Daten (Kategorien, Icon, ca.-Dauer, `requires_release`, Zeitraum `available_from/until`). Weihnachtsmarkt + Schlittschuhlaufen nur nach Freigabe pro Einladung.
- Mehrere Wünsche pro Zeit mit Favorit; „Ich bin für alles offen“ (`mode=open`), „Überrasch mich“ (`mode=surprise`, optional beschränkt auf Wünsche), eigene Idee; „Für alle Zeiten übernehmen“ mit Rückfrage; Getränke-Wunsch.
- Smartphone: Tagesansicht (Tagesleiste + Stundenfelder + Schnellauswahl), ab 720 px Wochenraster.
- Ticketkarte mit Countdown, Nachricht von Moritz, Zusatz („danach etwas trinken“), Zusatztext aus Einstellungen.
- Verwaltung: Katalogpflege, Freigaben, Vorschau (`index.html?vorschau`, nutzt Admin-Sitzung, sendet nichts), „Passt das?“-Tabelle, Einstellungen (Ticket-Text, Stunden, Schnellauswahl).
- Migration `20261201000000_wishes_catalog.sql` mit Sicherung `_backup_v3_*` und Altdaten-Umwandlung. Kein Docker → `supabase db dump` geht nicht, daher die Sicherung in der Migration.
- Geprüft lokal: 36 DB-Tests, 84 Browser-Prüfungen (Skript im Scratchpad, nicht im Repo). Live eingespielt am 29.11.2026.

## Entscheidungen
- **Hosting:** Die Oberfläche läuft auf **GitHub Pages**, Daten und Logik in **Supabase** (Postgres). Der Nutzer wollte eine GitHub Page. Weil Pages keinen Server hat, kam Supabase dazu.
- **Repo:** `https://github.com/MoritzSchallenberg/Datetime-Finder`. Pages soll aus Branch `main`, Ordner `/docs` veröffentlichen.
- **Geplante URLs:**
  - Verwaltung: `https://moritzschallenberg.github.io/Datetime-Finder/admin.html`
  - Laras Link: `https://moritzschallenberg.github.io/Datetime-Finder/#<token>`. Der Token steht hinter `#` und wird deshalb nie an einen Server übertragen.
- **E-Mail (optional):** Supabase Edge Function `notify-email`, Versand über Resend. Ohne Einrichtung gibt es nur interne Benachrichtigungen, und die App zeigt ehrlich „nicht eingerichtet“ an.
- **Änderungen an einem festgelegten Treffen:** Neues Datum, neue Zeit oder neue Aktivität gehen als Vorschlag an Lara; bis sie zustimmt, gilt der alte Termin. Nur ein geänderter Treffpunkt wird sofort übernommen und ihr angezeigt. Die Kalender-Version (SEQUENCE) steigt dabei.
- **Startwerte der Aktivitäten:** Minigolf 90 Min., Café & Lernen 120, Weihnachtsmarkt 90, Spaziergang 60, Kino 150; dazu „Überrasch mich“ und „Eigener Vorschlag“. Treffpunkte sind leer. Die Dauer dient beim Festlegen als Vorschlag für das Ende.
- **Raster:** stundenweise 08–24 Uhr, bis 26 Wochen voraus. Zusammenhängende Stunden eines Tages = ein Zeitfenster (`guest_windows`). Moritz kann beim Festlegen minutengenau wählen, aber nur innerhalb eines Fensters (serverseitig geprüft).

## Projektdateien
```
docs/                        → GitHub Pages
  index.html                 Laras Seite (beginnt mit „Lass uns einen Termin finden“, Wochenraster)
  admin.html                 Verwaltung
  .nojekyll
  assets/config.js           Supabase-URL + anon key (eingetragen)
  assets/common.js           DOM-Helfer, Datumsformat Europe/Berlin, API-Aufrufe (fetch auf /rest/v1/rpc), .ics-Erzeugung
  assets/guest.js            Ablauf für Lara (Raster → Aktivität je Zeit → Absenden; Polling alle 30 s)
  assets/admin.js            Verwaltung (Login, Laras Zeiten + „Termin daraus machen“, Aktivitäten, Einladung, Benachrichtigungen, Polling alle 20 s)
  assets/style.css           hell, ruhig, für Smartphones zuerst gebaut
supabase/
  migrations/20261129000000_datetool.sql   Ursprüngliches Schema (live eingespielt, NICHT mehr ändern)
  migrations/20261130000000_guest_availability.sql  Umbau: guest_windows, guest_save_availability, admin_confirm_window; entfernt slots/responses/alte Funktionen
  setup_admin.sql            Verwaltungsbenutzer freischalten (E-Mail eintragen)
  demo_seed.sql              fiktive Demodaten einspielen (is_demo, strikt getrennt von echten Daten)
  demo_remove.sql            Demodaten entfernen
  functions/notify-email/index.ts          E-Mail-Versand (Resend), Status pending → sending → sent/failed
tests/conftest.py, tests/test_logic.py      36 Datenbanktests (pytest + psycopg, brauchen TEST_DATABASE_URL; spielen alle Migrationen ein)
README.md                    deutsche Anleitung (Einrichtung, Nutzung, E-Mail, Demo, Tests, Prüfübersicht)
.env.example                 Vorlage ohne echte Zugangsdaten
requirements-dev.txt         pytest, psycopg[binary]
.gitignore
```

## Sicherheitsmodell
- Alle Tabellen haben RLS ohne Policies; dazu `revoke all` für `anon` und `authenticated`. Es gibt also keinen direkten Tabellenzugriff.
- Lara ruft nur `guest_state`, `guest_save_availability` und `guest_answer_host_proposal` (security definer) mit ihrem Token auf.
- Die Verwaltung ruft nur `admin_*`-Funktionen auf. Diese prüfen serverseitig `auth.uid()` und den Eintrag in `admin_users`.
- `email_claim` und `email_finish` dürfen nur mit `service_role` aufgerufen werden (von der Edge Function).
- Festlegen (`admin_confirm_window`): Zeilensperre (`FOR UPDATE` auf die Einladung), Fenster nach der Sperre erneut lesen (Lara könnte gerade ersetzt haben), Unique-Index (höchstens ein aktives Treffen pro Einladung). Nach dem Festlegen lehnt `guest_save_availability` Änderungen ab.
- Jede Migration muss am Ende alle Funktionsrechte von `public/anon/authenticated` entziehen und gezielt neu vergeben (Supabase vergibt sonst Standardrechte).
- Zeiten werden als `timestamptz` gespeichert und in Europe/Berlin angezeigt; die .ics-Datei nutzt UTC. Uhrzeiten, die es wegen der Zeitumstellung nicht gibt, werden abgelehnt.
- Für Tests lässt sich die Zeit über die Sitzungsvariable `datetool.now` festsetzen (Funktion `_now()`).

## Aktueller Stand (Ende Chat 3, 29.11.2026)

### Erledigt in Chat 3
- Projektordner liegt jetzt in `/home/canvastino/Schreibtisch/xx Datetool`.
- Supabase CLI angemeldet und verknüpft (`npx supabase link --project-ref fhexnfdmzrthnvnydijr` ging ohne DB-Passwort; `supabase/.temp/` ist in `.gitignore`). Remote-Befehle brauchen `--remote` (z. B. `npx supabase migration list --remote`, `npx supabase db push --remote --yes`).
- Migration `20261129000000_datetool.sql` live eingespielt.
- Registrierung abgeschaltet (`enable_signup = false`, per `config push` aus einem Scratch-Ordner, Repo hat keine `config.toml`).
- anon-Key (Legacy-JWT) in `docs/assets/config.js`, gepusht, Pages gebaut.
- Admin-Benutzer existiert in Auth (bestätigt). Eintrag in `admin_users` musste der Nutzer per SQL Editor machen, da `service_role` keinen Tabellenzugriff hat. **Ob er das ausgeführt hat, ist unbestätigt** – prüfen: Anmeldung unter admin.html zeigt sonst „Dieses Konto hat keinen Verwaltungszugang“. SQL dafür: `insert into admin_users (user_id) select id from auth.users where email = '<admin-mail>' on conflict do nothing;` (Mail nicht ins Repo).
- Umbau auf „Lara trägt Zeiten ein“ (siehe Ziel). Geprüft: 27/27 DB-Tests, Browser-Test 48 Prüfungen (Chromium über Playwright, echte Seiten, RPCs gegen lokales Postgres mit echter Migration; Skript liegt nicht im Repo).

- Umbau live: Migration `20261130000000_guest_availability.sql` eingespielt (beide Migrationen remote = lokal), Commit `e6e9a61` gepusht, Pages gebaut. Live-Kurztest: neue Funktion antwortet, alte `guest_finalize` ist weg, Admin-Funktion und Tabelle ohne Login gesperrt.

### Offen
- **Chat 4 ist live** (Migration eingespielt, alle drei Migrationen remote = lokal; Commit `37ff4e4` gepusht, Pages gebaut). Live-Kurztest: neue Funktion antwortet, alte Signatur weg, Vorschau und Sicherungstabellen ohne Login gesperrt. Offen: Vorschau/Ablauf live durch den Nutzer durchklicken, echtes Handy testen.
- Admin-Zugang bestätigen (siehe oben), dann Einladung erstellen und Link an Lara.
- Kurztest live: Lara-Link öffnen, Zeiten senden, in der Verwaltung festlegen.
- Test auf echtem iPhone, optional E-Mail (Resend) einrichten.

### Tests wiederholen
```bash
python3 -m venv /tmp/dtvenv && /tmp/dtvenv/bin/pip install pytest "psycopg[binary]" pgserver
/tmp/dtvenv/bin/python -c "import pgserver; print(pgserver.get_server('/tmp/dtpg', cleanup_mode=None).get_uri())"
TEST_DATABASE_URL="<ausgegebene URI>" /tmp/dtvenv/bin/pytest -p no:cacheprovider -q
```
Playwright: Das vorhandene Chromium unter `~/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome` per `executable_path` nutzen (die pip-Version von Playwright erwartet eine neuere Browserversion).

### Rechner und Werkzeuge
- `git` und `gh` (angemeldet als MoritzSchallenberg). Commits mit der globalen Git-Adresse des Nutzers (ausdrücklich gewünscht), keine noreply-Adresse.
- Supabase CLI über `npx supabase …` (Version 3.x), angemeldet.
- Kein Docker, kein System-Postgres.

### Projekt-Eckdaten
- Repo `https://github.com/MoritzSchallenberg/Datetime-Finder`, Pages aus `main` `/docs`.
- Verwaltung: https://moritzschallenberg.github.io/Datetime-Finder/admin.html
- Supabase: `https://fhexnfdmzrthnvnydijr.supabase.co`, Ref `fhexnfdmzrthnvnydijr`, Region eu-west-1.

## Nutzung nach dem Deployment
- **Ablauf:** Einladung erstellen → Link an Lara → sie trägt Zeiten ein → Benachrichtigung → unter „Laras Zeiten“ „Termin daraus machen …“ → Treffen steht.
- **Link für Lara:** „Einladung erstellen“ → „Link kopieren“. Der Link lässt sich jederzeit erneut kopieren oder durch einen neuen ersetzen (der alte wird dann ungültig).
- **Benachrichtigungen:** erscheinen immer in der Verwaltung. E-Mails gibt es erst nach der Einrichtung oben.
- **Kostenloser Supabase-Tarif:** Das Projekt pausiert nach etwa 7 Tagen ohne Nutzung. Vor dem Versand des Links einmal öffnen.
