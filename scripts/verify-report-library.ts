/**
 * Report Library smoke check: runs EVERY registry entry's runner against
 * the Evergreen demo seed in local mode and asserts a real PDF comes out.
 * This is the "no dead entries" proof — a catalog entry whose builder or
 * API path is broken fails here, by name.
 *
 * Run: npx tsx scripts/verify-report-library.ts
 */
import { runEveryReport } from "../src/testSupport/reportRuns";

const runs = await runEveryReport();
let failed = 0;
console.log(`Report Library smoke check — ${runs.length} entries`);
for (const { id, roleKey, file, error } of runs) {
  const problem = !file ? error
    : !file.name.endsWith(".pdf") || file.blob.size < 1000 ? `suspicious output: ${file.name} (${file.blob.size} bytes)` : "";
  if (problem) failed += 1;
  console.log(problem ? `  FAIL ${id}: ${problem}` : `  PASS ${id} — ${file!.name} (${file!.blob.size} bytes, as ${roleKey})`);
}
console.log(`${runs.length - failed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
