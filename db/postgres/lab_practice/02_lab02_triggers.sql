-- Lab 2: Triggers (PostgreSQL translation). Dataset: employees, departments, projects, employee_audit, salary_history.
-- "Manual:" lines paraphrase the lab task (the Oracle manual text is not stored in this repo).
-- Oracle row triggers become a trigger FUNCTION (RETURNS trigger) plus CREATE TRIGGER ... EXECUTE FUNCTION.
-- :NEW / :OLD become NEW / OLD. Ends with ROLLBACK so it can be re-run.
\set ON_ERROR_STOP on
SET search_path TO lab_practice;
BEGIN;

-- Exercise 2.1
-- Manual: Write an audit trigger that logs every INSERT, UPDATE and DELETE on employees.
-- Explain: TG_OP tells the function which statement fired it; AFTER triggers see the final row.
CREATE FUNCTION fn_emp_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO employee_audit (emp_id, action, old_salary) VALUES (OLD.emp_id, TG_OP, OLD.salary);
    RETURN OLD;
  END IF;
  INSERT INTO employee_audit (emp_id, action, old_salary, new_salary)
  VALUES (NEW.emp_id, TG_OP, CASE WHEN TG_OP = 'UPDATE' THEN OLD.salary END, NEW.salary);
  RETURN NEW;
END $$;
CREATE TRIGGER trg_emp_audit AFTER INSERT OR UPDATE OR DELETE ON employees
FOR EACH ROW EXECUTE FUNCTION fn_emp_audit();
UPDATE employees SET salary = salary + 5000 WHERE emp_id = 10;
SELECT emp_id, action, old_salary, new_salary, changed_by FROM employee_audit;

-- Exercise 2.2
-- Manual: Write a validation trigger that rejects a salary below 30,000 or a raise of more than 50%.
-- Explain: A BEFORE trigger can RAISE EXCEPTION (Oracle RAISE_APPLICATION_ERROR) to stop the statement.
CREATE FUNCTION fn_salary_validate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.salary < 30000 THEN
    RAISE EXCEPTION 'Salary % is below the minimum of 30000', NEW.salary USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.salary > OLD.salary * 1.5 THEN
    RAISE EXCEPTION 'Raise for employee % exceeds 50%%', NEW.emp_id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_salary_validate BEFORE INSERT OR UPDATE OF salary ON employees
FOR EACH ROW EXECUTE FUNCTION fn_salary_validate();
DO $$
BEGIN
  UPDATE employees SET salary = salary * 2 WHERE emp_id = 11;
  RAISE EXCEPTION 'validation trigger did not fire';
EXCEPTION WHEN check_violation THEN
  RAISE NOTICE 'Rejected as expected: %', SQLERRM;
END $$;

-- Exercise 2.3
-- Manual: Keep a running employee count in departments using a trigger.
-- Explain: An AFTER INSERT/DELETE/UPDATE OF dept_id trigger keeps departments.emp_count in step.
CREATE FUNCTION fn_dept_counter() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    UPDATE departments SET emp_count = emp_count - 1 WHERE dept_id = OLD.dept_id;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    UPDATE departments SET emp_count = emp_count + 1 WHERE dept_id = NEW.dept_id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_dept_counter AFTER INSERT OR DELETE OR UPDATE OF dept_id ON employees
FOR EACH ROW EXECUTE FUNCTION fn_dept_counter();
INSERT INTO employees (first_name, last_name, email, job_title, salary, dept_id, manager_id)
VALUES ('Talha', 'Naveed', 'talha.naveed@lab.pk', 'Recruiter', 70000, 6, 6);
DO $$ BEGIN
  ASSERT (SELECT emp_count FROM departments WHERE dept_id = 6) = 4, 'counter trigger failed';
END $$;

-- Exercise 2.4
-- Manual: Record every salary change in salary_history.
-- Explain: The WHEN clause fires the trigger only if the salary really changed (IS DISTINCT FROM handles NULLs).
CREATE FUNCTION fn_salary_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO salary_history (emp_id, old_salary, new_salary) VALUES (NEW.emp_id, OLD.salary, NEW.salary);
  RETURN NULL;
END $$;
CREATE TRIGGER trg_salary_history AFTER UPDATE OF salary ON employees
FOR EACH ROW WHEN (OLD.salary IS DISTINCT FROM NEW.salary) EXECUTE FUNCTION fn_salary_history();
UPDATE employees SET salary = salary * 1.05 WHERE dept_id = 5;
SELECT * FROM salary_history ORDER BY history_id;

-- Exercise 2.5
-- Manual: Implement soft delete: deleting an employee marks the row as deleted instead of removing it.
-- Explain: A BEFORE DELETE trigger updates the row and returns NULL, which cancels the physical delete.
CREATE FUNCTION fn_soft_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE employees SET is_deleted = true, deleted_at = now() WHERE emp_id = OLD.emp_id;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_soft_delete BEFORE DELETE ON employees
FOR EACH ROW EXECUTE FUNCTION fn_soft_delete();
DELETE FROM employees WHERE emp_id = 28;
SELECT emp_id, is_deleted, deleted_at IS NOT NULL AS has_deleted_at FROM employees WHERE emp_id = 28;

-- Exercise 2.6
-- Manual: Prevent the total project budget of a department from exceeding the department budget.
-- Explain: The trigger sums the other projects plus the new one and raises an error if over budget.
CREATE FUNCTION fn_budget_control() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE used NUMERIC; cap NUMERIC;
BEGIN
  SELECT budget INTO cap FROM departments WHERE dept_id = NEW.dept_id;
  SELECT COALESCE(sum(budget), 0) INTO used FROM projects
  WHERE dept_id = NEW.dept_id AND project_id IS DISTINCT FROM NEW.project_id;
  IF used + NEW.budget > cap THEN
    RAISE EXCEPTION 'Department % budget exceeded (% + % > %)', NEW.dept_id, used, NEW.budget, cap;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_budget_control BEFORE INSERT OR UPDATE OF budget, dept_id ON projects
FOR EACH ROW EXECUTE FUNCTION fn_budget_control();
DO $$
BEGIN
  INSERT INTO projects (project_name, dept_id, budget, start_date) VALUES ('Too Big', 5, 999999, CURRENT_DATE);
  RAISE EXCEPTION 'budget trigger did not fire';
EXCEPTION WHEN raise_exception THEN
  IF SQLERRM LIKE 'budget trigger%' THEN RAISE; END IF;
  RAISE NOTICE 'Rejected as expected: %', SQLERRM;
END $$;

-- Exercise 2.7
-- Manual: List the triggers on your tables and disable / enable one (Oracle USER_TRIGGERS, ALTER TRIGGER ... DISABLE).
-- Explain: information_schema.triggers lists them; ALTER TABLE ... DISABLE/ENABLE TRIGGER toggles one.
SELECT trigger_name, event_manipulation, action_timing, event_object_table
FROM information_schema.triggers WHERE trigger_schema = 'lab_practice' ORDER BY trigger_name;
ALTER TABLE employees DISABLE TRIGGER trg_emp_audit;
ALTER TABLE employees ENABLE TRIGGER trg_emp_audit;

ROLLBACK;
