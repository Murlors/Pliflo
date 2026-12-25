import react from "@vitejs/plugin-react";
import UnoCSS from "@unocss/vite";
import { defineConfig, lazyPlugins } from "vite-plus";

// https://vite.dev/config/
export default defineConfig({
  staged: {
    "*": "vp check --fix",
  },
  // 排除工作区录制模块和携带 WASM/Worker 资源 URL 的 OOXML 包，避免预打包破坏相对资源路径。
  optimizeDeps: {
    exclude: ["@pliflo/canvas-recorder", "@silurus/ooxml", "@silurus/ooxml-legacy-office"],
  },
  server: {
    port: 1420,
    strictPort: true,
    host: "127.0.0.1",
  },
  fmt: {
    ignorePatterns: ["dist/**", "src-tauri/target/**", "src-tauri/gen/**"],
  },
  lint: {
    ignorePatterns: ["dist/**", "src-tauri/target/**", "src-tauri/gen/**"],
    plugins: ["react", "typescript", "oxc"],
    rules: {
      "react/rules-of-hooks": "error",
      "react/only-export-components": [
        "warn",
        {
          allowConstantExport: true,
        },
      ],
      "vite-plus/prefer-vite-plus-imports": "error",
    },
    options: {
      typeAware: true,
      typeCheck: true,
    },
    jsPlugins: [
      {
        name: "vite-plus",
        specifier: "vite-plus/oxlint-plugin",
      },
    ],
  },
  plugins: lazyPlugins(() => [
    {
      // 1) 主线程模式跳过未使用的 render-worker 宿主；
      // 2) 为 macOS 打包版（tauri://localhost）补充放行 @silurus/ooxml* 模型源与 sidecar 的协议白名单。
      name: "pliflo-ooxml-integration",
      load(id: string) {
        if (/@silurus\/ooxml\/dist\/render-worker-host-[^/]+\.js$/.test(id)) {
          return 'export function createRenderWorker() { throw new Error("Pliflo uses main-thread OOXML rendering"); }';
        }
      },
      generateBundle(_options, bundle) {
        const patchProtocol = (source: string) => {
          if (!source.includes("protocol is unsupported")) return source;
          return source.replace(
            /new Set\(\[([^\]]*?)([`"'])blob:\2([^\]]*)\]\)/g,
            (match, before: string, quote: string, after: string) =>
              match.includes("tauri:")
                ? match
                : `new Set([${before}${quote}blob:${quote},${quote}tauri:${quote}${after}])`,
          );
        };
        for (const [fileName, entry] of Object.entries(bundle)) {
          if (!/\.(?:m?js)$/.test(fileName)) continue;
          if (entry.type === "chunk") {
            entry.code = patchProtocol(entry.code);
          } else if (entry.type === "asset") {
            if (typeof entry.source === "string") {
              entry.source = patchProtocol(entry.source);
            } else {
              const decoded = new TextDecoder().decode(entry.source);
              const patched = patchProtocol(decoded);
              if (patched !== decoded) {
                entry.source = new TextEncoder().encode(patched);
              }
            }
          }
        }
      },
    },
    UnoCSS(),
    react(),
  ]),
});
