-- Lab 4: Query optimization (PostgreSQL translation). Dataset: customers (5k), orders (50k), order_items, products.
-- "Manual:" lines paraphrase the lab task (the Oracle manual text is not stored in this repo).
-- Oracle hints /*+ ... */ have no equivalent; planner settings (SET LOCAL enable_*) are used for demos only.
-- Ends with ROLLBACK so it can be re-run.
\set ON_ERROR_STOP on
SET search_path TO lab_practice;
BEGIN;

-- Exercise 4.1
-- Manual: Display the execution plan of a query joining customers and orders (Oracle EXPLAIN PLAN / DBMS_XPLAN).
-- Explain: EXPLAIN ANALYZE runs the query and shows the real plan, row counts and timing.
EXPLAIN (ANALYZE, BUFFERS)
SELECT c.city, count(*) AS orders, sum(o.total_amount) AS revenue
FROM customers c JOIN orders o ON o.customer_id = c.customer_id
WHERE o.status = 'delivered'
GROUP BY c.city;

-- Exercise 4.2
-- Manual: Add indexes on the foreign-key columns and compare the plan for one customer's orders.
-- Explain: PostgreSQL does not index foreign keys automatically; indexing orders.customer_id avoids a Seq Scan.
EXPLAIN SELECT * FROM orders WHERE customer_id = 42;
CREATE INDEX idx_orders_customer ON orders (customer_id);
CREATE INDEX idx_order_items_order ON order_items (order_id);
CREATE INDEX idx_orders_date ON orders (order_date);
ANALYZE orders;
ANALYZE order_items;
EXPLAIN SELECT * FROM orders WHERE customer_id = 42;

-- Exercise 4.3
-- Manual: Rewrite a query that applies a function to a date column so it can use an index.
-- Explain: EXTRACT(YEAR FROM order_date) hides the column from the index; a date range is sargable.
EXPLAIN SELECT count(*) FROM orders WHERE EXTRACT(YEAR FROM order_date) = 2024 AND EXTRACT(MONTH FROM order_date) = 3;
EXPLAIN SELECT count(*) FROM orders WHERE order_date >= DATE '2024-03-01' AND order_date < DATE '2024-04-01';

-- Exercise 4.4
-- Manual: Rewrite a correlated subquery as a join with GROUP BY.
-- Explain: The join version computes each customer's total once instead of once per outer row.
EXPLAIN SELECT c.customer_id, c.name,
       (SELECT sum(o.total_amount) FROM orders o WHERE o.customer_id = c.customer_id) AS spent
FROM customers c WHERE c.city = 'Lahore';
EXPLAIN SELECT c.customer_id, c.name, sum(o.total_amount) AS spent
FROM customers c LEFT JOIN orders o ON o.customer_id = c.customer_id
WHERE c.city = 'Lahore'
GROUP BY c.customer_id, c.name;

-- Exercise 4.5
-- Manual: Compare IN and EXISTS for customers who placed a cancelled order.
-- Explain: Both become a semi-join in PostgreSQL; NOT IN is the risky one because of NULLs, prefer NOT EXISTS.
SELECT count(*) FROM customers c WHERE c.customer_id IN (SELECT customer_id FROM orders WHERE status = 'cancelled');
SELECT count(*) FROM customers c WHERE EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.customer_id AND o.status = 'cancelled');
SELECT count(*) FROM customers c WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.customer_id);

-- Exercise 4.6
-- Manual: Show the different join methods (nested loop, hash join, merge join) for the same query.
-- Explain: Turning planner options off for one transaction (SET LOCAL) forces another join method for comparison.
EXPLAIN SELECT p.category, sum(oi.quantity) FROM order_items oi JOIN products p ON p.product_id = oi.product_id GROUP BY p.category;
SET LOCAL enable_hashjoin = off;
EXPLAIN SELECT p.category, sum(oi.quantity) FROM order_items oi JOIN products p ON p.product_id = oi.product_id GROUP BY p.category;
SET LOCAL enable_mergejoin = off;
EXPLAIN SELECT p.category, sum(oi.quantity) FROM order_items oi JOIN products p ON p.product_id = oi.product_id GROUP BY p.category;
RESET enable_hashjoin;
RESET enable_mergejoin;

-- Exercise 4.7
-- Manual: Create a materialized view of monthly sales to speed up a report.
-- Explain: The report reads a few precomputed rows instead of aggregating 50k orders each time.
CREATE MATERIALIZED VIEW mv_monthly_sales AS
SELECT date_trunc('month', order_date)::date AS month, count(*) AS orders, sum(total_amount) AS revenue
FROM orders WHERE status <> 'cancelled'
GROUP BY 1;
EXPLAIN ANALYZE SELECT * FROM mv_monthly_sales WHERE month >= DATE '2025-01-01';
REFRESH MATERIALIZED VIEW mv_monthly_sales;

-- Exercise 4.8
-- Manual: Range-partition the orders table by year (Oracle PARTITION BY RANGE ... VALUES LESS THAN).
-- Explain: Each child is FOR VALUES FROM ... TO ...; the plan shows partition pruning to one child.
CREATE TABLE orders_part (
  order_id INT NOT NULL, customer_id INT NOT NULL, order_date DATE NOT NULL,
  status VARCHAR(20) NOT NULL, total_amount NUMERIC(12, 2) NOT NULL
) PARTITION BY RANGE (order_date);
CREATE TABLE orders_2023 PARTITION OF orders_part FOR VALUES FROM ('2023-01-01') TO ('2024-01-01');
CREATE TABLE orders_2024 PARTITION OF orders_part FOR VALUES FROM ('2024-01-01') TO ('2025-01-01');
CREATE TABLE orders_2025 PARTITION OF orders_part FOR VALUES FROM ('2025-01-01') TO ('2026-01-01');
CREATE TABLE orders_default PARTITION OF orders_part DEFAULT;
INSERT INTO orders_part SELECT order_id, customer_id, order_date, status, total_amount FROM orders;
ANALYZE orders_part;
EXPLAIN SELECT sum(total_amount) FROM orders_part WHERE order_date BETWEEN DATE '2024-06-01' AND DATE '2024-06-30';
SELECT tableoid::regclass AS partition, count(*) FROM orders_part GROUP BY 1 ORDER BY 1;

-- Exercise 4.9
-- Manual: Return only the top 10 customers by revenue (Oracle ROWNUM <= 10).
-- Explain: ORDER BY ... LIMIT replaces ROWNUM, and the planner uses a top-N heapsort.
SELECT c.name, sum(o.total_amount) AS revenue
FROM customers c JOIN orders o ON o.customer_id = c.customer_id
GROUP BY c.customer_id, c.name
ORDER BY revenue DESC
LIMIT 10;

ROLLBACK;
