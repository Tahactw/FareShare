// Regression coverage for PDF metadata scrubbing (issue #1409
// residual): driver documents and payment proofs uploaded as PDF
// carried their original Info/XMP metadata (author, producer, dates,
// scanner GPS) into the private bucket. sanitizePdfFile must rewrite
// the document metadata-free — including purging orphaned objects,
// not just unlinking them — and fail closed on unparseable input.
import test from "node:test";
import assert from "node:assert/strict";

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { PDFDocument, PDFName, PDFString } from "pdf-lib";

import { sanitizePdfFile } from "../src/lib/pdf-sanitize.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

async function secretPdf() {
  const doc = await PDFDocument.create();
  doc.setTitle("SecretTitleXYZ");
  doc.setAuthor("SecretAuthorXYZ");
  doc.setProducer("SecretProducerXYZ");
  doc.setCreator("SecretCreatorXYZ");
  doc.setSubject("SecretSubjectXYZ");
  doc.setKeywords(["SecretKeywordXYZ"]);
  const page = doc.addPage([200, 200]);
  // XMP metadata stream (scanner GPS lives here).
  const xmp = doc.context.stream(
    "<x:xmpmeta>SecretXmpXYZ gps:30.123456,31.123456</x:xmpmeta>",
  );
  doc.catalog.set(PDFName.of("Metadata"), doc.context.register(xmp));
  // Embedded file under /Names.
  const embedded = doc.context.stream("SecretEmbeddedXYZ");
  const names = doc.context.obj({
    EmbeddedFiles: doc.context.obj({
      Names: doc.context.obj([
        PDFString.of("secret.txt"),
        doc.context.obj({ EF: doc.context.obj({ F: doc.context.register(embedded) }) }),
      ]),
    }),
  });
  doc.catalog.set(PDFName.of("Names"), doc.context.register(names));
  // Annotation with author + action.
  const annot = doc.context.obj({
    Type: "Annot",
    Subtype: "Text",
    Rect: [0, 0, 10, 10],
    T: PDFString.of("SecretAnnotAuthorXYZ"),
    A: doc.context.obj({ S: "JavaScript", JS: PDFString.of("SecretJsXYZ") }),
  });
  page.node.set(
    PDFName.of("Annots"),
    doc.context.obj([doc.context.register(annot)]),
  );
  const bytes = await doc.save({ useObjectStreams: false });
  return new File([bytes], "licence.pdf", { type: "application/pdf" });
}

const SECRETS = [
  "SecretTitleXYZ",
  "SecretAuthorXYZ",
  "SecretProducerXYZ",
  "SecretCreatorXYZ",
  "SecretSubjectXYZ",
  "SecretKeywordXYZ",
  "SecretXmpXYZ",
  "30.123456",
  "SecretEmbeddedXYZ",
  "SecretAnnotAuthorXYZ",
  "SecretJsXYZ",
];

test("sanitized PDF carries no metadata secrets in its bytes", async () => {
  const file = await secretPdf();
  const original = Buffer.from(await file.arrayBuffer()).toString("latin1");
  // XMP/embedded/annotation secrets are plain in the original; Info
  // strings are UTF-16 hex, checked via reload below instead.
  assert.ok(original.includes("SecretXmpXYZ"));
  assert.ok(original.includes("SecretEmbeddedXYZ"));

  const clean = await sanitizePdfFile(file);
  assert.equal(clean.type, "application/pdf");
  const bytes = Buffer.from(await clean.arrayBuffer()).toString("latin1");
  for (const secret of SECRETS) {
    assert.ok(!bytes.includes(secret), `leaked ${secret}`);
  }
  const reloaded = await PDFDocument.load(
    new Uint8Array(await clean.arrayBuffer()),
    { updateMetadata: false },
  );
  assert.equal(reloaded.getPageCount(), 1);
  assert.equal(reloaded.getTitle(), undefined);
  assert.equal(reloaded.getAuthor(), undefined);
  assert.equal(reloaded.getProducer(), undefined);
  assert.equal(reloaded.getCreator(), undefined);
  assert.equal(reloaded.getSubject(), undefined);
  assert.equal(reloaded.getKeywords(), undefined);
  assert.equal(reloaded.getCreationDate(), undefined);
  assert.equal(reloaded.getModificationDate(), undefined);
  assert.equal(reloaded.catalog.get(PDFName.of("Metadata")), undefined);
  assert.equal(reloaded.catalog.get(PDFName.of("Names")), undefined);
});

test("corrupt and empty PDFs fail closed with 422", async () => {
  const corrupt = new File(["not a pdf at all"], "x.pdf", {
    type: "application/pdf",
  });
  await assert.rejects(sanitizePdfFile(corrupt), /upload_url_failed:422/);
  const empty = new File([], "x.pdf", { type: "application/pdf" });
  await assert.rejects(sanitizePdfFile(empty), /upload_url_failed:422/);
});

test("upload.ts routes PDF through the sanitizer, lazy-loaded", () => {
  const upload = read("src/lib/upload.ts");
  assert.match(upload, /mimeType === "application\/pdf"/);
  assert.match(upload, /await import\("@\/lib\/pdf-sanitize"\)/);
  assert.match(upload, /sanitize\.sanitizePdfFile\(file\)/);
  // No static pdf-lib import in upload.ts: only an actual PDF upload
  // pays the chunk, other routes keep their perf budget.
  assert.doesNotMatch(upload, /from "pdf-lib"/);
  assert.doesNotMatch(upload, /PDF still uploads as-is/);
});
