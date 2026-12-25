-- Lab 1: Views (PostgreSQL translation). Dataset: employees, departments, projects.
-- "Manual:" lines paraphrase the lab task (the Oracle manual text is not stored in this repo).
-- The file runs in one transaction and ends with ROLLBACK, so it can be re-run safely.
\set ON_ERROR_STOP on
SET search_path TO lab_practice;
BEGIN;

-- Exercise 1.1
-- Manual: Create a simple view showing the id, name and job of employees in the Engineering department.
-- Explain: A simple view is a stored SELECT on one table; querying it runs the SELECT each time.
CREATE VIEW v_engineering_staff AS
SELECT emp_id, first_name || ' ' || last_name AS full_name, job_title, salary
FROM employees WHERE dept_id = 2;
SELECT * FROM v_engineering_staff ORDER BY emp_id;

-- Exercise 1.2
-- Manual: Create a complex view joining employees with departments to show each employee's department and location.
-- Explain: A complex view hides a join; LEFT JOIN keeps employees with no department (Oracle (+) becomes LEFT JOIN).
CREATE VIEW v_staff_directory AS
SELECT e.emp_id, e.first_name, e.last_name, e.job_title, d.dept_name, d.location
FROM employees e LEFT JOIN departments d ON d.dept_id = e.dept_id;
SELECT * FROM v_staff_directory WHERE location = 'Karachi' ORDER BY last_name;

-- Exercise 1.3
-- Manual: Create an aggregated view with the number of employees, total and average salary per department.
-- Explain: Views with GROUP BY are read-only summaries; NVL becomes COALESCE.
CREATE VIEW v_dept_salary_stats AS
SELECT d.dept_name, count(e.emp_id) AS headcount,
       COALESCE(sum(e.salary), 0) AS total_salary, round(avg(e.salary), 2) AS avg_salary
FROM departments d LEFT JOIN employees e ON e.dept_id = d.dept_id
GROUP BY d.dept_name;
SELECT * FROM v_dept_salary_stats ORDER BY total_salary DESC;

-- Exercise 1.4
-- Manual: Create an updatable view and give a raise to an employee through the view.
-- Explain: A single-table view without aggregates or DISTINCT is automatically updatable in PostgreSQL.
UPDATE v_engineering_staff SET salary = salary * 1.10 WHERE emp_id = 13;
SELECT emp_id, salary FROM employees WHERE emp_id = 13;

-- Exercise 1.5
-- Manual: Create a view WITH CHECK OPTION so rows inserted through it must satisfy its WHERE clause.
-- Explain: CHECK OPTION rejects writes that would make the row disappear from the view (SQLSTATE 44000).
CREATE VIEW v_sales_team AS
SELECT emp_id, first_name, last_name, email, job_title, salary, dept_id
FROM employees WHERE dept_id = 3
WITH CHECK OPTION;
INSERT INTO v_sales_team (first_name, last_name, email, job_title, salary, dept_id)
VALUES ('Noman', 'Akram', 'noman.akram@lab.pk', 'Sales Executive', 95000, 3);
DO $$
BEGIN
  INSERT INTO v_sales_team (first_name, last_name, email, job_title, salary, dept_id)
  VALUES ('Wrong', 'Dept', 'wrong.dept@lab.pk', 'Clerk', 50000, 4);
  RAISE EXCEPTION 'check option did not fire';
EXCEPTION WHEN with_check_option_violation THEN
  RAISE NOTICE 'Rejected as expected: row is outside the view';
END $$;

-- Exercise 1.6
-- Manual: Show the organisation hierarchy starting from the CEO (Oracle START WITH ... CONNECT BY PRIOR).
-- Explain: CONNECT BY becomes WITH RECURSIVE; LEVEL is a depth counter we carry ourselves.
CREATE VIEW v_org_hierarchy AS
WITH RECURSIVE org AS (
  SELECT emp_id, manager_id, first_name || ' ' || last_name AS name, 1 AS level,
         (first_name || ' ' || last_name)::text AS path
  FROM employees WHERE manager_id IS NULL AND dept_id IS NOT NULL
  UNION ALL
  SELECT e.emp_id, e.manager_id, e.first_name || ' ' || e.last_name, o.level + 1,
         o.path || ' > ' || e.first_name || ' ' || e.last_name
  FROM employees e JOIN org o ON e.manager_id = o.emp_id
)
SELECT * FROM org;
SELECT repeat('  ', level - 1) || name AS org_chart, level FROM v_org_hierarchy ORDER BY path;

-- Exercise 1.7
-- Manual: Create a materialized view of project budget per department and refresh it after a change.
-- Explain: A materialized view stores the result; PostgreSQL has no ON COMMIT refresh, so call REFRESH.
CREATE MATERIALIZED VIEW mv_dept_project_budget AS
SELECT d.dept_id, d.dept_name, count(p.project_id) AS projects, COALESCE(sum(p.budget), 0) AS project_budget
FROM departments d LEFT JOIN projects p ON p.dept_id = d.dept_id
GROUP BY d.dept_id, d.dept_name;
CREATE UNIQUE INDEX ON mv_dept_project_budget (dept_id);
INSERT INTO projects (project_name, dept_id, budget, start_date) VALUES ('Lab Research', 8, 120000, CURRENT_DATE);
REFRESH MATERIALIZED VIEW CONCURRENTLY mv_dept_project_budget;
SELECT * FROM mv_dept_project_budget WHERE dept_id = 8;

-- Exercise 1.8
-- Manual: List the views you own from the data dictionary (Oracle USER_VIEWS / USER_MVIEWS).
-- Explain: information_schema.views and pg_matviews replace USER_VIEWS and USER_MVIEWS.
SELECT table_name AS view_name FROM information_schema.views WHERE table_schema = 'lab_practice';
SELECT matviewname FROM pg_matviews WHERE schemaname = 'lab_practice';

-- Exercise 1.9
-- Manual: Drop a view.
-- Explain: DROP VIEW removes only the definition; the base table data is untouched.
DROP VIEW v_sales_team;

ROLLBACK;
