import httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from .common import auth_headers, call_sarvam

router = APIRouter(prefix="/api/cowork", tags=["Cowork"])


class CoworkRequest(BaseModel):
    goal: str = Field(..., min_length=1, max_length=2000)
    context: str = Field(default="", max_length=200000)


@router.post("/run")
async def cowork_run(payload: CoworkRequest):
    async with httpx.AsyncClient(timeout=90.0) as client:
        data = await call_sarvam(
            client,
            "/v2/chat/completions",
            headers=auth_headers(),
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
                    {"role": "user", "content": f"Goal: {payload.goal}\nContext:\n{payload.context[:12000]}"},
                ],
            },
        )
    content = (data.get("choices") or [{}])[0].get("message", {}).get("content")
    if not content:
        raise HTTPException(502, "Sarvam returned an empty plan. Please try again.")
    return {"cowork_raw": content}
