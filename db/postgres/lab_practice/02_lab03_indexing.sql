-- Lab 3: Indexing (PostgreSQL translation). Dataset: employees, scaled to 100k rows in employees_large.
-- "Manual:" lines paraphrase the lab task (the Oracle manual text is not stored in this repo).
-- SET AUTOTRACE ON EXPLAIN becomes EXPLAIN (ANALYZE, BUFFERS). Ends with ROLLBACK so it can be re-run.
\set ON_ERROR_STOP on
SET search_path TO lab_practice;
BEGIN;

-- Exercise 3.1
-- Manual: Load a large copy of the employees table (100,000 rows) to see index effects.
-- Explain: generate_series builds test rows quickly; ANALYZE refreshes planner statistics.
CREATE TABLE employees_large AS
SELECT g AS emp_id,
       (ARRAY['Ali', 'Sara', 'Omar', 'Hina', 'Bilal', 'Zara', 'Usman', 'Amna'])[1 + g % 8] AS first_name,
       'Name' || (g % 5000) AS last_name,
       'User' || g || '@Lab.PK' AS email,
       1 + g % 8 AS dept_id,
       (30000 + (g * 37) % 400000)::numeric(10, 2) AS salary,
       DATE '2010-01-01' + g % 5000 AS hire_date,
       (ARRAY['active', 'active', 'active', 'on_leave', 'resigned'])[1 + g % 5] AS status
FROM generate_series(1, 100000) g;
ANALYZE employees_large;

-- Exercise 3.2
-- Manual: Show the execution plan for a search by last name before and after creating a B-tree index.
-- Explain: Without an index the plan is a Seq Scan; after CREATE INDEX it becomes an Index/Bitmap scan.
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM employees_large WHERE last_name = 'Name123';
CREATE INDEX idx_emp_large_last_name ON employees_large (last_name);
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM employees_large WHERE last_name = 'Name123';

-- Exercise 3.3
-- Manual: Create a composite index on department and salary and query using both columns.
-- Explain: A composite index serves filters on its leading column(s); column order matters.
CREATE INDEX idx_emp_large_dept_salary ON employees_large (dept_id, salary);
EXPLAIN SELECT emp_id FROM employees_large WHERE dept_id = 3 AND salary > 400000;

-- Exercise 3.4
-- Manual: Create a function-based index for case-insensitive email search.
-- Explain: Oracle function-based index = PostgreSQL expression index; the query must use the same expression.
CREATE INDEX idx_emp_large_lower_email ON employees_large (LOWER(email));
EXPLAIN SELECT * FROM employees_large WHERE LOWER(email) = 'user500@lab.pk';

-- Exercise 3.5
-- Manual: Create a unique index and show that duplicates are rejected.
-- Explain: A unique index enforces uniqueness; a duplicate raises unique_violation.
CREATE UNIQUE INDEX idx_emp_large_emp_id ON employees_large (emp_id);
DO $$
BEGIN
  INSERT INTO employees_large (emp_id, first_name, last_name, email, dept_id, salary, hire_date, status)
  VALUES (1, 'Dup', 'Row', 'dup@lab.pk', 1, 50000, CURRENT_DATE, 'active');
  RAISE EXCEPTION 'unique index did not fire';
EXCEPTION WHEN unique_violation THEN
  RAISE NOTICE 'Rejected as expected: duplicate emp_id';
END $$;

-- Exercise 3.6
-- Manual: Create a bitmap index on a low-cardinality column (status).
-- Explain: PostgreSQL has no user-created bitmap index; a B-tree (or partial index) plus a Bitmap Heap Scan plays that role.
CREATE INDEX idx_emp_large_status ON employees_large (status);
EXPLAIN SELECT count(*) FROM employees_large WHERE status = 'on_leave' OR status = 'resigned';
CREATE INDEX idx_emp_large_on_leave ON employees_large (dept_id) WHERE status = 'on_leave';
EXPLAIN SELECT count(*) FROM employees_large WHERE status = 'on_leave' AND dept_id = 4;

-- Exercise 3.7
-- Manual: Show that a function applied to an indexed column prevents index use.
-- Explain: UPPER(last_name) does not match the plain last_name index, so the planner falls back to a Seq Scan.
EXPLAIN SELECT * FROM employees_large WHERE UPPER(last_name) = 'NAME123';

-- Exercise 3.8
-- Manual: Monitor indexes: list them, their size and how often they are used (Oracle USER_INDEXES, V$OBJECT_USAGE).
-- Explain: pg_indexes lists definitions; pg_stat_user_indexes counts scans; pg_relation_size gives size.
SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'lab_practice' AND tablename = 'employees_large';
SELECT s.indexrelname, s.idx_scan, pg_size_pretty(pg_relation_size(s.indexrelid)) AS size
FROM pg_stat_user_indexes s WHERE s.schemaname = 'lab_practice' AND s.relname = 'employees_large';

-- Exercise 3.9
-- Manual: Rebuild and drop an index (Oracle ALTER INDEX ... REBUILD).
-- Explain: REINDEX rebuilds an index; DROP INDEX removes it.
REINDEX INDEX idx_emp_large_status;
DROP INDEX idx_emp_large_on_leave;

ROLLBACK;
