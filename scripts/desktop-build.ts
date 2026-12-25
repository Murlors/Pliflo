import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const run = (tool: string, args: string[]) => execFileSync(tool, args, { encoding: "utf8" }).trim();
const bun = process.execPath;
const rawArgs = process.argv.slice(2);
if (process.platform === "win32") {
  await import("./desktop-build-windows");
  process.exit(0);
}
if (process.platform !== "darwin")
  throw new Error("Native packaging is currently supported on macOS and Windows x64 only");

const supportedMacTargets = new Set(["aarch64-apple-darwin", "x86_64-apple-darwin"]);
let appOnly = false;
let target: string | undefined;
for (let i = 0; i < rawArgs.length; i += 1) {
  const arg = rawArgs[i];
  if (arg === "--") continue;
  if (arg === "--app-only") {
    appOnly = true;
    continue;
  }
  if (arg === "--target") {
    target = rawArgs[++i];
    continue;
  }
  if (arg.startsWith("--target=")) {
    target = arg.slice("--target=".length);
    continue;
  }
  throw new Error(`Unsupported argument: ${arg}`);
}
if (target !== undefined && !supportedMacTargets.has(target)) {
  throw new Error(`Unsupported macOS target: ${target || "(empty)"}`);
}

const buildArgs = ["run", "tauri", "build", "--no-bundle"];
if (target) buildArgs.push("--target", target);
execFileSync(bun, buildArgs, { stdio: "inherit" });

const releaseDir = target
  ? resolve("src-tauri/target", target, "release")
  : resolve("src-tauri/target/release");
const binary = join(releaseDir, "pliflo");
const appBundle = join(releaseDir, "bundle/macos/Pliflo.app");

const expectedArch =
  target === "x86_64-apple-darwin"
    ? "x86_64"
    : target === "aarch64-apple-darwin"
      ? "arm64"
      : process.arch === "arm64"
        ? "arm64"
        : "x86_64";
const actualArch = run("lipo", ["-archs", binary]);
if (actualArch !== expectedArch) {
  throw new Error(`Expected Mach-O architecture ${expectedArch}, got ${actualArch}`);
}

const system = (path: string) =>
  path.startsWith("/usr/lib/") || path.startsWith("/System/Library/");
const nonSystemDeps = run("otool", ["-L", binary])
  .split("\n")
  .slice(1)
  .map((line) => line.trim().split(" (compatibility")[0])
  .filter((dep) => dep && !system(dep));

// 纯 Rust PDF 引擎不应链接任何 Homebrew/X11 等外部动态库；发现意外链接直接失败。
if (nonSystemDeps.length > 0) {
  throw new Error(
    `Unexpected non-system dynamic libraries linked into macOS binary:\n${nonSystemDeps.join("\n")}`,
  );
}

let minimum = "10.13";
const newer = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true }) > 0;
for (const match of run("otool", ["-l", binary]).matchAll(
  /(?:\n\s+minos |LC_VERSION_MIN_MACOSX\s+cmdsize \d+\s+version )(\d+\.\d+(?:\.\d+)?)/g,
)) {
  if (newer(match[1], minimum)) minimum = match[1];
}

const hasActool26 = (() => {
  try {
    const out = execFileSync(
      "xcrun",
      ["actool", "--version", "--output-format=human-readable-text"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    const match = out.match(/short-bundle-version:\s*(\d+)/);
    return !!match && Number(match[1]) >= 26;
  } catch {
    return false;
  }
})();

const directory = mkdtempSync(resolve("src-tauri/target/native-bundle-"));
try {
  const notices = join(directory, "third-party");
  mkdirSync(notices);
  for (const [name, source] of Object.entries({
    pliflo: "LICENSE",
    "pliflo-third-party": "THIRD_PARTY_NOTICES.md",
    "canvas-recorder": "packages/canvas-recorder/LICENSE",
    "pdf-replay": "crates/pdf-replay/LICENSE",
    ooxml: "node_modules/@silurus/ooxml/LICENSE",
    "ooxml-third-party": "node_modules/@silurus/ooxml/THIRD_PARTY_NOTICES.md",
    "ooxml-legacy-office": "node_modules/@silurus/ooxml-legacy-office/LICENSE",
    "ooxml-legacy-office-third-party":
      "node_modules/@silurus/ooxml-legacy-office/THIRD_PARTY_NOTICES.md",
  })) {
    copyFileSync(resolve(source), join(notices, `${name}.txt`));
  }

  const config = join(directory, "bundle.json");
  writeFileSync(
    config,
    JSON.stringify({
      bundle: {
        resources: { [notices]: "third-party" },
        macOS: {
          minimumSystemVersion: minimum,
          signingIdentity: process.env.APPLE_SIGNING_IDENTITY ?? "-",
        },
      },
    }),
  );

  const bundleArgs = [
    "run",
    "tauri",
    "bundle",
    "--config",
    config,
    "--bundles",
    appOnly ? "app" : "app,dmg",
  ];
  if (target) bundleArgs.push("--target", target);
  execFileSync(bun, bundleArgs, { stdio: "inherit" });

  const assetsCar = join(appBundle, "Contents/Resources/Assets.car");
  const hasAssetsCar = existsSync(assetsCar);
  // Xcode 26+ 或 CI 强制要求校验 macOS 26 分层图标产物，避免 Pliflo.icon 配置异常被静默忽略。
  if (process.env.PLIFLO_REQUIRE_ASSETS_CAR === "1" || hasActool26) {
    if (!hasAssetsCar) {
      throw new Error(`Expected macOS 26 Assets.car in ${assetsCar}`);
    }
    const iconName = run("plutil", [
      "-extract",
      "CFBundleIconName",
      "raw",
      join(appBundle, "Contents/Info.plist"),
    ]);
    if (!iconName) {
      throw new Error("Expected CFBundleIconName in Info.plist when Assets.car is bundled");
    }
  }

  run("codesign", ["--verify", "--deep", "--strict", appBundle]);

  const manifest = resolve("src-tauri/target/native-bundle-manifest.json");
  writeFileSync(
    manifest,
    JSON.stringify(
      {
        architecture: actualArch,
        target: target ?? `${actualArch === "arm64" ? "aarch64" : "x86_64"}-apple-darwin`,
        minimumSystemVersion: minimum,
        hasAssetsCar,
        nativeBytes: 0,
        libraries: [],
      },
      null,
      2,
    ),
  );

  console.log(
    JSON.stringify({
      architecture: actualArch,
      nativeLibraries: 0,
      minimumSystemVersion: minimum,
      hasAssetsCar,
      manifest,
    }),
  );
} finally {
  rmSync(directory, { recursive: true, force: true });
}
