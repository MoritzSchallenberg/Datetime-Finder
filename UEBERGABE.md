# Übergabe: „Termin finden – Moritz & Lara“

> Für einen neuen Claude-Chat: Bitte diese Datei und danach `README.md` lesen. Hier steht der vollständige Projektstand vom 29.11.2026 (zuletzt aktualisiert am Ende des zweiten Chats auf dem Linux-Rechner).

## Ziel
Eine Web-App, in der Moritz verfügbare Termine freigibt. Lara wählt über einen persönlichen Link Zeiten und Aktivitäten aus und legt ein passendes Treffen fest oder schickt einen Vorschlag. Grundlage war ein ausführlicher Entwicklungsauftrag:
- Ablauf in drei Schritten: „Zeit auswählen“ → „Aktivität auswählen“ → „Treffen festlegen“
- geschützter Verwaltungsbereich
- .ics-Kalenderexport
- interne Benachrichtigungen, E-Mail optional
- getrennter Demomodus
- Prüffälle

Alles davon ist umgesetzt, siehe unten.

## Entscheidungen
- **Hosting:** Die Oberfläche läuft auf **GitHub Pages**, Daten und Logik in **Supabase** (Postgres). Der Nutzer wollte eine GitHub Page. Weil Pages keinen Server hat, kam Supabase dazu.
- **Repo:** `https://github.com/MoritzSchallenberg/Datetime-Finder`. Pages soll aus Branch `main`, Ordner `/docs` veröffentlichen.
- **Geplante URLs:**
  - Verwaltung: `https://moritzschallenberg.github.io/Datetime-Finder/admin.html`
  - Laras Link: `https://moritzschallenberg.github.io/Datetime-Finder/#<token>`. Der Token steht hinter `#` und wird deshalb nie an einen Server übertragen.
- **E-Mail (optional):** Supabase Edge Function `notify-email`, Versand über Resend. Ohne Einrichtung gibt es nur interne Benachrichtigungen, und die App zeigt ehrlich „nicht eingerichtet“ an.
- **Änderungen an einem festgelegten Treffen:** Neues Datum, neue Zeit oder neue Aktivität gehen als Vorschlag an Lara; bis sie zustimmt, gilt der alte Termin. Nur ein geänderter Treffpunkt wird sofort übernommen und ihr angezeigt. Die Kalender-Version (SEQUENCE) steigt dabei.
- **Startwerte der Aktivitäten:** Minigolf 90 Min., Café & Lernen 120, Weihnachtsmarkt 90, Spaziergang 60, Kino 150; dazu „Überrasch mich“ und „Eigener Vorschlag“. Treffpunkte sind leer. Weihnachtsmarkt und Kino sind bei neuen Terminen nie vorausgewählt.

## Projektdateien
```
docs/                        → GitHub Pages
  index.html                 Laras Seite (beginnt mit „Lass uns einen Termin finden“)
  admin.html                 Verwaltung
  .nojekyll
  assets/config.js           ← Supabase-URL + anon key eintragen (NOCH LEER)
  assets/common.js           DOM-Helfer, Datumsformat Europe/Berlin, API-Aufrufe (fetch auf /rest/v1/rpc), .ics-Erzeugung
  assets/guest.js            Ablauf für Lara (3 Schritte, Bestätigung, Vorschläge, Polling alle 30 s)
  assets/admin.js            Verwaltung (Supabase-Auth-Login, Termine, Aktivitäten, Einladung, Stand, Benachrichtigungen, Polling alle 20 s)
  assets/style.css           hell, ruhig, für Smartphones zuerst gebaut
supabase/
  migrations/20261129000000_datetool.sql   Schema, RLS, Rechte, gesamte Terminlogik als plpgsql-Funktionen
  setup_admin.sql            Verwaltungsbenutzer freischalten (E-Mail eintragen)
  demo_seed.sql              fiktive Demodaten einspielen (is_demo, strikt getrennt von echten Daten)
  demo_remove.sql            Demodaten entfernen
  functions/notify-email/index.ts          E-Mail-Versand (Resend), Status pending → sending → sent/failed
tests/conftest.py, tests/test_logic.py      33 Datenbanktests (pytest + psycopg, brauchen TEST_DATABASE_URL)
README.md                    deutsche Anleitung (Einrichtung, Nutzung, E-Mail, Demo, Tests, Prüfübersicht)
.env.example                 Vorlage ohne echte Zugangsdaten
requirements-dev.txt         pytest, psycopg[binary]
.gitignore
```

## Sicherheitsmodell
- Alle Tabellen haben RLS ohne Policies; dazu `revoke all` für `anon` und `authenticated`. Es gibt also keinen direkten Tabellenzugriff.
- Lara ruft nur `guest_*`-Funktionen (security definer) mit ihrem Token auf.
- Die Verwaltung ruft nur `admin_*`-Funktionen auf. Diese prüfen serverseitig `auth.uid()` und den Eintrag in `admin_users`.
- `email_claim` und `email_finish` dürfen nur mit `service_role` aufgerufen werden (von der Edge Function).
- Abschluss eines Treffens: Transaktion mit Zeilensperre (`FOR UPDATE` auf die Einladung), Idempotenzschlüssel, erneute Prüfung der Freigabe direkt vor dem Speichern und ein Unique-Index (höchstens ein aktives Treffen pro Einladung).
- Zeiten werden als `timestamptz` gespeichert und in Europe/Berlin angezeigt; die .ics-Datei nutzt UTC. Uhrzeiten, die es wegen der Zeitumstellung nicht gibt, werden abgelehnt.
- Für Tests lässt sich die Zeit über die Sitzungsvariable `datetool.now` festsetzen (Funktion `_now()`).

## Aktueller Stand (Ende Chat 2, 29.11.2026)

**Kurzfassung:** Code ist getestet und auf GitHub, Pages ist live. Das Supabase-Projekt existiert, ist aber **noch leer und nicht verknüpft**. Als Nächstes muss der Nutzer die Supabase CLI anmelden und verknüpfen (siehe „Nächste Schritte“), danach übernimmt Claude.

### Rechner und Werkzeuge
- Linux-Rechner, Projekt lag zuletzt in `/media/canvastino/INTENSO1/xx Datetool`. **Der Nutzer verschiebt den Ordner**, also den neuen Pfad nehmen. Der Ordner ist ein Git-Repo (`origin` = `https://github.com/MoritzSchallenberg/Datetime-Finder.git`, Branch `main` folgt `origin/main`) und lässt sich einfach mitverschieben.
- `git` und `gh` sind installiert, `gh` ist als **MoritzSchallenberg** angemeldet.
- Git-Commits: Der Nutzer hat sich **ausdrücklich für seine globale Git-Adresse (Gmail)** entschieden, obwohl das Repo öffentlich ist. Keine noreply-Adresse setzen.
- Supabase CLI: nicht installiert, läuft aber über `npx supabase …` (getestet mit Version 3.4.0). **Noch nicht angemeldet** (`AccessTokenRequiredError`).
- Kein Docker, kein System-Postgres. Für die Tests wird ein Wegwerf-Postgres über pip genutzt (siehe unten).

### GitHub
- Commits auf `main`: `b2265b1` Initial commit (vorhanden gewesen), `5a78525` gesamtes Projekt, danach Übergabe-Updates.
- GitHub Pages: aus `main`, Ordner `/docs`, aktiv und gebaut. Beide Seiten liefern 200:
  - Verwaltung: https://moritzschallenberg.github.io/Datetime-Finder/admin.html
  - Laras Seite: https://moritzschallenberg.github.io/Datetime-Finder/
- `docs/assets/config.js` ist noch leer. Deshalb zeigen beide Seiten absichtlich „noch nicht eingerichtet“ (kein Absturz).

### Supabase
- **Projekt-URL:** `https://fhexnfdmzrthnvnydijr.supabase.co`, **Projekt-Referenz:** `fhexnfdmzrthnvnydijr`. Die API antwortet ohne Schlüssel mit 401, das Projekt existiert also.
- Noch **nicht** passiert: CLI-Login, `link`, Migration, Admin-Freischaltung, Key in `config.js`.
- Ob der Nutzer Registrierungen schon abgeschaltet und den Admin-Benutzer angelegt hat, ist **unbekannt**. Nachfragen.
- Die Admin-E-Mail hat der Nutzer noch nicht genannt.

### Prüfungen
- ✅ **UI-Test Laras Seite** (Edge über Playwright, 390 px, Mock-Backend; Testskript wurde nicht übernommen): 27/27. Geprüft wurden Überschrift oben, Zurückgehen behält die Angaben, nur passende Kombinationen, „Überrasch mich“, Tastaturbedienung und Fokus, Sommer- und Winterzeit, kein „null“-Text.
- ✅ **UI-Smoke-Test Verwaltung:** 10/10.
- ✅ **.ics-Dateien:** mit `icalendar` geprüft, Sommer- und Winterzeit korrekt.
- ✅ **Datenbanktests 33/33** gegen lokales PostgreSQL 16.2. Die Migration lief fehlerfrei. Der einzige Fehler lag in den Tests: Zwei Tests veränderten die Aktivitäten dauerhaft, und 10 andere schlugen deshalb fehl. Behoben in `tests/conftest.py` (Ausgangsstand der Aktivitäten wird gesichert und vor jedem Test wiederhergestellt). 6 Läufe stabil, einer davon in umgekehrter Reihenfolge.
  - **So wiederholen** (die venv lag im temporären Ordner und ist weg):
    ```bash
    python3 -m venv /tmp/dtvenv && /tmp/dtvenv/bin/pip install pytest "psycopg[binary]" pgserver
    /tmp/dtvenv/bin/python -c "import pgserver; print(pgserver.get_server('/tmp/dtpg', cleanup_mode=None).get_uri())"
    TEST_DATABASE_URL="<ausgegebene URI>" /tmp/dtvenv/bin/pytest -p no:cacheprovider -q
    ```
- ⏳ **Offen:** Test gegen das echte Supabase-Projekt, Kalender-Import auf einem echten iPhone, echter E-Mail-Versand.

### Besprochen: Variante ohne Supabase (nicht gewählt)
Der Nutzer fragte, ob es auch ohne Supabase geht. Vorgeschlagen wurde eine rein statische Variante: Die freien Zeiten stecken im Link nach `#`, die Kombinationslogik wird von plpgsql nach JS übertragen, und Lara schickt ihre Wahl per WhatsApp- oder Mail-Link zurück, dazu die .ics-Datei. Dabei fallen Login, gespeicherter Stand, Benachrichtigungen und Vorschläge innerhalb der App weg. Danach hat der Nutzer die Supabase-URL geschickt, also **weiter mit Supabase**. Falls er doch wechseln will, die Variante wieder aufgreifen und den Supabase-Stand in der Git-Historie lassen.

## Nächste Schritte

**Nutzer (im Terminal im Projektordner, Passwörter nur dort und nicht im Chat):**
```bash
cd "<neuer Projektordner>"
npx supabase login                                      # Browser öffnet sich
npx supabase link --project-ref fhexnfdmzrthnvnydijr    # fragt nach dem Datenbank-Passwort
```
Datenbank-Passwort vergessen? Unter Project Settings → Database zurücksetzen.

Im Supabase-Dashboard, falls noch nicht erledigt:
1. Authentication → Sign In / Providers: „Allow new users to sign up“ **aus**.
2. Authentication → Users → „Add user“: Admin-E-Mail und Passwort, „Auto confirm“ an.
3. Claude die **Admin-E-Mail** nennen.

**Danach durch Claude (jeweils nach Freigabe):**
1. Prüfen, dass `link` geklappt hat (`npx supabase projects list`, verknüpftes Projekt ist markiert). `link` legt eventuell `supabase/config.toml` an; `supabase/.temp/` steht schon in `.gitignore`.
2. `npx supabase db push`, damit die Migration `20261129000000_datetool.sql` eingespielt wird. Fragt `db push` erneut nach dem Passwort, muss der Nutzer den Befehl selbst ausführen.
3. Den anon-Key holen: `npx supabase projects api-keys --project-ref fhexnfdmzrthnvnydijr`. Den **anon**-Key (Legacy-JWT, beginnt mit `eyJ`) nehmen, auf keinen Fall `service_role`. Der Code schickt den Key als `apikey` und als `Authorization: Bearer` und wurde nur mit dem JWT-anon-Key gedacht. Mit den neuen `sb_publishable_…`-Keys müsste das zuerst geprüft werden.
4. In `docs/assets/config.js` eintragen: `supabaseUrl: "https://fhexnfdmzrthnvnydijr.supabase.co"` und den anon-Key. Committen, pushen, auf den Pages-Build warten.
5. Admin freischalten: `setup_admin.sql` mit der echten E-Mail im SQL Editor ausführen lassen (die E-Mail nicht ins Repo committen) oder per CLI, falls möglich.
6. Kurz prüfen, dass `guest_*`-RPC mit ungültigem Token sauber antwortet und dass sich die Verwaltung einloggen kann (der Nutzer meldet sich an).
7. Optional:
   - E-Mail einrichten: Der Nutzer setzt `npx supabase secrets set RESEND_API_KEY=… MAIL_FROM=… NOTIFY_EMAIL_TO=… ADMIN_URL=…` selbst. Danach `npx supabase functions deploy notify-email`, einen Database Webhook auf `notifications` (INSERT) zu `notify-email` anlegen und in der Verwaltung „E-Mail-Versand ist eingerichtet“ anhaken.
   - Demo mit `demo_seed.sql` durchklicken, danach `demo_remove.sql`.

## Nutzung nach dem Deployment
- **Termine eintragen:** In der Verwaltung „Termin hinzufügen“ → Datum, Beginn, „Verfügbar bis“, erlaubte Aktivitäten. Vorher die Dauern unter „Aktivitäten“ anpassen.
- **Link für Lara:** „Einladung erstellen“ → „Link kopieren“. Der Link lässt sich jederzeit erneut kopieren oder durch einen neuen ersetzen (der alte wird dann ungültig).
- **Benachrichtigungen:** erscheinen immer in der Verwaltung. E-Mails gibt es erst nach der Einrichtung oben.
- **Kostenloser Supabase-Tarif:** Das Projekt pausiert nach etwa 7 Tagen ohne Nutzung. Vor dem Versand des Links einmal öffnen.
