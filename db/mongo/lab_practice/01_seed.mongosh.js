/* global db, print */
// SeatRush lab_practice (MongoDB): collections and seed data for Labs 7-13 (docs/LAB_MAPPING.md).
// Run: mongosh "$MONGO_URI" db/mongo/lab_practice/01_seed.mongosh.js   (or npm run lab:seed:mongo)
// Drops and rebuilds the lab_practice database. Data is deterministic (seeded generator).
// db/mongo/lab_practice/01_seed.js (node module used by `npm run db:mongo`) seeds a different dataset into the
// same database; run `npm run lab:seed:mongo` before `npm run lab:verify:mongo`.
'use strict';

const lab = db.getSiblingDB('lab_practice');
lab.dropDatabase();

let seed = 42;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const day = (base, n) => new Date(Date.parse(base) + n * 86400000);

const cities = ['Karachi', 'Lahore', 'Islamabad', 'Peshawar', 'Quetta', 'Multan'];
const coords = { Karachi: [67.0011, 24.8607], Lahore: [74.3587, 31.5204], Islamabad: [73.0479, 33.6844],
  Peshawar: [71.5249, 34.0151], Quetta: [66.9750, 30.1798], Multan: [71.5249, 30.1575] };

// ---------- Labs 7, 8, 12: students ----------
const firstNames = ['Ahmed', 'Fatima', 'Hassan', 'Zara', 'Usama', 'Laiba', 'Moiz', 'Hiba', 'Rehan', 'Sadia',
  'Bilal', 'Ayesha', 'Omar', 'Hina', 'Saad', 'Iqra', 'Talha', 'Mahnoor', 'Danish', 'Areeba'];
lab.students.insertMany(firstNames.map((name, i) => ({
  studentId: 1001 + i,
  name: `${name} ${pick(['Khan', 'Malik', 'Raza', 'Shah', 'Iqbal', 'Siddiqui'])}`,
  email: `${name.toLowerCase()}${1001 + i}@uni.pk`,
  age: 18 + (i % 6),
  program: pick(['BSCS', 'BSSE', 'BSAI', 'BSDS']),
  semester: 1 + (i % 8),
  gpa: Math.round((2 + rand() * 2) * 100) / 100,
  city: pick(cities),
  courses: ['Database Systems', pick(['Operating Systems', 'Networks', 'AI', 'Web Engineering'])],
  enrolledAt: day('2022-09-01', i * 30),
})));

// ---------- Labs 9, 10, 13: categories, products ----------
lab.categories.insertMany([
  { _id: 'electronics', name: 'Electronics', parent: null },
  { _id: 'phones', name: 'Phones', parent: 'electronics' },
  { _id: 'laptops', name: 'Laptops', parent: 'electronics' },
  { _id: 'books', name: 'Books', parent: null },
  { _id: 'furniture', name: 'Furniture', parent: null },
  { _id: 'clothing', name: 'Clothing', parent: null },
]);
const productTypes = [
  ['Laptop', 'laptops', 90000], ['Smartphone', 'phones', 45000], ['Headphones', 'electronics', 6000],
  ['Office Chair', 'furniture', 25000], ['Study Desk', 'furniture', 30000], ['Novel', 'books', 1500],
  ['Textbook', 'books', 4000], ['Kurta', 'clothing', 3500], ['Sneakers', 'clothing', 9000],
];
const products = [];
for (let i = 0; i < 60; i += 1) {
  const [type, category, base] = productTypes[i % productTypes.length];
  products.push({
    sku: `SKU-${1000 + i}`,
    name: `${type} ${pick(['Pro', 'Lite', 'Max', 'Classic', 'Plus'])} ${i}`,
    description: `${type} for students and professionals, model ${i}`,
    category,
    price: Math.round(base * (0.6 + rand())),
    stock: Math.floor(rand() * 200),
    tags: [category, type.toLowerCase(), pick(['sale', 'new', 'popular'])],
    rating: Math.round((2.5 + rand() * 2.5) * 10) / 10,
    createdAt: day('2023-01-01', i * 7),
  });
}
const productIds = Object.values(lab.products.insertMany(products).insertedIds);
const productDocs = lab.products.find().toArray();

// ---------- Lab 13: users (with GeoJSON location) ----------
const users = [];
for (let i = 0; i < 50; i += 1) {
  const city = cities[i % cities.length];
  const [lng, lat] = coords[city];
  users.push({
    name: `User ${i}`,
    email: `user${i}@shop.pk`,
    role: i === 0 ? 'admin' : 'customer',
    address: { city, location: { type: 'Point', coordinates: [lng + (rand() - 0.5) / 10, lat + (rand() - 0.5) / 10] } },
    createdAt: day('2023-01-01', i * 5),
  });
}
const userIds = Object.values(lab.users.insertMany(users).insertedIds);

// ---------- Labs 10, 13: orders (embedded line items) and reviews ----------
const orders = [];
for (let i = 0; i < 3000; i += 1) {
  const n = 1 + Math.floor(rand() * 3);
  const items = [];
  for (let k = 0; k < n; k += 1) {
    const p = productDocs[Math.floor(rand() * productDocs.length)];
    items.push({ productId: p._id, name: p.name, category: p.category, qty: 1 + Math.floor(rand() * 3), price: p.price });
  }
  const u = Math.floor(rand() * userIds.length);
  orders.push({
    orderNo: 50000 + i,
    userId: userIds[u],
    customer: `User ${u}`,
    city: users[u].address.city,
    items,
    total: items.reduce((s, it) => s + it.qty * it.price, 0),
    status: pick(['pending', 'shipped', 'delivered', 'delivered', 'cancelled']),
    orderDate: day('2024-01-01', Math.floor(rand() * 365)),
  });
}
lab.orders.insertMany(orders);

const reviews = [];
for (let i = 0; i < 400; i += 1) {
  reviews.push({
    productId: productIds[i % productIds.length],
    userId: userIds[Math.floor(rand() * userIds.length)],
    rating: 1 + Math.floor(rand() * 5),
    comment: pick(['Great value', 'Fast delivery', 'Not as described', 'Would buy again', 'Average quality']),
    createdAt: day('2024-02-01', i),
  });
}
lab.reviews.insertMany(reviews);

// ---------- Lab 9: blog posts (embedded comments), authors/books (reference), members (hybrid) ----------
lab.authors.insertMany([
  { _id: 1, name: 'Umera Ahmed', country: 'Pakistan' },
  { _id: 2, name: 'Mohsin Hamid', country: 'Pakistan' },
  { _id: 3, name: 'Bapsi Sidhwa', country: 'Pakistan' },
]);
lab.books.insertMany([
  { _id: 101, title: 'Peer-e-Kamil', authorId: 1, year: 2004, genres: ['fiction', 'spiritual'] },
  { _id: 102, title: 'Exit West', authorId: 2, year: 2017, genres: ['fiction'] },
  { _id: 103, title: 'Moth Smoke', authorId: 2, year: 2000, genres: ['fiction', 'crime'] },
  { _id: 104, title: 'Ice Candy Man', authorId: 3, year: 1988, genres: ['historical'] },
]);
lab.members.insertMany([
  { name: 'Hina', address: { city: 'Lahore', street: 'Mall Road' },
    recentLoans: [{ bookId: 101, title: 'Peer-e-Kamil', borrowedAt: day('2024-05-01', 0) }], loanHistoryIds: [101, 102] },
  { name: 'Saad', address: { city: 'Karachi', street: 'Shahrah-e-Faisal' }, recentLoans: [], loanHistoryIds: [104] },
]);
lab.posts.insertMany([
  { title: 'Indexing 101', author: 'sara', tags: ['db', 'index'], createdAt: day('2024-03-01', 0),
    comments: [{ user: 'ali', text: 'Great post', likes: 3 }, { user: 'omar', text: 'Very clear', likes: 1 }] },
  { title: 'Embedding vs referencing', author: 'ali', tags: ['db', 'modeling'], createdAt: day('2024-03-10', 0),
    comments: [{ user: 'hina', text: 'Helpful', likes: 5 }] },
  { title: 'Aggregation pipelines', author: 'sara', tags: ['db', 'aggregation'], createdAt: day('2024-04-02', 0), comments: [] },
]);

// ---------- Lab 11: departments, projects, 10k employees ----------
const depts = ['Engineering', 'Sales', 'Marketing', 'Finance', 'HR', 'Operations', 'Research', 'Support'];
lab.departments.insertMany(depts.map((name, i) => ({ _id: i + 1, name, location: cities[i % cities.length] })));
lab.projects.insertMany(Array.from({ length: 50 }, (_, i) => ({
  _id: i + 1, name: `Project ${i + 1}`, deptId: 1 + (i % depts.length), budget: 50000 + i * 10000,
  status: pick(['planned', 'active', 'completed']),
})));
const skills = ['sql', 'mongodb', 'node', 'java', 'python', 'excel', 'design', 'sales'];
const employees = [];
for (let i = 1; i <= 10000; i += 1) {
  employees.push({
    empId: i,
    name: `${pick(firstNames)} ${pick(['Khan', 'Malik', 'Raza', 'Shah', 'Iqbal', 'Ahmed'])}`,
    email: `emp${i}@corp.pk`,
    dept: depts[i % depts.length],
    deptId: 1 + (i % depts.length),
    salary: 40000 + Math.floor(rand() * 360000),
    age: 21 + Math.floor(rand() * 40),
    skills: [pick(skills), pick(skills)],
    address: { city: pick(cities) },
    projectIds: [1 + Math.floor(rand() * 50)],
    hireDate: day('2010-01-01', Math.floor(rand() * 5000)),
    active: rand() > 0.1,
  });
}
lab.employees.insertMany(employees);

print(`lab_practice seeded: ${lab.getCollectionNames().sort().join(', ')}`);
