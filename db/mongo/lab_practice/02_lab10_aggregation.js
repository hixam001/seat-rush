/* global db, printjson */
// Lab 10: Aggregation ($match, $group, $unwind, $lookup, $facet). Dataset: orders, products.
// Run: mongosh "$MONGO_URI" db/mongo/lab_practice/02_lab10_aggregation.js
// "Manual:" lines paraphrase the lab task (the manual text is not stored in this repo). Read-only.
'use strict';

const lab = db.getSiblingDB('lab_practice');
const check = (ok, msg) => { if (!ok) throw new Error(`Lab 10 check failed: ${msg}`); };

// Exercise 10.1
// Manual: Count the orders and total revenue for each order status.
// Explain: $group by status with $sum: 1 counts and $sum: '$total' adds revenue.
const byStatus = lab.orders.aggregate([
  { $group: { _id: '$status', orders: { $sum: 1 }, revenue: { $sum: '$total' } } },
  { $sort: { revenue: -1 } },
]).toArray();
printjson(byStatus);
check(byStatus.reduce((s, r) => s + r.orders, 0) === lab.orders.countDocuments(), 'group covers every order');

// Exercise 10.2
// Manual: For delivered orders, find the average order value per month, sorted by month.
// Explain: $match first (so it can use indexes), then $group on the month of orderDate.
printjson(lab.orders.aggregate([
  { $match: { status: 'delivered' } },
  { $group: { _id: { $month: '$orderDate' }, avgOrder: { $avg: '$total' }, orders: { $sum: 1 } } },
  { $sort: { _id: 1 } },
]).toArray());

// Exercise 10.3
// Manual: Unwind the order items and find the top 5 products by quantity sold, with product details.
// Explain: $unwind makes one document per item; $lookup fetches the product from the products collection.
const top = lab.orders.aggregate([
  { $unwind: '$items' },
  { $group: { _id: '$items.productId', units: { $sum: '$items.qty' } } },
  { $sort: { units: -1 } },
  { $limit: 5 },
  { $lookup: { from: 'products', localField: '_id', foreignField: '_id', as: 'product' } },
  { $unwind: '$product' },
  { $project: { _id: 0, name: '$product.name', category: '$product.category', units: 1 } },
]).toArray();
printjson(top);
check(top.length === 5, 'top 5 products');

// Exercise 10.4
// Manual: Show revenue per product category, only for categories above 1,000,000 ($group then $match).
// Explain: A $match after $group filters the grouped results, like SQL HAVING.
printjson(lab.orders.aggregate([
  { $match: { status: { $ne: 'cancelled' } } },
  { $unwind: '$items' },
  { $group: { _id: '$items.category', revenue: { $sum: { $multiply: ['$items.qty', '$items.price'] } } } },
  { $match: { revenue: { $gt: 1000000 } } },
  { $sort: { revenue: -1 } },
]).toArray());

// Exercise 10.5
// Manual: Build a faceted product summary: count by category, price ranges, and the three best rated, in one query.
// Explain: $facet runs several sub-pipelines over the same input; $bucket groups by ranges.
const facets = lab.products.aggregate([
  { $facet: {
    byCategory: [{ $sortByCount: '$category' }],
    byPrice: [{ $bucket: { groupBy: '$price', boundaries: [0, 10000, 50000, 1000000], default: 'other', output: { count: { $sum: 1 } } } }],
    topRated: [{ $sort: { rating: -1 } }, { $limit: 3 }, { $project: { _id: 0, name: 1, rating: 1 } }],
  } },
]).toArray()[0];
printjson(facets);
check(facets.topRated.length === 3, 'facet topRated');

// Exercise 10.6
// Manual: Add computed fields to each order: number of items and whether it is a large order ($addFields, $project).
// Explain: $addFields keeps all fields and adds new ones; $size and $cond compute them.
printjson(lab.orders.aggregate([
  { $addFields: { itemCount: { $size: '$items' }, large: { $cond: [{ $gte: ['$total', 200000] }, true, false] } } },
  { $project: { _id: 0, orderNo: 1, total: 1, itemCount: 1, large: 1 } },
  { $limit: 5 },
]).toArray());

// Exercise 10.7
// Manual: Find each city's number of orders and the average review rating of products sold there.
// Explain: Pipelines can chain $lookup with a sub-pipeline to aggregate another collection per document.
printjson(lab.orders.aggregate([
  { $group: { _id: '$city', orders: { $sum: 1 }, products: { $addToSet: { $first: '$items.productId' } } } },
  { $lookup: { from: 'reviews', localField: 'products', foreignField: 'productId', as: 'reviews' } },
  { $project: { orders: 1, avgRating: { $round: [{ $avg: '$reviews.rating' }, 2] } } },
  { $sort: { orders: -1 } },
]).toArray());
