import type { AppPreferences, DocumentRenderOptions, PrintPreset, PrintSettings } from "./types";

export const DEFAULT_SETTINGS: PrintSettings = {
  copies: 1,
  collate: true,
  duplex: "long",
  color: "auto",
  orientation: "auto",
  media: "A4",
  scale: "fit",
  pageRange: "",
  pagesPerSheet: 1,
  reverse: false,
  pageSet: "all",
  tray: "",
  quality: "printer",
};

export const DEFAULT_RENDER_OPTIONS: DocumentRenderOptions = {
  xlsxSheet: "all",
  xlsxScale: "fit-width",
  xlsxOrientation: "landscape",
  xlsxHeaders: false,
  markdownDensity: "normal",
  imageSizing: "fit",
};

export const DEFAULT_PREFERENCES: AppPreferences = {
  theme: "system",
  printerPreference: "system",
  restoreBatch: true,
  historyRetention: "30d",
};

export const BUILT_IN_PRESETS: readonly PrintPreset[] = [
  {
    id: "office",
    name: "office",
    builtIn: true,
    settings: {
      duplex: "long",
      color: "grayscale",
      scale: "fit",
      pagesPerSheet: 1,
      pageSet: "all",
      reverse: false,
    },
  },
  {
    id: "color-deck",
    name: "color-deck",
    builtIn: true,
    settings: {
      duplex: "none",
      color: "color",
      scale: "fit",
      pagesPerSheet: 1,
      pageSet: "all",
      reverse: false,
    },
  },
  {
    id: "draft-2up",
    name: "draft-2up",
    builtIn: true,
    settings: {
      duplex: "long",
      color: "grayscale",
      scale: "fit",
      pagesPerSheet: 2,
      pageSet: "all",
      reverse: false,
    },
  },
];
