// Display-name initials / first names for avatar circles and greetings.
//
// charAt(0) reads a UTF-16 code unit, so a name starting with an
// emoji or any astral character rendered a lone surrogate (the �
// replacement glyph) in every avatar circle, and a name starting
// with a combining sequence (e.g. a vocalized Arabic letter) lost
// its marks. split(" ")[0] without trim returned "" for a stored
// name with a leading space/tab, blanking the home greeting.
// Leading zero-width / bidi marks (paste artifacts from chat apps)
// are invisible, so they must not become the initial either.

const LEADING_INVISIBLE = /^[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]+/;

function cleaned(name: string | null | undefined): string {
  if (!name) return "";
  return name.replace(LEADING_INVISIBLE, "").trim().replace(LEADING_INVISIBLE, "");
}

/** First grapheme cluster of the name, or the fallback when blank. */
export function nameInitial(
  name: string | null | undefined,
  fallback: string,
): string {
  const value = cleaned(name);
  if (!value) return fallback;
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    const segmenter = new Intl.Segmenter(undefined, {
      granularity: "grapheme",
    });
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
  const value = cleaned(name);
  if (!value) return fallback;
  return value.split(/\s+/)[0] || fallback;
}
