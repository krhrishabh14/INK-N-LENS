import { StrictMode, useCallback, useState } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import AuthGate from "./Auth.jsx";
import "./index.css";

const DEMO_STORAGE_KEY = "ink-n-lens-guest-demo";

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
      allowGuest={guestDemo}
      forceAuth={authModalOpen}
      onContinueAsGuest={enterDemo}
      onCloseAuth={() => setAuthModalOpen(false)}
    >
      {(session) => {
        const isAuthenticated = Boolean(session?.user || session?.token);
        return (
          <App
            {...session}
            isGuest={!isAuthenticated && guestDemo}
            onRequireAuth={!isAuthenticated ? requireAuth : undefined}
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

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <Root />
  </StrictMode>
);
