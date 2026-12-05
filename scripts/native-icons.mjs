// Draws the phone app icons and splash screens from public/favicon.svg.
// Run: node scripts/native-icons.mjs (needs Playwright Chromium).
import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const svg = readFileSync("public/favicon.svg", "utf8");
const art = svg.match(/<g[\s\S]*<\/g>/)[0];
const CREAM = "#e8dcc8";
const browser = await chromium.launch();
const page = await browser.newPage();

/** Width and height of an existing PNG, so each file keeps its size. */
const size = (file) => {
  const b = readFileSync(file);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

async function draw(file, { scale, background, round }) {
  const [w, h] = size(file);
  const side = Math.round(Math.min(w, h) * scale);
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(`<style>html,body{margin:0;background:transparent}div{width:${w}px;height:${h}px;display:grid;place-items:center;background:${background};${round ? `border-radius:${round};` : ""}}</style><div><svg width="${side}" height="${side}" viewBox="0 0 64 64">${art}</svg></div>`);
  writeFileSync(file, await page.screenshot({ omitBackground: background === "transparent" || Boolean(round) }));
}

const ios = "ios/App/App/Assets.xcassets";
await draw(join(ios, "AppIcon.appiconset/AppIcon-512@2x.png"), { scale: 0.78, background: CREAM });
for (const f of readdirSync(join(ios, "Splash.imageset")).filter((f) => f.endsWith(".png")))
  await draw(join(ios, "Splash.imageset", f), { scale: 0.1, background: CREAM });

const res = "android/app/src/main/res";
for (const dir of readdirSync(res)) {
  const at = (f) => join(res, dir, f);
  if (existsSync(at("splash.png"))) await draw(at("splash.png"), { scale: 0.28, background: CREAM });
  if (existsSync(at("ic_launcher.png"))) await draw(at("ic_launcher.png"), { scale: 0.76, background: CREAM, round: "20%" });
  if (existsSync(at("ic_launcher_round.png"))) await draw(at("ic_launcher_round.png"), { scale: 0.66, background: CREAM, round: "50%" });
  if (existsSync(at("ic_launcher_foreground.png"))) await draw(at("ic_launcher_foreground.png"), { scale: 0.5, background: "transparent" });
}
await browser.close();
