/* global db, printjson */
// Lab 9: Data modeling (embed, reference, hybrid, indexes). Dataset: posts, categories, products, authors, books, members.
// Run: mongosh "$MONGO_URI" db/mongo/lab_practice/02_lab09_modeling.js
// "Manual:" lines paraphrase the lab task (the manual text is not stored in this repo). Cleans up what it creates.
'use strict';

const lab = db.getSiblingDB('lab_practice');
const check = (ok, msg) => { if (!ok) throw new Error(`Lab 9 check failed: ${msg}`); };

// Exercise 9.1
// Manual: Embed comments inside blog posts and add a new comment to a post.
// Explain: Embedding keeps data read together in one document; $push appends to the embedded array.
lab.posts.updateOne({ title: 'Aggregation pipelines' }, { $push: { comments: { user: 'zara', text: 'Lab 9 demo', likes: 0 } } });
printjson(lab.posts.findOne({ title: 'Aggregation pipelines' }, { _id: 0, title: 1, comments: 1 }));
lab.posts.updateOne({ title: 'Aggregation pipelines' }, { $pull: { comments: { text: 'Lab 9 demo' } } });

// Exercise 9.2
// Manual: Find posts that have a comment by "ali", and posts where one comment has more than 2 likes.
// Explain: Dot notation searches inside embedded arrays; $elemMatch applies several conditions to the same element.
printjson(lab.posts.find({ 'comments.user': 'ali' }, { _id: 0, title: 1 }).toArray());
printjson(lab.posts.find({ comments: { $elemMatch: { likes: { $gt: 2 } } } }, { _id: 0, title: 1 }).toArray());

// Exercise 9.3
// Manual: Model authors and books by reference and show each book with its author's name.
// Explain: Books store authorId; $lookup joins the referenced author at read time.
const booksWithAuthors = lab.books.aggregate([
  { $lookup: { from: 'authors', localField: 'authorId', foreignField: '_id', as: 'author' } },
  { $unwind: '$author' },
  { $project: { _id: 0, title: 1, year: 1, author: '$author.name' } },
]).toArray();
printjson(booksWithAuthors);
check(booksWithAuthors.length === 4, 'lookup books -> authors');

// Exercise 9.4
// Manual: Use a hybrid model for library members: embed address and recent loans, reference the full loan history.
// Explain: Small, owned, read-together data is embedded; the unbounded history is a list of ids resolved with $lookup.
printjson(lab.members.aggregate([
  { $lookup: { from: 'books', localField: 'loanHistoryIds', foreignField: '_id', as: 'history' } },
  { $project: { _id: 0, name: 1, city: '$address.city', recent: '$recentLoans.title', history: '$history.title' } },
]).toArray());

// Exercise 9.5
// Manual: Store categories as a tree with parent references and list every ancestor of "phones".
// Explain: $graphLookup follows the parent reference recursively.
const tree = lab.categories.aggregate([
  { $match: { _id: 'phones' } },
  { $graphLookup: { from: 'categories', startWith: '$parent', connectFromField: 'parent', connectToField: '_id', as: 'ancestors' } },
]).toArray();
check(tree[0].ancestors.length === 1 && tree[0].ancestors[0]._id === 'electronics', 'graphLookup');

// Exercise 9.6
// Manual: Create indexes that support the model: products by category and price, posts by comment author.
// Explain: Index the fields your queries filter and sort on; an index on an array field is multikey.
lab.products.createIndex({ category: 1, price: -1 }, { name: 'lab9_category_price' });
lab.posts.createIndex({ 'comments.user': 1 }, { name: 'lab9_comment_user' });
printjson(lab.products.find({ category: 'books' }, { _id: 0, name: 1, price: 1 }).sort({ price: -1 }).limit(3).toArray());
lab.products.dropIndex('lab9_category_price');
lab.posts.dropIndex('lab9_comment_user');

// Exercise 9.7
// Manual: Add schema validation so that every product must have a name and a positive price.
// Explain: A $jsonSchema validator rejects documents that break the rules (error code 121).
lab.getCollection('lab9_validated').drop();
lab.createCollection('lab9_validated', {
  validator: { $jsonSchema: { bsonType: 'object', required: ['name', 'price'],
    properties: { name: { bsonType: 'string' }, price: { bsonType: ['double', 'int'], minimum: 0, exclusiveMinimum: true } } } },
});
lab.lab9_validated.insertOne({ name: 'Valid Pen', price: 50 });
let rejected = false;
try { lab.lab9_validated.insertOne({ name: 'Free Pen', price: -1 }); } catch (e) { rejected = e.code === 121; }
check(rejected, 'validator rejected invalid document');
lab.lab9_validated.drop();
