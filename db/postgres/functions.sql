-- =============================================================================
-- SeatRush PostgreSQL Booking & Hold Management Functions
-- Source: docs/03_DATA_MODEL.md, docs/02_API_CONTRACT.md, docs/ARCHITECTURE.md
-- Idempotent: safe to run multiple times (CREATE OR REPLACE FUNCTION).
-- =============================================================================

SET search_path TO seatrush, public;

-- -----------------------------------------------------------------------------
-- 1. book_seats
-- Atomically locks requested seats in ascending seat_id order (FOR UPDATE),
-- validates event is on_sale and all seats are available, marks seats held,
-- and creates the pending booking + active booking_items.
-- Returns: booking_id (BIGINT)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION seatrush.book_seats(
  p_user_id      INTEGER,
  p_event_id     INTEGER,
  p_seat_ids     INTEGER[],
  p_hold_minutes INTEGER DEFAULT 10,
  p_max_seats    INTEGER DEFAULT 6
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = seatrush, public
AS $$
DECLARE
  v_event_status   VARCHAR(15);
  v_sorted_seats   INTEGER[];
  v_req_count      INTEGER;
  v_distinct_count INTEGER;
  v_has_null       BOOLEAN;
  v_found_count    INTEGER;
  v_avail_count    INTEGER;
  v_total_amount   NUMERIC(12, 2);
  v_now            TIMESTAMPTZ := now();
  v_expires_at     TIMESTAMPTZ;
  v_booking_id     BIGINT;
BEGIN
  IF p_user_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM seatrush.users WHERE user_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'NOT_FOUND: User % not found', p_user_id
      USING ERRCODE = 'P0002';
  END IF;

  IF p_max_seats IS NULL OR p_max_seats < 1 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Maximum seats per booking must be >= 1'
      USING ERRCODE = '22023';
  END IF;

  IF p_hold_minutes IS NULL OR p_hold_minutes < 1 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Hold duration must be at least 1 minute'
      USING ERRCODE = '22023';
  END IF;

  IF p_seat_ids IS NULL OR COALESCE(array_length(p_seat_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: At least one seat must be specified'
      USING ERRCODE = '22023';
  END IF;

  SELECT array_agg(s ORDER BY s ASC),
         COUNT(*)::INTEGER,
         COUNT(DISTINCT s)::INTEGER,
         BOOL_OR(s IS NULL)
  INTO v_sorted_seats, v_req_count, v_distinct_count, v_has_null
  FROM unnest(p_seat_ids) AS s;

  IF v_has_null OR v_req_count <> v_distinct_count THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Duplicate or null seat IDs are not allowed'
      USING ERRCODE = '22023';
  END IF;

  IF v_req_count > p_max_seats THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Cannot book more than % seats per booking (requested %)',
      p_max_seats, v_req_count
      USING ERRCODE = '22023';
  END IF;

  SELECT e.status
  INTO v_event_status
  FROM seatrush.events e
  WHERE e.event_id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Event % not found', p_event_id
      USING ERRCODE = 'P0002';
  END IF;

  IF v_event_status <> 'on_sale' THEN
    RAISE EXCEPTION 'EVENT_NOT_ON_SALE: Event % is currently %', p_event_id, v_event_status
      USING ERRCODE = 'P0001';
  END IF;

  -- Lock contested event_seats rows in strictly ascending seat_id order to prevent deadlocks
  SELECT COUNT(*)::INTEGER,
         COUNT(*) FILTER (WHERE locked.status = 'available')::INTEGER,
         COALESCE(SUM(locked.price), 0)
  INTO v_found_count, v_avail_count, v_total_amount
  FROM (
    SELECT es.seat_id, es.price, es.status
    FROM seatrush.event_seats es
    WHERE es.event_id = p_event_id
      AND es.seat_id = ANY(v_sorted_seats)
    ORDER BY es.seat_id ASC
    FOR UPDATE
  ) locked;

  IF v_found_count < v_req_count THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: One or more seats do not exist for event %', p_event_id
      USING ERRCODE = '22023';
  END IF;

  IF v_avail_count < v_req_count THEN
    RAISE EXCEPTION 'SEAT_UNAVAILABLE: One or more seats are no longer available'
      USING ERRCODE = 'P0001';
  END IF;

  v_expires_at := v_now + make_interval(mins => p_hold_minutes);

  UPDATE seatrush.event_seats
  SET status     = 'held',
      held_by    = p_user_id,
      held_until = v_expires_at
  WHERE event_id = p_event_id
    AND seat_id  = ANY(v_sorted_seats);

  -- Insert booking and booking_items in one statement so AFTER triggers on bookings
  -- (fn_outbox_booking) see all associated booking_items immediately.
  WITH new_booking AS (
    INSERT INTO seatrush.bookings (
      user_id,
      event_id,
      status,
      total_amount,
      created_at,
      expires_at
    )
    VALUES (
      p_user_id,
      p_event_id,
      'pending',
      v_total_amount,
      v_now,
      v_expires_at
    )
    RETURNING booking_id
  ),
  inserted_items AS (
    INSERT INTO seatrush.booking_items (
      booking_id,
      event_id,
      seat_id,
      price,
      is_active
    )
    SELECT nb.booking_id,
           es.event_id,
           es.seat_id,
           es.price,
           true
    FROM new_booking nb
    JOIN seatrush.event_seats es
      ON es.event_id = p_event_id
     AND es.seat_id  = ANY(v_sorted_seats)
    ORDER BY es.seat_id ASC
    RETURNING item_id
  )
  SELECT nb.booking_id
  INTO v_booking_id
  FROM new_booking nb;

  RETURN v_booking_id;
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. book_best_available
-- Picks p_quantity available seats for p_event_id using FOR UPDATE SKIP LOCKED
-- ordered by seat_id ASC so concurrent buyers skip locked rows without waiting.
-- Returns: booking_id (BIGINT)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION seatrush.book_best_available(
  p_user_id      INTEGER,
  p_event_id     INTEGER,
  p_quantity     INTEGER,
  p_hold_minutes INTEGER DEFAULT 10,
  p_max_seats    INTEGER DEFAULT 6
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = seatrush, public
AS $$
DECLARE
  v_event_status VARCHAR(15);
  v_seat_ids     INTEGER[];
  v_picked_count INTEGER;
  v_total_amount NUMERIC(12, 2);
  v_now          TIMESTAMPTZ := now();
  v_expires_at   TIMESTAMPTZ;
  v_booking_id   BIGINT;
BEGIN
  IF p_user_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM seatrush.users WHERE user_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'NOT_FOUND: User % not found', p_user_id
      USING ERRCODE = 'P0002';
  END IF;

  IF p_max_seats IS NULL OR p_max_seats < 1 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Maximum seats per booking must be >= 1'
      USING ERRCODE = '22023';
  END IF;

  IF p_hold_minutes IS NULL OR p_hold_minutes < 1 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Hold duration must be at least 1 minute'
      USING ERRCODE = '22023';
  END IF;

  IF p_quantity IS NULL OR p_quantity < 1 OR p_quantity > p_max_seats THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Quantity must be between 1 and % (got %)',
      p_max_seats, COALESCE(p_quantity::TEXT, 'NULL')
      USING ERRCODE = '22023';
  END IF;

  SELECT e.status
  INTO v_event_status
  FROM seatrush.events e
  WHERE e.event_id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Event % not found', p_event_id
      USING ERRCODE = 'P0002';
  END IF;

  IF v_event_status <> 'on_sale' THEN
    RAISE EXCEPTION 'EVENT_NOT_ON_SALE: Event % is currently %', p_event_id, v_event_status
      USING ERRCODE = 'P0001';
  END IF;

  SELECT array_agg(picked.seat_id ORDER BY picked.seat_id ASC),
         COUNT(*)::INTEGER,
         COALESCE(SUM(picked.price), 0)
  INTO v_seat_ids, v_picked_count, v_total_amount
  FROM (
    SELECT es.seat_id, es.price
    FROM seatrush.event_seats es
    WHERE es.event_id = p_event_id
      AND es.status   = 'available'
    ORDER BY es.seat_id ASC
    LIMIT p_quantity
    FOR UPDATE SKIP LOCKED
  ) picked;

  IF v_picked_count < p_quantity THEN
    RAISE EXCEPTION 'SEAT_UNAVAILABLE: Not enough available seats (requested %, found %)',
      p_quantity, v_picked_count
      USING ERRCODE = 'P0001';
  END IF;

  v_expires_at := v_now + make_interval(mins => p_hold_minutes);

  UPDATE seatrush.event_seats
  SET status     = 'held',
      held_by    = p_user_id,
      held_until = v_expires_at
  WHERE event_id = p_event_id
    AND seat_id  = ANY(v_seat_ids);

  WITH new_booking AS (
    INSERT INTO seatrush.bookings (
      user_id,
      event_id,
      status,
      total_amount,
      created_at,
      expires_at
    )
    VALUES (
      p_user_id,
      p_event_id,
      'pending',
      v_total_amount,
      v_now,
      v_expires_at
    )
    RETURNING booking_id
  ),
  inserted_items AS (
    INSERT INTO seatrush.booking_items (
      booking_id,
      event_id,
      seat_id,
      price,
      is_active
    )
    SELECT nb.booking_id,
           es.event_id,
           es.seat_id,
           es.price,
           true
    FROM new_booking nb
    JOIN seatrush.event_seats es
      ON es.event_id = p_event_id
     AND es.seat_id  = ANY(v_seat_ids)
    ORDER BY es.seat_id ASC
    RETURNING item_id
  )
  SELECT nb.booking_id
  INTO v_booking_id
  FROM new_booking nb;

  RETURN v_booking_id;
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. confirm_booking
-- Verifies ownership, pending state, and non-expired hold (using database now()),
-- records payment, marks seats sold, and transitions booking to confirmed.
-- Returns: payment_id (BIGINT)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION seatrush.confirm_booking(
  p_booking_id   BIGINT,
  p_user_id      INTEGER,
  p_method       VARCHAR DEFAULT 'card',
  p_provider_ref VARCHAR DEFAULT NULL
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = seatrush, public
AS $$
DECLARE
  v_booking    RECORD;
  v_seat_count INTEGER;
  v_now        TIMESTAMPTZ := now();
  v_payment_id BIGINT;
BEGIN
  IF p_method IS NULL OR p_method NOT IN ('card', 'wallet', 'cash') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid payment method %', COALESCE(p_method, 'NULL')
      USING ERRCODE = '22023';
  END IF;

  SELECT b.booking_id,
         b.user_id,
         b.event_id,
         b.status,
         b.total_amount,
         b.expires_at
  INTO v_booking
  FROM seatrush.bookings b
  WHERE b.booking_id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Booking % not found', p_booking_id
      USING ERRCODE = 'P0002';
  END IF;

  IF p_user_id IS NULL OR v_booking.user_id <> p_user_id THEN
    RAISE EXCEPTION 'FORBIDDEN: User % does not own booking %', p_user_id, p_booking_id
      USING ERRCODE = '42501';
  END IF;

  IF v_booking.status = 'expired' THEN
    RAISE EXCEPTION 'HOLD_EXPIRED: Booking % hold has expired', p_booking_id
      USING ERRCODE = 'P0001';
  END IF;

  IF v_booking.status <> 'pending' THEN
    RAISE EXCEPTION 'INVALID_STATE: Booking % cannot be paid in status %',
      p_booking_id, v_booking.status
      USING ERRCODE = 'P0001';
  END IF;

  IF v_now > v_booking.expires_at THEN
    RAISE EXCEPTION 'HOLD_EXPIRED: Booking % expired at %', p_booking_id, v_booking.expires_at
      USING ERRCODE = 'P0001';
  END IF;

  -- Lock event_seats rows in ascending seat_id order
  SELECT COUNT(*)::INTEGER
  INTO v_seat_count
  FROM (
    SELECT es.seat_id
    FROM seatrush.event_seats es
    JOIN seatrush.booking_items bi
      ON bi.event_id = es.event_id
     AND bi.seat_id  = es.seat_id
    WHERE bi.booking_id = p_booking_id
      AND bi.is_active  = true
    ORDER BY es.seat_id ASC
    FOR UPDATE
  ) locked;

  IF v_seat_count = 0 THEN
    RAISE EXCEPTION 'INVALID_STATE: Booking % has no active seat items', p_booking_id
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE seatrush.event_seats es
  SET status     = 'sold',
      held_by    = NULL,
      held_until = NULL
  FROM seatrush.booking_items bi
  WHERE bi.booking_id = p_booking_id
    AND bi.is_active  = true
    AND es.event_id   = bi.event_id
    AND es.seat_id    = bi.seat_id;

  INSERT INTO seatrush.payments (
    booking_id,
    amount,
    method,
    status,
    provider_ref,
    created_at
  )
  VALUES (
    p_booking_id,
    v_booking.total_amount,
    p_method,
    'succeeded',
    COALESCE(
      p_provider_ref,
      format('sim_%s_%s', p_booking_id, (extract(epoch FROM v_now) * 1000)::BIGINT)
    ),
    v_now
  )
  RETURNING payment_id INTO v_payment_id;

  UPDATE seatrush.bookings
  SET status       = 'confirmed',
      confirmed_at = v_now
  WHERE booking_id = p_booking_id;

  RETURN v_payment_id;
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. cancel_booking
-- Verifies ownership and cancellable state (pending or confirmed),
-- deactivates booking_items, releases seats back to available, marks any
-- succeeded payment as refunded, and transitions booking to cancelled.
-- Returns: booking_id (BIGINT)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION seatrush.cancel_booking(
  p_booking_id BIGINT,
  p_user_id    INTEGER
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = seatrush, public
AS $$
DECLARE
  v_booking RECORD;
BEGIN
  SELECT b.booking_id,
         b.user_id,
         b.event_id,
         b.status
  INTO v_booking
  FROM seatrush.bookings b
  WHERE b.booking_id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Booking % not found', p_booking_id
      USING ERRCODE = 'P0002';
  END IF;

  IF p_user_id IS NULL OR v_booking.user_id <> p_user_id THEN
    RAISE EXCEPTION 'FORBIDDEN: User % does not own booking %', p_user_id, p_booking_id
      USING ERRCODE = '42501';
  END IF;

  IF v_booking.status NOT IN ('pending', 'confirmed') THEN
    RAISE EXCEPTION 'INVALID_STATE: Booking % is already %', p_booking_id, v_booking.status
      USING ERRCODE = 'P0001';
  END IF;

  -- Lock event_seats in ascending seat_id order
  PERFORM es.seat_id
  FROM seatrush.event_seats es
  JOIN seatrush.booking_items bi
    ON bi.event_id = es.event_id
   AND bi.seat_id  = es.seat_id
  WHERE bi.booking_id = p_booking_id
    AND bi.is_active  = true
  ORDER BY es.seat_id ASC
  FOR UPDATE;

  WITH deactivated AS (
    UPDATE seatrush.booking_items
    SET is_active = false
    WHERE booking_id = p_booking_id
      AND is_active  = true
    RETURNING event_id, seat_id
  )
  UPDATE seatrush.event_seats es
  SET status     = 'available',
      held_by    = NULL,
      held_until = NULL
  FROM deactivated d
  WHERE es.event_id = d.event_id
    AND es.seat_id  = d.seat_id;

  IF v_booking.status = 'confirmed' THEN
    UPDATE seatrush.payments
    SET status = 'refunded'
    WHERE booking_id = p_booking_id
      AND status     = 'succeeded';
  END IF;

  UPDATE seatrush.bookings
  SET status = 'cancelled'
  WHERE booking_id = p_booking_id;

  RETURN p_booking_id;
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. release_expired_holds
-- Sweeps pending bookings whose expires_at <= now() (skipping concurrently locked
-- bookings), deactivates items, returns held seats to available, and marks
-- bookings expired (emitting booking.expired to outbox via trigger).
-- Returns: number of expired bookings released (INTEGER)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION seatrush.release_expired_holds()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = seatrush, public
AS $$
DECLARE
  v_rec            RECORD;
  v_now            TIMESTAMPTZ := now();
  v_released_count INTEGER := 0;
BEGIN
  FOR v_rec IN
    SELECT b.booking_id
    FROM seatrush.bookings b
    WHERE b.status     = 'pending'
      AND b.expires_at <= v_now
    ORDER BY b.booking_id ASC
    FOR UPDATE SKIP LOCKED
  LOOP
    PERFORM es.seat_id
    FROM seatrush.event_seats es
    JOIN seatrush.booking_items bi
      ON bi.event_id = es.event_id
     AND bi.seat_id  = es.seat_id
    WHERE bi.booking_id = v_rec.booking_id
      AND bi.is_active  = true
    ORDER BY es.seat_id ASC
    FOR UPDATE;

    WITH deactivated AS (
      UPDATE seatrush.booking_items
      SET is_active = false
      WHERE booking_id = v_rec.booking_id
        AND is_active  = true
      RETURNING event_id, seat_id
    )
    UPDATE seatrush.event_seats es
    SET status     = 'available',
        held_by    = NULL,
        held_until = NULL
    FROM deactivated d
    WHERE es.event_id = d.event_id
      AND es.seat_id  = d.seat_id
      AND es.status   = 'held';

    UPDATE seatrush.bookings
    SET status = 'expired'
    WHERE booking_id = v_rec.booking_id;

    v_released_count := v_released_count + 1;
  END LOOP;

  -- Also release any orphan held seats past expiry with no active booking_item
  UPDATE seatrush.event_seats es
  SET status     = 'available',
      held_by    = NULL,
      held_until = NULL
  WHERE (es.event_id, es.seat_id) IN (
    SELECT s.event_id, s.seat_id
    FROM seatrush.event_seats s
    WHERE s.status     = 'held'
      AND s.held_until <= v_now
      AND NOT EXISTS (
        SELECT 1
        FROM seatrush.booking_items bi
        WHERE bi.event_id  = s.event_id
          AND bi.seat_id   = s.seat_id
          AND bi.is_active = true
      )
    ORDER BY s.event_id ASC, s.seat_id ASC
    FOR UPDATE SKIP LOCKED
  );

  RETURN v_released_count;
END;
$$;
