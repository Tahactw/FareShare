// Copy fallback chain was inconsistent: onboarding / InstaPay /
// trip-invite hand-rolled clipboard-API + legacy textarea fallback,
// while the family share link (TripSafetyActions) called bare
// navigator.clipboard.writeText (silent no-op in in-app webviews
// without the Clipboard API) and the subscription receipt copy had
// no fallback plus an error telling drivers to select receipt text
// that is not shown anywhere. One shared helper now; no surface may
// go back to bare clipboard/execCommand.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { copyTextToClipboard } from "../src/lib/clipboard.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function fakeDocument(execResult) {
  const area = {
    value: "",
    readOnly: false,
    style: {},
    focused: null,
    selection: null,
    removed: false,
    focus(opts) {
      this.focused = opts;
    },
    select() {},
    setSelectionRange(start, end) {
      this.selection = [start, end];
    },
    remove() {
      this.removed = true;
    },
  };
  return {
    area,
    body: { appendChild() {} },
    createElement: () => area,
    execCommand: () => execResult,
  };
}

test("clipboard API success copies without the legacy path", async () => {
  let written = null;
  const ok = await copyTextToClipboard("لينك", {
    navigator: {
      clipboard: {
        writeText: async (text) => {
          written = text;
        },
      },
    },
    document: fakeDocument(false),
  });
  assert.equal(ok, true);
  assert.equal(written, "لينك");
});

test("absent Clipboard API falls back to legacy textarea copy", async () => {
  const doc = fakeDocument(true);
  const ok = await copyTextToClipboard("receipt", {
    navigator: {},
    document: doc,
  });
  assert.equal(ok, true);
  assert.equal(doc.area.value, "receipt");
  assert.equal(doc.area.readOnly, true);
  assert.deepEqual(doc.area.focused, { preventScroll: true });
  // iOS Safari needs the explicit selection range.
  assert.deepEqual(doc.area.selection, [0, "receipt".length]);
  assert.equal(doc.area.removed, true);
});

test("rejected writeText falls back; total failure returns false, never throws", async () => {
  const rejecting = {
    clipboard: {
      writeText: async () => {
        throw new Error("denied");
      },
    },
  };
  assert.equal(
    await copyTextToClipboard("x", {
      navigator: rejecting,
      document: fakeDocument(true),
    }),
    true,
  );
  assert.equal(
    await copyTextToClipboard("x", {
      navigator: rejecting,
      document: fakeDocument(false),
    }),
    false,
  );
  assert.equal(
    await copyTextToClipboard("x", { navigator: {}, document: undefined }),
    false,
  );
});

test("no src surface uses bare clipboard/execCommand outside the helper", () => {
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walk(full) : [full];
    });
  for (const file of walk(path.join(root, "src"))) {
    if (!/\.(ts|tsx)$/.test(file)) continue;
    const rel = path.relative(root, file);
    if (rel === "src/lib/clipboard.ts") continue;
    const src = readFileSync(file, "utf8");
    assert.ok(!src.includes("navigator.clipboard"), `${rel} bare clipboard`);
    assert.ok(!src.includes("execCommand"), `${rel} bare execCommand`);
  }
});
