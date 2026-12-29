import React from 'react';
import { HIGHLIGHTS, SARVAM_TOOLS } from '../data/sarvamTools';
import '../styles/landingPage.css';

export default function LandingPage({ onLaunchStudio, onOpenTool, onOpenPricing }) {
  return (
    <div className="inl-page">
      <header className="inl-header">
        <div className="inl-header-inner">
          <div className="inl-brand">
            <div className="inl-logo">IL</div>
            <div>
              <div className="inl-brand-title">Ink n Lens</div>
              <div className="inl-brand-sub">Stories Reimagined</div>
            </div>
          </div>

          <nav className="inl-nav">
            <button type="button" onClick={onOpenPricing} className="inl-btn-ghost">
              Pricing
            </button>
            <button type="button" onClick={onLaunchStudio} className="inl-btn-primary">
              Launch Studio
            </button>
          </nav>
        </div>
      </header>

      <main className="inl-main">
        <section className="inl-hero">
          <span className="inl-badge">Indic-First AI Reading Workspace</span>
          <h1 className="inl-h1">Read, translate, and hear any story in Indian languages.</h1>
          <p className="inl-subtitle">
            Ink n Lens turns essays, PDFs, books, and raw notes into guided stories,
            active-recall quizzes, natural voice narration, and multi-model Sarvam AI workflows.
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

        <section className="inl-highlights">
          {HIGHLIGHTS.map((item) => (
            <article key={item.title} className="inl-card">
              <h3>{item.title}</h3>
              <p>{item.body}</p>
            </article>
          ))}
        </section>

        <section id="tools" className="inl-tools">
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
      </main>
    </div>
  );
}
