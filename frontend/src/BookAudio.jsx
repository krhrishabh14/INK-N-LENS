import { useEffect, useMemo, useState } from "react";
import { API_BASE, api, countWords, downloadText, loadStorage, saveStorage } from "./api.js";
import { Icon } from "./icons.jsx";
import {
  CopyButton,
  defaultVoiceFor,
  ErrorAlert,
  getVoicesFor,
  hasVoiceSupport,
  INDIAN_LANG_GROUPS,
  Player,
  RangeSlider,
  Run,
  Select,
  StepTracker,
  STORY_LENGTHS,
  STORY_MODES,
  useTask,
} from "./ui.jsx";

const BOOK_RECENT_KEY = "ink-n-lens-recent-books";

const BOOK_QUICK_PICKS = [
  { title: "The Alchemist", author: "Paulo Coelho" },
  { title: "Malgudi Days", author: "R. K. Narayan" },
  { title: "Atomic Habits", author: "James Clear" },
  { title: "Gitanjali", author: "Rabindranath Tagore" },
  { title: "1984", author: "George Orwell" },
  { title: "Wings of Fire", author: "A. P. J. Abdul Kalam" },
];

const BOOK_STYLES = STORY_MODES.filter(([id]) => id !== "story_only");

function BookCover({ coverUrl, title }) {
  const [failed, setFailed] = useState(false);
  const initials = (title || "B")
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();

  if (coverUrl && !failed) {
    return (
      <img
        className="book-cover-img"
        src={coverUrl}
        alt={`Cover of ${title}`}
        loading="lazy"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <div className="book-cover-fallback" aria-hidden="true">
      <span>{initials}</span>
    </div>
  );
}

export default function BookAudio({ onSendToPage, notify }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [searched, setSearched] = useState(false);
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState(null);
  const [chapterHint, setChapterHint] = useState("");

  const [language, setLanguage] = useState("en-IN");
  const [length, setLength] = useState("medium");
  const [style, setStyle] = useState("cinematic");
  const [speaker, setSpeaker] = useState(() => defaultVoiceFor("en-IN"));
  const [pace, setPace] = useState(1.0);
  const [autoPlayAudio, setAutoPlayAudio] = useState(true);

  const [storyData, setStoryData] = useState(null);
  const [storyKey, setStoryKey] = useState(0);
  const [audioUrl, setAudioUrl] = useState("");
  const [step, setStep] = useState(-1);
  const [recentBooks, setRecentBooks] = useState(() => loadStorage(BOOK_RECENT_KEY, []));

  const searchTask = useTask();
  const buildTask = useTask();
  const narrateTask = useTask();

  useEffect(() => {
    setSpeaker(defaultVoiceFor(language));
  }, [language]);

  const paragraphs = useMemo(
    () => (storyData?.story || "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean),
    [storyData?.story]
  );
  const storyWords = useMemo(() => countWords(storyData?.story || ""), [storyData?.story]);
  const listenMins = Math.max(1, Math.round(storyWords / 145));

  const saveRecent = (entry) => {
    setRecentBooks((prev) => {
      const next = [entry, ...prev.filter((r) => !(r.title === entry.title && r.language === entry.language))].slice(0, 5);
      saveStorage(BOOK_RECENT_KEY, next);
      return next;
    });
  };

  const runSearch = async (rawQuery) => {
    const q = (rawQuery ?? query).trim();
    if (q.length < 2) {
      searchTask.setError("Enter at least 2 characters to search for a book.");
      return;
    }
    setSearched(true);
    setNotice("");
    const data = await api(`/books/search?q=${encodeURIComponent(q)}&limit=6`);
    setResults(data.results || []);
    if (data.notice) setNotice(data.notice);
    if (data.results?.length === 1) {
      setSelected(data.results[0]);
    }
  };

  const narrateText = async (text, lang, spk, speed) => {
    const data = await api("/narrate", {
      text,
      language: lang,
      speaker: spk || defaultVoiceFor(lang),
      pace: speed,
    });
    const fullUrl = data.audio_url?.startsWith("http") ? data.audio_url : `${API_BASE}${data.audio_url}`;
    setAudioUrl(fullUrl);
    return fullUrl;
  };

  const generateAndListen = async (bookOverride = null) => {
    const targetBook = bookOverride || selected || (query.trim() ? { id: `title:${query.trim()}`, title: query.trim(), author: "" } : null);
    if (!targetBook?.title) return;

    setSelected(targetBook);
    setAudioUrl("");
    narrateTask.clearError();
    setStep(0);

    try {
      // Stage 1: Generate the book audio story via Sarvam 105B (returns fast so user can start reading immediately)
      const data = await api("/books/story", {
        title: targetBook.title,
        author: targetBook.author || "",
        book_key: targetBook.id?.startsWith("/works/") ? targetBook.id : null,
        chapter_hint: chapterHint.trim(),
        language,
        length,
        style,
        speaker,
        pace,
        auto_narrate: false,
      });
      const result = data.result;
      const enriched = { ...result, cover_url: targetBook.cover_url || null };
      setStoryData(enriched);
      setStoryKey((k) => k + 1);

      saveRecent({
        id: Date.now(),
        title: enriched.title,
        author: enriched.author,
        cover_url: enriched.cover_url,
        language,
        length,
        style,
        chapter_title: enriched.chapter_title,
        tagline: enriched.tagline,
        story: enriched.story,
        key_takeaways: enriched.key_takeaways || [],
      });

      // Stage 2: Automatically synthesize narration with Bulbul v4 Pro when supported
      if (hasVoiceSupport(language) && enriched.story) {
        setStep(1);
        try {
          await narrateText(enriched.story, language, speaker, pace);
          setStep(2);
          notify?.("Audio story ready!");
        } catch (err) {
          setStep(-1);
          narrateTask.setError(err?.message || "Story created, but audio narration failed.");
        }
      } else {
        setStep(2);
        notify?.("Book story ready!");
      }
    } catch (err) {
      setStep(-1);
      throw err;
    }
  };

  const canGenerate = Boolean(selected?.title || query.trim());

  return (
    <div className="book-mode">
      <div className="section-head">
        <div className="section-title-group">
          <span className="badge-icon" style={{ "--c": "var(--accent)" }}>
            <Icon name="headphones" size={18} />
          </span>
          <div>
            <h2>Book Audio Story</h2>
            <p className="note">Search any book by name to turn it into a vivid narrated audio story.</p>
          </div>
        </div>
      </div>

      <form
        className="book-search-bar"
        onSubmit={(e) => {
          e.preventDefault();
          searchTask.run(() => runSearch());
        }}
      >
        <div className="book-search-input-wrap">
          <Icon name="search" size={16} />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!e.target.value.trim()) {
                setResults([]);
                setSearched(false);
                setNotice("");
              }
            }}
            placeholder="Search a book title or author (e.g. The Alchemist, Malgudi Days…)"
            aria-label="Search book title"
          />
          {query && (
            <button
              type="button"
              className="search-clear"
              onClick={() => {
                setQuery("");
                setResults([]);
                setSearched(false);
                setNotice("");
                setSelected(null);
              }}
              aria-label="Clear search"
            >
              <Icon name="x" size={14} />
            </button>
          )}
        </div>
        <button type="submit" className="btn-secondary book-search-btn" disabled={searchTask.busy || query.trim().length < 2}>
          {searchTask.busy ? <span className="dots"><i /><i /><i /></span> : <span>Search</span>}
        </button>
      </form>

      <ErrorAlert message={searchTask.error} onDismiss={searchTask.clearError} />

      <div className="sample-bar">
        <span className="sample-label">Popular</span>
        {BOOK_QUICK_PICKS.map((b) => (
          <button
            key={b.title}
            type="button"
            className={`chip-prompt ${selected?.title === b.title ? "is-current" : ""}`}
            onClick={() => {
              setQuery(b.title);
              setSelected({ id: `pick:${b.title}`, ...b });
              notify?.(`Selected "${b.title}"`);
            }}
          >
            {b.title}
          </button>
        ))}
      </div>

      {notice && (
        <div className="note-box">
          <Icon name="alert" size={15} />
          <span>{notice}</span>
        </div>
      )}

      {searchTask.busy && (
        <div className="book-results-grid" aria-live="polite">
          {[0, 1, 2].map((i) => (
            <div key={i} className="book-result-card skeleton">
              <div className="shimmer-cover" />
              <div className="book-result-meta">
                <div className="shimmer mid" />
                <div className="shimmer short" />
              </div>
            </div>
          ))}
        </div>
      )}

      {!searchTask.busy && results.length > 0 && (
        <div className="book-results-grid" role="list" aria-label="Book search results">
          {results.map((book, idx) => {
            const isSel = selected?.id === book.id;
            return (
              <button
                key={book.id}
                type="button"
                role="listitem"
                className={`book-result-card ${isSel ? "selected" : ""}`}
                style={{ "--stagger": idx }}
                onClick={() => setSelected(book)}
              >
                <BookCover coverUrl={book.cover_url} title={book.title} />
                <div className="book-result-meta">
                  <span className="book-result-title">{book.title}</span>
                  <span className="book-result-author">
                    {book.author}{book.year ? ` · ${book.year}` : ""}
                  </span>
                  {book.snippet && <span className="book-result-snippet">{book.snippet}</span>}
                </div>
                {isSel && (
                  <span className="book-selected-mark" aria-hidden="true">
                    <Icon name="check" size={14} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {!searchTask.busy && searched && results.length === 0 && !notice && query.trim() && (
        <div className="note-box">
          <Icon name="book" size={15} />
          <span>No catalog matches for "{query.trim()}" — click below to craft an audio story directly from that title.</span>
        </div>
      )}

      {selected && (
        <div className="selected-book-banner">
          <BookCover coverUrl={selected.cover_url} title={selected.title} />
          <div className="selected-book-info">
            <span className="sample-label">Ready to narrate</span>
            <strong>{selected.title}</strong>
            {selected.author && <span className="note">{selected.author}{selected.year ? ` · ${selected.year}` : ""}</span>}
          </div>
          <button type="button" className="file-chip-clear" onClick={() => setSelected(null)} aria-label="Clear selected book">
            <Icon name="x" size={14} />
          </button>
        </div>
      )}

      <div className="controls-stack">
        <div className="controls-row equal">
          <Select label="Language (23 Indian languages)" value={language} onChange={setLanguage} groups={INDIAN_LANG_GROUPS} />
          <Select label="Story length" value={length} onChange={setLength} options={STORY_LENGTHS} />
        </div>
        <div className="controls-row equal">
          <Select label="Storytelling style" value={style} onChange={setStyle} options={BOOK_STYLES} />
          {hasVoiceSupport(language) ? (
            <Select label="Narrator voice" value={speaker} onChange={setSpeaker} options={getVoicesFor(language)} />
          ) : (
            <div className="note-box" style={{ alignSelf: "end" }}>
              <Icon name="volume" size={15} />
              <span>Text story available (voice narration covers 11 languages).</span>
            </div>
          )}
        </div>
        <div className="controls-row equal">
          <RangeSlider label="Narration pace" value={pace} onChange={setPace} min={0.75} max={1.5} step={0.05} />
          <label className="field">
            <span>Optional focus / chapter</span>
            <input
              type="text"
              value={chapterHint}
              onChange={(e) => setChapterHint(e.target.value)}
              placeholder="e.g. Chapter 1, ending, core idea…"
            />
          </label>
        </div>
      </div>

      <Run
        task={buildTask}
        icon="headphones"
        busyLabel={step === 1 ? "Recording audio…" : "Crafting book story…"}
        disabled={!canGenerate}
        onClick={() => generateAndListen()}
      >
        {hasVoiceSupport(language)
          ? `Listen to "${(selected?.title || query.trim() || "book").slice(0, 28)}"`
          : `Read "${(selected?.title || query.trim() || "book").slice(0, 28)}" as a story`}
      </Run>

      {step >= 0 && (
        <StepTracker
          steps={
            hasVoiceSupport(language)
              ? ["Craft audio story (Sarvam 105B)", "Narrate (Bulbul v4 Pro)"]
              : ["Craft story (Sarvam 105B)"]
          }
          current={step}
        />
      )}

      {recentBooks.length > 0 && !buildTask.busy && (
        <div className="recent-bar">
          <span className="sample-label">Recent</span>
          {recentBooks.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`chip-prompt ${storyData?.title === item.title && storyData?.story === item.story ? "is-current" : ""}`}
              onClick={() => {
                setStoryData(item);
                setStoryKey((k) => k + 1);
                setAudioUrl("");
                setLanguage(item.language || "en-IN");
                setStep(-1);
                setAutoPlayAudio(false);
              }}
            >
              {item.title}
            </button>
          ))}
        </div>
      )}

      {buildTask.busy && step === 0 && (
        <div className="story-loading" aria-live="polite">
          <span className="story-loading-label">
            <Icon name="sparkles" size={15} /> Crafting a full-length audio story with Sarvam 105B…
          </span>
          <div className="shimmer" />
          <div className="shimmer mid" />
          <div className="shimmer" />
          <div className="shimmer short" />
        </div>
      )}

      {storyData && (
        <div className="story-card book-story-card" key={storyKey}>
          <div className="book-story-head">
            <BookCover coverUrl={storyData.cover_url} title={storyData.title} />
            <div className="book-story-titles">
              <div className="story-meta-row">
                <span className="model-badge">{storyWords} words</span>
                <span className="model-badge">~{listenMins} min listen</span>
                <span className="model-badge">{storyData.language || language}</span>
              </div>
              <h3>{storyData.chapter_title || storyData.title}</h3>
              <p className="note">
                {storyData.title}{storyData.author ? ` · ${storyData.author}` : ""}
              </p>
              {storyData.tagline && <p className="book-tagline">{storyData.tagline}</p>}
            </div>
          </div>

          <ErrorAlert message={narrateTask.error} onDismiss={narrateTask.clearError} />
          <Player
            url={audioUrl}
            autoPlay={autoPlayAudio}
            filename={`${(storyData.title || "book").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-audio-story.wav`}
          />

          <div className="action-strip">
            <button type="button" className="chip" onClick={() => onSendToPage(storyData.story)}>
              <Icon name="arrowUp" size={14} />
              <span>Send to my page</span>
            </button>
            <CopyButton text={storyData.story} notify={notify} />
            <button
              type="button"
              className="chip"
              onClick={() => {
                downloadText(
                  `${storyData.chapter_title || storyData.title}\n${storyData.author || ""}\n\n${storyData.story}`,
                  `${(storyData.title || "book").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-story.txt`
                );
                notify?.("Saved story script");
              }}
            >
              <Icon name="download" size={14} />
              <span>Save .txt</span>
            </button>
            {hasVoiceSupport(storyData.language || language) && !audioUrl && (
              <button
                type="button"
                className="chip"
                disabled={narrateTask.busy || buildTask.busy}
                onClick={() => {
                  setAutoPlayAudio(true);
                  narrateTask.run(() => narrateText(storyData.story, storyData.language || language, speaker, pace));
                }}
              >
                <Icon name="volume" size={14} />
                <span>{narrateTask.busy ? "Narrating…" : "Play audio (Bulbul)"}</span>
              </button>
            )}
          </div>

          <div className="story-body">
            {paragraphs.map((p, idx) => (
              <p key={idx}>{p}</p>
            ))}
          </div>

          {storyData.key_takeaways?.length > 0 && (
            <div className="takeaways-card">
              <h4>Key Takeaways</h4>
              <ul>
                {storyData.key_takeaways.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
