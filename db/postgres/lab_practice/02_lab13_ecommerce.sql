-- Lab 13: Final e-commerce backend (schema, indexes, text search, transactions). PostgreSQL counterpart.
-- The MongoDB solution is db/mongo/lab_practice/02_lab13_ecommerce.js. Dataset: customers, products, orders, order_items.
-- "Manual:" lines paraphrase the lab task (the manual text is not stored in this repo). Ends with ROLLBACK.
\set ON_ERROR_STOP on
SET search_path TO lab_practice;
BEGIN;

-- Exercise 13.1
-- Manual: Add a product reviews collection with a rating between 1 and 5, one review per customer per product.
-- Explain: CHECK and UNIQUE constraints enforce the rules that MongoDB would put in a $jsonSchema validator.
CREATE TABLE reviews (
  review_id   INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id  INT NOT NULL REFERENCES products,
  customer_id INT NOT NULL REFERENCES customers,
  rating      INT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment     TEXT,
  UNIQUE (product_id, customer_id)
);
INSERT INTO reviews (product_id, customer_id, rating, comment)
SELECT 1 + g % 200, 1 + g, 1 + g % 5, 'Review ' || g FROM generate_series(1, 2000) g;

-- Exercise 13.2
-- Manual: Show each product's average rating and number of reviews, best rated first.
-- Explain: GROUP BY over reviews joined to products, like $group + $lookup.
SELECT p.name, round(avg(r.rating), 2) AS avg_rating, count(*) AS reviews
FROM reviews r JOIN products p ON p.product_id = r.product_id
GROUP BY p.product_id, p.name ORDER BY avg_rating DESC, reviews DESC LIMIT 5;

-- Exercise 13.3
-- Manual: Add a text index on product name and category and search for "laptop".
-- Explain: A GIN index on a tsvector is PostgreSQL full-text search; ts_rank orders by relevance like textScore.
CREATE INDEX idx_products_fts ON products USING GIN (to_tsvector('english', name || ' ' || category));
SELECT name, ts_rank(to_tsvector('english', name || ' ' || category), q) AS score
FROM products, plainto_tsquery('english', 'laptop') q
WHERE to_tsvector('english', name || ' ' || category) @@ q
ORDER BY score DESC LIMIT 5;

-- Exercise 13.4
-- Manual: Place an order in a transaction: check stock, decrement it and insert the order and its item; roll back on failure.
-- Explain: SELECT ... FOR UPDATE locks the product row so two buyers cannot oversell; any error undoes every step.
DO $$
DECLARE v_stock INT; v_price NUMERIC; v_order INT;
BEGIN
  SELECT stock, price INTO STRICT v_stock, v_price FROM products WHERE product_id = 5 FOR UPDATE;
  IF v_stock < 2 THEN
    RAISE EXCEPTION 'Not enough stock';
  END IF;
  UPDATE products SET stock = stock - 2 WHERE product_id = 5;
  INSERT INTO orders (customer_id, order_date, status, total_amount)
  VALUES (1, CURRENT_DATE, 'pending', 2 * v_price) RETURNING order_id INTO v_order;
  INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES (v_order, 5, 2, v_price);
  RAISE NOTICE 'Order % placed', v_order;
END $$;

-- Exercise 13.5
-- Manual: Show that an order for more than the available stock is rejected and nothing is changed.
-- Explain: The exception aborts the block, so its UPDATE and INSERT are rolled back together.
DO $$
DECLARE before_orders BIGINT := (SELECT count(*) FROM orders);
BEGIN
  BEGIN
    UPDATE products SET stock = stock - 100000 WHERE product_id = 6;
    INSERT INTO orders (customer_id, order_date, status) VALUES (1, CURRENT_DATE, 'pending');
  EXCEPTION WHEN check_violation THEN
    RAISE NOTICE 'Order rejected: stock cannot go negative';
  END;
  ASSERT (SELECT count(*) FROM orders) = before_orders, 'failed order left data behind';
END $$;

ROLLBACK;
