// Avatar upload must accept valid JPG/PNG/WebP when the picker reports
// an empty file.type (some Android pickers), like every other upload
// surface. The profile handler was the only raw file.type allowlist, so
// those files were rejected with the format message and retrying the
// same photo never succeeded. Validation goes through the shared
// isAllowedUploadFile/resolvedUploadMimeType (extension fallback,
// lowercased type); empty-type .heic/.gif still resolve to their real
// types and reject, and the picker accept list carries extension
// tokens so such files are selectable at all.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

test("avatar types/accept mirror the document/id pattern with extension tokens", () => {
  const upload = read("src/lib/upload.ts");
  assert.match(
    upload,
    /export const AVATAR_MIME_TYPES = \[\s*"image\/jpeg",\s*"image\/png",\s*"image\/webp",\s*\] as const;/,
  );
  assert.match(
    upload,
    /AVATAR_ACCEPT =\s*"image\/jpeg,image\/png,image\/webp,\.jpg,\.jpeg,\.png,\.webp"/,
  );
  // Empty-type files resolve by extension, so .heic/.gif avatars still
  // reject instead of slipping through the unknown-type pass-through.
  assert.match(upload, /heic: "image\/heic"/);
  assert.match(upload, /gif: "image\/gif"/);
  // Uppercase file.type normalizes before the allowlist check.
  assert.match(upload, /const type = file\.type\.toLowerCase\(\);/);
});

test("profile avatar handler validates via the shared helper, no raw file.type allowlist in src", () => {
  const profile = read("src/app/profile/page.tsx");
  assert.match(profile, /isAllowedUploadFile\(file, AVATAR_MIME_TYPES\)/);
  assert.match(profile, /AVATAR_MIME_TYPES/);

  const offenders = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name)) {
        const src = readFileSync(full, "utf8");
        if (/\.includes\(\s*file\.type\s*\)/.test(src)) {
          offenders.push(path.relative(root, full));
        }
      }
    }
  };
  walk(path.join(root, "src"));
  assert.deepEqual(offenders, []);
});
