import { test, expect, homePickerShown, reloadWithDemoEdit, type Locator, type Page } from "./fixtures";
import { mkdirSync } from "node:fs";

/**
 * A half-written shift note or event report asks before any way out of its
 * page throws it away, on the chart and the home's Reporting tab as on the
 * phone's own screens. Forms with nothing to lose never ask.
 * (The tracker and intake: leave-app-wide.spec.ts.)
 */
test.setTimeout(180_000);
// The chart and the home's page are heavy, and slow to open on a busy machine.
test.use({ actionTimeout: 30_000 });
const SHOTS = process.env.WALKTHROUGH_DIR ?? "playwright-report/screenshots";
const WIDTHS = [1440, 390];
const CHART = "#/plans/00000000-0000-4000-8000-000000000101";
const HOME = "#/sites/00000000-0000-4000-8000-000000000011";
const WORDS = "Made breakfast with one reminder";

const go = (page: Page, hash: string) => page.evaluate((to) => void (location.hash = to), hash);

async function signIn(page: Page, width: number, view: "desktop" | "mobile") {
  await page.setViewportSize({ width, height: width > 600 ? 1050 : 844 });
  // A phone shows the full pages in its own layout, over its own screens.
  if (view === "mobile" || width > 600) await page.addInitScript((pick) => localStorage.setItem("complyrer.viewMode", pick), view);
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  if (view === "desktop" && width > 600) return expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
  if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await expect(page.locator(".msh-greeting")).toBeVisible();
}

const question = (page: Page, title: string) => page.getByRole("alertdialog", { name: title });
const anyQuestion = (page: Page) => page.getByRole("alertdialog");
/** The dialog swallows presses while it fades out, so the next step waits for it to go. */
async function answer(page: Page, title: string, label: string) {
  await question(page, title).getByRole("button", { name: label, exact: true }).click();
  await expect(page.locator(".modal-backdrop")).toHaveCount(0);
}

interface Form {
  name: string;
  view: "desktop" | "mobile";
  title: string;
  discard: string;
  /** Opens the form on its page, which a person came to from another one. */
  open: (page: Page) => Promise<void>;
  box: (page: Page) => Locator;
  date: (page: Page) => Locator;
}

async function openNote(page: Page) {
  await page.locator("#chart-shift-notes").getByRole("button", { name: "New shift note" }).click();
}

const FORMS: Form[] = [
  {
    name: "chart shift note",
    view: "desktop",
    title: "Discard this shift note?",
    discard: "Discard note",
    open: async (page) => {
      await go(page, "#/staff");
      await expect(page.locator("main").getByRole("heading", { name: "Staff", exact: true }).first()).toBeVisible();
      await go(page, CHART);
      await openNote(page);
    },
    box: (page) => page.getByLabel("Progress note", { exact: true }),
    date: (page) => page.locator("#chart-shift-notes form").getByLabel("Date", { exact: true }),
  },
  {
    name: "home event report",
    view: "desktop",
    title: "Discard this event report?",
    discard: "Discard report",
    open: async (page) => {
      await go(page, "#/staff");
      await expect(page.locator("main").getByRole("heading", { name: "Staff", exact: true }).first()).toBeVisible();
      await go(page, HOME);
      await page.getByRole("tab", { name: /^Event reports/ }).click();
      await page.getByRole("button", { name: "New report" }).click();
    },
    box: (page) => page.locator(".ger-form").getByLabel("What happened"),
    date: (page) => page.locator(".ger-form").getByLabel("Event date"),
  },
  {
    name: "phone shift note",
    view: "mobile",
    title: "Discard this entry?",
    discard: "Discard entry",
    open: async (page) => {
      await page.getByRole("button", { name: /ISP Data/ }).first().click();
      await page.getByRole("button", { name: /Ellis Hart/ }).click();
      await page.getByRole("button", { name: /2026 ISP — Daily living supports/ }).click();
      await page.getByRole("button", { name: "Create entry" }).click();
    },
    box: (page) => page.getByLabel(/What the person did/),
    date: (page) => page.getByLabel("Date (Central)"),
  },
  {
    name: "phone event report",
    view: "mobile",
    title: "Discard this incident report?",
    discard: "Discard report",
    open: async (page) => {
      await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: /^More/ }).click();
      await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: /^Event Reports/ }).click();
      await page.getByRole("button", { name: "File an incident report" }).click();
    },
    box: (page) => page.getByLabel("What happened"),
    date: (page) => page.getByLabel("Event date"),
  },
];

const avatar = (page: Page) => page.getByRole("button", { name: /^Account menu for/ });

/** The menu: the sidebar on full pages, the account menu on the phone's own screens. */
async function menu(page: Page, form: Form) {
  if (form.view === "mobile") {
    await avatar(page).click();
    await page.locator(".msh-menu").getByText("Settings").click();
    return;
  }
  const open = page.getByRole("button", { name: "Open navigation" });
  if (await open.isVisible()) await open.click();
  await page.locator(".sidebar").getByRole("button", { name: "Requirements", exact: true }).click();
}
const arrived = (page: Page, form: Form) => expect(page).toHaveURL(form.view === "mobile" ? /#\/settings/ : /#\/requirements$/);

async function pressSignOut(page: Page, form: Form) {
  if (form.view === "mobile") {
    await avatar(page).click();
    await page.locator(".msh-menu").getByText("Sign out").click();
    return;
  }
  if (page.viewportSize()!.width < 600) {
    // The bottom navigation steps aside while a field is being typed in, so the
    // person puts the keyboard away first. Scrolled down, it is a strip.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const more = page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: "More", exact: true });
    const strip = page.getByRole("button", { name: "Show navigation" });
    await more.or(strip).first().waitFor();
    if (await strip.isVisible()) await strip.click();
    await more.click();
    await page.getByRole("dialog").getByRole("button", { name: /Sign out/ }).click();
    return;
  }
  await page.getByRole("button", { name: "Your profile" }).click();
  await page.getByRole("dialog", { name: "Your profile" }).getByRole("button", { name: "Sign out" }).click();
}

/** No one reloads in the same instant they type, and Chromium can miss a prompt registered that recently. */
async function reload(page: Page) {
  await page.waitForTimeout(250);
  await page.reload();
}

for (const width of WIDTHS) {
  for (const form of FORMS) {
    test(`${width}px: a half-written ${form.name} asks before every way out`, async ({ page }) => {
      const prompts: string[] = [];
      page.on("dialog", (dialog) => {
        prompts.push(dialog.type());
        void dialog.accept();
      });
      await signIn(page, width, form.view);
      await form.open(page);
      const box = form.box(page);
      await box.fill(WORDS);
      const address = page.url();
      const ask = question(page, form.title);
      const cursor = () => box.evaluate((el) => (el as HTMLTextAreaElement).selectionStart);
      const kept = async (way: string) => {
        await expect(ask, way).toBeVisible();
        await answer(page, form.title, "Keep editing");
        await expect(anyQuestion(page), `${way} asks once`).toHaveCount(0);
        await expect(box, way).toHaveValue(WORDS);
        await expect(box, way).toBeFocused();
        expect(await cursor(), `${way}: the cursor`).toBe(4);
        expect(page.url(), way).toBe(address);
      };
      await box.evaluate((el) => (el as HTMLTextAreaElement).setSelectionRange(4, 4));

      await menu(page, form);
      await expect(ask).toBeVisible();
      for (const name of ["Keep editing", form.discard])
        await expect.poll(async () => (await ask.getByRole("button", { name }).boundingBox())!.height).toBeGreaterThanOrEqual(48);
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: `${SHOTS}/leave-care-${form.name.replaceAll(" ", "-")}-${width}.png` });
      await kept("menu");
      await page.goBack();
      await kept("Back");
      await pressSignOut(page, form);
      await kept("sign-out");
      expect(prompts).toEqual([]);

      await menu(page, form);
      await answer(page, form.title, form.discard);
      await arrived(page, form);
      await expect(anyQuestion(page)).toHaveCount(0);
      await expect(box).toHaveCount(0);
    });

    test(`${width}px: a ${form.name} with nothing to lose never asks`, async ({ page }) => {
      const prompts: string[] = [];
      page.on("dialog", (dialog) => {
        prompts.push(dialog.type());
        void dialog.accept();
      });
      await signIn(page, width, form.view);
      const leaves = async (what: string) => {
        await menu(page, form);
        await arrived(page, form);
        await expect(anyQuestion(page), what).toHaveCount(0);
        if (form.view === "mobile") {
          await page.goBack();
          await expect(page.locator(".msh-main")).toBeVisible();
          await page.locator(".msh-subheader").getByRole("button").click();
          await expect(page.locator(".msh-greeting")).toBeVisible();
        }
      };
      await form.open(page);
      await expect(form.box(page)).toBeVisible();
      await leaves("untouched");
      await form.open(page);
      await form.box(page).fill(WORDS);
      await form.box(page).fill("");
      await leaves("typed and emptied");
      await form.open(page);
      await form.date(page).fill("2026-09-11");
      await leaves("date only");
      expect(prompts).toEqual([]);
    });

    test(`${width}px: closing the tab on a ${form.name} asks only while something is written`, async ({ page }) => {
      const prompts: string[] = [];
      page.on("dialog", (dialog) => {
        prompts.push(dialog.type());
        void dialog.accept();
      });
      await signIn(page, width, form.view);
      await form.open(page);
      await form.box(page).fill(WORDS);
      await form.box(page).fill("");
      await reload(page);
      expect(prompts).toEqual([]);
      // The loading screen has a main area too, so wait for the heading or greeting of the real one.
      if (form.view === "mobile") await page.locator(".msh-subheader, .msh-greeting").first().waitFor();
      if (await page.locator(".msh-subheader").count()) await page.locator(".msh-subheader").getByRole("button").click();
      await form.open(page);
      await form.box(page).fill(WORDS);
      await reload(page);
      expect(prompts).toEqual(["beforeunload"]);
    });
  }

  test(`${width}px: what was just saved never asks`, async ({ page }) => {
    const [note, report, phoneNote, phoneReport] = FORMS;
    const leaves = async (form: Form) => {
      await menu(page, form);
      await arrived(page, form);
      await expect(anyQuestion(page), form.name).toHaveCount(0);
    };
    await signIn(page, width, "mobile");
    await reloadWithDemoEdit(page, (db) => {
      db.ispPrograms.find((p: { name: string }) => p.name.endsWith("Daily living supports")).goalService = "Live more independently at home";
    });
    await expect(page.locator(".msh-greeting")).toBeVisible({ timeout: 30_000 });

    await phoneNote.open(page);
    await phoneNote.box(page).fill(WORDS);
    await page.getByRole("button", { name: "Add your signature" }).click();
    await page.getByRole("tablist", { name: "Your signature" }).getByRole("tab", { name: "Type" }).click();
    await page.getByRole("tablist", { name: "Your initials" }).getByRole("tab", { name: "Type" }).click();
    await page.locator(".sig-consent input").check();
    await page.getByRole("button", { name: "Adopt signature" }).click();
    await expect(page.getByText(/Signature on file/)).toBeVisible();
    await page.getByLabel("Start time").fill("07:00");
    await page.getByLabel("End time").fill("11:00");
    await page.getByRole("button", { name: "Save entry" }).click();
    await expect(phoneNote.box(page)).toHaveCount(0);
    await leaves(phoneNote);

    await page.goBack();
    await page.locator(".msh-subheader").getByRole("button").click();
    await phoneReport.open(page);
    await phoneReport.box(page).fill(WORDS);
    await page.getByLabel(/Electronic signature/).fill("Test Reporter");
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByLabel("Report detail")).toContainText(WORDS);
    await leaves(phoneReport);

    // The same person's chart and the home's reports, on full pages.
    await go(page, CHART);
    await openNote(page);
    const notes = page.locator("#chart-shift-notes");
    await note.box(page).fill(WORDS);
    await notes.getByLabel("Begin time").fill("07:00");
    await notes.getByLabel("End time").fill("11:30");
    await notes.getByRole("button", { name: "Save note" }).click();
    await expect(note.box(page)).toHaveCount(0);
    await leaves(note);
    await report.open(page);
    await report.box(page).fill(WORDS);
    await page.getByLabel("Reporting staff name").fill("Test Reporter");
    await page.getByLabel(/Electronic signature/).fill("Test Reporter");
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.locator(".ger-detail")).toContainText(WORDS);
    await leaves(report);
  });

  test(`${width}px: a form's own Cancel asks, and changes to a saved record say it stays`, async ({ page }) => {
    await signIn(page, width, "desktop");
    await go(page, CHART);
    const notes = page.locator("#chart-shift-notes");
    await notes.getByRole("button", { name: "Edit", exact: true }).first().click();
    const note = page.getByLabel("Progress note", { exact: true });
    const saved = await note.inputValue();
    await note.fill(WORDS);
    await notes.getByRole("button", { name: "Cancel" }).click();
    await expect(question(page, "Discard your changes?")).toContainText("The saved note stays as it was.");
    await answer(page, "Discard your changes?", "Keep editing");
    await expect(note).toHaveValue(WORDS);
    await notes.getByRole("button", { name: "Cancel" }).click();
    await answer(page, "Discard your changes?", "Discard changes");
    await expect(note).toHaveCount(0);
    await expect(notes).toContainText(saved);

    // The home's own sections, one press from a half-written report.
    await go(page, HOME);
    await page.getByRole("tab", { name: /^Event reports/ }).click();
    await page.getByRole("button", { name: "New report" }).click();
    const report = page.locator(".ger-form").getByLabel("What happened");
    await report.fill(WORDS);
    await page.getByRole("tab", { name: "Overview" }).click();
    await answer(page, "Discard this event report?", "Keep editing");
    await expect(report).toHaveValue(WORDS);
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await answer(page, "Discard this event report?", "Discard report");
    await expect(report).toHaveCount(0);
  });

  test(`${width}px: a typed follow-up on an event report asks`, async ({ page }) => {
    await signIn(page, width, "desktop");
    await go(page, "#/event-reports/ger-showcase-harper-illness");
    const closure = page.getByLabel("Closure note (required to resolve)");
    await closure.fill("Seen by the nurse, no further signs");
    await menu(page, FORMS[1]);
    await expect(question(page, "Discard your follow-up changes?")).toContainText("The event report stays as it was.");
    await answer(page, "Discard your follow-up changes?", "Keep editing");
    await expect(closure).toBeFocused();
    await page.getByRole("button", { name: "Save follow-up" }).click();
    await expect(page.getByRole("button", { name: "Save follow-up" })).toBeEnabled();
    await expect(closure).toHaveValue("Seen by the nurse, no further signs");
    await menu(page, FORMS[1]);
    await arrived(page, FORMS[1]);
    await expect(anyQuestion(page)).toHaveCount(0);
  });

  test(`${width}px: a shift note and a tracker entry on one chart are both asked about`, async ({ page }) => {
    await signIn(page, width, "desktop");
    await go(page, CHART);
    await openNote(page);
    const note = page.getByLabel("Progress note", { exact: true });
    await note.fill(WORDS);
    const widget = page.locator(".health-track-widget");
    await widget.getByRole("tab", { name: "Weight", exact: true }).click();
    await widget.getByLabel("Weight (lb)").fill("154.5");
    for (const leave of [
      () => menu(page, FORMS[0]),
      () => page.goBack(),
      () => page.locator(".individual-chart").getByRole("button", { name: /^Back to / }).click(),
    ]) {
      await leave();
      await question(page, "Discard this entry?").getByRole("button", { name: "Discard entry" }).click();
      await answer(page, "Discard this shift note?", "Keep editing");
      await expect(page.locator(".individual-chart")).toBeVisible();
      await expect(note).toHaveValue(WORDS);
    }
  });
}

/** A second tab of the same person, on the chart, where an allergy can be saved. */
async function secondTab(page: Page) {
  const other = await page.context().newPage();
  await other.clock.setFixedTime(new Date("2026-09-12T12:00:00-05:00"));
  await other.setViewportSize({ width: 1440, height: 1050 });
  await other.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await other.goto(`/${CHART}`);
  await expect(other.locator(".allergy-card")).toBeVisible({ timeout: 30_000 });
  return async (allergen: string) => {
    const editor = other.getByRole("form", { name: "Edit allergies" });
    await other.getByRole("button", { name: "Edit allergies" }).click();
    await editor.getByRole("button", { name: "Add allergen" }).click();
    await editor.getByLabel("Allergen").last().fill(allergen);
    await editor.getByRole("button", { name: "Save allergies" }).click();
    await expect(editor).toBeHidden();
  };
}

for (const form of FORMS) {
  const width = form.view === "mobile" ? 390 : 1440;
  test(`${width}px: a save in another tab leaves a half-written ${form.name} alone, and leaving asks once`, async ({ page }) => {
    await signIn(page, width, form.view);
    await form.open(page);
    const box = form.box(page);
    await box.fill(WORDS);
    await page.evaluate(() => {
      const heard = { channel: new BroadcastChannel("complyrer-saved"), saves: 0 };
      heard.channel.onmessage = () => void (heard.saves += 1);
      Object.assign(window, { heard });
    });
    const heard = () => page.evaluate(() => (window as unknown as { heard: { saves: number } }).heard.saves);
    const saveAllergy = await secondTab(page);
    const onScreen = async (allergen: string) => {
      if (form.name === "chart shift note") await expect(page.locator(".allergy-card")).toContainText(allergen);
    };

    await saveAllergy("Latex gloves");
    await expect.poll(heard).toBeGreaterThan(0);
    await onScreen("Latex gloves");
    await expect(box).toHaveValue(WORDS);

    await menu(page, form);
    await expect(question(page, form.title)).toBeVisible();
    const before = await heard();
    await saveAllergy("Bee stings");
    await expect.poll(heard).toBeGreaterThan(before);
    await onScreen("Bee stings");
    await expect(anyQuestion(page)).toHaveCount(1);
    await answer(page, form.title, "Keep editing");
    await expect(anyQuestion(page)).toHaveCount(0);
    await expect(box).toHaveValue(WORDS);

    await menu(page, form);
    await answer(page, form.title, form.discard);
    await arrived(page, form);
    await expect(anyQuestion(page)).toHaveCount(0);
  });
}
