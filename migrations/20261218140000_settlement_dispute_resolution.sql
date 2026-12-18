-- Issue #933 (Agent 3): the settlements 'disputed' state existed in
-- the status CHECK and the summary label, but no UI could reach it
-- and the update guard allowed no exit from it for either party
-- (payer: pending -> disputed only; payee: payer_sent -> disputed
-- only; any later transition silently reverted). A rider who paid
-- cash while the driver denies it (or vice versa) was stuck.
--
-- This migration:
--   1. Adds dispute metadata (reason / who / when / from-status) and
--      updated_at (merge key for the summary silent refresh, so a
--      dispute withdrawal is not regressed by a stale poll).
--   2. Widens guard_settlement_update: either party may dispute
--      from pending/payer_sent; the payee may confirm receipt
--      (disputed -> settled) or waive (pending/payer_sent/disputed
--      -> waived, previously unreachable); the disputer may withdraw
--      back to the exact pre-dispute status. Identity/money stay
--      immutable and platform_fee_egp is forced to 0 (no commission
--      ever; the driver keeps the full cash fare).
--   3. Lets the payer insert a settlement directly as disputed
--      (disputing the amount before any payment row exists), with
--      dispute metadata server-set.
--   4. Notifies the other party (inbox + push via notify_push) when
--      a dispute opens, is withdrawn, or resolves settled/waived.
-- Insert guard recreated from 20261217220000 with the dispute
-- additions; update guard recreated from the same file, widened.
-- NOT applied live by this PR: Dash/Remy apply at merge/deploy.

ALTER TABLE public.settlements
  ADD COLUMN IF NOT EXISTS dispute_reason TEXT
    CHECK (dispute_reason IS NULL OR char_length(dispute_reason) <= 280),
  ADD COLUMN IF NOT EXISTS disputed_by TEXT
    REFERENCES public.user_profiles(user_id),
  ADD COLUMN IF NOT EXISTS disputed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dispute_from_status TEXT
    CHECK (dispute_from_status IS NULL
           OR dispute_from_status IN ('pending', 'payer_sent')),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

UPDATE public.settlements SET updated_at = created_at;

CREATE OR REPLACE FUNCTION public.guard_settlement_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_trip public.trips%ROWTYPE;
  v_payer_seats INT;
  v_payer_status TEXT;
  v_payer_boarded_at TIMESTAMPTZ;
  v_boarded_seats INT;
  v_fare NUMERIC;
  v_gross NUMERIC;
BEGIN
  IF public.current_auth_user_id() IS NULL
     OR public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.payer_id = NEW.payee_id OR NEW.gross_amount_egp < 0 THEN
    RAISE EXCEPTION 'invalid_settlement' USING ERRCODE = '23514';
  END IF;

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
  SELECT seats_reserved, status, boarded_at
    INTO v_payer_seats, v_payer_status, v_payer_boarded_at
  FROM public.trip_participants
  WHERE trip_id = NEW.trip_id AND user_id = NEW.payer_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_settlement' USING ERRCODE = '23514';
  END IF;

  -- Issue #798 unboarded-rider gate, unchanged. It also covers a
  -- direct disputed insert: a rider with no boarding evidence on a
  -- completed trip owes nothing, so there is nothing to dispute.
  IF v_trip.status = 'completed'
     AND v_payer_boarded_at IS NULL
     AND v_payer_status NOT IN ('boarded', 'completed')
     AND EXISTS (
       SELECT 1 FROM public.trip_participants r
       WHERE r.trip_id = NEW.trip_id
         AND r.role <> 'driver'
         AND r.status NOT IN ('cancelled', 'left')
         AND (r.boarded_at IS NOT NULL
              OR r.status IN ('boarded', 'completed', 'no_show'))
     ) THEN
    RAISE EXCEPTION 'unboarded_rider' USING ERRCODE = '23514';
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
  -- NO commission ever: fee is always 0, driver keeps the whole fare.
  NEW.platform_fee_egp := 0;
  NEW.net_payee_amount_egp := NEW.gross_amount_egp;
  NEW.payee_confirmed_at := NULL;
  NEW.updated_at := now();
  IF NEW.status = 'disputed' THEN
    -- Issue #933: payer disputing before any row exists. Metadata is
    -- server-set; the reason is the only client-supplied part.
    NEW.payer_marked_paid_at := NULL;
    NEW.disputed_by := public.current_auth_user_id();
    NEW.disputed_at := now();
    NEW.dispute_from_status := 'pending';
    NEW.dispute_reason := nullif(btrim(coalesce(NEW.dispute_reason, '')), '');
  ELSIF NEW.status IN ('pending', 'payer_sent') THEN
    NEW.dispute_reason := NULL;
    NEW.disputed_by := NULL;
    NEW.disputed_at := NULL;
    NEW.dispute_from_status := NULL;
  ELSE
    NEW.status := 'pending';
    NEW.payer_marked_paid_at := NULL;
    NEW.dispute_reason := NULL;
    NEW.disputed_by := NULL;
    NEW.disputed_at := NULL;
    NEW.dispute_from_status := NULL;
  END IF;
  RETURN NEW;
END;
$$;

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

-- updated_at is server-maintained on every party update (the guard
-- above also stamps it; this covers paths the guard reverts).
CREATE OR REPLACE FUNCTION public.server_ts_settlement_update()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN RETURN NEW; END IF;
  NEW.created_at := OLD.created_at;
  NEW.updated_at := now();
  IF NEW.payer_marked_paid_at IS NOT NULL
     AND NEW.payer_marked_paid_at IS DISTINCT FROM OLD.payer_marked_paid_at THEN
    NEW.payer_marked_paid_at := now();
  END IF;
  IF NEW.payee_confirmed_at IS NOT NULL
     AND NEW.payee_confirmed_at IS DISTINCT FROM OLD.payee_confirmed_at THEN
    NEW.payee_confirmed_at := now();
  END IF;
  RETURN NEW;
END; $$;

-- Other-party notification on dispute open/withdraw/resolve.
-- notify_push is exception-isolated, so a push/inbox failure can
-- never roll back the settlement transition itself.
CREATE OR REPLACE FUNCTION public.notify_settlement_dispute()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_recipient TEXT;
  v_title TEXT;
  v_body TEXT;
  v_type TEXT;
BEGIN
  IF NEW.status = 'disputed'
     AND (TG_OP = 'INSERT' OR OLD.status <> 'disputed') THEN
    v_recipient := CASE WHEN NEW.disputed_by = NEW.payer_id
                        THEN NEW.payee_id ELSE NEW.payer_id END;
    v_title := 'فيه مشكلة في الدفع ⚠️';
    v_body := 'اتفتحت مشكلة على حساب مشوارك. افتح حساب المشوار عشان تشوف التفاصيل وتحلّها.';
    v_type := 'settlement_disputed';
  ELSIF TG_OP = 'UPDATE' AND OLD.status = 'disputed'
        AND NEW.status IN ('settled', 'waived') THEN
    v_recipient := NEW.payer_id;
    v_title := CASE WHEN NEW.status = 'settled'
                    THEN 'اتأكد استلام الفلوس ✅'
                    ELSE 'المبلغ اتعفى منه ✅' END;
    v_body := CASE WHEN NEW.status = 'settled'
                   THEN 'مشكلة الدفع اتحلت واتأكد استلام مبلغ المشوار.'
                   ELSE 'مشكلة الدفع اتحلت والمبلغ اتعفى منه.' END;
    v_type := 'settlement_resolved';
  ELSIF TG_OP = 'UPDATE' AND OLD.status = 'disputed'
        AND NEW.status IN ('pending', 'payer_sent') THEN
    v_recipient := CASE WHEN OLD.disputed_by = OLD.payer_id
                        THEN NEW.payee_id ELSE NEW.payer_id END;
    v_title := 'مشكلة الدفع اتسحبت ✅';
    v_body := 'الطرف التاني سحب مشكلة الدفع، والحساب رجع زي ما كان.';
    v_type := 'settlement_dispute_withdrawn';
  ELSE
    RETURN NEW;
  END IF;
  PERFORM public.notify_push(
    ARRAY[v_recipient],
    v_title,
    v_body,
    '/trips/' || NEW.trip_id::text || '/summary/',
    'settlement-' || NEW.id::text,
    v_type,
    NEW.trip_id
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS settlements_notify_dispute ON public.settlements;
CREATE TRIGGER settlements_notify_dispute
  AFTER INSERT OR UPDATE OF status ON public.settlements
  FOR EACH ROW EXECUTE FUNCTION public.notify_settlement_dispute();
