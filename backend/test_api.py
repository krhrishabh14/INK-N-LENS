"""Credits and audio-file safety. No Sarvam calls are made."""
import os
import tempfile

_tmp = tempfile.mkdtemp()
os.environ["AUTH_DB_PATH"] = os.path.join(_tmp, "users.db")
os.environ["BILLING_DB_PATH"] = os.path.join(_tmp, "billing.db")
os.environ["AUTH_SECRET"] = "test-secret"
os.environ["DATABASE_URL"] = ""
os.environ["AUTH_REQUIRED"] = "true"
os.environ["FREE_CREDITS"] = "100"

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
