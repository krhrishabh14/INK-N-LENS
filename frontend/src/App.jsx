import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  API_BASE,
  api,
  checkHealth,
  countWords,
  downloadText,
  form,
  loadStorage,
  saveStorage,
} from "./api.js";
import BookAudio from "./BookAudio.jsx";
import { BrandMark, Icon } from "./icons.jsx";
import { TOOL_CATEGORIES, TOOLS } from "./tools.jsx";
import {
  CopyButton,
  defaultVoiceFor,
  DropZone,
  ErrorAlert,
  getVoicesFor,
  hasVoiceSupport,
  INDIAN_LANG_GROUPS,
  Player,
  RangeSlider,
  Run,
  Select,
  SlidingTabs,
  STORY_LENGTHS,
  STORY_MODES,
  Toast,
  useTask,
} from "./ui.jsx";

const PAGE_STORAGE_KEY = "ink-n-lens-page-draft";
const RECENT_STORAGE_KEY = "ink-n-lens-recent-stories";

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

const OPTION_KEYS = ["A", "B", "C", "D", "E", "F"];

function Story({ page, setPageWithUndo, canUndo, onUndo, notify }) {
  const [language, setLanguage] = useState("en-IN");
  const [mode, setMode] = useState("story_and_quiz");
  const [length, setLength] = useState("medium");
  const [file, setFile] = useState(null);
  const [result, setResult] = useState(null);
  const [resultLang, setResultLang] = useState("en-IN");
  const [resultMode, setResultMode] = useState("story_and_quiz");
  const [resultKey, setResultKey] = useState(0);
  const [picked, setPicked] = useState({});
  const [narrationUrl, setNarrationUrl] = useState("");
  const [speaker, setSpeaker] = useState(() => defaultVoiceFor("en-IN"));
  const [pace, setPace] = useState(1.0);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [recent, setRecent] = useState(() => loadStorage(RECENT_STORAGE_KEY, []));
  const task = useTask();
  const narrateTask = useTask();

  const words = useMemo(() => countWords(page), [page]);
  const readMins = Math.max(1, Math.ceil(words / 200));
  const storyWords = useMemo(() => countWords(result?.story || ""), [result?.story]);
  const storyListenMins = Math.max(1, Math.round(storyWords / 145));

  const quiz = result?.quiz || [];
  const answeredCount = quiz.filter((_, i) => picked[i] !== undefined).length;
  const score = quiz.filter((q, i) => picked[i] === q.answer).length;
  const allAnswered = quiz.length > 0 && answeredCount === quiz.length;
  const paragraphs = useMemo(
    () => (result?.story || "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean),
    [result?.story]
  );

  useEffect(() => {
    setSpeaker(defaultVoiceFor(resultLang));
  }, [resultLang]);

  const saveRecent = (entry) => {
    setRecent((prev) => {
      const next = [entry, ...prev.filter((r) => r.story !== entry.story)].slice(0, 5);
      saveStorage(RECENT_STORAGE_KEY, next);
      return next;
    });
  };

  const generate = async () => {
    setNarrationUrl("");
    narrateTask.clearError();
    const data = await api("/process", form({ ...(file ? { file } : { text: page }), language, mode, length }));
    setResult(data.result);
    setResultLang(language);
    setResultMode(data.mode || mode);
    setResultKey((k) => k + 1);
    setPicked({});
    if (data.result?.story) {
      saveRecent({
        id: Date.now(),
        label: data.result.story.slice(0, 36).trim() + (data.result.story.length > 36 ? "…" : ""),
        language,
        mode: data.mode || mode,
        story: data.result.story,
        quiz: data.result.quiz || [],
      });
    }
  };

  const narrateStory = async () => {
    if (!result?.story || !hasVoiceSupport(resultLang)) return;
    setNarrationUrl("");
    const data = await api("/narrate", {
      text: result.story,
      language: resultLang,
      speaker: speaker || defaultVoiceFor(resultLang),
      pace,
    });
    const fullUrl = data.audio_url?.startsWith("http") ? data.audio_url : `${API_BASE}${data.audio_url}`;
    setNarrationUrl(fullUrl);
  };

  const modeLabel = STORY_MODES.find(([id]) => id === resultMode)?.[1] || "Story + Quiz";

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
          onFile={setFile}
          accept=".pdf,.txt,.md"
          title="Upload a PDF, TXT, or MD"
          subtitle="Overrides the text box when attached (max 25 MB)"
        />
        <div className="controls-row equal">
          <Select label="Story language (23 Indian languages)" value={language} onChange={setLanguage} groups={INDIAN_LANG_GROUPS} />
          <Select label="Story style" value={mode} onChange={setMode} options={STORY_MODES} />
        </div>
        <Select label="Story length" value={length} onChange={setLength} options={STORY_LENGTHS} />
      </div>

      <div className="run-row">
        <Run
          task={task}
          icon="sparkles"
          busyLabel="Weaving story…"
          disabled={!page.trim() && !file}
          onClick={generate}
        >
          Reimagine · {STORY_MODES.find(([id]) => id === mode)?.[1]}
        </Run>
        <span className="shortcut-hint" aria-hidden="true">Ctrl+↵</span>
      </div>

      {recent.length > 0 && !task.busy && (
        <div className="recent-bar">
          <span className="sample-label">Recent</span>
          {recent.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`chip-prompt ${result?.story === item.story ? "is-current" : ""}`}
              onClick={() => {
                setResult({ story: item.story, quiz: item.quiz || [] });
                setResultLang(item.language || "en-IN");
                setResultMode(item.mode || "story_and_quiz");
                setResultKey((k) => k + 1);
                setPicked({});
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
          <span className="story-loading-label">
            <Icon name="sparkles" size={15} /> Weaving your narrative with Sarvam 105B…
          </span>
          <div className="shimmer" />
          <div className="shimmer mid" />
          <div className="shimmer short" />
        </div>
      )}

      {result && !task.busy && (
        <div className="story-card" key={resultKey}>
          <div className="story-meta-row">
            <span className="model-badge">{modeLabel}</span>
            <span className="model-badge">{storyWords} words · ~{storyListenMins} min listen</span>
            <span className="model-badge">{resultLang}</span>
          </div>

          <div className="story-body">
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
              title={hasVoiceSupport(resultLang) ? "Narrate with Bulbul TTS" : "Direct voice narration supports the 11 voice-enabled languages"}
              onClick={() => narrateTask.run(narrateStory)}
            >
              <Icon name="volume" size={14} />
              <span>
                {narrateTask.busy
                  ? "Narrating…"
                  : hasVoiceSupport(resultLang)
                  ? "Listen (Bulbul)"
                  : "Voice unavailable"}
              </span>
            </button>
            {hasVoiceSupport(resultLang) && (
              <button
                type="button"
                className={`chip ${voiceOpen ? "is-active" : ""}`}
                onClick={() => setVoiceOpen((v) => !v)}
                aria-expanded={voiceOpen}
              >
                <span>Voice {pace.toFixed(1)}×</span>
              </button>
            )}
          </div>

          <div className={`collapse-wrap ${voiceOpen && hasVoiceSupport(resultLang) ? "open" : ""}`} aria-hidden={!voiceOpen}>
            <div className="collapse-inner">
              <div className="voice-drawer">
                <Select label="Narrator voice" value={speaker} onChange={setSpeaker} options={getVoicesFor(resultLang)} />
                <RangeSlider label="Narration pace" value={pace} onChange={setPace} min={0.75} max={1.5} step={0.05} />
              </div>
            </div>
          </div>

          <ErrorAlert message={narrateTask.error} onDismiss={narrateTask.clearError} />
          <Player url={narrationUrl} filename="ink-n-lens-narration.wav" />

          {quiz.length > 0 && (
            <div className="quiz-section">
              <div className="quiz-header">
                <div className="quiz-title">
                  <Icon name="award" size={18} />
                  <h3>Active-recall quiz</h3>
                </div>
                <span className="model-badge">{answeredCount} / {quiz.length} answered</span>
              </div>

              <div className="quiz-progress-track" aria-hidden="true">
                <div className="quiz-progress-fill" style={{ width: `${(answeredCount / quiz.length) * 100}%` }} />
              </div>

              {quiz.map((q, i) => {
                const chosen = picked[i];
                const isRight = chosen === q.answer;
                return (
                  <div className="quiz-card" key={i} style={{ "--stagger": i }}>
                    <div className="quiz-q">
                      <span className="quiz-num">{i + 1}</span>
                      {q.question}
                    </div>
                    <div className="options">
                      {(q.options || []).map((o, idx) => {
                        let cls = "option-btn";
                        if (chosen !== undefined) {
                          if (o === q.answer) cls += " right";
                          else if (chosen === o) cls += " wrong";
                        }
                        return (
                          <button
                            key={`${i}-${idx}-${o}`}
                            type="button"
                            disabled={chosen !== undefined}
                            onClick={() => setPicked({ ...picked, [i]: o })}
                            className={cls}
                          >
                            <span className="option-key">{OPTION_KEYS[idx] || idx + 1}</span>
                            <span>{o}</span>
                          </button>
                        );
                      })}
                    </div>
                    {chosen !== undefined && q.explanation && (
                      <div className={`quiz-explain ${isRight ? "ok" : "bad"}`}>
                        <Icon name={isRight ? "check" : "alert"} size={15} />
                        <span>{q.explanation}</span>
                      </div>
                    )}
                  </div>
                );
              })}

              {allAnswered && (
                <div className={`score-banner ${score === quiz.length ? "perfect" : ""}`}>
                  <div className="score-main">
                    <Icon name="award" size={22} />
                    <div>
                      <div className="score-num">
                        Score: {score} / {quiz.length} ({Math.round((score / quiz.length) * 100)}%)
                      </div>
                      <div className="note">
                        {score === quiz.length
                          ? "Perfect recall — you nailed every question!"
                          : score >= quiz.length / 2
                          ? "Solid grasp! Review the notes above to sharpen the rest."
                          : "Give the story another read and retry for a higher score."}
                      </div>
                    </div>
                  </div>
                  <button type="button" className="chip" onClick={() => setPicked({})}>
                    <Icon name="refresh" size={14} />
                    <span>Retry quiz</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const WORDS = [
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

function RotatingWord() {
  const [i, setI] = useState(0);
  const [prev, setPrev] = useState(null);

  useEffect(() => {
    const t = setInterval(() => {
      setI((cur) => {
        setPrev(cur);
        return (cur + 1) % WORDS.length;
      });
    }, 2400);
    return () => clearInterval(t);
  }, []);

  return (
    <span className="word-slot" aria-live="polite">
      {prev !== null && prev !== i && (
        <span className="word-item out" key={`out-${prev}-${i}`} lang={WORDS[prev][1]} aria-hidden="true">
          {WORDS[prev][0]}
        </span>
      )}
      <span className="word-item in" key={`in-${i}`} lang={WORDS[i][1]}>
        {WORDS[i][0]}
      </span>
    </span>
  );
}

export default function App() {
  const [page, setPage] = useState(() => {
    const saved = loadStorage(PAGE_STORAGE_KEY, "");
    return typeof saved === "string" && saved.length > 0 ? saved : SAMPLES[0].text;
  });
  const [history, setHistory] = useState([]);
  const [active, setActive] = useState("105b");
  const [deskTab, setDeskTab] = useState("page");
  const [direction, setDirection] = useState("right");
  const [category, setCategory] = useState("all");
  const [toast, setToast] = useState("");
  const toastTimer = useRef(null);
  const themeFadeTimer = useRef(null);
  const stageRef = useRef(null);

  const [theme, setTheme] = useState(() =>
    typeof document !== "undefined" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"
  );
  const [health, setHealth] = useState({ state: "checking", latencyMs: null, info: null });

  const activeTool = TOOLS.find(([id]) => id === active) || TOOLS[0];
  const accent = activeTool[4];

  // Debounced draft persistence
  useEffect(() => {
    const t = setTimeout(() => saveStorage(PAGE_STORAGE_KEY, page), 350);
    return () => clearTimeout(t);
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
    };
  }, []);

  const setPageWithUndo = useCallback(
    (nextText, record = true) => {
      if (record && nextText !== page) {
        setHistory((h) => [...h.slice(-9), page]);
      }
      setPage(nextText);
    },
    [page]
  );

  const sendToPage = useCallback(
    (nextText) => {
      setHistory((h) => [...h.slice(-9), page]);
      setPage(nextText);
      notify("Sent to your page");
    },
    [page, notify]
  );

  const handleUndo = useCallback(() => {
    setHistory((h) => {
      if (h.length === 0) return h;
      setPage(h[h.length - 1]);
      notify("Restored previous text");
      return h.slice(0, -1);
    });
  }, [notify]);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.classList.add("theme-transitioning");
    clearTimeout(themeFadeTimer.current);
    themeFadeTimer.current = setTimeout(
      () => document.documentElement.classList.remove("theme-transitioning"),
      420
    );
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("ink-n-lens-theme", next); } catch {}
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", next === "dark" ? "#12101c" : "#faf6ef");
  };

  const probe = useCallback(async () => {
    setHealth((h) => ({ ...h, state: "checking" }));
    const res = await checkHealth();
    setHealth({
      state: res.ok ? "ok" : "down",
      latencyMs: res.latencyMs,
      info: res.info,
    });
  }, []);

  useEffect(() => { probe(); }, [probe]);

  const selectTool = useCallback((nextId) => {
    if (nextId === active) return;
    const prevIdx = TOOLS.findIndex((t) => t[0] === active);
    const nextIdx = TOOLS.findIndex((t) => t[0] === nextId);
    setDirection(nextIdx >= prevIdx ? "right" : "left");
    setActive(nextId);
    if (typeof window !== "undefined" && window.innerWidth <= 960) {
      requestAnimationFrame(() => {
        stageRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    }
  }, [active]);

  const visibleTools = useMemo(
    () => (category === "all" ? TOOLS : TOOLS.filter((t) => t[6] === category)),
    [category]
  );

  const categoryItems = useMemo(
    () =>
      TOOL_CATEGORIES.map(([id, label]) => [
        id,
        label,
        id === "all" ? TOOLS.length : TOOLS.filter((t) => t[6] === id).length,
      ]),
    []
  );

  const handleCategory = (cat) => {
    setCategory(cat);
    if (cat !== "all" && !TOOLS.some((t) => t[0] === active && t[6] === cat)) {
      const first = TOOLS.find((t) => t[6] === cat);
      if (first) selectTool(first[0]);
    }
  };

  const statusLabel =
    health.state === "ok"
      ? `API Live${health.latencyMs != null ? ` · ${health.latencyMs}ms` : ""}`
      : health.state === "checking"
      ? "Waking API…"
      : "API Offline";

  const statusTitle = health.info
    ? `Backend v${health.info.version || "1.0"} · ${health.info.story_languages || 23} story langs · ${health.info.voice_languages || 11} voice langs — Click to re-check`
    : `Backend: ${API_BASE} — Click to re-check`;

  return (
    <main className="app-shell" style={{ "--accent": accent }}>
      <div className="topbar">
        <div className="topbar-left">
          <span className="eyebrow-pill">
            <Icon name="sparkles" size={14} />
            <span>Stories Reimagined · Sarvam AI</span>
          </span>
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
          <button
            type="button"
            className={`icon-btn theme-btn ${theme}`}
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
            title={`Switch to ${theme === "dark" ? "Warm Paper" : "Midnight Ink"} mode`}
          >
            <span className="theme-icon" key={theme}>
              <Icon name={theme === "dark" ? "sun" : "moon"} size={17} />
            </span>
          </button>
        </div>
      </div>

      <header className="hero">
        <div className="brand">
          <BrandMark size={44} />
          <h1>Ink <em>n</em> Lens</h1>
        </div>
        <p className="tagline">Read any story in <RotatingWord /></p>
        <svg className="stroke" viewBox="0 0 600 24" preserveAspectRatio="none" aria-hidden="true">
          <path key={active} pathLength="1" d="M4 15 C 90 2, 170 24, 270 12 S 460 4, 596 14" />
        </svg>
        <p className="hero-sub">
          Turn essays, PDFs, and raw notes into vivid narratives, active-recall quizzes, narrated audio, and multilingual study packs.
        </p>
      </header>

      <div className="layout">
        <section className="sheet sticky-desk desk-left">
          <SlidingTabs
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
              className={`desk-pane ${deskTab === "page" ? "is-active" : "is-inactive"}`}
              data-dir="left"
              aria-hidden={deskTab !== "page"}
            >
              <Story
                page={page}
                setPageWithUndo={setPageWithUndo}
                canUndo={history.length > 0}
                onUndo={handleUndo}
                notify={notify}
              />
            </div>
            <div
              className={`desk-pane ${deskTab === "book" ? "is-active" : "is-inactive"}`}
              data-dir="right"
              aria-hidden={deskTab !== "book"}
            >
              <BookAudio
                onSendToPage={(text) => {
                  sendToPage(text);
                  setDeskTab("page");
                }}
                notify={notify}
              />
            </div>
          </div>
        </section>

        <div className="desk">
          <div className="studio-rail">
            <SlidingTabs
              items={categoryItems}
              value={category}
              onChange={handleCategory}
              className="cat-tabs"
              tabClassName="cat-tab"
              ariaLabel="Tool categories"
            />
            <nav className="tool-grid" key={category} aria-label="Sarvam tools">
              {visibleTools.map(([id, name, blurb, iconName, color], idx) => (
                <button
                  key={id}
                  type="button"
                  className={active === id ? "tile on" : "tile"}
                  aria-pressed={active === id}
                  style={{ "--c": color, "--stagger": idx }}
                  title={blurb}
                  onClick={() => selectTool(id)}
                >
                  <span className="tile-icon"><Icon name={iconName} size={15} /></span>
                  <span>{name}</span>
                </button>
              ))}
            </nav>
          </div>

          {/* All panels stay mounted so results survive switching tabs, with smooth directional transitions. */}
          <div className="panel-stage" ref={stageRef}>
            {TOOLS.map(([id, name, blurb, iconName, color, Tool, , badge]) => {
              const isActive = active === id;
              return (
                <section
                  key={id}
                  className={`panel sheet ${isActive ? "is-active" : "is-inactive"}`}
                  data-dir={direction}
                  aria-hidden={!isActive}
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
                </section>
              );
            })}
          </div>
        </div>
      </div>

      <footer>
        <span>Made with Sarvam AI</span>
        <span className="sep">·</span>
        <span>Sarvam Year-End Hackathon 2026</span>
        <span className="sep">·</span>
        <a href={`${API_BASE}/docs`} target="_blank" rel="noreferrer">API Docs ↗</a>
      </footer>

      <Toast message={toast} />
    </main>
  );
}
