"""Freie Zeiten von Lara, Bestätigung durch Moritz, Statuswechsel, Rechte, Parallelität.

Feste "Jetzt"-Zeit in allen Tests: 29.11.2026, 12:00 UTC (13:00 Uhr Berlin).
"""
from __future__ import annotations

import json
import threading
import uuid

import psycopg
import pytest

# Winterzeit (UTC+1): 05.12.2026 17:00–20:00 Berlin = 16:00–19:00 UTC
W = ("2026-12-05", "17:00", "20:00")
W_START_UTC = "2026-12-05T16:00:00Z"
# Sommerzeit (UTC+2): 12.06.2027 17:00–20:00 Berlin = 15:00–18:00 UTC
S = ("2027-06-12", "17:00", "20:00")


SETTINGS = ("select admin_save_settings(%s, %s, %s, "
            "'[{\"label\":\"Abends\",\"from\":18,\"to\":22}]'::jsonb, 8, 24)")
SAVE_ACT = "select admin_save_activity(%s, %s, %s, %s, %s, %s, %s::text[], %s, %s, %s, %s)"


def err(excinfo):
    return excinfo.value.diag.message_primary, excinfo.value.diag.message_hint


def raises(H, sql, *args):
    with pytest.raises(psycopg.errors.RaiseException) as e:
        H.one(sql, *args)
    return err(e)


# ---------------------------------------------------------------- Laras Zeiten
def test_save_windows_with_favourite_activity(H):
    _, tok = H.invitation()
    res = H.save(tok, [(*W, "Minigolf"), ("2026-12-06", "10:00", "13:00"),
                       ("2026-12-07", "18:00", "24:00", {"custom": "Eislaufen"})],
                 message="Freu mich")
    ws = res["windows"]
    assert len(ws) == 3
    assert (ws[0]["start"], ws[0]["end"]) == (W_START_UTC, "2026-12-05T19:00:00Z")
    assert (ws[0]["local_start"], ws[0]["local_end"]) == ("17:00", "20:00")
    assert [x["name"] for x in ws[0]["wishes"]] == ["Minigolf"]
    assert ws[1]["mode"] == "open" and ws[1]["wishes"] == []
    assert ws[2]["custom_text"] == "Eislaufen" and ws[2]["local_end"] == "24:00"
    assert ws[2]["end"] == "2026-12-07T23:00:00Z"
    st = H.one("select guest_state(%s)", tok)   # neu laden / zweites Gerät
    assert [w["id"] for w in st["windows"]] == [w["id"] for w in ws]
    assert st["message"] == "Freu mich" and st["availability_updated_at"]


def test_saving_replaces_previous_windows(H):
    _, tok = H.invitation()
    H.save(tok, [W, ("2026-12-06", "10:00", "13:00")])
    H.save(tok, [("2026-12-08", "15:00", "18:00", "Kino")])
    st = H.one("select guest_state(%s)", tok)
    assert [(w["local_date"], w["wishes"][0]["name"]) for w in st["windows"]] == [("2026-12-08", "Kino")]


def test_window_validation(H):
    _, tok = H.invitation()
    cases = [
        ([("2026-11-29", "10:00", "12:00")], "past"),             # heute, schon vorbei
        ([("2026-12-05", "18:00", "17:00")], "invalid"),          # Ende vor Beginn
        ([("2026-12-05", "17:00", "17:00")], "invalid"),
        ([("2028-01-01", "10:00", "12:00")], "too_far"),
        ([("2026-02-30", "10:00", "12:00")], "invalid_date"),
        ([("2026-12-05", "7:00", "12:00")], "invalid_time"),
        ([("2027-03-28", "02:00", "04:00")], "invalid_time"),     # gibt es wegen Sommerzeit nicht
        ([W, ("2026-12-05", "19:00", "21:00")], "overlap"),
        ([], "no_windows"),
        ([(*W, {"custom": "   "})], "no_wish"),                 # nur Leerzeichen zählt nicht
    ]
    for windows, expected in cases:
        with pytest.raises(psycopg.errors.RaiseException) as e:
            H.save(tok, windows)
        assert err(e)[0] == expected, (windows, err(e))
    # Fehler lassen den gespeicherten Stand unverändert.
    H.save(tok, [W])
    with pytest.raises(psycopg.errors.RaiseException):
        H.save(tok, [W, ("2026-12-05", "19:00", "21:00")])
    assert len(H.one("select guest_state(%s)", tok)["windows"]) == 1
    # Aneinandergrenzende Zeiten sind erlaubt.
    assert len(H.save(tok, [W, ("2026-12-05", "20:00", "22:00")])["windows"]) == 2


def test_inactive_activity_rejected(H):
    _, tok = H.invitation()
    H.conn.execute("update activities set active = false where name = 'Kino'")
    with pytest.raises(psycopg.errors.RaiseException) as e:
        H.save(tok, [(*W, "Kino")])
    assert err(e)[0] == "activity_unavailable" and "Kino" in err(e)[1]
    assert "Kino" not in [a["name"] for a in H.one("select guest_state(%s)", tok)["activities"]]


def test_save_creates_notification_for_moritz(H):
    _, tok = H.invitation()
    H.save(tok, [(*W, "Minigolf")], message="Bis bald")
    H.save(tok, [(*W, "Spaziergang")])
    rows = H.q("select kind, title, body, email_status from notifications order by id")
    assert [r[0] for r in rows] == ["availability", "availability"]
    assert "Wünsche geschickt" in rows[0][1] and "aktualisiert (Version 2)" in rows[1][1]
    assert "05.12. 17:00–20:00 Uhr (Minigolf)" in rows[0][2] and "Bis bald" in rows[0][2]
    assert rows[0][3] == "not_configured"


def test_summer_and_winter_time(H):
    _, tok = H.invitation()
    ws = H.save(tok, [W, S])["windows"]
    assert ws[0]["start"] == "2026-12-05T16:00:00Z" and ws[1]["start"] == "2027-06-12T15:00:00Z"
    assert (ws[0]["local_start"], ws[1]["local_start"]) == ("17:00", "17:00")
    H.admin()
    m = H.confirm(ws[1]["id"], "2027-06-12", "17:30", "19:00")["meeting"]
    assert (m["start"], m["end"]) == ("2027-06-12T15:30:00Z", "2027-06-12T17:00:00Z")


# ---------------------------------------------------------------- Bestätigen durch Moritz
def test_confirm_window_creates_meeting(H):
    _, tok = H.invitation()
    H.save(tok, [(*W, "Minigolf")], message="Freu mich")
    H.admin()
    wid = H.window_id(W_START_UTC)
    m = H.confirm(wid, "2026-12-05", "17:00", "18:30", "Minigolf", "Minigolfanlage")["meeting"]
    assert (m["start"], m["end"], m["location"], m["message"]) == (
        W_START_UTC, "2026-12-05T17:30:00Z", "Minigolfanlage", "Freu mich")
    st = H.one("select guest_state(%s)", tok)
    assert st["meeting"]["id"] == m["id"] and st["meeting"]["activity_name"] == "Minigolf"
    # Danach kann Lara ihre Zeiten nicht mehr ändern.
    with pytest.raises(psycopg.errors.RaiseException) as e:
        H.save(tok, [W])
    assert err(e)[0] == "already_confirmed"


def test_confirm_must_stay_inside_window(H):
    _, tok = H.invitation()
    H.save(tok, [W])
    H.admin()
    wid = H.window_id(W_START_UTC)
    for start, end in [("16:30", "18:00"), ("19:00", "20:30")]:
        code, hint = raises(H, "select admin_confirm_window(%s, '2026-12-05', %s, %s, null, 'Kino', '', '', '')", wid, start, end)
        assert code == "outside" and "17:00–20:00" in hint
    code, _ = raises(H, "select admin_confirm_window(%s, '2026-12-05', '17:00', '18:00', null, '  ', '', '', '')", wid)
    assert code == "invalid"
    assert H.one("select count(*) from meetings") == 0


def test_second_confirm_rejected(H):
    _, tok = H.invitation()
    H.save(tok, [W, ("2026-12-06", "10:00", "13:00")])
    H.admin()
    H.confirm(H.window_id(W_START_UTC), "2026-12-05", "17:00", "18:00")
    code, _ = raises(H, "select admin_confirm_window(%s, '2026-12-06', '10:00', '11:00', null, 'Kino', '', '', '')",
                     H.window_id("2026-12-06T09:00:00Z"))
    assert code == "already_confirmed"
    assert H.one("select count(*) from meetings") == 1


def test_confirm_replaced_window_fails_cleanly(H):
    _, tok = H.invitation()
    H.save(tok, [W])
    old = H.window_id(W_START_UTC)
    H.save(tok, [W])   # Lara speichert erneut -> neue Fenster-IDs
    H.admin()
    code, _ = raises(H, "select admin_confirm_window(%s, '2026-12-05', '17:00', '18:00', null, 'Kino', '', '', '')", old)
    assert code == "window_gone"


def test_concurrent_confirm_creates_at_most_one_meeting(H):
    _, tok = H.invitation()
    H.save(tok, [W, ("2026-12-06", "10:00", "13:00")])
    uid = H.admin()
    ids = [H.window_id(W_START_UTC), H.window_id("2026-12-06T09:00:00Z")]
    dates = ["2026-12-05", "2026-12-06"]
    starts = ["17:00", "10:00"]
    barrier = threading.Barrier(6)
    results, errors = [], []

    def worker(i):
        with psycopg.connect(H.url, autocommit=True) as c:
            c.execute("set datetool.now = '2026-11-29 12:00:00+00'")
            c.execute("select set_config('request.jwt.claim.sub', %s, false)", (uid,))
            barrier.wait()
            try:
                r = c.execute("select admin_confirm_window(%s, %s, %s, %s, null, 'Kino', '', '', '')",
                              (ids[i % 2], dates[i % 2], starts[i % 2], "12:00" if i % 2 else "19:00")).fetchone()[0]
                results.append(r)
            except psycopg.errors.RaiseException as e:
                errors.append(e.diag.message_primary)

    threads = [threading.Thread(target=worker, args=(i,)) for i in range(6)]
    for t in threads: t.start()
    for t in threads: t.join()
    assert H.one("select count(*) from meetings where status = 'confirmed'") == 1
    assert H.one("select count(*) from meetings") == 1
    assert len(results) == 1 and set(errors) == {"already_confirmed"}


def test_activity_edit_does_not_change_confirmed_meeting(H):
    _, tok = H.invitation()
    H.save(tok, [(*W, "Minigolf")])
    H.admin()
    m = H.confirm(H.window_id(W_START_UTC), "2026-12-05", "17:00", "18:30", "Minigolf", "Anlage A")["meeting"]
    H.conn.execute("update activities set name = 'Minigolf XL', duration_min = 30, location = 'B' where name = 'Minigolf'")
    st = H.one("select guest_state(%s)", tok)["meeting"]
    assert (st["activity_name"], st["location"], st["end"], st["sequence"]) == ("Minigolf", "Anlage A", m["end"], 0)


def test_admin_change_time_becomes_proposal_location_direct(H):
    _, tok = H.invitation()
    H.save(tok, [W])
    H.admin()
    m = H.confirm(H.window_id(W_START_UTC), "2026-12-05", "17:00", "18:30")["meeting"]
    r = H.one("select admin_change_meeting(false, '2026-12-05', '17:00', '18:30', 'Minigolf', 'Eingang Nord')")
    assert r["mode"] == "updated" and r["meeting"]["sequence"] == 1 and r["meeting"]["uid"] == m["uid"]
    assert H.one("select guest_state(%s)", tok)["meeting"]["change_note"].startswith("Geändert")
    r = H.one("select admin_change_meeting(false, '2026-12-05', '18:00', '19:00', 'Minigolf', 'Eingang Nord')")
    assert r["mode"] == "proposal"
    st = H.one("select guest_state(%s)", tok)
    assert st["meeting"]["start"] == W_START_UTC and st["host_proposal"]["id"] == r["proposal"]["id"]
    acc = H.one("select guest_answer_host_proposal(%s, %s, true)", tok, r["proposal"]["id"])
    assert acc["meeting"]["start"] == "2026-12-05T17:00:00Z" and acc["meeting"]["sequence"] == 2
    assert acc["meeting"]["uid"] == m["uid"]
    assert H.one("select count(*) from meetings where status = 'confirmed'") == 1
    assert H.one("select count(*) from notifications where kind = 'host_proposal_accepted'") == 1


def test_cancel_keeps_windows_new_round_clears_them(H):
    _, tok = H.invitation()
    H.save(tok, [W], message="Hallo")
    H.admin()
    H.confirm(H.window_id(W_START_UTC), "2026-12-05", "17:00", "18:00")
    H.one("select admin_cancel_meeting(false)")
    st = H.one("select guest_state(%s)", tok)
    assert st["meeting"] is None and "aufgehoben" in st["notice"] and len(st["windows"]) == 1
    # Lara kann danach wieder speichern, Moritz erneut bestätigen.
    H.save(tok, [W])
    H.confirm(H.window_id(W_START_UTC), "2026-12-05", "18:00", "19:00")
    H.one("select admin_new_round(false)")
    st = H.one("select guest_state(%s)", tok)
    assert st["meeting"] is None and st["windows"] == [] and st["message"] == ""
    assert "Neue Abstimmung" in st["notice"]
    H.save(tok, [W])
    assert H.one("select guest_state(%s)", tok)["notice"] == ""


def test_reset_invitation(H):
    _, tok = H.invitation()
    H.save(tok, [W], message="Hallo")
    H.admin()
    H.one("select admin_reset_invitation(false)")
    st = H.one("select guest_state(%s)", tok)
    assert st["windows"] == [] and st["message"] == "" and st["availability_updated_at"] is None


def test_admin_overview_shows_availability(H):
    _, tok = H.invitation()
    H.save(tok, [(*W, "Kino"), S], message="Nachricht")
    H.admin()
    ov = H.one("select admin_overview(false)")
    av = ov["availability"]
    assert av["message"] == "Nachricht" and av["updated_at"]
    assert [(w["local_date"], w["local_start"], [x["name"] for x in w["wishes"]], w["mode"]) for w in av["windows"]] == [
        ("2026-12-05", "17:00", ["Kino"], None), ("2027-06-12", "17:00", [], "open")]
    assert "slots" not in ov and "response" not in ov


# ---------------------------------------------------------------- Einladung / Token / Demo
def test_invalid_and_revoked_tokens_show_nothing(H):
    H.admin()
    H.one("select admin_create_invitation(false)")
    tok = H.one("select token from invitation_tokens where revoked_at is null")
    assert H.one("select guest_state(%s)", tok)["guest_name"] == "Lara"
    for bad in ["x", "0" * 64, tok[:-1] + ("a" if tok[-1] != "a" else "b")]:
        with pytest.raises(psycopg.errors.RaiseException) as e:
            H.one("select guest_state(%s)", bad)
        assert err(e)[0] == "invalid_link"
        with pytest.raises(psycopg.errors.RaiseException) as e:
            H.save(bad, [W])
        assert err(e)[0] == "invalid_link"
    H.one("select admin_replace_link(false)")
    with pytest.raises(psycopg.errors.RaiseException) as e:
        H.one("select guest_state(%s)", tok)
    assert err(e)[0] == "invalid_link"
    new = H.one("select token from invitation_tokens where revoked_at is null")
    assert new != tok and len(new) == 64
    H.one("select admin_set_invitation_status(false, 'disabled')")
    with pytest.raises(psycopg.errors.RaiseException) as e:
        H.one("select guest_state(%s)", new)
    assert err(e)[0] == "invalid_link"


def test_demo_and_real_invitation_separate(H):
    _, tok = H.invitation()
    _, demo_tok = H.invitation(demo=True)
    H.save(demo_tok, [W])
    assert H.one("select guest_state(%s)", tok)["windows"] == []
    H.admin()
    assert H.one("select admin_overview(false)")["availability"]["windows"] == []
    assert len(H.one("select admin_overview(true)")["availability"]["windows"]) == 1


def test_demo_seed_and_remove(H):
    _, tok = H.invitation()
    H.save(tok, [W])
    from conftest import DEMO_REMOVE, DEMO_SEED
    H.conn.execute(DEMO_SEED.read_text(encoding="utf-8"))
    assert H.one("select count(*) from invitations where is_demo") == 1
    assert H.one("select count(*) from guest_windows w join invitations i on i.id = w.invitation_id where i.is_demo") == 5
    H.conn.execute(DEMO_REMOVE.read_text(encoding="utf-8"))
    assert H.one("select count(*) from invitations where is_demo") == 0
    assert len(H.one("select guest_state(%s)", tok)["windows"]) == 1


# ---------------------------------------------------------------- Rechte
def test_admin_requires_login_and_membership(H):
    _, tok = H.invitation()
    H.save(tok, [W])
    wid = H.window_id(W_START_UTC)
    with psycopg.connect(H.url, autocommit=True) as c:
        c.execute("set role anon")
        for sql in ["select * from guest_windows", "select * from invitations",
                    "select admin_overview(false)", "select _windows_json(1)",
                    f"select admin_confirm_window({wid}, '2026-12-05', '17:00', '18:00', null, 'X', '', '', '')"]:
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                c.execute(sql).fetchall()
    with psycopg.connect(H.url, autocommit=True) as c:
        # angemeldet, aber nicht in admin_users
        c.execute("select set_config('request.jwt.claim.sub', %s, false)", (str(uuid.uuid4()),))
        c.execute("set role authenticated")
        with pytest.raises(psycopg.errors.RaiseException) as e:
            c.execute("select admin_overview(false)")
        assert e.value.diag.message_primary == "forbidden"
        with pytest.raises(psycopg.errors.RaiseException):
            c.execute(f"select admin_confirm_window({wid}, '2026-12-05', '17:00', '18:00', null, 'X', '', '', '')")
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            c.execute("delete from guest_windows")
    assert H.one("select count(*) from guest_windows") == 1
    assert H.one("select count(*) from meetings") == 0


def test_old_slot_functions_are_gone(H):
    for fn in ["guest_finalize", "guest_propose", "guest_save_selection", "admin_save_slot", "admin_accept_proposal"]:
        assert H.one("select count(*) from pg_proc where proname = %s", fn) == 0
    assert H.one("select to_regclass('public.slots')") is None


def test_guest_role_can_use_guest_functions(H):
    _, tok = H.invitation()
    with psycopg.connect(H.url, autocommit=True) as c:
        c.execute("set datetool.now = '2026-11-29 12:00:00+00'")
        c.execute("set role anon")
        r = c.execute("select guest_save_availability(%s, %s::jsonb, '', false, %s)",
                      (tok, json.dumps([{"date": W[0], "start": W[1], "end": W[2], "mode": "open"}]), uuid.uuid4().hex)).fetchone()[0]
        st = c.execute("select guest_state(%s)", (tok,)).fetchone()[0]
        assert st["windows"][0]["id"] == r["windows"][0]["id"]


# ---------------------------------------------------------------- Benachrichtigung/E-Mail
def test_email_status_flow_never_fakes_success(H):
    _, tok = H.invitation()
    H.admin()
    H.one(SETTINGS, "", True, "")
    H.save(tok, [W])
    nid, status = H.q("select id, email_status from notifications")[0]
    assert status == "pending"
    claimed = H.q("select id from email_claim(null)")
    assert [r[0] for r in claimed] == [nid]
    assert H.q("select id from email_claim(null)") == []  # kein Doppelversand
    H.one("select email_finish(%s, false, 'SMTP down')", nid)
    assert H.q("select email_status, email_error from notifications")[0] == ("failed", "SMTP down")
    assert H.one("select count(*) from guest_windows") == 1   # Zeiten bleiben gespeichert
    H.one("select admin_requeue_email(%s)", nid)
    assert H.one("select count(*) from notifications") == 1  # keine Duplikate
    H.q("select id from email_claim(%s)", nid)
    H.one("select email_finish(%s, true, '')", nid)
    assert H.one("select email_status from notifications") == "sent"
    code, _ = raises(H, "select admin_requeue_email(%s)", nid)
    assert code == "already_sent"


def test_extra_program_only_when_configured(H):
    _, tok = H.invitation()
    assert H.one("select guest_state(%s)", tok)["extra_program"] == ""
    H.admin()
    H.one(SETTINGS, "danach noch ein Getränk", False, "Ich freu mich!")
    st = H.one("select guest_state(%s)", tok)
    assert st["extra_program"] == "danach noch ein Getränk" and st["ticket_note"] == "Ich freu mich!"


def test_activity_admin_crud_and_reorder(H):
    H.admin()
    new = H.one(SAVE_ACT, None, "Schwarzlicht-Minigolf", "Minigolf im Dunkeln.", "minigolf", 60, "",
                ["spiel"], False, "", "", True)
    assert new["categories"] == ["spiel"]
    ids = [r[0] for r in H.q("select id from activities where kind = 'concrete' order by sort_order")]
    assert ids[-1] == new["id"]
    H.one("select admin_reorder_activities(%s::bigint[])", [new["id"]] + ids[:-1])
    assert H.one("select id from activities order by sort_order limit 1") == new["id"]
    H.one(SAVE_ACT, new["id"], "Schwarzlicht-Minigolf", "", "minigolf", 60, "", ["spiel"], False, "", "", False)
    _, tok = H.invitation()
    assert new["id"] not in [a["id"] for a in H.one("select guest_state(%s)", tok)["activities"]]
    for bad in [(None, "Ohne Dauer", "", "", None, "", [], False, "", "", True),
                (None, "X", "", "<svg>", 60, "", [], False, "", "", True),
                (None, "X", "", "", 60, "", ["kochen"], False, "", "", True),
                (None, "X", "", "", 60, "", [], False, "2026-12-24", "2026-12-01", True)]:
        with pytest.raises(psycopg.errors.RaiseException):
            H.one(SAVE_ACT, *bad)


def test_catalog_has_20_activities_without_excluded(H):
    rows = H.q("select name, duration_min, categories, requires_release, icon from activities where kind = 'concrete' order by sort_order")
    names = [r[0] for r in rows]
    assert len(names) == 20
    assert names[:5] == ["Minigolf", "Café & Lernen", "Weihnachtsmarkt", "Spaziergang", "Kino"]
    for n in ["Café & Quatschen", "Frühstück oder Brunch", "Eis essen", "Escape Room", "Gemeinsam essen gehen"]:
        assert n in names
    assert not any("Kochen" in n or "Bib" in n for n in names)
    by = {r[0]: r for r in rows}
    assert by["Minigolf"][1] == 90 and by["Kino"][1] == 150         # vorhandene Dauern übernommen
    assert all(r[2] and r[4] and r[1] for r in rows)                 # Kategorie, Icon, Dauer überall
    assert {r[0] for r in rows if r[3]} == {"Weihnachtsmarkt", "Schlittschuhlaufen"}
    # besondere Optionen sind keine konkreten Aktivitäten
    _, tok = H.invitation()
    kinds = {a["kind"] for a in H.one("select guest_state(%s)", tok)["activities"]}
    assert kinds == {"concrete"}




# ---------------------------------------------------------------- Mehrere Wünsche
def test_multiple_wishes_with_favourite(H):
    _, tok = H.invitation()
    ws = H.save(tok, [(*W, {"acts": ["Bowling", "Minigolf", "Eis essen"], "fav": "Minigolf"})])["windows"]
    w = ws[0]
    assert [x["name"] for x in w["wishes"]] == ["Minigolf", "Eis essen", "Bowling"]   # Favorit zuerst, dann Katalog
    assert [x["favorite"] for x in w["wishes"]] == [True, False, False]
    assert w["favorite_id"] == H.act("Minigolf") and w["mode"] is None
    # nach erneutem Laden identisch
    again = H.one("select guest_state(%s)", tok)["windows"][0]
    assert again["activity_ids"] == w["activity_ids"] and again["favorite_id"] == w["favorite_id"]


def test_wish_rules(H):
    _, tok = H.invitation()
    bad = [
        ({"acts": ["Kino"], "mode": "open"}, "invalid"),            # offen schließt Wünsche aus
        ({"mode": "open", "custom": "Eislaufen"}, "invalid"),
        ({"acts": ["Kino"], "fav": "Bowling"}, "invalid"),           # Favorit muss gewählt sein
        ({"mode": "egal"}, "invalid"),
        ({}, "no_wish"),
        ({"custom": " \t "}, "no_wish"),
    ]
    for spec, code in bad:
        with pytest.raises(psycopg.errors.RaiseException) as e:
            H.save(tok, [(*W, spec)])
        assert err(e)[0] == code, (spec, err(e))
    # erlaubt: Überraschung allein, Überraschung beschränkt auf Wünsche, Idee zusätzlich zu Wünschen
    ws = H.save(tok, [(*W, {"mode": "surprise"}),
                      ("2026-12-06", "10:00", "13:00", {"mode": "surprise", "acts": ["Kino", "Bowling"]}),
                      ("2026-12-07", "10:00", "13:00", {"acts": ["Kino"], "custom": "  Eislaufen  "})])["windows"]
    assert ws[0]["mode"] == "surprise" and ws[0]["wishes"] == []
    assert ws[1]["mode"] == "surprise" and len(ws[1]["wishes"]) == 2
    assert ws[2]["custom_text"] == "Eislaufen" and ws[2]["wishes"][0]["name"] == "Kino"


def test_too_long_wish_saved_but_marked_not_fitting(H):
    _, tok = H.invitation()
    w = H.save(tok, [("2026-12-05", "17:00", "19:00", {"acts": ["Kino", "Spaziergang"]})])["windows"][0]
    fit = {x["name"]: x["fits"] for x in w["wishes"]}
    assert fit == {"Kino": False, "Spaziergang": True}   # Kino 150 Min. > 120 Min.
    H.admin()
    # Festlegen über das Fenster hinaus ist nicht möglich
    code, _ = raises(H, "select admin_confirm_window(%s, '2026-12-05', '17:00', '19:30', null, 'Kino', '', '', '')", w["id"])
    assert code == "outside"


def test_seasonal_activity_requires_release(H):
    _, tok = H.invitation()
    xmas = H.act("Weihnachtsmarkt")
    assert xmas not in [a["id"] for a in H.one("select guest_state(%s)", tok)["activities"]]
    with pytest.raises(psycopg.errors.RaiseException) as e:
        H.save(tok, [(*W, "Weihnachtsmarkt")])
    assert err(e)[0] == "activity_unavailable"
    H.admin()
    H.one("select admin_set_released(false, %s::bigint[])", [xmas])
    assert xmas in [a["id"] for a in H.one("select guest_state(%s)", tok)["activities"]]
    H.save(tok, [(*W, "Weihnachtsmarkt")])
    # Zeitliche Einschränkung: nur bis 23.12.
    H.conn.execute("update activities set available_until = '2026-12-23' where id = %s", (xmas,))
    with pytest.raises(psycopg.errors.RaiseException) as e:
        H.save(tok, [("2026-12-27", "17:00", "20:00", "Weihnachtsmarkt")])
    assert err(e)[0] == "activity_unavailable"
    # Freigabe zurücknehmen: gespeicherte Antwort bleibt lesbar, gilt aber als nicht angeboten
    H.one("select admin_set_released(false, '{}'::bigint[])")
    w = H.one("select guest_state(%s)", tok)["windows"][0]
    assert w["wishes"][0]["name"] == "Weihnachtsmarkt" and w["wishes"][0]["offered"] is False


def test_deactivated_activity_stays_readable_in_old_answer(H):
    _, tok = H.invitation()
    H.save(tok, [(*W, "Billard")])
    H.conn.execute("update activities set active = false where name = 'Billard'")
    w = H.one("select guest_state(%s)", tok)["windows"][0]
    assert w["wishes"][0]["name"] == "Billard" and w["wishes"][0]["offered"] is False


def test_repeated_request_key_saves_once(H):
    _, tok = H.invitation()
    key = uuid.uuid4().hex
    r1 = H.save(tok, [(*W, "Kino")], key=key)
    r2 = H.save(tok, [(*W, "Bowling")], key=key)   # Wiederholung derselben Anfrage
    assert r2["repeated"] and r2["windows"][0]["id"] == r1["windows"][0]["id"]
    assert H.one("select count(*) from notifications") == 1
    assert H.one("select availability_version from invitations") == 1
    with pytest.raises(psycopg.errors.RaiseException) as e:
        H.save(tok, [W], key="kurz")
    assert err(e)[0] == "invalid"


def test_drink_wish_and_meeting_addon(H):
    _, tok = H.invitation()
    H.save(tok, [(*W, "Kino")], drink=True)
    st = H.one("select guest_state(%s)", tok)
    assert st["drink_wish"] is True
    assert "etwas trinken" in H.one("select body from notifications")
    H.admin()
    av = H.one("select admin_overview(false)")["availability"]
    assert av["drink_wish"] is True and av["version"] == 1
    # Zusatz muss in Laras Fenster passen (Ende inkl. Zusatz <= 20:00)
    m = H.confirm(H.window_id(W_START_UTC), "2026-12-05", "17:00", "20:00", "Kino", "Kino am Markt",
                  note="Ich hol dich ab", addon="Danach noch etwas trinken (ca. 30 Min.)")["meeting"]
    assert m["host_note"] == "Ich hol dich ab" and m["addon_text"].startswith("Danach")
    assert H.one("select guest_state(%s)", tok)["meeting"]["addon_text"] == m["addon_text"]


def test_admin_preview_has_no_side_effects(H):
    _, tok = H.invitation()
    H.admin()
    before = H.one("select count(*) from notifications") + H.one("select count(*) from guest_windows")
    pv = H.one("select admin_preview_state(false)")
    assert pv["preview"] is True and pv["windows"] == [] and len(pv["activities"]) == 18   # ohne 2 saisonale
    assert H.one("select count(*) from notifications") + H.one("select count(*) from guest_windows") == before
    with psycopg.connect(H.url, autocommit=True) as c:
        c.execute("set role anon")
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            c.execute("select admin_preview_state(false)")


def test_settings_validation(H):
    H.admin()
    for ranges, start, end in [('[{"label":"","from":1,"to":2}]', 8, 24), ('[{"label":"A","from":5,"to":3}]', 8, 24),
                               ('[]', 20, 10), ('{}', 8, 24)]:
        with pytest.raises(psycopg.errors.RaiseException):
            H.one("select admin_save_settings('', false, '', %s::jsonb, %s, %s)", ranges, start, end)
    H.one("select admin_save_settings('', false, '', '[{\"label\":\"Mittags\",\"from\":11,\"to\":14}]'::jsonb, 9, 23)")
    _, tok = H.invitation()
    st = H.one("select guest_state(%s)", tok)["settings"]
    assert st == {"quick_ranges": [{"label": "Mittags", "from": 11, "to": 14}], "day_start": 9, "day_end": 23}


# ---------------------------------------------------------------- Altdaten
def test_legacy_single_wishes_are_converted(db_url):
    """Migration 3 übernimmt Antworten im alten Format (Migration 2) ohne Umdeutung."""
    from conftest import BASE_URL, MIGRATIONS, SUPABASE_STUBS, _url_for
    with psycopg.connect(BASE_URL, autocommit=True) as c:
        c.execute("drop database if exists datetool_legacy with (force)")
        c.execute("create database datetool_legacy")
    with psycopg.connect(_url_for("datetool_legacy"), autocommit=True) as c:
        c.execute(SUPABASE_STUBS)
        for m in MIGRATIONS[:2]:
            c.execute(m.read_text(encoding="utf-8"))
        inv = c.execute("insert into invitations (guest_message, availability_updated_at) values ('alt', now()) returning id").fetchone()[0]
        act = lambda n: c.execute("select id from activities where name = %s", (n,)).fetchone()[0]
        rows = [("2026-12-05 16:00+00", act("Minigolf"), ""), ("2026-12-06 16:00+00", act("Überrasch mich"), ""),
                ("2026-12-07 16:00+00", act("Eigener Vorschlag"), "Eislaufen"), ("2026-12-08 16:00+00", None, "")]
        for start, a, custom in rows:
            c.execute("insert into guest_windows (invitation_id, start_at, end_at, activity_id, custom_text) "
                      "values (%s, %s::timestamptz, %s::timestamptz + interval '2 hours', %s, %s)", (inv, start, start, a, custom))
        for m in MIGRATIONS[2:]:
            c.execute(m.read_text(encoding="utf-8"))
        got = c.execute("select activity_ids, mode, custom_text, activity_id from guest_windows order by start_at").fetchall()
        mg = c.execute("select id from activities where name = 'Minigolf'").fetchone()[0]
        assert got[0][:3] == ([mg], None, "")              # konkreter Wunsch -> Auswahl mit einem Element
        assert got[1][:3] == ([], "surprise", "")          # Überrasch mich
        assert got[2][:3] == ([], None, "Eislaufen")       # eigene Idee bleibt
        assert got[3][:3] == ([], "open", "")              # „egal“ -> offen für alles
        assert all(g[3] == r[1] for g, r in zip(got, rows))  # alter Wert bleibt erhalten
        assert c.execute("select count(*) from _backup_v3_guest_windows").fetchone()[0] == 4
        assert c.execute("select availability_version from invitations").fetchone()[0] == 1
        # Die alte Antwort ist über guest_state vollständig lesbar
        tok = "a" * 64
        c.execute("insert into invitation_tokens (invitation_id, token, token_hash) values (%s, %s, _hash_token(%s))", (inv, tok, tok))
        c.execute("set datetool.now = '2026-11-29 12:00:00+00'")
        st = c.execute("select guest_state(%s)", (tok,)).fetchone()[0]
        assert [w["wishes"][0]["name"] if w["wishes"] else w["mode"] or w["custom_text"] for w in st["windows"]] == [
            "Minigolf", "surprise", "Eislaufen", "open"]
        assert st["message"] == "alt"
    with psycopg.connect(BASE_URL, autocommit=True) as c:
        c.execute("drop database datetool_legacy with (force)")
