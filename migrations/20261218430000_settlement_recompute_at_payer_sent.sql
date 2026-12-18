-- Settlement gross recompute at payer_sent (remy-work 2026-12-18,
-- NEXT QUEUE from pr-watch 19:55; no copy/design change, Issues
-- untouched; subscription cancel-vs-insert race already applied
-- live by the parallel run, not duplicated here).
--
-- guard_settlement_insert computes gross from the payer's
-- seats_reserved (driver_carpool) or fare/boarded-seats share
-- (rider_split) and guard_settlement_update pinned it forever.
-- A pending row means no cash has been claimed yet, but leave_trip
-- never touches settlements: insert pending with 2 seats, leave,
-- rejoin with 1 seat (or 3), and «دفعت» flipped the stale row to
-- payer_sent at the frozen 2-seat gross -- while the summary
-- button promises the live share. Same for rider_split when other
-- riders board after the pending row was created (denominator
-- moved). Duplicate-settlement guard blocks a fresh row, so the
-- frozen amount was the only record.
--
-- Fix: on payer pending -> payer_sent, recompute gross/net/
-- breakdown with the exact insert formula from current seats.
-- payer_sent/settled/disputed amounts stay frozen (cash claim
-- already made). A payer whose participant row is cancelled/left
-- (left and never rejoined) can no longer flip a stale pending
-- row to payer_sent -- insert RLS already requires
-- confirmed/arrived_meetup/boarded/completed. Update guard
-- otherwise verbatim from 20261218140000.

CREATE OR REPLACE FUNCTION public.guard_settlement_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller TEXT := public.current_auth_user_id();
  v_withdraw_to TEXT;
  v_allowed BOOLEAN := FALSE;
  v_trip public.trips%ROWTYPE;
  v_payer_seats INT;
  v_payer_status TEXT;
  v_boarded_seats INT;
  v_fare NUMERIC;
  v_gross NUMERIC;
BEGIN
  IF v_caller IS NULL
     OR public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  -- Identity and money are immutable for both parties; fee stays 0.
  NEW.id := OLD.id;
  NEW.trip_id := OLD.trip_id;
  NEW.payer_id := OLD.payer_id;
  NEW.payee_id := OLD.payee_id;
  NEW.gross_amount_egp := OLD.gross_amount_egp;
  NEW.platform_fee_egp := 0;
  NEW.net_payee_amount_egp := OLD.gross_amount_egp;
  NEW.calculation_breakdown := OLD.calculation_breakdown;
  NEW.created_at := OLD.created_at;
  NEW.updated_at := now();

  -- Exact pre-dispute status; legacy disputed rows (no metadata)
  -- derive it from whether payment was ever marked.
  v_withdraw_to := coalesce(
    OLD.dispute_from_status,
    CASE WHEN OLD.payer_marked_paid_at IS NOT NULL
         THEN 'payer_sent' ELSE 'pending' END);

  IF v_caller = OLD.payer_id THEN
    NEW.payee_confirmed_at := OLD.payee_confirmed_at;
    v_allowed :=
      (OLD.status = 'pending'
        AND NEW.status IN ('pending', 'payer_sent', 'disputed'))
      OR (OLD.status = 'payer_sent'
        AND NEW.status IN ('payer_sent', 'disputed'))
      OR (OLD.status = 'disputed'
        AND NEW.status = 'disputed')
      OR (OLD.status = 'disputed'
        AND NEW.status = v_withdraw_to
        AND (OLD.disputed_by IS NULL OR OLD.disputed_by = v_caller));
    IF NOT v_allowed THEN
      NEW.status := OLD.status;
    END IF;
    -- Paid timestamp/method only move on pending -> payer_sent.
    IF NOT (OLD.status = 'pending' AND NEW.status = 'payer_sent') THEN
      NEW.payer_marked_paid_at := OLD.payer_marked_paid_at;
      NEW.payment_method := OLD.payment_method;
    END IF;
    -- Issue #798 unboarded gate, unchanged.
    IF OLD.status = 'pending' AND NEW.status = 'payer_sent'
       AND EXISTS (
         SELECT 1 FROM public.trips t
         JOIN public.trip_participants tp
           ON tp.trip_id = t.id AND tp.user_id = OLD.payer_id
         WHERE t.id = OLD.trip_id
           AND t.status = 'completed'
           AND tp.boarded_at IS NULL
           AND tp.status NOT IN ('boarded', 'completed')
           AND EXISTS (
             SELECT 1 FROM public.trip_participants r
             WHERE r.trip_id = t.id
               AND r.role <> 'driver'
               AND r.status NOT IN ('cancelled', 'left')
               AND (r.boarded_at IS NOT NULL
                    OR r.status IN ('boarded', 'completed', 'no_show'))
           )
       ) THEN
      RAISE EXCEPTION 'unboarded_rider' USING ERRCODE = '23514';
    END IF;
    -- Recompute on pending -> payer_sent (remy-work 2026-12-18):
    -- gross was frozen at insert time, but a pending row means no
    -- cash has been claimed yet. Leave + rejoin with different
    -- seats (or other riders boarding, changing the rider_split
    -- denominator) left the row charging the old share while the
    -- summary button promises the live share («دفعت {myShare}»).
    -- Recompute with the exact insert formula at the moment cash
    -- is claimed; payer_sent/settled rows stay frozen (that cash
    -- really moved). A payer who left and never rejoined cannot
    -- flip a stale pending row to payer_sent at all (insert RLS
    -- requires confirmed/arrived_meetup/boarded/completed).
    IF OLD.status = 'pending' AND NEW.status = 'payer_sent' THEN
      SELECT * INTO v_trip FROM public.trips WHERE id = OLD.trip_id;
      SELECT seats_reserved, status INTO v_payer_seats, v_payer_status
      FROM public.trip_participants
      WHERE trip_id = OLD.trip_id AND user_id = OLD.payer_id;
      IF v_trip.id IS NULL OR v_payer_seats IS NULL
         OR v_payer_status NOT IN
              ('confirmed', 'arrived_meetup', 'boarded', 'completed') THEN
        RAISE EXCEPTION 'invalid_settlement' USING ERRCODE = '23514';
      END IF;
      IF v_trip.trip_mode = 'driver_carpool' THEN
        v_gross := v_payer_seats * coalesce(v_trip.price_per_seat_egp, 0);
        NEW.calculation_breakdown := jsonb_build_object(
          'trip_mode', 'driver_carpool',
          'seats_reserved', v_payer_seats,
          'price_per_seat_egp', coalesce(v_trip.price_per_seat_egp, 0),
          'formula', 'seats_reserved * price_per_seat_egp',
          'server_computed', true,
          'recomputed_at_payer_sent', true
        );
      ELSE
        v_fare := coalesce(v_trip.actual_total_fare_egp,
                           v_trip.estimated_total_fare_egp, 0);
        SELECT coalesce(sum(seats_reserved), 0) INTO v_boarded_seats
        FROM public.trip_participants tp
        WHERE tp.trip_id = OLD.trip_id
          AND tp.role <> 'driver'
          AND tp.status <> 'cancelled'
          AND (
            tp.boarded_at IS NOT NULL
            OR tp.status IN ('boarded', 'completed')
            OR NOT EXISTS (
              SELECT 1 FROM public.trip_participants r
              WHERE r.trip_id = OLD.trip_id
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
          'server_computed', true,
          'recomputed_at_payer_sent', true
        );
      END IF;
      NEW.gross_amount_egp := v_gross;
      NEW.platform_fee_egp := 0;
      NEW.net_payee_amount_egp := v_gross;
      NEW.calculation_breakdown := NEW.calculation_breakdown || jsonb_build_object(
        'gross_amount_egp', v_gross,
        'platform_fee_egp', 0,
        'net_payee_amount_egp', v_gross
      );
    END IF;
  ELSIF v_caller = OLD.payee_id THEN
    NEW.payer_marked_paid_at := OLD.payer_marked_paid_at;
    NEW.payment_method := OLD.payment_method;
    v_allowed :=
      (OLD.status = 'pending'
        AND NEW.status IN ('pending', 'disputed', 'waived'))
      OR (OLD.status = 'payer_sent'
        AND NEW.status IN ('payer_sent', 'settled', 'disputed', 'waived'))
      OR (OLD.status = 'disputed'
        AND NEW.status IN ('disputed', 'settled', 'waived'))
      OR (OLD.status = 'disputed'
        AND NEW.status = v_withdraw_to
        AND (OLD.disputed_by IS NULL OR OLD.disputed_by = v_caller));
    IF NOT v_allowed THEN
      NEW.status := OLD.status;
    END IF;
    IF NEW.status = 'settled' AND OLD.status <> 'settled' THEN
      NEW.payee_confirmed_at := coalesce(NEW.payee_confirmed_at, now());
    ELSE
      NEW.payee_confirmed_at := OLD.payee_confirmed_at;
    END IF;
  ELSE
    RETURN OLD;
  END IF;

  -- Dispute metadata is server-owned. Entering disputed stamps it;
  -- staying disputed lets only the disputer edit the reason;
  -- leaving disputed (withdraw/settle/waive) clears it.
  IF NEW.status = 'disputed' AND OLD.status <> 'disputed' THEN
    NEW.disputed_by := v_caller;
    NEW.disputed_at := now();
    NEW.dispute_from_status := OLD.status;
    NEW.dispute_reason := nullif(btrim(coalesce(NEW.dispute_reason, '')), '');
  ELSIF NEW.status = 'disputed' AND OLD.status = 'disputed' THEN
    NEW.disputed_by := OLD.disputed_by;
    NEW.disputed_at := OLD.disputed_at;
    NEW.dispute_from_status := OLD.dispute_from_status;
    IF OLD.disputed_by IS DISTINCT FROM v_caller THEN
      NEW.dispute_reason := OLD.dispute_reason;
    ELSE
      NEW.dispute_reason := nullif(btrim(coalesce(NEW.dispute_reason, '')), '');
    END IF;
  ELSE
    NEW.dispute_reason := NULL;
    NEW.disputed_by := NULL;
    NEW.disputed_at := NULL;
    NEW.dispute_from_status := NULL;
  END IF;

  IF NEW.status = 'settled' AND NEW.payee_confirmed_at IS NULL THEN
    NEW.status := OLD.status;
  END IF;
  RETURN NEW;
END;
$$;
