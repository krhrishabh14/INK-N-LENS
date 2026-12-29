import os

import httpx
from fastapi import APIRouter, File, Form, HTTPException, UploadFile

from .common import auth_headers, call_sarvam

try:
    from backend.sarvam_client import DEFAULT_SPEAKERS
except ModuleNotFoundError:
    from sarvam_client import DEFAULT_SPEAKERS

router = APIRouter(prefix="/api/voice-agent", tags=["Voice Agents"])
MAX_AUDIO = 25 * 1024 * 1024


@router.post("/turn")
async def voice_agent_turn(
    audio: UploadFile = File(...),
    language_code: str = Form("hi-IN"),
):
    headers_auth = auth_headers()
    raw = await audio.read(MAX_AUDIO + 1)
    if not raw:
        raise HTTPException(400, "The recording is empty.")
    if len(raw) > MAX_AUDIO:
        raise HTTPException(413, "The recording is larger than 25 MB.")

    async with httpx.AsyncClient(timeout=60.0) as client:
        stt = await call_sarvam(
            client,
            "/speech-to-text",
            headers=headers_auth,
            data={"model": "saaras:v4", "mode": "transcribe"},
            files={"file": (audio.filename or "turn.wav", raw, audio.content_type or "audio/wav")},
        )
        transcript = (stt.get("transcript") or "").strip()
        if not transcript:
            raise HTTPException(422, "No speech was detected in the recording.")

        chat = await call_sarvam(
            client,
            "/v2/chat/completions",
            headers=headers_auth,
            json={
                "model": "sarvam-105b-conversations",
                "messages": [
                    {
                        "role": "system",
                        "content": "You are a concise voice agent for Ink n Lens. Answer in short, natural spoken sentences.",
                    },
                    {"role": "user", "content": transcript},
                ],
            },
        )
        reply_text = (chat.get("choices") or [{}])[0].get("message", {}).get("content")
        if not reply_text:
            raise HTTPException(502, "Sarvam returned an empty reply. Please try again.")

        tts = await call_sarvam(
            client,
            "/text-to-speech",
            headers=headers_auth,
            json={
                "text": reply_text[:2500],
                "language_code": language_code,
                "model": "bulbul:v4-flash",
                "speaker": DEFAULT_SPEAKERS.get(language_code, DEFAULT_SPEAKERS["en-IN"]),
            },
        )
        audios = tts.get("audios") or []

    return {
        "transcript": transcript,
        "reply_text": reply_text,
        "audio_base64": audios[0] if audios else None,
        "dashboard_agent_url": os.getenv("VITE_VOICE_AGENT_URL"),
    }
