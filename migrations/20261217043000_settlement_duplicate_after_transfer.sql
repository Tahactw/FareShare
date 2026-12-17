-- Settlement duplicate after creator transfer (pr-watch 2026-12-17,
-- Gemini 3.1 Pro Q1 TRUE, GO-WITH-EDITS advisory lock): a rider who
-- paid the trip creator cash and marked «دفعت» (settlement payer_sent)
-- was offered «دفعت» again after that creator left the matching
-- rider_split trip — leave_trip transfers trips.creator_id to the
-- next member, the summary matched ownSettlement on
-- payee_id = current creator, and the (trip_id, payer_id, payee_id)
-- unique index + payee=creator RLS both allowed a second settlement
-- to the new creator for the same cash. Client now matches by payer
-- only; this migration recreates guard_settlement_insert from its
-- latest definition (20261215140000, no-commission) with one addition:
-- an advisory-locked existence check rejecting any second settlement
-- for (trip_id, payer_id) regardless of payee. Amount/fee computation
-- and the admin/service bypass are unchanged.

CREATE OR REPLACE FUNCTION public.guard_settlement_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_trip public.trips%ROWTYPE;
  v_payer_seats INT;
  v_boarded_seats INT;
  v_fare NUMERIC;
  v_gross NUMERIC;
BEGIN
  -- SECURITY DEFINER (authenticated holds only column-level SELECT grants,
  -- so reading the trip row needs the owner). Bypass is therefore keyed
  -- on the end-user JWT, not current_user (always the owner here):
  -- direct SQL / service_role carry no user sub.
  IF public.current_auth_user_id() IS NULL
     OR public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.payer_id = NEW.payee_id OR NEW.gross_amount_egp < 0 THEN
    RAISE EXCEPTION 'invalid_settlement' USING ERRCODE = '23514';
  END IF;

  -- One settlement per (trip, payer), whoever the payee was: leave_trip
  -- transfers creator_id to the next member when the creator leaves a
  -- matching rider_split trip, and the unique index only covers
  -- (trip_id, payer_id, payee_id) — so a rider who already paid the
  -- previous creator could insert a second settlement to the new
  -- creator for the same cash. Advisory lock serializes concurrent
  -- inserts for the same (trip, payer) so the existence check is
  -- race-free without a new unique index (historical rows untouched).
  PERFORM pg_advisory_xact_lock(
    hashtextextended(NEW.trip_id::text || ':' || NEW.payer_id, 0));
  IF EXISTS (
    SELECT 1 FROM public.settlements
    WHERE trip_id = NEW.trip_id AND payer_id = NEW.payer_id
  ) THEN
    RAISE EXCEPTION 'duplicate_settlement' USING ERRCODE = '23505';
  END IF;

  SELECT * INTO v_trip FROM public.trips WHERE id = NEW.trip_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_settlement' USING ERRCODE = '23514';
  END IF;
  SELECT seats_reserved INTO v_payer_seats
  FROM public.trip_participants
  WHERE trip_id = NEW.trip_id AND user_id = NEW.payer_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_settlement' USING ERRCODE = '23514';
  END IF;

  IF v_trip.trip_mode = 'driver_carpool' THEN
    v_gross := v_payer_seats * coalesce(v_trip.price_per_seat_egp, 0);
    NEW.calculation_breakdown := jsonb_build_object(
      'trip_mode', 'driver_carpool',
      'seats_reserved', v_payer_seats,
      'price_per_seat_egp', coalesce(v_trip.price_per_seat_egp, 0),
      'formula', 'seats_reserved * price_per_seat_egp',
      'server_computed', true
    );
  ELSE
    v_fare := coalesce(v_trip.actual_total_fare_egp,
                       v_trip.estimated_total_fare_egp, 0);
    SELECT coalesce(sum(seats_reserved), 0) INTO v_boarded_seats
    FROM public.trip_participants tp
    WHERE tp.trip_id = NEW.trip_id
      AND tp.role <> 'driver'
      AND tp.status <> 'cancelled'
      AND (
        tp.boarded_at IS NOT NULL
        OR tp.status IN ('boarded', 'completed')
        OR NOT EXISTS (
          SELECT 1 FROM public.trip_participants r
          WHERE r.trip_id = NEW.trip_id
            AND r.role <> 'driver'
            AND r.status <> 'cancelled'
            AND (r.boarded_at IS NOT NULL
                 OR r.status IN ('boarded', 'completed', 'no_show'))
        )
      );
    IF v_boarded_seats <= 0 THEN
      v_gross := 0;
    ELSE
      v_gross := round((v_fare / v_boarded_seats * v_payer_seats) / 5) * 5;
    END IF;
    NEW.calculation_breakdown := jsonb_build_object(
      'trip_mode', v_trip.trip_mode,
      'seats_reserved', v_payer_seats,
      'total_fare_egp', v_fare,
      'fare_source', CASE WHEN v_trip.actual_total_fare_egp IS NOT NULL
                          THEN 'actual_total_fare_egp'
                          ELSE 'estimated_total_fare_egp' END,
      'total_boarded_seats', v_boarded_seats,
      'formula', '(total_fare / total_boarded_seats) * seats_reserved, rounded to nearest 5 EGP',
      'server_computed', true
    );
  END IF;

  NEW.gross_amount_egp := v_gross;
  NEW.calculation_breakdown := NEW.calculation_breakdown || jsonb_build_object(
    'gross_amount_egp', v_gross,
    'platform_fee_egp', 0,
    'net_payee_amount_egp', v_gross
  );
  -- NO commission (Taha, 2026-12-15): fee is always 0, driver keeps
  -- the whole fare. Server-set so no client can record a deduction.
  NEW.platform_fee_egp := 0;
  NEW.net_payee_amount_egp := NEW.gross_amount_egp;
  NEW.payee_confirmed_at := NULL;
  IF NEW.status NOT IN ('pending', 'payer_sent') THEN
    NEW.status := 'pending';
    NEW.payer_marked_paid_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;
