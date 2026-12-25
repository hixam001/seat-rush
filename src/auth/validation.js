'use strict';

/**
 * Input validation for auth endpoints (docs/05_APP_FLOW.md, Flow A):
 * valid email (<= 100 chars), password >= 8 chars, name 1-100 chars.
 */

const { ApiError } = require('../errors/codes');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_PASSWORD = 72; // bcrypt only uses the first 72 bytes

function isObject(body) {
  return body !== null && typeof body === 'object' && !Array.isArray(body);
}

function checkEmail(email, problems) {
  if (typeof email !== 'string' || !EMAIL_RE.test(email.trim()) || email.trim().length > 100) {
    problems.push('email must be a valid email address');
    return undefined;
  }
  return email.trim().toLowerCase();
}

function fail(problems) {
  throw new ApiError('VALIDATION_ERROR', `Invalid input: ${problems.join('; ')}.`);
}

function validateRegister(body) {
  if (!isObject(body)) fail(['body must be a JSON object']);
  const problems = [];
  const email = checkEmail(body.email, problems);
  const { password } = body;
  if (typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password) > MAX_PASSWORD) {
    problems.push(`password must be 8-${MAX_PASSWORD} characters`);
  }
  // Contract field is `fullName`; `name` is accepted as an alias.
  const rawName = body.fullName !== undefined ? body.fullName : body.name;
  const fullName = typeof rawName === 'string' ? rawName.trim() : '';
  if (fullName.length < 1 || fullName.length > 100) {
    problems.push('fullName must be 1-100 characters');
  }
  let city = null;
  if (body.city !== undefined && body.city !== null) {
    if (typeof body.city !== 'string' || body.city.trim().length > 50) {
      problems.push('city must be a string of at most 50 characters');
    } else {
      city = body.city.trim() || null;
    }
  }
  if (problems.length > 0) fail(problems);
  return { email, password, fullName, city };
}

function validateLogin(body) {
  if (!isObject(body)) fail(['body must be a JSON object']);
  const problems = [];
  const email = checkEmail(body.email, problems);
  if (typeof body.password !== 'string' || body.password.length === 0) {
    problems.push('password is required');
  }
  if (problems.length > 0) fail(problems);
  return { email, password: body.password };
}

module.exports = { validateRegister, validateLogin };
