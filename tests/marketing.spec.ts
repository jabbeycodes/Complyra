import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";

const marketing = "http://127.0.0.1:4175";
const app = "http://127.0.0.1:5174";

async function fillDemoForm(page: Page) {
  await page.getByLabel("Your name").fill("Jordan Lee");
  await page.getByLabel("Work email").fill("jordan@agency.org");
  await page.getByRole("textbox", { name: "Agency" }).fill("Cedar Ridge Supports");
  await page.getByLabel("What should we look at first?").selectOption("Delegations and signatures");
}

test.describe("marketing legal pages", () => {
  test("Privacy, Terms, and Security render with working footer links", async ({
    page,
  }) => {
    await page.goto(`${marketing}/`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Know before the auditor arrives",
    );

    for (const { path, heading, label } of [
      { path: "/privacy", heading: "Privacy Policy", label: "Privacy" },
      { path: "/terms", heading: "Terms of Service", label: "Terms" },
      { path: "/security", heading: "Security", label: "Security" },
    ]) {
      await page.locator("footer").getByRole("link", { name: label, exact: true }).first().click();
      await expect(page).toHaveURL(`${marketing}${path}`);
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
      await expect(
        page.locator("footer").getByRole("link", { name: "Privacy" }).first(),
      ).toBeVisible();
      await expect(
        page.locator("footer").getByRole("link", { name: "Terms" }).first(),
      ).toBeVisible();
      await expect(
        page.locator("footer").getByRole("link", { name: "Security" }).first(),
      ).toBeVisible();
      await page.goto(`${marketing}/`);
    }
  });

  test("desktop and phone footer legal links stay usable", async ({ page }) => {
    for (const width of [1280, 390] as const) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${marketing}/`);
      const privacy = page.locator("footer").getByRole("link", { name: "Privacy" }).first();
      await expect(privacy).toBeVisible();
      await privacy.click();
      await expect(page.getByRole("heading", { name: "Privacy Policy" })).toBeVisible();
    }
  });
});

test.describe("demo request path", () => {
  test("primary Book a demo CTA scrolls to the in-page form", async ({
    page,
  }) => {
    await page.goto(`${marketing}/`);
    const html = await page.content();
    expect(html).not.toMatch(/mailto:josh@showmeworld\.app/i);
    expect(html).not.toMatch(/mailto:[^"' >]+.*Book a demo/i);

    const cta = page.locator(".hero-actions .button.primary");
    await expect(cta).toHaveAttribute("href", "#contact");
    await cta.click();
    await expect(page.locator("#demo-form")).toBeInViewport();
    await expect(page.getByRole("button", { name: "Book a demo" })).toBeVisible();
  });

  test("demo form prepares an email instead of posting to a server", async ({ page }) => {
    const posts: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST") posts.push(r.url());
    });
    await page.goto(`${marketing}/#contact`);
    await fillDemoForm(page);
    await page.getByRole("button", { name: "Book a demo" }).click();
    await expect(page.locator("#form-status")).toHaveText(
      "Opening your email app with the request prepared. Review it there before sending.",
    );
    expect(page.url()).toMatch(/^http:\/\/127\.0\.0\.1:4175\//);
    expect(posts).toEqual([]);
  });
});

test.describe("app host copies", () => {
  test("login footer opens Privacy, Terms, and Security", async ({ page }) => {
    await page.goto(app);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    // The sign-in footer opens legal pages in a new tab (in-app browser on the phone).
    const [privacy] = await Promise.all([
      page.waitForEvent("popup"),
      page.getByRole("navigation", { name: "Legal" }).getByRole("link", { name: "Privacy" }).click(),
    ]);
    await expect(privacy).toHaveURL(`${app}/privacy`);
    await expect(privacy.getByRole("heading", { name: "Privacy Policy" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await page.goto(`${app}/terms`);
    await expect(page.getByRole("heading", { name: "Terms of Service" })).toBeVisible();
    await page.goto(`${app}/security`);
    await expect(page.getByRole("heading", { name: "Security" })).toBeVisible();
  });

  test("Book a demo: legal pages go to /site#contact, the login footer to the marketing contact form", async ({
    page,
  }) => {
    await page.goto(`${app}/privacy`);
    const demo = page.getByRole("link", { name: "Book a demo" }).first();
    await expect(demo).toHaveAttribute("href", "/site#contact");
    await demo.click();
    await expect(page).toHaveURL(/\/site#contact$/);
    await expect(page.locator("#demo-form")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Sign in" })).toHaveCount(0);

    await page.goto(app);
    await expect(
      page.getByRole("navigation", { name: "Legal" }).getByRole("link", { name: "Book a demo" }),
    ).toHaveAttribute("href", "https://complyrer.com/#contact");
  });

  test("app host /site#contact prepares the same demo email", async ({ page }) => {
    const posts: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST") posts.push(r.url());
    });
    await page.goto(`${app}/site#contact`);
    await expect(page.locator("#demo-form")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Sign in" })).toHaveCount(0);
    await fillDemoForm(page);
    await page.getByRole("button", { name: "Book a demo" }).click();
    await expect(page.locator("#form-status")).toContainText("Opening your email app");
    expect(posts).toEqual([]);
  });
});

test.describe("homepage content and layout", () => {
  test("removed claims stay removed", async ({ page }) => {
    await page.goto(`${marketing}/`);
    const html = await page.content();
    for (const claim of ["14-point", "DMH clock", "87%", "87 percent", "live evidence", "Audit-ready</b>"]) {
      expect(html).not.toContain(claim);
    }
    await expect(page.locator("#missouri")).toContainText("Based on 9 CSR 45-5.060");
  });

  test("everything essential works without JavaScript", async ({ browser }) => {
    // This test checks the no-JS content and the native <details>
    // disclosure, not motion (the reduced-motion and scroll tests below
    // cover that). On a loaded CI runner the page's infinite CSS
    // animations under the backdrop-filtered sticky nav, plus
    // scroll-behavior:smooth, starved the renderer: Playwright's click
    // loop logged "element is not stable" / "outside of the viewport" and
    // then made no progress for ~29s. Reduced motion turns those off via
    // the page's own prefers-reduced-motion rule. The Google Fonts request
    // is stubbed so a slow CDN cannot reflow the page under the click
    // (display=swap); the fallback font is what a no-JS visitor on a
    // blocked network sees anyway.
    const context = await browser.newContext({ javaScriptEnabled: false, reducedMotion: "reduce" });
    await context.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) =>
      route.fulfill({ status: 200, contentType: "text/css", body: "" }),
    );
    const p = await context.newPage();
    await p.goto(`${marketing}/`);
    await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(p.locator("[data-score]")).toHaveText("2 of 5");
    expect((await p.locator(".scene").boundingBox())!.height).toBeLessThan(900);
    // The page sets html{scroll-behavior:smooth}, so Playwright's scroll into
    // view animates and the click can keep landing "outside of the viewport"
    // until the test times out on a busy runner. Reduced motion switches the
    // page to instant scrolling and stops its transitions; the layout checks
    // above have already run with the default media.
    await p.emulateMedia({ reducedMotion: "reduce" });
    await p.getByText("See everything it does").click();
    await expect(p.getByText("Payroll export: Paycor, ADP, Gusto")).toBeVisible();
    await expect(p.locator('#contact a[href="mailto:info@complyrer.com"]')).toBeVisible();
    // Without the script a plain GET would put the visitor's details in the URL.
    await expect(p.locator("#demo-form")).toHaveAttribute("action", "mailto:info@complyrer.com");
    await context.close();
  });

  for (const size of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
    test(`reduced motion leaves no tall gap at ${size.width}x${size.height}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize(size);
      await page.goto(`${marketing}/`);
      expect((await page.locator(".scene").boundingBox())!.height).toBeLessThan(900);
      await expect(page.locator("[data-score]")).toHaveText("2 of 5");
    });
  }

  test("scrolling the opening ends on the finished record", async ({ page }) => {
    await page.goto(`${marketing}/`);
    await expect(page.locator("[data-score]")).toHaveText("0 of 5");
    await page.locator(".outcomes").scrollIntoViewIfNeeded();
    await expect(page.locator("[data-score]")).toHaveText("2 of 5");
    await expect(page.locator("[data-fixes]")).toHaveText("3 things to fix");
  });

  test("phone button appears only after the hero button scrolls away", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${marketing}/`);
    await expect(page.locator(".mobile-cta")).toBeHidden();
    await page.locator("#paperless").scrollIntoViewIfNeeded();
    await expect(page.locator(".mobile-cta")).toBeVisible();
    await page.locator("#demo-form").scrollIntoViewIfNeeded();
    await expect(page.locator(".mobile-cta")).toBeHidden();
  });

  for (const width of [320, 390, 768, 1440]) {
    test(`fits ${width}px with readable text`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${marketing}/`);
      const result = await page.evaluate(() => {
        document.querySelectorAll("details").forEach((d) => (d.open = true));
        return {
          over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          small: [...document.querySelectorAll("body *")]
            .filter(
              (e) =>
                !["SCRIPT", "STYLE"].includes(e.tagName) &&
                [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) &&
                parseFloat(getComputedStyle(e).fontSize) < 12,
            )
            .map((e) => e.textContent!.trim().slice(0, 40)),
        };
      });
      expect(result.over).toBeLessThanOrEqual(0);
      expect(result.small).toEqual([]);
    });
  }

  test("product screens are labelled, sized and described", async ({ page }) => {
    await page.goto(`${marketing}/`);
    const shots = page.locator("#readiness img");
    await expect(shots).toHaveCount(4);
    for (const img of await shots.all()) {
      expect((await img.getAttribute("alt"))!.length).toBeGreaterThan(20);
      await expect(img).toHaveAttribute("width", /\d+/);
      await expect(img).toHaveAttribute("height", /\d+/);
      await img.scrollIntoViewIfNeeded();
      await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
    }
    await expect(page.locator("#readiness")).toContainText("Evergreen demo data");
  });

  test("captions and descriptions name only what the phone crop also shows", async ({ page }) => {
    await page.goto(`${marketing}/`);
    const said = await page.locator("#readiness .shot").evaluateAll((figures) =>
      figures.map((f) => `${f.querySelector("img")!.alt} ${f.textContent}`).join(" "),
    );
    for (const cropped of ["category", "weekly hours", "shift notes", "uncovered shift"]) {
      expect(said.toLowerCase()).not.toContain(cropped);
    }
  });

  test("short landscape phones get the finished record, before and after rotating", async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto(`${marketing}/`);
    await expect(page.locator("[data-score]")).toHaveText("2 of 5");
    await expect(page.locator(".sheet").first()).toBeHidden();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator("[data-score]")).toHaveText("0 of 5");
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(page.locator("[data-score]")).toHaveText("2 of 5");
    await expect(page.locator(".record")).toHaveCSS("opacity", "1");
  });

  test("a playback failure on the public site keeps the player and offers the file", async ({ page }) => {
    await page.route("**/film.mp4", (route) => route.abort());
    await page.goto(`${marketing}/`);
    await page.locator("video").evaluate((v: HTMLVideoElement) => v.play().catch(() => {}));
    await expect(page.locator(".film-trouble a")).toHaveAttribute("href", "/film.mp4");
    await expect(page.locator(".film-trouble")).toBeVisible();
    await expect(page.locator("video")).toBeVisible();
    await expect(page.locator(".film-missing")).toBeHidden();
  });

  test("sections come in the agreed order", async ({ page }) => {
    await page.goto(`${marketing}/`);
    expect(await page.locator("main > section").evaluateAll((s) => s.map((e) => e.id))).toEqual([
      "top", "readiness", "accountability", "intelligence", "paperless", "missouri", "platform", "film", "contact",
    ]);
  });

  test("missing ISP notes name the Individual, the shift and who owes the note", async ({ page }) => {
    await page.goto(`${marketing}/`);
    const notes = page.locator("#accountability");
    const rows = notes.locator(".gap-row");
    await expect(rows).toHaveCount(3);
    for (const row of await rows.all()) {
      await expect(row).toContainText("Missing Shift note");
      await expect(row).toContainText("Note owed by");
    }
    await expect(notes).toContainText("clears itself when the note is written");
  });

  test("the agency score donut says its score in words, not color alone", async ({ page }) => {
    await page.goto(`${marketing}/`);
    const score = page.locator("#accountability .score-card");
    await expect(score.getByRole("img", { name: /Agency score 84% current/ })).toBeVisible();
    for (const status of ["Compliant", "Due soon", "Overdue or expired", "Pending review", "Upcoming"]) {
      await expect(score.locator(".score-legend")).toContainText(status);
    }
    await expect(score.locator(".house-score")).toHaveCount(3);
  });

  test("intelligence shows AI document reading with human review and the five action lanes", async ({ page }) => {
    await page.goto(`${marketing}/`);
    const ai = page.locator("#intelligence");
    await expect(ai.getByRole("heading", { level: 2 })).toBeVisible();
    await expect(ai).toContainText("PCSP");
    await expect(ai).toContainText("physician order");
    await expect(ai).toContainText("before anything becomes active");
    for (const lane of ["Urgent", "Due today", "Upcoming", "Recommended reviews", "Awaiting follow-up"]) {
      await expect(ai.locator(".lane-name", { hasText: lane })).toHaveCount(1);
    }
    await expect(ai).toContainText("Recurring gap");
    await expect(page.locator(".nav-links").getByRole("link", { name: "Intelligence" })).toHaveAttribute("href", "#intelligence");
  });

  test("the full feature list opens from one button", async ({ page }) => {
    await page.goto(`${marketing}/`);
    const item = page.getByText("Payroll export: Paycor, ADP, Gusto");
    await expect(item).toBeHidden();
    await page.getByText("See everything it does").click();
    await expect(item).toBeVisible();
  });

  test("self-check is collapsed on phones, open on desktop, and scores", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${marketing}/`);
    await expect(page.locator(".selfcheck-grid")).toBeHidden();
    await page.locator(".selfcheck summary").click();
    await page.locator(".selfcheck-item").first().click();
    await expect(page.locator("#selfcheck-score")).toHaveText("1 of 8");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${marketing}/`);
    await expect(page.locator(".selfcheck-grid")).toBeVisible();
  });

  test("film loads nothing until played and has captions", async ({ page }) => {
    await page.goto(`${marketing}/`);
    await expect(page.locator("video")).toHaveAttribute("preload", "none");
    const track = page.locator('video track[kind="captions"][srclang="en"]');
    await expect(track).toHaveAttribute("src", "/film.vtt");
    const vtt = await page.request.get(`${marketing}/film.vtt`);
    expect(vtt.headers()["content-type"]).toContain("text/vtt");
    expect(await vtt.text()).toMatch(/^WEBVTT/);
  });

  for (const [width, height, max] of [[390, 844, 12.5], [1440, 900, 9.5]]) {
    test(`page is at most ${max} screens at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto(`${marketing}/`);
      expect(
        await page.evaluate(() => document.documentElement.scrollHeight / window.innerHeight),
      ).toBeLessThanOrEqual(max);
    });
  }
});

test.describe("demo request without an email app", () => {
  const expected = (agency: string) =>
    [
      "To: info@complyrer.com",
      `Subject: ComplyRer demo request: ${agency}`,
      "",
      "Name: Jordan Lee",
      "Work email: jordan@agency.org",
      `Agency: ${agency}`,
      "Priority: Delegations and signatures",
    ].join("\n");

  test("shows and copies the prepared request, and never says it was sent", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: marketing });
    await page.goto(`${marketing}/#contact`);
    await expect(page.locator("#form-prepared")).toBeHidden();
    await fillDemoForm(page);
    const agency = 'A & "B" <b>x</b>';
    await page.getByRole("textbox", { name: "Agency" }).fill(agency);
    await page.getByRole("button", { name: "Book a demo" }).click();
    await expect(page.locator("#prepared-text")).toHaveValue(expected(agency));
    await expect(page.locator("#form-status")).not.toContainText(/\bsent\b/i);
    await page.getByRole("button", { name: "Copy request" }).click();
    await expect(page.locator("#form-status")).toHaveText(
      "Request copied. Paste it into an email to info@complyrer.com.",
    );
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(expected(agency));
    // Editing the form makes the prepared text out of date.
    await page.getByLabel("Your name").fill("Someone Else");
    await expect(page.locator("#form-prepared")).toBeHidden();
  });

  for (const mode of ["refused", "missing"]) {
    test(`clipboard ${mode}: the text is selected to copy by hand`, async ({ page }) => {
      await page.addInitScript((m) => {
        Object.defineProperty(navigator, "clipboard", {
          value: m === "missing" ? undefined : { writeText: () => Promise.reject(new Error("no")) },
        });
      }, mode);
      await page.goto(`${marketing}/#contact`);
      await fillDemoForm(page);
      await page.getByRole("button", { name: "Book a demo" }).click();
      await page.getByRole("button", { name: "Copy request" }).click();
      await expect(page.locator("#form-status")).toHaveText("Select the text above and copy it.");
      const box = page.locator("#prepared-text");
      await expect(box).toBeFocused();
      expect(
        await box.evaluate((t: HTMLTextAreaElement) => t.selectionEnd! - t.selectionStart! === t.value.length),
      ).toBe(true);
    });
  }
});

test.describe("app host /site media", () => {
  test("pictures load, and a missing film offers a link", async ({ page }) => {
    await page.goto(`${app}/site`);
    const img = page.locator("#readiness img").first();
    await img.scrollIntoViewIfNeeded();
    await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
    await page.locator("video").evaluate((v: HTMLVideoElement) => v.play().catch(() => {}));
    const link = page.locator(".film-missing a");
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", "https://complyrer.com/#film");
  });
});
