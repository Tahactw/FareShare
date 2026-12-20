// Member-visible free text (chat bodies, full names, vehicle
// make/model/color/plate) was stored with trim() only, so bidi
// override/isolate controls (U+202A-202E, U+2066-2069), LRM/RLM,
// word joiner, BOM, zero-width space and C0/C1 controls rendered
// raw to other members: an RLO in a name, plate or chat message
// visually reverses what follows it (price, meetup point, sender
// identity spoofing). The destination label already strips these
// at write with DB CHECKs behind it (migration 20261220150000);
// this is the same treatment for the remaining free-text fields.
// U+200C (ZWNJ) and U+200D (ZWJ) stay: Arabic-script names and
// emoji sequences legitimately use them and neither can reorder
// surrounding text. The DB CHECKs in migration
// 20261221010000 forbid the same set at rest.
export function stripInvisibleControls(value: string): string {
  return value.replace(
    /[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g,
    "",
  );
}

// Same set for textarea free text shown to another person (safety
// description/resolution note, dispute + rejection reasons), except
// tab/newline/CR stay: those fields are legitimately multiline and
// stripping them would collapse paragraphs into joined words. DB
// CHECKs in migration 20261221020000 forbid the same set at rest.
export function stripInvisibleControlsMultiline(value: string): string {
  return value.replace(
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g,
    "",
  );
}
