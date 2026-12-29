from __future__ import annotations

import hashlib
import hmac
import json
import os
import sqlite3
import time
from pathlib import Path
from typing import Any, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, Field

DB_PATH = Path(os.getenv("BILLING_DB_PATH", Path(__file__).resolve().parent / "data" / "billing.db"))
RAZORPAY_KEY_ID = os.getenv("RAZORPAY_KEY_ID", "")
RAZORPAY_KEY_SECRET = os.getenv("RAZORPAY_KEY_SECRET", "")
RAZORPAY_WEBHOOK_SECRET = os.getenv("RAZORPAY_WEBHOOK_SECRET", "")

# INR packs for all-age B2C in India (credits = metered work units)
PACKS: dict[str, dict[str, Any]] = {
    "starter_49": {"amount_inr": 49, "credits": 150, "label": "Starter Pack (₹49)"},
    "reader_99": {"amount_inr": 99, "credits": 360, "label": "Reader Pack (₹99)"},
    "family_199": {"amount_inr": 199, "credits": 850, "label": "Family Pack (₹199)"},
}

# Free allowance: each account is topped back up to this once a day (UTC).
FREE_CREDITS = int(os.getenv("FREE_CREDITS", "100"))

router = APIRouter(prefix="/billing", tags=["billing"])


def _conn() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_billing_db() -> None:
    with _conn() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS wallets (
                user_id TEXT PRIMARY KEY,
                credits INTEGER NOT NULL DEFAULT 25,
                updated_at REAL NOT NULL DEFAULT (strftime('%s', 'now'))
            );
            CREATE TABLE IF NOT EXISTS refills (
                user_id TEXT NOT NULL,
                day TEXT NOT NULL,
                PRIMARY KEY (user_id, day)
            );
            CREATE TABLE IF NOT EXISTS ledger (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id TEXT NOT NULL,
                delta INTEGER NOT NULL,
                reason TEXT NOT NULL,
                idempotency_key TEXT UNIQUE,
                created_at REAL NOT NULL DEFAULT (strftime('%s', 'now'))
            );
            CREATE TABLE IF NOT EXISTS webhook_events (
                event_id TEXT PRIMARY KEY,
                received_at REAL NOT NULL DEFAULT (strftime('%s', 'now'))
            );
            """
        )


def get_user_id(request: Request) -> str:
    # Adjust this if auth.require_auth stores user info under a different attribute/dict key.
    user = getattr(request.state, "user", None)
    if isinstance(user, dict) and user.get("id"):
        return str(user["id"])
    if hasattr(user, "id") and getattr(user, "id"):
        return str(user.id)
    raise HTTPException(status_code=401, detail="Authentication required for billing.")


def _top_up(conn: sqlite3.Connection, user_id: str) -> None:
    """Create the wallet, and raise it to the free allowance once per day."""
    conn.execute("INSERT OR IGNORE INTO wallets (user_id, credits) VALUES (?, ?)", (user_id, FREE_CREDITS))
    day = time.strftime("%Y-%m-%d", time.gmtime())
    first_today = conn.execute(
        "INSERT OR IGNORE INTO refills (user_id, day) VALUES (?, ?)", (user_id, day)
    ).rowcount
    if first_today:
        conn.execute("UPDATE wallets SET credits = MAX(credits, ?) WHERE user_id = ?", (FREE_CREDITS, user_id))


def ensure_wallet(user_id: str) -> int:
    with _conn() as conn:
        _top_up(conn, user_id)
        row = conn.execute("SELECT credits FROM wallets WHERE user_id = ?", (user_id,)).fetchone()
        return int(row["credits"]) if row else 0


def reserve_credits(user_id: str, amount: int, reason: str, idempotency_key: Optional[str] = None) -> int:
    if amount <= 0:
        return ensure_wallet(user_id)
    # Keys are scoped to the user so one account cannot collide with another's.
    key = f"{user_id}:{idempotency_key}" if idempotency_key else None
    with _conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        # A repeated key must not run the paid work again for free.
        if key and conn.execute("SELECT 1 FROM ledger WHERE idempotency_key = ?", (key,)).fetchone():
            raise HTTPException(status_code=409, detail="This request was already submitted.")
        _top_up(conn, user_id)
        row = conn.execute("SELECT credits FROM wallets WHERE user_id = ?", (user_id,)).fetchone()
        balance = int(row["credits"]) if row else 0
        if balance < amount:
            raise HTTPException(
                status_code=402,
                detail={
                    "code": "INSUFFICIENT_CREDITS",
                    "required_credits": amount,
                    "balance": balance,
                    "currency": "INR",
                    "packs": PACKS,
                },
            )
        conn.execute(
            "UPDATE wallets SET credits = credits - ?, updated_at = strftime('%s', 'now') WHERE user_id = ?",
            (amount, user_id),
        )
        conn.execute(
            "INSERT INTO ledger (user_id, delta, reason, idempotency_key) VALUES (?, ?, ?, ?)",
            (user_id, -amount, reason, key),
        )
        return balance - amount


def credit_wallet(user_id: str, amount: int, reason: str, idempotency_key: Optional[str] = None) -> int:
    with _conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        if idempotency_key:
            existing = conn.execute(
                "SELECT 1 FROM ledger WHERE idempotency_key = ?", (idempotency_key,)
            ).fetchone()
            if existing:
                row = conn.execute("SELECT credits FROM wallets WHERE user_id = ?", (user_id,)).fetchone()
                return int(row["credits"]) if row else 0
        _top_up(conn, user_id)
        conn.execute(
            "UPDATE wallets SET credits = credits + ?, updated_at = strftime('%s', 'now') WHERE user_id = ?",
            (amount, user_id),
        )
        conn.execute(
            "INSERT INTO ledger (user_id, delta, reason, idempotency_key) VALUES (?, ?, ?, ?)",
            (user_id, amount, reason, idempotency_key),
        )
        row = conn.execute("SELECT credits FROM wallets WHERE user_id = ?", (user_id,)).fetchone()
        return int(row["credits"]) if row else 0


class CreateOrderRequest(BaseModel):
    pack_id: str = Field(...)


@router.get("/wallet")
async def wallet_summary(request: Request) -> dict[str, Any]:
    user_id = get_user_id(request)
    return {
        "currency": "INR",
        "credits": ensure_wallet(user_id),
        "packs": PACKS,
    }


@router.post("/razorpay/order")
async def create_razorpay_order(req: CreateOrderRequest, request: Request) -> dict[str, Any]:
    user_id = get_user_id(request)
    pack = PACKS.get(req.pack_id)
    if not pack:
        raise HTTPException(status_code=400, detail="Invalid credit pack.")
    if not RAZORPAY_KEY_ID or not RAZORPAY_KEY_SECRET:
        raise HTTPException(status_code=503, detail="Razorpay is not configured.")

    import httpx

    payload = {
        "amount": pack["amount_inr"] * 100,  # paise
        "currency": "INR",
        "receipt": f"ink_{user_id[:12]}_{uuid_suffix()}",
        "notes": {"user_id": user_id, "pack_id": req.pack_id, "credits": str(pack["credits"])},
    }
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.post(
            "https://api.razorpay.com/v1/orders",
            auth=(RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET),
            json=payload,
        )
        resp.raise_for_status()
        order = resp.json()

    return {"key_id": RAZORPAY_KEY_ID, "order": order, "pack": pack}


def uuid_suffix() -> str:
    import uuid
    return uuid.uuid4().hex[:10]


@router.post("/razorpay/webhook")
async def razorpay_webhook(
    request: Request,
    x_razorpay_signature: Optional[str] = Header(default=None),
    x_razorpay_event_id: Optional[str] = Header(default=None),
) -> dict[str, Any]:
    raw_body = await request.body()
    if not RAZORPAY_WEBHOOK_SECRET or not x_razorpay_signature:
        raise HTTPException(status_code=401, detail="Missing webhook signature.")

    expected = hmac.new(
        RAZORPAY_WEBHOOK_SECRET.encode("utf-8"),
        raw_body,
        hashlib.sha256,
    ).hexdigest()
    if not hmac.compare_digest(expected, x_razorpay_signature):
        raise HTTPException(status_code=401, detail="Invalid webhook signature.")

    event = json.loads(raw_body.decode("utf-8"))
    event_id = x_razorpay_event_id or event.get("event_id") or hashlib.sha256(raw_body).hexdigest()

    with _conn() as conn:
        inserted = conn.execute(
            "INSERT OR IGNORE INTO webhook_events (event_id) VALUES (?)",
            (event_id,),
        ).rowcount
        if inserted == 0:
            return {"status": "duplicate"}

    if event.get("event") == "payment.captured":
        notes = (
            event.get("payload", {})
            .get("payment", {})
            .get("entity", {})
            .get("notes", {})
        )
        user_id = notes.get("user_id")
        pack_id = notes.get("pack_id")
        if user_id and pack_id in PACKS:
            credits = PACKS[pack_id]["credits"]
            credit_wallet(user_id, credits, f"razorpay:{pack_id}", idempotency_key=f"rzp:{event_id}")

    return {"status": "ok"}


def require_credits(cost: int, reason: str):
    async def _dep(request: Request) -> str:
        user_id = get_user_id(request)
        idem = request.headers.get("Idempotency-Key")
        reserve_credits(user_id, cost, reason, idempotency_key=idem)
        return user_id

    return Depends(_dep)
