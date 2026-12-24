/**
 * T691/T701: every report in the library, made from the demo agency and
 * checked as ink on paper. A report added later is covered without editing
 * this file.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { jsPDF } from "jspdf";
import { drawnText, filledBoxes, offThePage, overlaps } from "../../testSupport/pdfInk";
import { runEveryReport } from "../../testSupport/reportRuns";

const RAW_DATE = /\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?/;

test("every report prints clean: white paper, numbered pages, nothing overlapping, nothing cut off", async (t) => {
  const runs = await runEveryReport();
  assert.ok(runs.length >= 24);
  for (const { id, docs, error } of runs) {
    await t.test(id, () => {
      assert.equal(error, "", "the report could not be made");
      assert.ok(docs.length > 0, "no document was drawn");
      const doc: jsPDF = docs[docs.length - 1];
      const rows = drawnText(doc);
      const pages = doc.getNumberOfPages();
      assert.equal(filledBoxes(doc), 0, "tinted boxes on white paper");
      assert.deepEqual(overlaps(rows), []);
      assert.deepEqual(offThePage(doc, rows), []);
      for (let page = 1; page <= pages; page += 1) {
        const here = rows.filter((row) => row.page === page);
        assert.ok(here.some((row) => row.text === `Page ${page} of ${pages}`), `page ${page} has no number`);
        // A page holding nothing but its header and footer is wasted paper.
        assert.ok(here.filter((row) => row.y > 40 && row.y < doc.internal.pageSize.getHeight() - 40).length > 1, `page ${page} is nearly empty`);
      }
      // The document id in the footer may hold a date; people read the rest.
      const raw = rows.filter((row) => !row.text.startsWith("Digital record") && RAW_DATE.test(row.text)).map((row) => row.text);
      assert.deepEqual(raw, [], "raw dates");
    });
  }
});
