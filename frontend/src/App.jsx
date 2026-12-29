import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Scene3D from "./Scene3D.jsx";
import {
  API_BASE,
  api,
  checkHealth,
  countWords,
  downloadText,
  form,
  loadStorage,
  saveStorage,
  plainText,
} from "./api.js";
import BookAudio from "./BookAudio.jsx";
import Plans from "./Plans.jsx";
import { SAMPLE_PAGE, SAMPLE_RESULT } from "./demoData.js";
import { Icon } from "./icons.jsx";
import { TOOLS } from "./tools.jsx";
import { PanelIcon, ProfileMenu, SARVAM_PRODUCT_DETAILS, Sidebar } from "./Shell.jsx";
import {
  CopyButton,
  Mp3Button,
  defaultVoiceFor,
  DropZone,
  ErrorAlert,
  getVoicesFor,
  hasVoiceSupport,
  INDIAN_LANG_GROUPS,
  RangeSlider,
  Quiz,
  Run,
  Select,
  SlidingTabs,
  STORY_LENGTHS,
  STORY_MODES,
  Toast,
} from "./ui.jsx";

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_UNDO_HISTORY = 10;
const SIDEBAR_BREAKPOINT = 960;

const PAGE_STORAGE_KEY = "ink-n-lens-page-draft";
const RECENT_STORAGE_KEY = "ink-n-lens-recent-stories";
const SIDEBAR_STORAGE_KEY = "ink-n-lens-sidebar";
const THEME_STORAGE_KEY = "ink-n-lens-theme";

const STORY_MODE_LABELS = Object.fromEntries(STORY_MODES);
const TOOL_IDS = new Set(TOOLS.map(([id]) => id));

const SAMPLES = [
  {
    label: "Lost City of Time",
    text: "Lost City of Time: A rogue archaeologist discovers a forgotten map to a city that exists outside time. But to unlock its secrets and locate the treasure buried within, they must face a brutal international syndicate and an ancient curse.",
  },
  {
    label: "Reason's Lamp",
    text: "It is not vanity, but a deep conviction born of observation and study, that makes me refuse to bend to blind faith. A man who tries to think for himself must question every inherited dogma before accepting it as truth. Reason is our sharpest lamp in the dark—not because it answers every mystery at once, but because it refuses to trade honesty for comfort.",
  },
  {
    label: "Monsoon Letters",
    text: "Every July, before the first rain hits the tiled roofs of Kochi, Meera finds an unstamped envelope tucked inside the brass mailbox. Each letter describes a place she has never visited—yet remembers vividly in her dreams.",
  },
];

const ROTATING_LANGUAGES = [
  ["English", "en"],
  ["हिन्दी", "hi"],
  ["বাংলা", "bn"],
  ["தமிழ்", "ta"],
  ["తెలుగు", "te"],
  ["मराठी", "mr"],
  ["ગુજરાતી", "gu"],
  ["ಕನ್ನಡ", "kn"],
  ["മലയാളം", "ml"],
  ["ਪੰਜਾਬੀ", "pa"],
  ["ଓଡ଼ିଆ", "or"],
];

const SARVAM_ALL_PRODUCTS = TOOLS.map(([id, name, blurb]) => ({
  id,
  name: SARVAM_PRODUCT_DETAILS[id]?.name || name,
  detail: SARVAM_PRODUCT_DETAILS[id]?.detail || blurb,
}));

function uniqueRecentStories(entries) {
  if (!Array.isArray(entries)) return [];
  const seen = new Set();
  return entries
    .filter((entry) => {
      if (!entry || typeof entry.story !== "string") return false;
      const key = entry.story.trim().replace(/\s+/g, " ").toLocaleLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 5);
}

function useLatestTask() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const controllerRef = useRef(null);

  useEffect(() => () => {
    controllerRef.current?.abort();
    controllerRef.current = null;
  }, []);

  const cancel = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setBusy(false);
  }, []);

  const run = useCallback(async (fn) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setBusy(true);
    setError("");
    try {
      return await fn(controller);
    } catch (err) {
      if (controllerRef.current === controller && !controller.signal.aborted) {
        setError(err?.message || "Something went wrong.");
      }
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        setBusy(false);
      }
    }
  }, []);

  return { busy, error, setError, clearError: () => setError(""), run, cancel };
}

function validAudioUrl(value) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    ["undefined", "null"].includes(value.trim().toLowerCase())
  ) {
    return "";
  }
  try {
    const url = new URL(value.trim(), API_BASE);
    if (!["http:", "https:"].includes(url.protocol) || /(^|\/)undefined(?:\/|$)/i.test(url.pathname)) {
      return "";
    }
    return url.toString();
  } catch {
    return "";
  }
}

function NarrationPlayer({ url, filename }) {
  const audioRef = useRef(null);
  const [audioState, setAudioState] = useState("idle");

  const classifyAudioError = (error) => {
    if (error?.name === "NotAllowedError") return "autoplay-blocked";
    const code = audioRef.current?.error?.code;
    if (code === 3 || error?.name === "EncodingError") return "decode-error";
    if ([2, 4].includes(code) || ["NetworkError", "NotSupportedError"].includes(error?.name)) {
      return "media-error";
    }
    return "playback-error";
  };

  useEffect(() => {
    setAudioState(url ? "loading" : "idle");
  }, [url]);

  if (!url) return null;

  const retry = () => {
    const audio = audioRef.current;
    if (!audio) return;
    setAudioState("loading");
    audio.load();
    audio.play()?.catch((err) => {
      if (err?.name !== "AbortError") setAudioState(classifyAudioError(err));
    });
  };

  const messages = {
    idle: "",
    loading: "Loading audio…",
    buffering: "Buffering audio…",
    playing: "Playing audio.",
    ready: "Audio ready — press Play.",
    finished: "Playback finished.",
    "autoplay-blocked": "Browser blocked playback. Press Play or retry.",
    "decode-error": "Could not decode audio. Retry loading.",
    "media-error": "Could not load audio. Check connection and retry.",
    "playback-error": "Playback failed. Retry.",
  };

  const canRetry = [
    "autoplay-blocked",
    "decode-error",
    "media-error",
    "playback-error",
  ].includes(audioState);

  return (
    <div className="player-card wide">
      <audio
        ref={audioRef}
        controls
        preload="metadata"
        src={url}
        aria-label="Story narration audio"
        onLoadStart={() => setAudioState("loading")}
        onWaiting={() => setAudioState("buffering")}
        onStalled={() => setAudioState("buffering")}
        onCanPlay={() => setAudioState((s) => (s === "playing" ? s : "ready"))}
        onPlaying={() => setAudioState("playing")}
        onPause={(e) => {
          if (!e.currentTarget.ended && !e.currentTarget.error) setAudioState("ready");
        }}
        onEnded={() => setAudioState("finished")}
        onError={(e) => setAudioState(e.currentTarget.error?.code === 3 ? "decode-error" : "media-error")}
      />
      <Mp3Button key={url} src={url} filename={filename} />
      <span className="note" role="status" aria-live="polite">
        {messages[audioState]}
      </span>
      {canRetry && (
        <button type="button" className="chip" onClick={retry}>
          <Icon name="volume" size={14} />
          <span>Retry audio</span>
        </button>
      )}
    </div>
  );
}

function Story({ page, setPageWithUndo, canUndo, onUndo, notify, isGuest, onRequireAuth }) {
  const [language, setLanguage] = useState("en-IN");
  const [mode, setMode] = useState("story_and_quiz");
  const [length, setLength] = useState("medium");
  const [file, setFile] = useState(null);
  const [fileError, setFileError] = useState("");
  const [result, setResult] = useState(null);
  const [resultLang, setResultLang] = useState("en-IN");
  const [resultMode, setResultMode] = useState("story_and_quiz");
  const [resultKey, setResultKey] = useState(0);
  const [narrationUrl, setNarrationUrl] = useState("");
  const [speaker, setSpeaker] = useState(() => defaultVoiceFor("en-IN"));
  const [pace, setPace] = useState(1.0);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [recent, setRecent] = useState(() => uniqueRecentStories(loadStorage(RECENT_STORAGE_KEY, [])));

  const task = useLatestTask();
  const narrateTask = useLatestTask();

  const handleFileSelection = (nextFile) => {
    if (!nextFile) {
      setFile(null);
      setFileError("");
      return;
    }
    if (isGuest && onRequireAuth?.("upload files")) {
      return;
    }
    if (nextFile.size > MAX_UPLOAD_BYTES) {
      setFileError(`${nextFile.name} exceeds the 25 MB upload limit. Choose a smaller file.`);
      return;
    }
    setFileError("");
    setFile(nextFile);
  };

  const words = useMemo(() => countWords(page), [page]);
  const readMins = Math.max(1, Math.ceil(words / 200));
  const storyWords = useMemo(() => countWords(result?.story || ""), [result?.story]);
  const storyListenMins = Math.max(1, Math.round(storyWords / 145));

  const currentStoryRef = useRef({ result, resultLang, resultKey, speaker, pace });
  currentStoryRef.current = { result, resultLang, resultKey, speaker, pace };

  const currentInputsRef = useRef({ page, file, language, mode, length });
  currentInputsRef.current = { page, file, language, mode, length };

  const voiceDrawerOpen = voiceOpen && hasVoiceSupport(resultLang);
  const paragraphs = useMemo(
    () => plainText(result?.story).split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean),
    [result?.story]
  );
  const hasLatinDropCap = /^[A-Za-z]/.test(paragraphs[0] || "");

  useEffect(() => {
    setSpeaker(defaultVoiceFor(resultLang));
  }, [resultLang]);

  const saveRecent = useCallback((entry) => {
    setRecent((prev) => {
      const next = uniqueRecentStories([entry, ...prev]);
      saveStorage(RECENT_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const generate = async (controller) => {
    if (isGuest && onRequireAuth?.("generate live stories")) return;

    const inputs = { page, file, language, mode, length };
    narrateTask.cancel();
    setNarrationUrl("");
    narrateTask.clearError();

    const data = await api(
      "/process",
      form({ ...(file ? { file } : { text: page }), language, mode, length }),
      { signal: controller?.signal }
    );

    const latest = currentInputsRef.current;
    if (
      controller?.signal.aborted ||
      latest.page !== inputs.page ||
      latest.file !== inputs.file ||
      latest.language !== inputs.language ||
      latest.mode !== inputs.mode ||
      latest.length !== inputs.length
    ) {
      return;
    }

    if (
      !data?.result ||
      typeof data.result !== "object" ||
      typeof data.result.story !== "string" ||
      !data.result.story.trim()
    ) {
      throw new Error("Story response did not include a valid result and story.");
    }

    const nextMode = data.mode || mode;
    setResult(data.result);
    setResultLang(language);
    setResultMode(nextMode);
    setResultKey((k) => k + 1);

    saveRecent({
      id: Date.now(),
      label: `${data.result.story.slice(0, 36).trim()}${data.result.story.length > 36 ? "…" : ""}`,
      language,
      mode: nextMode,
      story: data.result.story,
      quiz: data.result.quiz || [],
    });
  };

  const narrateStory = async (controller) => {
    if (isGuest && onRequireAuth?.("generate voice narration")) return;
    if (!result?.story || !hasVoiceSupport(resultLang)) return;

    const source = { result, resultLang, resultKey, speaker, pace };
    setNarrationUrl("");

    const data = await api(
      "/narrate",
      {
        text: result.story,
        language: resultLang,
        speaker: speaker || defaultVoiceFor(resultLang),
        pace,
      },
      { signal: controller?.signal }
    );

    const latest = currentStoryRef.current;
    if (
      controller?.signal.aborted ||
      latest.result !== source.result ||
      latest.resultLang !== source.resultLang ||
      latest.resultKey !== source.resultKey ||
      latest.speaker !== source.speaker ||
      latest.pace !== source.pace
    ) {
      return;
    }

    const fullUrl = validAudioUrl(data?.audio_url);
    if (!fullUrl) throw new Error("Narration response did not include a valid audio_url.");
    setNarrationUrl(fullUrl);
  };

  const modeLabel = STORY_MODE_LABELS[resultMode] || "Story + Quiz";
  const currentModeLabel = STORY_MODE_LABELS[mode] || "Story + Quiz";

  return (
    <div className="page">
      <div className="section-head">
        <div className="section-title-group">
          <span className="badge-icon" style={{ "--c": "var(--accent)" }}>
            <Icon name="book" size={18} />
          </span>
          <div>
            <h2>Your page</h2>
            <p className="note">Every Sarvam tool reads from this manuscript and can write back to it.</p>
          </div>
        </div>
      </div>

      <div className="sample-bar">
        <span className="sample-label">Try</span>
        {SAMPLES.map((s) => (
          <button
            key={s.label}
            type="button"
            className="chip-prompt"
            onClick={() => {
              setPageWithUndo(s.text);
              notify(`Loaded "${s.label}"`);
            }}
          >
            {s.label}
          </button>
        ))}
      </div>

      {isGuest && !result && (
        <div className="note-box">
          <Icon name="book" size={15} />
          <span>
            Browsing as a guest.{" "}
            <button
              type="button"
              className="text-btn"
              onClick={() => {
                setPageWithUndo(SAMPLE_PAGE);
                setResult(SAMPLE_RESULT);
                setResultLang("en-IN");
                setResultMode("story_and_quiz");
                setResultKey((k) => k + 1);
              }}
            >
              See a sample story and quiz
            </button>
          </span>
        </div>
      )}

      <div className="manuscript-wrap">
        <textarea
          rows={6}
          value={page}
          onChange={(e) => setPageWithUndo(e.target.value, false)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && (page.trim() || file) && !task.busy) {
              e.preventDefault();
              task.run(generate);
            }
          }}
          placeholder="Paste a book excerpt, essay, study notes, or drop a file below…"
          aria-label="Your page"
        />
        <div className="manuscript-footer">
          <div className="stat-group">
            <span>{words} {words === 1 ? "word" : "words"}</span>
            <span>·</span>
            <span>{page.length} chars</span>
            {words > 0 && (
              <>
                <span>·</span>
                <span>~{readMins} min read</span>
              </>
            )}
          </div>
          <div className="page-actions">
            {canUndo && (
              <button type="button" className="text-btn" onClick={onUndo} title="Restore previous text">
                <Icon name="undo" size={14} /> Undo
              </button>
            )}
            <button
              type="button"
              className="text-btn"
              disabled={!page}
              onClick={() => {
                setPageWithUndo("");
                notify("Page cleared");
              }}
              title="Clear page"
            >
              <Icon name="trash" size={14} /> Clear
            </button>
          </div>
        </div>
      </div>

      <div className="controls-stack">
        <DropZone
          file={file}
          onFile={handleFileSelection}
          accept=".pdf,.txt,.md"
          title="Upload a PDF, TXT, or MD"
          subtitle={isGuest ? "Sign in to upload files (max 25 MB)" : "Overrides the text box when attached (max 25 MB)"}
        />
        <ErrorAlert message={fileError} />
        <div className="run-row mobile-generate-dock">
          <Run
            task={task}
            icon="sparkles"
            busyLabel="Weaving story…"
            disabled={!page.trim() && !file}
            onClick={generate}
          >
            {isGuest ? "Sign in to generate story" : `Generate story · ${currentModeLabel}`}
          </Run>
          <span className="shortcut-hint" aria-hidden="true">Ctrl+↵</span>
        </div>
        <div className="controls-row equal">
          <Select
            label="Story language (23 Indian languages)"
            value={language}
            onChange={setLanguage}
            groups={INDIAN_LANG_GROUPS}
          />
          <Select label="Story style" value={mode} onChange={setMode} options={STORY_MODES} />
        </div>
        <Select label="Story length" value={length} onChange={setLength} options={STORY_LENGTHS} />
      </div>

      {recent.length > 0 && !task.busy && (
        <div className="recent-bar">
          <span className="sample-label">Recent</span>
          {recent.map((item, index) => (
            <button
              key={`${item.id ?? "recent"}-${item.language ?? ""}-${index}`}
              type="button"
              className={`chip-prompt ${result?.story === item.story ? "is-current" : ""}`}
              onClick={() => {
                task.cancel();
                narrateTask.cancel();
                setResult({ story: item.story, quiz: item.quiz || [] });
                setResultLang(item.language || "en-IN");
                setResultMode(item.mode || "story_and_quiz");
                setResultKey((k) => k + 1);
                setNarrationUrl("");
              }}
              title={item.story.slice(0, 140)}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {task.busy && (
        <div className="story-loading" aria-live="polite">
          <span className="story-loading-label">Weaving your narrative with Sarvam 105B…</span>
          <div className="shimmer" />
          <div className="shimmer mid" />
          <div className="shimmer short" />
        </div>
      )}

      {result && !task.busy && (
        <div className="story-card" key={resultKey}>
          <div className="story-meta-row">
            <span className="model-badge">{result.sample ? "Sample · written by hand, not generated" : modeLabel}</span>
            <span className="model-badge">{storyWords} words · ~{storyListenMins} min listen</span>
            <span className="model-badge">{resultLang}</span>
          </div>

          <div className={`story-body ${hasLatinDropCap ? "has-latin-drop-cap" : ""}`}>
            {paragraphs.map((p, idx) => (
              <p key={idx}>{p}</p>
            ))}
          </div>

          <div className="action-strip">
            <button type="button" className="chip" onClick={() => setPageWithUndo(result.story)}>
              <Icon name="arrowUp" size={14} />
              <span>Send to my page</span>
            </button>
            <CopyButton text={result.story} notify={notify} />
            <button
              type="button"
              className="chip"
              onClick={() => {
                downloadText(result.story, "ink-n-lens-story.txt");
                notify("Saved ink-n-lens-story.txt");
              }}
            >
              <Icon name="download" size={14} />
              <span>Save .txt</span>
            </button>
            <button
              type="button"
              className="chip"
              disabled={narrateTask.busy || !hasVoiceSupport(resultLang)}
              title={
                hasVoiceSupport(resultLang)
                  ? "Narrate with Bulbul TTS"
                  : "Direct voice narration supports the 11 voice-enabled languages"
              }
              onClick={() => narrateTask.run(narrateStory)}
            >
              <Icon name="volume" size={14} />
              <span>
                {narrateTask.busy
                  ? "Narrating…"
                  : hasVoiceSupport(resultLang)
                  ? isGuest
                    ? "Sign in to narrate"
                    : "Listen (Bulbul)"
                  : "Voice unavailable"}
              </span>
            </button>
            {hasVoiceSupport(resultLang) && (
              <button
                type="button"
                className={`chip ${voiceOpen ? "is-active" : ""}`}
                onClick={() => setVoiceOpen((v) => !v)}
                aria-expanded={voiceDrawerOpen}
                aria-controls="story-voice-settings"
                aria-label={`Voice settings, narration pace ${pace.toFixed(1)}×`}
              >
                <span>Voice {pace.toFixed(1)}×</span>
              </button>
            )}
          </div>

          <div
            id="story-voice-settings"
            ref={(node) => {
              if (node) node.inert = !voiceDrawerOpen;
            }}
            className={`collapse-wrap ${voiceDrawerOpen ? "open" : ""}`}
            aria-hidden={!voiceDrawerOpen}
          >
            <div className="collapse-inner">
              <div className="voice-drawer" role="group" aria-label="Voice settings">
                <Select
                  label="Narrator voice"
                  value={speaker}
                  onChange={setSpeaker}
                  options={getVoicesFor(resultLang)}
                />
                <RangeSlider
                  label="Narration pace"
                  value={pace}
                  onChange={setPace}
                  min={0.75}
                  max={1.5}
                  step={0.05}
                />
              </div>
            </div>
          </div>

          <ErrorAlert message={narrateTask.error} onDismiss={narrateTask.clearError} />
          <NarrationPlayer key={narrationUrl} url={narrationUrl} filename="ink-n-lens-narration.mp3" />

          <Quiz key={resultKey} quiz={result.quiz} />
        </div>
      )}
    </div>
  );
}

function RotatingWord() {
  const [index, setIndex] = useState(0);
  const [prevIndex, setPrevIndex] = useState(null);

  useEffect(() => {
    const timer = setInterval(() => {
      setIndex((cur) => {
        setPrevIndex(cur);
        return (cur + 1) % ROTATING_LANGUAGES.length;
      });
    }, 2400);
    return () => clearInterval(timer);
  }, []);

  const current = ROTATING_LANGUAGES[index];
  const previous = prevIndex !== null ? ROTATING_LANGUAGES[prevIndex] : null;

  return (
    <span className="word-slot" aria-live="polite">
      {previous && prevIndex !== index && (
        <span className="word-item out" key={`out-${prevIndex}-${index}`} lang={previous[1]} aria-hidden="true">
          {previous[0]}
        </span>
      )}
      <span className="word-item in" key={`in-${index}`} lang={current[1]}>
        {current[0]}
      </span>
    </span>
  );
}

function LandingPage({ onEnterHome, onOpenDesk, onOpenPlans, onSelectTool }) {
  return (
    <div className="landing-shell">
      <header className="landing-nav">
        <div className="brand">
          <Scene3D />
          <div>
            <strong>Ink <em>n</em> Lens</strong>
            <p className="note">Stories Reimagined</p>
          </div>
        </div>
        <div className="row">
          <button type="button" className="btn-secondary" onClick={onOpenPlans}>
            Pricing
          </button>
          <button type="button" className="run" onClick={onEnterHome}>
            Launch Studio
          </button>
        </div>
      </header>

      <section className="sheet landing-hero">
        <span className="model-badge">Sarvam Year-End Hackathon 2026</span>
        <h1>Read, translate, and hear any story in Indian languages.</h1>
        <p className="hero-sub">
          Ink n Lens turns essays, PDFs, books, and raw notes into guided stories, active-recall quizzes,
          natural voice narration, and multi-model Sarvam AI workflows.
        </p>
        <div className="row">
          <button type="button" className="run" onClick={onOpenDesk}>
            Start in Story desk
          </button>
          <button type="button" className="btn-secondary" onClick={onEnterHome}>
            Explore all 11 Sarvam tools
          </button>
        </div>
      </section>

      <section className="landing-grid" aria-label="Why Ink n Lens exists">
        <article className="sheet">
          <h3>What it is</h3>
          <p className="note">
            A single manuscript workspace where your text stays in sync across chat, translation,
            OCR, speech-to-text, text-to-speech, and agent planning.
          </p>
        </article>
        <article className="sheet">
          <h3>Why we built it</h3>
          <p className="note">
            Most reading tools assume English-first workflows. Ink n Lens is built around Indic
            languages, scripts, and voices so learners can study in the language they think in.
          </p>
        </article>
        <article className="sheet">
          <h3>How it helps you</h3>
          <p className="note">
            Upload a PDF or paste a chapter, generate a quiz to test retention, listen with Bulbul,
            or run structured deliverables with Cowork.
          </p>
        </article>
      </section>

      <section className="sheet sarvam-catalog" aria-label="Powered by Sarvam AI">
        <div className="panel-head">
          <div>
            <h2>Powered by Sarvam AI</h2>
            <p className="note">Click any product to open its dedicated tool inside the studio.</p>
          </div>
        </div>
        <div className="sarvam-catalog-grid">
          {SARVAM_ALL_PRODUCTS.map((item) => (
            <button
              key={item.id}
              type="button"
              className="sarvam-catalog-item"
              onClick={() => onSelectTool(item.id)}
            >
              <strong>{item.name}</strong>
              <p className="note">{item.detail}</p>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

export default function App({ user, onSignOut, isGuest = false, onRequireAuth }) {
  const [page, setPage] = useState(() => {
    const saved = loadStorage(PAGE_STORAGE_KEY, "");
    return typeof saved === "string" && saved.length > 0 ? saved : SAMPLES[0].text;
  });
  const [history, setHistory] = useState([]);
  const [view, setView] = useState("landing");
  const [sideOpen, setSideOpen] = useState(
    () => window.innerWidth > SIDEBAR_BREAKPOINT && loadStorage(SIDEBAR_STORAGE_KEY, true)
  );
  const [deskTab, setDeskTab] = useState("page");
  const [toast, setToast] = useState("");
  const toastTimer = useRef(null);
  const themeFadeTimer = useRef(null);
  const healthController = useRef(null);

  const [theme, setTheme] = useState(() =>
    typeof document !== "undefined" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"
  );
  const [health, setHealth] = useState({ state: "checking", latencyMs: null, info: null });

  useEffect(() => {
    const timer = setTimeout(() => saveStorage(PAGE_STORAGE_KEY, page), 350);
    return () => clearTimeout(timer);
  }, [page]);

  const notify = useCallback((msg) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 2400);
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") setToast("");
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimeout(toastTimer.current);
      clearTimeout(themeFadeTimer.current);
      healthController.current?.abort();
      healthController.current = null;
    };
  }, []);

  const pushHistory = useCallback((prevText) => {
    setHistory((h) => [...h.slice(-(MAX_UNDO_HISTORY - 1)), prevText]);
  }, []);

  const setPageWithUndo = useCallback(
    (nextText, record = true) => {
      if (record && nextText !== page) pushHistory(page);
      setPage(nextText);
    },
    [page, pushHistory]
  );

  const sendToPage = useCallback(
    (nextText) => {
      pushHistory(page);
      setPage(nextText);
      notify("Sent to your page");
    },
    [page, pushHistory, notify]
  );

  const handleUndo = useCallback(() => {
    setHistory((h) => {
      if (h.length === 0) return h;
      setPage(h[h.length - 1]);
      notify("Restored previous text");
      return h.slice(0, -1);
    });
  }, [notify]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === "dark" ? "light" : "dark";
      document.documentElement.classList.add("theme-transitioning");
      clearTimeout(themeFadeTimer.current);
      themeFadeTimer.current = setTimeout(
        () => document.documentElement.classList.remove("theme-transitioning"),
        420
      );
      document.documentElement.dataset.theme = next;
      try {
        localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {}
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", next === "dark" ? "#181B1D" : "#FFFFFF");
      return next;
    });
  }, []);

  const probe = useCallback(async () => {
    healthController.current?.abort();
    const controller = new AbortController();
    healthController.current = controller;
    setHealth((h) => ({ ...h, state: "checking" }));
    try {
      const res = await checkHealth({ signal: controller.signal });
      if (healthController.current !== controller) return;
      setHealth({
        state: res.ok ? "ok" : "down",
        latencyMs: res.latencyMs,
        info: res.info,
      });
    } finally {
      if (healthController.current === controller) healthController.current = null;
    }
  }, []);

  useEffect(() => {
    probe();
  }, [probe]);

  const selectView = useCallback((nextId) => {
    const resolved =
      nextId === "landing" ||
      nextId === "home" ||
      nextId === "desk" ||
      nextId === "plans" ||
      TOOL_IDS.has(nextId)
        ? nextId
        : "landing";
    setView(resolved);
    if (window.innerWidth <= SIDEBAR_BREAKPOINT) setSideOpen(false);
    window.scrollTo({ top: 0 });
  }, []);

  const toggleSide = useCallback(() => {
    setSideOpen((prev) => {
      const next = !prev;
      if (window.innerWidth > SIDEBAR_BREAKPOINT) saveStorage(SIDEBAR_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const activeName = useMemo(() => {
    if (view === "landing") return "Overview";
    if (view === "home") return "Home";
    if (view === "desk") return "Story desk";
    if (view === "plans") return "Upgrade plans";
    return TOOLS.find(([id]) => id === view)?.[1] || "Home";
  }, [view]);

  const statusLabel =
    health.state === "ok"
      ? "API Live"
      : health.state === "checking"
      ? "Waking API…"
      : "API Offline";

  const statusTitle = health.info
    ? `${health.latencyMs != null ? `${health.latencyMs} ms · ` : ""}Backend v${health.info.version || "1.0"} · ${health.info.story_languages || 23} story langs · ${health.info.voice_languages || 11} voice langs — Click to re-check`
    : `Backend: ${API_BASE} — Click to re-check`;

  if (view === "landing") {
    return (
      <>
        <LandingPage
          onEnterHome={() => selectView("home")}
          onOpenDesk={() => selectView("desk")}
          onOpenPlans={() => selectView("plans")}
          onSelectTool={(toolId) => selectView(toolId)}
        />
        <Toast message={toast} />
      </>
    );
  }

  return (
    <div className={sideOpen ? "frame side-open" : "frame"}>
      <Sidebar open={sideOpen} active={view} onSelect={selectView} onClose={toggleSide} />
      {sideOpen && <div className="side-backdrop" onClick={toggleSide} aria-hidden="true" />}
      <main className="app-shell">
        <div className="topbar">
          <div className="topbar-left">
            {!sideOpen && (
              <button
                type="button"
                className="icon-btn"
                onClick={toggleSide}
                aria-label="Show tools"
                aria-controls="sidebar"
                title="Show tools"
              >
                <PanelIcon />
              </button>
            )}
            <span className="view-title">{activeName}</span>
          </div>
          <div className="topbar-right">
            <button
              type="button"
              className={`status-pill ${health.state}`}
              onClick={probe}
              title={statusTitle}
            >
              <span className="status-dot" />
              <span>{statusLabel}</span>
            </button>
            <ProfileMenu
              user={user}
              onSignOut={onSignOut}
              theme={theme}
              onToggleTheme={toggleTheme}
              docsUrl={`${API_BASE}/docs`}
              onPlans={() => selectView("plans")}
            />
          </div>
        </div>

        {view === "home" && (
          <section className="sheet sarvam-catalog" aria-label="Build with Sarvam — All Products">
            <div className="panel-head">
              <div>
                <h2>Build with Sarvam</h2>
                <p className="note">Every project needs at least one Sarvam AI product. Mix a few for more points.</p>
              </div>
            </div>
            <div className="sarvam-catalog-grid">
              {SARVAM_ALL_PRODUCTS.map((item) => (
                <button
                  type="button"
                  className={`sarvam-catalog-item ${view === item.id ? "is-active" : ""}`}
                  key={item.id}
                  onClick={() => selectView(item.id)}
                >
                  <strong>{item.name}</strong>
                  <p className="note">{item.detail}</p>
                </button>
              ))}
            </div>
          </section>
        )}

        <header className="hero" hidden={view !== "desk"}>
          <Scene3D />
          <h1>Ink <em>n</em> Lens</h1>
          <p className="tagline">Read any story in <RotatingWord /></p>
          <p className="hero-sub">
            Turn essays, PDFs, and raw notes into vivid narratives, active-recall quizzes, narrated audio, and multilingual study packs.
          </p>
        </header>

        <section className="sheet desk-left" hidden={view !== "desk"}>
          <SlidingTabs
            idPrefix="reader-mode"
            items={[
              ["page", "Paste / Upload"],
              ["book", "Search a Book"],
            ]}
            value={deskTab}
            onChange={setDeskTab}
            className="subtabs desk-mode-tabs"
            tabClassName="subtab"
            ariaLabel="Reader mode"
          />
          <div className="desk-mode-stage">
            <div
              id="reader-mode-panel-page"
              className={`desk-pane ${deskTab === "page" ? "is-active" : "is-inactive"}`}
              data-dir="left"
              aria-hidden={deskTab !== "page"}
              role="tabpanel"
              aria-labelledby="reader-mode-tab-page"
            >
              <Story
                page={page}
                setPageWithUndo={setPageWithUndo}
                canUndo={history.length > 0}
                onUndo={handleUndo}
                notify={notify}
                isGuest={isGuest}
                onRequireAuth={onRequireAuth}
              />
            </div>
            <div
              id="reader-mode-panel-book"
              className={`desk-pane ${deskTab === "book" ? "is-active" : "is-inactive"}`}
              data-dir="right"
              aria-hidden={deskTab !== "book"}
              role="tabpanel"
              aria-labelledby="reader-mode-tab-book"
            >
              <BookAudio
                onSendToPage={(text) => {
                  sendToPage(text);
                  setDeskTab("page");
                }}
                notify={notify}
                isGuest={isGuest}
                onRequireAuth={onRequireAuth}
              />
            </div>
          </div>
        </section>

        <section className="sheet" hidden={view !== "plans"}>
          <Plans active={view === "plans"} user={user} onRequireAuth={onRequireAuth} notify={notify} />
        </section>

        <div className="panel-stage">
          {TOOLS.map(([id, name, blurb, iconName, color, Tool, , badge]) => {
            const product = SARVAM_PRODUCT_DETAILS?.[id];
            return (
              <section
                key={id}
                className={`panel sheet ${view === id ? "is-active" : "is-inactive"}`}
                aria-hidden={view !== id}
                style={{ "--c": color }}
              >
                <div className="panel-head">
                  <div className="section-title-group">
                    <span className="badge-icon" style={{ "--c": color }}>
                      <Icon name={iconName} size={18} />
                    </span>
                    <div>
                      <h2>{name}</h2>
                      <p className="note">{blurb}</p>
                    </div>
                  </div>
                  <span className="model-badge">{badge}</span>
                </div>
                <div className="grid">
                  <Tool page={page} setPage={sendToPage} notify={notify} />
                </div>
                {product && (
                  <div className="sarvam-tool-meta" aria-label="Sarvam product details">
                    <strong>Sarvam Product · {product.name}</strong>
                    <p className="note">{product.detail}</p>
                  </div>
                )}
              </section>
            );
          })}
        </div>

        <footer>
          <span>Made with Sarvam AI</span>
          <span className="sep">·</span>
          <span>Sarvam Year-End Hackathon 2026</span>
        </footer>

        <Toast message={toast} />
      </main>
    </div>
  );
}
