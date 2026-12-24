/* global db, print, printjson */
// Lab 7: MongoDB introduction, Atlas and the first collection. Dataset: students.
// Run: mongosh "$MONGO_URI" db/mongo/lab_practice/02_lab07_intro.js
// "Manual:" lines paraphrase the lab task (the manual text is not stored in this repo).
// Atlas: the same script runs against mongodb+srv://<user>:<password>@<cluster>.mongodb.net/ .
'use strict';

const lab = db.getSiblingDB('lab_practice');
const check = (ok, msg) => { if (!ok) throw new Error(`Lab 7 check failed: ${msg}`); };

// Exercise 7.1
// Manual: Show the databases on the server and switch to the lab database (show dbs; use lab_practice).
// Explain: listDatabases is what "show dbs" runs; getSiblingDB is the script form of "use".
printjson(db.adminCommand({ listDatabases: 1, nameOnly: true }).databases.map((d) => d.name));
print(lab.getName());

// Exercise 7.2
// Manual: Create a collection explicitly and insert your first document into it.
// Explain: createCollection is optional (the first insert creates it); insertOne returns the new _id.
lab.createCollection('first_collection');
const res = lab.first_collection.insertOne({ name: 'Ahmed Raza', program: 'BSCS', skills: ['SQL', 'Node.js'] });
printjson(res.insertedId);
check(lab.first_collection.countDocuments() === 1, 'first insert');

// Exercise 7.3
// Manual: Show all students and count them (db.students.find(), countDocuments()).
// Explain: find() with an empty filter returns every document; countDocuments counts matches.
printjson(lab.students.find({}, { _id: 0, name: 1, program: 1 }).limit(5).toArray());
check(lab.students.countDocuments() >= 20, 'students seeded');

// Exercise 7.4
// Manual: Find one student and print it in readable form (findOne, pretty).
// Explain: findOne returns the first match as a document, not a cursor.
printjson(lab.students.findOne({ program: 'BSCS' }));

// Exercise 7.5
// Manual: List collections, then drop the collection you created (show collections, drop()).
// Explain: getCollectionNames is "show collections"; drop() removes the collection and its indexes.
printjson(lab.getCollectionNames());
check(lab.first_collection.drop() === true, 'drop');
