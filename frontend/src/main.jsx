import { StrictMode, useCallback, useEffect, useState } from "react";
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

function isLandingRoute() {
  if (typeof window === "undefined") return true;
  const params = new URLSearchParams(window.location.search);
  const view = params.get("view");
  if (view && view !== "landing") return false;
  const path = window.location.pathname.replace(/^\/+|\/+$/g, "");
  return path === "" || path === "landing";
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
  const [onLanding, setOnLanding] = useState(isLandingRoute);

  useEffect(() => {
    const syncRoute = () => setOnLanding(isLandingRoute());
    window.addEventListener("popstate", syncRoute);
    return () => window.removeEventListener("popstate", syncRoute);
  }, []);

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

  const handleSignOut = useCallback(async (sessionSignOut) => {
    await sessionSignOut?.();
    writeDemoFlag(false);
    setGuestDemo(false);
    setAuthModalOpen(false);
  }, []);

  return (
    <AuthGate
      allowGuest={true}
      skipGate={onLanding && !authModalOpen}
      nonBlocking={onLanding && !authModalOpen}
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
            onSignOut={() => handleSignOut(session?.onSignOut)}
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
