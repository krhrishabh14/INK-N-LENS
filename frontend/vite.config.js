import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    // The Android app opens this site in the phone's WebView. Android 10 shipped with version 74.
    target: "chrome74",
  },
});
