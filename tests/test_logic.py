"""Terminlogik, Statuswechsel, Rechte und parallele Abschlüsse."""
from __future__ import annotations

import threading
import uuid

import psycopg
import pytest

# Winterzeit (UTC+1): 05.12.2026 17:00–19:00 Berlin = 16:00–18:00 UTC
W_START, W_END = "2026-12-05 16:00:00+00", "2026-12-05 18:00:00+00"
# Sommerzeit (UTC+2): 12.06.2027 17:00–20:00 Berlin = 15:00–18:00 UTC
S_START, S_END = "2027-06-12 15:00:00+00", "2027-06-12 18:00:00+00"


def err(excinfo):
    return excinfo.value.diag.message_primary, excinfo.value.diag.message_hint


def options(res):
    return res["result"]["options"]


# ---------------------------------------------------------------- Kombinationen
def test_only_fitting_and_allowed_combinations(H):
    H.set_duration("Minigolf", 90)
    H.set_duration("Kino", 150)
    H.set_duration("Spaziergang", 60)
    s1 = H.slot(W_START, W_END, ["Minigolf", "Kino", "Spaziergang"])   # 120 Min.
    s2 = H.slot("2026-12-06 10:00+00", "2026-12-06 14:00+00", ["Spaziergang"])
    _, tok = H.invitation()
    res = H.select(tok, slots=[s1, s2], acts=["Minigolf", "Kino", "Spaziergang"])
    ids = {o["id"] for o in options(res)}
    mg, ki, sp = H.act("Minigolf"), H.act("Kino"), H.act("Spaziergang")
    assert ids == {f"f:{s1}:{mg}", f"f:{s1}:{sp}", f"f:{s2}:{sp}"}
    # Kino (150 Min.) passt nicht ins 120-Minuten-Fenster; Minigolf ist an s2 nicht freigegeben.
    mini = next(o for o in options(res) if o["id"] == f"f:{s1}:{mg}")
    assert mini["start"] == "2026-12-05T16:00:00Z" and mini["end"] == "2026-12-05T17:30:00Z"
    assert all(o["kind"] == "fixed" for o in options(res))
    assert f"f:{s1}:{ki}" not in ids


def test_too_long_activity_rejected_server_side(H):
    H.set_duration("Kino", 150)
    s1 = H.slot(W_START, W_END, ["Kino"])
    _, tok = H.invitation()
    res = H.select(tok, slots=[s1], acts=["Kino"])
    assert options(res) == []
    assert "dauert 150 Min." in res["result"]["reasons"][0]["texts"][0]
    forged = {"id": f"f:{s1}:{H.act('Kino')}", "start": "2026-12-05T16:00:00Z", "end": "2026-12-05T18:30:00Z"}
    with pytest.raises(psycopg.errors.RaiseException) as e:
        H.finalize(tok, forged)
    assert err(e)[0] == "unavailable"
    assert H.one("select count(*) from meetings") == 0


def test_exact_fit_is_allowed(H):
    H.set_duration("Café & Lernen", 120)
    s1 = H.slot(W_START, W_END, ["Café & Lernen"])
    _, tok = H.invitation()
    assert len(options(H.select(tok, slots=[s1], acts=["Café & Lernen"]))) == 1


def test_past_and_inactive_slots_not_offered(H):
    past = H.slot("2026-11-28 10:00+00", "2026-11-28 12:00+00", ["Spaziergang"])
    off = H.slot(W_START, W_END, ["Spaziergang"], active=False)
    ok = H.slot("2026-12-07 10:00+00", "2026-12-07 12:00+00", ["Spaziergang"])
    _, tok = H.invitation()
    st = H.one("select guest_state(%s)", tok)
    assert [s["id"] for s in st["slots"]] == [ok]
    res = H.select(tok, slots=[past, off, ok], acts=["Spaziergang"])
    assert res["removed_slots"] == 2
    assert res["response"]["slot_ids"] == [ok]


def test_seasonal_activity_only_where_explicitly_allowed(H):
    s1 = H.slot(W_START, W_END, ["Spaziergang"])
    s2 = H.slot("2026-12-12 14:00+00", "2026-12-12 18:00+00", ["Weihnachtsmarkt"])
    _, tok = H.invitation()
    res = H.select(tok, slots=[s1, s2], acts=["Weihnachtsmarkt"])
    assert {o["slot_id"] for o in options(res)} == {s2}


def test_no_duplicate_options(H):
    a = H.slot(W_START, W_END, ["Spaziergang"])
    b = H.slot(W_START, W_END, ["Spaziergang"])  # identischer Termin doppelt angelegt
    _, tok = H.invitation()
    res = H.select(tok, slots=[a, b], acts=["Spaziergang", "Überrasch mich"])
    keys = [(o["start"], o["end"], o["activity_id"]) for o in options(res)]
    assert len(keys) == len(set(keys)) == 1


# ---------------------------------------------------------------- Überraschung
def test_surprise_from_all_concrete_and_stable(H):
    s1 = H.slot(W_START, W_END, ["Minigolf", "Spaziergang", "Kino"])
    _, tok = H.invitation()
    res = H.select(tok, slots=[s1], acts=["Überrasch mich"])
    opts = options(res)
    assert len(opts) == 1 and opts[0]["surprise"] is True
    assert opts[0]["activity_id"] in (H.act("Minigolf"), H.act("Spaziergang"))  # Kino passt nicht (150 > 120)
    first = opts[0]["activity_id"]
    for _ in range(10):  # Neuladen / Zurückgehen
        assert H.one("select guest_options(%s)", tok)["options"][0]["activity_id"] == first
        assert options(H.select(tok, slots=[s1], acts=["Überrasch mich"]))[0]["activity_id"] == first
    # Bestätigen genau dieser Überraschung funktioniert
    m = H.finalize(tok, opts[0])
    assert m["meeting"]["activity_id"] == first


def test_surprise_restricted_to_selected_concrete(H):
    s1 = H.slot(W_START, W_END, ["Minigolf", "Spaziergang", "Café & Lernen"])
    _, tok = H.invitation()
    for _ in range(5):
        H.conn.execute("update responses set surprise_picks = '{}'")
        res = H.select(tok, slots=[s1], acts=["Spaziergang", "Überrasch mich"])
        opts = options(res)
        assert [o["activity_id"] for o in opts] == [H.act("Spaziergang")]
        assert opts[0]["surprise"] is True


def test_surprise_without_fitting_activity_explains(H):
    H.set_duration("Minigolf", 90)
    s1 = H.slot("2026-12-05 16:00+00", "2026-12-05 16:30+00", ["Minigolf"])
    _, tok = H.invitation()
    res = H.select(tok, slots=[s1], acts=["Überrasch mich"])
    assert options(res) == []
    assert any("Überrasch mich" in t for t in res["result"]["reasons"][0]["texts"])


# ---------------------------------------------------------------- Eigene Vorschläge
def test_custom_idea_requires_text(H):
    s1 = H.slot(W_START, W_END, ["Spaziergang"])
    _, tok = H.invitation()
    with pytest.raises(psycopg.errors.RaiseException) as e:
        H.select(tok, slots=[s1], acts=["Eigener Vorschlag"], custom="   ")
    assert err(e)[0] == "custom_empty"


def test_custom_idea_becomes_open_proposal_not_meeting(H):
    s1 = H.slot(W_START, W_END, ["Spaziergang"])
    _, tok = H.invitation()
    res = H.select(tok, slots=[s1], acts=["Eigener Vorschlag"], custom="Eislaufen", message="Hätte Lust!")
    opt = options(res)[0]
    assert opt["kind"] == "proposal" and opt["activity_name"] == "Eislaufen"
    with pytest.raises(psycopg.errors.RaiseException) as e:
        H.finalize(tok, opt)
    assert err(e)[0] == "not_fixed"
    key = uuid.uuid4().hex
    r1 = H.one("select guest_propose(%s, %s, %s)", tok, opt["id"], key)
    r2 = H.one("select guest_propose(%s, %s, %s)", tok, opt["id"], key)  # Wiederholung
    assert r1["proposal"]["id"] == r2["proposal"]["id"] and r2["repeated"]
    assert H.one("select count(*) from proposals where status = 'open'") == 1
    assert H.one("select count(*) from meetings") == 0
    assert H.one("select count(*) from notifications where kind = 'proposal_sent'") == 1
    st = H.one("select guest_state(%s)", tok)
    assert st["meeting"] is None and len(st["open_proposals"]) == 1


def test_alternative_time_only_as_proposal(H):
    _, tok = H.invitation()  # keine Termine freigegeben
    st = H.one("select guest_state(%s)", tok)
    assert st["slots"] == []
    res = H.select(tok, acts=["Spaziergang"], alt=("2026-12-20", "15:00", "17:00"))
    opts = options(res)
    assert len(opts) == 1 and opts[0]["kind"] == "proposal"
    assert opts[0]["start"] == "2026-12-20T14:00:00Z" and opts[0]["end"] == "2026-12-20T16:00:00Z"


def test_alternative_time_validation(H):
    _, tok = H.invitation()
    for alt, code in [(("2026-12-20", "", ""), "alt_incomplete"),
                      (("2026-11-01", "10:00", ""), "alt_past"),
                      (("2026-12-20", "15:00", "14:00"), "alt_end"),
                      (("2027-03-28", "02:30", ""), "invalid_time")]:  # Zeitumstellung: gibt es nicht
        with pytest.raises(psycopg.errors.RaiseException) as e:
            H.select(tok, acts=["Spaziergang"], alt=alt)
        assert err(e)[0] == code, alt


# ---------------------------------------------------------------- Festlegen
def test_finalize_creates_exactly_one_meeting_and_notification(H):
    s1 = H.slot(W_START, W_END, ["Minigolf"])
    inv, tok = H.invitation()
    opt = options(H.select(tok, slots=[s1], acts=["Minigolf"], message="Freu mich"))[0]
    key = uuid.uuid4().hex
    r1 = H.finalize(tok, opt, key)
    r2 = H.finalize(tok, opt, key)  # Doppelklick / Retry nach Netzwerkfehler
    assert r1["meeting"]["id"] == r2["meeting"]["id"] and r2["repeated"]
    assert H.one("select count(*) from meetings where status = 'confirmed'") == 1
    assert H.one("select count(*) from notifications") == 1
    n = H.q("select email_status, title from notifications")[0]
    assert n[0] == "not_configured"
    st = H.one("select guest_state(%s)", tok)  # neu laden / zweites Gerät
    assert st["meeting"]["id"] == r1["meeting"]["id"]
    assert st["meeting"]["start"] == "2026-12-05T16:00:00Z"
    assert st["meeting"]["message"] == "Freu mich"


def test_second_different_finalize_rejected(H):
    s1 = H.slot(W_START, W_END, ["Minigolf", "Spaziergang"])
    _, tok = H.invitation()
    opts = options(H.select(tok, slots=[s1], acts=["Minigolf", "Spaziergang"]))
    H.finalize(tok, opts[0])
    with pytest.raises(psycopg.errors.RaiseException) as e:
        H.finalize(tok, opts[1])
    assert err(e)[0] == "already_confirmed"
    # gleiche Wahl aus zweitem Tab -> derselbe Termin, kein Fehler
    again = H.finalize(tok, opts[0])
    assert again["repeated"]
    assert H.one("select count(*) from meetings") == 1


def test_slot_deactivated_during_selection(H):
    s1 = H.slot(W_START, W_END, ["Minigolf"])
    _, tok = H.invitation()
    opt = options(H.select(tok, slots=[s1], acts=["Minigolf"]))[0]
    H.conn.execute("update slots set active = false where id = %s", (s1,))
    with pytest.raises(psycopg.errors.RaiseException) as e:
        H.finalize(tok, opt)
    code, hint = err(e)
    assert code == "unavailable" and "nicht mehr verfügbar" in hint
    assert H.one("select count(*) from meetings") == 0


def test_slot_times_changed_during_selection(H):
    s1 = H.slot(W_START, W_END, ["Minigolf"])
    _, tok = H.invitation()
    opt = options(H.select(tok, slots=[s1], acts=["Minigolf"]))[0]
    H.conn.execute("update slots set start_at = start_at + interval '15 min' where id = %s", (s1,))
    with pytest.raises(psycopg.errors.RaiseException) as e:
        H.finalize(tok, opt)
    assert err(e)[0] == "changed"


def test_activity_edit_does_not_change_confirmed_meeting(H):
    s1 = H.slot(W_START, W_END, ["Minigolf"])
    _, tok = H.invitation()
    H.conn.execute("update activities set location = 'Minigolfanlage A' where name = 'Minigolf'")
    opt = options(H.select(tok, slots=[s1], acts=["Minigolf"]))[0]
    m = H.finalize(tok, opt)["meeting"]
    H.conn.execute("update activities set name = 'Minigolf XL', duration_min = 30, location = 'B' where name = 'Minigolf'")
    st = H.one("select guest_state(%s)", tok)["meeting"]
    assert (st["activity_name"], st["location"], st["end"], st["sequence"]) == ("Minigolf", "Minigolfanlage A", m["end"], 0)


def test_concurrent_finalize_creates_at_most_one_meeting(H):
    s1 = H.slot(W_START, W_END, ["Minigolf", "Spaziergang"])
    _, tok = H.invitation()
    opts = options(H.select(tok, slots=[s1], acts=["Minigolf", "Spaziergang"]))
    assert len(opts) == 2
    barrier = threading.Barrier(6)
    results, errors = [], []

    def worker(i):
        opt = opts[i % 2]  # widersprüchliche Wahl aus parallelen Tabs
        with psycopg.connect(H.url, autocommit=True) as c:
            c.execute("set datetool.now = '2026-11-29 12:00:00+00'")
            barrier.wait()
            try:
                r = c.execute("select guest_finalize(%s, %s, %s, %s, %s)",
                              (tok, opt["id"], opt["start"], opt["end"], uuid.uuid4().hex)).fetchone()[0]
                results.append(r)
            except psycopg.errors.RaiseException as e:
                errors.append(e.diag.message_primary)

    threads = [threading.Thread(target=worker, args=(i,)) for i in range(6)]
    for t in threads: t.start()
    for t in threads: t.join()
    assert H.one("select count(*) from meetings where status = 'confirmed'") == 1
    assert H.one("select count(*) from meetings") == 1
    assert H.one("select count(*) from notifications") == 1
    winner = H.one("select activity_id from meetings")
    assert all(r["meeting"]["activity_id"] == winner for r in results)
    assert set(errors) <= {"already_confirmed"}
    assert len(results) + len(errors) == 6


# ---------------------------------------------------------------- Zeitzonen
def test_summer_and_winter_time(H):
    w = H.slot(W_START, W_END, ["Minigolf"])
    s = H.slot(S_START, S_END, ["Minigolf"])
    H.admin()
    ov = H.one("select admin_overview(false)")
    by = {x["id"]: x for x in ov["slots"]}
    assert (by[w]["local_start"], by[w]["local_end"]) == ("17:00", "19:00")
    assert (by[s]["local_start"], by[s]["local_end"]) == ("17:00", "20:00")
    # Eingabe in Berliner Zeit wird korrekt in UTC gespeichert
    new_w = H.one("select admin_save_slot(null, false, '2026-12-10', '18:00', '20:00', '{}', '', true)")["id"]
    new_s = H.one("select admin_save_slot(null, false, '2027-07-10', '18:00', '20:00', '{}', '', true)")["id"]
    assert H.one("select _iso(start_at) from slots where id = %s", new_w) == "2026-12-10T17:00:00Z"
    assert H.one("select _iso(start_at) from slots where id = %s", new_s) == "2027-07-10T16:00:00Z"
    with pytest.raises(psycopg.errors.RaiseException) as e:
        H.one("select admin_save_slot(null, false, '2027-03-28', '02:15', '04:00', '{}', '', true)")
    assert err(e)[0] == "invalid_time"


# ---------------------------------------------------------------- Einladung / Token
def test_invalid_and_revoked_tokens_show_nothing(H):
    H.admin()
    H.one("select admin_create_invitation(false)")
    tok = H.one("select token from invitation_tokens where revoked_at is null")
    assert H.one("select guest_state(%s)", tok)["guest_name"] == "Lara"
    for bad in ["x", "0" * 64, tok[:-1] + ("a" if tok[-1] != "a" else "b")]:
        with pytest.raises(psycopg.errors.RaiseException) as e:
            H.one("select guest_state(%s)", bad)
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


def test_demo_slots_never_visible_to_real_invitation(H):
    H.slot(W_START, W_END, ["Minigolf"], demo=True)
    real = H.slot("2026-12-08 10:00+00", "2026-12-08 12:00+00", ["Minigolf"])
    _, tok = H.invitation()
    _, demo_tok = H.invitation(demo=True)
    assert [s["id"] for s in H.one("select guest_state(%s)", tok)["slots"]] == [real]
    assert [s["id"] for s in H.one("select guest_state(%s)", demo_tok)["slots"]] != [real]


def test_demo_seed_and_remove(H, db_url):
    H.slot(W_START, W_END, ["Minigolf"])
    _, tok = H.invitation()
    from conftest import DEMO_REMOVE, DEMO_SEED
    H.conn.execute(DEMO_SEED.read_text(encoding="utf-8"))
    assert H.one("select count(*) from slots where is_demo") == 5
    assert H.one("select count(*) from invitations where is_demo") == 1
    H.conn.execute(DEMO_REMOVE.read_text(encoding="utf-8"))
    assert H.one("select count(*) from slots where is_demo") == 0
    assert H.one("select count(*) from slots where not is_demo") == 1
    assert H.one("select guest_state(%s)", tok)["guest_name"] == "Lara"


# ---------------------------------------------------------------- Verwaltung
def test_admin_requires_login_and_membership(H):
    H.slot(W_START, W_END, ["Minigolf"])
    with psycopg.connect(H.url, autocommit=True) as c:
        c.execute("set role anon")
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            c.execute("select * from slots").fetchall()
    with psycopg.connect(H.url, autocommit=True) as c:
        c.execute("set role anon")
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            c.execute("select admin_overview(false)")
    with psycopg.connect(H.url, autocommit=True) as c:
        c.execute("set role anon")
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            c.execute("select _compute_options(null::invitations, false)")
    with psycopg.connect(H.url, autocommit=True) as c:
        # angemeldet, aber nicht in admin_users
        c.execute("select set_config('request.jwt.claim.sub', %s, false)", (str(uuid.uuid4()),))
        c.execute("set role authenticated")
        with pytest.raises(psycopg.errors.RaiseException) as e:
            c.execute("select admin_overview(false)")
        assert e.value.diag.message_primary == "forbidden"
        with pytest.raises(psycopg.errors.RaiseException):
            c.execute("select admin_save_slot(null, false, '2026-12-10', '18:00', '20:00', '{}', '', true)")
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            c.execute("update slots set active = false")
    assert H.one("select count(*) from slots") == 1


def test_guest_role_can_use_guest_functions(H):
    s1 = H.slot(W_START, W_END, ["Minigolf"])
    _, tok = H.invitation()
    with psycopg.connect(H.url, autocommit=True) as c:
        c.execute("set datetool.now = '2026-11-29 12:00:00+00'")
        c.execute("set role anon")
        st = c.execute("select guest_state(%s)", (tok,)).fetchone()[0]
        assert st["slots"][0]["id"] == s1


def test_proposal_accept_with_concrete_details(H):
    _, tok = H.invitation()
    res = H.select(tok, acts=["Eigener Vorschlag"], custom="Eislaufen", alt=("2026-12-20", "15:00", ""))
    opt = options(res)[0]
    assert opt["end"] is None
    p = H.one("select guest_propose(%s, %s, %s)", tok, opt["id"], uuid.uuid4().hex)["proposal"]
    H.admin()
    with pytest.raises(psycopg.errors.RaiseException):
        H.one("select admin_accept_proposal(%s, '2026-12-20', '15:00', '', null, 'Eislaufen', '')", p["id"])
    r = H.one("select admin_accept_proposal(%s, '2026-12-20', '15:00', '17:00', null, 'Eislaufen', 'Eishalle')", p["id"])
    assert r["meeting"]["start"] == "2026-12-20T14:00:00Z" and r["meeting"]["location"] == "Eishalle"
    st = H.one("select guest_state(%s)", tok)
    assert st["meeting"]["activity_name"] == "Eislaufen" and st["open_proposals"] == []
    assert "bestätigt" in st["notice"]
    with pytest.raises(psycopg.errors.RaiseException) as e:
        H.one("select admin_accept_proposal(%s, '2026-12-20', '15:00', '17:00', null, 'X', '')", p["id"])
    assert err(e)[0] == "proposal_closed"


def test_proposal_reject_visible_to_guest(H):
    _, tok = H.invitation()
    opt = options(H.select(tok, acts=["Spaziergang"], alt=("2026-12-20", "15:00", "")))[0]
    p = H.one("select guest_propose(%s, %s, %s)", tok, opt["id"], uuid.uuid4().hex)["proposal"]
    H.admin()
    H.one("select admin_reject_proposal(%s, 'Da bin ich weg.')", p["id"])
    st = H.one("select guest_state(%s)", tok)
    assert st["open_proposals"] == [] and st["meeting"] is None and "Da bin ich weg." in st["notice"]


def test_admin_change_time_becomes_proposal_location_direct(H):
    s1 = H.slot(W_START, W_END, ["Minigolf"])
    _, tok = H.invitation()
    m = H.finalize(tok, options(H.select(tok, slots=[s1], acts=["Minigolf"]))[0])["meeting"]
    H.admin()
    # Nur Treffpunkt -> direkte, sichtbare Änderung mit höherer Version
    r = H.one("select admin_change_meeting(false, '2026-12-05', '17:00', '18:30', 'Minigolf', 'Eingang Nord')")
    assert r["mode"] == "updated" and r["meeting"]["sequence"] == 1 and r["meeting"]["uid"] == m["uid"]
    assert H.one("select guest_state(%s)", tok)["meeting"]["change_note"].startswith("Geändert")
    # Zeitänderung -> Vorschlag; der bisherige Termin bleibt bis zur Zustimmung
    r = H.one("select admin_change_meeting(false, '2026-12-05', '18:00', '19:00', 'Minigolf', 'Eingang Nord')")
    assert r["mode"] == "proposal"
    st = H.one("select guest_state(%s)", tok)
    assert st["meeting"]["start"] == "2026-12-05T16:00:00Z" and st["host_proposal"]["id"] == r["proposal"]["id"]
    acc = H.one("select guest_answer_host_proposal(%s, %s, true)", tok, r["proposal"]["id"])
    assert acc["meeting"]["start"] == "2026-12-05T17:00:00Z" and acc["meeting"]["sequence"] == 2
    assert acc["meeting"]["uid"] == m["uid"]
    assert H.one("select count(*) from meetings where status = 'confirmed'") == 1
    assert H.one("select count(*) from notifications where kind = 'host_proposal_accepted'") == 1


def test_cancel_and_new_round(H):
    s1 = H.slot(W_START, W_END, ["Minigolf"])
    _, tok = H.invitation()
    H.finalize(tok, options(H.select(tok, slots=[s1], acts=["Minigolf"]))[0])
    H.admin()
    H.one("select admin_cancel_meeting(false)")
    st = H.one("select guest_state(%s)", tok)
    assert st["meeting"] is None and "aufgehoben" in st["notice"]
    # danach kann Lara erneut festlegen
    H.finalize(tok, options(H.select(tok, slots=[s1], acts=["Minigolf"]))[0])
    H.one("select admin_new_round(false)")
    st = H.one("select guest_state(%s)", tok)
    assert st["meeting"] is None and st["response"] is None and "Neue Abstimmung" in st["notice"]


# ---------------------------------------------------------------- Benachrichtigung/E-Mail
def test_email_status_flow_never_fakes_success(H):
    s1 = H.slot(W_START, W_END, ["Minigolf"])
    _, tok = H.invitation()
    H.admin()
    H.one("select admin_save_settings('', true)")
    H.finalize(tok, options(H.select(tok, slots=[s1], acts=["Minigolf"]))[0])
    nid, status = H.q("select id, email_status from notifications")[0]
    assert status == "pending"
    claimed = H.q("select id from email_claim(null)")
    assert [r[0] for r in claimed] == [nid]
    assert H.q("select id from email_claim(null)") == []  # kein Doppelversand
    H.one("select email_finish(%s, false, 'SMTP down')", nid)
    assert H.q("select email_status, email_error from notifications")[0] == ("failed", "SMTP down")
    # Termin bleibt bestehen
    assert H.one("select count(*) from meetings where status = 'confirmed'") == 1
    H.one("select admin_requeue_email(%s)", nid)
    assert H.one("select count(*) from notifications") == 1  # keine Duplikate
    H.q("select id from email_claim(%s)", nid)
    H.one("select email_finish(%s, true, '')", nid)
    assert H.one("select email_status from notifications") == "sent"
    with pytest.raises(psycopg.errors.RaiseException) as e:
        H.one("select admin_requeue_email(%s)", nid)
    assert err(e)[0] == "already_sent"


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
    assert "Kochen" not in names
