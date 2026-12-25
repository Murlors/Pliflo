import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const run = (tool: string, args: string[]) => execFileSync(tool, args, { encoding: "utf8" }).trim();
const bun = process.execPath;
const args = process.argv.slice(2);
if (process.platform === "win32") {
  await import("./desktop-build-windows");
  process.exit(0);
}
if (args.some((arg) => arg !== "--app-only"))
  throw new Error("Only --app-only is supported; build on the target architecture");
if (process.platform !== "darwin")
  throw new Error("Native packaging is currently supported on macOS and Windows x64 only");

execFileSync(bun, ["run", "tauri", "build", "--no-bundle"], { stdio: "inherit" });

const binary = resolve("src-tauri/target/release/pliflo");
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

  const manifest = resolve("src-tauri/target/native-bundle-manifest.json");
  writeFileSync(
    manifest,
    JSON.stringify(
      {
        architecture: process.arch,
        minimumSystemVersion: minimum,
        nativeBytes: 0,
        libraries: [],
      },
      null,
      2,
    ),
  );

  execFileSync(
    bun,
    [
      "run",
      "tauri",
      "bundle",
      "--config",
      config,
      "--bundles",
      args.includes("--app-only") ? "app" : "app,dmg",
    ],
    { stdio: "inherit" },
  );
  run("codesign", [
    "--verify",
    "--deep",
    "--strict",
    resolve("src-tauri/target/release/bundle/macos/Pliflo.app"),
  ]);
  console.log(
    JSON.stringify({
      nativeLibraries: 0,
      minimumSystemVersion: minimum,
      manifest,
    }),
  );
} finally {
  rmSync(directory, { recursive: true, force: true });
}
