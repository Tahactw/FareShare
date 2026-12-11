import {
  check,
  getCampus,
  makeUser,
  RUN_TAG,
  runSuite,
} from "./helpers.mjs";

const fakeTripId = "00000000-0000-4000-8000-000000000001";
const detail = (r) => r.error
  ? { code: r.error.code, message: r.error.message }
  : { rows: Array.isArray(r.data) ? r.data.length : undefined };
const noRows = (r) => !r.error && Array.isArray(r.data) && r.data.length === 0;
const oneRow = (r) => !r.error && Array.isArray(r.data) && r.data.length === 1;

await runSuite("02 rls own other", async (track) => {
  const a = track(await makeUser(`rls-a-${RUN_TAG}`, { gender: "male" }));
  const b = track(await makeUser(`rls-b-${RUN_TAG}`, { gender: "female" }));
  const { campusId } = await getCampus();

  const profileOwn = await a.client.from("user_profiles")
    .select("user_id,full_name").eq("user_id", a.id);
  check("profile own select", oneRow(profileOwn), detail(profileOwn));

  const profileOther = await a.client.from("user_profiles")
    .select("user_id,full_name").eq("user_id", b.id);
  check("profile other hidden", noRows(profileOther), detail(profileOther));

  const aName = `A updated ${RUN_TAG}`;
  const profileOwnUpdate = await a.client.from("user_profiles")
    .update({ full_name: aName }).eq("user_id", a.id).select("user_id,full_name");
  check(
    "profile own update",
    oneRow(profileOwnUpdate) && profileOwnUpdate.data[0].full_name === aName,
    detail(profileOwnUpdate),
  );

  const attemptedBName = `B attempted ${RUN_TAG}`;
  const profileOtherUpdate = await a.client.from("user_profiles")
    .update({ full_name: attemptedBName }).eq("user_id", b.id).select("user_id,full_name");
  check("profile other update blocked", noRows(profileOtherUpdate), detail(profileOtherUpdate));

  const profileBOwn = await b.client.from("user_profiles")
    .select("user_id,full_name").eq("user_id", b.id);
  check(
    "profile other unchanged",
    oneRow(profileBOwn) && profileBOwn.data[0].full_name === b.profile.full_name,
    detail(profileBOwn),
  );

  const profileOtherDelete = await b.client.from("user_profiles")
    .delete().eq("user_id", a.id).select("user_id");
  check("profile other delete blocked", profileOtherDelete.error?.code === "42501", detail(profileOtherDelete));

  const profileOwnDelete = await a.client.from("user_profiles")
    .delete().eq("user_id", a.id).select("user_id");
  check("profile own delete blocked", profileOwnDelete.error?.code === "42501", detail(profileOwnDelete));

  const profileAfterDelete = await a.client.from("user_profiles")
    .select("user_id").eq("user_id", a.id);
  check("profile still present", oneRow(profileAfterDelete), detail(profileAfterDelete));

  const vehicleInsert = await a.client.from("vehicles").insert({
    driver_id: a.id,
    make: "TestMake",
    model: "TestModel",
    model_year: 2022,
    color: "Blue",
    plate_number: `FS-${RUN_TAG}-V`,
    max_passenger_seats: 3,
    has_ac: true,
    verification_status: "verified",
  }).select("id,driver_id,verification_status,is_default");
  check(
    "vehicle insert sanitized",
    oneRow(vehicleInsert)
      && vehicleInsert.data[0].driver_id === a.id
      && vehicleInsert.data[0].verification_status === "pending"
      && vehicleInsert.data[0].is_default === true,
    detail(vehicleInsert),
  );

  const vehicle = oneRow(vehicleInsert) ? vehicleInsert.data[0] : null;
  if (vehicle) {
    const vehicleOwn = await a.client.from("vehicles")
      .select("id,driver_id").eq("id", vehicle.id);
    check("vehicle own select", oneRow(vehicleOwn), detail(vehicleOwn));

    const vehicleOther = await b.client.from("vehicles")
      .select("id,driver_id").eq("id", vehicle.id);
    check("vehicle other hidden", noRows(vehicleOther), detail(vehicleOther));

    const vehicleOtherUpdate = await b.client.from("vehicles")
      .update({ color: "Red" }).eq("id", vehicle.id).select("id");
    check("vehicle other update blocked", noRows(vehicleOtherUpdate), detail(vehicleOtherUpdate));

    const vehicleOwnUpdate = await a.client.from("vehicles")
      .update({ make: "EditedMake", color: "Black", verification_status: "verified" })
      .eq("id", vehicle.id).select("id,make,verification_status");
    check(
      "vehicle own update sanitized",
      oneRow(vehicleOwnUpdate)
        && vehicleOwnUpdate.data[0].make === "EditedMake"
        && vehicleOwnUpdate.data[0].verification_status === "pending",
      detail(vehicleOwnUpdate),
    );

    const vehicleOtherDelete = await b.client.from("vehicles")
      .delete().eq("id", vehicle.id).select("id");
    check("vehicle other delete blocked", noRows(vehicleOtherDelete), detail(vehicleOtherDelete));

    const vehicleOwnDelete = await a.client.from("vehicles")
      .delete().eq("id", vehicle.id).select("id");
    check("vehicle own delete", oneRow(vehicleOwnDelete), detail(vehicleOwnDelete));
  }

  const blockInsert = await a.client.from("user_blocks")
    .insert({ blocker_id: a.id, blocked_id: b.id }).select("blocker_id,blocked_id");
  check("block insert own", oneRow(blockInsert), detail(blockInsert));

  const blockOwn = await a.client.from("user_blocks").select("blocker_id,blocked_id");
  check(
    "block own select",
    oneRow(blockOwn) && blockOwn.data[0].blocked_id === b.id,
    detail(blockOwn),
  );

  const blockOther = await b.client.from("user_blocks")
    .select("blocker_id,blocked_id").eq("blocked_id", b.id);
  check("block other hidden", noRows(blockOther), detail(blockOther));

  const blockList = await a.client.rpc("list_my_blocks");
  check(
    "block rpc own",
    !blockList.error && Array.isArray(blockList.data)
      && blockList.data.some((row) => row.blocked_id === b.id && row.full_name === b.profile.full_name),
    detail(blockList),
  );

  const blockOtherDelete = await b.client.from("user_blocks").delete()
    .eq("blocker_id", a.id).eq("blocked_id", b.id).select("blocker_id,blocked_id");
  check("block other delete blocked", noRows(blockOtherDelete), detail(blockOtherDelete));

  const blockOwnDelete = await a.client.from("user_blocks").delete()
    .eq("blocker_id", a.id).eq("blocked_id", b.id).select("blocker_id,blocked_id");
  check("block own delete", oneRow(blockOwnDelete), detail(blockOwnDelete));

  const now = Date.now();
  const intentInsert = await a.client.from("commute_intents").insert({
    user_id: a.id,
    campus_id: campusId,
    preferred_mode: "driver_carpool",
    destination_label: `RLS ${RUN_TAG}`,
    destination_point: "POINT(31.326 30.0566)",
    departure_window_start: new Date(now + 60 * 60_000).toISOString(),
    departure_window_end: new Date(now + 2 * 60 * 60_000).toISOString(),
    max_wait_minutes: 20,
    seats_needed: 1,
    gender_policy: "any",
    status: "searching",
    expires_at: new Date(now + 3 * 60 * 60_000).toISOString(),
  }).select("id,user_id,preferred_mode");
  check(
    "intent insert clamped",
    oneRow(intentInsert) && intentInsert.data[0].preferred_mode === "rider_split",
    detail(intentInsert),
  );

  const intent = oneRow(intentInsert) ? intentInsert.data[0] : null;
  if (intent) {
    const intentOwn = await a.client.from("commute_intents")
      .select("id,user_id").eq("id", intent.id);
    check("intent own select", oneRow(intentOwn), detail(intentOwn));

    const intentOther = await b.client.from("commute_intents")
      .select("id,user_id").eq("id", intent.id);
    check("intent other hidden", noRows(intentOther), detail(intentOther));

    const intentOtherUpdate = await b.client.from("commute_intents")
      .update({ destination_label: `attack ${RUN_TAG}` }).eq("id", intent.id).select("id");
    check("intent other update blocked", noRows(intentOtherUpdate), detail(intentOtherUpdate));
  }

  const verificationOtherInsert = await a.client.from("verification_submissions").insert({
    user_id: b.id,
    submission_type: "student_id",
    s3_object_key: `verifications/${b.id}/tests-${RUN_TAG}.jpg`,
    status: "pending",
  }).select("user_id");
  check(
    "verification other insert denied",
    verificationOtherInsert.error?.code === "42501",
    detail(verificationOtherInsert),
  );

  const verificationMalformedKey = await a.client.from("verification_submissions").insert({
    user_id: b.id,
    submission_type: "student_id",
    s3_object_key: `tests/${RUN_TAG}/x.jpg`,
    status: "pending",
  }).select("user_id");
  check(
    "verification malformed key rejected",
    verificationMalformedKey.error?.code === "23514",
    detail(verificationMalformedKey),
  );

  const verificationOther = await a.client.from("verification_submissions")
    .select("user_id").eq("user_id", b.id);
  check("verification other hidden", noRows(verificationOther), detail(verificationOther));

  const verificationOwn = await a.client.from("verification_submissions")
    .select("user_id").eq("user_id", a.id);
  check("verification own empty", noRows(verificationOwn), detail(verificationOwn));

  for (const [label, user] of [["a", a], ["b", b]]) {
    const settlements = await user.client.from("settlements").select("id");
    check(`settlements ${label} empty`, noRows(settlements), detail(settlements));
  }

  const settlementFake = await a.client.from("settlements").insert({
    trip_id: fakeTripId,
    payer_id: a.id,
    payee_id: b.id,
    gross_amount_egp: 100,
    platform_fee_egp: 10,
    net_payee_amount_egp: 90,
    calculation_breakdown: {},
    payment_method: "cash",
    status: "pending",
  }).select("id");
  check("settlement fake trip denied", Boolean(settlementFake.error), detail(settlementFake));

  for (const [label, user] of [["a", a], ["b", b]]) {
    const reports = await user.client.from("safety_reports").select("id");
    check(`safety ${label} empty`, noRows(reports), detail(reports));
  }

  const notificationsOwn = await a.client.from("notifications").select("id,user_id");
  check(
    "notifications own visible",
    !notificationsOwn.error && Array.isArray(notificationsOwn.data)
      && notificationsOwn.data.every((row) => row.user_id === a.id),
    detail(notificationsOwn),
  );

  const notificationsOther = await b.client.from("notifications")
    .select("id,user_id").eq("user_id", a.id);
  check("notifications other hidden", noRows(notificationsOther), detail(notificationsOther));

  const notificationInsert = await a.client.from("notifications").insert({
    user_id: a.id,
    type: "test",
    title: `RLS ${RUN_TAG}`,
    body: "client insert must be denied",
    url: "/",
  }).select("id");
  check("notification insert denied", notificationInsert.error?.code === "42501", detail(notificationInsert));

  for (const [label, user] of [["a", a], ["b", b]]) {
    const participants = await user.client.from("trip_participants")
      .select("*").eq("trip_id", fakeTripId);
    check(`participants fake ${label} empty`, noRows(participants), detail(participants));

    const messages = await user.client.from("trip_messages")
      .select("*").eq("trip_id", fakeTripId);
    check(`messages fake ${label} empty`, noRows(messages), detail(messages));
  }
});
