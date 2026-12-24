'use strict';
/* eslint-disable no-console -- this lab script prints its results */

// Lab 12: MongoDB with the Node.js driver. Dataset: students.
// Run: node db/mongo/lab_practice/02_lab12_node_driver.js   (uses LAB_MONGO_URI or MONGO_URI)
// "Manual:" lines paraphrase the lab task (the manual text is not stored in this repo).
// Documents created here carry labDemo: 12 and are deleted at the end.

const assert = require('node:assert/strict');
const { MongoClient } = require('mongodb');

const uri = process.env.LAB_MONGO_URI || process.env.MONGO_URI || 'mongodb://localhost:27017';

async function main() {
  // Exercise 12.1
  // Manual: Connect to MongoDB from Node.js and ping the server.
  // Explain: One MongoClient per process holds a connection pool; always close it when done.
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  await client.connect();
  try {
    await client.db('admin').command({ ping: 1 });
    const students = client.db('lab_practice').collection('students');
    await students.deleteMany({ labDemo: 12 });

    // Exercise 12.2
    // Manual: Insert one student and several students from Node.js.
    // Explain: Driver methods return promises; insertedId / insertedCount confirm the write.
    const one = await students.insertOne({ name: 'Driver Demo', program: 'BSCS', semester: 1, gpa: 3.0, labDemo: 12 });
    assert.ok(one.insertedId);
    const many = await students.insertMany([
      { name: 'Driver Two', program: 'BSSE', semester: 3, gpa: 2.8, labDemo: 12 },
      { name: 'Driver Three', program: 'BSAI', semester: 5, gpa: 3.7, labDemo: 12 },
    ]);
    assert.equal(many.insertedCount, 2);

    // Exercise 12.3
    // Manual: Read students with a filter, projection, sort and limit, and print them.
    // Explain: find() returns a cursor; toArray() loads the results (use for await for large results).
    const top = await students.find({ gpa: { $gte: 3.5 } }, { projection: { _id: 0, name: 1, gpa: 1 } })
      .sort({ gpa: -1 }).limit(5).toArray();
    console.log('Top students:', top);
    assert.ok(top.length > 0);

    // Exercise 12.4
    // Manual: Update a student and report how many documents were matched and modified.
    // Explain: The value comes from a variable, never string building, so input cannot change the query shape.
    const newGpa = 3.4;
    const upd = await students.updateOne({ _id: one.insertedId }, { $set: { gpa: newGpa } });
    assert.equal(upd.modifiedCount, 1);

    // Exercise 12.5
    // Manual: Run an aggregation from Node.js: average GPA per program.
    // Explain: aggregate() takes the same pipeline array as in mongosh.
    const avg = await students.aggregate([
      { $group: { _id: '$program', avgGpa: { $avg: '$gpa' }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]).toArray();
    console.log('Average GPA per program:', avg);

    // Exercise 12.6
    // Manual: Delete the students you inserted and handle errors.
    // Explain: deletedCount confirms the delete; try/finally guarantees the client is closed even on error.
    const del = await students.deleteMany({ labDemo: 12 });
    assert.equal(del.deletedCount, 3);
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
