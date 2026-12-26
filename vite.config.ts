import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderHeadersFile } from "./cloudflare/securityHeaders.js";

/**
 * Marketing and legal pages served on the app host too. The source of truth
 * is marketing/; nothing is copied into public/ any more (audit O2: loading
 * the config used to overwrite tracked public/ files on every dev start).
 * Dev serves them straight from marketing/; a build emits them into dist/.
 */
const MARKETING_PAGES: Record<string, string> = {
  "/site.html": "marketing/index.html",
  "/privacy.html": "marketing/privacy/index.html",
  "/terms.html": "marketing/terms/index.html",
  "/security.html": "marketing/security/index.html",
  "/legal.css": "marketing/legal.css",
  // Pictures for /site. The film stays on complyrer.com: it is too big to
  // carry in this build, which the phone apps also bundle.
  "/film-poster.jpg": "marketing/film-poster.jpg",
  "/img/dashboard.webp": "marketing/img/dashboard.webp",
  "/img/chart.webp": "marketing/img/chart.webp",
  "/img/mar-phone.webp": "marketing/img/mar-phone.webp",
  "/img/scheduling.webp": "marketing/img/scheduling.webp",
};

const CONTENT_TYPES: Record<string, string> = {
  css: "text/css",
  html: "text/html; charset=utf-8",
  jpg: "image/jpeg",
  webp: "image/webp",
};

const PRETTY: Record<string, string> = {
  "/site": "/site.html",
  "/privacy": "/privacy.html",
  "/terms": "/terms.html",
  "/security": "/security.html",
};

function marketingPages(): Plugin {
  const serve = (server: { middlewares: { use: Function } }) => {
    server.middlewares.use(
      (
        req: { url?: string },
        res: { setHeader(k: string, v: string): void; end(body: Uint8Array): void },
        next: (err?: unknown) => void,
      ) => {
        const path = (req.url ?? "").split("?")[0].replace(/\/$/, "") || "/";
        const file = MARKETING_PAGES[PRETTY[path] ?? path];
        if (!file || !existsSync(resolve(file))) return next();
        res.setHeader("Content-Type", CONTENT_TYPES[file.split(".").pop() ?? ""]);
        res.end(readFileSync(resolve(file)));
      },
    );
  };
  return {
    name: "marketing-pages",
    configureServer: serve,
    configurePreviewServer: serve,
    generateBundle() {
      for (const [published, source] of Object.entries(MARKETING_PAGES)) {
        if (!existsSync(resolve(source))) continue;
        this.emitFile({ type: "asset", fileName: published.slice(1), source: readFileSync(resolve(source)) });
      }
    },
  };
}

/**
 * T788: what pdf.js fetches while drawing a document (src/components/PdfPages.tsx):
 * the standard fonts, character maps, and the plain-JavaScript picture decoders
 * for scans (the security policy blocks WebAssembly). Served from the same
 * package version as the reader, only when a document needs them.
 */
const PDFJS_FILES = Object.fromEntries(
  [["wasm", /_nowasm_fallback\.js$/], ["standard_fonts", /\.(pfb|ttf)$/], ["cmaps", /\.bcmap$/]].flatMap(([folder, wanted]) => {
    const from = resolve("node_modules/pdfjs-dist", folder as string);
    return readdirSync(from)
      .filter((name) => (wanted as RegExp).test(name))
      .map((name) => [`/pdfjs/${folder}/${name}`, resolve(from, name)]);
  }),
);

function pdfReaderFiles(): Plugin {
  return {
    name: "pdf-reader-files",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = PDFJS_FILES[(req.url ?? "").split("?")[0]];
        if (!file) return next();
        res.setHeader("Content-Type", file.endsWith(".js") ? "text/javascript" : "application/octet-stream");
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const [published, source] of Object.entries(PDFJS_FILES)) {
        this.emitFile({ type: "asset", fileName: published.slice(1), source: readFileSync(source) });
      }
    },
  };
}

/**
 * Production builds must point at Supabase (audit S5). Without these the app
 * silently fell back to the in-browser demo store, which keeps data in
 * localStorage with no server and no sign-in. A demo or test build opts in
 * with VITE_DEMO_MODE=1.
 */
function requireHostedConfig(env: Record<string, string>): Plugin {
  return {
    name: "require-hosted-config",
    apply: "build",
    buildStart() {
      const hosted = Boolean(env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY);
      if (!hosted && env.VITE_DEMO_MODE !== "1") {
        this.error(
          "VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are not set. A production build " +
            "without them would ship the in-browser demo store. Set them, or build a demo " +
            "on purpose with VITE_DEMO_MODE=1.",
        );
      }
    },
    generateBundle() {
      // Cloudflare static-asset headers (audit S4). See cloudflare/securityHeaders.js.
      this.emitFile({ type: "asset", fileName: "_headers", source: renderHeadersFile(env.VITE_SUPABASE_URL) });
    },
  };
}

export default defineConfig(({ mode }) => {
  // Real environment variables win over .env files, as in Vite itself.
  const env = { ...loadEnv(mode, process.cwd(), "VITE_"), ...pickVite(process.env) };
  return { plugins: [react(), marketingPages(), pdfReaderFiles(), requireHostedConfig(env)] };
});

function pickVite(source: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (key.startsWith("VITE_") && value !== undefined) out[key] = value;
  }
  return out;
}
