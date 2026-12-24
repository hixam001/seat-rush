-- Lab 6: Integrity, security and administration (PostgreSQL translation). Dataset: students, employees.
-- "Manual:" lines paraphrase the lab task (the Oracle manual text is not stored in this repo).
-- Oracle users become roles with LOGIN. Needs a superuser (or CREATEROLE) connection.
-- The demo user is called lab_ali so it cannot clash with a real "ali". Ends with ROLLBACK, so no role is kept.
\set ON_ERROR_STOP on
SET search_path TO lab_practice;
BEGIN;

-- Exercise 6.1
-- Manual: Show that NOT NULL, UNIQUE, CHECK and FOREIGN KEY constraints reject bad data.
-- Explain: Each violation raises its own SQLSTATE, so the error says exactly which rule failed.
DO $$
BEGIN
  BEGIN INSERT INTO students (name, email, program, semester) VALUES (NULL, 'x@uni.pk', 'BSCS', 1);
  EXCEPTION WHEN not_null_violation THEN RAISE NOTICE 'NOT NULL works'; END;
  BEGIN INSERT INTO students (name, email, program, semester) VALUES ('Dup', 'ahmed.raza@uni.pk', 'BSCS', 1);
  EXCEPTION WHEN unique_violation THEN RAISE NOTICE 'UNIQUE works'; END;
  BEGIN INSERT INTO students (name, email, program, semester, gpa) VALUES ('Bad', 'bad@uni.pk', 'BSCS', 1, 4.5);
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'CHECK works'; END;
  BEGIN UPDATE employees SET dept_id = 99 WHERE emp_id = 1;
  EXCEPTION WHEN foreign_key_violation THEN RAISE NOTICE 'FOREIGN KEY works'; END;
END $$;

-- Exercise 6.2
-- Manual: Add a named constraint to an existing table, then disable and re-enable it.
-- Explain: PostgreSQL cannot DISABLE a CHECK; add it NOT VALID (skips old rows) and VALIDATE it later.
ALTER TABLE students ADD CONSTRAINT chk_students_program
  CHECK (program IN ('BSCS', 'BSSE', 'BSAI', 'BSDS')) NOT VALID;
ALTER TABLE students VALIDATE CONSTRAINT chk_students_program;
SELECT conname, contype, pg_get_constraintdef(oid) AS definition
FROM pg_constraint WHERE conrelid = 'lab_practice.students'::regclass;

-- Exercise 6.3
-- Manual: Create a user ali with a password and allow him to connect (Oracle CREATE USER ... IDENTIFIED BY, GRANT CREATE SESSION).
-- Explain: CREATE ROLE ... LOGIN PASSWORD is a user; CONNECT on the database replaces CREATE SESSION.
CREATE ROLE lab_ali LOGIN PASSWORD 'Ali#Lab6';
DO $$ BEGIN EXECUTE format('GRANT CONNECT ON DATABASE %I TO lab_ali', current_database()); END $$;
GRANT USAGE ON SCHEMA lab_practice TO lab_ali;

-- Exercise 6.4
-- Manual: Grant SELECT on students to ali and show he can read but not insert.
-- Explain: Privileges are per object and per action; anything not granted is denied.
GRANT SELECT ON students TO lab_ali;
SET ROLE lab_ali;
SELECT count(*) AS visible_students FROM students;
DO $$
BEGIN
  INSERT INTO students (name, email, program, semester) VALUES ('Hack', 'hack@uni.pk', 'BSCS', 1);
  RAISE EXCEPTION 'insert should have been denied';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'Denied as expected: %', SQLERRM;
END $$;
RESET ROLE;

-- Exercise 6.5
-- Manual: Create a role, grant privileges to the role, then grant the role to ali.
-- Explain: Group roles bundle privileges; members inherit them.
CREATE ROLE lab_hr_clerk NOLOGIN;
GRANT SELECT, UPDATE (salary) ON employees TO lab_hr_clerk;
GRANT lab_hr_clerk TO lab_ali;
SET ROLE lab_ali;
UPDATE employees SET salary = salary + 1000 WHERE emp_id = 24;
RESET ROLE;

-- Exercise 6.6
-- Manual: Revoke a privilege and show it no longer works.
-- Explain: REVOKE removes the grant immediately for new statements.
REVOKE SELECT ON students FROM lab_ali;
SET ROLE lab_ali;
DO $$
BEGIN
  PERFORM count(*) FROM students;
  RAISE EXCEPTION 'select should have been revoked';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'Revoked as expected';
END $$;
RESET ROLE;

-- Exercise 6.7
-- Manual: Lock ali's account, list users and their privileges (Oracle ACCOUNT LOCK, DBA_USERS, USER_TAB_PRIVS).
-- Explain: NOLOGIN locks the account; pg_roles and information_schema.role_table_grants list users and grants.
ALTER ROLE lab_ali NOLOGIN;
SELECT rolname, rolcanlogin FROM pg_roles WHERE rolname LIKE 'lab\_%' ORDER BY rolname;
SELECT grantee, table_name, privilege_type FROM information_schema.role_table_grants
WHERE table_schema = 'lab_practice' AND grantee LIKE 'lab\_%';
SELECT grantee, column_name, privilege_type FROM information_schema.column_privileges
WHERE table_schema = 'lab_practice' AND grantee = 'lab_hr_clerk';

-- Exercise 6.8
-- Manual: Drop the user and role.
-- Explain: Revoke what they own or hold first (DROP OWNED), then DROP ROLE.
DROP OWNED BY lab_ali, lab_hr_clerk;
DROP ROLE lab_ali;
DROP ROLE lab_hr_clerk;

ROLLBACK;
