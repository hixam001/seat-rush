-- Lab 9: Data modeling (embed, reference, hybrid). PostgreSQL counterpart of the MongoDB lab.
-- The MongoDB solution is db/mongo/lab_practice/02_lab09_modeling.js (posts, categories, products, authors, books, members).
-- "Manual:" lines paraphrase the lab task (the manual text is not stored in this repo). Ends with ROLLBACK.
\set ON_ERROR_STOP on
SET search_path TO lab_practice;
BEGIN;

-- Exercise 9.1
-- Manual: Model a one-to-many relationship by reference: authors and their books.
-- Explain: Referencing = a foreign key; read both sides with a JOIN (MongoDB uses $lookup).
CREATE TABLE authors (author_id INT PRIMARY KEY, name TEXT NOT NULL, country TEXT);
CREATE TABLE books (book_id INT PRIMARY KEY, title TEXT NOT NULL, author_id INT NOT NULL REFERENCES authors, year INT);
INSERT INTO authors VALUES (1, 'Umera Ahmed', 'Pakistan'), (2, 'Mohsin Hamid', 'Pakistan');
INSERT INTO books VALUES (1, 'Peer-e-Kamil', 1, 2004), (2, 'Exit West', 2, 2017), (3, 'Moth Smoke', 2, 2000);
SELECT a.name, b.title, b.year FROM authors a JOIN books b ON b.author_id = a.author_id ORDER BY a.name, b.year;

-- Exercise 9.2
-- Manual: Model a blog post with its comments embedded inside the post.
-- Explain: Embedding = a JSONB array in the row; one read returns the post and its comments.
CREATE TABLE posts (post_id INT PRIMARY KEY, title TEXT NOT NULL, comments JSONB NOT NULL DEFAULT '[]');
INSERT INTO posts VALUES (1, 'Indexing 101', '[{"user": "sara", "text": "Great"}, {"user": "ali", "text": "Thanks"}]');
UPDATE posts SET comments = comments || '{"user": "omar", "text": "Very clear"}' WHERE post_id = 1;
SELECT p.title, c ->> 'user' AS commenter FROM posts p, jsonb_array_elements(p.comments) c;

-- Exercise 9.3
-- Manual: Find the posts that have a comment by a given user.
-- Explain: The JSONB containment operator @> mirrors {"comments.user": "ali"} and can use a GIN index.
CREATE INDEX idx_posts_comments ON posts USING GIN (comments jsonb_path_ops);
SELECT title FROM posts WHERE comments @> '[{"user": "ali"}]';

-- Exercise 9.4
-- Manual: Model library members with a hybrid design: embed the address, reference the borrowed books.
-- Explain: Data read together and owned by the member is embedded; shared data (books) is referenced by id.
CREATE TABLE members (member_id INT PRIMARY KEY, name TEXT NOT NULL, address JSONB, borrowed_book_ids INT[] NOT NULL DEFAULT '{}');
INSERT INTO members VALUES (1, 'Hina', '{"city": "Lahore", "street": "Mall Road"}', '{1,2}');
SELECT m.name, m.address ->> 'city' AS city, b.title
FROM members m JOIN books b ON b.book_id = ANY (m.borrowed_book_ids);

-- Exercise 9.5
-- Manual: Model a category tree where each category references its parent and list the full path.
-- Explain: Parent references give a tree; WITH RECURSIVE walks it (MongoDB uses $graphLookup).
CREATE TABLE categories (category_id TEXT PRIMARY KEY, name TEXT NOT NULL, parent_id TEXT REFERENCES categories);
INSERT INTO categories VALUES ('electronics', 'Electronics', NULL), ('phones', 'Phones', 'electronics'), ('android', 'Android', 'phones');
WITH RECURSIVE tree AS (
  SELECT category_id, name::text AS path FROM categories WHERE parent_id IS NULL
  UNION ALL
  SELECT c.category_id, t.path || ' > ' || c.name FROM categories c JOIN tree t ON c.parent_id = t.category_id
)
SELECT * FROM tree ORDER BY path;

ROLLBACK;
