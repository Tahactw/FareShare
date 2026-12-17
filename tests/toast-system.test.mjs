// Centralized RTL toast system contract (issue #815).
//
// Source assertions in the style of server-contracts.test.mjs: pin the
// toast primitive's accessibility/queue/positioning guarantees and that
// each key action reports through it, without matching Arabic copy.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

const toast = read("src/components/Toast.tsx");
const layout = read("src/app/layout.tsx");

test("toast primitive: polite live region, roles, manual close", () => {
  assert.ok(toast.includes('aria-live="polite"'), "live region must be polite");
  assert.ok(toast.includes('role={toast.kind === "error" ? "alert" : "status"}'));
  assert.ok(toast.includes("aria-label="), "close button needs an aria-label");
  assert.ok(toast.includes("export function ToastProvider"));
  assert.ok(toast.includes("export function useToast"));
});

test("toast primitive: queue cap, dedupe, auto-dismiss", () => {
  assert.ok(/TOAST_MAX_VISIBLE = \d+/.test(toast), "visible cap must exist");
  assert.ok(
    toast.includes("next.length > TOAST_MAX_VISIBLE"),
    "stack must be capped (replace oldest)",
  );
  assert.ok(
    toast.includes("toast.kind === kind && toast.message === text"),
    "identical toasts must dedupe instead of stacking",
  );
  assert.ok(toast.includes("setTimeout"), "toasts must auto-dismiss");
  assert.ok(toast.includes("clearTimeout"), "dismiss must clear its timer");
});

test("toast primitive: above bottom nav + safe area, never blocks CTA", () => {
  assert.ok(
    toast.includes("4rem+env(safe-area-inset-bottom)"),
    "mobile offset must clear the 4rem bottom nav and the safe area",
  );
  assert.ok(toast.includes("md:bottom-"), "md+ offset (nav hidden) required");
  assert.ok(toast.includes("pointer-events-none"), "container must not block taps");
  assert.ok(toast.includes("pointer-events-auto"), "toast itself stays tappable");
});

test("toast primitive: reduced motion means no slide animation", () => {
  assert.ok(toast.includes("motion-safe:transition"));
  assert.ok(toast.includes("motion-safe:translate-y-2"));
  assert.ok(
    !/(^|[\s"`])translate-y-2/.test(toast.replaceAll("motion-safe:translate-y-2", "")),
    "slide offset must only apply under motion-safe",
  );
});

test("toast provider is mounted once in the root layout shell", () => {
  assert.ok(layout.includes('from "@/components/Toast"'));
  assert.equal(layout.split("<ToastProvider>").length - 1, 1);
  assert.equal(layout.split("</ToastProvider>").length - 1, 1);
});

test("key actions report through useToast", () => {
  const keyFiles = {
    "join trip": "src/app/matches/page.tsx",
    "publish trip": "src/app/commute/new/page.tsx",
    "board": "src/app/trips/[id]/meetup/ClientPage.tsx",
    "settle cash": "src/app/trips/[id]/summary/ClientPage.tsx",
    "subscription proof": "src/components/DriverSubscriptionCard.tsx",
  };
  for (const [action, file] of Object.entries(keyFiles)) {
    const source = read(file);
    assert.ok(source.includes("useToast"), `${action}: ${file} must use useToast`);
    assert.ok(
      source.includes("toast.success") || source.includes("toast["),
      `${action}: ${file} must toast its confirmation`,
    );
    assert.ok(
      source.includes("toast.error") || source.includes("toast["),
      `${action}: ${file} must toast its errors`,
    );
  }
});

test("field-level validation stays inline, not toasted", () => {
  // Price validation keeps its inline slot in publish + driver offer.
  assert.ok(read("src/app/commute/new/page.tsx").includes("setPriceError("));
  // PIN validation stays inline at meetup.
  assert.ok(
    read("src/app/trips/[id]/meetup/ClientPage.tsx").includes("setActionError("),
  );
  // File validation stays inline in the subscription card.
  assert.ok(read("src/components/DriverSubscriptionCard.tsx").includes("setError("));
});
