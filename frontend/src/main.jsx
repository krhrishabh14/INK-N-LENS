import { StrictMode, useCallback, useState } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import AuthGate from "./Auth.jsx";
import "./index.css";

const DEMO_STORAGE_KEY = "ink-n-lens-guest-demo";
const THEME_STORAGE_KEY = "ink-n-lens-theme";

function applyInitialTheme() {
  let theme = "light";
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "dark" || saved === "light") {
      theme = saved;
    } else if (window.matchMedia?.("(prefers-color-scheme: dark)").matches) {
      theme = "dark";
    }
  } catch {}
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "dark" ? "#181B1D" : "#FFFFFF");
}

function readDemoFlag() {
  try {
    return (
      window.location.hash === "#demo" ||
      new URLSearchParams(window.location.search).get("demo") === "1" ||
      window.localStorage.getItem(DEMO_STORAGE_KEY) === "1"
    );
  } catch {
    return false;
  }
}

function writeDemoFlag(enabled) {
  try {
    if (enabled) window.localStorage.setItem(DEMO_STORAGE_KEY, "1");
    else window.localStorage.removeItem(DEMO_STORAGE_KEY);
  } catch {}
}

function Root() {
  const [guestDemo, setGuestDemo] = useState(readDemoFlag);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const enterDemo = useCallback(() => {
    writeDemoFlag(true);
    setGuestDemo(true);
    setAuthModalOpen(false);
  }, []);

  const exitDemoToAuth = useCallback(() => {
    writeDemoFlag(false);
    setGuestDemo(false);
    setAuthModalOpen(true);
  }, []);

  const requireAuth = useCallback(() => {
    setAuthModalOpen(true);
    return true;
  }, []);

  return (
    <AuthGate
      allowGuest={true}
      forceAuth={authModalOpen}
      onContinueAsGuest={enterDemo}
      onCloseAuth={() => setAuthModalOpen(false)}
    >
      {(session) => {
        const isAuthenticated = Boolean(session?.user || session?.token);
        const isGuest = !isAuthenticated;
        return (
          <App
            {...session}
            demoMode={guestDemo || isGuest}
            isGuest={isGuest}
            onRequireAuth={isGuest ? requireAuth : undefined}
            onSignOut={async () => {
              await session?.onSignOut?.();
              writeDemoFlag(false);
              setGuestDemo(false);
              setAuthModalOpen(false);
            }}
            onOpenAuth={exitDemoToAuth}
          />
        );
      }}
    </AuthGate>
  );
}

applyInitialTheme();

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <Root />
  </StrictMode>
);
