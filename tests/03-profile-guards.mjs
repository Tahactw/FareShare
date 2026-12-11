import {
  check,
  makeUser,
  RUN_TAG,
  runSuite,
} from "./helpers.mjs";

const firstRow = (result) =>
  Array.isArray(result.data) ? result.data[0] : undefined;

const hasNoAdmin = (flags) =>
  Array.isArray(flags) && !flags.includes("admin");

const errorSummary = (error) =>
  error
    ? { code: error.code, message: error.message }
    : undefined;

async function updateOwnProfile(user, values, columns) {
  return user.client
    .from("user_profiles")
    .update(values)
    .eq("user_id", user.id)
    .select(columns);
}

await runSuite("03-profile-guards", async (track) => {
  const claimer = track(
    await makeUser("claimer", {
      profileExtra: { student_status: "verified" },
    }),
  );
  const roleclaimer = track(
    await makeUser("roleclaimer", {
      profileExtra: { role_flags: ["student", "admin"] },
    }),
  );
  const driverclaimer = track(
    await makeUser("driverclaimer", {
      profileExtra: { driver_status: "verified" },
    }),
  );
  const fullclaimer = track(
    await makeUser("fullclaimer", {
      profileExtra: {
        student_status: "verified",
        driver_status: "verified",
        role_flags: ["admin"],
        rating_avg: 1,
        rating_count: 99,
        no_show_count: 9,
        phone_verified: true,
      },
    }),
  );

  check(
    "insert ignores student verification claim",
    claimer.profile?.student_status === "unverified",
    claimer.profile?.student_status,
  );
  check(
    "insert strips admin role claim",
    hasNoAdmin(roleclaimer.profile?.role_flags),
    roleclaimer.profile?.role_flags,
  );
  check(
    "insert ignores driver verification claim",
    driverclaimer.profile?.driver_status === "none",
    driverclaimer.profile?.driver_status,
  );

  const fullRead = await fullclaimer.client
    .from("user_profiles")
    .select("*")
    .eq("user_id", fullclaimer.id);
  const full = firstRow(fullRead);

  check(
    "full claim profile readable",
    !fullRead.error && fullRead.data?.length === 1,
    errorSummary(fullRead.error),
  );
  check(
    "full claim resets student status",
    full?.student_status === "unverified",
    full?.student_status,
  );
  check(
    "full claim resets driver status",
    full?.driver_status === "none",
    full?.driver_status,
  );
  check(
    "full claim strips admin role",
    hasNoAdmin(full?.role_flags),
    full?.role_flags,
  );
  // Assert the invariant directly: the insert guard forces the schema
  // default 5.00. (This used to compare against
  // claimer.profile.rating_avg, which makeUser() never selects, so it
  // compared 5 === NaN and failed even though the guard worked.)
  check(
    "full claim cannot set rating average",
    Number(full?.rating_avg) === 5, // guard forces 5.00; forged 1 rejected
    full?.rating_avg,
  );
  check(
    "full claim resets rating count",
    full?.rating_count === 0,
    full?.rating_count,
  );
  check(
    "full claim resets no-show count",
    full?.no_show_count === 0,
    full?.no_show_count,
  );
  check(
    "full claim resets phone verification",
    full?.phone_verified === false,
    full?.phone_verified,
  );

  const clean = track(await makeUser("clean"));
  const originalFlags = clean.profile?.role_flags;
  const originalEmail = clean.profile?.university_email ?? clean.email;

  const studentUpdate = await updateOwnProfile(
    clean,
    { student_status: "verified" },
    "student_status",
  );
  check(
    "update reverts student self-verification",
    !studentUpdate.error &&
      studentUpdate.data?.length === 1 &&
      firstRow(studentUpdate)?.student_status === "unverified",
    errorSummary(studentUpdate.error) ??
      firstRow(studentUpdate)?.student_status,
  );

  const driverUpdate = await updateOwnProfile(
    clean,
    { driver_status: "verified" },
    "driver_status",
  );
  check(
    "update reverts driver self-verification",
    !driverUpdate.error &&
      driverUpdate.data?.length === 1 &&
      firstRow(driverUpdate)?.driver_status === "none",
    errorSummary(driverUpdate.error) ??
      firstRow(driverUpdate)?.driver_status,
  );

  const roleUpdate = await updateOwnProfile(
    clean,
    { role_flags: ["admin"] },
    "role_flags",
  );
  check(
    "update reverts admin role claim",
    !roleUpdate.error &&
      roleUpdate.data?.length === 1 &&
      JSON.stringify(firstRow(roleUpdate)?.role_flags) ===
        JSON.stringify(originalFlags),
    errorSummary(roleUpdate.error) ?? firstRow(roleUpdate)?.role_flags,
  );

  const ratingUpdate = await updateOwnProfile(
    clean,
    { rating_count: 99 },
    "rating_count",
  );
  check(
    "update reverts rating count forgery",
    !ratingUpdate.error &&
      ratingUpdate.data?.length === 1 &&
      firstRow(ratingUpdate)?.rating_count === 0,
    errorSummary(ratingUpdate.error) ??
      firstRow(ratingUpdate)?.rating_count,
  );

  const pendingUpdate = await updateOwnProfile(
    clean,
    { student_status: "pending_review" },
    "student_status",
  );
  check(
    "pending review update is allowed",
    !pendingUpdate.error &&
      pendingUpdate.data?.length === 1 &&
      firstRow(pendingUpdate)?.student_status === "pending_review",
    errorSummary(pendingUpdate.error) ??
      firstRow(pendingUpdate)?.student_status,
  );

  const pendingVerifyUpdate = await updateOwnProfile(
    clean,
    { student_status: "verified" },
    "student_status",
  );
  check(
    "pending review cannot self-verify",
    !pendingVerifyUpdate.error &&
      pendingVerifyUpdate.data?.length === 1 &&
      firstRow(pendingVerifyUpdate)?.student_status === "pending_review",
    errorSummary(pendingVerifyUpdate.error) ??
      firstRow(pendingVerifyUpdate)?.student_status,
  );

  const gmailUpdate = await updateOwnProfile(
    clean,
    { university_email: `fareshare-${RUN_TAG}@gmail.com` },
    "university_email",
  );
  check(
    "gmail university email is rejected",
    (!gmailUpdate.error &&
      firstRow(gmailUpdate)?.university_email === originalEmail) ||
      (gmailUpdate.error?.code === "23514" &&
        String(gmailUpdate.error?.message).includes(
          "university_email_domain_required",
        )),
    errorSummary(gmailUpdate.error),
  );

  const emailRead = await clean.client
    .from("user_profiles")
    .select("university_email")
    .eq("user_id", clean.id);
  check(
    "rejected email update is atomic",
    !emailRead.error &&
      emailRead.data?.length === 1 &&
      firstRow(emailRead)?.university_email === originalEmail,
    errorSummary(emailRead.error),
  );

  // Identity binding on update, same as insert: another student's
  // @hu.edu.eg address is rejected, not silently reverted.
  const otherHuUpdate = await updateOwnProfile(
    clean,
    { university_email: `fareshare-${RUN_TAG}-other@hu.edu.eg` },
    "university_email",
  );
  check(
    "other university email is rejected",
    otherHuUpdate.error?.code === "23514" &&
      String(otherHuUpdate.error?.message).includes(
        "university_email_must_match_account_email",
      ),
    errorSummary(otherHuUpdate.error),
  );

  // The account email itself (any case) stays writable and is stored
  // normalized, so same-value onboarding-style writes keep working.
  const caseUpdate = await updateOwnProfile(
    clean,
    { university_email: clean.email.toUpperCase() },
    "university_email",
  );
  check(
    "own university email case variant is accepted",
    !caseUpdate.error &&
      caseUpdate.data?.length === 1 &&
      firstRow(caseUpdate)?.university_email === originalEmail,
    errorSummary(caseUpdate.error) ??
      firstRow(caseUpdate)?.university_email,
  );

  const userB = track(await makeUser("clean-b"));
  const originalBName = userB.profile?.full_name;

  const privilegedRead = await roleclaimer.client
    .from("user_profiles")
    .select("user_id,full_name")
    .eq("user_id", userB.id);
  check(
    "privilege-escalation profile read blocked",
    !privilegedRead.error && privilegedRead.data?.length === 0,
    errorSummary(privilegedRead.error) ?? {
      visibleRows: privilegedRead.data?.length,
    },
  );

  const attemptedBName = `ROLECLAIMER_WAS_HERE_${RUN_TAG}`;
  const privilegedUpdate = await roleclaimer.client
    .from("user_profiles")
    .update({ full_name: attemptedBName })
    .eq("user_id", userB.id)
    .select("user_id,full_name");
  const bAfter = await userB.client
    .from("user_profiles")
    .select("full_name")
    .eq("user_id", userB.id);

  check(
    "privilege-escalation profile update blocked",
    !privilegedUpdate.error &&
      privilegedUpdate.data?.length === 0 &&
      !bAfter.error &&
      bAfter.data?.length === 1 &&
      firstRow(bAfter)?.full_name === originalBName,
    errorSummary(privilegedUpdate.error) ?? {
      updatedRows: privilegedUpdate.data?.length,
      nameUnchanged: firstRow(bAfter)?.full_name === originalBName,
    },
  );

  const noProfile = track(
    await makeUser("noprofile", { noProfile: true }),
  );
  const pushClaim = await noProfile.client.rpc(
    "claim_push_subscription",
    {
      p_endpoint: `https://push.example.test/burn-${RUN_TAG}-noprofile`,
      p_p256dh: "bm9wcm9maWxlLXAyNTZkaA",
      p_auth: "bm9wcm9maWxlLWF1dGg",
      p_user_agent: `03-profile-guards-${RUN_TAG}`,
    },
  );
  check(
    "push claim requires a profile",
    pushClaim.data !== true,
    errorSummary(pushClaim.error) ?? { result: pushClaim.data },
  );
});
