/* global db, printjson */
// Lab 8: CRUD in MongoDB. Dataset: students.
// Run: mongosh "$MONGO_URI" db/mongo/lab_practice/02_lab08_crud.js
// "Manual:" lines paraphrase the lab task (the manual text is not stored in this repo).
// Documents created here carry labDemo: 8 and are deleted at the end, so the file can be re-run.
'use strict';

const lab = db.getSiblingDB('lab_practice');
const check = (ok, msg) => { if (!ok) throw new Error(`Lab 8 check failed: ${msg}`); };
lab.students.deleteMany({ labDemo: 8 });

// Exercise 8.1
// Manual: Insert one student, then insert several students at once (insertOne, insertMany).
// Explain: insertMany sends one batch; each document gets its own ObjectId.
lab.students.insertOne({ name: 'Bushra Anjum', program: 'BSCS', semester: 2, gpa: 3.3, city: 'Karachi', labDemo: 8 });
const many = lab.students.insertMany([
  { name: 'Kashif Ali', program: 'BSSE', semester: 4, gpa: 2.75, city: 'Lahore', labDemo: 8 },
  { name: 'Nimra Aziz', program: 'BSAI', semester: 6, gpa: 3.85, city: 'Karachi', labDemo: 8, courses: ['AI'] },
]);
check(Object.keys(many.insertedIds).length === 2, 'insertMany');

// Exercise 8.2
// Manual: Find students with GPA greater than 3.5 who live in Karachi; show only name and GPA.
// Explain: Comparison operators ($gt) go in the filter; the second argument is the projection.
printjson(lab.students.find({ gpa: { $gt: 3.5 }, city: 'Karachi' }, { _id: 0, name: 1, gpa: 1 }).toArray());

// Exercise 8.3
// Manual: Find students in BSCS or BSAI, or in semester 7 ($in, $or).
// Explain: $in matches any listed value; $or combines whole conditions.
printjson(lab.students.find({ $or: [{ program: { $in: ['BSCS', 'BSAI'] } }, { semester: 7 }] }, { _id: 0, name: 1 }).toArray());

// Exercise 8.4
// Manual: Find students whose name starts with "H", sorted by GPA descending, skipping 0 and limiting to 3.
// Explain: A regex filter plus sort / skip / limit on the cursor.
printjson(lab.students.find({ name: /^H/ }, { _id: 0, name: 1, gpa: 1 }).sort({ gpa: -1 }).skip(0).limit(3).toArray());

// Exercise 8.5
// Manual: Update one student's city, then increase the semester of all BSSE demo students ($set, $inc).
// Explain: updateOne changes the first match; updateMany changes all; matchedCount vs modifiedCount differ if nothing changed.
const u1 = lab.students.updateOne({ name: 'Bushra Anjum', labDemo: 8 }, { $set: { city: 'Islamabad' } });
check(u1.modifiedCount === 1, 'updateOne');
lab.students.updateMany({ program: 'BSSE', labDemo: 8 }, { $inc: { semester: 1 } });

// Exercise 8.6
// Manual: Add a course to a student's course list without duplicates, and remove a field ($push, $addToSet, $unset).
// Explain: $addToSet adds only if missing; $push always appends; $unset deletes the field.
lab.students.updateOne({ name: 'Nimra Aziz', labDemo: 8 }, { $addToSet: { courses: 'Databases' } });
lab.students.updateOne({ name: 'Nimra Aziz', labDemo: 8 }, { $addToSet: { courses: 'Databases' } });
lab.students.updateOne({ name: 'Nimra Aziz', labDemo: 8 }, { $push: { courses: 'Networks' }, $unset: { city: '' } });
const nimra = lab.students.findOne({ name: 'Nimra Aziz', labDemo: 8 });
check(nimra.courses.length === 3 && nimra.city === undefined, '$addToSet/$push/$unset');

// Exercise 8.7
// Manual: Update a student if they exist, otherwise insert them (upsert), and replace a whole document.
// Explain: upsert: true inserts when nothing matches; replaceOne swaps the entire document except _id.
const up = lab.students.updateOne({ name: 'Rida Hassan', labDemo: 8 }, { $set: { program: 'BSDS', semester: 1 } }, { upsert: true });
check(up.upsertedCount === 1, 'upsert inserted');
lab.students.replaceOne({ name: 'Kashif Ali', labDemo: 8 }, { name: 'Kashif Ali', program: 'BSCS', semester: 5, labDemo: 8 });

// Exercise 8.8
// Manual: Delete one student, then delete all students matching a condition (deleteOne, deleteMany).
// Explain: deleteOne removes the first match; deleteMany removes every match and reports deletedCount.
check(lab.students.deleteOne({ name: 'Kashif Ali', labDemo: 8 }).deletedCount === 1, 'deleteOne');
check(lab.students.deleteMany({ labDemo: 8 }).deletedCount === 3, 'deleteMany cleanup');
