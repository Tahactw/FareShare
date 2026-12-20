// Display-name initials / first names for avatar circles and greetings.
// charAt(0) reads a UTF-16 code unit, so an emoji/astral-first name
// rendered a lone surrogate (�) in every avatar circle and a vocalized
// Arabic first letter lost its combining marks; split(" ")[0] without
// trim blanked the greeting for a leading-space stored name. Leading
// zero-width / bidi marks (chat-app paste artifacts) are invisible and
// must not become the initial either.
const LEADING_INVISIBLE = /^[\s\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]+/;
const cleaned = (name: string | null | undefined) =>
  (name ?? "").replace(LEADING_INVISIBLE, "");

let segmenter: Intl.Segmenter | undefined;

/** First grapheme cluster of the name, or the fallback when blank. */
export function nameInitial(
  name: string | null | undefined,
  fallback: string,
): string {
  const value = cleaned(name);
  if (!value) return fallback;
  if ("Segmenter" in Intl) {
    segmenter ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
    const first = segmenter.segment(value)[Symbol.iterator]().next().value;
    if (first?.segment) return first.segment;
  }
  // Older engines without Intl.Segmenter: code-point spread at least
  // keeps astral characters (emoji) whole.
  return [...value][0] ?? fallback;
}

/** First whitespace-delimited token of the name, or the fallback. */
export function firstNameOf(
  name: string | null | undefined,
  fallback: string,
): string {
  return cleaned(name).split(/\s+/)[0] || fallback;
}
