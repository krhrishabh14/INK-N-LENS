import asyncio
import base64
import io
import json
import os
from pathlib import Path
import re
import wave

from dotenv import load_dotenv
import httpx
from pypdf import PdfReader
from sarvamai import SarvamAI

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

BASE_URL = "https://api.sarvam.ai"
MAX_TTS_CHARS = 490  # Safe margin under the 500-char bulbul:v4-pro limit (tags included)
MAX_TTS_SEGMENTS = 10  # Well below bulbul:v4-pro's 24-segment limit per request
MAX_TTS_CONCURRENCY = 3
MAX_STORY_INPUT_CHARS = 12000

STORY_MODES = {
    "story_and_quiz": {
        "label": "Story + Quiz",
        "style": "a vivid 150-word spoken-word story",
        "include_quiz": True,
    },
    "cinematic": {
        "label": "Cinematic + Quiz",
        "style": "a dramatic, sensory 180-word cinematic scene with crisp imagery and rhythm",
        "include_quiz": True,
    },
    "eli5": {
        "label": "Simple & Clear + Quiz",
        "style": "a warm, crystal-clear 140-word story easy enough for a 10-year-old to grasp immediately",
        "include_quiz": True,
    },
    "story_only": {
        "label": "Story Only",
        "style": "a richly crafted 220-word narrative retelling with clear pacing and memorable imagery",
        "include_quiz": False,
    },
}

LANGUAGE_NAMES = {
    "en-IN": "English",
    "hi-IN": "Hindi",
    "bn-IN": "Bengali",
    "ta-IN": "Tamil",
    "te-IN": "Telugu",
    "mr-IN": "Marathi",
    "gu-IN": "Gujarati",
    "kn-IN": "Kannada",
    "ml-IN": "Malayalam",
    "pa-IN": "Punjabi",
    "od-IN": "Odia",
    "as-IN": "Assamese",
    "ur-IN": "Urdu",
    "ne-IN": "Nepali",
    "kok-IN": "Konkani",
    "ks-IN": "Kashmiri",
    "mai-IN": "Maithili",
    "mni-IN": "Manipuri",
    "brx-IN": "Bodo",
    "doi-IN": "Dogri",
    "sa-IN": "Sanskrit",
    "sat-IN": "Santali",
    "sd-IN": "Sindhi",
}

DEFAULT_SPEAKERS = {
    "en-IN": "shubh_en_narration",
    "hi-IN": "roopa_hi_narration",
    "bn-IN": "roopa_bn_conversational",
    "ta-IN": "gokul_ta_narration",
    "te-IN": "kavitha_te_narration",
    "mr-IN": "rupali_mr_stories",
    "gu-IN": "bhavik_gu_conversation",
    "kn-IN": "chaitra_kn_narration",
    "ml-IN": "anagha_ml_companion",
    "pa-IN": "harpreet_pa_narration",
    "od-IN": "barsha_or_stories",
}


def _clean_llm_output(text: str) -> str:
  """Removes any <think>...</think> reasoning blocks if present."""
  text = re.sub(r"<think>.*?</think>", "", text, flags=re.DOTALL)
  return text.strip()


def _split_oversized_sentence(sentence: str, max_len: int) -> list[str]:
  """Splits a single overly long sentence on whitespace/punctuation without losing text."""
  if len(sentence) <= max_len:
    return [sentence]
  parts: list[str] = []
  words = sentence.split()
  cur = ""
  for word in words:
    if len(word) > max_len:
      if cur:
        parts.append(cur)
        cur = ""
      for i in range(0, len(word), max_len):
        parts.append(word[i : i + max_len])
      continue
    cand = f"{cur} {word}".strip() if cur else word
    if len(cand) <= max_len:
      cur = cand
    else:
      parts.append(cur)
      cur = word
  if cur:
    parts.append(cur)
  return parts


def _split_text_for_bulbul(
    text: str,
    max_len: int = MAX_TTS_CHARS,
    max_segments: int = MAX_TTS_SEGMENTS,
) -> list[str]:
  """
    Splits text into chunks <= max_len characters AND <= max_segments sentences,
    carrying over any active emotion tag to the next chunk and never dropping text.
    """
  raw_sentences = [
      s.strip()
      for s in re.split(r"(?<=[.!?।])\s+|\n+", text.strip())
      if s.strip()
  ]
  sentences: list[str] = []
  for s in raw_sentences:
    sentences.extend(_split_oversized_sentence(s, max_len - 16 if max_len > 32 else max_len))

  chunks: list[str] = []
  current = ""
  current_segments = 0
  active_emotion = ""

  for sentence in sentences:
    tags = re.findall(
        r"<(/?)(happy|sad|angry|fear|confused|lust|whisper|shout)>", sentence
    )
    candidate = f"{current} {sentence}".strip() if current else sentence

    if (
        current
        and len(candidate) <= max_len
        and current_segments + 1 <= max_segments
    ):
      current = candidate
      current_segments += 1
    else:
      if current:
        chunks.append(current)
      prefixed = (
          f"{active_emotion}{sentence}"
          if active_emotion and not sentence.startswith("<")
          else sentence
      )
      current = prefixed[:max_len]
      current_segments = 1

    for is_closing, tag_name in tags:
      active_emotion = "" if is_closing else f"<{tag_name}>"

  if current:
    chunks.append(current)

  return chunks


def _extract_json_object(raw: str) -> dict | None:
  """Extracts the first valid JSON object from LLM text, even with fences or prose."""
  cleaned = re.sub(
      r"^```(?:json)?\s*|\s*```$", "", raw.strip(), flags=re.IGNORECASE
  ).strip()
  candidates = [cleaned]
  start = cleaned.find("{")
  end = cleaned.rfind("}")
  if start != -1 and end > start:
    candidates.append(cleaned[start : end + 1])

  for cand in candidates:
    try:
      parsed = json.loads(cand)
      if isinstance(parsed, dict):
        return parsed
    except json.JSONDecodeError:
      continue
  return None


def _normalize_quiz(raw_quiz: object) -> list[dict]:
  """Keep only well-formed quiz cards so the frontend never hits broken options."""
  if not isinstance(raw_quiz, list):
    return []
  normalized: list[dict] = []
  for item in raw_quiz:
    if not isinstance(item, dict):
      continue
    question = str(item.get("question") or "").strip()
    options_raw = item.get("options")
    options = [str(o).strip() for o in options_raw if str(o).strip()] if isinstance(options_raw, list) else []
    answer = str(item.get("answer") or "").strip()
    explanation = str(item.get("explanation") or "").strip()
    if question and len(options) >= 2:
      if answer not in options:
        answer = options[0]
      normalized.append({
          "question": question,
          "options": options,
          "answer": answer,
          "explanation": explanation,
      })
  return normalized


def _merge_wav_bytes(wav_parts: list[bytes]) -> bytes:
  """
    Merges multiple WAV byte chunks into a single valid WAV file.
    """
  if not wav_parts:
    return b""
  if len(wav_parts) == 1:
    return wav_parts[0]

  out_buf = io.BytesIO()
  with wave.open(out_buf, "wb") as out_wav:
    for i, part in enumerate(wav_parts):
      with wave.open(io.BytesIO(part), "rb") as in_wav:
        if i == 0:
          out_wav.setparams(in_wav.getparams())
        out_wav.writeframes(in_wav.readframes(in_wav.getnframes()))
  return out_buf.getvalue()


class SarvamClient:

  def __init__(self, api_key: str | None = None):
    self.api_key = (api_key or os.getenv("SARVAM_API_KEY", "")).strip()
    if not self.api_key:
      raise ValueError("SARVAM_API_KEY is missing. Set it in your .env file.")
    self.headers = {
        "api-subscription-key": self.api_key,
        "Content-Type": "application/json",
    }
    self.sdk_client = SarvamAI(
        api_subscription_key=self.api_key,
        timeout=90,
    )
    self._http_client: httpx.AsyncClient | None = None

  def _get_http_client(self) -> httpx.AsyncClient:
    if self._http_client is None or self._http_client.is_closed:
      self._http_client = httpx.AsyncClient(
          timeout=90.0,
          limits=httpx.Limits(max_connections=16, max_keepalive_connections=8),
      )
    return self._http_client

  async def aclose(self) -> None:
    if self._http_client is not None and not self._http_client.is_closed:
      await self._http_client.aclose()
      self._http_client = None

  @staticmethod
  def _extract_pdf_sync(file_bytes: bytes) -> str:
    reader = PdfReader(io.BytesIO(file_bytes))
    pages = [page.extract_text() or "" for page in reader.pages]
    return "\n\n".join(p.strip() for p in pages if p.strip())

  async def extract_document_text(self, file_bytes: bytes, filename: str) -> str:
    """
        Extracts clean text from uploaded PDF, TXT, or MD files locally
        without blocking the event loop.
        """
    lower = (filename or "").lower()

    if lower.endswith((".txt", ".md")):
      text = file_bytes.decode("utf-8", errors="ignore").strip()
      if not text:
        raise ValueError("The uploaded text file appears to be empty.")
      return text[:MAX_STORY_INPUT_CHARS].strip()

    if lower.endswith(".pdf"):
      text = await asyncio.to_thread(self._extract_pdf_sync, file_bytes)
      if not text:
        raise ValueError(
            "Could not extract readable text from this PDF (it may be scanned)."
        )
      return text[:MAX_STORY_INPUT_CHARS].strip()

    raise ValueError(f"Unsupported file type: {filename}")

  async def reimagine_story(
      self,
      text: str,
      language_code: str = "en-IN",
      mode: str = "story_and_quiz",
  ) -> dict:
    """
        Calls Sarvam 105B to rewrite dense text into a styled story (+ optional 3 structured
        MCQ quiz cards) in the requested language. Retries once automatically on empty/invalid output.
        """
    lang_name = LANGUAGE_NAMES.get(language_code, "English")
    mode_cfg = STORY_MODES.get(mode, STORY_MODES["story_and_quiz"])
    include_quiz = mode_cfg["include_quiz"]
    clipped_text = text.strip()[:MAX_STORY_INPUT_CHARS]

    if include_quiz:
      prompt = (
          f"Rewrite the passage below as {mode_cfg['style']} in {lang_name}, "
          f"and create 3 multiple-choice active-recall quiz questions based on it in {lang_name}.\n\n"
          "Respond with ONLY valid JSON in this exact format (no Markdown code fences, no extra text):\n"
          "{\n"
          '  "story": "The vivid spoken-word story as plain text...",\n'
          '  "quiz": [\n'
          "    {\n"
          '      "question": "Question text?",\n'
          '      "options": ["Option A", "Option B", "Option C", "Option D"],\n'
          '      "answer": "Option A",\n'
          '      "explanation": "Brief 1-sentence explanation."\n'
          "    }\n"
          "  ]\n"
          "}\n\n"
          f"Passage:\n{clipped_text}"
      )
    else:
      prompt = (
          f"Rewrite the passage below as {mode_cfg['style']} in {lang_name}.\n\n"
          "Respond with ONLY valid JSON in this exact format (no Markdown code fences, no extra text):\n"
          "{\n"
          '  "story": "The crafted story as plain text (use blank lines between paragraphs)...",\n'
          '  "quiz": []\n'
          "}\n\n"
          f"Passage:\n{clipped_text}"
      )

    payload = {
        "model": "sarvam-105b",
        "messages": [{"role": "user", "content": prompt}],
        "temperature": 0.65 if mode == "cinematic" else 0.6,
        "max_tokens": 8192,
        "reasoning_effort": "low",
    }
    client = self._get_http_client()
    last_finish_reason = None
    for attempt in range(2):
      resp = await client.post(
          f"{BASE_URL}/v1/chat/completions",
          headers=self.headers,
          json=payload,
      )
      resp.raise_for_status()
      data = resp.json()
      choice = data["choices"][0]
      msg = choice["message"]
      last_finish_reason = choice.get("finish_reason")
      print(
          f"[Sarvam 105B debug] attempt={attempt + 1} lang={language_code} "
          f"mode={mode} finish_reason={last_finish_reason}"
      )

      raw = _clean_llm_output(msg.get("content") or "")
      if not raw:
        continue

      parsed = _extract_json_object(raw)
      if parsed and isinstance(parsed.get("story"), str) and parsed["story"].strip():
        return {
            "story": parsed["story"].strip(),
            "quiz": _normalize_quiz(parsed.get("quiz")) if include_quiz else [],
        }

      if attempt == 1:
        return {"story": raw, "quiz": []}

    raise ValueError(
        "Sarvam 105B returned empty final content "
        f"(finish_reason={last_finish_reason})."
    )

  def _synthesize_chunk_sync(
      self,
      chunk: str,
      language_code: str,
      speaker: str,
      pace: float,
  ) -> bytes:
    response = self.sdk_client.text_to_speech.convert(
        text=chunk,
        language_code=language_code,
        model="bulbul:v4-pro",
        speaker=speaker,
        pace=pace,
        output_audio_codec="wav",
    )
    warnings = getattr(response, "warnings", None)
    if warnings:
      req_id = getattr(response, "request_id", None)
      print(f"[Bulbul v4 Pro warning] request_id={req_id}: {warnings}")

    audio_b64 = response.audios[0]
    return base64.b64decode(audio_b64)

  async def synthesize_speech(
      self,
      text: str,
      language_code: str = "en-IN",
      speaker: str | None = None,
      pace: float = 1.0,
  ) -> bytes:
    """
        Calls Bulbul v4 Pro via the sarvamai SDK.
        Splits text over 490 chars or 10 segments, synthesizes chunks concurrently
        (bounded to MAX_TTS_CONCURRENCY), and merges WAV audio in exact order.
        """
    chunks = _split_text_for_bulbul(text)
    if not chunks:
      raise ValueError("No text provided for speech synthesis.")

    resolved_speaker = speaker or DEFAULT_SPEAKERS.get(
        language_code, "shubh_en_narration"
    )
    sem = asyncio.Semaphore(MAX_TTS_CONCURRENCY)

    async def _run(chunk: str) -> bytes:
      async with sem:
        return await asyncio.to_thread(
            self._synthesize_chunk_sync,
            chunk,
            language_code,
            resolved_speaker,
            pace,
        )

    wav_parts = await asyncio.gather(*(_run(c) for c in chunks))
    return _merge_wav_bytes(list(wav_parts))