import { test, expect, homePickerShown, type Page } from "./fixtures";

/**
 * Dictating a shift note, end to end, in the real form (PR #514). The browser's
 * on-device recogniser is stood in for by one the test speaks through, so every
 * answer to "may Complyrer use the microphone?" is exercised on the phone and
 * on the desktop chart.
 */
test.setTimeout(90_000);

type Mic = "allowed" | "refused" | "unavailable";
type Fake = { hear(text: string, isFinal?: boolean): void; end(): void; aborted: boolean; processLocally: boolean };

async function installRecognizer(page: Page, mic: Mic) {
  await page.addInitScript((mode) => {
    const made: unknown[] = [];
    class Recognizer {
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      aborted = false;
      static available = async () => (mode === "unavailable" ? "unavailable" : "available");
      constructor() {
        made.push(this);
      }
      start() {
        if (mode !== "refused") return;
        setTimeout(() => {
          this.onerror?.({ error: "not-allowed" });
          this.onend?.();
        }, 20);
      }
      stop() {
        setTimeout(() => this.onend?.(), 20);
      }
      abort() {
        this.aborted = true;
        this.onend?.();
      }
      hear(text: string, isFinal = true) {
        this.onresult?.({ results: [Object.assign([{ transcript: text }], { isFinal })] });
      }
      end() {
        this.onend?.();
      }
    }
    Object.defineProperty(Recognizer.prototype, "processLocally", { value: false, writable: true });
    Object.assign(window, { SpeechRecognition: Recognizer, webkitSpeechRecognition: Recognizer, recognizers: made });
  }, mic);
}

const recognizer = <T,>(page: Page, run: (r: Fake) => T) =>
  page.evaluate(`(${run.toString()})(window.recognizers.at(-1))`) as Promise<T>;

async function openPanel(page: Page, width: number, mic: Mic) {
  await installRecognizer(page, mic);
  await page.setViewportSize({ width, height: 844 });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  if (width < 700) {
    if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).first().click();
    await page.getByRole("button", { name: /ISP Data/ }).first().click();
    await page.getByRole("button", { name: /Ellis Hart/ }).click();
    await page.getByRole("button", { name: /2026 ISP — Daily living supports/ }).click();
    await page.getByRole("button", { name: "Create entry" }).click();
  } else {
    await page.getByRole("button", { name: "Individuals", exact: true }).click();
    await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
    await page.getByRole("button", { name: "New shift note" }).click();
  }
  await page.getByRole("button", { name: "Draft with AI from your words" }).click();
  const panel = page.getByRole("region", { name: "Draft this note from your words" });
  await expect(panel).toBeVisible();
  return panel;
}

/** Every control in the panel is a full finger-sized target inside the screen. */
async function expectFingerSized(page: Page, step: string) {
  const bad = await page.locator(".ai-draft").evaluate((panel) =>
    [...panel.querySelectorAll("button, summary, textarea")].flatMap((el) => {
      const box = el.getBoundingClientRect();
      const fits = box.height >= 47.5 && box.width >= 47.5 && box.left >= 0 && box.right <= document.documentElement.clientWidth;
      return fits ? [] : [`${el.tagName} "${el.textContent?.trim()}" ${Math.round(box.width)}x${Math.round(box.height)}`];
    }),
  );
  expect(bad, step).toEqual([]);
}

for (const width of [320, 390, 1440]) {
  test(`microphone allowed at ${width}px: speech fills the box, and only Draft note uses it`, async ({ page }, testInfo) => {
    const panel = await openPanel(page, width, "allowed");
    const words = panel.getByLabel("Your words");
    const sent: string[] = [];
    page.on("request", (request) => {
      if (request.method() !== "GET" || new URL(request.url()).origin !== new URL(page.url()).origin) sent.push(request.url());
    });
    await panel.getByRole("button", { name: "Dictate" }).click();
    await expect(panel.getByRole("status")).toContainText("Listening… speak naturally, then tap Stop.");
    expect(await recognizer(page, (r) => r.processLocally), "on this device only").toBe(true);
    await recognizer(page, (r) => r.hear("She brushed her teeth after one reminder", false));
    await expect(words).toHaveValue("She brushed her teeth after one reminder");
    await expectFingerSized(page, "listening");
    await page.screenshot({ path: testInfo.outputPath("listening.png") });

    // Going quiet: the page says so and dictation picks up where it left off.
    await recognizer(page, (r) => r.end());
    await expect(panel.getByRole("status")).toContainText("Tap Dictate to keep going, or type the rest.");
    await expect(panel.getByRole("alert")).toHaveCount(0);
    await panel.getByRole("button", { name: "Dictate" }).click();
    await recognizer(page, (r) => r.hear("She watched TV after dinner"));
    await panel.getByRole("button", { name: "Stop" }).click();
    await expect(panel.getByRole("button", { name: "Dictate" })).toBeVisible();
    await expect(words).toHaveValue("She brushed her teeth after one reminder\nShe watched TV after dinner");
    const note = page.getByLabel(width < 700 ? /^What the person did/ : "Progress note");
    await expect(note).toHaveValue("");

    await panel.getByRole("button", { name: "Draft note" }).click();
    await expect(panel.getByRole("heading", { name: "Draft", exact: true })).toBeVisible();
    await expectFingerSized(page, "draft shown");
    // Not fullPage: that resizes the window for a moment and resets the desktop form.
    await page.screenshot({ path: testInfo.outputPath("draft.png") });
    await panel.getByRole("button", { name: "Put draft in the note" }).click();
    await expect(note).toHaveValue(/She watched TV after dinner/);
    expect(sent, "nothing said leaves this device while dictating").toEqual([]);
  });
}

for (const width of [390, 1440]) {
  test(`microphone refused at ${width}px: says what to do, and typing makes the draft`, async ({ page }, testInfo) => {
    const panel = await openPanel(page, width, "refused");
    await panel.getByRole("button", { name: "Dictate" }).click();
    await expect(panel.getByRole("alert")).toHaveText(
      "The microphone is off for Complyrer. Turn it on in your device settings to dictate, or type your notes instead.",
    );
    await expect(panel.getByRole("alert"), "seen without scrolling").toBeInViewport({ ratio: 1 });
    const uncovered = await panel.getByRole("alert").evaluate((el) => {
      const box = el.getBoundingClientRect();
      return [box.top + 2, box.bottom - 2].every((y) => el.contains(document.elementFromPoint(box.left + 4, y)));
    });
    expect(uncovered, "no bar covers it").toBe(true);
    await expect(panel.getByRole("button", { name: "Dictate" })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("refused.png") });
    await panel.getByLabel("Your words").fill("She brushed her teeth after one reminder");
    await panel.getByRole("button", { name: "Draft note" }).click();
    await expect(panel.getByRole("heading", { name: "Draft", exact: true })).toBeVisible();
    await expect(panel.getByRole("alert")).toHaveCount(0);
  });

  test(`no on-device speech at ${width}px: no Dictate button, and typing makes the draft`, async ({ page }) => {
    const panel = await openPanel(page, width, "unavailable");
    await expect(panel.getByText(/dictation is off here\. Type your notes instead\./)).toBeVisible();
    await expect(panel.getByRole("button", { name: "Dictate" })).toHaveCount(0);
    await panel.getByLabel("Your words").fill("She brushed her teeth after one reminder");
    await expectFingerSized(page, "typing only");
    await panel.getByRole("button", { name: "Draft note" }).click();
    await expect(panel.getByRole("heading", { name: "Draft", exact: true })).toBeVisible();
  });
}

test("closing the panel while listening turns the microphone off", async ({ page }) => {
  const panel = await openPanel(page, 390, "allowed");
  await panel.getByRole("button", { name: "Dictate" }).click();
  await expect(panel.getByRole("button", { name: "Stop" })).toBeVisible();
  await panel.getByRole("button", { name: "Close" }).click();
  expect(await recognizer(page, (r) => r.aborted)).toBe(true);
});
