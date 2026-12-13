// @vitest-environment jsdom
/**
 * KioskClockPage.spec.tsx — component tests for the kiosk time clock.
 *
 * Named *.spec.tsx (not *.test.tsx) on purpose: the repo's `npm test`
 * runner globs only *.test.tsx and executes them with node:test, which
 * cannot run vitest-style suites. Vitest picks up *.spec.* by default, so
 * `npx vitest run src/features/kiosk/` runs these while `npm test` is
 * unaffected.
 *
 * The kiosk store is injected via setKioskClient (mocked per test); the
 * offline-queue test installs a small in-memory IndexedDB fake (no new
 * deps) because jsdom ships without IndexedDB. There is no webcam capture
 * in the kiosk, so there are no camera mocks here. T262: sign-in is the
 * employee number + the last 4 of the SSN, checked by the (mocked) server.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import KioskClockPage from "./KioskClockPage";
import { setKioskClient, type KioskPunchInput } from "./kioskClient";
import { listQueued } from "./kioskQueue";

// Vitest doesn't provide globals by default, so register RTL cleanup manually.
afterEach(() => cleanup());

/* --------------------- in-memory IndexedDB fake ---------------------- */

function installFakeIndexedDB() {
  const stores = new Map<string, Map<string, Record<string, unknown>>>();
  const clone = (v: unknown) => JSON.parse(JSON.stringify(v));
  class FakeRequest {
    result: unknown = undefined;
    error: unknown = null;
    onsuccess: ((e: unknown) => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    onupgradeneeded: ((e: unknown) => void) | null = null;
  }
  class FakeObjectStore {
    constructor(private map: Map<string, Record<string, unknown>>) {}
    private asyncOp(run: (req: FakeRequest) => void) {
      const req = new FakeRequest();
      queueMicrotask(() => {
        try {
          run(req);
          req.onsuccess?.({ target: req });
        } catch (err) {
          req.error = err;
          req.onerror?.({ target: req });
        }
      });
      return req;
    }
    put(value: Record<string, unknown>) {
      return this.asyncOp((req) => {
        this.map.set(value.id as string, clone(value));
        req.result = value.id;
      });
    }
    get(key: string) {
      return this.asyncOp((req) => {
        const found = this.map.get(key);
        req.result = found === undefined ? undefined : clone(found);
      });
    }
    getAll() {
      return this.asyncOp((req) => {
        req.result = [...this.map.values()].map(clone);
      });
    }
    delete(key: string) {
      return this.asyncOp((req) => {
        this.map.delete(key);
        req.result = undefined;
      });
    }
  }
  class FakeDB {
    objectStoreNames = { contains: (name: string) => stores.has(name) };
    createObjectStore(name: string) {
      stores.set(name, new Map());
    }
    transaction(storeName: string) {
      const tx = {
        oncomplete: null as ((e: unknown) => void) | null,
        onerror: null as ((e: unknown) => void) | null,
        error: null,
        objectStore: () => {
          const map = stores.get(storeName);
          if (!map) throw new Error(`no store ${storeName}`);
          return new FakeObjectStore(map);
        },
      };
      return tx;
    }
    close() {}
  }
  (globalThis as Record<string, unknown>).indexedDB = {
    open: () => {
      const req = new FakeRequest();
      queueMicrotask(() => {
        const db = new FakeDB();
        (req as { result: unknown }).result = db;
        if (!stores.has("punches")) req.onupgradeneeded?.({ target: req });
        req.onsuccess?.({ target: req });
      });
      return req;
    },
  };
}

/* --------------------------- client mock ----------------------------- */

const SITE = { siteId: "site-1", siteName: "Maple House", agencyId: "agency-1" };

function makeClient(overrides: Record<string, unknown> = {}) {
  const submitted: Array<{ token: string; input: KioskPunchInput }> = [];
  let failSubmit = false;
  const client = {
    resolveKioskToken: async () => ({ ...SITE }),
    verifyKioskCredential: async (..._args: string[]) => ({
      ok: true,
      staffId: "staff-1",
      displayName: "Test Staffer",
      photoUrl: null,
      pass: "pass-abc",
    }),
    suggestKioskShift: async () => ({
      shiftLabel: "Day 7a–3p",
      serviceType: "ISL Support",
      individualId: "ind-1",
      individualName: "Sample Individual",
    }),
    fetchKioskStatus: async () => ({
      clockedIn: false,
      sinceIso: null,
      scheduledShiftLabel: "Day 7a–3p",
      onBreak: false,
      breakSinceIso: null,
    }),
    fetchKioskIndividuals: async () => [{ id: "ind-1", name: "Sample Individual" }],
    submitKioskPunch: async (token: string, input: KioskPunchInput) => {
      if (failSubmit) throw new Error("network down");
      submitted.push({ token, input });
      return { ok: true };
    },
    ...overrides,
  };
  return {
    client,
    submitted,
    setFailSubmit: (v: boolean) => {
      failSubmit = v;
    },
  };
}

function pressDigits(digits: string) {
  for (const d of digits) {
    fireEvent.click(screen.getByRole("button", { name: d }));
  }
}

/** Walk the employee number + last 4 steps; lands on the kiosk home. */
async function signIn(last4 = "6789", employeeNumber = "4321") {
  await screen.findByLabelText("Employee number");
  pressDigits(employeeNumber);
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByText("Last 4 of your Social Security number");
  pressDigits(last4);
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

/** Sign in, then open the Time Clock tile; lands on the action screen. */
async function loginToActions(last4 = "6789") {
  await signIn(last4);
  await screen.findByText("Welcome, Test Staffer");
  fireEvent.click(screen.getByRole("button", { name: /Time Clock/ }));
  await screen.findByText("Hi, Test Staffer");
}

beforeEach(() => {
  delete (globalThis as Record<string, unknown>).indexedDB;
});

/* ------------------------------- tests ------------------------------- */

describe("KioskClockPage", () => {
  it("shows the house name for a valid token", async () => {
    const { client } = makeClient();
    setKioskClient(client as never);
    render(<KioskClockPage token="good-token" />);
    expect(await screen.findByRole("heading", { name: "Maple House" })).toBeTruthy();
  });

  it("shows a friendly error for an invalid token", async () => {
    const { client } = makeClient({
      resolveKioskToken: async () => {
        throw new Error("bad token");
      },
    });
    setKioskClient(client as never);
    render(<KioskClockPage token="bad-token" />);
    expect(await screen.findByText(/This kiosk link isn’t valid/)).toBeTruthy();
  });

  it("walks employee number → last 4 → clock-in to a confirmation", async () => {
    const { client, submitted } = makeClient();
    setKioskClient(client as never);
    render(<KioskClockPage token="good-token" />);
    await loginToActions();

    fireEvent.click(screen.getByRole("button", { name: "CLOCK IN" }));
    // Suggested shift, one-tap confirm — CONFIRM submits the punch directly.
    expect(await screen.findByText("Day 7a–3p")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "CONFIRM" }));

    // Confirmation: checkmark, name, kind.
    expect(await screen.findByText("Clocked in")).toBeTruthy();
    expect(screen.getByText("Test Staffer")).toBeTruthy();
    expect(submitted).toHaveLength(1);
    expect(submitted[0].token).toBe("good-token");
    expect(submitted[0].input.kind).toBe("in");
    // Verification is stamped server-side — the client sends no method.
    expect("verificationMethod" in submitted[0].input).toBe(false);
    expect(submitted[0].input.serviceType).toBe("ISL Support");
    expect(submitted[0].input.individualId).toBe("ind-1");
    expect(submitted[0].input.offline).toBe(false);
    // T262: the punch carries the sign-in's clock pass, never the last 4.
    expect(submitted[0].input.pass).toBe("pass-abc");
    expect(JSON.stringify(submitted[0].input)).not.toContain("6789");
    // No photo anywhere in the payload.
    expect("photoDataUrl" in submitted[0].input).toBe(false);
  });

  it("sends the pair to the server check and never keeps or shows the last 4", async () => {
    const calls: string[][] = [];
    const { client } = makeClient({
      verifyKioskCredential: async (...args: string[]) => {
        calls.push(args);
        return { ok: true, staffId: "staff-1", displayName: "Test Staffer", photoUrl: null, pass: "pass-abc" };
      },
    });
    setKioskClient(client as never);
    render(<KioskClockPage token="good-token" />);
    await signIn("6789");
    await screen.findByText("Welcome, Test Staffer");
    expect(calls).toEqual([["good-token", "4321", "6789"]]);
    expect(document.body.textContent).not.toContain("6789");
  });

  it("shows the staff photo on success as the 'is this you?' check", async () => {
    const { client } = makeClient({
      verifyKioskCredential: async () => ({
        ok: true,
        staffId: "staff-1",
        displayName: "Test Staffer",
        photoUrl: "https://example.invalid/photo.jpg",
        pass: "pass-abc",
      }),
    });
    setKioskClient(client as never);
    render(<KioskClockPage token="good-token" />);
    await signIn();
    const photo = (await screen.findByAltText("Photo of Test Staffer")) as HTMLImageElement;
    expect(photo.src).toBe("https://example.invalid/photo.jpg");
    expect(screen.getByText(/Not you\?/)).toBeTruthy();
  });

  it("falls back to initials when no photo is on file", async () => {
    const { client } = makeClient();
    setKioskClient(client as never);
    render(<KioskClockPage token="good-token" />);
    await signIn();
    expect(await screen.findByLabelText("No photo on file for Test Staffer")).toBeTruthy();
    expect(screen.getByText("TS")).toBeTruthy();
  });

  it("clears the session between users: Done drops the person and their pass", async () => {
    const passes = ["pass-one", "pass-two"];
    const { client, submitted } = makeClient({
      verifyKioskCredential: async () => ({
        ok: true,
        staffId: "staff-1",
        displayName: "Test Staffer",
        photoUrl: null,
        pass: passes.shift(),
      }),
      fetchKioskStatus: async () => ({
        clockedIn: true,
        sinceIso: "2026-09-16T12:00:00.000Z",
        scheduledShiftLabel: "Day 7a–3p",
        onBreak: false,
        breakSinceIso: null,
      }),
    });
    setKioskClient(client as never);
    render(<KioskClockPage token="good-token" />);
    await loginToActions();
    fireEvent.click(screen.getByRole("button", { name: "BREAK" }));
    await screen.findByText("Break started");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    const id = (await screen.findByLabelText("Employee number")) as HTMLInputElement;
    expect(id.value).toBe("");
    expect(screen.queryByText(/Test Staffer/)).toBeNull();
    await loginToActions();
    fireEvent.click(screen.getByRole("button", { name: "BREAK" }));
    await screen.findByText("Break started");
    expect(submitted.map((p) => p.input.pass)).toEqual(["pass-one", "pass-two"]);
  });

  it("refuses a wrong pair with one generic message and the tries left", async () => {
    const { client } = makeClient({
      verifyKioskCredential: async () => ({ ok: false, reason: "bad_credential", attemptsLeft: 2 }),
    });
    setKioskClient(client as never);
    render(<KioskClockPage token="good-token" />);
    await signIn("9999");
    expect(
      await screen.findByText(
        /That employee number and last 4 don’t match our records\. 2 tries left before this number is locked\./,
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/Welcome/)).toBeNull();
  });

  it("tells a person with no last 4 on file to ask HR — no fallback", async () => {
    const { client } = makeClient({
      verifyKioskCredential: async () => ({ ok: false, reason: "credential_missing" }),
    });
    setKioskClient(client as never);
    render(<KioskClockPage token="good-token" />);
    await signIn("1234");
    expect(await screen.findByText(/Ask HR to add it/)).toBeTruthy();
    expect(await screen.findByLabelText("Employee number")).toBeTruthy();
    expect(screen.queryByText(/PIN/)).toBeNull();
  });

  it("shows a lockout countdown when the number is locked", async () => {
    const lockedUntil = new Date(Date.now() + 125_000).toISOString();
    const { client } = makeClient({
      verifyKioskCredential: async () => ({ ok: false, reason: "locked", lockedUntil }),
    });
    setKioskClient(client as never);
    render(<KioskClockPage token="good-token" />);
    await signIn("9999");
    expect(await screen.findByText("Locked")).toBeTruthy();
    expect(await screen.findByText(/Try again in 2:0/)).toBeTruthy();
  });

  it("says plainly that signing in needs the connection when the server can't be reached", async () => {
    const { client } = makeClient({
      verifyKioskCredential: async () => {
        throw new TypeError("Failed to fetch");
      },
    });
    setKioskClient(client as never);
    render(<KioskClockPage token="good-token" />);
    await signIn();
    expect(await screen.findByText(/can’t reach the server, so it can’t check your sign-in/)).toBeTruthy();
    expect(screen.queryByText(/Welcome/)).toBeNull();
  });

  it("asks the meal-break attestation on clock-out and records the answer", async () => {
    const { client, submitted } = makeClient({
      fetchKioskStatus: async () => ({
        clockedIn: true,
        sinceIso: "2026-09-16T12:00:00.000Z",
        scheduledShiftLabel: "Day 7a–3p",
        onBreak: false,
        breakSinceIso: null,
      }),
    });
    setKioskClient(client as never);
    render(<KioskClockPage token="good-token" />);
    await loginToActions();

    expect(screen.getByText(/Clocked in since/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "CLOCK OUT" }));
    expect(
      await screen.findByText("Did you take your 30-minute meal break?"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "YES" }));

    expect(await screen.findByText("Clocked out")).toBeTruthy();
    expect(submitted).toHaveLength(1);
    expect(submitted[0].token).toBe("good-token");
    expect(submitted[0].input.kind).toBe("out");
    expect("verificationMethod" in submitted[0].input).toBe(false);
    expect(
      (JSON.parse(submitted[0].input.attestation as string) as { meal_break_taken: boolean })
        .meal_break_taken,
    ).toBe(true);
  });

  it("records a break punch straight from the action screen", async () => {
    const { client, submitted } = makeClient({
      fetchKioskStatus: async () => ({
        clockedIn: true,
        sinceIso: "2026-09-16T12:00:00.000Z",
        scheduledShiftLabel: "Day 7a–3p",
        onBreak: false,
        breakSinceIso: null,
      }),
    });
    setKioskClient(client as never);
    render(<KioskClockPage token="good-token" />);
    await loginToActions();

    fireEvent.click(screen.getByRole("button", { name: "BREAK" }));
    expect(await screen.findByText("Break started")).toBeTruthy();
    expect(submitted).toHaveLength(1);
    expect(submitted[0].token).toBe("good-token");
    expect(submitted[0].input.kind).toBe("break_in");
    expect("verificationMethod" in submitted[0].input).toBe(false);
    expect(submitted[0].input.serviceType).toBeNull();
    expect(submitted[0].input.individualId).toBeNull();
    expect("photoDataUrl" in submitted[0].input).toBe(false);
  });

  it("queues the punch offline and syncs it when the connection returns", async () => {
    installFakeIndexedDB();
    const { client, submitted, setFailSubmit } = makeClient();
    setFailSubmit(true);
    setKioskClient(client as never);
    render(<KioskClockPage token="good-token" />);
    await loginToActions();

    fireEvent.click(screen.getByRole("button", { name: "CLOCK IN" }));
    expect(await screen.findByText("Day 7a–3p")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "CONFIRM" }));

    // Punch went through the offline queue, not the failed submit.
    expect(await screen.findByText("Clocked in")).toBeTruthy();
    expect(screen.getByText(/Saved on this kiosk/)).toBeTruthy();
    expect(submitted).toHaveLength(0);
    const queued = await listQueued();
    expect(queued).toHaveLength(1);
    expect(queued[0].token).toBe("good-token");
    expect(queued[0].input.offline).toBe(true);
    expect(queued[0].input.kind).toBe("in");
    expect(queued[0].input.pass).toBe("pass-abc");
    expect(JSON.stringify(queued[0])).not.toContain("6789");
    expect("verificationMethod" in queued[0].input).toBe(false);
    const capturedAt = queued[0].input.punchedAt;

    // Connection returns: the `online` event flushes the queue.
    setFailSubmit(false);
    window.dispatchEvent(new Event("online"));
    await waitFor(async () => {
      expect(await listQueued()).toHaveLength(0);
    });
    expect(submitted).toHaveLength(1);
    expect(submitted[0].token).toBe("good-token");
    expect(submitted[0].input.offline).toBe(true);
    // The original punch time travels unchanged to the server.
    expect(submitted[0].input.punchedAt).toBe(capturedAt);
    expect(submitted[0].input.pass).toBe("pass-abc");
  });

  it("lets the employee pick service details when no shift is suggested", async () => {
    const { client, submitted } = makeClient({
      suggestKioskShift: async () => null,
    });
    setKioskClient(client as never);
    render(<KioskClockPage token="good-token" />);
    await loginToActions();

    fireEvent.click(screen.getByRole("button", { name: "CLOCK IN" }));
    expect(await screen.findByText(/No scheduled shift found/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Service type"), {
      target: { value: "Community Networking" },
    });
    fireEvent.change(screen.getByLabelText("Individual served"), {
      target: { value: "ind-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "CONFIRM" }));
    expect(await screen.findByText("Clocked in")).toBeTruthy();
    expect(submitted[0].token).toBe("good-token");
    expect(submitted[0].input.serviceType).toBe("Community Networking");
    expect(submitted[0].input.individualId).toBe("ind-1");
  });
});
