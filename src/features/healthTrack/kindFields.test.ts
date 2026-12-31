/**
 * kindFields.test.ts — X8: a tracker's history must show every value that
 * was entered, not only the one-line title. healthTrackDetailLines is the
 * one source the chart's history list and print both read.
 *
 * Run: node --import tsx --test src/features/healthTrack/kindFields.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { HEALTH_TRACK_KINDS, healthTrackTitle } from "../../data/healthTrack";
import {
  HEALTH_KIND_FIELDS,
  healthOptionLabel,
  formatHealthTime,
  healthTrackDetailLines,
  shownHealthDetails,
} from "./kindFields";

test("X8: every entered detail value of every kind appears in the history lines", () => {
  for (const kind of HEALTH_TRACK_KINDS) {
    const details: Record<string, string> = {};
    HEALTH_KIND_FIELDS[kind].forEach((field, i) => {
      details[field.key] =
        field.type === "date"
          ? `2026-10-${String(10 + i).padStart(2, "0")}`
          : field.type === "time"
            ? "08:30"
            : field.options?.length
              ? String(field.options[field.options.length - 1])
              : `value-${kind}-${i}`;
    });
    const lines = healthTrackDetailLines(kind, details);
    for (const field of HEALTH_KIND_FIELDS[kind]) {
      const line = lines.find((l) => l.key === field.key);
      assert.ok(line, `${kind}.${field.key} is shown in history`);
      assert.equal(line!.label, field.label);
      assert.equal(
        line!.value,
        field.type === "time" ? formatHealthTime(details[field.key]) : details[field.key],
      );
    }
  }
});

test("X8: vitals history keeps respirations, weight and height the title drops", () => {
  const details = {
    temperatureF: "98.6",
    systolic: "118",
    diastolic: "76",
    pulse: "72",
    respirations: "16",
    oxygenSaturation: "97",
    weightLb: "152",
    heightIn: "66",
  };
  const title = healthTrackTitle("vitals", details);
  assert.ok(!title.includes("152"), "the title alone omits the weight (the defect)");
  const text = healthTrackDetailLines("vitals", details)
    .map((l) => `${l.label}: ${l.value}`)
    .join(" · ");
  assert.match(text, /Respirations: 16/);
  assert.match(text, /Weight \(lb\): 152/);
  assert.match(text, /Height \(in\): 66/);
});

test("X8: values left in fields a later choice hid are not saved", () => {
  assert.deepEqual(
    shownHealthDetails("seizure", {
      entryType: "no activity",
      timeOfDay: "22:00",
      seizureType: "typed before switching",
    }),
    { entryType: "no activity", timeOfDay: "22:00" },
  );
  assert.deepEqual(
    shownHealthDetails("vitals", { pulse: "72", respirations: "16" }),
    { pulse: "72", respirations: "16" },
  );
});

test("X8: blank values are skipped and unknown stored keys are never dropped", () => {
  const lines = healthTrackDetailLines("sleep", {
    hoursSlept: "7",
    quality: "",
    interruptions: "  ",
    legacyField: "kept",
  });
  assert.deepEqual(
    lines.map((l) => [l.key, l.value]),
    [
      ["hoursSlept", "7"],
      ["legacyField", "kept"],
    ],
  );
});

test("every tracker dropdown option is shown with a capital", () => {
  for (const kind of HEALTH_TRACK_KINDS) {
    for (const field of HEALTH_KIND_FIELDS[kind]) {
      for (const option of field.options ?? []) {
        assert.match(healthOptionLabel(option), /^[A-Z]/, `${kind}.${field.key}: ${option}`);
        assert.equal(healthOptionLabel(option).toLowerCase(), option.toLowerCase());
      }
    }
  }
  assert.equal(healthOptionLabel("no activity"), "No activity");
});
