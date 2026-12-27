"""Sarvam suite routes. Every call goes through the official `sarvamai` SDK."""
from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor
import functools
import io
import mimetypes
import os
import zipfile
from typing import Literal, Optional

import httpx
from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sarvamai import SarvamAI
from sarvamai.core.api_error import ApiError

try:
    from backend.sarvam_client import (
        DEFAULT_SPEAKERS,
        LANGUAGE_NAMES,
        STORY_LENGTHS,
        STORY_MODES,
        _clean_llm_output,
        _merge_wav_bytes,
        _split_text_for_bulbul,
    )
except ModuleNotFoundError:
    from sarvam_client import (
        DEFAULT_SPEAKERS,
        LANGUAGE_NAMES,
        STORY_LENGTHS,
        STORY_MODES,
        _clean_llm_output,
        _merge_wav_bytes,
        _split_text_for_bulbul,
    )

router = APIRouter(prefix="/sarvam", tags=["sarvam-suite"])
MAX_UPLOAD = 25 * 1024 * 1024
MAX_BULBUL_WORKERS = 3


def _format_api_error(body: object) -> str:
    """Turn Sarvam SDK error bodies into readable messages."""
    if isinstance(body, dict):
        err = body.get("error")
        if isinstance(err, dict):
            msg = err.get("message") or err.get("detail")
            if msg:
                return str(msg)
        for key in ("detail", "message", "error"):
            val = body.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()
    text = str(body or "").strip()
    return text or "Upstream request failed."


@functools.lru_cache(maxsize=1)
def client() -> SarvamAI:
    key = os.getenv("SARVAM_API_KEY", "").strip()
    if not key:
        raise HTTPException(503, "SARVAM_API_KEY is not set on the server.")
    return SarvamAI(api_subscription_key=key, timeout=90)


def safe(fn):
    """Turn Sarvam errors into real HTTP errors instead of fake successes."""
    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except HTTPException:
            raise
        except ApiError as exc:
            raise HTTPException(exc.status_code or 502, f"Sarvam: {_format_api_error(exc.body)}") from exc
        except httpx.HTTPError as exc:
            raise HTTPException(502, f"Upstream network error: {exc}") from exc
        except Exception as exc:
            raise HTTPException(502, f"{type(exc).__name__}: {exc}") from exc
    return wrapper


def read_upload(file: UploadFile) -> tuple[str, bytes, str]:
    file.file.seek(0)
    data = file.file.read(MAX_UPLOAD + 1)
    if not data:
        raise HTTPException(400, "Uploaded file is empty.")
    if len(data) > MAX_UPLOAD:
        raise HTTPException(413, "File is larger than 25 MB.")
    name = file.filename or "upload.bin"
    ctype = (file.content_type or mimetypes.guess_type(name)[0] or "application/octet-stream")
    return name, data, ctype.split(";")[0]


@router.get("/config")
def config():
    return {
        "max_upload_mb": MAX_UPLOAD // (1024 * 1024),
        "story_languages": list(LANGUAGE_NAMES.keys()),
        "voice_languages": list(DEFAULT_SPEAKERS.keys()),
        "default_speakers": DEFAULT_SPEAKERS,
        "modes": [{"id": k, "label": v["label"]} for k, v in STORY_MODES.items()],
        "lengths": [{"id": k, "label": v["label"], "target_words": v["target_words"]} for k, v in STORY_LENGTHS.items()],
    }


def ask(model: str, messages: list[dict], v2: bool = False) -> str:
    create = client().chat.completions_v2 if v2 else client().chat.completions
    res = create(model=model, messages=messages, max_tokens=4096, reasoning_effort="low")
    text = _clean_llm_output(res.choices[0].message.content or "")
    if not text:
        raise HTTPException(502, "The model returned an empty answer. Please retry.")
    return text


# 1. Sarvam 105B -------------------------------------------------------------
class ChatIn(BaseModel):
    messages: list[dict] = Field(min_length=1)
    context: str = ""


@router.post("/chat")
@safe
def chat(body: ChatIn):
    system = "You are Ink n Lens, a warm, engaging reading companion. Give clear, well-paced answers matched to the reader's question."
    if body.context:
        system += f"\n\nThe reader is studying this passage:\n{body.context[:6000]}"
    return {"reply": ask("sarvam-105b", [{"role": "system", "content": system}, *body.messages[-10:]])}


# 2. Token Factory -----------------------------------------------------------
class TokenFactoryIn(BaseModel):
    prompt: str = Field(min_length=1)
    model: str = "gemma4"


@router.post("/token-factory/complete")
@safe
def token_factory(body: TokenFactoryIn):
    return {"model": body.model, "reply": ask(body.model, [{"role": "user", "content": body.prompt}], v2=True)}


# 3. Prism -------------------------------------------------------------------
class PrismIn(BaseModel):
    state: str = Field(min_length=1)
    question: str = Field(min_length=1)
    type: Literal["noul", "choice", "score"] = "choice"
    options: list[str] = []


@router.post("/prism")
@safe
def prism(body: PrismIn):
    q: dict = {"type": body.type, "instructions": body.question}
    if body.type == "choice":
        if len(body.options) < 2:
            raise HTTPException(400, "Choice questions need at least 2 options.")
        q["criteria"] = {o: o for o in body.options}
    elif body.type == "score":
        if not 2 <= len(body.options) <= 10:
            raise HTTPException(400, "Score questions need 2 to 10 levels, lowest first.")
        q["criteria"] = body.options
    res = client().decisions.create(model="sarvam-prism", state=body.state, questions={"q": q})
    return res.answers["q"].model_dump()


# 4. Saaras ------------------------------------------------------------------
@router.post("/saaras")
@safe
def saaras(file: UploadFile = File(...), mode: str = Form("transcribe")):
    res = client().speech_to_text.transcribe(file=read_upload(file), model="saaras:v4", mode=mode)
    return {"text": res.transcript, "language": res.language_code}


# 5. Bulbul ------------------------------------------------------------------
class SpeakIn(BaseModel):
    text: str = Field(min_length=1, max_length=2500)
    language: str = "en-IN"
    speaker: Optional[str] = None
    pace: float = Field(default=1.0, ge=0.5, le=2.0)


@router.post("/bulbul")
@safe
def bulbul(body: SpeakIn):
    if body.language not in DEFAULT_SPEAKERS:
        supported = ", ".join(sorted(DEFAULT_SPEAKERS.keys()))
        raise HTTPException(
            400,
            f"Bulbul TTS is not supported for '{body.language}'. Supported languages: {supported}",
        )
    speaker = body.speaker or DEFAULT_SPEAKERS[body.language]
    text_chunks = _split_text_for_bulbul(body.text)
    if not text_chunks:
        raise HTTPException(400, "No text provided for speech synthesis.")

    def _synth(chunk: str) -> bytes:
        res = client().text_to_speech.convert(
            text=chunk,
            language_code=body.language,
            model="bulbul:v4-flash",
            speaker=speaker,
            pace=body.pace,
            output_audio_codec="wav",
        )
        return base64.b64decode(res.audios[0])

    if len(text_chunks) == 1:
        parts = [_synth(text_chunks[0])]
    else:
        with ThreadPoolExecutor(max_workers=min(MAX_BULBUL_WORKERS, len(text_chunks))) as pool:
            parts = list(pool.map(_synth, text_chunks))

    return {
        "audio": base64.b64encode(_merge_wav_bytes(parts)).decode(),
        "speaker": speaker,
        "language": body.language,
        "pace": body.pace,
        "chunks": len(parts),
    }


# 6. Dictate -----------------------------------------------------------------
@router.post("/dictate")
@safe
def dictate(file: UploadFile = File(...), language: str = Form("auto")):
    res = client().dictate.transcribe(file=read_upload(file), language_code=language)
    return {"text": res.text, "raw": res.transcript, "degraded": res.degraded}


# 7. Mayura / Sarvam Translate -----------------------------------------------
class TextIn(BaseModel):
    text: str = Field(min_length=1, max_length=10000)
    source: str = "en-IN"
    target: str = "hi-IN"


def chunks(text: str, size: int = 1900) -> list[str]:
    """Split text into <= size chunks while preserving paragraph breaks."""
    paragraphs = text.split("\n\n")
    out: list[str] = []
    cur = ""
    for para in paragraphs:
        para = para.strip()
        if not para:
            continue
        candidate = f"{cur}\n\n{para}" if cur else para
        if len(candidate) <= size:
            cur = candidate
            continue
        if cur:
            out.append(cur)
            cur = ""
        if len(para) <= size:
            cur = para
            continue
        for word in para.split(" "):
            if len(word) > size:
                if cur:
                    out.append(cur)
                    cur = ""
                for i in range(0, len(word), size):
                    out.append(word[i : i + size])
                continue
            wcand = f"{cur} {word}" if cur else word
            if len(wcand) <= size:
                cur = wcand
            else:
                out.append(cur)
                cur = word
    if cur:
        out.append(cur)
    return out


@router.post("/translate")
@safe
def translate(body: TextIn):
    parts = [
        client().text.translate(
            input=c, source_language_code=body.source, target_language_code=body.target,
            model="sarvam-translate:v1",
        ).translated_text
        for c in chunks(body.text)
    ]
    return {"text": "\n\n".join(parts)}


@router.post("/transliterate")
@safe
def transliterate(body: TextIn):
    res = client().text.transliterate(
        input=body.text[:1000], source_language_code=body.source, target_language_code=body.target
    )
    return {"text": res.transliterated_text}


@router.post("/detect")
@safe
def detect(body: TextIn):
    res = client().text.identify_language(input=body.text[:1000])
    return {"language": res.language_code, "script": res.script_code}


# 8. Document AI (asynchronous: start, then poll) ----------------------------
@router.post("/documents")
@safe
def document_start(file: UploadFile = File(...), language: str = Form("en-IN")):
    job = client().doc_ai.parse(
        file=[read_upload(file)], language=language,
        request_options={"additional_body_parameters": {"output_format": "md"}},
    )
    return {"job_id": job.job_id}


@router.get("/documents/{job_id}")
@safe
def document_status(job_id: str):
    status = client().doc_ai.get_status(job_id=job_id).status.lower()
    if status not in {"completed", "partially_completed"}:
        return {"status": status, "done": status in {"failed", "rejected"}}
    link = client().doc_ai.get_download_url(job_id=job_id)
    raw = httpx.get(link.url, headers=getattr(link, "headers", None) or {}, timeout=60)
    raw.raise_for_status()
    with zipfile.ZipFile(io.BytesIO(raw.content)) as zf:
        pages = [zf.read(n).decode("utf-8", "ignore") for n in sorted(zf.namelist()) if n.endswith(".md")]
    if not pages:
        raise HTTPException(502, "The job finished but its download had no Markdown file.")
    return {"status": status, "done": True, "text": "\n\n".join(pages)}


# 9. Voice Agents: a talk loop built from Saaras + 105B + Bulbul (front end) --

# 10. Content Studio ---------------------------------------------------------
@router.post("/dubbing")
@safe
def dubbing_start(file: UploadFile = File(...), source: str = Form("en-IN"), target: str = Form("hi-IN")):
    name, data, ctype = read_upload(file)
    job = client().dubbing.create(
        source_language_code=source, target_language_codes=[target],
        export_options=["audio"], voice_cloning=True, num_speakers=1, job_name=name,
    ).data
    client().dubbing.upload(job.upload_url, io.BytesIO(data), content_type=ctype)
    try:
        client().dubbing.start(job_id=job.job_id)
    except ApiError:
        raise
    except Exception:
        pass  # known SDK quirk: start() can fail to parse a successful response
    return {"job_id": job.job_id}


@router.get("/dubbing/{job_id}")
@safe
def dubbing_status(job_id: str):
    live = client().dubbing.get_live_status(job_id=job_id).data
    status = str(getattr(live.status, "value", live.status))
    if status == "failed":
        return {"status": status, "done": True, "error": live.error_message}
    if status not in {"completed", "partial_failure"}:
        return {"status": status, "done": status == "deleted"}
    exports = client().dubbing.get_export_status(job_id=job_id, limit=100).data.exports
    states = [str(getattr(e.status, "value", e.status)) for e in exports]
    for item, state in zip(exports, states):
        if state == "completed":
            return {"status": status, "done": True, "url": item.download_url}
    failed = bool(states) and all(state == "failed" for state in states)
    return {"status": "rendering export", "done": failed, "error": "Export failed." if failed else None}


@router.post("/clone")
@safe
def clone_voice(
    file: UploadFile = File(...), text: str = Form(...),
    language: str = Form("en-IN"), consent: bool = Form(False),
):
    if not consent:
        raise HTTPException(400, "Confirm you have permission to clone this voice.")
    res = client().voice_cloning.convert(
        text=text[:1000], ref_audio=read_upload(file), language_code=language, output_audio_codec="wav"
    )
    return {"audio": getattr(res, "audio_b64", None) or res.audio}

# 11. Cowork: no call from this app; the front end writes a task brief to paste in.
