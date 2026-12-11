// Run every FareShare integration suite in order, each in its own
// process (fresh RUN_TAG per suite). Usage: node tests/run-all.mjs
// Exits non-zero if any suite fails.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const suites = readdirSync(here)
  .filter((f) => /^\d\d-.*\.mjs$/.test(f))
  .sort();

let failedSuites = 0;
for (const suite of suites) {
  console.log(`\n===== ${suite} =====`);
  const res = spawnSync(process.execPath, [join(here, suite)], {
    stdio: "inherit",
    cwd: join(here, ".."),
    timeout: 300000,
  });
  if (res.status !== 0) {
    failedSuites++;
    console.log(`===== ${suite} FAILED (exit ${res.status}) =====`);
  }
}
console.log(
  `\n[run-all] ${suites.length - failedSuites}/${suites.length} suites passed`,
);
process.exit(failedSuites ? 1 : 0);
