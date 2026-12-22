# Lab Mapping: SeatRush

> Status: Draft v0.1. Maps each of the 13 course labs to the project and to practice datasets. The lab manuals are written for **Oracle**; the project runs **PostgreSQL**, so each SQL lab needs a translated, tested version (`db/postgres/lab_practice/`). Query files are planned, not yet written.

## Lab to project map
| Lab | Topic (as in the manual) | Project feature | Practice dataset (`lab_practice`) |
|---|---|---|---|
| 1 | Views (simple, complex, aggregated, updatable, check option, hierarchical, materialized) | `v_event_revenue`, `v_staff_directory`, `v_org_hierarchy`, `mv_daily_sales` | `employees`, `departments`, `projects` |
| 2 | Triggers (audit, validation, counters, history, soft delete, budget control) | `fn_audit`, `fn_salary_validate`, `fn_salary_history`, `fn_event_sold_out` | `employees`, `departments`, `employee_audit`, `salary_history` |
| 3 | Indexing (B-tree, composite, function-based, unique, bitmap, monitoring) | Indexes on `event_seats`, `bookings`, `LOWER(email)`; before/after plans | `employees` (20–30+ rows, scalable to 100k) |
| 4 | Query optimization (plans, rewriting, joins, materialized views, partitioning) | `mv_daily_sales`, partitioned `audit_log`, report queries over 50k bookings | `customers`, `orders`, `order_items`, `products` (large) |
| 5 | Stored procedures (IN/OUT/IN OUT, data dictionary) | `book_seats`, `confirm_booking`, `cancel_booking`, `release_expired_holds` | `employees` |
| 6 | Integrity, security, administration (users, roles, GRANT/REVOKE) | `seatrush_*` roles, analyst view-only access | `students`, `employees` |
| 7 | MongoDB intro, Atlas, first collection | Replica set / Atlas setup, `seatrush` database | `students` |
| 8 | CRUD in MongoDB | Catalog and review CRUD | `students` |
| 9 | Data modeling (embed, reference, hybrid, indexes) | `reviews.replies[]` embedded; catalog references PG IDs | `posts`, `categories`, `products`, `authors`, `books`, `members` |
| 10 | Aggregation (`$match`, `$group`, `$unwind`, `$lookup`, `$facet`) | Rating averages, activity funnels, faceted search | `orders`, `products` |
| 11 | MongoDB indexing and `explain()` | Indexes on catalog, reviews, 500k activity logs | `employees`, `departments`, `projects` (10k+ employees) |
| 12 | MongoDB with Node.js driver | `src/db/mongo.js`, catalog and review services | `students` |
| 13 | Final e-commerce backend (schema, indexes, text search, transactions) | Booking flow, text and geo search, transactions | `users`, `products`, `orders`, `categories`, `reviews` |

## What the examiner might ask, and where the answer lives
- "Create a view like Lab 1": project views or `lab_practice` equivalents.
- "Show a trigger audit": update a `staff` salary and show `audit_log` and `salary_history`.
- "Show index impact": `EXPLAIN (ANALYZE, BUFFERS)` on `bookings` or `orders` before and after.
- "Write a procedure with OUT parameters": `lab_practice` examples plus project functions.
- "Grant and revoke": `seatrush_analyst` demo, plus `ali`-style user from Lab 6.
- "Aggregate in MongoDB": rating averages (`$group` + `$lookup`), `$facet`.
- "Explain a MongoDB query": `explain("executionStats")` on `activity_logs`.

## Oracle to PostgreSQL cheat sheet
| Oracle (in the manuals) | PostgreSQL |
|---|---|
| `NUMBER`, `NUMBER(10,2)` | `INTEGER`/`NUMERIC`, `NUMERIC(10,2)` |
| `VARCHAR2(n)` | `VARCHAR(n)` or `TEXT` |
| `CREATE SEQUENCE` + `seq.NEXTVAL` | `GENERATED ALWAYS AS IDENTITY`, or `CREATE SEQUENCE` + `nextval('seq')` |
| `SYSDATE` | `now()` / `CURRENT_DATE` |
| `TO_DATE('2024-01-01','YYYY-MM-DD')` | `DATE '2024-01-01'` or `TO_DATE(...)` (also exists) |
| `DUAL` | Not needed: `SELECT now();` |
| PL/SQL block `BEGIN ... END;` | `DO $$ BEGIN ... END $$;` |
| `CREATE PROCEDURE ... IS` | `CREATE PROCEDURE ... LANGUAGE plpgsql AS $$ ... $$;` called with `CALL` |
| `OUT` / `IN OUT` parameters | `OUT` / `INOUT` parameters (procedures support them) |
| `DBMS_OUTPUT.PUT_LINE` | `RAISE NOTICE '...'` |
| `EXCEPTION WHEN NO_DATA_FOUND` | `SELECT ... INTO STRICT` and `EXCEPTION WHEN no_data_found` |
| `CREATE TRIGGER ... BEGIN ... END;` | Trigger **function** (`RETURNS trigger`) + `CREATE TRIGGER ... EXECUTE FUNCTION` |
| `:NEW`, `:OLD` | `NEW`, `OLD` |
| `INSTEAD OF` view triggers | Supported on views (`INSTEAD OF`) |
| `CREATE MATERIALIZED VIEW ... REFRESH ...` | `CREATE MATERIALIZED VIEW ... AS ...;` then `REFRESH MATERIALIZED VIEW [CONCURRENTLY]` (no automatic refresh) |
| Bitmap index | Not available as a user-created index; B-tree, GIN, GiST, BRIN instead (bitmap scans exist in plans) |
| Function-based index | Expression index: `CREATE INDEX ... ON t (LOWER(col))` |
| `SET AUTOTRACE ON EXPLAIN` | `EXPLAIN (ANALYZE, BUFFERS) ...` |
| Optimizer hints `/*+ ... */` | No hints; use planner settings (`SET enable_seqscan = off`) for demos only |
| `USER_INDEXES`, `USER_TRIGGERS`, `USER_SOURCE` | `pg_indexes`, `pg_trigger` / `information_schema.triggers`, `pg_proc` / `\sf name` |
| `DBA_USERS`, `CREATE USER x IDENTIFIED BY p` | `pg_roles`, `CREATE ROLE x LOGIN PASSWORD 'p'` |
| `GRANT CREATE SESSION` | `LOGIN` attribute on the role / `GRANT CONNECT ON DATABASE` |
| `ALTER USER ... ACCOUNT LOCK` | `ALTER ROLE x NOLOGIN` |
| `START WITH ... CONNECT BY` | Recursive CTE: `WITH RECURSIVE` |
| Partition `VALUES LESS THAN` | `PARTITION BY RANGE (col)`; child `FOR VALUES FROM (...) TO (...)` |
| `ROWNUM <= n` | `LIMIT n` |
| `NVL(a,b)` | `COALESCE(a,b)` |
| `||` concatenation | Same |

## Practice file plan
- `db/postgres/lab_practice/01_setup.sql` creates the schema and lab tables with seed data; `02_labN_*.sql` per lab with solved exercises.
- `db/mongo/lab_practice/01_seed.js` loads the lab collections; `02_labN_*.js` per lab with solved exercises.
- Each solved exercise lists the original manual wording, the query, and one line on what to say when asked.
