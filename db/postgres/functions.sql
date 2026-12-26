-- SeatRush PostgreSQL Booking & Hold Functions (docs/03_DATA_MODEL.md)
SET search_path TO seatrush, public;

CREATE OR REPLACE FUNCTION seatrush._check_bookable(p_uid INT, p_eid INT, p_hold INT, p_max INT)
RETURNS VOID LANGUAGE plpgsql SET search_path = seatrush, public AS $$
DECLARE v_st VARCHAR(15);
BEGIN
  IF p_uid IS NULL OR NOT EXISTS (SELECT 1 FROM users WHERE user_id = p_uid) THEN
    RAISE EXCEPTION 'NOT_FOUND: User %', p_uid USING ERRCODE = 'P0002';
  END IF;
  IF p_max IS NULL OR p_max < 1 OR p_hold IS NULL OR p_hold < 1 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid hold or cap' USING ERRCODE = '22023';
  END IF;
  SELECT status INTO v_st FROM events WHERE event_id = p_eid;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND: Event %', p_eid USING ERRCODE = 'P0002'; END IF;
  IF v_st <> 'on_sale' THEN RAISE EXCEPTION 'EVENT_NOT_ON_SALE: %', v_st USING ERRCODE = 'P0001'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION seatrush._persist_hold(p_uid INT, p_eid INT, p_seats INT[], p_total NUMERIC, p_hold INT)
RETURNS BIGINT LANGUAGE plpgsql SET search_path = seatrush, public AS $$
DECLARE v_now TIMESTAMPTZ := now(); v_exp TIMESTAMPTZ := v_now + make_interval(mins => p_hold); v_bid BIGINT;
BEGIN
  UPDATE event_seats SET status = 'held', held_by = p_uid, held_until = v_exp
  WHERE event_id = p_eid AND seat_id = ANY(p_seats);
  WITH nb AS (
    INSERT INTO bookings (user_id, event_id, status, total_amount, created_at, expires_at)
    VALUES (p_uid, p_eid, 'pending', p_total, v_now, v_exp) RETURNING booking_id
  ), ins AS (
    INSERT INTO booking_items (booking_id, event_id, seat_id, price, is_active)
    SELECT nb.booking_id, es.event_id, es.seat_id, es.price, true
    FROM nb JOIN event_seats es ON es.event_id = p_eid AND es.seat_id = ANY(p_seats) ORDER BY es.seat_id
  )
  SELECT booking_id INTO v_bid FROM nb;
  RETURN v_bid;
END;
$$;

CREATE OR REPLACE FUNCTION seatrush._release_items(p_bid BIGINT, p_held_only BOOLEAN DEFAULT false)
RETURNS VOID LANGUAGE plpgsql SET search_path = seatrush, public AS $$
BEGIN
  PERFORM es.seat_id FROM event_seats es JOIN booking_items bi USING (event_id, seat_id)
  WHERE bi.booking_id = p_bid AND bi.is_active ORDER BY es.seat_id FOR UPDATE;
  WITH d AS (
    UPDATE booking_items SET is_active = false WHERE booking_id = p_bid AND is_active RETURNING event_id, seat_id
  )
  UPDATE event_seats es SET status = 'available', held_by = NULL, held_until = NULL
  FROM d WHERE es.event_id = d.event_id AND es.seat_id = d.seat_id AND (NOT p_held_only OR es.status = 'held');
END;
$$;

CREATE OR REPLACE FUNCTION seatrush.book_seats(
  p_user_id INT, p_event_id INT, p_seat_ids INT[], p_hold_minutes INT DEFAULT 10, p_max_seats INT DEFAULT 6
) RETURNS BIGINT LANGUAGE plpgsql SECURITY DEFINER SET search_path = seatrush, public AS $$
DECLARE v_seats INT[]; v_req INT; v_dist INT; v_null BOOLEAN; v_found INT; v_avail INT; v_tot NUMERIC(12, 2);
BEGIN
  PERFORM _check_bookable(p_user_id, p_event_id, p_hold_minutes, p_max_seats);
  IF p_seat_ids IS NULL OR COALESCE(array_length(p_seat_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Empty seats' USING ERRCODE = '22023';
  END IF;
  SELECT array_agg(s ORDER BY s), COUNT(*)::INT, COUNT(DISTINCT s)::INT, BOOL_OR(s IS NULL)
  INTO v_seats, v_req, v_dist, v_null FROM unnest(p_seat_ids) s;
  IF v_null OR v_req <> v_dist OR v_req > p_max_seats THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid seat IDs' USING ERRCODE = '22023';
  END IF;
  SELECT COUNT(*)::INT, COUNT(*) FILTER (WHERE l.status = 'available')::INT, COALESCE(SUM(l.price), 0)
  INTO v_found, v_avail, v_tot
  FROM (SELECT seat_id, price, status FROM event_seats WHERE event_id = p_event_id AND seat_id = ANY(v_seats) ORDER BY seat_id FOR UPDATE) l;
  IF v_found < v_req THEN RAISE EXCEPTION 'VALIDATION_ERROR: Unknown seat' USING ERRCODE = '22023'; END IF;
  IF v_avail < v_req THEN RAISE EXCEPTION 'SEAT_UNAVAILABLE: Seat unavailable' USING ERRCODE = 'P0001'; END IF;
  RETURN _persist_hold(p_user_id, p_event_id, v_seats, v_tot, p_hold_minutes);
END;
$$;

CREATE OR REPLACE FUNCTION seatrush.book_best_available(
  p_user_id INT, p_event_id INT, p_quantity INT, p_hold_minutes INT DEFAULT 10, p_max_seats INT DEFAULT 6
) RETURNS BIGINT LANGUAGE plpgsql SECURITY DEFINER SET search_path = seatrush, public AS $$
DECLARE v_seats INT[]; v_picked INT; v_tot NUMERIC(12, 2);
BEGIN
  PERFORM _check_bookable(p_user_id, p_event_id, p_hold_minutes, p_max_seats);
  IF p_quantity IS NULL OR p_quantity < 1 OR p_quantity > p_max_seats THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid quantity' USING ERRCODE = '22023';
  END IF;
  SELECT array_agg(p.seat_id ORDER BY p.seat_id), COUNT(*)::INT, COALESCE(SUM(p.price), 0)
  INTO v_seats, v_picked, v_tot
  FROM (SELECT seat_id, price FROM event_seats WHERE event_id = p_event_id AND status = 'available'
        ORDER BY seat_id LIMIT p_quantity FOR UPDATE SKIP LOCKED) p;
  IF v_picked < p_quantity THEN RAISE EXCEPTION 'SEAT_UNAVAILABLE: Insufficient seats' USING ERRCODE = 'P0001'; END IF;
  RETURN _persist_hold(p_user_id, p_event_id, v_seats, v_tot, p_hold_minutes);
END;
$$;

CREATE OR REPLACE FUNCTION seatrush.confirm_booking(
  p_booking_id BIGINT, p_user_id INT, p_method VARCHAR DEFAULT 'card', p_provider_ref VARCHAR DEFAULT NULL
) RETURNS BIGINT LANGUAGE plpgsql SECURITY DEFINER SET search_path = seatrush, public AS $$
DECLARE v_b RECORD; v_cnt INT; v_now TIMESTAMPTZ := now(); v_pid BIGINT;
BEGIN
  IF p_method IS NULL OR p_method NOT IN ('card', 'wallet', 'cash') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid method' USING ERRCODE = '22023';
  END IF;
  SELECT booking_id, user_id, status, total_amount, expires_at INTO v_b FROM bookings WHERE booking_id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND: Booking %', p_booking_id USING ERRCODE = 'P0002'; END IF;
  IF p_user_id IS NULL OR v_b.user_id <> p_user_id THEN RAISE EXCEPTION 'FORBIDDEN: Not owner' USING ERRCODE = '42501'; END IF;
  IF v_b.status = 'expired' OR (v_b.status = 'pending' AND v_now > v_b.expires_at) THEN
    RAISE EXCEPTION 'HOLD_EXPIRED: Hold expired' USING ERRCODE = 'P0001';
  END IF;
  IF v_b.status <> 'pending' THEN RAISE EXCEPTION 'INVALID_STATE: %', v_b.status USING ERRCODE = 'P0001'; END IF;

  SELECT COUNT(*)::INT INTO v_cnt FROM (
    SELECT es.seat_id FROM event_seats es JOIN booking_items bi USING (event_id, seat_id)
    WHERE bi.booking_id = p_booking_id AND bi.is_active ORDER BY es.seat_id FOR UPDATE
  ) l;
  IF v_cnt = 0 THEN RAISE EXCEPTION 'INVALID_STATE: No active items' USING ERRCODE = 'P0001'; END IF;

  UPDATE event_seats es SET status = 'sold', held_by = NULL, held_until = NULL
  FROM booking_items bi WHERE bi.booking_id = p_booking_id AND bi.is_active AND es.event_id = bi.event_id AND es.seat_id = bi.seat_id;

  INSERT INTO payments (booking_id, amount, method, status, provider_ref, created_at)
  VALUES (p_booking_id, v_b.total_amount, p_method, 'succeeded',
          COALESCE(p_provider_ref, 'sim_' || p_booking_id || '_' || (extract(epoch FROM v_now) * 1000)::BIGINT), v_now)
  RETURNING payment_id INTO v_pid;

  UPDATE bookings SET status = 'confirmed', confirmed_at = v_now WHERE booking_id = p_booking_id;
  RETURN v_pid;
END;
$$;

CREATE OR REPLACE FUNCTION seatrush.cancel_booking(p_booking_id BIGINT, p_user_id INT)
RETURNS BIGINT LANGUAGE plpgsql SECURITY DEFINER SET search_path = seatrush, public AS $$
DECLARE v_b RECORD;
BEGIN
  SELECT booking_id, user_id, status INTO v_b FROM bookings WHERE booking_id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND: Booking %', p_booking_id USING ERRCODE = 'P0002'; END IF;
  IF p_user_id IS NULL OR v_b.user_id <> p_user_id THEN RAISE EXCEPTION 'FORBIDDEN: Not owner' USING ERRCODE = '42501'; END IF;
  IF v_b.status NOT IN ('pending', 'confirmed') THEN RAISE EXCEPTION 'INVALID_STATE: %', v_b.status USING ERRCODE = 'P0001'; END IF;
  PERFORM _release_items(p_booking_id, false);
  IF v_b.status = 'confirmed' THEN
    UPDATE payments SET status = 'refunded' WHERE booking_id = p_booking_id AND status = 'succeeded';
  END IF;
  UPDATE bookings SET status = 'cancelled' WHERE booking_id = p_booking_id;
  RETURN p_booking_id;
END;
$$;

CREATE OR REPLACE FUNCTION seatrush.release_expired_holds()
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = seatrush, public AS $$
DECLARE v_rec RECORD; v_now TIMESTAMPTZ := now(); v_cnt INT := 0;
BEGIN
  FOR v_rec IN SELECT booking_id FROM bookings WHERE status = 'pending' AND expires_at <= v_now ORDER BY booking_id FOR UPDATE SKIP LOCKED LOOP
    PERFORM _release_items(v_rec.booking_id, true);
    UPDATE bookings SET status = 'expired' WHERE booking_id = v_rec.booking_id;
    v_cnt := v_cnt + 1;
  END LOOP;
  UPDATE event_seats es SET status = 'available', held_by = NULL, held_until = NULL
  WHERE (es.event_id, es.seat_id) IN (
    SELECT s.event_id, s.seat_id FROM event_seats s
    WHERE s.status = 'held' AND s.held_until <= v_now
      AND NOT EXISTS (SELECT 1 FROM booking_items bi WHERE bi.event_id = s.event_id AND bi.seat_id = s.seat_id AND bi.is_active)
    ORDER BY s.event_id, s.seat_id FOR UPDATE SKIP LOCKED
  );
  RETURN v_cnt;
END;
$$;

CREATE OR REPLACE FUNCTION seatrush.create_event(
  p_organizer_id INT, p_venue_id INT, p_title VARCHAR, p_category VARCHAR,
  p_starts_at TIMESTAMPTZ, p_price NUMERIC, p_seats INT
) RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = seatrush, public AS $$
DECLARE v_eid INT; v_made INT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM venues WHERE venue_id = p_venue_id) THEN
    RAISE EXCEPTION 'NOT_FOUND: Venue %', p_venue_id USING ERRCODE = 'P0002';
  END IF;
  IF p_seats IS NULL OR p_seats < 1 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid seat count' USING ERRCODE = '22023';
  END IF;
  INSERT INTO events (venue_id, organizer_id, title, category, starts_at, status, base_price)
  VALUES (p_venue_id, p_organizer_id, p_title, p_category, p_starts_at, 'on_sale', p_price)
  RETURNING event_id INTO v_eid;
  INSERT INTO event_seats (event_id, seat_id, price)
  SELECT v_eid, seat_id, p_price FROM seats WHERE venue_id = p_venue_id ORDER BY seat_id LIMIT p_seats;
  GET DIAGNOSTICS v_made = ROW_COUNT;
  IF v_made < p_seats THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: This venue has only % seats', v_made USING ERRCODE = '22023';
  END IF;
  RETURN v_eid;
END;
$$;
