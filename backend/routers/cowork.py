import os
import httpx
from fastapi import APIRouter

router = APIRouter(prefix="/api/cowork", tags=["Cowork"])
SARVAM_KEY = os.environ["SARVAM_API_KEY"]


@router.post("/run")
async def cowork_run(payload: dict):
    goal = payload["goal"]
    context = payload.get("context", "")

    async with httpx.AsyncClient(timeout=60.0) as client:
        resp = await client.post(
            "https://api.sarvam.ai/v2/chat/completions",
            headers={
                "api-subscription-key": SARVAM_KEY,
                "Content-Type": "application/json",
            },
            json={
                "model": "sarvam-105b-conversations",
                "response_format": {"type": "json_object"},
                "messages": [
                    {
                        "role": "system",
                        "content": (
                            "You are Cowork inside Ink n Lens. Return valid JSON with keys: "
                            "summary, steps (array of strings), deliverable_markdown, suggested_sarvam_tool."
                        ),
                    },
                    {"role": "user", "content": f"Goal: {goal}\nContext:\n{context}"},
                ],
            },
        )
        resp.raise_for_status()
        content = resp.json()["choices"][0]["message"]["content"]

    return {"cowork_raw": content}
