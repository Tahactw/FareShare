import {
  check, skip, anonClient, makeUser, getCampus, tripPayload,
  createGroupTrip, runSuite, hasAdminSql, adminSql, RUN_TAG,
} from "./helpers.mjs";

const brief = (e) => e ? { code: e.code, message: e.message } : undefined;
const genderMismatch = (e) => e?.code === "P0001" &&
  String(e?.message || "").includes("Gender policy does not match creator gender");

await runSuite("05-role-gates", async (track) => {
  const { campusId, meetupId } = await getCampus();

  const insertTrip = (user, over = {}) => user.client.from("trips")
    .insert(tripPayload({ campusId, meetupId, creatorId: user.id, ...over })).select("id,trip_mode,vehicle_id,gender_policy,status");
  const cancelTrip = (user, id) => user.client.from("trips")
    .update({ status: "cancelled" }).eq("id", id).eq("creator_id", user.id).select("id,status");
  const insertIntent = (user, mode) => user.client.from("commute_intents")
    .insert({
      user_id: user.id, campus_id: campusId, preferred_mode: mode,
      destination_label: "BURN-TEST", destination_point: "POINT(31.326 30.0566)",
      departure_window_start: new Date(Date.now() + 3600e3).toISOString(),
      departure_window_end: new Date(Date.now() + 5400e3).toISOString(),
      seats_needed: 1, gender_policy: "any", max_wait_minutes: 15,
      status: "searching", expires_at: new Date(Date.now() + 7200e3).toISOString(),
    }).select();
  const cancelIntent = async (user, id) => {
    if (!id) return;
    await user.client.from("commute_intents").update({ status: "cancelled" })
      .eq("id", id).eq("user_id", user.id).select();
  };
  const vehiclePayload = (user, suffix, over = {}) => ({
    driver_id: user.id,
    plate_number: `FS-${RUN_TAG}-${suffix}`,
    make: "Test", model: "Car", model_year: 2022, color: "Blue",
    max_passenger_seats: 4,
    verification_status: "pending", is_default: false,
    ...over,
  });

  const unverified = track(await makeUser("unverified", { gender: "male" }));

  let res = await insertTrip(unverified);
  check("unverified rider insert 42501", res.error?.code === "42501", brief(res.error));

  res = await insertTrip(unverified, {
    trip_mode: "driver_carpool", price_per_seat_egp: 50,
  });
  check("unverified carpool insert blocked", Boolean(res.error), brief(res.error));

  let intentRes = await insertIntent(unverified, "driver_carpool");
  let intent = intentRes.data?.[0];
  check(
    "unverified driver intent clamped",
    !intentRes.error && intentRes.data?.length === 1 &&
      intent?.preferred_mode === "rider_split",
    brief(intentRes.error),
  );
  await cancelIntent(unverified, intent?.id);

  intentRes = await insertIntent(unverified, "either");
  intent = intentRes.data?.[0];
  check(
    "unverified either intent clamped",
    !intentRes.error && intentRes.data?.length === 1 &&
      intent?.preferred_mode === "rider_split",
    brief(intentRes.error),
  );
  await cancelIntent(unverified, intent?.id);

  const carUser = track(await makeUser("one-car", { gender: "female" }));
  const firstCarRes = await carUser.client.from("vehicles").insert(
    vehiclePayload(carUser, "car-1", { verification_status: "verified" }),
  ).select();
  const car1 = firstCarRes.data?.[0];

  check(
    "vehicle sanitized on insert",
    !firstCarRes.error && firstCarRes.data?.length === 1 &&
      car1?.verification_status === "pending" && car1?.is_default === true,
    brief(firstCarRes.error),
  );

  if (!car1?.id) {
    skip("one-car remaining checks", "first vehicle insert failed");
  } else {
    const secondCar = await carUser.client.from("vehicles")
      .insert(vehiclePayload(carUser, "car-2")).select();
    check("second vehicle 23505", secondCar.error?.code === "23505", brief(secondCar.error));

    const makeEdit = await carUser.client.from("vehicles").update({ make: "Updated" })
      .eq("id", car1.id).eq("driver_id", carUser.id).select();
    check(
      "vehicle edit stays pending",
      !makeEdit.error && makeEdit.data?.length === 1 &&
        makeEdit.data[0].verification_status === "pending",
      brief(makeEdit.error),
    );

    const verifyClaim = await carUser.client.from("vehicles")
      .update({ verification_status: "verified" })
      .eq("id", car1.id).eq("driver_id", carUser.id).select();
    check(
      "vehicle verify claim ignored",
      !verifyClaim.error && verifyClaim.data?.length === 1 &&
        verifyClaim.data[0].verification_status === "pending",
      brief(verifyClaim.error),
    );

    const deleted = await carUser.client.from("vehicles").delete()
      .eq("id", car1.id).eq("driver_id", carUser.id).select();
    check(
      "vehicle delete one row",
      !deleted.error && deleted.data?.length === 1,
      brief(deleted.error),
    );

    const again = await carUser.client.from("vehicles")
      .insert(vehiclePayload(carUser, "car-3")).select();
    check(
      "vehicle reinsert after delete",
      !again.error && again.data?.length === 1 &&
        again.data[0].verification_status === "pending",
      brief(again.error),
    );
    if (again.data?.[0]?.id) {
      await carUser.client.from("vehicles").delete()
        .eq("id", again.data[0].id).eq("user_id", carUser.id).select();
    }
  }

  if (!hasAdminSql) {
    skip("verified non-driver gates", "requires admin SQL verification");
    skip("verified driver gates", "requires admin SQL verification");
    skip("gender policy creation", "requires admin SQL verification");
    return;
  }

  const student = track(await makeUser("verified-student", {
    gender: "male", verify: true,
  }));
  let hostTrip = null;
  let hostFailure = null;
  try {
    hostTrip = await createGroupTrip(student);
  } catch (e) {
    hostFailure = e;
  }
  check(
    "verified rider trip allowed",
    Boolean(hostTrip?.id) && hostTrip?.status === "matching",
    brief(hostFailure),
  );

  if (hostTrip?.id) {
    const leave = await student.client.rpc("leave_trip", { p_trip_id: hostTrip.id });
    check("verified host can leave", !leave.error, brief(leave.error));
    if (leave.error) await cancelTrip(student, hostTrip.id);
  }

  res = await insertTrip(student, {
    trip_mode: "driver_carpool", price_per_seat_egp: 50,
  });
  check("non-driver carpool blocked", Boolean(res.error), brief(res.error));

  intentRes = await insertIntent(student, "driver_carpool");
  intent = intentRes.data?.[0];
  check(
    "non-driver intent clamped",
    !intentRes.error && intentRes.data?.length === 1 &&
      intent?.preferred_mode === "rider_split",
    brief(intentRes.error),
  );
  await cancelIntent(student, intent?.id);

  const driver = track(await makeUser("verified-driver", {
    gender: "male", verify: true, driver: true,
  }));
  const driverCarRes = await driver.client.from("vehicles")
    .insert(vehiclePayload(driver, "driver")).select();
  const driverCar = driverCarRes.data?.[0];
  check(
    "driver vehicle starts pending",
    !driverCarRes.error && driverCarRes.data?.length === 1 &&
      driverCar?.verification_status === "pending",
    brief(driverCarRes.error),
  );

  if (!driverCar?.id) {
    skip("driver carpool trip", "vehicle setup failed");
  } else {
    const pendingVehicleTripRes = await insertTrip(driver, {
      trip_mode: "driver_carpool",
      vehicle_id: driverCar.id,
      price_per_seat_egp: 50,
    });
    check(
      "pending vehicle carpool rejected",
      pendingVehicleTripRes.error?.code === "23514" &&
        String(pendingVehicleTripRes.error?.message || "").includes("verified_vehicle_required"),
      brief(pendingVehicleTripRes.error),
    );

    if (hasAdminSql) {
      await adminSql(`update public.vehicles set verification_status='verified' where id='${driverCar.id}';`);
      const driverTripRes = await insertTrip(driver, {
        trip_mode: "driver_carpool",
        vehicle_id: driverCar.id,
        price_per_seat_egp: 50,
      });
      const driverTrip = driverTripRes.data?.[0];
      check(
        "driver carpool trip allowed",
        !driverTripRes.error && driverTripRes.data?.length === 1 &&
          driverTrip?.trip_mode === "driver_carpool" &&
          driverTrip?.vehicle_id === driverCar.id,
        brief(driverTripRes.error),
      );
      if (driverTrip?.id) {
        // Leave-only exit (20261218270000): direct cancel pins status;
        // leave_trip is the only way out.
        const cancelled = await cancelTrip(driver, driverTrip.id);
        check(
          "direct trip cancel pinned (leave-only)",
          !cancelled.error && cancelled.data?.length === 1 &&
            cancelled.data[0].status === "matching",
          brief(cancelled.error) || cancelled.data,
        );
      }
    } else {
      skip("driver carpool trip", "no admin SQL to verify vehicle");
    }
  }

  intentRes = await insertIntent(driver, "driver_carpool");
  intent = intentRes.data?.[0];
  check(
    "driver intent preserved",
    !intentRes.error && intentRes.data?.length === 1 &&
      intent?.preferred_mode === "driver_carpool",
    brief(intentRes.error),
  );
  await cancelIntent(driver, intent?.id);
  if (driverCar?.id) {
    await driver.client.from("vehicles").delete()
      .eq("id", driverCar.id).eq("user_id", driver.id).select();
  }

  const male = track(await makeUser("gender-male", {
    gender: "male", verify: true,
  }));
  const female = track(await makeUser("gender-female", {
    gender: "female", verify: true,
  }));

  res = await insertTrip(male, { gender_policy: "female_only" });
  check("male female_only rejected", genderMismatch(res.error), brief(res.error));

  res = await insertTrip(male, { gender_policy: "male_only" });
  const maleTrip = res.data?.[0];
  check(
    "male male_only allowed",
    !res.error && res.data?.length === 1 && maleTrip?.gender_policy === "male_only",
    brief(res.error),
  );
  if (maleTrip?.id) await cancelTrip(male, maleTrip.id);

  res = await insertTrip(female, { gender_policy: "male_only" });
  check("female male_only rejected", genderMismatch(res.error), brief(res.error));

  res = await insertTrip(female, { gender_policy: "female_only" });
  const femaleTrip = res.data?.[0];
  check(
    "female female_only allowed",
    !res.error && res.data?.length === 1 &&
      femaleTrip?.gender_policy === "female_only",
    brief(res.error),
  );
  if (femaleTrip?.id) await cancelTrip(female, femaleTrip.id);
});
