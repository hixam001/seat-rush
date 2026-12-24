# Lab Mapping: SeatRush

> Status: v0.2. Maps each of the 13 course labs to the project and to practice datasets. The lab manuals are written for **Oracle**; the project runs **PostgreSQL**, so each SQL lab has a translated, tested version in `db/postgres/lab_practice/`. Query files for PostgreSQL Labs 1-13 and MongoDB Labs 7-13 are written and checked by `npm run lab:verify:postgres` and `npm run lab:verify:mongo`.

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

## Oracle to PostgreSQL translations used in the solved files
| Oracle (manual) | PostgreSQL (as written) | File |
|---|---|---|
| `NUMBER`, `VARCHAR2`, sequences | `INTEGER`/`NUMERIC`, `VARCHAR`, `GENERATED ... AS IDENTITY` | `01_setup.sql` |
| Outer join `(+)` | `LEFT JOIN` | `02_lab01_views.sql` |
| `START WITH ... CONNECT BY PRIOR` | `WITH RECURSIVE` | `02_lab01_views.sql`, `02_lab09_modeling.sql` |
| `NVL(a,b)` | `COALESCE(a,b)` | `02_lab01_views.sql`, `02_lab02_triggers.sql` |
| `USER_VIEWS`, `USER_MVIEWS` | `information_schema.views`, `pg_matviews` | `02_lab01_views.sql` |
| Materialized view refresh options | `CREATE MATERIALIZED VIEW` + `REFRESH MATERIALIZED VIEW` | `02_lab01_views.sql`, `02_lab04_optimization.sql` |
| Row trigger body, `:NEW`/`:OLD` | Trigger function (`RETURNS trigger`) + `CREATE TRIGGER ... EXECUTE FUNCTION`, `NEW`/`OLD` | `02_lab02_triggers.sql` |
| `RAISE_APPLICATION_ERROR` | `RAISE EXCEPTION ... USING ERRCODE` | `02_lab02_triggers.sql` |
| `USER_TRIGGERS`, `ALTER TRIGGER ... DISABLE` | `information_schema.triggers`, `ALTER TABLE ... DISABLE/ENABLE TRIGGER` | `02_lab02_triggers.sql` |
| `SET AUTOTRACE ON EXPLAIN` | `EXPLAIN (ANALYZE, BUFFERS)` | `02_lab03_indexing.sql`, `02_lab04_optimization.sql` |
| Function-based index | Expression index `ON t (LOWER(col))` | `02_lab03_indexing.sql` |
| Bitmap index on low-cardinality column | B-tree / partial index (`... WHERE status = 'on_leave'`); bitmap scans appear in plans | `02_lab03_indexing.sql` |
| `USER_INDEXES`, `V$OBJECT_USAGE` | `pg_indexes`, `pg_stat_user_indexes`, `pg_relation_size` | `02_lab03_indexing.sql` |
| `ALTER INDEX ... REBUILD` | `REINDEX INDEX` | `02_lab03_indexing.sql` |
| `EXPLAIN PLAN` / `DBMS_XPLAN` | `EXPLAIN [ANALYZE]` | `02_lab04_optimization.sql` |
| Optimizer hints `/*+ ... */` | `SET LOCAL enable_seqscan / enable_* = off` (demo only) | `02_lab04_optimization.sql` |
| `PARTITION BY RANGE ... VALUES LESS THAN` | `PARTITION BY RANGE`, children `FOR VALUES FROM ... TO ...` | `02_lab04_optimization.sql` |
| `ROWNUM <= n` | `LIMIT n` | `02_lab04_optimization.sql`, `02_lab08_crud.sql`, `02_lab10_aggregation.sql`, `02_lab13_ecommerce.sql` |
| Anonymous PL/SQL block | `DO $$ ... $$` | `02_lab05_procedures.sql` |
| `IN OUT` parameter | `INOUT` parameter | `02_lab05_procedures.sql` |
| `DBMS_OUTPUT.PUT_LINE` | `RAISE NOTICE` | `02_lab01`, `02_lab02`, `02_lab03`, `02_lab05`, `02_lab06`, `02_lab13` |
| `SELECT ... INTO` + `NO_DATA_FOUND` | `SELECT ... INTO STRICT` + `EXCEPTION WHEN no_data_found` | `02_lab05_procedures.sql` |
| `USER_PROCEDURES`, `USER_SOURCE` | `pg_proc`, `pg_get_functiondef` | `02_lab05_procedures.sql` |
| `CREATE USER x IDENTIFIED BY p`, `GRANT CREATE SESSION` | `CREATE ROLE x LOGIN PASSWORD 'p'` | `02_lab06_security.sql` |
| `ALTER USER ... ACCOUNT LOCK`, `DBA_USERS` | `ALTER ROLE ... NOLOGIN`, `pg_roles` | `02_lab06_security.sql` |
| `ALTER TABLE ... DISABLE / ENABLE CONSTRAINT` | `ADD CONSTRAINT ... NOT VALID`, then `VALIDATE CONSTRAINT` | `02_lab06_security.sql` |

## Practice files
- PostgreSQL (`db/postgres/lab_practice/`): `01_setup.sql` creates the schema, lab tables and seed data; solved labs are `02_lab01_views.sql`, `02_lab02_triggers.sql`, `02_lab03_indexing.sql`, `02_lab04_optimization.sql`, `02_lab05_procedures.sql`, `02_lab06_security.sql`, `02_lab07_intro.sql`, `02_lab08_crud.sql`, `02_lab09_modeling.sql`, `02_lab10_aggregation.sql`, `02_lab11_indexing.sql`, `02_lab12_driver.sql`, `02_lab13_ecommerce.sql`.
- MongoDB (`db/mongo/lab_practice/`): `01_seed.mongosh.js` (mongosh, `npm run lab:seed:mongo`) loads the lab collections the solved files expect; `01_seed.js` is the Node seeder used by `npm run db:mongo` (`db/mongo/setup.js`) and writes a different dataset to the same database, so re-run `npm run lab:seed:mongo` before `npm run lab:verify:mongo`; solved labs are `02_lab07_intro.js`, `02_lab08_crud.js`, `02_lab09_modeling.js`, `02_lab10_aggregation.js`, `02_lab11_indexing.js`, `02_lab12_node_driver.js` (run with `node`), `02_lab13_ecommerce.js`.
- Each solved exercise has a `Manual:` line (the lab task), the query, and an `Explain:` line (what to say when asked).
- Exercise 13.5 (transaction) needs a replica set; on a standalone server it prints a skip note. Run it against Atlas or a single-node replica set (`mongod --replSet rs0` + `rs.initiate()`).
- Commands: `npm run lab:seed:postgres`, `npm run lab:seed:mongo`, `npm run lab:verify:postgres`, `npm run lab:verify:mongo`.
