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
OPENLIBRARY_BASE = "https://openlibrary.org"
OPENLIBRARY_COVERS = "https://covers.openlibrary.org/b/id"

STORY_LENGTHS = {
    "short": {
        "label": "Short (~300w)",
        "target_words": 300,
        "min_words": 190,
        "paragraphs": "3 to 4 flowing paragraphs",
    },
    "medium": {
        "label": "Medium (~550w)",
        "target_words": 550,
        "min_words": 340,
        "paragraphs": "5 to 7 vivid paragraphs",
    },
    "long": {
        "label": "Long (~900w)",
        "target_words": 900,
        "min_words": 560,
        "paragraphs": "7 to 10 immersive paragraphs",
    },
    "epic": {
        "label": "Epic (~2000-2500w)",
        "target_words": 2250,
        "min_words": 2000,
        "paragraphs": "18 to 24 richly paced paragraphs, never more than 2500 words in total",
    },
}

STORY_MODES = {
    "story_and_quiz": {
        "label": "Story + Quiz",
        "style": "a vivid, richly detailed spoken-word story with sensory imagery, emotional beats, and natural pacing",
        "include_quiz": True,
    },
    "cinematic": {
        "label": "Cinematic + Quiz",
        "style": "a dramatic, atmospheric cinematic retelling with strong scene-setting, dialogue moments, and vivid rhythm",
        "include_quiz": True,
    },
    "eli5": {
        "label": "Simple & Clear + Quiz",
        "style": "a warm, engaging, crystal-clear story easy enough for a 10-year-old to love while still feeling complete and memorable",
        "include_quiz": True,
    },
    "story_only": {
        "label": "Story Only",
        "style": "a richly crafted, uninterrupted narrative retelling with clear arc, atmosphere, and a resonant ending",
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
      parsed = json.loads(cand, strict=False)  # LLMs often emit raw newlines
      if isinstance(parsed, dict):
        return parsed
    except json.JSONDecodeError:
      continue
  return None


def _salvage_story(raw: str) -> str:
  """Recovers the story text from malformed or truncated model output."""
  match = re.search(r'"story"\s*:\s*"((?:\\.|[^"\\])*)', raw, flags=re.DOTALL)
  if match:
    try:
      return json.loads(f'"{match.group(1)}"', strict=False).strip()
    except json.JSONDecodeError:
      return ""
  # Plain prose is usable as a story; broken JSON is not.
  return "" if raw.lstrip().startswith(("{", "[", "```")) else raw.strip()


def _resolve_answer(answer: str, options: list[str]) -> str | None:
  """Maps answers like "b", "B)", "Option B" or "B. Paris" to the option text."""
  folded = answer.strip().casefold()
  for option in options:
    if option.casefold() == folded:
      return option
  match = re.match(r"^(?:option\s+)?([a-f])(?:[).:\]]|\s*$)", folded)
  if match:
    index = ord(match.group(1)) - ord("a")
    if index < len(options):
      return options[index]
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
    resolved = _resolve_answer(answer, options)
    # Drop cards with no identifiable answer rather than guessing a wrong one.
    if question and len(options) >= 2 and resolved:
      answer = resolved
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
      try:
        text = await asyncio.to_thread(self._extract_pdf_sync, file_bytes)
      except Exception as exc:
        raise ValueError(
            "Could not read this PDF. It may be corrupted or password-protected."
        ) from exc
      if not text:
        raise ValueError(
            "Could not extract readable text from this PDF (it appears to be scanned). "
            "Use the Document AI tile on the right to OCR it with Sarvam Vision."
        )
      return text[:MAX_STORY_INPUT_CHARS].strip()

    raise ValueError(f"Unsupported file type: {filename}")

  async def fetch_book_results(self, query: str, limit: int = 6) -> list[dict]:
    """Searches Open Library for matching books with cover art and metadata."""
    q = query.strip()
    if not q:
      return []
    client = self._get_http_client()
    params = {
        "q": q,
        "limit": max(1, min(limit, 12)),
        "fields": "key,title,author_name,first_publish_year,cover_i,subject,first_sentence,edition_count",
    }
    resp = await client.get(
        f"{OPENLIBRARY_BASE}/search.json",
        params=params,
        headers={"User-Agent": "InkNLens/1.2 (Sarvam Hackathon)"},
        timeout=8.0,
    )
    resp.raise_for_status()
    docs = resp.json().get("docs") or []
    results: list[dict] = []
    for doc in docs:
      title = str(doc.get("title") or "").strip()
      if not title:
        continue
      authors = doc.get("author_name") or []
      author = ", ".join(str(a).strip() for a in authors[:2] if a) or "Unknown Author"
      cover_id = doc.get("cover_i")
      subjects = [str(s).strip() for s in (doc.get("subject") or [])[:4] if s]
      first_sent = doc.get("first_sentence")
      if isinstance(first_sent, list):
        snippet = str(first_sent[0]).strip() if first_sent else ""
      elif isinstance(first_sent, dict):
        snippet = str(first_sent.get("value") or "").strip()
      else:
        snippet = str(first_sent or "").strip()
      results.append({
          "id": str(doc.get("key") or f"title:{title}"),
          "title": title,
          "author": author,
          "year": doc.get("first_publish_year"),
          "cover_url": f"{OPENLIBRARY_COVERS}/{cover_id}-M.jpg" if cover_id else None,
          "subjects": subjects,
          "snippet": snippet[:240],
          "source": "openlibrary",
      })
    return results

  async def fetch_book_description(self, book_key: str | None) -> str:
    """Optionally fetches a book's synopsis from Open Library to ground story generation."""
    if not book_key or not book_key.startswith("/works/"):
      return ""
    try:
      client = self._get_http_client()
      resp = await client.get(
          f"{OPENLIBRARY_BASE}{book_key}.json",
          headers={"User-Agent": "InkNLens/1.2 (Sarvam Hackathon)"},
          timeout=6.0,
      )
      if resp.status_code != 200:
        return ""
      data = resp.json()
      desc = data.get("description")
      if isinstance(desc, dict):
        desc = desc.get("value")
      text = str(desc or "").strip()
      return text[:2000]
    except Exception:
      return ""

  async def _call_sarvam_json(
      self,
      prompt: str,
      temperature: float = 0.7,
      debug_tag: str = "story",
      min_story_words: int = 0,
  ) -> dict:
    """Calls Sarvam 105B expecting a JSON object with a non-empty 'story' field."""
    client = self._get_http_client()
    last_finish_reason = None
    best_parsed: dict | None = None
    best_word_count = -1

    for attempt in range(2):
      user_prompt = prompt
      if attempt == 1 and best_parsed is not None and min_story_words > 0:
        user_prompt = (
            f"{prompt}\n\n"
            f"IMPORTANT: Your previous draft was too short ({best_word_count} words). "
            f"Write a much fuller, richer story of AT LEAST {min_story_words} words, "
            "developing scenes, atmosphere, character feelings, dialogue, and ending thoroughly."
        )
      payload = {
          "model": "sarvam-105b",
          "messages": [{"role": "user", "content": user_prompt}],
          "temperature": temperature,
          "max_tokens": 8192,
          # null disables reasoning. Reasoning tokens count against the output
          # limit and can use all of it, leaving no story (finish_reason=length).
          "reasoning_effort": None,
      }
      resp = await client.post(
          f"{BASE_URL}/v1/chat/completions",
          headers=self.headers,
          json=payload,
          # Epic stories take far longer to write than the default 90 s allows.
          timeout=240.0 if min_story_words >= 2000 else 90.0,
      )
      resp.raise_for_status()
      data = resp.json()
      choice = data["choices"][0]
      msg = choice["message"]
      last_finish_reason = choice.get("finish_reason")

      raw = _clean_llm_output(msg.get("content") or "")
      if not raw:
        print(f"[Sarvam 105B debug] {debug_tag} attempt={attempt + 1} empty finish_reason={last_finish_reason}")
        continue

      parsed = _extract_json_object(raw)
      if parsed and isinstance(parsed.get("story"), str) and parsed["story"].strip():
        word_count = len(parsed["story"].split())
        print(
            f"[Sarvam 105B debug] {debug_tag} attempt={attempt + 1} "
            f"words={word_count} finish_reason={last_finish_reason}"
        )
        if word_count > best_word_count:
          best_parsed = parsed
          best_word_count = word_count
        if min_story_words <= 0 or word_count >= min_story_words:
          return parsed
        continue

      if attempt == 1 and best_parsed is None:
        story = _salvage_story(raw)
        if story:
          return {"story": story, "quiz": []}

    if best_parsed is not None:
      return best_parsed

    raise ValueError(
        "Sarvam 105B returned no usable story "
        f"(finish_reason={last_finish_reason})."
    )

  async def reimagine_story(
      self,
      text: str,
      language_code: str = "en-IN",
      mode: str = "story_and_quiz",
      length: str = "medium",
  ) -> dict:
    """
        Calls Sarvam 105B to rewrite dense text into a rich, full-length styled story
        (+ optional 3 structured MCQ quiz cards) in the requested language.
        """
    lang_name = LANGUAGE_NAMES.get(language_code, "English")
    mode_cfg = STORY_MODES.get(mode, STORY_MODES["story_and_quiz"])
    len_cfg = STORY_LENGTHS.get(length, STORY_LENGTHS["medium"])
    include_quiz = mode_cfg["include_quiz"]
    clipped_text = text.strip()[:MAX_STORY_INPUT_CHARS]

    length_rules = (
        f"Target length: approximately {len_cfg['target_words']} words "
        f"(at least {len_cfg['min_words']} words, structured across {len_cfg['paragraphs']}). "
        "Do NOT summarize briefly—fully unfold scenes, setting, conflict, emotional texture, "
        "and a satisfying closing beat. Separate paragraphs with blank lines (\\n\\n)."
    )
    language_rules = (
        "For Hindi, write fluent text in Devanagari with standard spaces between every word. "
        "Keep the story, title, tagline, takeaways, and quiz content in Devanagari; do not mix "
        "in Latin-script words, and transliterate proper names into Devanagari."
        if language_code == "hi-IN"
        else ""
    )

    if include_quiz:
      prompt = (
          f"Rewrite and expand the passage below into {mode_cfg['style']} in {lang_name}.\n"
          f"{length_rules}\n{language_rules}\n"
          f"Also create 3 multiple-choice active-recall quiz questions based on the story in {lang_name}. "
          "Keep questions independent: no question, answer, or explanation may reveal another "
          "question's answer; avoid self-answering questions and use plausible distractors.\n\n"
          "Respond with ONLY valid JSON in this exact format (no Markdown code fences, no extra text):\n"
          "{\n"
          '  "story": "Paragraph 1...\\n\\nParagraph 2...\\n\\nParagraph 3...",\n'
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
          f"Rewrite and expand the passage below into {mode_cfg['style']} in {lang_name}.\n"
          f"{length_rules}\n{language_rules}\n\n"
          "Respond with ONLY valid JSON in this exact format (no Markdown code fences, no extra text):\n"
          "{\n"
          '  "story": "Paragraph 1...\\n\\nParagraph 2...\\n\\nParagraph 3...",\n'
          '  "quiz": []\n'
          "}\n\n"
          f"Passage:\n{clipped_text}"
      )

    parsed = await self._call_sarvam_json(
        prompt,
        temperature=0.72 if mode == "cinematic" else 0.68,
        debug_tag=f"lang={language_code} mode={mode} len={length}",
        min_story_words=len_cfg["min_words"],
    )
    return {
        "story": str(parsed.get("story") or "").strip(),
        "quiz": _normalize_quiz(parsed.get("quiz")) if include_quiz else [],
    }

  async def generate_book_audio_story(
      self,
      title: str,
      author: str = "",
      language_code: str = "en-IN",
      length: str = "medium",
      style: str = "cinematic",
      book_key: str | None = None,
      chapter_hint: str = "",
  ) -> dict:
    """
        Crafts an original, engaging spoken-word audio story retelling of a book
        searched by name, optionally grounded with Open Library metadata.
        """
    lang_name = LANGUAGE_NAMES.get(language_code, "English")
    mode_cfg = STORY_MODES.get(style, STORY_MODES["cinematic"])
    len_cfg = STORY_LENGTHS.get(length, STORY_LENGTHS["medium"])
    language_rules = (
        "For Hindi, write fluent text in Devanagari with standard spaces between every word. "
        "Keep the story, title, tagline, takeaways, and quiz content in Devanagari; do not mix "
        "in Latin-script words, and transliterate proper names into Devanagari."
        if language_code == "hi-IN"
        else ""
    )
    synopsis = await self.fetch_book_description(book_key)
    author_line = f" by {author.strip()}" if author.strip() else ""
    focus_line = f"\nFocus especially on: {chapter_hint.strip()}" if chapter_hint.strip() else ""
    context_block = f"\nReference synopsis (for factual grounding):\n{synopsis}\n" if synopsis else ""

    prompt = (
        f"You are a master audiobook storyteller. Craft an original, engaging spoken-word "
        f"audio story retelling of the book \"{title.strip()}\"{author_line} in {lang_name}.\n"
        f"Style: {mode_cfg['style']}.\n"
        f"Target length: approximately {len_cfg['target_words']} words "
        f"(at least {len_cfg['min_words']} words across {len_cfg['paragraphs']}).\n"
        "Rules:\n"
        f"{language_rules}\n"
        "Keep the 3 quiz questions independent: no question, answer, or explanation may reveal "
        "another question's answer; avoid self-answering questions and use plausible distractors.\n"
        "Spell chapter correctly in the title and story.\n"
        "- Write specifically to be HEARD aloud: smooth sentences, vivid sensory openings, "
        "natural dramatic pauses, and compelling storytelling momentum.\n"
        "- Capture the real spirit, characters, central arc, and key ideas of the book in original prose "
        "(do not quote verbatim copyrighted passages or fabricate unrelated plots).\n"
        "- If the book is non-fiction, weave its core ideas into a gripping narrative journey with concrete examples.\n"
        "- Separate paragraphs with blank lines (\\n\\n). No markdown headings or bullet symbols inside \"story\".\n"
        f"{focus_line}{context_block}\n"
        "Respond with ONLY valid JSON in this exact format (no Markdown code fences, no extra text):\n"
        "{\n"
        '  "chapter_title": "An evocative title for this audio retelling",\n'
        '  "tagline": "A crisp 1-sentence teaser line",\n'
        '  "story": "Paragraph 1...\\n\\nParagraph 2...\\n\\nParagraph 3...",\n'
        '  "key_takeaways": ["Takeaway 1", "Takeaway 2", "Takeaway 3"],\n'
        '  "quiz": [\n'
        "    {\n"
        '      "question": "Question text?",\n'
        '      "options": ["Option A", "Option B", "Option C", "Option D"],\n'
        '      "answer": "Option A",\n'
        '      "explanation": "Brief 1-sentence explanation."\n'
        "    }\n"
        "  ]\n"
        "}"
    )

    parsed = await self._call_sarvam_json(
        prompt,
        temperature=0.72,
        debug_tag=f"book='{title[:30]}' lang={language_code} len={length}",
        min_story_words=len_cfg["min_words"],
    )
    raw_takeaways = parsed.get("key_takeaways")
    takeaways = (
        [str(t).strip() for t in raw_takeaways if str(t).strip()][:5]
        if isinstance(raw_takeaways, list)
        else []
    )
    chapter_title = str(parsed.get("chapter_title") or title.strip()).strip()
    chapter_title = re.sub(r"\bchatper\b", "chapter", chapter_title, flags=re.IGNORECASE)
    return {
        "title": title.strip(),
        "author": author.strip() or "Unknown Author",
        "chapter_title": chapter_title,
        "tagline": str(parsed.get("tagline") or "").strip(),
        "story": str(parsed.get("story") or "").strip(),
        "key_takeaways": takeaways,
        "quiz": _normalize_quiz(parsed.get("quiz")),
        "length": length if length in STORY_LENGTHS else "medium",
        "style": style if style in STORY_MODES else "cinematic",
        "language": language_code,
    }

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
