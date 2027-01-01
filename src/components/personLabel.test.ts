import { test } from "node:test";
import assert from "node:assert/strict";
import { personLabel } from "./personLabel";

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
