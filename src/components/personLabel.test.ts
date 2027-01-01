import { test } from "node:test";
import assert from "node:assert/strict";
import { personLabel, personLabelById, pickedPerson } from "./personLabel";

const person = (id: string, name: string, dateOfBirth: string, site = "North", dmhId = "") =>
  ({ id, name, dateOfBirth, site, profile: { dmhId } });

test("a name nobody else has is shown alone", () => {
  const people = [person("1", "Alex Morgan", "1990-05-05"), person("2", "Alex Moore", "1971-02-03")];
  assert.equal(personLabel(people[0], people), "Alex Morgan");
  assert.equal(personLabel(people[0], []), "Alex Morgan");
});

test("a shared name adds the birth date, then only as much more as it takes", () => {
  const people = [
    person("1", "Same Name", "1990-05-05"),
    person("2", "same  name", "1971-02-03", "South"),
    person("3", "Same Name", "1971-02-03", "North", "111"),
    person("4", "Same Name", "1971-02-03", "North", "222"),
    person("5", "Same Name", ""),
  ];
  assert.deepEqual(people.map((p) => personLabel(p, people)), [
    "Same Name · born May 5, 1990",
    "same  name · born Feb 3, 1971 · South",
    "Same Name · born Feb 3, 1971 · North · DMH ID 111",
    "Same Name · born Feb 3, 1971 · North · DMH ID 222",
    "Same Name · North",
  ]);
});

test("staff who share a name are told apart by role, then house, then email", () => {
  const people = [
    { id: "1", name: "Same Staff", role: "DSP", site: "North", email: "one@example.com" },
    { id: "2", name: "Same Staff", role: "Nurse", site: "North", email: "two@example.com" },
    { id: "3", name: "Same Staff", role: "DSP", site: "South", email: "three@example.com" },
    { id: "4", name: "Same Staff", role: "DSP", site: "South", email: "four@example.com" },
    { id: "5", name: "Other Staff", role: "DSP", site: "South", email: "five@example.com" },
  ];
  assert.deepEqual(people.map((p) => personLabel(p, people)), [
    "Same Staff · DSP · North",
    "Same Staff · Nurse",
    "Same Staff · DSP · South · three@example.com",
    "Same Staff · DSP · South · four@example.com",
    "Other Staff",
  ]);
});

test("a detail the line already shows is not said twice", () => {
  const people = [person("1", "Same Name", "1990-05-05", "North"), person("2", "Same Name", "1990-05-05", "South")];
  assert.equal(personLabel(people[0], people), "Same Name · born May 5, 1990 · North");
  assert.equal(personLabel(people[0], people, ["site"]), "Same Name · born May 5, 1990");
});

test("a chosen line gives back one ID; typed words, or a line two people share, give none", () => {
  const choices = [
    { id: "1", name: "Same Name", label: "Same Name · born May 5, 1990" },
    { id: "2", name: "Same Name", label: "Same Name · born Feb 3, 1971" },
    { id: "3", name: "Twin", label: "Twin · North" },
    { id: "4", name: "Twin", label: "Twin · North" },
    { id: "5", name: "Alone", label: "Alone" },
  ];
  assert.deepEqual(pickedPerson(choices, choices[1].label), { text: choices[1].label, id: "2" });
  assert.deepEqual(pickedPerson(choices, "Same Name"), { text: "Same Name", id: null });
  assert.deepEqual(pickedPerson(choices, "Alone"), { text: "Alone", id: "5" });
  assert.deepEqual(pickedPerson(choices, "Alo"), { text: "Alo", id: null });
  assert.deepEqual(pickedPerson(choices, "Twin · North"), { text: "Twin", id: null }, "never guesses: both stay in the search");
});

test("a row with only an ID and a name borrows the details where they are readable", () => {
  const staff = [
    { id: "1", name: "Same Staff", role: "DSP" },
    { id: "2", name: "Same Staff", role: "Nurse" },
  ];
  assert.equal(personLabelById("2", "Same Staff", staff), "Same Staff · Nurse");
  assert.equal(personLabelById("9", "Same Staff", staff), "Same Staff", "an unknown ID is never described as a namesake");
  assert.equal(personLabelById("1", "Same Staff"), "Same Staff");
});
