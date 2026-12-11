import {
  RUN_TAG,
  anonClient,
  check,
  createGroupTrip,
  hasAdminSql,
  makeUser,
  runSuite,
  skip,
} from "./helpers.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rows = (result) => (Array.isArray(result.data) ? result.data : []);
const claim = (user, endpoint, keySuffix) =>
  user.client.rpc("claim_push_subscription", {
    p_endpoint: endpoint,
    p_p256dh: `p256dh-${RUN_TAG}-${keySuffix}`,
    p_auth: `auth-${RUN_TAG}-${keySuffix}`,
    p_user_agent: "FareShare integration test",
  });

await runSuite("06-notifications-push", async (track) => {
  const anon = anonClient();
  const a = track(await makeUser("push-a"));
  const b = track(await makeUser("push-b"));
  const profileless = track(
    await makeUser("push-no-profile", { noProfile: true }),
  );

  const endpoint1 = `https://push.example.test/burn-${RUN_TAG}-one`;
  const endpoint2 = `https://push.example.test/burn-${RUN_TAG}-two`;
  const endpoint3 = `https://push.example.test/burn-${RUN_TAG}-three`;

  const firstClaim = await claim(a, endpoint1, "a-first");
  check("A claims push endpoint", !firstClaim.error && firstClaim.data === true);

  const aInitial = await a.client
    .from("push_subscriptions")
    .select("user_id,endpoint")
    .eq("endpoint", endpoint1);
  check(
    "A sees own push subscription",
    !aInitial.error &&
      rows(aInitial).length === 1 &&
      rows(aInitial)[0].user_id === a.id,
  );

  const bInitial = await b.client
    .from("push_subscriptions")
    .select("user_id,endpoint")
    .eq("endpoint", endpoint1);
  check("B cannot see A subscription", !bInitial.error && rows(bInitial).length === 0);

  const anonInitial = await anon
    .from("push_subscriptions")
    .select("user_id,endpoint")
    .eq("endpoint", endpoint1)
    .limit(5);
  check(
    "Anon cannot see push subscriptions",
    !anonInitial.error && rows(anonInitial).length === 0,
  );

  const rotatedClaim = await claim(a, endpoint1, "a-rotated");
  const afterRotation = await a.client
    .from("push_subscriptions")
    .select("user_id,endpoint")
    .eq("endpoint", endpoint1);
  check(
    "Key rotation keeps one subscription",
    !rotatedClaim.error &&
      rotatedClaim.data === true &&
      !afterRotation.error &&
      rows(afterRotation).length === 1,
  );

  const wrongKeyRebind = await claim(b, endpoint1, "b-wrong");
  const aAfterWrongKeyRebind = await a.client
    .from("push_subscriptions")
    .select("user_id,endpoint")
    .eq("endpoint", endpoint1);
  check(
    "Wrong-key rebind refused",
    wrongKeyRebind.data !== true &&
      !aAfterWrongKeyRebind.error &&
      rows(aAfterWrongKeyRebind).length === 1 &&
      rows(aAfterWrongKeyRebind)[0].user_id === a.id,
  );

  const reboundClaim = await b.client.rpc("claim_push_subscription", {
    p_endpoint: endpoint1,
    p_p256dh: `p256dh-${RUN_TAG}-a-rotated`,
    p_auth: `auth-${RUN_TAG}-a-rotated`,
    p_user_agent: "FareShare integration test",
  });
  const aAfterRebind = await a.client
    .from("push_subscriptions")
    .select("user_id,endpoint")
    .eq("endpoint", endpoint1);
  const bAfterRebind = await b.client
    .from("push_subscriptions")
    .select("user_id,endpoint")
    .eq("endpoint", endpoint1);
  check(
    "Endpoint rebinds to B",
    !reboundClaim.error &&
      reboundClaim.data === true &&
      !bAfterRebind.error &&
      rows(bAfterRebind).length === 1 &&
      rows(bAfterRebind)[0].user_id === b.id,
  );
  check(
    "Rebind revokes A subscription",
    !aAfterRebind.error && rows(aAfterRebind).length === 0,
  );

  const anonClaim = await claim({ client: anon }, endpoint2, "anon");
  check(
    "Anon push claim is denied",
    anonClaim.data !== true && anonClaim.error?.code === "42501",
  );

  const profilelessClaim = await claim(profileless, endpoint2, "profileless");
  check("Push claim requires a profile", profilelessClaim.data !== true);

  const bDelete = await b.client
    .from("push_subscriptions")
    .delete()
    .eq("endpoint", endpoint1)
    .select("endpoint");
  const bAfterDelete = await b.client
    .from("push_subscriptions")
    .select("endpoint")
    .eq("endpoint", endpoint1);
  check(
    "B deletes owned subscription",
    !bDelete.error &&
      rows(bDelete).length === 1 &&
      !bAfterDelete.error &&
      rows(bAfterDelete).length === 0,
  );

  const thirdClaim = await claim(a, endpoint3, "a-signout");
  check("A claims sign-out endpoint", !thirdClaim.error && thirdClaim.data === true);

  const signoutDelete = await a.client
    .from("push_subscriptions")
    .delete()
    .eq("endpoint", endpoint3)
    .select("endpoint");
  const afterSignout = await a.client
    .from("push_subscriptions")
    .select("endpoint")
    .eq("endpoint", endpoint3);
  check(
    "Sign-out releases push endpoint",
    !signoutDelete.error &&
      rows(signoutDelete).length === 1 &&
      !afterSignout.error &&
      rows(afterSignout).length === 0,
  );

  if (!hasAdminSql) {
    skip("Notifications trip lifecycle", "verified users require admin SQL");
    return;
  }

  const creator = track(
    await makeUser("notif-creator", { gender: "male", verify: true }),
  );
  const joiner = track(
    await makeUser("notif-joiner", { gender: "female", verify: true }),
  );
  const third = track(
    await makeUser("notif-third", { gender: "male", verify: true }),
  );

  const trip = await createGroupTrip(creator);
  const reservation = await joiner.client.rpc("reserve_trip_seat", {
    p_trip_id: trip.id,
    p_seats: 1,
    p_intent_id: null,
    p_dropoff_label: `Notification test ${RUN_TAG}`,
  });
  check("Joiner reserves notification trip", !reservation.error);
  await sleep(1500);

  const joinedInbox = await creator.client
    .from("notifications")
    .select("*")
    .eq("user_id", creator.id);
  const joinedRows = rows(joinedInbox);
  const joinedUnread = joinedRows.filter((row) => row.is_read === false);
  check(
    "Join creates unread creator notification",
    !joinedInbox.error &&
      joinedUnread.length >= 1 &&
      joinedUnread.some(
        (row) => typeof row.type === "string" && row.type.trim().length > 0,
      ),
  );

  const joinerView = await joiner.client
    .from("notifications")
    .select("*")
    .eq("user_id", creator.id);
  check(
    "Joiner cannot read creator inbox",
    !joinerView.error && rows(joinerView).length === 0,
  );

  const firstMessage = await joiner.client
    .from("trip_messages")
    .insert({
      trip_id: trip.id,
      sender_id: joiner.id,
      body: `Message one ${RUN_TAG}`,
      message_type: "text",
    })
    .select("id");
  check(
    "First trip message is accepted",
    !firstMessage.error && rows(firstMessage).length === 1,
  );
  await sleep(1500);

  const secondMessage = await joiner.client
    .from("trip_messages")
    .insert({
      trip_id: trip.id,
      sender_id: joiner.id,
      body: `Message two ${RUN_TAG}`,
      message_type: "text",
    })
    .select("id");
  check(
    "Second trip message is accepted",
    !secondMessage.error && rows(secondMessage).length === 1,
  );
  await sleep(1500);

  const chatInbox = await creator.client
    .from("notifications")
    .select("*")
    .eq("user_id", creator.id);
  const chatRows = rows(chatInbox);
  const joinedIds = new Set(joinedRows.map((row) => row.id));
  const newChatRows = chatRows.filter((row) => !joinedIds.has(row.id));
  check(
    "Two messages create one unread row",
    !chatInbox.error &&
      newChatRows.length === 1 &&
      newChatRows[0].is_read === false,
  );

  const hasTripId = chatRows.some((row) =>
    Object.prototype.hasOwnProperty.call(row, "trip_id"),
  );
  const chatUnread = chatRows.filter((row) => row.is_read === false);
  const unreadKeys = chatUnread.map(
    (row) => `${row.type}|${hasTripId ? row.trip_id : ""}`,
  );
  check(
    "Unread notifications coalesce by type",
    chatUnread.length <= joinedUnread.length + 1 &&
      new Set(unreadKeys).size === unreadKeys.length,
  );

  const thirdView = await third.client
    .from("notifications")
    .select("*")
    .eq("user_id", creator.id);
  check(
    "Third user cannot read creator inbox",
    !thirdView.error && rows(thirdView).length === 0,
  );

  const target = newChatRows[0] ?? chatRows.find((row) => row.is_read === false);
  if (!target) {
    check("Notification update target exists", false);
  } else {
    const marked = await creator.client
      .from("notifications")
      .update({ is_read: true })
      .eq("id", target.id)
      .select("id,is_read");
    const stored = await creator.client
      .from("notifications")
      .select("id,is_read")
      .eq("id", target.id);
    check(
      "Creator read update sticks",
      !marked.error &&
        rows(marked).length === 1 &&
        rows(marked)[0].is_read === true &&
        !stored.error &&
        rows(stored).length === 1 &&
        rows(stored)[0].is_read === true,
    );

    const foreignUpdate = await joiner.client
      .from("notifications")
      .update({ is_read: false })
      .eq("id", target.id)
      .select("id");
    check(
      "Joiner cannot modify creator notification",
      !foreignUpdate.error && rows(foreignUpdate).length === 0,
    );

    const attemptedDelete = await creator.client
      .from("notifications")
      .delete()
      .eq("id", target.id)
      .select("id");
    const remaining = await creator.client
      .from("notifications")
      .select("id")
      .eq("id", target.id);
    check(
      "Notification delete remains denied",
      (attemptedDelete.error?.code === "42501" ||
        rows(attemptedDelete).length === 0) &&
        !remaining.error &&
        rows(remaining).length === 1,
    );
  }

  const markAll = await creator.client
    .from("notifications")
    .update({ is_read: true })
    .eq("user_id", creator.id)
    .eq("is_read", false)
    .select("id");
  const unreadAfterMarkAll = await creator.client
    .from("notifications")
    .select("id")
    .eq("user_id", creator.id)
    .eq("is_read", false);
  check(
    "Creator can mark all notifications read",
    !markAll.error &&
      !unreadAfterMarkAll.error &&
      rows(unreadAfterMarkAll).length === 0,
  );

  const beforeLeave = await creator.client
    .from("notifications")
    .select("id")
    .eq("user_id", creator.id);
  const leave = await joiner.client.rpc("leave_trip", { p_trip_id: trip.id });
  check("Joiner leaves notification trip", !leave.error);
  await sleep(1500);

  const afterLeave = await creator.client
    .from("notifications")
    .select("id")
    .eq("user_id", creator.id);
  check(
    "Leave adds a creator notification",
    !beforeLeave.error &&
      !afterLeave.error &&
      rows(afterLeave).length > rows(beforeLeave).length,
  );

  const closeTrip = await creator.client.rpc("leave_trip", {
    p_trip_id: trip.id,
  });
  check("Creator leaves sole remaining seat", !closeTrip.error);
});
