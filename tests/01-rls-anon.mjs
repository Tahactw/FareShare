import {
  anonClient,
  check,
  getCampus,
  makeUser,
  runSuite,
  RUN_TAG,
  skip,
  tripPayload,
} from "./helpers.mjs";

const FAKE_TRIP_ID = "00000000-0000-4000-8000-000000000001";
const FAKE_USER_ID = "00000000-0000-4000-8000-000000000002";
const FAKE_BLOCKED_ID = "00000000-0000-4000-8000-000000000003";
const FAKE_WRITE_TRIP_ID = "00000000-0000-4000-8000-000000000004";

const rowCount = (data) => (Array.isArray(data) ? data.length : null);
const emptyRows = ({ data, error }) =>
  !error && Array.isArray(data) && data.length === 0;
const rejectedOrEmpty = ({ data, error }) =>
  Boolean(error) || (Array.isArray(data) && data.length === 0);
const detail = (error, extra = {}) => ({
  code: error?.code,
  message: error?.message,
  ...extra,
});

runSuite("01-rls-anon", async (track) => {
  const anon = anonClient();
  const { campusId, meetupId } = await getCampus();
  const user = track(
    await makeUser(`anon-${RUN_TAG}`, { gender: "male" }),
  );
  const emailTag =
    RUN_TAG.toLowerCase().replace(/[^a-z0-9]/g, "") || "run";

  const campuses = await anon.from("campuses").select("*").limit(3);
  check(
    "anon campuses visible",
    !campuses.error &&
      Array.isArray(campuses.data) &&
      campuses.data.length > 0,
    detail(campuses.error, { count: rowCount(campuses.data) }),
  );

  const meetups = await anon
    .from("campus_meetup_points")
    .select("*")
    .limit(3);
  check(
    "anon meetups visible",
    !meetups.error && Array.isArray(meetups.data) && meetups.data.length > 0,
    detail(meetups.error, { count: rowCount(meetups.data) }),
  );

  const tripResult = await anon.from("trips").select("id,status").limit(25);
  const trips = Array.isArray(tripResult.data) ? tripResult.data : [];
  check(
    "anon trips matching only",
    !tripResult.error &&
      Array.isArray(tripResult.data) &&
      trips.every((trip) => trip.status === "matching"),
    detail(tripResult.error, { count: trips.length }),
  );
  const tripStar = await anon.from("trips").select("*").limit(1);
  check(
    "anon trips select-star denied",
    tripStar.error?.code === "42501",
    detail(tripStar.error),
  );
  const hasMatchingTrip = trips.some((trip) => trip.status === "matching");

  const hiddenTables = [
    "user_profiles",
    "notifications",
    "push_subscriptions",
    "vehicles",
    "trip_participants",
    "trip_messages",
    "settlements",
    "verification_submissions",
    "user_blocks",
    "safety_reports",
    "commute_intents",
  ];

  for (const table of hiddenTables) {
    const result = await anon.from(table).select("*").limit(3);
    check(
      `anon ${table} empty`,
      emptyRows(result),
      detail(result.error, { count: rowCount(result.data) }),
    );
  }

  const targetedReads = [
    ["anon profile by user hidden", "user_profiles", "user_id"],
    ["anon notifications by user hidden", "notifications", "user_id"],
    ["anon vehicles by user hidden", "vehicles", "driver_id"],
  ];

  for (const [name, table, column] of targetedReads) {
    const result = await anon
      .from(table)
      .select("*")
      .eq(column, user.id)
      .limit(3);
    check(
      name,
      emptyRows(result),
      detail(result.error, { count: rowCount(result.data) }),
    );
  }

  const claim = await anon.rpc("claim_push_subscription", {
    p_endpoint: `https://push.example.test/burn-${RUN_TAG}-anon-rpc`,
    p_p256dh: "anon-p256dh",
    p_auth: "anon-auth",
    p_user_agent: "01-rls-anon",
  });
  check(
    "anon claim push denied",
    claim.error?.code === "42501",
    detail(claim.error),
  );

  const members = await anon.rpc("get_trip_members", {
    p_trip_id: FAKE_TRIP_ID,
  });
  check(
    "anon members fake empty",
    members.error?.code === "42501",
    detail(members.error, { count: rowCount(members.data) }),
  );

  const leave = await anon.rpc("leave_trip", {
    p_trip_id: FAKE_TRIP_ID,
  });
  check("anon leave fake errors", Boolean(leave.error), detail(leave.error));

  const reserve = await anon.rpc("reserve_trip_seat", {
    p_trip_id: FAKE_TRIP_ID,
    p_seats: 1,
    p_intent_id: null,
    p_dropoff_label: "Anonymous test dropoff",
  });
  check(
    "anon reserve fake errors",
    Boolean(reserve.error),
    detail(reserve.error),
  );

  const blocks = await anon.rpc("list_my_blocks");
  check(
    "anon blocks RPC no rows",
    Boolean(blocks.error) ||
      (Array.isArray(blocks.data) && blocks.data.length === 0),
    detail(blocks.error, { count: rowCount(blocks.data) }),
  );

  const insertAttempts = [
    [
      "anon profile insert blocked",
      "user_profiles",
      {
        user_id: FAKE_USER_ID,
        full_name: `Anonymous Probe ${RUN_TAG}`,
        faculty: user.profile.faculty,
        gender: user.gender,
        university_email: `anon-${emailTag}@hu.edu.eg`,
        campus_id: campusId,
      },
    ],
    [
      "anon trip insert blocked",
      "trips",
      tripPayload({ campusId, meetupId, creatorId: user.id }),
    ],
    [
      "anon notification insert blocked",
      "notifications",
      {
        user_id: user.id,
        type: "system",
        title: "Anonymous probe",
        body: "This insert must not succeed",
        url: null,
        is_read: false,
      },
    ],
    [
      "anon push insert blocked",
      "push_subscriptions",
      {
        user_id: user.id,
        endpoint: `https://push.example.test/burn-${RUN_TAG}-anon-direct`,
        p256dh: "anon-p256dh",
        auth: "anon-auth",
        user_agent: "01-rls-anon",
      },
    ],
    [
      "anon block insert blocked",
      "user_blocks",
      { blocker_id: user.id, blocked_id: FAKE_BLOCKED_ID },
    ],
  ];

  for (const [name, table, payload] of insertAttempts) {
    const result = await anon.from(table).insert(payload).select("*");
    check(
      name,
      rejectedOrEmpty(result),
      detail(result.error, { returned: rowCount(result.data) }),
    );
  }

  if (hasMatchingTrip) {
    const updated = await anon
      .from("trips")
      .update({ status: "cancelled" })
      .eq("id", FAKE_WRITE_TRIP_ID)
      .select("id");
    check(
      "anon trip update no-op",
      rejectedOrEmpty(updated),
      detail(updated.error, { returned: rowCount(updated.data) }),
    );

    const deleted = await anon
      .from("trips")
      .delete()
      .eq("id", FAKE_WRITE_TRIP_ID)
      .select("id");
    check(
      "anon trip delete no-op",
      rejectedOrEmpty(deleted),
      detail(deleted.error, { returned: rowCount(deleted.data) }),
    );
  } else {
    skip("anon trip update no-op", "no anon-visible matching trip");
    skip("anon trip delete no-op", "no anon-visible matching trip");
  }
});
