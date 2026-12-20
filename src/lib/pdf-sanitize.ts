import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRef,
  type PDFObject,
} from "pdf-lib";

// PDF metadata scrub (issue #1409 residual, closed 2026-12-20): images
// always canvas re-encode so EXIF/GPS never uploads, but PDF documents
// (driver licence, subscription/refund proofs) uploaded their original
// bytes — Info dict (author/producer/dates) and XMP metadata (which can
// carry GPS from scanner apps) included. The bucket is private and
// admin-only, but the same rule as images applies: metadata about the
// student does not need to leave their phone.
//
// The document is rewritten with pdf-lib (lazy-loaded by upload.ts only
// on an actual PDF upload, so no other route pays the bundle):
// - every Info-dict entry deleted (standard + custom keys),
// - catalog /Metadata (XMP), /Names (embedded files + document
//   JavaScript), /OpenAction, /AA, /AF (associated files), /Perms,
//   /PieceInfo and /SpiderInfo removed,
// - page /Metadata, /AA, /AF removed; annotation author (/T) and
//   modification date (/M) stripped and annotation actions (/A, /AA)
//   removed; AcroForm /XFA removed (form fields themselves stay —
//   their values are document content the admin reviews),
// - trailer /ID removed.
// Removed subtrees are purged from the object table, not just
// unlinked: pdf-lib writes every registered indirect object, so a
// merely-unlinked XMP stream or embedded file would still ride along
// in the saved bytes as an orphan.
//
// Anything unparseable — corrupt file, password-protected/encrypted
// PDF, zero pages — fails closed with the same 422 shape as image
// re-encode failure, so callers show their existing generic upload
// copy and the original bytes never upload. A rewrite also
// invalidates any digital signature in the file; admin review here
// is visual, never signature verification, so that is acceptable —
// the same tradeoff as re-encoding a signed image proof.

const CATALOG_PURGE_KEYS = [
  "Metadata",
  "Names",
  "OpenAction",
  "AA",
  "AF",
  "Perms",
  "PieceInfo",
  "SpiderInfo",
] as const;

const PAGE_PURGE_KEYS = ["Metadata", "AA", "AF"] as const;

// Recursively delete an object subtree from the context's object
// table. Only ever called on subtrees already unlinked from the
// document, so shared page/content objects are never touched.
function purgeObject(
  doc: PDFDocument,
  obj: PDFObject | undefined,
  visited: Set<string>,
): void {
  if (!obj) return;
  if (obj instanceof PDFRef) {
    const key = obj.toString();
    if (visited.has(key)) return;
    visited.add(key);
    const target = doc.context.lookup(obj);
    purgeObject(doc, target, visited);
    doc.context.delete(obj);
    return;
  }
  if (obj instanceof PDFDict) {
    for (const [, value] of obj.entries()) purgeObject(doc, value, visited);
    return;
  }
  if (obj instanceof PDFArray) {
    for (const value of obj.asArray()) purgeObject(doc, value, visited);
  }
}

function purgeEntry(
  doc: PDFDocument,
  dict: PDFDict,
  key: string,
  visited: Set<string>,
): void {
  const name = PDFName.of(key);
  const value = dict.get(name);
  if (!value) return;
  dict.delete(name);
  purgeObject(doc, value, visited);
}

export async function sanitizePdfFile(file: File): Promise<File> {
  let doc: PDFDocument;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    // updateMetadata:false — pdf-lib otherwise stamps its own
    // Producer/Creator and current dates into the Info dict.
    // Encrypted PDFs throw here (ignoreEncryption stays false).
    doc = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch {
    throw new Error("upload_url_failed:422");
  }
  if (doc.getPageCount() === 0) throw new Error("upload_url_failed:422");

  const visited = new Set<string>();

  // Info dict: delete every entry, standard and custom alike.
  const info = doc.context.lookup(doc.context.trailerInfo.Info);
  if (info instanceof PDFDict) {
    for (const key of info.keys()) {
      const value = info.get(key);
      info.delete(key);
      purgeObject(doc, value, visited);
    }
  }
  // Trailer /ID is a document identifier that can correlate uploads.
  delete doc.context.trailerInfo.ID;

  for (const key of CATALOG_PURGE_KEYS) {
    purgeEntry(doc, doc.catalog, key, visited);
  }
  const acroForm = doc.catalog.lookup(PDFName.of("AcroForm"));
  if (acroForm instanceof PDFDict) {
    purgeEntry(doc, acroForm, "XFA", visited);
  }

  for (const page of doc.getPages()) {
    for (const key of PAGE_PURGE_KEYS) {
      purgeEntry(doc, page.node, key, visited);
    }
    const annots = page.node.lookup(PDFName.of("Annots"));
    if (annots instanceof PDFArray) {
      for (const entry of annots.asArray()) {
        const annot =
          entry instanceof PDFRef ? doc.context.lookup(entry) : entry;
        if (!(annot instanceof PDFDict)) continue;
        annot.delete(PDFName.of("T"));
        annot.delete(PDFName.of("M"));
        purgeEntry(doc, annot, "A", visited);
        purgeEntry(doc, annot, "AA", visited);
      }
    }
  }

  let out: Uint8Array;
  try {
    out = await doc.save({ useObjectStreams: false });
  } catch {
    throw new Error("upload_url_failed:422");
  }
  // Copy into a plain ArrayBuffer-backed view for the File constructor.
  const buffer = new ArrayBuffer(out.byteLength);
  new Uint8Array(buffer).set(out);
  return new File([buffer], file.name, { type: "application/pdf" });
}
