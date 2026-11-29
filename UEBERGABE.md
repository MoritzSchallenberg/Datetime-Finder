# Übergabe: „Termin finden – Moritz & Lara“

> Für einen neuen Claude-Chat: Bitte diese Datei und danach `README.md` lesen. Hier steht der vollständige Projektstand vom 29.11.2026.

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

## Stand der Prüfungen
- ✅ **UI-Test Laras Seite** (Edge über Playwright, 390 px, mit Mock-Backend; das Testskript lag nur im temporären Ordner und wurde nicht übernommen): 27/27 bestanden. Geprüft wurden:
  - Überschrift steht oben
  - Zurückgehen behält die Angaben
  - nur passende Kombinationen
  - „Überrasch mich“
  - Tastaturbedienung und sichtbarer Fokus
  - Sommer- und Winterzeit
  - kein „null“-Text
- ✅ **UI-Smoke-Test Verwaltung:** 10/10 bestanden.
- ✅ **.ics-Dateien:** mit der Bibliothek `icalendar` geprüft, Sommer- und Winterzeit korrekt (jeweils 17:00 Uhr Berliner Zeit).
- ✅ **Datenbanktests:** 33/33 bestanden (29.11.2026, Linux-Rechner, lokales PostgreSQL 16.2 über das pip-Paket `pgserver`). Die Migration ließ sich fehlerfrei einspielen. Der einzige Fehler steckte in den Tests selbst: `test_activity_admin_crud_and_reorder` und `test_activity_edit_does_not_change_confirmed_meeting` veränderten die Aktivitäten dauerhaft, und 10 andere Tests schlugen deshalb fehl. Behoben in `tests/conftest.py`: Der Ausgangsstand der Aktivitäten wird gesichert und vor jedem Test wiederhergestellt. Die Suite lief stabil 6-mal, darunter einmal in umgekehrter Reihenfolge.
- ⏳ **Offen:** Kalender-Import auf einem echten iPhone, echter E-Mail-Versand.
- ❌ **Noch nicht passiert:** kein Push nach GitHub, kein Supabase-Projekt verknüpft. Auf dem alten Rechner war kein Git installiert. **Neuer Rechner (Linux): `git` und `gh` sind installiert, `gh` ist als MoritzSchallenberg angemeldet.** Die Supabase CLI fehlt noch (unter Linux geht auch `npx supabase …`).

## Nächste Schritte

**Nutzer (einmalig):**
1. Git installieren: <https://git-scm.com/download/win>.
2. GitHub CLI installieren: `winget install GitHub.cli`.
3. VS Code neu starten.
4. Bei GitHub anmelden: `gh auth login` (GitHub.com → HTTPS → Browser).
5. Commit-Namen setzen:
   ```
   git config --global user.name "Moritz Schallenberg"
   git config --global user.email "<Adresse>"
   ```
   Tipp: Die anonyme Adresse `…@users.noreply.github.com` hält die echte E-Mail aus den Commits heraus.
6. Auf supabase.com ein Projekt anlegen (Region z. B. Frankfurt) und das Datenbank-Passwort merken.
7. Supabase CLI installieren: über <https://github.com/supabase/cli/releases> oder `scoop install supabase`.
8. Bei Supabase anmelden: `supabase login`.
9. Die Projekt-Referenz weitergeben, z. B. `abcdefghijkl` aus `abcdefghijkl.supabase.co`.
10. Im Supabase-Dashboard:
    - Registrierungen abschalten.
    - Admin-Benutzer anlegen (Authentication → Users → Add user, „Auto confirm“).
11. Geheime Schlüssel selbst eingeben, **nicht in den Chat**:
    ```
    supabase secrets set RESEND_API_KEY=… MAIL_FROM=… NOTIFY_EMAIL_TO=… ADMIN_URL=…
    ```

**Danach durch Claude (jeweils nach Freigabe des Nutzers):**
1. Repo verknüpfen, committen und pushen. Vorher prüfen, ob das Repo leer ist.
2. GitHub Pages auf `main`, Ordner `/docs` stellen (`gh api` oder per Hand in den Settings).
3. Supabase verknüpfen und die Migration einspielen:
   ```
   supabase link --project-ref <ref>
   supabase db push
   ```
4. `setup_admin.sql` mit der Admin-E-Mail ausführen.
5. URL und anon-Key in `docs/assets/config.js` eintragen und erneut pushen.
6. ~~Die 33 Datenbanktests laufen lassen.~~ Erledigt, siehe oben. Optional zusätzlich gegen das Supabase-Projekt laufen lassen. Das Datenbank-Passwort setzt der Nutzer dafür selbst als `TEST_DATABASE_URL`.
7. Optional:
   - E-Mail einrichten: `supabase functions deploy notify-email`, dann den Database Webhook auf `notifications` (INSERT) zur Funktion `notify-email` anlegen und in der Verwaltung den Haken „E-Mail-Versand ist eingerichtet“ setzen.
   - Den Demo-Ablauf mit `demo_seed.sql` durchklicken und danach `demo_remove.sql` ausführen.

## Nutzung nach dem Deployment
- **Termine eintragen:** In der Verwaltung „Termin hinzufügen“ → Datum, Beginn, „Verfügbar bis“, erlaubte Aktivitäten. Vorher die Dauern unter „Aktivitäten“ anpassen.
- **Link für Lara:** „Einladung erstellen“ → „Link kopieren“. Der Link lässt sich jederzeit erneut kopieren oder durch einen neuen ersetzen (der alte wird dann ungültig).
- **Benachrichtigungen:** erscheinen immer in der Verwaltung. E-Mails gibt es erst nach der Einrichtung oben.
- **Kostenloser Supabase-Tarif:** Das Projekt pausiert nach etwa 7 Tagen ohne Nutzung. Vor dem Versand des Links einmal öffnen.
