// Performance budget (issue #947): initial-load JS+CSS (gzip) per
// route, measured from the prerendered HTML in .next/server/app —
// the exact script/style files a first visit downloads. The
// nomodule polyfill chunk is excluded (modern phones never fetch
// it). Font preloads are reported separately.
//
// Usage: npm run build && node scripts/perf-budget.mjs [--check]
// --check exits 1 when a route exceeds its budget (CI gate).
import { gzipSync } from "node:zlib";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

// Budgets in gzip KB, set from the 2026-12-18 baseline after the
// #947 lightening, with ~5% headroom. Raising a budget needs a
// documented reason in the PR that does it.
// Lobby 338 -> 339 (2026-12-20, PR #1372): shared grapheme-safe
// display-name helper (src/lib/display-name.ts) replaced charAt(0)
// initials at 8 sites; lobby measured 338.4KB gzip with it.
// Home 325 -> 326 (2026-12-20, PR #1433 leader fix): page-cache
// clear helper (src/lib/page-cache.ts) rides push.ts into /home;
// measured 325.1KB gzip with it.
// Lobby 339 -> 340 (2026-12-20, pr-watch 21:25): trip-keyed
// remount wrapper on lobby/meetup/summary (cross-trip state leak
// fix) on top of the quiet floating SOS (#1464); lobby measured
// 339.4KB gzip with it.
// Lobby 340 -> 341 (2026-12-21, PR #1538): Taha-approved Gemini
// lobby redesign (#1537) — compact header/menu, seats strip,
// full-height chat; lobby measured 340.7KB gzip with it.
// Home 326 -> 327 + Lobby 341 -> 342 (2026-12-21, #1543):
// Taha-approved Gemini home + side drawer; drawer rides the
// global shell, home measured 326.9KB / lobby 341.1KB gzip.
// Lobby 342 -> 343 (2026-12-21, #1552): Taha-requested member
// actions bottom sheet (block/remove from the seat avatar);
// lobby measured 342.0KB gzip with it.
const BUDGETS_KB = {
  "/": 245,
  "/home": 327,
  "/trips/_/lobby": 343,
  "/admin/verifications": 330,
};
const DEFAULT_BUDGET_KB = 330;
// Trial override (deliberate-exceedance evidence): --budget-kb=100
const overrideArg = process.argv.find((a) => a.startsWith("--budget-kb="));
const BUDGET_OVERRIDE_KB = overrideArg
  ? Number(overrideArg.split("=")[1])
  : null;

const appDir = join(process.cwd(), ".next/server/app");
if (!existsSync(appDir)) {
  console.error("No build output. Run `npm run build` first.");
  process.exit(2);
}

function routeOf(htmlPath) {
  const rel = htmlPath.slice(appDir.length + 1).replace(/\.html$/, "");
  return rel === "index" ? "/" : `/${rel}`;
}

function measure(htmlPath) {
  const html = readFileSync(htmlPath, "utf8");
  // Drop nomodule scripts (legacy polyfill) before collecting refs.
  const modern = html.replace(/<script[^>]*noModule[^>]*><\/script>/g, "");
  const refs = new Set(
    [...modern.matchAll(/\/_next\/(static\/[^"' ]+\.(?:js|css))/g)].map(
      (m) => m[1],
    ),
  );
  let gzipBytes = 0;
  for (const ref of refs) {
    gzipBytes += gzipSync(readFileSync(join(process.cwd(), ".next", ref))).length;
  }
  const fonts = new Set(
    [...html.matchAll(/\/_next\/(static\/media\/[^"' ]+\.woff2)/g)].map(
      (m) => m[1],
    ),
  );
  let fontBytes = 0;
  for (const ref of fonts) {
    fontBytes += readFileSync(join(process.cwd(), ".next", ref)).length;
  }
  return { files: refs.size, gzipKB: gzipBytes / 1024, fontKB: fontBytes / 1024 };
}

const htmlFiles = readdirSync(appDir, { recursive: true })
  .filter((f) => String(f).endsWith(".html"))
  .map((f) => join(appDir, String(f)))
  .sort();

let failed = false;
console.log("route\tfiles\tJS+CSS gzip KB\tfonts KB\tbudget KB");
for (const htmlPath of htmlFiles) {
  const route = routeOf(htmlPath);
  const { files, gzipKB, fontKB } = measure(htmlPath);
  const budget = BUDGET_OVERRIDE_KB ?? BUDGETS_KB[route] ?? DEFAULT_BUDGET_KB;
  const over = gzipKB > budget;
  if (over) failed = true;
  console.log(
    `${route}\t${files}\t${gzipKB.toFixed(1)}\t${fontKB.toFixed(1)}\t${budget}${over ? "\tOVER BUDGET" : ""}`,
  );
}
if (process.argv.includes("--check") && failed) {
  console.error("Performance budget exceeded.");
  process.exit(1);
}
