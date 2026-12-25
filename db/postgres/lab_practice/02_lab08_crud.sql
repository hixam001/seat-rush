-- Lab 8: CRUD. PostgreSQL counterpart of the MongoDB lab. Dataset: students.
-- The MongoDB solution is db/mongo/lab_practice/02_lab08_crud.js.
-- "Manual:" lines paraphrase the lab task (the manual text is not stored in this repo). Ends with ROLLBACK.
\set ON_ERROR_STOP on
SET search_path TO lab_practice;
BEGIN;

-- Exercise 8.1
-- Manual: Insert one student and then several students at once (insertOne, insertMany).
-- Explain: A multi-row VALUES list is the SQL insertMany; RETURNING shows the generated ids.
INSERT INTO students (name, email, program, semester, gpa, city)
VALUES ('Bushra Anjum', 'bushra.anjum@uni.pk', 'BSCS', 2, 3.30, 'Karachi') RETURNING student_id;
INSERT INTO students (name, email, program, semester, gpa, city) VALUES
  ('Kashif Ali', 'kashif.ali@uni.pk', 'BSSE', 4, 2.75, 'Lahore'),
  ('Nimra Aziz', 'nimra.aziz@uni.pk', 'BSAI', 6, 3.85, 'Karachi')
RETURNING student_id, name;

-- Exercise 8.2
-- Manual: Find students with GPA greater than 3.5 in Karachi, showing only name and GPA ($gt, projection).
-- Explain: WHERE replaces the filter document and the SELECT list is the projection.
SELECT name, gpa FROM students WHERE gpa > 3.5 AND city = 'Karachi';

-- Exercise 8.3
-- Manual: Find students in BSCS or BSAI, or in semester 7 ($in, $or).
-- Explain: IN and OR map directly to $in and $or.
SELECT name, program, semester FROM students WHERE program IN ('BSCS', 'BSAI') OR semester = 7;

-- Exercise 8.4
-- Manual: Find students whose name starts with "H", sorted by GPA descending, skip 0 and limit 3 (regex, sort, skip, limit).
-- Explain: ~ is a regex match; ORDER BY / OFFSET / LIMIT map to sort / skip / limit.
SELECT name, gpa FROM students WHERE name ~ '^H' ORDER BY gpa DESC NULLS LAST OFFSET 0 LIMIT 3;

-- Exercise 8.5
-- Manual: Update one student's city, and increase the semester of every BSSE student ($set, $inc, updateMany).
-- Explain: UPDATE with a WHERE that matches one row or many rows.
UPDATE students SET city = 'Islamabad' WHERE email = 'bushra.anjum@uni.pk';
UPDATE students SET semester = semester + 1 WHERE program = 'BSSE' AND semester < 8;

-- Exercise 8.6
-- Manual: Insert a student, or update it if the email already exists (upsert).
-- Explain: INSERT ... ON CONFLICT DO UPDATE is the SQL upsert.
INSERT INTO students (name, email, program, semester, gpa, city)
VALUES ('Ahmed Raza', 'ahmed.raza@uni.pk', 'BSCS', 6, 3.50, 'Karachi')
ON CONFLICT (email) DO UPDATE SET semester = EXCLUDED.semester, gpa = EXCLUDED.gpa;

-- Exercise 8.7
-- Manual: Delete one student, then delete every student with no GPA (deleteOne, deleteMany).
-- Explain: DELETE with a WHERE; IS NULL matches missing values like {gpa: null}.
DELETE FROM students WHERE email = 'kashif.ali@uni.pk';
DELETE FROM students WHERE gpa IS NULL;
SELECT count(*) AS remaining FROM students;

ROLLBACK;
