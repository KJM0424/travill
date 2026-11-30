import pytest
from test_api_util import make_client, member_ids, new_trip


@pytest.fixture
def client():
    return make_client()


@pytest.fixture
def trip(client):
    trip_id, admin, member = new_trip(client)
    return trip_id, admin, member, member_ids(client, trip_id, admin)


def add(client, trip_id, headers, ids, **changes):
    body = {
        "merchant_name": "편의점",
        "amount": 12000,
        "paid_at": "2026-11-21T09:30:00",
        "time_known": True,
        "category": "etc",
        "payer_member_id": ids["가람"],
        **changes,
    }
    return client.post(f"/api/trips/{trip_id}/expenses", json=body, headers=headers)


def test_add_expense_defaults_to_everyone(client, trip):
    trip_id, admin, _, ids = trip
    response = add(client, trip_id, admin, ids)
    assert response.status_code == 201
    view = response.json()
    [expense] = view["expenses"]
    assert expense["source"] == "manual"
    assert expense["paid_at"] == "2026-11-21T09:30:00"
    assert expense["participant_ids"] == list(ids.values())
    assert view["balances"][0] == {"member_id": ids["가람"], "paid": 12000, "owed": 4000, "diff": 8000}
    assert [(t["from_member_id"], t["amount"]) for t in view["transfers"]] == [
        (ids["나래"], 4000),
        (ids["다온"], 4000),
    ]
    assert view["transfers"][0]["id"] is None
    assert "4,000원" in view["transfers"][0]["message"]
    assert view["readiness_errors"] == []


def test_add_expense_validation(client, trip):
    trip_id, admin, _, ids = trip
    assert add(client, trip_id, admin, ids, participant_ids=[]).status_code == 422
    assert add(client, trip_id, admin, ids, payer_member_id="x").status_code == 422
    assert add(client, trip_id, admin, ids, participant_ids=["x"]).status_code == 422
    assert add(client, trip_id, admin, ids, amount=-1).status_code == 422
    assert add(client, trip_id, admin, ids, merchant_name=" ").status_code == 422
    assert add(client, trip_id, admin, ids, category="bad").status_code == 422


def test_paid_at_optional(client, trip):
    trip_id, admin, _, ids = trip
    expense = add(client, trip_id, admin, ids, paid_at=None, time_known=None).json()["expenses"][0]
    assert expense["paid_at"] is None
    assert expense["time_known"] is False


def test_member_cannot_manage(client, trip):
    trip_id, admin, member, ids = trip
    response = add(client, trip_id, member, ids)
    assert response.status_code == 403
    assert response.json()["error_code"] == "ADMIN_ONLY"
    expense_id = add(client, trip_id, admin, ids).json()["expenses"][0]["id"]
    url = f"/api/trips/{trip_id}/expenses/{expense_id}"
    assert client.patch(url, json={"amount": 1}, headers=member).status_code == 403
    assert client.delete(url, headers=member).status_code == 403
    assert client.post(f"/api/trips/{trip_id}/finalize", headers=member).status_code == 403
    assert client.post(f"/api/trips/{trip_id}/reopen", headers=member).status_code == 403


def test_patch_only_given_fields(client, trip):
    trip_id, admin, _, ids = trip
    expense_id = add(client, trip_id, admin, ids).json()["expenses"][0]["id"]
    url = f"/api/trips/{trip_id}/expenses/{expense_id}"
    view = client.patch(url, json={"amount": 9000, "excluded": True}, headers=admin).json()
    expense = view["expenses"][0]
    assert (expense["amount"], expense["excluded"], expense["merchant_name"]) == (9000, True, "편의점")
    assert view["readiness_errors"] == ["결제 건이 없어요."]
    view = client.patch(
        url, json={"participant_ids": [ids["나래"]], "payer_member_id": ids["나래"]}, headers=admin
    ).json()
    assert view["expenses"][0]["participant_ids"] == [ids["나래"]]
    assert client.patch(url, json={"participant_ids": []}, headers=admin).json()["error_code"] == "LAST_PARTICIPANT"
    assert client.patch(url, json={"amount": None}, headers=admin).status_code == 422
    view = client.patch(url, json={"paid_at": None}, headers=admin).json()
    assert view["expenses"][0]["paid_at"] is None and view["expenses"][0]["time_known"] is False


def test_delete_expense(client, trip):
    trip_id, admin, _, ids = trip
    expense_id = add(client, trip_id, admin, ids).json()["expenses"][0]["id"]
    url = f"/api/trips/{trip_id}/expenses/{expense_id}"
    response = client.delete(url, headers=admin)
    assert response.status_code == 204
    assert client.delete(url, headers=admin).json()["error_code"] == "EXPENSE_NOT_FOUND"


def test_member_marks_participation(client, trip):
    trip_id, admin, member, ids = trip
    expense_id = add(client, trip_id, admin, ids).json()["expenses"][0]["id"]
    url = f"/api/trips/{trip_id}/expenses/{expense_id}/participants/{ids['다온']}"
    view = client.put(url, json={"joined": False}, headers=member).json()
    assert view["role"] == "member"
    assert view["expenses"][0]["participant_ids"] == [ids["가람"], ids["나래"]]
    view = client.put(url, json={"joined": True}, headers=member).json()
    assert view["expenses"][0]["participant_ids"] == list(ids.values())
    bad = f"/api/trips/{trip_id}/expenses/{expense_id}/participants/nobody"
    assert client.put(bad, json={"joined": True}, headers=member).status_code == 404


def test_last_participant_cannot_leave(client, trip):
    trip_id, admin, member, ids = trip
    expense_id = add(client, trip_id, admin, ids, participant_ids=[ids["나래"]]).json()["expenses"][0]["id"]
    url = f"/api/trips/{trip_id}/expenses/{expense_id}/participants/{ids['나래']}"
    response = client.put(url, json={"joined": False}, headers=member)
    assert response.status_code == 409
    assert response.json()["error_code"] == "LAST_PARTICIPANT"


def test_finalize_flow(client, trip):
    trip_id, admin, member, ids = trip
    add(client, trip_id, admin, ids)
    response = client.post(f"/api/trips/{trip_id}/finalize", headers=admin)
    assert response.status_code == 200
    view = response.json()
    assert view["trip"]["status"] == "finalized"
    assert all(t["id"] for t in view["transfers"])
    transfer_id = view["transfers"][0]["id"]

    expense_id = view["expenses"][0]["id"]
    blocked = [
        add(client, trip_id, admin, ids),
        client.patch(f"/api/trips/{trip_id}/expenses/{expense_id}", json={"amount": 1}, headers=admin),
        client.delete(f"/api/trips/{trip_id}/expenses/{expense_id}", headers=admin),
        client.put(
            f"/api/trips/{trip_id}/expenses/{expense_id}/participants/{ids['나래']}",
            json={"joined": False},
            headers=member,
        ),
        client.post(f"/api/trips/{trip_id}/finalize", headers=admin),
    ]
    assert [r.json()["error_code"] for r in blocked] == ["TRIP_FINALIZED"] * 5

    sent_url = f"/api/trips/{trip_id}/transfers/{transfer_id}/sent"
    view = client.post(sent_url, json={"sent": True}, headers=member).json()
    assert view["transfers"][0]["sent_at"] is not None
    view = client.post(sent_url, json={"sent": False}, headers=member).json()
    assert view["transfers"][0]["sent_at"] is None
    client.post(sent_url, json={"sent": True}, headers=member)
    missing = client.post(f"/api/trips/{trip_id}/transfers/nope/sent", json={"sent": True}, headers=member)
    assert missing.json()["error_code"] == "TRANSFER_NOT_FOUND"

    view = client.post(f"/api/trips/{trip_id}/reopen", headers=admin).json()
    assert view["trip"]["status"] == "open"
    assert all(t["id"] is None and t["sent_at"] is None for t in view["transfers"])
    assert client.post(sent_url, json={"sent": True}, headers=member).json()["error_code"] == "NOT_FINALIZED"
    assert client.post(f"/api/trips/{trip_id}/reopen", headers=admin).json()["error_code"] == "NOT_FINALIZED"


def test_finalize_not_ready_hides_input(client, trip):
    trip_id, admin, _, ids = trip
    response = client.post(f"/api/trips/{trip_id}/finalize", headers=admin)
    assert response.status_code == 409
    assert response.json() == {"error_code": "NOT_READY", "message": "결제 건이 없어요."}
    add(client, trip_id, admin, ids, merchant_name="비밀가게", amount=0)
    body = client.post(f"/api/trips/{trip_id}/finalize", headers=admin).json()
    assert body == {"error_code": "NOT_READY", "message": "금액이 0원인 결제가 있어요."}


def test_duplicates_and_sort_order(client, trip):
    trip_id, admin, _, ids = trip
    add(client, trip_id, admin, ids, merchant_name="나중", paid_at="2026-11-22T10:00:00")
    add(client, trip_id, admin, ids, merchant_name="먼저", paid_at="2026-11-21T09:30:00")
    view = add(client, trip_id, admin, ids, merchant_name="또", paid_at="2026-11-21T09:35:00").json()
    assert [e["merchant_name"] for e in view["expenses"]] == ["먼저", "또", "나중"]
    by_name = {e["merchant_name"]: e["id"] for e in view["expenses"]}
    assert view["duplicates"] == [[by_name["먼저"], by_name["또"]]]


def test_too_many_expenses(client, trip, monkeypatch):
    trip_id, admin, _, ids = trip
    monkeypatch.setattr("app.service.MAX_EXPENSES", 2)
    add(client, trip_id, admin, ids)
    add(client, trip_id, admin, ids)
    response = add(client, trip_id, admin, ids)
    assert response.status_code == 409
    assert response.json()["error_code"] == "TOO_MANY_EXPENSES"


def test_demo_trip_can_be_edited(client):
    body = client.post("/api/demo-trip").json()
    admin = {"x-trip-token": body["admin_token"]}
    view = client.get(f"/api/trips/{body['trip_id']}", headers=admin).json()
    expense_id = view["expenses"][0]["id"]
    url = f"/api/trips/{body['trip_id']}/expenses/{expense_id}"
    assert client.patch(url, json={"excluded": True}, headers=admin).status_code == 200
