// READ-ONLY export of current Amplify production data before 2026-12-14.
// Usage: AMPLIFY_BACKEND_URL=... AMPLIFY_PUBLISHABLE_KEY=... \
//        ADMIN_EMAIL=... ADMIN_PASSWORD=... node supabase/export-amplify-data.mjs
// Signs in as admin (RLS own-or-admin), dumps every table to
// supabase/export/<table>.json. No writes anywhere. S3 objects: list with
// `aws s3api list-objects-v2 --bucket fareshare-uploads-692735150662`
// and download via `aws s3api get-object` per key (high-level s3 fails
// through the VM proxy).
import { mkdir, writeFile } from "node:fs/promises";

const TABLES = [
  "campuses", "campus_meetup_points", "user_profiles", "vehicles",
  "verification_submissions", "commute_intents", "trips",
  "trip_participants", "trip_messages", "settlements", "trip_ratings",
  "safety_reports", "user_blocks", "departure_rooms",
  "departure_room_members", "departure_room_messages",
];

const base = process.env.AMPLIFY_BACKEND_URL;
const key = process.env.AMPLIFY_PUBLISHABLE_KEY;
if (!base || !key) throw new Error("set AMPLIFY_BACKEND_URL + AMPLIFY_PUBLISHABLE_KEY");

// Better Auth sign-in on the Amplify backend (same endpoint shape the app
// used). If this path differs, sign in via the app and pass SESSION_TOKEN.
let token = process.env.SESSION_TOKEN ?? "";
if (!token) {
  const res = await fetch(`${base}/auth/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: key },
    body: JSON.stringify({
      email: process.env.ADMIN_EMAIL,
      password: process.env.ADMIN_PASSWORD,
    }),
  });
  if (!res.ok) throw new Error(`sign-in failed: ${res.status} ${await res.text()}`);
  const data = await res.json();
  token = data.token ?? data.session?.token ?? "";
  if (!token) throw new Error("no session token in sign-in response");
}

await mkdir(new URL("./export/", import.meta.url), { recursive: true });
for (const table of TABLES) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const res = await fetch(
      `${base}/rest/v1/${table}?select=*&limit=1000&offset=${offset}`,
      { headers: { apikey: key, Authorization: `Bearer ${token}` } },
    );
    if (!res.ok) throw new Error(`${table}: ${res.status} ${await res.text()}`);
    const page = await res.json();
    rows.push(...page);
    if (page.length < 1000) break;
  }
  await writeFile(
    new URL(`./export/${table}.json`, import.meta.url),
    JSON.stringify(rows, null, 2),
  );
  console.log(table, rows.length);
}
console.log("done — passwords do NOT export; users re-register/reset (MIGRATION.md §4)");
