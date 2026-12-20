// Regression coverage for issue #1332: TripLiveTracking hardcoded
// brand hexes in Leaflet markup (car marker, destination marker,
// route polyline), bypassing Design Tokens v3.0. They now reference
// --fs-map-* tokens whose values are the exact former hexes/rgba in
// BOTH themes (pixel-identical dark/light; --fs-brand flips to
// #F58A00 in light and --fs-text/--fs-ink flip, so none could be
// reused without changing the map). divIcon HTML renders in the DOM
// so var() resolves there; Leaflet's SVG renderer writes the
// polyline color as a presentation attribute where var() does not
// resolve, so the route color is resolved via getComputedStyle at
// draw time. No allowlist. Static source scan only: no DOM, no
// network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const tracking = read("src/components/TripLiveTracking.tsx");
const globals = read("src/app/globals.css");

const HEX = /#(?:[0-9A-Fa-f]{8}|[0-9A-Fa-f]{6})\b/g;
const TOKENS = {
  "--fs-map-marker": "#FF9605",
  "--fs-map-marker-ring": "#F2F6F7",
  "--fs-map-marker-ink": "#171717",
  "--fs-map-marker-halo": "rgba(255,150,5,.22)",
  "--fs-map-marker-shadow": "rgba(0,0,0,.45)",
  "--fs-map-dest-shadow": "rgba(0,0,0,.5)",
};

test("TripLiveTracking has zero hardcoded hex and uses the map tokens", () => {
  assert.deepEqual(tracking.match(HEX) ?? [], [], "hex");
  for (const token of Object.keys(TOKENS)) {
    assert.ok(tracking.includes(`var(${token})`), token);
  }
  assert.equal(
    tracking.split("var(--fs-map-marker)").length - 1,
    3,
    "car background + destination border + route-color comment",
  );
  assert.equal(
    tracking.split("var(--fs-map-marker-ring)").length - 1,
    2,
    "car border + destination background",
  );
});

test("route polyline resolves the token via getComputedStyle, not var()", () => {
  assert.ok(
    tracking.includes("getComputedStyle(document.documentElement)"),
    "computed style on root",
  );
  assert.ok(
    tracking.includes(".getPropertyValue('--fs-map-marker')"),
    "reads the marker token",
  );
  assert.equal(
    tracking.split("color: mapRouteColor(),").length - 1,
    2,
    "polyline creation + setStyle refresh",
  );
  assert.ok(!tracking.includes("color: 'var("), "no var() as SVG color");
});

test("map tokens keep the exact former values in both themes", () => {
  for (const [token, value] of Object.entries(TOKENS)) {
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const defs = [
      ...globals.matchAll(new RegExp(`${token}:\\s*(${escaped});`, "g")),
    ].map((m) => m[1]);
    assert.deepEqual(defs, [value, value], token);
  }
});
