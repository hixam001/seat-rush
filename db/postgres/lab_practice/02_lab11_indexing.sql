-- Lab 11: Indexing and explain(). PostgreSQL counterpart of the MongoDB lab. Dataset: employees, departments, projects.
-- The MongoDB solution is db/mongo/lab_practice/02_lab11_indexing.js (10k employees).
-- "Manual:" lines paraphrase the lab task (the manual text is not stored in this repo). Ends with ROLLBACK.
\set ON_ERROR_STOP on
SET search_path TO lab_practice;
BEGIN;

CREATE TABLE emp_docs AS
SELECT g AS emp_id, 'Employee ' || g AS name, 1 + g % 8 AS dept_id, 40000 + (g * 53) % 300000 AS salary,
       jsonb_build_object('skills', jsonb_build_array((ARRAY['sql', 'node', 'java', 'python'])[1 + g % 4], 'git'),
                          'city', (ARRAY['Karachi', 'Lahore', 'Islamabad'])[1 + g % 3]) AS profile
FROM generate_series(1, 10000) g;
ANALYZE emp_docs;

-- Exercise 11.1
-- Manual: Run explain("executionStats") on a query by department before creating any index.
-- Explain: EXPLAIN ANALYZE shows a Seq Scan, the SQL name for COLLSCAN.
EXPLAIN ANALYZE SELECT * FROM emp_docs WHERE dept_id = 3;

-- Exercise 11.2
-- Manual: Create a single-field index and compare the plan.
-- Explain: After CREATE INDEX the plan uses the index (IXSCAN in MongoDB terms).
CREATE INDEX idx_emp_docs_dept ON emp_docs (dept_id);
ANALYZE emp_docs;
EXPLAIN ANALYZE SELECT * FROM emp_docs WHERE dept_id = 3 AND salary > 300000;

-- Exercise 11.3
-- Manual: Create a compound index and a covered query that is answered from the index alone.
-- Explain: An Index Only Scan is a covered query: every selected column is in the index (it needs a VACUUMed table, which cannot run inside this transaction).
CREATE INDEX idx_emp_docs_dept_salary ON emp_docs (dept_id, salary);
ANALYZE emp_docs;
EXPLAIN SELECT dept_id, salary FROM emp_docs WHERE dept_id = 3 AND salary > 300000;

-- Exercise 11.4
-- Manual: Index an array field (multikey index) and search by skill.
-- Explain: A GIN index on JSONB serves containment queries on arrays, like a multikey index.
CREATE INDEX idx_emp_docs_profile ON emp_docs USING GIN (profile jsonb_path_ops);
EXPLAIN SELECT count(*) FROM emp_docs WHERE profile @> '{"skills": ["python"]}';

-- Exercise 11.5
-- Manual: List, then drop, the indexes on the collection (getIndexes, dropIndex).
-- Explain: pg_indexes lists them; DROP INDEX removes one.
SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'lab_practice' AND tablename = 'emp_docs';
DROP INDEX idx_emp_docs_dept;

ROLLBACK;
