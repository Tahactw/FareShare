// Issue #988: lobby vehicle header formatting.
import test from "node:test";
import assert from "node:assert/strict";
import { formatVehicleHeader } from "../src/lib/vehicle-header.ts";

test("color + make + model + year one side, plate separate", () => {
  assert.deepEqual(
    formatVehicleHeader({
      make: "هيونداي",
      model: "إلنترا",
      model_year: 2022,
      color: "فضي",
      plate_number: "أ ب ج ١٣٢",
    }),
    { label: "فضي هيونداي إلنترا 2022", plate: "أ ب ج ١٣٢" },
  );
});

test("missing fields degrade, empty row hides the header", () => {
  assert.deepEqual(formatVehicleHeader({ make: "كيا", plate_number: " " }), {
    label: "كيا",
    plate: null,
  });
  assert.equal(formatVehicleHeader(null), null);
  assert.equal(formatVehicleHeader({}), null);
  assert.deepEqual(formatVehicleHeader({ plate_number: "س ص ع ٤٥٦" }), {
    label: "عربية السائق",
    plate: "س ص ع ٤٥٦",
  });
});
