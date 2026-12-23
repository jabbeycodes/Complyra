import { defineConfig } from "@playwright/test";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
process.env.WALKTHROUGH_DIR ??= resolve("playwright-report/screenshots");
mkdirSync(process.env.WALKTHROUGH_DIR, { recursive: true });
// The Verify workflow builds the demo app in its own step just before e2e.
// Building it a second time here cost about 50 s of the job's 15 minutes, so CI
// serves what it already built; a local run still builds. (CI leaves the
// Supabase settings unset, the build below blanks them; the app treats both
// as "not configured".)
const alreadyBuilt = Boolean(process.env.CI) && existsSync(resolve("dist/index.html"));
export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  use: {
    baseURL: "http://127.0.0.1:5174",
    viewport: { width: 1440, height: 1050 },
    headless: true,
  },
  webServer: [
    {
      // Serve the production build, not the Vite dev server. Under the
      // dev server every navigation re-transforms the whole module
      // graph on demand; with CI's --workers=2 on a small runner that
      // made first paints take seconds-to-minutes and flaked dozens of
      // specs at their first interaction (sign-in fields, drawer
      // clicks, "element is not stable" loops). Building here keeps a
      // local `npm run test:e2e` self-contained and testing the same
      // bundle users get. The blank Supabase env (demo/LocalApi mode)
      // is baked in at build time via this env block.
      command: `${alreadyBuilt ? "" : "npm run build && "}npm run preview -- --port 5174`,
      url: "http://127.0.0.1:5174",
      reuseExistingServer: false,
      timeout: 300_000,
      env: {
        ...process.env,
        VITE_SUPABASE_URL: "",
        VITE_SUPABASE_ANON_KEY: "",
        // The build refuses a blank Supabase config unless the demo store
        // is chosen on purpose (audit S5).
        VITE_DEMO_MODE: "1",
      },
    },
    {
      command: "node scripts/serve-marketing.mjs",
      url: "http://127.0.0.1:4175",
      reuseExistingServer: false,
    },
  ],
  reporter: "list",
});
