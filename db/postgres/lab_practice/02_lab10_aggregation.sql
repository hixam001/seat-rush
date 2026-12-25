-- Lab 10: Aggregation ($match, $group, $unwind, $lookup, $facet). PostgreSQL counterpart.
-- The MongoDB solution is db/mongo/lab_practice/02_lab10_aggregation.js. Dataset: orders, order_items, products, customers.
-- "Manual:" lines paraphrase the lab task (the manual text is not stored in this repo). Read-only; ends with ROLLBACK.
\set ON_ERROR_STOP on
SET search_path TO lab_practice;
BEGIN;

-- Exercise 10.1
-- Manual: Count orders and total revenue per status ($group with $sum).
-- Explain: GROUP BY with count/sum is the $group stage.
SELECT status, count(*) AS orders, sum(total_amount) AS revenue FROM orders GROUP BY status ORDER BY revenue DESC;

-- Exercise 10.2
-- Manual: For delivered orders in 2024, find the average order value per month ($match then $group, $sort).
-- Explain: WHERE runs before grouping, just like putting $match first in the pipeline.
SELECT date_trunc('month', order_date)::date AS month, round(avg(total_amount), 2) AS avg_order
FROM orders WHERE status = 'delivered' AND order_date >= DATE '2024-01-01' AND order_date < DATE '2025-01-01'
GROUP BY 1 ORDER BY 1;

-- Exercise 10.3
-- Manual: Unwind order items and find the top 5 products by quantity sold, with product names ($unwind, $lookup, $limit).
-- Explain: order_items is already "unwound" (one row per item); the JOIN to products is the $lookup.
SELECT p.name, p.category, sum(oi.quantity) AS units
FROM order_items oi JOIN products p ON p.product_id = oi.product_id
GROUP BY p.product_id, p.name, p.category ORDER BY units DESC LIMIT 5;

-- Exercise 10.4
-- Manual: Unwind an array field: list each tag of each product ($unwind on an array).
-- Explain: unnest() turns one row with an array into one row per element.
SELECT name, unnest(string_to_array(lower(category) || ',' || split_part(name, ' ', 1), ',')) AS tag
FROM products WHERE product_id <= 3;

-- Exercise 10.5
-- Manual: Build a faceted summary: counts by category and by price bucket in one query ($facet, $bucket).
-- Explain: GROUPING SETS computes several groupings in one pass, like parallel $facet pipelines.
SELECT category,
       CASE WHEN price < 10000 THEN '0-10k' WHEN price < 50000 THEN '10k-50k' ELSE '50k+' END AS price_bucket,
       count(*) AS products
FROM products
GROUP BY GROUPING SETS ((category), (2))
ORDER BY category NULLS LAST, price_bucket;

-- Exercise 10.6
-- Manual: Add a computed field and filter on it after grouping ($addFields / $project, then $match).
-- Explain: HAVING filters groups after aggregation, like a $match placed after $group.
SELECT c.city, count(*) AS orders, round(avg(o.total_amount), 2) AS avg_value
FROM orders o JOIN customers c ON c.customer_id = o.customer_id
GROUP BY c.city HAVING count(*) > 5000 ORDER BY avg_value DESC;

ROLLBACK;
