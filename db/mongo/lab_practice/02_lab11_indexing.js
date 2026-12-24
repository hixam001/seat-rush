/* global db, printjson */
// Lab 11: MongoDB indexing and explain(). Dataset: employees (10k), departments, projects.
// Run: mongosh "$MONGO_URI" db/mongo/lab_practice/02_lab11_indexing.js
// "Manual:" lines paraphrase the lab task (the manual text is not stored in this repo). Drops the indexes it creates.
'use strict';

const lab = db.getSiblingDB('lab_practice');
const check = (ok, msg) => { if (!ok) throw new Error(`Lab 11 check failed: ${msg}`); };
const stages = (plan) => JSON.stringify(plan.queryPlanner.winningPlan);
const stats = (plan) => ({ returned: plan.executionStats.nReturned,
  keysExamined: plan.executionStats.totalKeysExamined, docsExamined: plan.executionStats.totalDocsExamined });
const labIndexes = ['lab11_dept', 'lab11_dept_salary', 'lab11_skills', 'lab11_text', 'lab11_email', 'lab11_active_salary'];
labIndexes.forEach((n) => { try { lab.employees.dropIndex(n); } catch { /* not there yet */ } });

// Exercise 11.1
// Manual: Run explain("executionStats") for employees of one department with no index.
// Explain: COLLSCAN examines all 10,000 documents to return the matches.
const before = lab.employees.find({ dept: 'Finance' }).explain('executionStats');
printjson(stats(before));
check(stages(before).includes('COLLSCAN'), 'expected COLLSCAN before index');

// Exercise 11.2
// Manual: Create an index on dept and compare the explain output.
// Explain: Now the plan is IXSCAN and docsExamined equals nReturned.
lab.employees.createIndex({ dept: 1 }, { name: 'lab11_dept' });
const after = lab.employees.find({ dept: 'Finance' }).explain('executionStats');
printjson(stats(after));
check(stages(after).includes('IXSCAN'), 'expected IXSCAN after index');

// Exercise 11.3
// Manual: Create a compound index for "employees of a department sorted by salary" and show a covered query.
// Explain: Equality field first, then the sort field (ESR rule); projecting only indexed fields without _id is covered (totalDocsExamined 0).
lab.employees.createIndex({ dept: 1, salary: -1 }, { name: 'lab11_dept_salary' });
const covered = lab.employees.find({ dept: 'Sales', salary: { $gt: 300000 } }, { _id: 0, dept: 1, salary: 1 })
  .sort({ salary: -1 }).explain('executionStats');
printjson(stats(covered));
check(covered.executionStats.totalDocsExamined === 0, 'covered query reads no documents');

// Exercise 11.4
// Manual: Index the skills array (multikey) and find employees who know MongoDB.
// Explain: An index on an array field gets one key per element; isMultiKey is true in the plan.
lab.employees.createIndex({ skills: 1 }, { name: 'lab11_skills' });
const multi = lab.employees.find({ skills: 'mongodb' }).explain('executionStats');
check(stages(multi).includes('"isMultiKey":true'), 'multikey index used');

// Exercise 11.5
// Manual: Create a unique index on email and a partial index on salary for active employees only.
// Explain: unique rejects duplicates (E11000); a partial index only stores documents matching its filter, so it is smaller.
lab.employees.createIndex({ email: 1 }, { name: 'lab11_email', unique: true });
let dupRejected = false;
try { lab.employees.insertOne({ email: 'emp1@corp.pk' }); } catch (e) { dupRejected = e.code === 11000; }
check(dupRejected, 'unique index rejects duplicate email');
lab.employees.createIndex({ salary: 1 }, { name: 'lab11_active_salary', partialFilterExpression: { active: true } });
printjson(lab.employees.find({ active: true, salary: { $gt: 390000 } }).count());

// Exercise 11.6
// Manual: Create a text index on name and search for an employee by name.
// Explain: A text index tokenises strings; $text queries it and textScore ranks results.
lab.employees.createIndex({ name: 'text' }, { name: 'lab11_text' });
printjson(lab.employees.find({ $text: { $search: 'Hina' } }, { _id: 0, name: 1, score: { $meta: 'textScore' } }).limit(3).toArray());

// Exercise 11.7
// Manual: Force a specific index with hint(), list the indexes, show their sizes, then drop them.
// Explain: hint overrides the planner; getIndexes lists definitions; stats().indexSizes shows bytes per index.
const hinted = lab.employees.find({ dept: 'HR', salary: { $gt: 100000 } }).hint('lab11_dept').explain('queryPlanner');
check(stages(hinted).includes('lab11_dept'), 'hint used');
printjson(lab.employees.getIndexes().map((i) => i.name));
printjson(lab.runCommand({ collStats: 'employees' }).indexSizes);
labIndexes.forEach((n) => lab.employees.dropIndex(n));
check(lab.employees.getIndexes().length === 1, 'only _id index left');
