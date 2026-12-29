import React, { useRef, useState } from "react";
import { HIGHLIGHTS, SARVAM_TOOLS } from "../data/sarvamTools";
import { useCursorSpotlight } from "../hooks/useCursorSpotlight";
import "../styles/landingPage.css";

const WORKFLOW_STEPS = [
  {
    step: "01",
    title: "Ingest PDFs, chapters, or notes",
    body: "Start from a manuscript, paste raw study text, or upload a document without losing context.",
  },
  {
    step: "02",
    title: "Translate & structure across 23 languages",
    body: "Move across 23 Indian languages, Indic scripts, reasoning models, and extraction tools inside one workspace.",
  },
  {
    step: "03",
    title: "Listen, quiz, and ship",
    body: "Narrate with Bulbul (11 voice-enabled languages), test retention with active-recall quizzes, or delegate structured tasks.",
  },
];

const INDIAN_LANGUAGES_23 = [
  "Assamese",
  "Bengali",
  "Bodo",
  "Dogri",
  "English (India)",
  "Gujarati",
  "Hindi",
  "Kannada",
  "Kashmiri",
  "Konkani",
  "Maithili",
  "Malayalam",
  "Manipuri (Meitei)",
  "Marathi",
  "Nepali",
  "Odia",
  "Punjabi",
  "Sanskrit",
  "Santali",
  "Sindhi",
  "Tamil",
  "Telugu",
  "Urdu",
];

const LANGUAGE_PREVIEWS = [
  {
    code: "en",
    label: "English",
    sample:
      "Every monsoon, the old library on the coast opens its windows to the sea breeze and turns raw notes into guided chapters.",
  },
  {
    code: "hi",
    label: "हिन्दी",
    sample:
      "हर मानसून में तट के किनारे का पुराना पुस्तकालय समुद्री हवा के लिए खिड़कियाँ खोल देता है और नोट्स को कहानियों में बदलता है।",
  },
  {
    code: "bn",
    label: "বাংলা",
    sample:
      "প্রতি বর্ষায় উপকূলের পুরনো পাঠাগার সমুদ্রের হাওয়ায় জানালা খুলে দেয় এবং সাধারণ নোটকে গল্পে রূপান্তর করে।",
  },
  {
    code: "ta",
    label: "தமிழ்",
    sample:
      "ஒவ்வொரு மழைக்காலத்திலும் கடற்கரை நூலகம் காற்றுக்கு ஜன்னல்களைத் திறந்து குறிப்புகளை வழிகாட்டப்பட்ட அத்தியாயங்களாக மாற்றுகிறது.",
  },
];

export default function LandingPage({
  onLaunchStudio,
  onOpenTool,
  onOpenPricing,
  theme = "dark",
  onToggleTheme,
}) {
  const shellRef = useRef(null);
  const [activeLang, setActiveLang] = useState(LANGUAGE_PREVIEWS[0]);

  useCursorSpotlight(shellRef);

  return (
    <div ref={shellRef} className="inl-page">
      <header className="inl-header">
        <div className="inl-header-inner">
          <a href="#top" className="inl-brand">
            <div className="inl-logo">IL</div>
            <div>
              <div className="inl-brand-title">Ink n Lens</div>
              <div className="inl-brand-sub">Stories Reimagined</div>
            </div>
          </a>

          <nav className="inl-nav-links" aria-label="Landing sections">
            <a href="#overview">Overview</a>
            <a href="#workflow">Workflow</a>
            <a href="#languages">23 Languages</a>
            <a href="#tools">Sarvam AI</a>
          </nav>

          <nav className="inl-nav" aria-label="Primary actions">
            {typeof onToggleTheme === "function" && (
              <button
                type="button"
                onClick={onToggleTheme}
                className="inl-btn-ghost"
                aria-label="Toggle color theme"
              >
                {theme === "dark" ? "Light mode" : "Dark mode"}
              </button>
            )}
            <button type="button" onClick={onOpenPricing} className="inl-btn-ghost">
              Pricing
            </button>
            <button type="button" onClick={onLaunchStudio} className="inl-btn-primary">
              Launch Studio
            </button>
          </nav>
        </div>
      </header>

      <main id="top" className="inl-main">
        <section className="inl-hero">
          <span className="inl-badge">23 Indian Languages · Indic-First AI Workspace</span>
          <h1 className="inl-h1">Read, translate, and hear any story in 23 Indian languages.</h1>
          <p className="inl-subtitle">
            Ink n Lens turns essays, PDFs, books, and raw notes into guided stories, active-recall
            quizzes, natural voice narration, and multi-model Sarvam AI workflows across 23 Indian
            languages.
          </p>
          <div className="inl-cta-row">
            <button type="button" onClick={onLaunchStudio} className="inl-btn-primary-lg">
              Start in Story desk
            </button>
            <a href="#tools" className="inl-btn-secondary-lg">
              Explore all 11 Sarvam tools
            </a>
          </div>
        </section>

        <section id="overview" className="inl-highlights" aria-label="Product overview">
          {HIGHLIGHTS.map((item) => (
            <article key={item.title} className="inl-card">
              <h3>{item.title}</h3>
              <p>{item.body}</p>
            </article>
          ))}
        </section>

        <section id="workflow" className="inl-section" aria-label="How the workflow works">
          <h2>How Ink n Lens works</h2>
          <p className="inl-section-sub">
            One synchronized manuscript loop from raw source text to 23-language study, audio, and recall.
          </p>
          <div className="inl-workflow-grid">
            {WORKFLOW_STEPS.map((item) => (
              <article key={item.step} className="inl-card">
                <span className="inl-step-num">{item.step}</span>
                <h3>{item.title}</h3>
                <p>{item.body}</p>
              </article>
            ))}
          </div>
        </section>

        <section id="languages" className="inl-section" aria-label="23 Indian languages">
          <h2>Built for 23 Indian languages</h2>
          <p className="inl-section-sub">
            Read, translate, and study across all 23 Indian languages—including every scheduled
            Indic script—with Bulbul voice narration available on 11 voice-enabled languages.
          </p>
          <div className="inl-preview-box">
            <div className="inl-lang-pills" role="tablist" aria-label="Preview language">
              {LANGUAGE_PREVIEWS.map((lang) => {
                const selected = activeLang.code === lang.code;
                return (
                  <button
                    key={lang.code}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    className={`inl-lang-pill ${selected ? "is-active" : ""}`}
                    onClick={() => setActiveLang(lang)}
                  >
                    {lang.label}
                  </button>
                );
              })}
            </div>
            <p className="inl-subtitle" style={{ margin: "0 0 18px" }} lang={activeLang.code}>
              {activeLang.sample}
            </p>
            <div className="inl-lang-pills" aria-label="All 23 supported languages">
              {INDIAN_LANGUAGES_23.map((langName) => (
                <span key={langName} className="inl-lang-pill">
                  {langName}
                </span>
              ))}
            </div>
          </div>
        </section>

        <section id="tools" className="inl-tools" aria-label="Powered by Sarvam AI">
          <div className="inl-tools-head">
            <h2>Powered by Sarvam AI</h2>
            <p>Click any product to open its dedicated tool inside the studio.</p>
          </div>
          <div className="inl-tools-grid">
            {SARVAM_TOOLS.map((tool) => (
              <button
                key={tool.name}
                type="button"
                onClick={() => onOpenTool?.(tool.name)}
                className="inl-tool-card"
              >
                <div className="inl-tool-name">{tool.name}</div>
                <div className="inl-tool-desc">{tool.desc}</div>
              </button>
            ))}
          </div>
        </section>

        <section className="inl-cta-band" aria-label="Get started">
          <div>
            <h2 style={{ margin: "0 0 6px" }}>Ready to turn your reading list into a studio?</h2>
            <p className="inl-section-sub">
              Jump straight into Story desk or compare plans when you need higher usage limits.
            </p>
          </div>
          <div className="inl-cta-row">
            <button type="button" onClick={onOpenPricing} className="inl-btn-ghost">
              View Pricing
            </button>
            <button type="button" onClick={onLaunchStudio} className="inl-btn-primary-lg">
              Launch Studio
            </button>
          </div>
        </section>
      </main>

      <footer className="inl-footer">
        <div className="inl-footer-inner">
          <span>Ink n Lens · Stories Reimagined</span>
          <span>23 Indian Languages · Powered by Sarvam AI</span>
        </div>
      </footer>
    </div>
  );
}
