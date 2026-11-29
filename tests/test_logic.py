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
                       ("2026-12-07", "18:00", "24:00", "Eigener Vorschlag", "Eislaufen")],
                 message="Freu mich")
    ws = res["windows"]
    assert len(ws) == 3
    assert (ws[0]["start"], ws[0]["end"]) == (W_START_UTC, "2026-12-05T19:00:00Z")
    assert (ws[0]["local_start"], ws[0]["local_end"], ws[0]["activity_name"]) == ("17:00", "20:00", "Minigolf")
    assert ws[1]["activity_id"] is None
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
    assert [(w["local_date"], w["activity_name"]) for w in st["windows"]] == [("2026-12-08", "Kino")]


def test_custom_idea_requires_text_and_is_dropped_otherwise(H):
    _, tok = H.invitation()
    code, _ = raises(H, "select guest_save_availability(%s, %s::jsonb, '')", tok,
                     json.dumps([{"date": W[0], "start": W[1], "end": W[2],
                                  "activity_id": H.act("Eigener Vorschlag"), "custom_text": "  "}]))
    assert code == "custom_empty"
    res = H.save(tok, [(*W, "Minigolf", "wird ignoriert")])
    assert res["windows"][0]["custom_text"] == ""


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
    assert err(e)[0] == "activity_unavailable"
    assert "Kino" not in [a["name"] for a in H.one("select guest_state(%s)", tok)["activities"]]


def test_save_creates_notification_for_moritz(H):
    _, tok = H.invitation()
    H.save(tok, [(*W, "Minigolf")], message="Bis bald")
    H.save(tok, [(*W, "Spaziergang")])
    rows = H.q("select kind, title, body, email_status from notifications order by id")
    assert [r[0] for r in rows] == ["availability", "availability"]
    assert "eingetragen" in rows[0][1] and "geändert" in rows[1][1]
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
        code, hint = raises(H, "select admin_confirm_window(%s, '2026-12-05', %s, %s, null, 'Kino', '')", wid, start, end)
        assert code == "outside" and "17:00–20:00" in hint
    code, _ = raises(H, "select admin_confirm_window(%s, '2026-12-05', '17:00', '18:00', null, '  ', '')", wid)
    assert code == "invalid"
    assert H.one("select count(*) from meetings") == 0


def test_second_confirm_rejected(H):
    _, tok = H.invitation()
    H.save(tok, [W, ("2026-12-06", "10:00", "13:00")])
    H.admin()
    H.confirm(H.window_id(W_START_UTC), "2026-12-05", "17:00", "18:00")
    code, _ = raises(H, "select admin_confirm_window(%s, '2026-12-06', '10:00', '11:00', null, 'Kino', '')",
                     H.window_id("2026-12-06T09:00:00Z"))
    assert code == "already_confirmed"
    assert H.one("select count(*) from meetings") == 1


def test_confirm_replaced_window_fails_cleanly(H):
    _, tok = H.invitation()
    H.save(tok, [W])
    old = H.window_id(W_START_UTC)
    H.save(tok, [W])   # Lara speichert erneut -> neue Fenster-IDs
    H.admin()
    code, _ = raises(H, "select admin_confirm_window(%s, '2026-12-05', '17:00', '18:00', null, 'Kino', '')", old)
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
                r = c.execute("select admin_confirm_window(%s, %s, %s, %s, null, 'Kino', '')",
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
    assert [(w["local_date"], w["local_start"], w["activity_name"]) for w in av["windows"]] == [
        ("2026-12-05", "17:00", "Kino"), ("2027-06-12", "17:00", None)]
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
                    f"select admin_confirm_window({wid}, '2026-12-05', '17:00', '18:00', null, 'X', '')"]:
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
            c.execute(f"select admin_confirm_window({wid}, '2026-12-05', '17:00', '18:00', null, 'X', '')")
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
        r = c.execute("select guest_save_availability(%s, %s::jsonb, '')",
                      (tok, json.dumps([{"date": W[0], "start": W[1], "end": W[2]}]))).fetchone()[0]
        st = c.execute("select guest_state(%s)", (tok,)).fetchone()[0]
        assert st["windows"][0]["id"] == r["windows"][0]["id"]


# ---------------------------------------------------------------- Benachrichtigung/E-Mail
def test_email_status_flow_never_fakes_success(H):
    _, tok = H.invitation()
    H.admin()
    H.one("select admin_save_settings('', true)")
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
    H.one("select admin_save_settings('danach noch ein Getränk', false)")
    assert H.one("select guest_state(%s)", tok)["extra_program"] == "danach noch ein Getränk"


def test_activity_admin_crud_and_reorder(H):
    H.admin()
    new = H.one("select admin_save_activity(null, 'Bowling', 'Eine Runde Bowling.', '🎳', 90, 'Bowlingcenter', false, true)")
    ids = [r[0] for r in H.q("select id from activities order by sort_order")]
    assert ids[-1] == new["id"]
    H.one("select admin_reorder_activities(%s::bigint[])", [new["id"]] + ids[:-1])
    assert H.one("select id from activities order by sort_order limit 1") == new["id"]
    H.one("select admin_save_activity(%s, 'Bowling', '', '🎳', 90, '', false, false)", new["id"])
    _, tok = H.invitation()
    assert new["id"] not in [a["id"] for a in H.one("select guest_state(%s)", tok)["activities"]]
    with pytest.raises(psycopg.errors.RaiseException):
        H.one("select admin_save_activity(null, 'Ohne Dauer', '', '', null, '', false, true)")


def test_default_activities_present(H):
    names = [r[0] for r in H.q("select name from activities order by sort_order")]
    assert names == ["Minigolf", "Café & Lernen", "Weihnachtsmarkt", "Spaziergang", "Kino",
                     "Überrasch mich", "Eigener Vorschlag"]
