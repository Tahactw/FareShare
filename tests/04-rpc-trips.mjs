import {
  check,
  skip,
  anonClient,
  makeUser,
  getCampus,
  tripPayload,
  createGroupTrip,
  runSuite,
  hasAdminSql,
  RUN_TAG,
} from "./helpers.mjs";

const FAKE_TRIP = "00000000-0000-4000-8000-000000000000";
const reserveSeat = (user, tripId, label) =>
  user.client.rpc("reserve_trip_seat", {
    p_trip_id: tripId,
    p_seats: 1,
    p_intent_id: null,
    p_dropoff_label: `rpc-${RUN_TAG}-${label}`,
  });
const getMembers = (user, tripId) =>
  user.client.rpc("get_trip_members", { p_trip_id: tripId });
const leaveTrip = (user, tripId) =>
  user.client.rpc("leave_trip", { p_trip_id: tripId });
const readTrip = (user, tripId) =>
  user.client
    .from("trips")
    .select("id,status,seats_available,creator_id")
    .eq("id", tripId)
    .maybeSingle();
const notMatching = (result) =>
  !result.error && (!result.data || result.data.status !== "matching");
const hasActiveTripError = (error) =>
  Boolean(error) && /active trip/i.test(error.message || "");

await runSuite("04-rpc-trips", async (track) => {
  if (!hasAdminSql) {
    skip("verified trip RPC suite", "requires admin SQL");
    return;
  }

  const { campusId, meetupId } = await getCampus();
  const creator = track(await makeUser(`rpc-creator-${RUN_TAG}`, {
    gender: "male", verify: true,
  }));
  const joiner = track(await makeUser(`rpc-joiner-${RUN_TAG}`, {
    gender: "female", verify: true,
  }));
  const outsider = track(await makeUser(`rpc-outsider-${RUN_TAG}`, {
    gender: "male", verify: true,
  }));
  const unverified = track(await makeUser(`rpc-unverified-${RUN_TAG}`, {
    gender: "male",
  }));
  const anon = anonClient();

  const trip = await createGroupTrip(creator);
  const initialSeats = trip.seats_available;

  const ownMembers = await getMembers(creator, trip.id);
  check("creator membership visible", !ownMembers.error &&
    ownMembers.data?.some((row) => row.user_id === creator.id));

  const previewMembers = await getMembers(outsider, trip.id);
  const preview = previewMembers.data || [];
  const exposesContacts = preview.some((row) =>
    Object.keys(row).some((key) => /email|phone/i.test(key)));
  check("nonmember preview hides contacts", !previewMembers.error &&
    preview.length > 0 &&
    preview.every((row) => typeof row.full_name === "string" && row.full_name) &&
    !exposesContacts);

  const anonMembers = await getMembers({ client: anon }, trip.id);
  check("anon members empty", !anonMembers.error &&
    Array.isArray(anonMembers.data) && anonMembers.data.length === 0);

  const unverifiedReserve = await reserveSeat(unverified, trip.id, "unverified");
  check("unverified reserve rejected", Boolean(unverifiedReserve.error));
  const ownReserve = await reserveSeat(creator, trip.id, "own");
  check("own trip reserve rejected", Boolean(ownReserve.error));

  const joined = await reserveSeat(joiner, trip.id, "join");
  check("joiner reserve succeeds", !joined.error);
  const joinedTrip = await readTrip(creator, trip.id);
  const seatsAfterJoin = joinedTrip.data?.seats_available;
  check("reserve decrements seats", !joinedTrip.error &&
    seatsAfterJoin === initialSeats - 1);
  const twoMembers = await getMembers(creator, trip.id);
  check("two members after reserve", !twoMembers.error &&
    twoMembers.data?.length === 2);

  const duplicate = await reserveSeat(joiner, trip.id, "duplicate");
  const duplicateRows = await joiner.client
    .from("trip_participants")
    .select("id,status")
    .eq("trip_id", trip.id)
    .eq("user_id", joiner.id);
  const duplicateTrip = await readTrip(creator, trip.id);
  const duplicateStable = !duplicateRows.error && !duplicateTrip.error &&
    duplicateRows.data.length === 1 &&
    duplicateTrip.data.seats_available === seatsAfterJoin;
  check("duplicate reserve rejected or idempotent",
    Boolean(duplicate.error) || duplicateStable);
  check("duplicate reserve keeps state", duplicateStable);

  let joinerSecondTrip = null;
  let joinerCreateError = null;
  try {
    joinerSecondTrip = await createGroupTrip(joiner);
  } catch (error) {
    joinerCreateError = error;
  }
  if (joinerSecondTrip) await leaveTrip(joiner, joinerSecondTrip.id);
  await joiner.client.from("trips").update({ status: "cancelled" })
    .eq("creator_id", joiner.id).eq("status", "matching").select("id");
  // Policy (Taha 2026-12-10): one ACTIVE CREATED trip per person
  // (guard_one_active_trip is creator-scoped). Being a participant in
  // someone else's trip does not block creating your own — documented
  // here so a future policy change flips this check deliberately.
  check("participant may still create own trip (creator-scoped rule)",
    !joinerCreateError && Boolean(joinerSecondTrip));

  const secondInsert = await creator.client.from("trips")
    .insert(tripPayload({ campusId, meetupId, creatorId: creator.id }))
    .select("id").single();
  if (secondInsert.error) {
    check("active creator insert blocked", true);
  } else {
    const secondId = secondInsert.data.id;
    const hostAttempt = await creator.client.from("trip_participants").insert({
      trip_id: secondId,
      user_id: creator.id,
      role: "split_host",
      status: "confirmed",
    }).select("trip_id,user_id");
    await creator.client.from("trips").update({ status: "cancelled" })
      .eq("id", secondId).select("id");
    check("active creator host blocked", hasActiveTripError(hostAttempt.error));
  }

  const outsiderTrip = await createGroupTrip(outsider);
  const secondReserve = await reserveSeat(joiner, outsiderTrip.id, "second-active");
  if (!secondReserve.error) await leaveTrip(joiner, outsiderTrip.id);
  const outsiderLeft = await leaveTrip(outsider, outsiderTrip.id);
  const outsiderTripAfter = await readTrip(outsider, outsiderTrip.id);
  // Same creator-scoped policy: reserving a second trip as a
  // participant is currently allowed (see note above).
  check("participant may reserve second trip (creator-scoped rule)",
    !secondReserve.error);
  check("sole creator leave closes trip",
    !outsiderLeft.error && notMatching(outsiderTripAfter));

  const firstLeave = await leaveTrip(joiner, trip.id);
  const tripAfterLeave = await readTrip(creator, trip.id);
  const membersAfterLeave = await getMembers(creator, trip.id);
  check("joiner leave restores seat", !firstLeave.error && !tripAfterLeave.error &&
    tripAfterLeave.data.seats_available === initialSeats);
  check("membership returns to host", !membersAfterLeave.error &&
    membersAfterLeave.data?.length === 1 &&
    membersAfterLeave.data[0].user_id === creator.id);
  const repeatedLeave = await leaveTrip(joiner, trip.id);
  check("repeat leave rejected", Boolean(repeatedLeave.error));

  const rejoined = await reserveSeat(joiner, trip.id, "rejoin");
  check("rejoin succeeds", !rejoined.error);
  const rejoinedMembers = await getMembers(creator, trip.id);
  const rejoinedTrip = await readTrip(creator, trip.id);
  check("rejoin restores two members", !rejoinedMembers.error &&
    rejoinedMembers.data?.length === 2 && !rejoinedTrip.error &&
    rejoinedTrip.data.seats_available === seatsAfterJoin);

  const creatorLeft = await leaveTrip(creator, trip.id);
  const transferredTrip = await readTrip(joiner, trip.id);
  const transferredMembers = await getMembers(joiner, trip.id);
  check("creator leave transfers admin", !creatorLeft.error &&
    !transferredTrip.error && transferredTrip.data.creator_id === joiner.id);
  check("trip remains matching", transferredTrip.data?.status === "matching");
  check("creator removed from members", !transferredMembers.error &&
    transferredMembers.data?.some((row) => row.user_id === joiner.id) &&
    !transferredMembers.data.some((row) => row.user_id === creator.id));

  const lastLeave = await leaveTrip(joiner, trip.id);
  const closedTrip = await readTrip(joiner, trip.id);
  const closedMembers = await getMembers(joiner, trip.id);
  check("last leave closes trip", !lastLeave.error && notMatching(closedTrip));
  check("closed trip has no members", !closedMembers.error &&
    Array.isArray(closedMembers.data) && closedMembers.data.length === 0);

  const femaleCreator = track(await makeUser(`rpc-female-${RUN_TAG}`, {
    gender: "female", verify: true,
  }));
  const genderTrip = await createGroupTrip(femaleCreator, {
    gender_policy: "female_only",
  });
  const maleReserve = await reserveSeat(outsider, genderTrip.id, "male-gender");
  if (!maleReserve.error) await leaveTrip(outsider, genderTrip.id);
  check("male rejected by female_only", Boolean(maleReserve.error));
  const femaleReserve = await reserveSeat(joiner, genderTrip.id, "female-gender");
  check("female accepted by female_only", !femaleReserve.error);
  const femaleJoinerLeft = await leaveTrip(joiner, genderTrip.id);
  const femaleCreatorLeft = await leaveTrip(femaleCreator, genderTrip.id);
  const genderTripAfter = await readTrip(femaleCreator, genderTrip.id);
  check("gender trip cleanup closes", !femaleJoinerLeft.error &&
    !femaleCreatorLeft.error && notMatching(genderTripAfter));

  const fakeLeave = await leaveTrip(creator, FAKE_TRIP);
  check("fake leave is trip_not_found", fakeLeave.error?.code === "P0001" &&
    /trip_not_found/i.test(fakeLeave.error.message || ""));
  const fakeReserve = await reserveSeat(creator, FAKE_TRIP, "fake");
  check("fake reserve is not accepting", fakeReserve.error?.code === "P0001" &&
    /no longer accepting riders/i.test(fakeReserve.error.message || ""));
});
