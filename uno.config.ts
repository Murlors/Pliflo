import { presetWind3 } from "@unocss/preset-wind3";
import { defineConfig } from "@unocss/vite";

export default defineConfig({
  presets: [presetWind3()],
  theme: {
    colors: {
      canvas: "var(--canvas)",
      island: "var(--island)",
      surface: "var(--surface)",
      "surface-hover": "var(--surface-hover)",
      line: "var(--line)",
      "line-strong": "var(--line-strong)",
      ink: "var(--ink)",
      muted: "var(--muted)",
      accent: "var(--accent)",
      "accent-ink": "var(--accent-ink)",
      "accent-soft": "var(--accent-soft)",
      "accent-text": "var(--accent-text)",
      "status-ok": "var(--status-ok-fg)",
      "status-warn": "var(--status-warn-fg)",
      "status-err": "var(--status-err-fg)",
    },
  },
});
