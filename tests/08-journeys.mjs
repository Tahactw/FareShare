// FareShare E2E user journeys + concurrency probes (credit-burn wave 2,
// batch C, 2026-12-11). Suites 01-07 probe units (RLS, guards, RPCs,
// roles, push); this suite walks whole user journeys end to end against
// the live Supabase project with throwaway burntest-<tag>-*@hu.edu.eg
// accounts, then races the seat RPCs.
//
// Admin approval is SIMULATED with adminSql (service SQL mirroring
// src/app/admin/verifications/page.tsx flips) for two reasons:
//  1. there is no throwaway admin client, and
//  2. inserting a real pending student_id submission would fire
//     push_on_verification_submitted and notify the REAL admin's
//     inbox/push. Driver documents (driver_license /
//     vehicle_registration) do not notify admins, so journey B inserts
//     real submission rows. The Google journey inserts a fake
//     auth.identities google row for the throwaway user (cascade-deleted
//     with the auth user at cleanup).
import {
  check, skip, makeUser, getCampus, tripPayload, createGroupTrip,
  runSuite, hasAdminSql, adminSql, RUN_TAG,
} from "./helpers.mjs";

const sleep = (ms = 500) => new Promise((r) => setTimeout(r, ms));
const rows = (res) => (Array.isArray(res?.data) ? res.data : []);
const brief = (e) => (e ? `${e.code ?? ""} ${e.message ?? e}`.trim().slice(0, 200) : "");
const mk = async (track, label, opts) => track(await makeUser(label, opts));

async function profileOf(user) {
  const res = await user.client.from("user_profiles")
    .select("student_status,driver_status,role_flags")
    .eq("user_id", user.id).maybeSingle();
  return res.data ?? null;
}
const setProfile = (user, values) => user.client.from("user_profiles")
  .update(values).eq("user_id", user.id).select("user_id");
async function inboxOf(user) {
  const res = await user.client.from("notifications").select("*")
    .eq("user_id", user.id).order("created_at", { ascending: true });
  return rows(res);
}
const typesOf = (list) => [...new Set(list.map((n) => n.type))];
const unread = (list) => list.filter((n) => n.is_read === false);
const reserve = (user, tripId, seats = 1) => user.client.rpc("reserve_trip_seat", {
  p_trip_id: tripId, p_seats: seats, p_intent_id: null,
  p_dropoff_label: `journey-${RUN_TAG}`,
});
const leave = (user, tripId) => user.client.rpc("leave_trip", { p_trip_id: tripId });
async function members(user, tripId) {
  return rows(await user.client.rpc("get_trip_members", { p_trip_id: tripId }));
}
async function readTrip(user, tripId) {
  const res = await user.client.from("trips")
    .select("id,status,seats_available,total_seats,creator_id,trip_mode,vehicle_id,price_per_seat_egp")
    .eq("id", tripId).maybeSingle();
  return res.data ?? null;
}
const sendMsg = (user, tripId, body) => user.client.from("trip_messages")
  .insert({ trip_id: tripId, sender_id: user.id, body, message_type: "text" })
  .select("id");
async function messagesOf(user, tripId) {
  return rows(await user.client.from("trip_messages")
    .select("id,sender_id,body,message_type,created_at")
    .eq("trip_id", tripId).order("created_at", { ascending: true }));
}

// ---------- Journey A: email signup -> pending -> approve -> group ----------
// -> join -> chat -> leave -> rejoin -> admin transfer -> close, with the
// notification inbox asserted at every step.
async function journeyA(track) {
  const { campusId, meetupId } = await getCampus();
  const host = await mk(track, "j-host", { gender: "male" });
  const p0 = await profileOf(host);
  check("A: email signup lands unverified / not driver / no admin flag",
    p0?.student_status === "unverified" && p0?.driver_status === "none" &&
    !(p0?.role_flags ?? []).includes("admin"),
    `${p0?.student_status}/${p0?.driver_status}`);

  await setProfile(host, { student_status: "pending_review" });
  check("A: ID-upload flip to pending_review sticks",
    (await profileOf(host))?.student_status === "pending_review");

  const pendingCreate = await host.client.from("trips")
    .insert(tripPayload({ campusId, meetupId, creatorId: host.id })).select("id");
  check("A: pending student cannot create a group", Boolean(pendingCreate.error),
    brief(pendingCreate.error));

  await setProfile(host, { student_status: "verified" });
  check("A: pending student cannot self-verify (reverts to pending_review)",
    (await profileOf(host))?.student_status === "pending_review");

  const peer = await mk(track, "j-peer", { gender: "female", verify: true });
  const peerTrip = await createGroupTrip(peer);
  const pendingReserve = await reserve(host, peerTrip.id);
  check("A: pending student cannot join a group", Boolean(pendingReserve.error),
    brief(pendingReserve.error));
  await leave(peer, peerTrip.id);
  check("A: peer sole-creator leave closes the probe trip",
    (await readTrip(peer, peerTrip.id))?.status === "cancelled");

  // Admin approve (simulated; see header). No student_id submission row.
  adminSql(`update public.user_profiles set student_status='verified'
            where user_id='${host.id}' and student_status='pending_review';`);
  check("A: admin approval verifies the student",
    (await profileOf(host))?.student_status === "verified");
  await sleep();
  check("A: activation notification lands unread in inbox",
    unread(await inboxOf(host)).some((n) => n.type === "activated"));

  const trip = await createGroupTrip(host);
  const t0 = await readTrip(host, trip.id);
  const m0 = await members(host, trip.id);
  check("A: approved student creates group (matching, 3 seats, sole host)",
    t0?.status === "matching" && t0?.seats_available === 3 &&
    m0.length === 1 && m0[0].user_id === host.id && m0[0].role === "split_host",
    `${t0?.status}/${t0?.seats_available}/${m0.length}`);

  const beforeJoin = new Set((await inboxOf(host)).map((n) => n.id));
  const join = await reserve(peer, trip.id);
  await sleep();
  const t1 = await readTrip(host, trip.id);
  check("A: peer joins (seats 3->2, two members)",
    !join.error && t1?.seats_available === 2 &&
    (await members(host, trip.id)).length === 2, brief(join.error));
  const joinNote = (await inboxOf(host)).find((n) =>
    !beforeJoin.has(n.id) && n.trip_id === trip.id &&
    (n.type === "join" || n.type === "full") && n.is_read === false &&
    String(n.url ?? "").includes(trip.id));
  check("A: host gets unread join notification linked to the lobby",
    Boolean(joinNote), joinNote?.type);

  const peerText = `A-peer-${RUN_TAG}`;
  const hostText = `A-host-${RUN_TAG}`;
  const s1 = await sendMsg(peer, trip.id, peerText);
  const s2 = await sendMsg(host, trip.id, hostText);
  await sleep();
  const hostMsgs = await messagesOf(host, trip.id);
  const peerMsgs = await messagesOf(peer, trip.id);
  const seesBoth = (list) => [peerText, hostText]
    .every((b) => list.some((m) => m.body === b));
  check("A: chat both ways, both members read both messages",
    !s1.error && !s2.error && seesBoth(hostMsgs) && seesBoth(peerMsgs),
    brief(s1.error) || brief(s2.error));
  const hostChat = unread(await inboxOf(host))
    .filter((n) => n.trip_id === trip.id && n.type === "chat");
  check("A: host has exactly one coalesced unread chat notification",
    hostChat.length === 1, String(hostChat.length));
  // Chat notify throttles when another text landed <2min earlier, so the
  // host's immediate reply creates no chat row for the peer (by design).
  const peerChat = (await inboxOf(peer))
    .filter((n) => n.trip_id === trip.id && n.type === "chat");
  check("A: throttled immediate reply creates no peer chat notification",
    peerChat.length === 0, String(peerChat.length));

  const outsider = await mk(track, "j-out", { gender: "male", verify: true });
  const outMsg = await sendMsg(outsider, trip.id, `A-outsider-${RUN_TAG}`);
  check("A: non-member cannot post to the group chat", Boolean(outMsg.error),
    brief(outMsg.error));
  const outInbox = await outsider.client.from("notifications")
    .select("id").eq("user_id", host.id);
  check("A: outsider cannot read the host inbox",
    !outInbox.error && rows(outInbox).length === 0, brief(outInbox.error));

  const msgIdsBeforeLeave = new Set(hostMsgs.map((m) => m.id));
  const peerLeave = await leave(peer, trip.id);
  await sleep();
  check("A: peer leave restores the seat (2->3)",
    !peerLeave.error && (await readTrip(host, trip.id))?.seats_available === 3,
    brief(peerLeave.error));
  check("A: host gets a left notification",
    (await inboxOf(host)).some((n) => n.trip_id === trip.id && n.type === "left"));
  check("A: peer leave writes a system chat message",
    (await messagesOf(host, trip.id)).some((m) =>
      m.message_type === "system" && !msgIdsBeforeLeave.has(m.id)));

  const rejoin = await reserve(peer, trip.id);
  check("A: peer rejoins (seats back to 2)",
    !rejoin.error && (await readTrip(host, trip.id))?.seats_available === 2,
    brief(rejoin.error));

  const hostLeave = await leave(host, trip.id);
  await sleep();
  const t2 = await readTrip(peer, trip.id);
  const m2 = await members(peer, trip.id);
  check("A: creator leave transfers admin to the next member",
    !hostLeave.error && hostLeave.data === "transferred" &&
    t2?.creator_id === peer.id && t2?.status === "matching",
    `${hostLeave.data}/${t2?.status}`);
  check("A: transfer restores host seat and peer is sole split_host",
    t2?.seats_available === 3 && m2.length === 1 &&
    m2[0].user_id === peer.id && m2[0].role === "split_host",
    `${t2?.seats_available}/${m2[0]?.role}`);
  check("A: peer gets admin_transfer notification",
    (await inboxOf(peer)).some(
      (n) => n.trip_id === trip.id && n.type === "admin_transfer"));
  check("A: transfer writes an admin system message",
    (await messagesOf(peer, trip.id)).some((m) =>
      m.message_type === "system" && String(m.body).includes("👑")));

  const adminMsg = await sendMsg(peer, trip.id, `A-new-admin-${RUN_TAG}`);
  check("A: transferred admin can still chat", !adminMsg.error, brief(adminMsg.error));
  const lastLeave = await leave(peer, trip.id);
  const t3 = await readTrip(peer, trip.id);
  check("A: last member leaving closes the group, no members remain",
    !lastLeave.error && t3?.status === "cancelled" &&
    (await members(peer, trip.id)).length === 0,
    `${lastLeave.data}/${t3?.status}`);

  const hostTypes = typesOf(await inboxOf(host));
  check("A: host inbox journey covers activated/join/chat/left",
    ["activated", "join", "chat", "left"].every((t) => hostTypes.includes(t)),
    hostTypes.join(","));
  check("A: peer inbox journey includes admin_transfer",
    typesOf(await inboxOf(peer)).includes("admin_transfer"));
  const markAll = await host.client.from("notifications")
    .update({ is_read: true }).eq("user_id", host.id).eq("is_read", false)
    .select("id");
  check("A: host marks all notifications read, unread drops to zero",
    !markAll.error && unread(await inboxOf(host)).length === 0,
    brief(markAll.error));
}

// ---------- Journey B: driver apply -> approve -> offer -> rider ----------
// -> chat -> leave/transfer -> close.
async function journeyB(track) {
  const { campusId, meetupId } = await getCampus();
  const drv = await mk(track, "j-driver", { gender: "male", verify: true });
  check("B: verified student starts as non-driver",
    (await profileOf(drv))?.driver_status === "none");

  const vehicle = (plate) => ({
    driver_id: drv.id, plate_number: plate, make: "BurnTest", model: "Journey",
    model_year: 2022, color: "Blue", max_passenger_seats: 4,
    verification_status: "pending", is_default: false,
  });
  const carRes = await drv.client.from("vehicles")
    .insert(vehicle(`FS-${RUN_TAG}-jdriver`))
    .select("id,verification_status,is_default").single();
  const car = carRes.data;
  check("B: the one car is stored pending + default",
    !carRes.error && car?.verification_status === "pending" && car?.is_default === true,
    brief(carRes.error));
  const secondCar = await drv.client.from("vehicles")
    .insert(vehicle(`FS-${RUN_TAG}-jdriver-2`)).select("id");
  check("B: second car rejected (one car per driver, 23505)",
    secondCar.error?.code === "23505", brief(secondCar.error));

  // Real driver-document submissions (no admin notification for these types).
  const licenseKey = `verifications/${drv.id}/driver_license-${RUN_TAG}.jpg`;
  const registrationKey = `verifications/${drv.id}/vehicle_registration-${RUN_TAG}.jpg`;
  const licenseRes = await drv.client.from("verification_submissions").insert({
    user_id: drv.id, submission_type: "driver_license",
    s3_object_key: licenseKey, status: "approved", // claim; guard must force pending
  }).select("id,status,reviewed_at").single();
  const registrationRes = await drv.client.from("verification_submissions").insert({
    user_id: drv.id, submission_type: "vehicle_registration",
    s3_object_key: registrationKey, status: "pending",
  }).select("id,status").single();
  check("B: both driver documents submitted, guard forces pending",
    !licenseRes.error && !registrationRes.error &&
    licenseRes.data?.status === "pending" &&
    registrationRes.data?.status === "pending" &&
    licenseRes.data?.reviewed_at == null,
    brief(licenseRes.error) || brief(registrationRes.error));

  await setProfile(drv, { driver_status: "pending_review" });
  check("B: driver application flips driver_status to pending_review",
    (await profileOf(drv))?.driver_status === "pending_review");

  const offerPayload = tripPayload({
    campusId, meetupId, creatorId: drv.id, trip_mode: "driver_carpool",
    vehicle_id: car.id, price_per_seat_egp: 50, seats_available: 3,
  });
  const pendingOffer = await drv.client.from("trips").insert(offerPayload).select("id");
  check("B: pending driver cannot offer a carpool", Boolean(pendingOffer.error),
    brief(pendingOffer.error));
  await setProfile(drv, { driver_status: "verified" });
  check("B: driver cannot self-verify (reverts to pending_review)",
    (await profileOf(drv))?.driver_status === "pending_review");

  // Admin review simulation, mirroring the admin page: driver verified
  // only when BOTH documents are approved; registration approval also
  // verifies the car row.
  adminSql(`update public.verification_submissions
            set status='approved', reviewed_at=now()
            where id='${licenseRes.data.id}' and status='pending';`);
  check("B: approving only the license does not verify the driver",
    (await profileOf(drv))?.driver_status === "pending_review");
  adminSql(`update public.verification_submissions
            set status='approved', reviewed_at=now()
            where id='${registrationRes.data.id}' and status='pending';
            update public.vehicles set verification_status='verified'
            where driver_id='${drv.id}';
            update public.user_profiles set driver_status='verified'
            where user_id='${drv.id}';`);
  check("B: both documents approved -> driver verified",
    (await profileOf(drv))?.driver_status === "verified");
  const carAfter = await drv.client.from("vehicles")
    .select("verification_status").eq("id", car.id).maybeSingle();
  check("B: registration approval verifies the car",
    carAfter.data?.verification_status === "verified", brief(carAfter.error));
  const subs = rows(await drv.client.from("verification_submissions")
    .select("submission_type,status").eq("user_id", drv.id));
  check("B: both own submissions read back approved",
    subs.length === 2 && subs.every((s) => s.status === "approved"),
    subs.map((s) => `${s.submission_type}:${s.status}`).join(","));

  const offerRes = await drv.client.from("trips").insert(offerPayload)
    .select("id").single();
  check("B: verified driver offers a carpool trip",
    !offerRes.error && Boolean(offerRes.data?.id), brief(offerRes.error));
  const offerId = offerRes.data.id;
  const driverRow = await drv.client.from("trip_participants").insert({
    trip_id: offerId, user_id: drv.id, role: "driver",
    status: "confirmed", seats_reserved: 1, dropoff_label: "BURN-TEST",
  }).select("id");
  const stored = await readTrip(drv, offerId);
  check("B: offer stores mode/vehicle/price/seats, driver participant confirmed",
    !driverRow.error && stored?.trip_mode === "driver_carpool" &&
    stored?.vehicle_id === car.id && Number(stored?.price_per_seat_egp) === 50 &&
    stored?.seats_available === 3,
    brief(driverRow.error) || `${stored?.trip_mode}/${stored?.seats_available}`);

  const rider = await mk(track, "j-rider", { gender: "female", verify: true });
  const riderJoin = await reserve(rider, offerId);
  await sleep();
  check("B: rider joins the offer (seats 3->2), driver notified",
    !riderJoin.error &&
    (await readTrip(drv, offerId))?.seats_available === 2 &&
    (await inboxOf(drv)).some((n) => n.trip_id === offerId && n.type === "join"),
    brief(riderJoin.error));

  const riderText = `B-rider-${RUN_TAG}`;
  const driverText = `B-driver-${RUN_TAG}`;
  const b1 = await sendMsg(rider, offerId, riderText);
  const b2 = await sendMsg(drv, offerId, driverText);
  const seesBoth = (list) => [riderText, driverText]
    .every((b) => list.some((m) => m.body === b));
  check("B: driver/rider chat both ways",
    !b1.error && !b2.error &&
    seesBoth(await messagesOf(drv, offerId)) &&
    seesBoth(await messagesOf(rider, offerId)),
    brief(b1.error) || brief(b2.error));

  const riderLeave = await leave(rider, offerId);
  await sleep();
  check("B: rider leave restores seat, driver gets left notification",
    !riderLeave.error &&
    (await readTrip(drv, offerId))?.seats_available === 3 &&
    (await inboxOf(drv)).some((n) => n.trip_id === offerId && n.type === "left"),
    brief(riderLeave.error));

  const riderRejoin = await reserve(rider, offerId);
  check("B: rider rejoins the offer",
    !riderRejoin.error &&
    (await readTrip(drv, offerId))?.seats_available === 2, brief(riderRejoin.error));

  // A second active rider, so the driver-cancel below must notify
  // EVERY cancelled rider, not just one.
  const rider2 = await mk(track, "j-rider2", { gender: "male", verify: true });
  const rider2Join = await reserve(rider2, offerId);
  await sleep();
  check("B: second rider joins the offer (seats 2->1)",
    !rider2Join.error &&
    (await readTrip(drv, offerId))?.seats_available === 1,
    brief(rider2Join.error));

  // A driver leaving a driver_carpool cancels the whole trip instead of
  // leaving a driverless carpool with a rider as admin
  // (20261211124500). Migration 20261211130000 additionally notifies
  // each cancelled rider (inbox + push, type trip_cancelled) and stops
  // the participant-left trigger from sending the departing driver a
  // spurious 'left' per cancelled rider.
  const riderNoticeIdsBefore = new Set((await inboxOf(rider)).map((n) => n.id));
  const rider2NoticeIdsBefore = new Set((await inboxOf(rider2)).map((n) => n.id));
  const driverNoticeIdsBefore = new Set((await inboxOf(drv)).map((n) => n.id));
  const driverLeave = await leave(drv, offerId);
  await sleep();
  const afterDriver = await readTrip(rider, offerId);
  check("B: driver leave cancels the offer (cancelled_driver_left)",
    !driverLeave.error && driverLeave.data === "cancelled_driver_left" &&
    afterDriver?.status === "cancelled",
    `${driverLeave.data}/${afterDriver?.status}`);
  check("B: driver leave cancels every participant, no members remain",
    (await members(rider, offerId)).length === 0);
  // The cancellation system message exists in DB, but chat SELECT RLS
  // requires an active participant row and driver-cancel cancels every
  // row — so the rider cannot even read the explanation. Verified via
  // admin SQL (service read) + rider client returning zero messages.
  const cancelMsgs = adminSql(`select body from public.trip_messages
    where trip_id='${offerId}' and message_type='system'
    order by created_at desc limit 1;`);
  check("B: driver leave writes a cancellation system message (DB)",
    String(cancelMsgs?.[0]?.body ?? "").includes("اتلغى"),
    String(cancelMsgs?.[0]?.body ?? "").slice(0, 80));
  check("B: KNOWN GAP cancelled rider cannot read chat history at all",
    (await messagesOf(rider, offerId)).length === 0);
  const newRiderNotices = (await inboxOf(rider))
    .filter((n) => !riderNoticeIdsBefore.has(n.id));
  check("B: rider gets no admin_transfer on driver cancel",
    !newRiderNotices.some((n) => n.type === "admin_transfer"),
    newRiderNotices.map((n) => n.type).join(","));
  // Fixed by 20261211130000: the cancelled rider gets exactly one
  // inbox (+push, same notify_push call) cancellation notification —
  // Arabic, unread, deep-linking to /trips/mine/ (not the dead lobby).
  const cancelNotices = newRiderNotices.filter((n) =>
    n.type === "trip_cancelled" && n.trip_id === offerId);
  check("B: cancelled rider receives trip_cancelled notification",
    cancelNotices.length === 1 &&
    cancelNotices[0].is_read === false &&
    cancelNotices[0].url === "/trips/mine/" &&
    String(cancelNotices[0].title ?? "").includes("اتلغى") &&
    String(cancelNotices[0].body ?? "").includes("اتلغى"),
    newRiderNotices.map((n) => `${n.type}:${n.url}`).join(","));
  // ...and the departing driver gets nothing new: no spurious 'left'
  // per cancelled rider, and no trip_cancelled addressed to himself.
  const newDriverNotices = (await inboxOf(drv))
    .filter((n) => !driverNoticeIdsBefore.has(n.id));
  const newRider2Notices = (await inboxOf(rider2))
    .filter((n) => !rider2NoticeIdsBefore.has(n.id));
  check("B: second cancelled rider also receives trip_cancelled",
    newRider2Notices.filter((n) =>
      n.type === "trip_cancelled" && n.trip_id === offerId &&
      n.url === "/trips/mine/").length === 1,
    newRider2Notices.map((n) => `${n.type}:${n.url}`).join(","));
  check("B: departing driver gets no spurious left/cancel notification",
    !newDriverNotices.some((n) =>
      n.type === "left" || n.type === "trip_cancelled"),
    newDriverNotices.map((n) => n.type).join(","));
  const riderAfterCancel = await leave(rider, offerId);
  check("B: rider leave after driver cancel raises trip_not_open",
    /trip_not_open/.test(riderAfterCancel.error?.message ?? ""),
    brief(riderAfterCancel.error));
}

// ---------- Journey C: Google-guard path, simulated identity ----------
async function journeyC(track) {
  const { campusId, meetupId } = await getCampus();
  const addGoogleIdentity = (user, identityEmail) => {
    const marker = `burn-google-${RUN_TAG}-${user.label}-${user.id}`;
    adminSql(`insert into auth.identities (provider_id, user_id, identity_data, provider)
      values ('${marker}', '${user.id}',
        jsonb_build_object('sub', '${marker}', 'provider_id', '${marker}',
          'email', '${identityEmail.replace(/'/g, "''")}',
          'email_verified', true, 'name', 'Burn Test Google'),
        'google');`);
  };
  const insertProfile = (user) => user.client.from("user_profiles").insert({
    user_id: user.id, full_name: `Burn Test ${user.label}`,
    faculty: "Engineering", gender: user.gender,
    university_email: user.email, campus_id: campusId,
  }).select("student_status").single();
  const submissionCount = async (user) => rows(await user.client
    .from("verification_submissions").select("id").eq("user_id", user.id)).length;

  // C1: Google identity first -> profile lands verified, no ID submission.
  const g1 = await mk(track, "j-google-fresh", { noProfile: true });
  addGoogleIdentity(g1, g1.email);
  const g1Ins = await insertProfile(g1);
  check("C: university Google profile lands verified immediately",
    !g1Ins.error && g1Ins.data?.student_status === "verified",
    brief(g1Ins.error) || String(g1Ins.data?.student_status));
  check("C: Google activation needs no verification submission",
    (await submissionCount(g1)) === 0);
  const g1Trip = await createGroupTrip(g1);
  const g1Leave = await leave(g1, g1Trip.id);
  check("C: Google-verified student can create and close a group",
    !g1Leave.error && (await readTrip(g1, g1Trip.id))?.status === "cancelled",
    brief(g1Leave.error));

  // C2: pending password profile + Google identity linked later -> heal.
  const g2 = await mk(track, "j-google-heal", {});
  await setProfile(g2, { student_status: "pending_review" });
  await setProfile(g2, { student_status: "verified" });
  check("C: password-only pending profile cannot self-verify",
    (await profileOf(g2))?.student_status === "pending_review");
  addGoogleIdentity(g2, g2.email);
  await setProfile(g2, { student_status: "verified" });
  await sleep();
  check("C: linked university Google identity heals pending to verified",
    (await profileOf(g2))?.student_status === "verified");
  check("C: heal path emits activated notification, no submission",
    typesOf(await inboxOf(g2)).includes("activated") &&
    (await submissionCount(g2)) === 0);

  // C3: suspended is never escapable via Google.
  const g3 = await mk(track, "j-google-susp", {});
  addGoogleIdentity(g3, g3.email);
  adminSql(`update public.user_profiles set student_status='suspended'
            where user_id='${g3.id}';`);
  await setProfile(g3, { student_status: "verified" });
  check("C: suspended Google user cannot self-verify out of suspension",
    (await profileOf(g3))?.student_status === "suspended");
  const g3Trip = await g3.client.from("trips")
    .insert(tripPayload({ campusId, meetupId, creatorId: g3.id })).select("id");
  check("C: suspended user cannot create a group", Boolean(g3Trip.error),
    brief(g3Trip.error));

  // C4: Google identity with a non-university email does not activate,
  // even though the auth account email is @hu.edu.eg.
  const g4 = await mk(track, "j-google-gmail", { noProfile: true });
  addGoogleIdentity(g4, `burntest-${RUN_TAG}-gmail@gmail.com`);
  const g4Ins = await insertProfile(g4);
  check("C: non-university Google identity lands unverified",
    !g4Ins.error && g4Ins.data?.student_status === "unverified",
    brief(g4Ins.error) || String(g4Ins.data?.student_status));
  await setProfile(g4, { student_status: "verified" });
  check("C: wrong-domain Google identity cannot self-verify",
    (await profileOf(g4))?.student_status === "unverified");
}

// ---------- Journey D: notifications inbox, full sequence ----------
async function journeyD(track) {
  const host = await mk(track, "j-notif-host", { verify: true });
  const joiner = await mk(track, "j-notif-joiner", { verify: true });
  const trip = await createGroupTrip(host, { seats_available: 1 });

  const join = await reserve(joiner, trip.id);
  await sleep();
  const hostInbox = await inboxOf(host);
  const fullNote = hostInbox.find((n) => n.trip_id === trip.id && n.type === "full");
  check("D: last-seat join sends full (not join) notification with lobby URL",
    !join.error && (await readTrip(host, trip.id))?.seats_available === 0 &&
    Boolean(fullNote) && fullNote.is_read === false &&
    String(fullNote.url ?? "").includes(trip.id) &&
    !hostInbox.some((n) => n.trip_id === trip.id && n.type === "join"),
    brief(join.error));
  check("D: joiner gets no join/full notification for their own join",
    !(await inboxOf(joiner)).some((n) =>
      n.trip_id === trip.id && ["join", "full"].includes(n.type)));

  const unreadBefore = unread(hostInbox).length;
  const markOne = await host.client.from("notifications")
    .update({ is_read: true }).eq("id", fullNote.id).select("id,is_read");
  check("D: marking one notification read drops unread by exactly one",
    !markOne.error && rows(markOne)[0]?.is_read === true &&
    unread(await inboxOf(host)).length === unreadBefore - 1,
    brief(markOne.error));

  const chat1 = await sendMsg(joiner, trip.id, `D-joiner-${RUN_TAG}`);
  await sleep();
  check("D: joiner chat creates a host chat notification",
    !chat1.error && (await inboxOf(host)).some(
      (n) => n.trip_id === trip.id && n.type === "chat" && n.is_read === false),
    brief(chat1.error));
  const chat2 = await sendMsg(host, trip.id, `D-host-${RUN_TAG}`);
  await sleep();
  check("D: immediate host reply is throttled (no joiner chat notification)",
    !chat2.error && !(await inboxOf(joiner)).some(
      (n) => n.trip_id === trip.id && n.type === "chat"),
    brief(chat2.error));

  const joinerLeave = await leave(joiner, trip.id);
  await sleep();
  check("D: joiner leave creates host left notification, seat restored",
    !joinerLeave.error &&
    (await readTrip(host, trip.id))?.seats_available === 1 &&
    (await inboxOf(host)).some((n) => n.trip_id === trip.id && n.type === "left"),
    brief(joinerLeave.error));

  const ordered = rows(await host.client.from("notifications")
    .select("id,type,url,created_at").eq("user_id", host.id)
    .order("created_at", { ascending: false }));
  const newestFirst = ordered.every((n, i) => i === 0 ||
    Date.parse(ordered[i - 1].created_at) >= Date.parse(n.created_at));
  check("D: inbox is newest-first, left notification on top",
    newestFirst && ordered[0]?.type === "left" &&
    String(ordered[0]?.url ?? "").includes(trip.id),
    ordered[0]?.type);

  const hostLeave = await leave(host, trip.id);
  check("D: sole host leaving closes the trip",
    !hostLeave.error && (await readTrip(host, trip.id))?.status === "cancelled",
    brief(hostLeave.error));
}

// ---------- E: concurrency / load / edge probes ----------
// reserve_trip_seat and leave_trip both lock the trip row FOR UPDATE, so
// races must serialize: exact winner counts, never oversold, seat
// accounting exact. Winners are not predetermined; counts are.
async function concurrencyE(track) {
  const host = await mk(track, "j-race-host", { verify: true });
  const racers = [];
  for (let i = 0; i < 12; i++) {
    racers.push(await mk(track, `race-${i}`, { verify: true }));
  }
  const wins = (results) => results.filter((r) => !r.error).length;
  const drain = async (tripId, users) => {
    for (const u of users) await leave(u, tripId);
    await leave(host, tripId);
  };

  // E1 double-join race: same user, 6 parallel reserves.
  const t1 = await createGroupTrip(host);
  const e1 = await Promise.all(
    Array.from({ length: 6 }, () => reserve(racers[0], t1.id)));
  check("E1: 6 parallel joins by one user -> exactly 1 success",
    wins(e1) === 1, `${wins(e1)} wins`);
  const ownRows = rows(await racers[0].client.from("trip_participants")
    .select("status,seats_reserved").eq("trip_id", t1.id).eq("user_id", racers[0].id));
  check("E1: one confirmed participant row, seat decremented once (3->2)",
    ownRows.length === 1 && ownRows[0].status === "confirmed" &&
    (await readTrip(host, t1.id))?.seats_available === 2 &&
    (await members(host, t1.id)).length === 2);
  await drain(t1.id, [racers[0]]);

  // E2 seat race: 8 racers, 1 seat.
  const t2 = await createGroupTrip(host, { seats_available: 1 });
  const e2 = await Promise.all(racers.slice(0, 8).map(async (u) =>
    ({ u, r: await reserve(u, t2.id) })));
  const e2Winners = e2.filter((a) => !a.r.error).map((a) => a.u);
  check("E2: 8 racers for the last seat -> exactly 1 winner",
    e2Winners.length === 1, `${e2Winners.length} wins`);
  check("E2: seats end at 0, host + winner only, never negative",
    (await readTrip(host, t2.id))?.seats_available === 0 &&
    (await members(host, t2.id)).length === 2);
  await drain(t2.id, e2Winners);

  // E3 multi-seat race: 6 racers x 2 seats, 2 available.
  const t3 = await createGroupTrip(host, { seats_available: 2 });
  const e3 = await Promise.all(racers.slice(0, 6).map(async (u) =>
    ({ u, r: await reserve(u, t3.id, 2) })));
  const e3Winners = e3.filter((a) => !a.r.error).map((a) => a.u);
  check("E3: 6 racers x 2 seats for 2 available -> exactly 1 winner",
    e3Winners.length === 1 &&
    (await readTrip(host, t3.id))?.seats_available === 0,
    `${e3Winners.length} wins`);
  if (e3Winners[0]) {
    const winnerRow = rows(await e3Winners[0].client.from("trip_participants")
      .select("status,seats_reserved")
      .eq("trip_id", t3.id).eq("user_id", e3Winners[0].id));
    check("E3: winner row holds seats_reserved=2",
      winnerRow.length === 1 && winnerRow[0].seats_reserved === 2);
    await leave(e3Winners[0], t3.id);
    check("E3: winner leaving restores both seats (0->2)",
      (await readTrip(host, t3.id))?.seats_available === 2);
  }
  await leave(host, t3.id);

  // E4 double-leave race: member fires 4 parallel leaves.
  const t4 = await createGroupTrip(host);
  await reserve(racers[1], t4.id);
  const e4 = await Promise.all(
    Array.from({ length: 4 }, () => leave(racers[1], t4.id)));
  check("E4: 4 parallel leaves by one member -> exactly 1 success",
    wins(e4) === 1, `${wins(e4)} wins`);
  check("E4: seat restored exactly once (2->3)",
    (await readTrip(host, t4.id))?.seats_available === 3);
  const rejoin4 = await reserve(racers[1], t4.id);
  check("E4: member can rejoin after the leave race", !rejoin4.error,
    brief(rejoin4.error));
  await drain(t4.id, [racers[1]]);

  // E5 leave-vs-join race on a full trip: filler leaves while 4 racers
  // try to take the seat. Only the invariant is deterministic.
  const t5 = await createGroupTrip(host, { seats_available: 1 });
  await reserve(racers[2], t5.id); // full: seats 0
  const e5 = await Promise.all([
    ...racers.slice(3, 7).map(async (u) => ({ u, r: await reserve(u, t5.id) })),
    leave(racers[2], t5.id).then((r) => ({ u: racers[2], r, isLeave: true })),
  ]);
  const e5Winners = e5.filter((a) => !a.isLeave && !a.r.error).map((a) => a.u);
  const e5Leave = e5.find((a) => a.isLeave);
  const t5After = await readTrip(host, t5.id);
  const m5 = await members(host, t5.id);
  check("E5: filler leave succeeds under race", !e5Leave.r.error,
    brief(e5Leave.r.error));
  check("E5: at most one racer takes the freed seat, never oversold",
    e5Winners.length <= 1 &&
    t5After?.seats_available === 1 - e5Winners.length &&
    m5.length === 1 + e5Winners.length &&
    !m5.some((m) => m.user_id === racers[2].id),
    `${e5Winners.length} wins, seats ${t5After?.seats_available}, members ${m5.length}`);
  await drain(t5.id, e5Winners);

  // E6 load probe: 12 racers, 3 seats.
  const t6 = await createGroupTrip(host);
  const started = Date.now();
  const e6 = await Promise.all(racers.map(async (u) =>
    ({ u, r: await reserve(u, t6.id) })));
  const elapsedMs = Date.now() - started;
  const e6Winners = e6.filter((a) => !a.r.error).map((a) => a.u);
  const m6 = await members(host, t6.id);
  check("E6: 12 racers for 3 seats -> exactly 3 winners",
    e6Winners.length === 3, `${e6Winners.length} wins in ${elapsedMs}ms`);
  check("E6: full group of 4 distinct members, seats 0",
    (await readTrip(host, t6.id))?.seats_available === 0 &&
    m6.length === 4 && new Set(m6.map((m) => m.user_id)).size === 4);
  await drain(t6.id, e6Winners);

  // E7 edge seat counts (last, so a bad accept cannot contaminate races).
  const t7 = await createGroupTrip(host);
  const edgeResults = [];
  for (const seats of [0, -1, 99]) {
    edgeResults.push(await reserve(racers[0], t7.id, seats));
  }
  check("E7: p_seats 0 / -1 / 99 all rejected",
    edgeResults.every((r) => Boolean(r.error)),
    edgeResults.map((r) => brief(r.error)).join(" | "));
  const edgeRows = rows(await racers[0].client.from("trip_participants")
    .select("status").eq("trip_id", t7.id).eq("user_id", racers[0].id)
    .neq("status", "cancelled"));
  check("E7: invalid seat counts change nothing (seats 3, no membership)",
    (await readTrip(host, t7.id))?.seats_available === 3 && edgeRows.length === 0);
  const normal = await reserve(racers[0], t7.id, 1);
  check("E7: normal reserve still works after edge attempts", !normal.error,
    brief(normal.error));
  await drain(t7.id, [racers[0]]);
}

await runSuite("08-journeys", async (track) => {
  if (!hasAdminSql) {
    skip("journeys A-E", "admin approval / Google identity simulation requires admin SQL");
    return;
  }
  await journeyA(track);
  await journeyB(track);
  await journeyC(track);
  await journeyD(track);
  await concurrencyE(track);
});
