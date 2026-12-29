import React, { useCallback, useEffect, useState } from 'react';
import LandingPage from '../components/LandingPage';

const THEME_STORAGE_KEY = 'ink-n-lens-theme';

function readInitialTheme(propTheme) {
  if (propTheme === 'light' || propTheme === 'dark') return propTheme;
  if (typeof document !== 'undefined') {
    const attr = document.documentElement.dataset.theme;
    if (attr === 'light' || attr === 'dark') return attr;
  }
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
    if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) return 'dark';
  } catch {}
  return 'dark';
}

function applyTheme(nextTheme) {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = nextTheme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', nextTheme === 'dark' ? '#0b0d11' : '#f6f7f9');
  }
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
  } catch {}
}

export default function LandingRoute({
  onNavigate,
  onLaunchStudio,
  onOpenTool,
  onOpenPricing,
  theme: propTheme,
  onToggleTheme: propToggleTheme,
}) {
  const [localTheme, setLocalTheme] = useState(() => readInitialTheme(propTheme));

  const activeTheme =
    propTheme === 'light' || propTheme === 'dark' ? propTheme : localTheme;

  useEffect(() => {
    applyTheme(activeTheme);
  }, [activeTheme]);

  const handleToggleTheme = useCallback(() => {
    if (typeof propToggleTheme === 'function') {
      propToggleTheme();
      return;
    }
    setLocalTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      return next;
    });
  }, [propToggleTheme]);

  const navigateTo = useCallback(
    (path, state) => {
      if (typeof onNavigate === 'function') {
        onNavigate(path, state);
        return;
      }
      if (typeof window !== 'undefined') {
        const url = state?.tool
          ? `${path}?tool=${encodeURIComponent(state.tool)}`
          : path;
        window.history.pushState(state ?? null, '', url);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }
    },
    [onNavigate]
  );

  const handleLaunchStudio = useCallback(() => {
    if (typeof onLaunchStudio === 'function') {
      onLaunchStudio();
      return;
    }
    navigateTo('/studio');
  }, [onLaunchStudio, navigateTo]);

  const handleOpenTool = useCallback(
    (toolName) => {
      if (typeof onOpenTool === 'function') {
        onOpenTool(toolName);
        return;
      }
      navigateTo('/studio', { tool: toolName });
    },
    [onOpenTool, navigateTo]
  );

  const handleOpenPricing = useCallback(() => {
    if (typeof onOpenPricing === 'function') {
      onOpenPricing();
      return;
    }
    navigateTo('/pricing');
  }, [onOpenPricing, navigateTo]);

  return (
    <LandingPage
      onLaunchStudio={handleLaunchStudio}
      onOpenTool={handleOpenTool}
      onOpenPricing={handleOpenPricing}
      theme={activeTheme}
      onToggleTheme={handleToggleTheme}
    />
  );
}
