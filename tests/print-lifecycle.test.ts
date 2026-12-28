import { test } from "node:test";
import assert from "node:assert/strict";
import { BUILT_IN_PRESETS, DEFAULT_PREFERENCES, DEFAULT_SETTINGS } from "../src/app/constants";
import { COPY } from "../src/app/i18n";
import {
  applyBatchPatchToItem,
  canRetryJob,
  createQueueItem,
  formatDocumentError,
  isActiveJob,
  isArchivableHistoryItem,
  isPresetCompatible,
  isQueueSortedByNameAsc,
  isValidPageRange,
  matchPresetId,
  normalizeSettingsForCapabilities,
  reorderItems,
  resetItemToBatch,
  retryQueueItem,
  sortQueueItemsByName,
  updateItemOverrides,
} from "../src/lib/print";
import { describeReasons } from "../src/lib/printer-status";
import { loadInitialLocale, loadStoredBatch, loadStoredHistory } from "../src/lib/storage";
import { worksheetColumnPages } from "../src/lib/xlsx-fit";
import type { PrinterCapabilities, QueueItem } from "../src/app/types";
import type { Worksheet } from "@silurus/ooxml/xlsx";

function document(name = "report.pdf"): QueueItem {
  return createQueueItem({
    path: `/source/${name}`,
    printPath: `/source/${name}`,
    name,
    sizeBytes: 1024,
    pages: 4,
    format: "pdf",
    generated: false,
  });
}

void test("unconfirmed output is neither active nor automatically retryable", () => {
  const item = { ...document(), state: "unconfirmed" as const };
  assert.equal(isActiveJob(item), false);
  assert.equal(canRetryJob(item), false);
  assert.match(describeReasons(["job-no-longer-in-queue"], COPY.en)[0], /Check the output/);
});

void test("retry preserves source and submitted settings but creates a fresh preparation attempt", () => {
  const item = document();
  item.state = "failed";
  item.settings.duplex = "long";
  item.submittedSettings = { ...item.settings, duplex: "none", tray: "tray-3", copies: 2 };
  item.systemJobId = "Printer-104";
  item.systemReasons = ["media-empty-report"];
  item.error = "old error";
  item.fontFallbacks = [{ requested: "Calibri", actual: "Arial" }];
  const before = JSON.stringify(item);
  const retry = retryQueueItem(item);
  assert.notEqual(retry.id, item.id);
  assert.equal(retry.path, item.path);
  assert.equal(retry.state, "queued");
  assert.equal(retry.preparing, true);
  assert.equal(retry.printPath, "");
  assert.equal(retry.fontFallbacks, undefined);
  assert.deepEqual(retry.settings, item.submittedSettings);
  assert.equal(retry.systemJobId, undefined);
  assert.equal(retry.systemReasons, undefined);
  assert.equal(retry.error, undefined);
  assert.equal(JSON.stringify(item), before);
});

void test("blocked and accepted jobs cannot be requeued as failures", () => {
  for (const state of ["submitted", "submitting", "printing", "blocked"] as const) {
    const item = { ...document(), state };
    assert.equal(isActiveJob(item), true);
    assert.equal(canRetryJob(item), false);
  }
  assert.equal(canRetryJob({ ...document(), state: "failed" }), true);
  assert.equal(canRetryJob({ ...document(), state: "cancelled" }), true);
  assert.equal(canRetryJob({ ...document(), state: "completed" }), false);
});

void test("restore preserves failures and blocked system jobs instead of silently reprinting", () => {
  const failed = { ...document(), state: "failed", error: "Unreadable source" };
  const blocked = { ...document(), state: "blocked", systemJobId: "Printer-104" };
  const storage = globalThis.localStorage;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: () => JSON.stringify([failed, blocked]),
    },
  });
  try {
    const result = loadStoredBatch(DEFAULT_PREFERENCES);
    assert.equal(result[0].state, "failed");
    assert.equal(result[0].error, "Unreadable source");
    assert.equal(result[1].state, "blocked");
    assert.equal(result[1].systemJobId, "Printer-104");
  } finally {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  }
});

void test("missing paper reports never invent a tray and unknown driver reasons remain visible", () => {
  assert.deepEqual(
    describeReasons(
      ["none", "media-empty-report", "media-empty-warning", "vendor-code"],
      COPY["zh-CN"],
    ),
    ["纸盒缺纸，具体纸盒未知", "vendor-code"],
  );
});

void test("batch updates preserve explicit per-file overrides and allow resetting back to batch", () => {
  const base = { ...DEFAULT_SETTINGS };
  const custom = updateItemOverrides(document("cover.pdf"), base, {
    color: "color",
    duplex: "none",
  });
  assert.deepEqual(custom.overrides, { color: "color", duplex: "none" });

  const nextBatch = { ...base, copies: 3, color: "grayscale" as const };
  const updated = applyBatchPatchToItem(custom, nextBatch);
  assert.equal(updated.settings.copies, 3);
  assert.equal(updated.settings.color, "color");
  assert.equal(updated.settings.duplex, "none");

  const reset = resetItemToBatch(updated, nextBatch);
  assert.equal(reset.overrides, undefined);
  assert.deepEqual(reset.settings, nextBatch);
});

void test("page range validation matches native CUPS constraints", () => {
  assert.equal(isValidPageRange(""), true);
  assert.equal(isValidPageRange("1-3, 5"), true);
  assert.equal(isValidPageRange("0"), false);
  assert.equal(isValidPageRange("5-2"), false);
  assert.equal(isValidPageRange("1,,3"), false);
  assert.equal(isValidPageRange("abc"), false);
});

void test("capability normalization reconciles unsupported media, tray, duplex and color", () => {
  const monoCaps: PrinterCapabilities = {
    media: [{ value: "Letter", label: "US Letter", isDefault: true }],
    trays: [],
    qualities: [{ value: "Normal", label: "Normal", isDefault: true }],
    supportsDuplex: false,
    supportsColor: false,
  };
  const normalized = normalizeSettingsForCapabilities(
    {
      ...DEFAULT_SETTINGS,
      media: "A3",
      tray: "Tray2",
      duplex: "long",
      color: "color",
      quality: "high",
    },
    monoCaps,
  );
  assert.equal(normalized.media, "Letter");
  assert.equal(normalized.tray, "");
  assert.equal(normalized.duplex, "none");
  assert.equal(normalized.color, "auto");
  assert.equal(normalized.quality, "printer");
});

void test("queue reordering moves items cleanly without mutating original array", () => {
  const a = document("a.pdf");
  const b = document("b.pdf");
  const c = document("c.pdf");
  const original = [a, b, c];
  const moved = reorderItems(original, 0, 2);
  assert.deepEqual(
    moved.map((item) => item.name),
    ["b.pdf", "c.pdf", "a.pdf"],
  );
  assert.deepEqual(
    original.map((item) => item.name),
    ["a.pdf", "b.pdf", "c.pdf"],
  );
});

void test("saved English locale stays English even on Chinese system language", () => {
  const storage = globalThis.localStorage;
  const nav = globalThis.navigator;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => "en" },
  });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { language: "zh-CN" },
  });
  try {
    assert.equal(loadInitialLocale(), "en");
  } finally {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: nav });
  }
});

void test("preset matching reflects live settings and printer capability compatibility", () => {
  const fullCaps: PrinterCapabilities = {
    media: [{ value: "A4", label: "A4", isDefault: true }],
    trays: [],
    qualities: [],
    supportsDuplex: true,
    supportsColor: true,
  };
  const simplexMonoCaps: PrinterCapabilities = {
    media: [{ value: "A4", label: "A4", isDefault: true }],
    trays: [],
    qualities: [],
    supportsDuplex: false,
    supportsColor: false,
  };
  const officePreset = BUILT_IN_PRESETS.find((preset) => preset.id === "office")!;
  const colorPreset = BUILT_IN_PRESETS.find((preset) => preset.id === "color-deck")!;
  assert.equal(isPresetCompatible(officePreset, fullCaps), true);
  assert.equal(isPresetCompatible(officePreset, simplexMonoCaps), false);
  assert.equal(isPresetCompatible(colorPreset, simplexMonoCaps), false);

  assert.equal(
    matchPresetId(
      BUILT_IN_PRESETS,
      { ...DEFAULT_SETTINGS, duplex: "long", color: "grayscale", pagesPerSheet: 1 },
      fullCaps,
    ),
    "office",
  );
  assert.equal(
    matchPresetId(
      BUILT_IN_PRESETS,
      { ...DEFAULT_SETTINGS, duplex: "long", color: "grayscale", pagesPerSheet: 1 },
      simplexMonoCaps,
    ),
    null,
  );
  assert.equal(
    matchPresetId(
      BUILT_IN_PRESETS,
      { ...DEFAULT_SETTINGS, duplex: "none", color: "color", pagesPerSheet: 1 },
      fullCaps,
    ),
    "color-deck",
  );
});

void test("natural filename sort orders numbers intuitively and toggles asc/desc without mutation", () => {
  const original = [
    document("chapter-10.pdf"),
    document("chapter-2.pdf"),
    document("chapter-1.pdf"),
  ];
  assert.equal(isQueueSortedByNameAsc(original, "en"), false);

  const asc = sortQueueItemsByName(original, "en");
  assert.deepEqual(
    asc.map((item) => item.name),
    ["chapter-1.pdf", "chapter-2.pdf", "chapter-10.pdf"],
  );
  assert.equal(isQueueSortedByNameAsc(asc, "en"), true);
  // Original array must stay untouched
  assert.deepEqual(
    original.map((item) => item.name),
    ["chapter-10.pdf", "chapter-2.pdf", "chapter-1.pdf"],
  );

  // Sorting an already ascending list flips to descending
  const desc = sortQueueItemsByName(asc, "en");
  assert.deepEqual(
    desc.map((item) => item.name),
    ["chapter-10.pdf", "chapter-2.pdf", "chapter-1.pdf"],
  );
  assert.equal(isQueueSortedByNameAsc(desc, "en"), false);
});

void test("document preparation errors map known OOXML error codes into actionable localized guidance", () => {
  const legacySubset = Object.assign(new Error("Input is outside the source's supported subset."), {
    code: "unsupported-content",
    details: { format: "doc", reason: "source-subset" },
  });
  assert.match(formatDocumentError(legacySubset, "承诺书.doc", COPY["zh-CN"]), /\.docx/);
  assert.match(formatDocumentError(legacySubset, "memo.doc", COPY.en), /\.docx/);

  const encrypted = Object.assign(new Error("Encrypted"), { code: "unsupported-encryption" });
  assert.equal(
    formatDocumentError(encrypted, "secret.docx", COPY["zh-CN"]),
    COPY["zh-CN"].errorEncryptedDocument,
  );

  const notOoxml = Object.assign(new Error("Not OOXML"), { code: "not-ooxml" });
  assert.equal(
    formatDocumentError(notOoxml, "fake.docx", COPY.en),
    COPY.en.errorInvalidOfficeDocument,
  );

  assert.equal(formatDocumentError(new Error("Disk full"), "a.pdf", COPY.en), "Disk full");
});

void test("worksheetColumnPages slices oversized columns horizontally instead of throwing", () => {
  // With fallback MDW = 8, width = 10 -> 80px, width = 200 -> 1600px.
  const sheet = {
    defaultColWidth: 10,
    colWidths: { 2: 200 },
    rows: [],
    rowHeights: {},
    defaultRowHeight: 15,
  } as unknown as Worksheet;

  const pages = worksheetColumnPages(sheet, 3, 600, 1, false);
  assert.deepEqual(pages, [
    { col: 1, cols: 1 },
    { col: 2, cols: 1, offsetPx: 0, sliceWidthPx: 600 },
    { col: 2, cols: 1, offsetPx: 600, sliceWidthPx: 600 },
    { col: 2, cols: 1, offsetPx: 1200, sliceWidthPx: 400 },
    { col: 3, cols: 1 },
  ]);
});

void test("print history excludes local preparation failures while preserving submitted attempts", () => {
  const localParseFailed: QueueItem = {
    ...document("legacy.doc"),
    state: "failed",
    error: "Unsupported legacy .doc feature",
    finishedAt: Date.now(),
  };
  const submitFailed: QueueItem = {
    ...document("report.pdf"),
    state: "failed",
    submittedPrinter: "Office_Printer",
    submittedAt: Date.now(),
    error: "lp exited with 1",
    finishedAt: Date.now(),
  };
  const legacyJobFailure: QueueItem = {
    ...document("old.pdf"),
    state: "failed",
    error: "macOS accepted the print job but returned an unrecognized job id: Office-42",
    finishedAt: Date.now(),
  };

  assert.equal(isArchivableHistoryItem(localParseFailed), false);
  assert.equal(isArchivableHistoryItem(submitFailed), true);

  const storage = globalThis.localStorage;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: () => JSON.stringify([localParseFailed, submitFailed, legacyJobFailure]),
    },
  });
  try {
    const loaded = loadStoredHistory(DEFAULT_PREFERENCES);
    assert.deepEqual(
      loaded.map((item) => item.name),
      ["report.pdf", "old.pdf"],
    );
  } finally {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  }
});
