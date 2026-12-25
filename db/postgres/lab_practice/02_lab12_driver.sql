-- Lab 12: Database access from Node.js. PostgreSQL counterpart. Dataset: students.
-- The MongoDB solution is db/mongo/lab_practice/02_lab12_node_driver.js (runs with node).
-- In Node the pg driver sends parameterised queries: pool.query('SELECT ... WHERE id = $1', [id]).
-- PREPARE / EXECUTE below are the same statements a driver sends. Ends with ROLLBACK.
\set ON_ERROR_STOP on
SET search_path TO lab_practice;
BEGIN;

-- Exercise 12.1
-- Manual: From the application, find a student by email using a parameter (never string concatenation).
-- Explain: $1 placeholders keep data separate from SQL text, which prevents SQL injection.
PREPARE find_student(TEXT) AS SELECT student_id, name, program FROM students WHERE email = $1;
EXECUTE find_student('fatima.noor@uni.pk');
EXECUTE find_student('nobody'' OR ''1''=''1');

-- Exercise 12.2
-- Manual: Insert a new student from the application and return the generated id.
-- Explain: INSERT ... RETURNING gives the new id back to the driver in the same round trip.
PREPARE add_student(TEXT, TEXT, TEXT, INT) AS
  INSERT INTO students (name, email, program, semester) VALUES ($1, $2, $3, $4) RETURNING student_id;
EXECUTE add_student('Driver Demo', 'driver.demo@uni.pk', 'BSCS', 1);

-- Exercise 12.3
-- Manual: Update and delete a student from the application and report how many rows changed.
-- Explain: The driver returns rowCount, the SQL equivalent of modifiedCount / deletedCount.
PREPARE set_gpa(TEXT, NUMERIC) AS UPDATE students SET gpa = $2 WHERE email = $1;
EXECUTE set_gpa('driver.demo@uni.pk', 3.10);
PREPARE drop_student(TEXT) AS DELETE FROM students WHERE email = $1;
EXECUTE drop_student('driver.demo@uni.pk');

-- Exercise 12.4
-- Manual: Run an aggregation from the application: average GPA per program.
-- Explain: Any SQL can be parameterised; here the minimum semester is the parameter.
PREPARE avg_gpa(INT) AS SELECT program, round(avg(gpa), 2) AS avg_gpa FROM students WHERE semester >= $1 GROUP BY program;
EXECUTE avg_gpa(3);
DEALLOCATE ALL;

ROLLBACK;
