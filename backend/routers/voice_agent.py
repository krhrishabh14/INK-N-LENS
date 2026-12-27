import os
import httpx
from fastapi import APIRouter, File, Form, UploadFile

router = APIRouter(prefix="/api/voice-agent", tags=["Voice Agents"])
SARVAM_KEY = os.environ["SARVAM_API_KEY"]
BASE_URL = "https://api.sarvam.ai"


@router.post("/turn")
async def voice_agent_turn(
    audio: UploadFile = File(...),
    language_code: str = Form("hi-IN"),
):
    headers_auth = {"api-subscription-key": SARVAM_KEY}

    async with httpx.AsyncClient(timeout=60.0) as client:
        stt_resp = await client.post(
            f"{BASE_URL}/speech-to-text",
            headers=headers_auth,
            data={"model": "saaras:v4", "mode": "transcribe"},
            files={"file": (audio.filename or "turn.wav", await audio.read(), audio.content_type or "audio/wav")},
        )
        stt_resp.raise_for_status()
        transcript = stt_resp.json().get("transcript", "")

        chat_resp = await client.post(
            f"{BASE_URL}/v2/chat/completions",
            headers={**headers_auth, "Content-Type": "application/json"},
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
        chat_resp.raise_for_status()
        reply_text = chat_resp.json()["choices"][0]["message"]["content"]

        tts_resp = await client.post(
            f"{BASE_URL}/text-to-speech",
            headers={**headers_auth, "Content-Type": "application/json"},
            json={
                "text": reply_text,
                "language_code": language_code,
                "model": "bulbul:v4-flash",
                "speaker": "simran_en_customer",
            },
        )
        tts_resp.raise_for_status()
        audios = tts_resp.json().get("audios", [])

    return {
        "transcript": transcript,
        "reply_text": reply_text,
        "audio_base64": audios[0] if audios else None,
        "dashboard_agent_url": os.getenv("VITE_VOICE_AGENT_URL"),
    }
