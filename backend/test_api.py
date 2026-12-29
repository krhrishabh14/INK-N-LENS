"""Credits and audio-file safety. No Sarvam calls are made."""
import hashlib
import hmac
import json
import os
import tempfile

_tmp = tempfile.mkdtemp()
os.environ["AUTH_DB_PATH"] = os.path.join(_tmp, "users.db")
os.environ["BILLING_DB_PATH"] = os.path.join(_tmp, "billing.db")
os.environ["AUTH_SECRET"] = "test-secret"
os.environ["DATABASE_URL"] = ""
os.environ["AUTH_REQUIRED"] = "true"
os.environ["FREE_CREDITS"] = "100"
os.environ["RAZORPAY_WEBHOOK_SECRET"] = "whsec"

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

import billing
import main


class FailingSarvam:
    async def reimagine_story(self, *args, **kwargs):
        raise ValueError("no usable story")

    async def aclose(self):
        pass


@pytest.fixture()
def client():
    with TestClient(main.app) as test_client:
        yield test_client


def signup(client, email):
    res = client.post("/auth/signup", json={"name": "A", "identifier": email, "password": "password123"})
    return {"Authorization": f"Bearer {res.json()['token']}"}


def test_protected_route_needs_login(client):
    assert client.post("/process", data={"text": "hi"}).status_code == 401


def test_failed_story_is_refunded(client, monkeypatch):
    monkeypatch.setattr(main, "_sarvam_instance", FailingSarvam())
    headers = signup(client, "refund@example.com")
    assert client.post("/process", data={"text": "hi"}, headers=headers).status_code == 422
    assert client.get("/billing/wallet", headers=headers).json()["credits"] == 100


def test_repeated_key_is_rejected(client):
    billing.init_billing_db()
    assert billing.reserve_credits("u1", 4, "process", "k") == 96
    with pytest.raises(HTTPException) as err:
        billing.reserve_credits("u1", 4, "process", "k")
    assert err.value.status_code == 409
    assert billing.reserve_credits("u2", 4, "process", "k") == 96


def test_empty_wallet_refills_next_day(client, monkeypatch):
    billing.reserve_credits("u3", 100, "process")
    with pytest.raises(HTTPException) as err:
        billing.reserve_credits("u3", 4, "process")
    assert err.value.status_code == 402
    monkeypatch.setattr(billing.time, "strftime", lambda *args: "2099-01-01")
    assert billing.ensure_wallet("u3") == 100


def test_audio_names_never_repeat():
    first = main._sanitize_audio_filename("../../story.wav")
    assert first != main._sanitize_audio_filename("../../story.wav")
    assert "/" not in first and first.endswith(".wav")


def test_paid_order_credits_once_and_checks_amount(client):
    def send(order_id, paid):
        order = {"id": order_id, "amount_paid": paid, "notes": {"user_id": "payer", "pack_id": "family_199"}}
        body = json.dumps({"event": "order.paid", "payload": {"order": {"entity": order}}}).encode()
        sig = hmac.new(b"whsec", body, hashlib.sha256).hexdigest()
        return client.post("/billing/razorpay/webhook", content=body, headers={"X-Razorpay-Signature": sig})

    assert send("order_1", 19900).status_code == 200
    send("order_1", 19900)
    send("order_2", 4900)  # paid less than the plan costs
    assert billing.ensure_wallet("payer") == 950


def test_unsigned_webhook_is_rejected(client):
    assert client.post("/billing/razorpay/webhook", content=b"{}").status_code == 401


def test_epic_needs_a_plan(client, monkeypatch):
    monkeypatch.setattr(main, "_sarvam_instance", FailingSarvam())
    monkeypatch.delenv("EPIC_FREE", raising=False)
    headers = signup(client, "epic@example.com")
    data = {"text": "hi", "length": "epic"}
    assert client.post("/process", data=data, headers=headers).status_code == 403
    user_id = client.get("/auth/me", headers=headers).json()["user"]["id"]
    billing.credit_wallet(user_id, 150, "razorpay:starter_49")
    # Past the plan check; the stand-in model then fails.
    assert client.post("/process", data=data, headers=headers).status_code == 422
