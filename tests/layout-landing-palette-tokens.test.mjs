// Regression coverage for issue #1312: layout skip link, landing
// badges/text, and InstallApp/PushNotifications shadows still carried
// hardcoded palette literals, so light theme did not follow Design
// Tokens v3.0 there. Audit of the four named files also found
// text-[#9BAEB3] / text-[#F2F6F7] / rgba(52,211,153,0.6) in page.tsx
// and bg-black/60 + shadow-black/60 scrims in InstallApp /
// PushNotifications; all now go through existing --fs-* tokens (no
// new tokens, globals.css untouched). Alpha spots keep exact alpha
// via color-mix; scrims use --fs-scrim (rgba(0,0,0,0.60), exact).
// No allowlist. Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const FILES = {
  layout: "../src/app/layout.tsx",
  landing: "../src/app/page.tsx",
  installApp: "../src/components/InstallApp.tsx",
  pushNotifications: "../src/components/PushNotifications.tsx",
};
const sources = Object.fromEntries(
  Object.entries(FILES).map(([name, path]) => [
    name,
    readFileSync(new URL(path, import.meta.url), "utf8"),
  ]),
);

// 6/8-digit hex only: shorter matches in these files are issue refs
// in comments (#947, #1000, ...), not colours.
const HEX = /#(?:[0-9A-Fa-f]{8}|[0-9A-Fa-f]{6})\b/g;
const RGBA = /\brgba?\(/g;
const PALETTE =
  /(?:hover:|focus:|focus-visible:|active:|disabled:|placeholder:)?(?:bg|text|border|divide|ring|fill|stroke|shadow|outline|decoration|caret|accent)-(?:white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-\d+)?(?:\/\d+)?\b/g;

const count = (source, needle) => source.split(needle).length - 1;

test("layout/landing/install/push have zero hardcoded hex/rgba/palette classes", () => {
  for (const [name, source] of Object.entries(sources)) {
    assert.deepEqual(source.match(HEX) ?? [], [], `${name} hex`);
    assert.deepEqual(source.match(RGBA) ?? [], [], `${name} rgba`);
    assert.deepEqual(source.match(PALETTE) ?? [], [], `${name} palette`);
  }
});

test("layout/landing/install/push colours go through --fs-* tokens", () => {
  assert.ok(
    sources.layout.includes("focus:bg-[var(--fs-brand)]"),
    "layout skip link bg",
  );
  assert.ok(
    sources.layout.includes("focus:text-[var(--fs-on-brand)]"),
    "layout skip link text",
  );
  assert.equal(
    count(sources.landing, "text-[var(--fs-accent-text)]"),
    2,
    "landing accent icons",
  );
  assert.ok(
    sources.landing.includes(
      "border-[color-mix(in_srgb,var(--fs-accent-text)_60%,transparent)]",
    ),
    "landing free-seat dashed border",
  );
  assert.ok(
    count(sources.landing, "text-[var(--fs-text-muted)]") >= 4,
    "landing muted text",
  );
  assert.ok(
    count(sources.landing, "text-[var(--fs-text)]") >= 2,
    "landing primary text",
  );
  assert.equal(
    count(
      sources.installApp,
      "shadow-[color:color-mix(in_srgb,var(--fs-brand)_25%,transparent)]",
    ),
    1,
    "installApp brand shadow",
  );
  assert.equal(
    count(
      sources.pushNotifications,
      "shadow-[color:color-mix(in_srgb,var(--fs-brand)_25%,transparent)]",
    ),
    2,
    "pushNotifications brand shadows",
  );
  assert.ok(
    sources.installApp.includes("shadow-[color:var(--fs-scrim)]"),
    "installApp card shadow",
  );
  assert.ok(
    sources.installApp.includes("bg-[var(--fs-scrim)]"),
    "installApp scrim",
  );
  assert.ok(
    sources.pushNotifications.includes("bg-[var(--fs-scrim)]"),
    "pushNotifications scrim",
  );
});
