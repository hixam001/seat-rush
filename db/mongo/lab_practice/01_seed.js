'use strict';

/**
 * MongoDB `lab_practice` database (docs/LAB_MAPPING.md, Labs 7-13): the
 * collections exactly as the lab manuals name them, with fictional data.
 *
 *   Lab 7, 8, 12  students
 *   Lab 9         posts, categories, products, authors, books, members
 *   Lab 10        orders, products
 *   Lab 11        employees (10,000), departments, projects
 *   Lab 13        users, products, orders, categories, reviews
 *
 * Shared names (products, orders, categories) are one collection used by
 * every lab that needs it. Run via db/mongo/setup.js or directly:
 *   node db/mongo/lab_practice/01_seed.js
 */

const { prng } = require('../seed');
const { ensureCollections } = require('../collections');

const DAY = 86400000;
const CITIES = ['Lahore', 'Karachi', 'Islamabad', 'Rawalpindi', 'Faisalabad', 'Multan', 'Peshawar', 'Quetta'];
const FIRST = ['Ali', 'Sara', 'Hamza', 'Ayesha', 'Usman', 'Hira', 'Bilal', 'Zara', 'Omar', 'Maryam', 'Saad', 'Nadia'];
const LAST = ['Khan', 'Malik', 'Raza', 'Qureshi', 'Sheikh', 'Butt', 'Mirza', 'Iqbal', 'Shah', 'Javed'];
const pick = (rnd, arr) => arr[Math.floor(rnd() * arr.length)];
const name = (i) => `${FIRST[i % FIRST.length]} ${LAST[(i * 7) % LAST.length]}`;
const money = (x) => Math.round(x * 100) / 100;

const LAB_COLLECTIONS = {
  students: { indexes: [{ key: { studentId: 1 }, name: 'uq_studentId', unique: true }] },
  categories: {},
  authors: {},
  books: { indexes: [{ key: { authorId: 1 }, name: 'authorId' }] },
  members: {},
  posts: { indexes: [{ key: { categoryId: 1, publishedAt: -1 }, name: 'category_publishedAt' }] },
  products: {
    validator: {
      bsonType: 'object',
      required: ['sku', 'name', 'category', 'price', 'stock'],
      properties: {
        sku: { bsonType: 'string' }, name: { bsonType: 'string' }, category: { bsonType: 'string' },
        price: { bsonType: 'number', minimum: 0 }, stock: { bsonType: ['int', 'long'], minimum: 0 },
      },
    },
    indexes: [
      { key: { sku: 1 }, name: 'uq_sku', unique: true },
      { key: { name: 'text', description: 'text', tags: 'text' }, name: 'txt_products' },
      { key: { category: 1, price: 1 }, name: 'category_price' },
    ],
  },
  users: {
    validator: {
      bsonType: 'object',
      required: ['userId', 'name', 'email'],
      properties: { userId: { bsonType: 'int' }, name: { bsonType: 'string' }, email: { bsonType: 'string', pattern: '^.+@.+$' } },
    },
    indexes: [{ key: { email: 1 }, name: 'uq_email', unique: true }, { key: { userId: 1 }, name: 'uq_userId', unique: true }],
  },
  orders: {
    validator: {
      bsonType: 'object',
      required: ['orderId', 'userId', 'items', 'total', 'status', 'orderDate'],
      properties: {
        items: { bsonType: 'array', minItems: 1 },
        total: { bsonType: 'number', minimum: 0 },
        status: { enum: ['pending', 'shipped', 'delivered', 'cancelled'] },
      },
    },
    indexes: [{ key: { orderId: 1 }, name: 'uq_orderId', unique: true }, { key: { userId: 1, orderDate: -1 }, name: 'user_orderDate' }],
  },
  reviews: { indexes: [{ key: { sku: 1, userId: 1 }, name: 'uq_sku_user', unique: true }] },
  departments: {},
  projects: {},
  employees: {
    indexes: [
      { key: { empId: 1 }, name: 'uq_empId', unique: true },
      { key: { deptId: 1, salary: -1 }, name: 'dept_salary' },
    ],
  },
};

const CATEGORIES = ['electronics', 'books', 'clothing', 'home', 'sports', 'grocery'];
const DEPARTMENTS = ['Engineering', 'Sales', 'Marketing', 'Finance', 'HR', 'Operations', 'Support', 'Research'];

function buildLabData(base = new Date('2026-01-01T00:00:00Z')) {
  const rnd = prng(42);
  const at = (days) => new Date(base.getTime() + days * DAY);

  const students = Array.from({ length: 50 }, (_, i) => ({
    studentId: 1001 + i, name: name(i), age: 18 + (i % 7), major: pick(rnd, ['CS', 'SE', 'AI', 'DS', 'EE']),
    gpa: money(2 + rnd() * 2), city: CITIES[i % 8], courses: ['DBMS', 'OOP', 'Networks', 'OS'].slice(0, 1 + (i % 4)),
    enrolledAt: at(-(i * 13)),
  }));
  const categories = CATEGORIES.map((c, i) => ({ _id: c, name: c[0].toUpperCase() + c.slice(1), parent: i < 3 ? null : 'general' }));
  const authors = Array.from({ length: 10 }, (_, i) => ({ _id: i + 1, name: name(i + 20), country: 'Pakistan', born: 1950 + i * 4 }));
  const books = Array.from({ length: 30 }, (_, i) => ({
    _id: i + 1, title: `Book ${i + 1}: ${pick(rnd, ['Rivers', 'Cities', 'Code', 'Mountains', 'Stars'])}`,
    authorId: 1 + (i % 10), year: 1990 + (i % 30), genres: [pick(rnd, ['fiction', 'history', 'science', 'poetry'])],
  }));
  const members = Array.from({ length: 20 }, (_, i) => ({
    _id: i + 1, name: name(i + 40), joinedAt: at(-i * 30),
    borrowed: [{ bookId: 1 + (i % 30), title: books[i % 30].title, dueAt: at(14 + i) }],
  }));
  const posts = Array.from({ length: 20 }, (_, i) => ({
    _id: i + 1, title: `Post ${i + 1}`, body: 'Practice post body.', categoryId: CATEGORIES[i % 6], author: { name: name(i), userId: 1 + i },
    tags: ['lab9', CATEGORIES[i % 6]], comments: Array.from({ length: i % 4 }, (_, j) => ({ by: name(j + 5), text: 'Nice post', at: at(j) })),
    publishedAt: at(-i),
  }));
  const products = Array.from({ length: 60 }, (_, i) => ({
    sku: `SKU-${String(i + 1).padStart(4, '0')}`, name: `${pick(rnd, ['Smart', 'Classic', 'Eco', 'Pro', 'Mini'])} ${CATEGORIES[i % 6]} item ${i + 1}`,
    category: CATEGORIES[i % 6], price: money(200 + rnd() * 9800), stock: Math.floor(rnd() * 500),
    tags: [CATEGORIES[i % 6], pick(rnd, ['new', 'sale', 'popular'])], description: `Fictional ${CATEGORIES[i % 6]} product for lab practice.`,
  }));
  const users = Array.from({ length: 100 }, (_, i) => ({
    userId: i + 1, name: name(i), email: `user${i + 1}@lab.example`, city: CITIES[i % 8],
    address: { street: `Street ${i + 1}`, city: CITIES[i % 8] }, createdAt: at(-i * 3),
  }));
  const orders = Array.from({ length: 1000 }, (_, i) => {
    const items = Array.from({ length: 1 + (i % 3) }, () => {
      const p = pick(rnd, products);
      return { sku: p.sku, name: p.name, category: p.category, qty: 1 + Math.floor(rnd() * 3), price: p.price };
    });
    return {
      orderId: 50001 + i, userId: 1 + Math.floor(rnd() * 100), items,
      total: money(items.reduce((s, it) => s + it.qty * it.price, 0)),
      status: pick(rnd, ['pending', 'shipped', 'delivered', 'delivered', 'cancelled']), city: pick(rnd, CITIES), orderDate: at(-Math.floor(rnd() * 365)),
    };
  });
  const reviewKeys = new Set();
  const reviews = [];
  while (reviews.length < 300) {
    const sku = pick(rnd, products).sku;
    const userId = 1 + Math.floor(rnd() * 100);
    if (reviewKeys.has(`${sku}:${userId}`)) continue;
    reviewKeys.add(`${sku}:${userId}`);
    reviews.push({ sku, userId, rating: 1 + Math.floor(rnd() * 5), comment: 'Practice review.', createdAt: at(-Math.floor(rnd() * 200)) });
  }
  const departments = DEPARTMENTS.map((d, i) => ({ _id: i + 1, name: d, location: CITIES[i % 8], budget: 5000000 + i * 750000 }));
  const projects = Array.from({ length: 30 }, (_, i) => ({ _id: i + 1, name: `Project ${i + 1}`, deptId: 1 + (i % 8), budget: 250000 + i * 50000, active: i % 5 !== 0 }));
  const employees = Array.from({ length: 10000 }, (_, i) => ({
    empId: 100001 + i, name: name(i), deptId: 1 + (i % 8), salary: 60000 + Math.floor(rnd() * 240000),
    position: pick(rnd, ['Engineer', 'Analyst', 'Manager', 'Associate', 'Lead']), city: pick(rnd, CITIES),
    hireDate: at(-Math.floor(rnd() * 3650)), skills: [pick(rnd, ['SQL', 'Node.js', 'Excel', 'Python', 'MongoDB'])],
    projects: [1 + (i % 30)],
  }));
  return { students, categories, authors, books, members, posts, products, users, orders, reviews, departments, projects, employees };
}

/**
 * Drop and rebuild the lab practice database. Returns per-collection counts.
 *
 * @param {import('mongodb').Db} db - the `lab_practice` database
 */
async function seedLabPractice(db) {
  await db.dropDatabase();
  await ensureCollections(db, LAB_COLLECTIONS);
  const data = buildLabData();
  const counts = {};
  for (const [coll, docs] of Object.entries(data)) {
    for (let i = 0; i < docs.length; i += 5000) {
      await db.collection(coll).insertMany(docs.slice(i, i + 5000), { ordered: false });
    }
    counts[coll] = docs.length;
  }
  return counts;
}

module.exports = { LAB_COLLECTIONS, buildLabData, seedLabPractice };

if (require.main === module) {
  require('../setup').main(['--lab-only']).catch((err) => {
    process.stderr.write(`${err.stack || err}\n`);
    process.exitCode = 1;
  });
}
