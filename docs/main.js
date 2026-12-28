const LATEST_RELEASE_URL = "https://github.com/Murlors/Pliflo/releases/latest";
const RELEASE_API_URL = "https://api.github.com/repos/Murlors/Pliflo/releases/latest";
const RELEASE_CACHE_KEY = "pliflo_latest_release_v1";
const RELEASE_CACHE_TTL_MS = 15 * 60 * 1000;

const RELEASES = {
  version: "",
  checksumUrl: LATEST_RELEASE_URL,
  assets: {
    macArm: {
      url: LATEST_RELEASE_URL,
      fileName: "aarch64.dmg",
      zh: "下载 macOS 版",
      en: "Download for macOS",
    },
    macIntel: {
      url: LATEST_RELEASE_URL,
      fileName: "x64.dmg",
      zh: "下载 macOS (Intel)",
      en: "Download macOS (Intel)",
    },
    winSetup: {
      url: LATEST_RELEASE_URL,
      fileName: "x64-setup.exe",
      zh: "下载 Windows 预览版",
      en: "Download Windows Preview",
    },
    winPortable: {
      url: LATEST_RELEASE_URL,
      fileName: "x64-portable.exe",
      zh: "下载 Windows 便携版",
      en: "Download Windows Portable",
    },
  },
};

const I18N = {
  zh: {
    pageTitle: "Pliflo — 本地批量打印工具 | 混排文档一次落纸",
    skipToContent: "跳到正文",
    primaryNavAria: "主导航",
    navFormats: "格式边界",
    navWorkflow: "批量体验",
    navDownloads: "下载安装",
    langToggleAria: "切换到英文",
    chaosPlateAlt: "一叠杂乱的 Word、Excel、PDF 与 PPT 打印弹窗被粉色马克笔大叉划掉",
    heroTitleLead: "别再一个个打开软件",
    heroTitleAccent: "打印了！",
    heroBody: "把杂乱文档一把拖进 Pliflo，单份微调双面与纸盒，本地直接送进打印机。",
    heroSubnote: "Apple 芯片 / Intel / Windows 11 预览 · 纯本地零上传",
    flowPlateAlt:
      "手绘青色荧光轨迹将 DOCX、XLSX、PPTX、PDF 与 Markdown 文档卷入 Pliflo 打印整理机，输出三叠标明双面、适应页宽与灰度状态的整齐纸张",
    flowTagsAria: "打印批次示例状态",
    flowTag1: "#1 双面 2 份 · 已完成",
    flowTag2: "#2 横向适应页宽 · 打印中",
    flowTag3: "#3 灰度单面 · 已提交",
    formatsBoardTitle: "全格式本地直出（附诚实边界）",
    formatsTabAria: "查看支持格式详情",
    formatsBoardNote: "不依赖云端，Windows 目前为预览版",
    installBoardTitle: "macOS 首次打开两步走",
    miniAlertAria: "macOS 首次打开拦截弹窗示意",
    miniAlertMsg: "无法打开“Pliflo”",
    miniBtnDone: "完成",
    miniBtnTrash: "移到废纸篓",
    step1Callout: "先点完成",
    step2Line1: "系统设置 →",
    step2Line2: "隐私与安全性",
    step2Line3: "→ 点「仍要打开」",
    ledgerHeading: "每种格式怎么在本地处理，边界也说清楚",
    ledgerDesc: "点击上方或下方任意格式标签，查看真实的本地转换链路与不夸大的适用边界。",
    boundaryLabel: "诚实边界",
    workflowHeading: "整批一套默认，单份随时单独改",
    workflowDesc:
      "改批量默认值不会悄悄覆盖你为某个文件单独定好的参数；每份文档作为独立系统任务提交，排队、打印中、已完成、取消与失败分开如实显示。",
    playgroundAria: "批量打印与单份覆写交互演示",
    pgQueueTitle: "演示批次（点文档切换）",
    pgPreviewTitle: "纸面排版示意",
    pgControlsTitle: "参数作用范围",
    scopeAria: "设置范围",
    scopeBatch: "整批默认",
    scopeFile: "仅当前文件",
    ctrlCopies: "份数",
    decCopies: "减少份数",
    incCopies: "增加份数",
    ctrlOrientation: "方向",
    orientPortrait: "纵向",
    orientLandscape: "横向",
    ctrlDuplex: "单双面",
    duplexSingle: "单面",
    duplexLong: "双面长边",
    ctrlColor: "色彩",
    colorColor: "彩色",
    colorGray: "灰度",
    resetOverride: "恢复跟随整批",
    demoNote: "演示样本 · 不触发真实打印",
    downloadsHeading: "下载最新版本",
    downloadsDesc:
      "macOS 自 v2.0.0 起纯 Rust 零外部动态库，最低 macOS 11.0。Windows 11 x64 目前提供实验预览版。",
    dlMacArmTitle: "macOS · Apple Silicon（M1 / M2 / M3 / M4）",
    dlMacArmSuffix: "正式支持 · 零外部动态库",
    dlMacIntelTitle: "macOS · Intel 芯片",
    dlMacIntelSuffix: "正式支持 · 零外部动态库",
    dlWinSetupTitle: "Windows 11 x64 · 安装版（实验预览）",
    dlWinSetupSuffix: "未签名 · 缺失时自动下载 WebView2",
    dlWinPortTitle: "Windows 11 x64 · 免安装便携版（实验预览）",
    dlWinPortSuffix: "需已装 WebView2 · 物理打印机待验证",
    dlBtn: "下载 DMG",
    dlBtnExe: "下载 EXE",
    checksumLink: "查看 SHA256SUMS.txt 校验文件",
    allReleasesLink: "全部 GitHub Releases",
    installDetailHeading: "macOS 首次打开提示「Apple 无法验证」怎么处理？",
    installDetailIntro:
      "Pliflo 开源发布包使用临时签名、未经 Apple 付费公证，仅首次启动时系统会拦截。先把 Pliflo.app 拖进「应用程序（Applications）」，再按下面两步做即可：",
    installStepOne: "双击打开弹出「未打开“Pliflo.app”」时，点击「完成」（不要点「移到废纸篓」）。",
    installStepTwo:
      "打开「系统设置 → 隐私与安全性」，滑到底部「安全性」区域，点击「仍要打开」并验证密码或触控 ID。",
    terminalSummary: "或者用一行终端命令解除隔离标记（同样仅首次需要）",
    copyCmd: "复制命令",
    copiedCmd: "已复制",
    copiedAnnounce: "终端命令已复制到剪贴板",
    faqHeading: "常见问题",
    faqQ1: "我的合同、简历或报表会上传到服务器吗？",
    faqA1:
      "完全不会。Pliflo 没有后端服务器、账号体系或云端转换服务。所有文档解析、临时 PDF 生成、预览和系统打印队列通信都在你的本机完成，临时文件也仅存放在系统临时渲染目录中并自动清理。",
    faqQ2: "「已提交」和「已完成」为什么要分开显示？",
    faqA2:
      "「已提交」只代表操作系统打印队列收下了这份任务，不代表纸已经打出来。Pliflo 通过系统打印接口（macOS libcups / Windows 打印假脱机）分别追踪排队、打印中、暂停告警、取消和系统报告完成状态，避免把“提交成功”误报成“已经印完”。",
    faqQ3: "Office 文档排版偶尔和 Word / Excel 略有差异是正常的吗？",
    faqA3:
      "是的。Pliflo 为了保持轻量化和本地化，不内置庞大字体库，也不捆绑完整的 Office 引擎；缺少本机字体时会按系统字体回退，XLSX 也采用务实的已用区域与缩放分页模型。打印前直接看中间的 PDF 预览，确认版面无误再提交。",
    faqQ4: "从打印队列移除文件，会删掉电脑里的原文件吗？",
    faqA4:
      "绝不会。Pliflo 只读取原文件并生成临时打印产物，从队列移除条目或清理历史记录都不会修改或删除你的任何原始文件。",
    footerTagline: "纯本地运行 · 零上传 · 零遥测",
    footerNotices: "第三方许可说明",
  },
  en: {
    pageTitle: "Pliflo — Local Batch Document Printing for macOS",
    skipToContent: "Skip to content",
    primaryNavAria: "Primary",
    navFormats: "Formats",
    navWorkflow: "Workflow",
    navDownloads: "Download",
    langToggleAria: "Switch to Simplified Chinese",
    chaosPlateAlt:
      "Tangled Word, Excel, PDF, and PowerPoint print dialogs crossed out in pink marker",
    heroTitleLead: "Stop printing files ",
    heroTitleAccent: "one by one!",
    heroBody:
      "Drop mixed local documents into Pliflo, override duplex or trays per file, and send clean print jobs straight to your printer.",
    heroSubnote: "Apple Silicon / Intel / Windows 11 Preview · Local-only, Zero Upload",
    flowPlateAlt:
      "Teal marker ribbon pulling DOCX, XLSX, PPTX, PDF, and Markdown sheets through a hand-drawn Pliflo box into neatly stacked prints with status tags",
    flowTagsAria: "Sample batch job states",
    flowTag1: "#1 Duplex ×2 · Completed",
    flowTag2: "#2 Landscape Fit · Printing",
    flowTag3: "#3 Grayscale · Submitted",
    formatsBoardTitle: "All-local formats (honest limits)",
    formatsTabAria: "Inspect supported formats",
    formatsBoardNote: "No cloud service · Windows 11 x64 is preview",
    installBoardTitle: "macOS first launch in 2 steps",
    miniAlertAria: "macOS Gatekeeper first-launch dialog illustration",
    miniAlertMsg: "“Pliflo” Not Opened",
    miniBtnDone: "Done",
    miniBtnTrash: "Move to Trash",
    step1Callout: "Click Done first",
    step2Line1: "System Settings →",
    step2Line2: "Privacy & Security",
    step2Line3: "→ Open Anyway",
    ledgerHeading: "How each format runs locally, and where the limits sit",
    ledgerDesc:
      "Select any format to inspect the exact local conversion pipeline and honest layout boundaries.",
    boundaryLabel: "Honest boundary",
    workflowHeading: "One batch default, per-file overrides whenever needed",
    workflowDesc:
      "Changing batch defaults never overwrites files you customized. Every file submits as its own OS print job so queued, printing, completed, cancelled, and failed states stay distinct.",
    playgroundAria: "Interactive batch defaults and per-file override walkthrough",
    pgQueueTitle: "Sample batch (click a file)",
    pgPreviewTitle: "Sheet layout preview",
    pgControlsTitle: "Settings scope",
    scopeAria: "Settings scope",
    scopeBatch: "Entire batch",
    scopeFile: "Current file",
    ctrlCopies: "Copies",
    decCopies: "Decrease copies",
    incCopies: "Increase copies",
    ctrlOrientation: "Orientation",
    orientPortrait: "Portrait",
    orientLandscape: "Landscape",
    ctrlDuplex: "Sides",
    duplexSingle: "Single",
    duplexLong: "Duplex",
    ctrlColor: "Color",
    colorColor: "Color",
    colorGray: "Grayscale",
    resetOverride: "Reset to batch defaults",
    demoNote: "Illustrative data · never prints",
    downloadsHeading: "Download latest release",
    downloadsDesc:
      "macOS packages bundle zero external dynamic libraries (macOS 11.0+). Windows 11 x64 builds are currently experimental previews.",
    dlMacArmTitle: "macOS · Apple Silicon (M1 / M2 / M3 / M4)",
    dlMacArmSuffix: "Supported · Zero external dylibs",
    dlMacIntelTitle: "macOS · Intel",
    dlMacIntelSuffix: "Supported · Zero external dylibs",
    dlWinSetupTitle: "Windows 11 x64 · Installer (Preview)",
    dlWinSetupSuffix: "Unsigned · Fetches WebView2 if missing",
    dlWinPortTitle: "Windows 11 x64 · Portable EXE (Preview)",
    dlWinPortSuffix: "Requires WebView2 · Physical printers unverified",
    dlBtn: "Download DMG",
    dlBtnExe: "Download EXE",
    checksumLink: "Verify with SHA256SUMS.txt",
    allReleasesLink: "All GitHub Releases",
    installDetailHeading: 'macOS says "Apple could not verify Pliflo.app"?',
    installDetailIntro:
      "Open-source releases use ad-hoc signing without Apple notarization, so macOS prompts once on first launch. Drag Pliflo.app into Applications first, then:",
    installStepOne: 'Click "Done" on the alert dialog (do not click "Move to Trash").',
    installStepTwo:
      'Open System Settings → Privacy & Security, scroll to Security, and click "Open Anyway".',
    terminalSummary: "Or clear the quarantine attribute with one Terminal command",
    copyCmd: "Copy command",
    copiedCmd: "Copied",
    copiedAnnounce: "Terminal command copied to clipboard",
    faqHeading: "Frequently asked questions",
    faqQ1: "Are my documents ever uploaded to a server?",
    faqA1:
      "Never. Pliflo has no server, account system, or cloud conversion service. Document parsing, temporary PDF generation, previewing, and OS queue tracking stay strictly on your machine.",
    faqQ2: 'Why separate "Submitted" from "Completed"?',
    faqA2:
      "Accepting a job into the OS spooler does not prove ink hit paper. Pliflo queries libcups on macOS (and the Windows spooler on preview builds) to distinguish queued, printing, blocked, cancelled, and system-completed jobs honestly.",
    faqQ3: "Why can Office layouts differ slightly from Word or Excel?",
    faqA3:
      "To stay lightweight and offline, Pliflo ships no font pack and no full Office suite. Missing local fonts fall back to system fonts, and XLSX uses a pragmatic used-range scaling model. Always check the in-app PDF preview before printing.",
    faqQ4: "Does removing a file from the queue delete my original file?",
    faqA4:
      "Never. Pliflo only reads source files to prepare temporary printable artifacts under system temp storage; removing items or clearing history never touches your original files.",
    footerTagline: "Local-only · Zero upload · Zero telemetry",
    footerNotices: "Third-Party Notices",
  },
};

const FORMATS = {
  pdf: {
    zh: {
      title: "PDF · 原文件直出",
      pipeline:
        "直接使用原始 PDF 作为可打印文档，macOS 通过系统 CoreGraphics 快速读取页数（其余平台使用 lopdf），无需重编码也不上传云端。",
      boundary:
        "加密或损坏的 PDF 会明确标为失败文档并保留系统原因，不会中断同一批次里其余文档的准备与提交。",
    },
    en: {
      title: "PDF · Used directly",
      pipeline:
        "Submitted straight from the original PDF file with fast page counting via CoreGraphics on macOS (and lopdf elsewhere), with zero re-encoding.",
      boundary:
        "Corrupted or encrypted PDFs stay visible as failed entries with explicit errors without aborting the rest of the batch.",
    },
  },
  docx: {
    zh: {
      title: "DOCX / DOC · 本地矢量 PDF 排版",
      pipeline:
        "使用本地 @silurus/ooxml（含旧版 DOC 插件）解析与分页，经 Canvas 指令记录后由纯 Rust（krilla + parley）生成矢量 PDF，保留清晰可搜索文字。",
      boundary:
        "应用不附带字体，缺失字体会回退到本地系统字体并可能影响换行；不承诺与 Word 或 WPS 像素级一致。",
    },
    en: {
      title: "DOCX / DOC · Local vector PDF",
      pipeline:
        "Parsed and paginated locally with @silurus/ooxml (plus legacy DOC support), then replayed in pure Rust (krilla + parley) into a searchable vector PDF.",
      boundary:
        "Fonts are not bundled; missing fonts fall back to system fonts and can shift line breaks. Pixel parity with Word or WPS is not promised.",
    },
  },
  pptx: {
    zh: {
      title: "PPTX / PPT · 保留原生幻灯片尺寸",
      pipeline:
        "通过本地 @silurus/ooxml 渲染每一页幻灯片并保留原始宽高比例，由纯 Rust 输出为矢量临时 PDF，进入统一的预览与多合一/缩放打印设置。",
      boundary: "极少数超出渲染器支持子集的复杂绘制操作会明确报错提醒，绝不静默丢弃页面内容。",
    },
    en: {
      title: "PPTX / PPT · Native slide geometry",
      pipeline:
        "Each slide renders locally via @silurus/ooxml while preserving slide aspect ratio, then enters the unified preview, N-up, and scaling pipeline.",
      boundary:
        "Unsupported Canvas drawing operations fail visibly instead of silently dropping elements from your slides.",
    },
  },
  xlsx: {
    zh: {
      title: "XLSX / XLS · 务实的已用区域缩放模型",
      pipeline:
        "支持选择可见工作表、适应页宽 / 适应整页 / 100% 缩放、纸张横纵向、可选行号列标、冻结首行跨页重复，以及 100% 模式下的宽列水平切片续打。",
      boundary:
        "这是面向日常办公的务实分页模型，不等同于完整 Excel 打印引擎，不保证还原自定义打印区域与全部 Excel 页面布局设置。",
    },
    en: {
      title: "XLSX / XLS · Pragmatic used-range scaling",
      pipeline:
        "Supports visible sheet selection, fit-width / fit-page / 100% scale, landscape/portrait orientation, row/column headers, repeating frozen header rows, and wide-column horizontal slicing.",
      boundary:
        "Intentionally pragmatic rather than a full Excel print engine: Excel-specific print areas and every page-layout directive are not guaranteed.",
    },
  },
  markdown: {
    zh: {
      title: "Markdown · 纯 Rust 原生排版直出",
      pipeline:
        "绕过 WebView，直接由 Rust 后台线程（pulldown-cmark + parley + krilla）排版生成矢量 PDF，支持富文本、跨页代码块与表格、本地相对路径图片与排版密度切换。",
      boundary:
        "为保护隐私与离线稳定，不会自动联网拉取远程图片；本地相对路径图片和内联 data:image/* 图片可正常嵌入。",
    },
    en: {
      title: "Markdown · Pure-Rust native layout",
      pipeline:
        "Bypasses WebView entirely using pulldown-cmark + parley + krilla in Rust, supporting inline styles, multi-page code blocks, tables, local images, and density controls.",
      boundary:
        "Remote Markdown images are never fetched over the network; local relative images and inline data:image/* images embed cleanly.",
    },
  },
  images: {
    zh: {
      title: "PNG / JPG / WebP / GIF / BMP · 纯 Rust 零重编码直出",
      pipeline:
        "由 Rust 原生直接嵌入 PNG、JPEG、GIF、WebP（零重编码）以及 24/32 位 BMP 到临时 PDF，提供适应纸张或实际尺寸两种输出模式。",
      boundary: "当图片缺少可靠物理密度（DPI）元数据时，「实际大小」模式统一按 96 DPI 计算尺寸。",
    },
    en: {
      title: "PNG / JPG / WebP / GIF / BMP · Zero-reencode Rust embedding",
      pipeline:
        "Embeds PNG, JPEG, GIF, and WebP without re-encoding (plus 24/32-bit BMP) directly in Rust with fit-page or actual-size output modes.",
      boundary:
        "When reliable physical density metadata is unavailable, actual-size mode calculates dimensions at 96 DPI.",
    },
  },
};

const state = {
  lang: "zh",
  platform: "macArm",
  activeFormat: "pdf",
  scope: "file",
  selectedDocId: "xlsx",
  batchDefaults: {
    copies: 1,
    orientation: "portrait",
    duplex: "long",
    color: "color",
  },
  docs: [
    {
      id: "pdf",
      zhName: "合同_终版.pdf",
      enName: "Contract_Final.pdf",
      pages: 12,
      statusKey: "done",
      overrides: { copies: 2 },
    },
    {
      id: "docx",
      zhName: "年度报告.docx",
      enName: "Annual_Report.docx",
      pages: 18,
      statusKey: "printing",
      overrides: {},
    },
    {
      id: "xlsx",
      zhName: "预算明细.xlsx",
      enName: "Budget_2026.xlsx",
      pages: 4,
      statusKey: "ready",
      overrides: { orientation: "landscape", duplex: "single" },
    },
    {
      id: "md",
      zhName: "会议纪要.md",
      enName: "Meeting_Notes.md",
      pages: 3,
      statusKey: "submitted",
      overrides: { color: "gray" },
    },
  ],
};

function detectPlatform() {
  const ua = navigator.userAgent || "";
  if (/Windows/i.test(ua)) return "winSetup";
  return "macArm";
}

function getDocEffective(doc) {
  return { ...state.batchDefaults, ...doc.overrides };
}

function getSelectedDoc() {
  return state.docs.find((d) => d.id === state.selectedDocId) || state.docs[0];
}

function statusLabel(key) {
  const map = {
    zh: { done: "已完成", printing: "打印中", submitted: "已提交", ready: "已就绪" },
    en: { done: "Completed", printing: "Printing", submitted: "Submitted", ready: "Ready" },
  };
  return map[state.lang][key];
}

function renderReleaseLinks() {
  const dict = I18N[state.lang];
  const primaryLink = document.getElementById("primary-download");
  const primaryLabel = document.getElementById("primary-download-label");
  const target = RELEASES.assets[state.platform] || RELEASES.assets.macArm;
  if (primaryLink && primaryLabel) {
    primaryLink.href = target.url;
    primaryLabel.textContent = target[state.lang];
  }

  const versionBadge = document.getElementById("release-version-badge");
  const footerVersion = document.getElementById("footer-version");
  if (versionBadge) {
    versionBadge.textContent = RELEASES.version;
    versionBadge.hidden = !RELEASES.version;
  }
  if (footerVersion) {
    footerVersion.textContent = RELEASES.version;
    footerVersion.hidden = !RELEASES.version;
  }

  const suffixKeys = {
    macArm: "dlMacArmSuffix",
    macIntel: "dlMacIntelSuffix",
    winSetup: "dlWinSetupSuffix",
    winPortable: "dlWinPortSuffix",
  };

  for (const [key, asset] of Object.entries(RELEASES.assets)) {
    const linkEl = document.querySelector(`[data-release-asset="${key}"]`);
    if (linkEl) linkEl.setAttribute("href", asset.url);
    const metaEl = document.querySelector(`[data-release-meta="${key}"]`);
    if (metaEl) metaEl.textContent = `${asset.fileName} · ${dict[suffixKeys[key]]}`;
  }

  const checksumLink = document.getElementById("checksum-link");
  if (checksumLink) checksumLink.setAttribute("href", RELEASES.checksumUrl);
}

function applyReleasePayload(data) {
  if (!data || typeof data.tag_name !== "string") return;
  RELEASES.version = data.tag_name;
  const assets = Array.isArray(data.assets) ? data.assets : [];

  const matchAsset = (predicate) =>
    assets.find(
      (item) =>
        item &&
        typeof item.name === "string" &&
        typeof item.browser_download_url === "string" &&
        predicate(item.name),
    );

  const pairs = [
    ["macArm", (name) => /aarch64\.dmg$/i.test(name)],
    ["macIntel", (name) => /x64\.dmg$/i.test(name)],
    ["winSetup", (name) => /x64-setup\.exe$/i.test(name)],
    ["winPortable", (name) => /x64-portable\.exe$/i.test(name)],
  ];

  for (const [key, predicate] of pairs) {
    const found = matchAsset(predicate);
    if (found) {
      RELEASES.assets[key].url = found.browser_download_url;
      RELEASES.assets[key].fileName = found.name;
    }
  }

  const checksum = matchAsset((name) => /^SHA256SUMS\.txt$/i.test(name));
  if (checksum) RELEASES.checksumUrl = checksum.browser_download_url;

  renderReleaseLinks();
}

async function hydrateLatestRelease() {
  if (location.protocol !== "http:" && location.protocol !== "https:") return;
  try {
    const cachedRaw = sessionStorage.getItem(RELEASE_CACHE_KEY);
    if (cachedRaw) {
      const cached = JSON.parse(cachedRaw);
      if (cached && Date.now() - cached.ts < RELEASE_CACHE_TTL_MS && cached.data) {
        applyReleasePayload(cached.data);
        return;
      }
    }
  } catch {
    // Ignore storage errors in restricted browsing modes
  }

  try {
    const res = await fetch(RELEASE_API_URL, {
      headers: { Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return;
    const data = await res.json();
    applyReleasePayload(data);
    try {
      sessionStorage.setItem(RELEASE_CACHE_KEY, JSON.stringify({ ts: Date.now(), data }));
    } catch {
      // Ignore storage quota errors
    }
  } catch {
    // Silent fallback to https://github.com/Murlors/Pliflo/releases/latest
  }
}

function renderFormatInspector(scrollTab = false) {
  const info = FORMATS[state.activeFormat][state.lang];
  const titleEl = document.getElementById("format-panel-title");
  const pipeEl = document.getElementById("format-panel-pipeline");
  const boundEl = document.getElementById("format-panel-boundary");
  const panelEl = document.getElementById("format-panel");
  if (titleEl) titleEl.textContent = info.title;
  if (pipeEl) pipeEl.textContent = info.pipeline;
  if (boundEl) boundEl.textContent = info.boundary;
  if (panelEl) panelEl.setAttribute("aria-labelledby", `tab-${state.activeFormat}`);

  document.querySelectorAll(".format-chips [data-format]").forEach((btn) => {
    const active = btn.getAttribute("data-format") === state.activeFormat;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  });

  document.querySelectorAll(".ledger-tabs [role='tab']").forEach((tab) => {
    const active = tab.getAttribute("data-format") === state.activeFormat;
    tab.setAttribute("aria-selected", String(active));
    tab.setAttribute("tabindex", active ? "0" : "-1");
    if (active && scrollTab) {
      tab.scrollIntoView({ block: "nearest", inline: "nearest", container: "nearest" });
    }
  });
}

function renderPlayground() {
  const list = document.getElementById("pg-doc-list");
  if (!list) return;

  const items = state.docs.map((doc) => {
    const eff = getDocEffective(doc);
    const overrideCount = Object.keys(doc.overrides).length;
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pg-doc-btn" + (doc.id === state.selectedDocId ? " is-selected" : "");
    btn.setAttribute("aria-pressed", String(doc.id === state.selectedDocId));

    const name = state.lang === "zh" ? doc.zhName : doc.enName;
    const stateCls =
      doc.statusKey === "done"
        ? "pg-doc-state pg-doc-state--done"
        : doc.statusKey === "printing"
          ? "pg-doc-state pg-doc-state--printing"
          : "pg-doc-state";

    const meta =
      state.lang === "zh"
        ? `${doc.pages} 页 · ${eff.copies} 份 · ${overrideCount > 0 ? `独立覆写 ${overrideCount} 项` : "跟随整批"}`
        : `${doc.pages}p · ×${eff.copies} · ${overrideCount > 0 ? `${overrideCount} custom` : "Batch default"}`;

    const topRow = document.createElement("span");
    topRow.className = "pg-doc-top";

    const nameSpan = document.createElement("span");
    nameSpan.textContent = name;

    const stateSpan = document.createElement("span");
    stateSpan.className = stateCls;
    stateSpan.textContent = statusLabel(doc.statusKey);

    topRow.append(nameSpan, stateSpan);

    const metaSpan = document.createElement("span");
    metaSpan.className = "pg-doc-meta";
    metaSpan.textContent = meta;

    btn.append(topRow, metaSpan);
    btn.addEventListener("click", () => {
      state.selectedDocId = doc.id;
      renderPlayground();
    });
    li.appendChild(btn);
    return li;
  });

  list.replaceChildren(...items);

  const doc = getSelectedDoc();
  const eff = getDocEffective(doc);
  const activeSettings = state.scope === "batch" ? state.batchDefaults : eff;

  const paper = document.getElementById("pg-paper");
  const paperName = document.getElementById("pg-paper-name");
  const paperMeta = document.getElementById("pg-paper-meta");
  const paperFooter = document.getElementById("pg-paper-footer");
  const summary = document.getElementById("pg-sheet-summary");

  if (paper) {
    paper.setAttribute("data-orientation", eff.orientation);
    paper.setAttribute("data-color", eff.color);
  }
  if (paperName) paperName.textContent = state.lang === "zh" ? doc.zhName : doc.enName;
  if (paperMeta)
    paperMeta.textContent = state.lang === "zh" ? `${doc.pages} 页` : `${doc.pages} pages`;

  const dict = I18N[state.lang];
  const duplexText = eff.duplex === "long" ? dict.duplexLong : dict.duplexSingle;
  const colorText = eff.color === "gray" ? dict.colorGray : dict.colorColor;
  const orientText = eff.orientation === "landscape" ? dict.orientLandscape : dict.orientPortrait;

  if (paperFooter) {
    paperFooter.textContent =
      state.lang === "zh"
        ? `${orientText} · ${duplexText} · ${eff.copies} 份 · ${colorText}`
        : `${orientText} · ${duplexText} · ×${eff.copies} · ${colorText}`;
  }

  const sheetsPerCopy = eff.duplex === "long" ? Math.ceil(doc.pages / 2) : doc.pages;
  const totalSheets = sheetsPerCopy * eff.copies;
  const overrideCount = Object.keys(doc.overrides).length;
  if (summary) {
    summary.textContent =
      state.lang === "zh"
        ? `预计用纸 ${totalSheets} 张 · ${overrideCount > 0 ? `当前文件已独立覆写 ${overrideCount} 项` : "当前文件继承整批默认"}`
        : `Est. ${totalSheets} sheets · ${overrideCount > 0 ? `${overrideCount} custom override(s)` : "Inherits batch defaults"}`;
  }

  const setPressed = (id, active) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.toggle("is-active", active);
    el.setAttribute("aria-pressed", String(active));
  };

  setPressed("scope-batch", state.scope === "batch");
  setPressed("scope-file", state.scope === "file");
  setPressed("orient-portrait", activeSettings.orientation === "portrait");
  setPressed("orient-landscape", activeSettings.orientation === "landscape");
  setPressed("duplex-single", activeSettings.duplex === "single");
  setPressed("duplex-long", activeSettings.duplex === "long");
  setPressed("color-color", activeSettings.color === "color");
  setPressed("color-gray", activeSettings.color === "gray");

  const copiesVal = document.getElementById("copies-val");
  if (copiesVal) copiesVal.textContent = String(activeSettings.copies);

  const resetBtn = document.getElementById("reset-override");
  if (resetBtn) {
    resetBtn.disabled = overrideCount === 0;
  }
}

function updateSetting(key, value) {
  if (state.scope === "batch") {
    state.batchDefaults[key] = value;
  } else {
    const doc = getSelectedDoc();
    if (value === state.batchDefaults[key]) {
      delete doc.overrides[key];
    } else {
      doc.overrides[key] = value;
    }
  }
  renderPlayground();
}

function applyLanguage(lang) {
  state.lang = lang;
  const dict = I18N[lang];
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  document.title = dict.pageTitle;

  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (key && key in dict) {
      el.textContent = dict[key];
    }
  });

  document.querySelectorAll("[data-i18n-aria]").forEach((el) => {
    const key = el.getAttribute("data-i18n-aria");
    if (key && key in dict) {
      el.setAttribute("aria-label", dict[key]);
    }
  });

  document.querySelectorAll("[data-i18n-alt]").forEach((el) => {
    const key = el.getAttribute("data-i18n-alt");
    if (key && key in dict) {
      el.setAttribute("alt", dict[key]);
    }
  });

  const langBtn = document.getElementById("lang-toggle");
  if (langBtn) langBtn.setAttribute("aria-label", dict.langToggleAria);

  renderReleaseLinks();
  renderFormatInspector();
  renderPlayground();
}

function initEvents() {
  document.getElementById("lang-toggle")?.addEventListener("click", () => {
    applyLanguage(state.lang === "zh" ? "en" : "zh");
  });

  document.querySelectorAll("[data-format]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const fmt = btn.getAttribute("data-format");
      if (!fmt || !(fmt in FORMATS)) return;
      state.activeFormat = fmt;
      renderFormatInspector(true);
      if (btn.classList.contains("format-chip")) {
        const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        document.getElementById("format-ledger")?.scrollIntoView({
          behavior: reduceMotion ? "auto" : "smooth",
          block: "start",
        });
      }
    });
  });

  const ledgerTabs = Array.from(document.querySelectorAll(".ledger-tabs [role='tab']"));
  ledgerTabs.forEach((tab, idx) => {
    tab.addEventListener("keydown", (event) => {
      let next = -1;
      if (event.key === "ArrowRight") next = (idx + 1) % ledgerTabs.length;
      else if (event.key === "ArrowLeft") next = (idx - 1 + ledgerTabs.length) % ledgerTabs.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = ledgerTabs.length - 1;
      if (next < 0) return;
      event.preventDefault();
      const targetTab = ledgerTabs[next];
      const fmt = targetTab.getAttribute("data-format");
      if (fmt && fmt in FORMATS) {
        state.activeFormat = fmt;
        renderFormatInspector(true);
        targetTab.focus();
      }
    });
  });

  document.getElementById("scope-batch")?.addEventListener("click", () => {
    state.scope = "batch";
    renderPlayground();
  });
  document.getElementById("scope-file")?.addEventListener("click", () => {
    state.scope = "file";
    renderPlayground();
  });

  document.getElementById("copies-dec")?.addEventListener("click", () => {
    const cur =
      state.scope === "batch"
        ? state.batchDefaults.copies
        : getDocEffective(getSelectedDoc()).copies;
    updateSetting("copies", Math.max(1, cur - 1));
  });
  document.getElementById("copies-inc")?.addEventListener("click", () => {
    const cur =
      state.scope === "batch"
        ? state.batchDefaults.copies
        : getDocEffective(getSelectedDoc()).copies;
    updateSetting("copies", Math.min(20, cur + 1));
  });

  document
    .getElementById("orient-portrait")
    ?.addEventListener("click", () => updateSetting("orientation", "portrait"));
  document
    .getElementById("orient-landscape")
    ?.addEventListener("click", () => updateSetting("orientation", "landscape"));
  document
    .getElementById("duplex-single")
    ?.addEventListener("click", () => updateSetting("duplex", "single"));
  document
    .getElementById("duplex-long")
    ?.addEventListener("click", () => updateSetting("duplex", "long"));
  document
    .getElementById("color-color")
    ?.addEventListener("click", () => updateSetting("color", "color"));
  document
    .getElementById("color-gray")
    ?.addEventListener("click", () => updateSetting("color", "gray"));

  document.getElementById("reset-override")?.addEventListener("click", () => {
    getSelectedDoc().overrides = {};
    renderPlayground();
  });

  const copyBtn = document.getElementById("copy-cmd-btn");
  copyBtn?.addEventListener("click", async () => {
    const cmd = document.getElementById("quarantine-cmd")?.textContent?.trim() || "";
    const status = document.getElementById("copy-status");
    const dict = I18N[state.lang];
    try {
      await navigator.clipboard.writeText(cmd);
    } catch {
      const range = document.createRange();
      const codeEl = document.getElementById("quarantine-cmd");
      if (codeEl) {
        range.selectNodeContents(codeEl);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        document.execCommand("copy");
        sel?.removeAllRanges();
      }
    }
    copyBtn.textContent = dict.copiedCmd;
    if (status) status.textContent = dict.copiedAnnounce;
    window.setTimeout(() => {
      copyBtn.textContent = I18N[state.lang].copyCmd;
    }, 1800);
  });
}

state.platform = detectPlatform();
initEvents();
applyLanguage("zh");
void hydrateLatestRelease();
