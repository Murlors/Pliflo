# Pliflo

[English](README.md) | 简体中文

<p align="center">
  <img src="src-tauri/icons/pliflo.svg" width="112" alt="Pliflo 图标" />
</p>

Pliflo 是一款在本机处理文档的桌面批量打印工具，使用 Tauri 2、React、TypeScript 和 Vite+ 构建。导入多个文件后，可以统一预览、排序、设置打印参数，再将每个文档作为独立任务提交给系统。

目前发布版支持 **macOS**。Windows 11 x64 实验版提供 MSVC 原生打包、本地 DirectWrite 字体，以及 PDFium/GDI 提交、任务跟踪和取消；已完成 Microsoft Print to PDF 的首次提交、状态跟踪及取消验证，但物理打印仍未验证，不能视为已支持的发布平台。提供 NSIS 安装包和免安装单 EXE（自解压启动并在正常退出后清理，仍需系统 WebView2），构建环境与待验证项见 [Windows 开发与验证](WINDOWS.md)。文档不上传到服务器，应用不依赖云端转换服务。

## 下载与安装

在 [GitHub Releases](https://github.com/Murlors/Pliflo/releases) 下载对应平台的文件：

| Mac 类型      | 下载文件                    |
| ------------- | --------------------------- |
| Apple Silicon | 文件名以 `aarch64.dmg` 结尾 |
| Intel         | 文件名以 `x64.dmg` 结尾     |

Windows 11 x64 实验版提供 `x64-setup.exe` 安装器和 `x64-portable.exe` 免安装启动程序，均未签名。缺少 WebView2 时安装器需要联网下载；免安装版要求系统已有 WebView2。物理打印机和纯净系统安装仍待验证，不能视为正式支持。

打开 DMG，将 Pliflo 拖入“应用程序”。使用前先在 macOS 中配置打印机。

自 v2.0.0 起，两种架构发布包均为零外部动态库的纯 Rust 构建，声明最低 macOS 11.0（各版本实际要求请以对应发布说明为准）。未配置正式签名时，构建使用临时签名且未经 Apple 公证，首次打开可能出现 Gatekeeper 提示。

如果 macOS 提示「Apple 无法验证 “Pliflo.app”」，请先将 `Pliflo.app` 拖入「应用程序（Applications）」，然后任选以下一种方式处理（仅首次需要）：

1. **系统设置（推荐）**：点击弹窗中的「完成」→ 打开 **系统设置 → 隐私与安全性** → 滚到底部「安全性」→ 点击 **仍要打开** 并验证密码或触控 ID。
2. **终端命令**：

   ```bash
   xattr -dr com.apple.quarantine /Applications/Pliflo.app
   ```

## 主要功能

- 通过文件选择或拖放导入文档，搜索和调整批次顺序。
- 使用统一的可打印 PDF 预览原始 PDF 和转换后的文档。
- 修改整个批次的默认设置，或单独覆盖某个文件。
- 配置份数、页码范围、纸张、方向、单双面、颜色、缩放、每张页数、逆序和奇偶页。
- 仅在打印机报告相应能力时显示纸盒、质量等选项。
- 提交前逐文件核对实际设置；已提交任务的设置保持只读。
- 每个文档对应独立系统任务，分别跟踪排队、提交、打印中、完成、取消和失败状态。
- 从队列移除文件不会删除原文件。失败任务可以批量重新入队，重新入队不自动打印。
- 保存本地历史、查看提交设置与系统原因，并可恢复未完成批次。
- 支持简体中文、英文，以及跟随系统、浅色和深色主题。

## 支持的格式与边界

| 格式                                | 本地处理方式                                                                                                |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| PDF                                 | 直接使用原文件（macOS 通过 CoreGraphics 快速读取页数，其余平台使用 `lopdf`）                                |
| DOCX / DOC                          | 通过 `@silurus/ooxml`（含旧版 Office 插件）解析和分页，生成临时矢量 PDF                                     |
| PPTX / PPT                          | 通过 `@silurus/ooxml`（含旧版 Office 插件）渲染幻灯片，保留幻灯片页面尺寸                                   |
| XLSX / XLS                          | 支持可见工作表选择、适应页宽/适应整页/100% 缩放、横纵向与行列标开关（`src/lib/xlsx-fit.ts`）                |
| Markdown                            | 纯 Rust 原生排版（`pulldown-cmark` + `parley` + `krilla`），支持富文本、跨页代码块/表格、本地图片与密度切换 |
| PNG / JPG / JPEG / WebP / GIF / BMP | 纯 Rust 原生直出 PDF（PNG/JPEG/GIF/WebP 零重编码 + 24/32 位 BMP），支持适应纸张或 96 DPI 实际大小           |

Office 文档使用以下链路：

```text
源文档 → WebView 排版 (@silurus/ooxml) → Canvas 指令记录 → 纯 Rust (krilla + parley)
       → 临时 PDF → 预览、设置、队列 → macOS/CUPS 或 Windows PDFium/GDI
```

Markdown 与图片跳过 WebView 排版，直接由 `src-tauri/src/native_docs/` 在后台线程生成临时矢量 PDF。支持的文字、曲线、渐变和矢量内容会保留在 PDF 中，不是把整页转成图片。页面与嵌入的 PNG 图片通过二进制 IPC 逐页传输并写入临时目录；文档按顺序准备，过期结果会丢弃，恢复批次时从原文件重新生成临时产物。原生取消在页面之间检查，不支持的 Canvas 操作会明确报错。

XLSX 采用已用区域和缩放模型，支持可见工作表选择、适应页宽 / 适应整页 / 100% 比例、纸张横纵向、可选行号列标及冻结首行跨页重复；纵向分页并在 100% 模式下按列横向分页（单列超过纸宽时自动按页宽水平切片续打）。此模型**不等同于完整 Excel 打印引擎**，不保证还原打印区域、自定义打印标题及全部页面布局功能。图片缺少可靠物理尺寸信息时，实际大小按 96 DPI 计算。Markdown 不下载远程图片，可以读取本地相对路径图片。

应用不附带字体。缺失字体的回退可能影响中文排版、字重或换行；请检查生成的 PDF，不承诺与 Word、WPS、Excel 像素级一致。

## 打印状态与安全

macOS 打印使用 `lp`、`lpstat`、`lpoptions` 和系统 libcups。提交成功只表示系统接受任务，界面的完成状态依据操作系统报告，不能独立证明纸张已实际输出。

离线状态优先展示；CUPS 可能提供缓存状态或通用缺纸原因。系统未报告具体纸盒时，应用不会推断纸盒编号。开发和自动验证不得提交真实打印任务，实际设备试打需要单独明确授权。

## 本地开发

需要 macOS、Rust 1.96+、Bun 1.5.0 与 Tauri 2 系统开发环境，**无需安装 Homebrew Cairo/Pango 或任何外部 C/C++ 动态库**。CI 使用的 Bun 版本见 `package.json` 和发布工作流。

```bash
bun install --frozen-lockfile
vp run desktop:dev
```

从仓库根目录安装和运行，共用根目录 `bun.lock` 与 `Cargo.lock`。项目任务统一使用 `vp run <任务名>`，包括桌面打包；如果 PATH 中没有 `vp`，使用 `bun x --no-install vp run <任务名>` 调用已安装的项目版本。Bun 仍负责依赖安装和构建脚本执行。`vp run dev` 只启动前端，不能代替提供文件和打印功能的 Tauri 桌面环境。

常用本地检查：

```bash
vp run check
vp run build
vp run test:protocol
vp run check:native
vp run test:native
vp run fmt:native
git diff --check
```

文档渲染回归使用实际浏览器代码与 Rust 渲染器，但替换 IPC 传输，不会调用打印命令：

```bash
brew install poppler
bunx --no-install playwright-core install chromium
vp run test:rendering /absolute/path/report.docx /absolute/path/slides.pptx /absolute/path/workbook.xlsx
# 可选：将 Chromium CPU 分析结果写入生成 PDF 所在目录
PLIFLO_RENDER_PROFILE=1 vp run test:rendering /absolute/path/workbook.xlsx
# 可选：WebKit 回归；CPU 分析仅支持 Chromium
bunx --no-install playwright-core install webkit
PLIFLO_RENDER_BROWSER=webkit vp run test:rendering /absolute/path/report.docx
```

使用合成或已授权的本地样本，不提交私人文档。测试报告区分总耗时、原生进程耗时和记录数据量；它不能替代打包应用的 WKWebView 验证，也不是原生 Tauri IPC 性能基准。检查文本提取、页数和页面尺寸后，仍应查看实际 PDF。

每个渲染会话在 PDF 旁保存 `report.json`、`pdfinfo.txt`、`extracted.txt` 和 `fonts.txt`（请求字体与原生实际选字），并核对生成 PDF 的实际页数与准备结果。Playwright WebKit 是额外的浏览器检查，不等于打包后的 Tauri WKWebView。

DOCX 内嵌 OpenType 字体在每次转换中仅以二进制传输一次（CCP2）。渲染器通过纯 Rust `parley`/`fontique` 在内存中建立会话独立的字体集合（macOS 使用 CoreText、Windows 使用 DirectWrite 进行系统回退），并由 `krilla` 生成带 ToUnicode 映射的子集字体，不向磁盘写入临时字体文件，也不全局安装文档字体。字体资源适配测试：`vp test run src/lib/document-fonts.test.ts`。

## 构建与发布

```bash
# 生成 App 和 DMG
vp run desktop:build
# 仅生成本地 App
vp run desktop:build --app-only
```

输出位于 `src-tauri/target/release/bundle/`。脚本会校验 macOS 二进制仅链接系统库、自动推导最低系统版本、收集第三方许可证并验证完整签名，清单保存在 `src-tauri/target/native-bundle-manifest.json`。

不要通过修改版本声明假装支持旧系统，也不要用裸 `tauri build` 替代包含校验与声明打包的脚本。Bun/Node 是构建工具，不随应用附带。

自动 CI 仅在推送 `v*` 标签时构建发布（也可手动在分支上触发验证构建且不上传产物）；普通分支提交和 PR 不触发检查。发布工作流在单台 `macos-26` Runner 串行构建 Apple Silicon 与 Intel 双架构 DMG，并并行在 `windows-2025` 构建 Windows x64 实验版安装器与免安装 EXE，通过前端检查、协议/生命周期/打包测试、`rustfmt`、`clippy -D warnings`、原生单测和签名验证后上传至草稿 Release（工作流内使用 Rust 构建缓存，无后台预热任务）。

`APPLE_SIGNING_IDENTITY` 可指定签名身份，默认临时签名不等于 Developer ID 签名或 Apple 公证。公开发布标题、说明及标签注释使用英文，Commit 使用中文 Conventional Commit。版本发布步骤见 [贡献指南](CONTRIBUTING.md)。

## 结构与依赖归属

| 路径                        | 职责                                                     |
| --------------------------- | -------------------------------------------------------- |
| `src/`                      | React 界面、文档布局、设置与生命周期                     |
| `src-tauri/src/`            | Tauri IPC、PDF 会话、打印机与系统任务                    |
| `packages/canvas-recorder/` | 无运行时依赖的 TypeScript Canvas 记录器与 CCP1/CCP2 协议 |
| `crates/pdf-replay/`        | 纯 Rust `krilla` + `parley` 矢量 PDF 渲染器与命令行入口  |
| `scripts/`                  | 打包与渲染验证脚本                                       |

OOXML 仅由应用负责（通过公开 API 使用，无需构建期补丁），记录器和渲染器不重复引入文档解析器。Vite 是 Vite Plus 核心的别名，构建/测试工具不作为 Node 运行时打包进应用。锁文件包数量和本机缓存大小不等于安装包大小。

## 常见问题

- **中文排版与原软件不同**：检查字体安装与回退，核对生成的 PDF。
- **文档显示不支持的绘制操作**：保留错误信息，提供不含隐私的最小样本，不要忽略错误继续输出。
- **查看最低 macOS 版本与原生链接**：查看 `src-tauri/target/native-bundle-manifest.json`，macOS 构建仅链接 Apple 系统库。
- **没有识别纸盒编号**：打印机驱动可能只报告通用缺纸状态，需在设备或系统打印队列中检查。

## 文档与许可证

- [贡献指南](CONTRIBUTING.md)：开发、验证与发布步骤。
- [AGENTS.md](AGENTS.md)：英文维护规则与安全边界。
- [产品说明](PRODUCT.md) / [设计规范](DESIGN.md)：产品范围与界面约定。
- [记录器](packages/canvas-recorder/README.md) / [Rust 渲染器](crates/pdf-replay/README.md)：模块接口与支持范围。

Pliflo 自有代码采用 [MIT 许可证](LICENSE)。导入模块保留原版权声明；第三方依赖和原生库仍使用各自许可证，见 [第三方说明](THIRD_PARTY_NOTICES.md)。构建会将项目和相关依赖的声明复制到 App 的 `Contents/Resources/third-party`，但这些材料不代表完整的许可证合规审计。
