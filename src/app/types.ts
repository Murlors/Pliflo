export type DocumentFormat = "pdf" | "docx" | "pptx" | "xlsx" | "markdown" | "image";

export type FontFallback = {
  requested: string;
  actual: string;
};

export type DocumentInfo = {
  path: string;
  printPath: string;
  name: string;
  sizeBytes: number;
  pages: number | null;
  format: DocumentFormat;
  generated: boolean;
  sheetNames?: string[];
  fontFallbacks?: FontFallback[];
};

export type DocumentRenderOptions = {
  xlsxSheet: "all" | number;
  xlsxScale: "fit-width" | "fit-page" | "actual";
  xlsxOrientation: "landscape" | "portrait";
  xlsxHeaders: boolean;
  markdownDensity: "normal" | "compact";
  imageSizing: "fit" | "actual";
};

export type PrinterInfo = { name: string; isDefault: boolean; state: string };

export type PrinterOption = { value: string; label: string; isDefault: boolean };

export type PrinterCapabilities = {
  media: PrinterOption[];
  trays: PrinterOption[];
  qualities: PrinterOption[];
  supportsDuplex: boolean;
  supportsColor: boolean;
};

export type JobState =
  | "queued"
  | "submitting"
  | "submitted"
  | "printing"
  | "blocked"
  | "completed"
  | "cancelled"
  | "unconfirmed"
  | "failed";

export type QueueFilter = "all" | "ready" | "active" | "attention";

export type PrintSettings = {
  copies: number;
  collate: boolean;
  duplex: "none" | "long" | "short";
  color: "auto" | "color" | "grayscale";
  orientation: "auto" | "portrait" | "landscape";
  media: string;
  scale: "fit" | "actual";
  pageRange: string;
  pagesPerSheet: 1 | 2 | 4 | 6 | 9 | 16;
  reverse: boolean;
  pageSet: "all" | "odd" | "even";
  tray: string;
  quality: "printer" | "draft" | "normal" | "high";
};

export type PrintPreset = {
  id: string;
  name: string;
  builtIn?: boolean;
  settings: Partial<PrintSettings>;
};

export type QueueItem = DocumentInfo & {
  id: string;
  /** 始终保持为当前生效的完整打印参数（批次默认 + 单文件定制）。 */
  settings: PrintSettings;
  /** 仅记录当前文件相对批次默认显式修改过的字段，避免批量修改静默覆盖单文件定制。 */
  overrides?: Partial<PrintSettings>;
  renderOptions: DocumentRenderOptions;
  state: JobState;
  preparing?: boolean;
  systemJobId?: string;
  error?: string;
  finishedAt?: number;
  submittedAt?: number;
  submittedPrinter?: string;
  submittedSettings?: PrintSettings;
  systemReasons?: string[];
  systemMessage?: string;
  statusUnavailable?: boolean;
  retryOf?: string;
};

export type PrintStatus = {
  state:
    | "submitted"
    | "printing"
    | "blocked"
    | "completed"
    | "cancelled"
    | "failed"
    | "unknown"
    | "unconfirmed";
  reasons: string[];
  message: string;
};

export type PrinterStatus = {
  state: "idle" | "processing" | "stopped" | "unknown";
  reasons: string[];
  message: string;
};

export type SubmitResult = { jobId: string; raw: string };

export type Theme = "dark" | "light";
export type ThemePreference = "system" | Theme;
export type Locale = "en" | "zh-CN";

export type AppPreferences = {
  theme: ThemePreference;
  printerPreference: "system" | "last";
  restoreBatch: boolean;
  historyRetention: "session" | "30d" | "forever";
};
