// Regression coverage for #1393: env(safe-area-inset-*) only resolves
// to real values on iOS when the viewport opts into viewport-fit=cover.
// Without it every bottom clearance below silently computed to 0.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("viewport export opts into viewportFit cover", () => {
  const layout = read("src/app/layout.tsx");
  assert.match(layout, /export const viewport: Viewport = \{[^}]*viewportFit: "cover"/s);
});

test("top and side edges compensate for cover", () => {
  const layout = read("src/app/layout.tsx");
  // Header pads the notch/status-bar inset; inner bar keeps h-14.
  assert.match(layout, /<header[^>]*pt-\[env\(safe-area-inset-top\)\]/);
  // Shell pads landscape left/right insets.
  assert.match(layout, /pl-\[env\(safe-area-inset-left\)\]/);
  assert.match(layout, /pr-\[env\(safe-area-inset-right\)\]/);
  // Decorative scroll bar sits below the status-bar inset, not behind it.
  assert.match(
    read("src/components/ScrollProgress.tsx"),
    /top-\[env\(safe-area-inset-top\)\]/,
  );
  // Fixed pill below the header shifts with the header's top inset.
  assert.match(
    read("src/components/ConnectionStatusBar.tsx"),
    /top-\[calc\(4\.25rem\+env\(safe-area-inset-top\)\)\]/,
  );
});

test("known bottom safe-area consumers keep their env() padding", () => {
  const consumers = [
    "src/app/layout.tsx",
    "src/components/BottomNav.tsx",
    "src/components/ConfirmSheet.tsx",
    "src/components/InstallApp.tsx",
    "src/components/NotificationsBell.tsx",
    "src/components/PushNotifications.tsx",
    "src/components/Toast.tsx",
    "src/app/matches/page.tsx",
    "src/app/home/HomeClient.tsx",
    "src/app/onboarding/onboarding.css",
  ];
  for (const path of consumers) {
    assert.ok(
      read(path).includes("env(safe-area-inset-bottom)"),
      `${path} lost its safe-area-inset-bottom clearance`,
    );
  }
});
