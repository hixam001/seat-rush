-- Lab 5: Stored procedures (PostgreSQL translation). Dataset: employees, departments.
-- "Manual:" lines paraphrase the lab task (the Oracle manual text is not stored in this repo).
-- CREATE PROCEDURE ... IS BEGIN ... END becomes LANGUAGE plpgsql AS $$ ... $$; call with CALL.
-- DBMS_OUTPUT.PUT_LINE becomes RAISE NOTICE. Ends with ROLLBACK so it can be re-run.
\set ON_ERROR_STOP on
SET search_path TO lab_practice;
BEGIN;

-- Exercise 5.1
-- Manual: Write an anonymous PL/SQL block that prints the number of employees.
-- Explain: An Oracle anonymous block becomes DO $$ ... $$ in PostgreSQL.
DO $$
DECLARE n INT;
BEGIN
  SELECT count(*) INTO n FROM employees;
  RAISE NOTICE 'There are % employees', n;
END $$;

-- Exercise 5.2
-- Manual: Create a procedure with IN parameters that raises an employee's salary by a percentage.
-- Explain: IN parameters are the default; the procedure updates the row and checks it existed.
CREATE PROCEDURE raise_salary(IN p_emp_id INT, IN p_pct NUMERIC)
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE employees SET salary = round(salary * (1 + p_pct / 100), 2) WHERE emp_id = p_emp_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Employee % not found', p_emp_id;
  END IF;
END $$;
CALL raise_salary(12, 10);
SELECT emp_id, salary FROM employees WHERE emp_id = 12;

-- Exercise 5.3
-- Manual: Create a procedure with OUT parameters that returns an employee's name and salary.
-- Explain: Procedures support OUT parameters (PostgreSQL 14+); pass NULL for them in CALL and they come back as a row.
CREATE PROCEDURE get_emp_details(IN p_emp_id INT, OUT p_name TEXT, OUT p_salary NUMERIC)
LANGUAGE plpgsql AS $$
BEGIN
  SELECT first_name || ' ' || last_name, salary INTO STRICT p_name, p_salary
  FROM employees WHERE emp_id = p_emp_id;
END $$;
CALL get_emp_details(2, NULL, NULL);

-- Exercise 5.4
-- Manual: Create a procedure with an IN OUT parameter that applies a bonus to a given amount.
-- Explain: Oracle IN OUT is INOUT in PostgreSQL; the value goes in and the changed value comes back.
CREATE PROCEDURE add_bonus(INOUT p_amount NUMERIC, IN p_bonus_pct NUMERIC DEFAULT 10)
LANGUAGE plpgsql AS $$
BEGIN
  p_amount := p_amount * (1 + p_bonus_pct / 100);
END $$;
CALL add_bonus(100000);
DO $$
DECLARE amt NUMERIC := 50000;
BEGIN
  CALL add_bonus(amt, 20);
  ASSERT amt = 60000, 'INOUT did not return the new value';
  RAISE NOTICE 'Amount after bonus: %', amt;
END $$;

-- Exercise 5.5
-- Manual: Handle the NO_DATA_FOUND exception when the employee does not exist.
-- Explain: SELECT ... INTO STRICT raises no_data_found, caught by EXCEPTION WHEN no_data_found.
CREATE PROCEDURE show_employee(IN p_emp_id INT)
LANGUAGE plpgsql AS $$
DECLARE v_name TEXT;
BEGIN
  SELECT first_name || ' ' || last_name INTO STRICT v_name FROM employees WHERE emp_id = p_emp_id;
  RAISE NOTICE 'Employee %: %', p_emp_id, v_name;
EXCEPTION WHEN no_data_found THEN
  RAISE NOTICE 'No employee with id %', p_emp_id;
END $$;
CALL show_employee(1);
CALL show_employee(9999);

-- Exercise 5.6
-- Manual: Use a cursor loop to give every employee in a department a fixed bonus and report how many were updated.
-- Explain: FOR rec IN SELECT ... LOOP is the implicit cursor loop; the count comes back through OUT.
CREATE PROCEDURE dept_bonus(IN p_dept_id INT, IN p_amount NUMERIC, OUT p_updated INT)
LANGUAGE plpgsql AS $$
DECLARE rec RECORD;
BEGIN
  p_updated := 0;
  FOR rec IN SELECT emp_id FROM employees WHERE dept_id = p_dept_id AND NOT is_deleted LOOP
    UPDATE employees SET salary = salary + p_amount WHERE emp_id = rec.emp_id;
    p_updated := p_updated + 1;
  END LOOP;
END $$;
CALL dept_bonus(7, 5000, NULL);

-- Exercise 5.7
-- Manual: Write a stored function that returns the headcount of a department and use it in a SELECT.
-- Explain: Functions return a value and can be used inside SQL; procedures cannot.
CREATE FUNCTION dept_headcount(p_dept_id INT) RETURNS INT LANGUAGE sql STABLE AS $$
  SELECT count(*)::int FROM employees WHERE dept_id = p_dept_id AND NOT is_deleted
$$;
SELECT dept_name, dept_headcount(dept_id) AS headcount FROM departments ORDER BY dept_id;

-- Exercise 5.8
-- Manual: Query the data dictionary for your procedures and view their source (Oracle USER_PROCEDURES, USER_SOURCE).
-- Explain: pg_proc (prokind 'p' = procedure, 'f' = function) and pg_get_functiondef show the code.
SELECT p.proname, p.prokind, pg_get_function_arguments(p.oid) AS args
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'lab_practice' ORDER BY p.proname;
SELECT pg_get_functiondef('lab_practice.raise_salary(int, numeric)'::regprocedure);

-- Exercise 5.9
-- Manual: Drop a procedure.
-- Explain: Overloads are allowed, so give the argument types when dropping.
DROP PROCEDURE show_employee(INT);

ROLLBACK;
