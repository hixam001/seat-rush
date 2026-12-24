-- Lab 7: MongoDB introduction, first collection. PostgreSQL counterpart. Dataset: students.
-- The MongoDB solution is db/mongo/lab_practice/02_lab07_intro.js; this file shows the same tasks in SQL.
-- "Manual:" lines paraphrase the lab task (the manual text is not stored in this repo). Ends with ROLLBACK.
\set ON_ERROR_STOP on
SET search_path TO lab_practice;
BEGIN;

-- Exercise 7.1
-- Manual: Show the databases and switch to the lab database (mongosh: show dbs; use lab_practice).
-- Explain: pg_database lists databases; a schema plus search_path plays the role of "use".
SELECT datname FROM pg_database WHERE NOT datistemplate ORDER BY datname;
SELECT current_database(), current_schema();

-- Exercise 7.2
-- Manual: Create your first collection and insert one student document.
-- Explain: SQL needs the table first; a JSONB column can hold a schemaless document like MongoDB.
CREATE TABLE first_collection (id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, doc JSONB NOT NULL);
INSERT INTO first_collection (doc)
VALUES ('{"name": "Ahmed Raza", "program": "BSCS", "semester": 5, "skills": ["SQL", "Node.js"]}');
SELECT doc ->> 'name' AS name, doc -> 'skills' AS skills FROM first_collection;

-- Exercise 7.3
-- Manual: Find all students and count them (db.students.find(), countDocuments()).
-- Explain: SELECT * and count(*) are the SQL equivalents.
SELECT * FROM students ORDER BY student_id;
SELECT count(*) FROM students;

-- Exercise 7.4
-- Manual: List the collections in the database (show collections).
-- Explain: information_schema.tables lists the tables in a schema.
SELECT table_name FROM information_schema.tables WHERE table_schema = 'lab_practice' ORDER BY table_name;

ROLLBACK;
