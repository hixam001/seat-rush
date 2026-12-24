/* global db, print, printjson */
// Lab 13: Final e-commerce backend (schema, indexes, text search, geo search, transactions).
// Dataset: users, products, orders, categories, reviews.
// Run: mongosh "$MONGO_URI" db/mongo/lab_practice/02_lab13_ecommerce.js
// "Manual:" lines paraphrase the lab task (the manual text is not stored in this repo). Cleans up what it creates.
// Transactions need a replica set (Atlas is one); on a standalone server exercise 13.5 prints a note instead.
'use strict';

const lab = db.getSiblingDB('lab_practice');
const check = (ok, msg) => { if (!ok) throw new Error(`Lab 13 check failed: ${msg}`); };
const names = ['lab13_email', 'lab13_text', 'lab13_geo', 'lab13_user_date'];
const drop = (coll, n) => { try { lab.getCollection(coll).dropIndex(n); } catch { /* not there */ } };
drop('users', 'lab13_email'); drop('products', 'lab13_text'); drop('users', 'lab13_geo'); drop('orders', 'lab13_user_date');
lab.orders.deleteMany({ labDemo: 13 });

// Exercise 13.1
// Manual: Enforce the users schema: name and email required, role must be customer or admin.
// Explain: collMod adds a $jsonSchema validator to an existing collection; bad inserts fail with code 121.
lab.runCommand({ collMod: 'users', validator: { $jsonSchema: { bsonType: 'object', required: ['name', 'email'],
  properties: { email: { bsonType: 'string', pattern: '^.+@.+$' }, role: { enum: ['customer', 'admin'] } } } } });
let invalid = false;
try { lab.users.insertOne({ name: 'No Email', role: 'customer' }); } catch (e) { invalid = e.code === 121; }
check(invalid, 'users validator');

// Exercise 13.2
// Manual: Create the indexes the shop needs: unique email, orders by user and date.
// Explain: Unique email stops duplicate accounts; { userId, orderDate } serves "my orders, newest first".
lab.users.createIndex({ email: 1 }, { name: 'lab13_email', unique: true });
lab.orders.createIndex({ userId: 1, orderDate: -1 }, { name: 'lab13_user_date' });
const someUser = lab.users.findOne({ role: 'customer' });
printjson(lab.orders.find({ userId: someUser._id }, { _id: 0, orderNo: 1, total: 1, orderDate: 1 }).sort({ orderDate: -1 }).limit(3).toArray());

// Exercise 13.3
// Manual: Add full-text search on product name and description and search for "laptop pro".
// Explain: A text index over several fields; weights rank name matches above description matches.
lab.products.createIndex({ name: 'text', description: 'text' }, { name: 'lab13_text', weights: { name: 10, description: 1 } });
const hits = lab.products.find({ $text: { $search: 'laptop pro' } }, { _id: 0, name: 1, score: { $meta: 'textScore' } })
  .sort({ score: { $meta: 'textScore' } }).limit(5).toArray();
printjson(hits);
check(hits.length > 0, 'text search');

// Exercise 13.4
// Manual: Find customers within 20 km of a point in Lahore (geospatial query).
// Explain: A 2dsphere index on GeoJSON points enables $near with a maximum distance in metres.
lab.users.createIndex({ 'address.location': '2dsphere' }, { name: 'lab13_geo' });
const near = lab.users.find({ 'address.location': { $near: {
  $geometry: { type: 'Point', coordinates: [74.3587, 31.5204] }, $maxDistance: 20000 } } }, { _id: 0, name: 1, 'address.city': 1 }).toArray();
printjson(near);
check(near.length > 0 && near.every((u) => u.address.city === 'Lahore'), 'geo search');

// Exercise 13.5
// Manual: Place an order in a transaction: decrement stock and insert the order; abort if stock is too low.
// Explain: withTransaction commits both writes together or neither; the stock filter { $gte: qty } prevents overselling.
const product = lab.products.findOne({ stock: { $gte: 2 } });
const isReplicaSet = Boolean(db.hello().setName);
if (isReplicaSet) {
  const session = db.getMongo().startSession();
  try {
    session.withTransaction(() => {
      const s = session.getDatabase('lab_practice');
      const r = s.products.updateOne({ _id: product._id, stock: { $gte: 2 } }, { $inc: { stock: -2 } });
      if (r.modifiedCount !== 1) throw new Error('Not enough stock');
      s.orders.insertOne({ userId: someUser._id, items: [{ productId: product._id, qty: 2, price: product.price }],
        total: 2 * product.price, status: 'pending', orderDate: new Date(), labDemo: 13 });
    });
  } finally { session.endSession(); }
  check(lab.products.findOne({ _id: product._id }).stock === product.stock - 2, 'stock decremented');
  lab.products.updateOne({ _id: product._id }, { $inc: { stock: 2 } });
} else {
  // The SKIPPED: marker is picked up by scripts/lab-mongo.sh verify and reported as a warning
  // (or a failure when LAB_REQUIRE_TRANSACTIONS=1).
  print('SKIPPED: Exercise 13.5 transaction path not run; server is standalone (no replica set). Transactions need a replica set such as Atlas.');
}

// Exercise 13.6
// Manual: Report the five best-rated products with their review count (only products with at least 3 reviews).
// Explain: $group over reviews, $match on the count, then $lookup for product names.
const best = lab.reviews.aggregate([
  { $group: { _id: '$productId', avgRating: { $avg: '$rating' }, reviews: { $sum: 1 } } },
  { $match: { reviews: { $gte: 3 } } },
  { $sort: { avgRating: -1, reviews: -1 } },
  { $limit: 5 },
  { $lookup: { from: 'products', localField: '_id', foreignField: '_id', as: 'p' } },
  { $project: { _id: 0, name: { $first: '$p.name' }, avgRating: { $round: ['$avgRating', 2] }, reviews: 1 } },
]).toArray();
printjson(best);
check(best.length === 5, 'best rated products');

// Cleanup so the file can be re-run.
lab.orders.deleteMany({ labDemo: 13 });
lab.runCommand({ collMod: 'users', validator: {} });
drop('users', names[0]); drop('products', names[1]); drop('users', names[2]); drop('orders', names[3]);
