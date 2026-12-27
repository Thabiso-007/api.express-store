/**
 * Test helpers. Repositories are stubbed at the function level so the suite
 * exercises real routing / controller code without needing a PostgreSQL
 * server.
 */
const crypto = require("crypto");

const userRepository = require("../db/repositories/userRepository");

/** Replace a property for the lifetime of a single test. */
const stub = (t, object, key, replacement) => {
  const original = object[key];
  object[key] = replacement;
  t.after(() => {
    object[key] = original;
  });
};

const uuid = () => crypto.randomUUID();

const makeUser = (overrides = {}) => ({
  _id: uuid(),
  firstName: "Test",
  lastName: "User",
  email: "test@example.com",
  mobile: "0000000000",
  role: "user",
  isBlocked: false,
  ...overrides,
});

/** Stub the auth middleware's userRepository.findById lookup and return a token. */
const authenticate = (t, overrides = {}) => {
  const { generateToken } = require("../utils/jwtToken");
  const user = makeUser(overrides);
  stub(t, userRepository, "findById", async () => user);
  const token = generateToken(user._id);
  return { user, token };
};

module.exports = { stub, uuid, makeUser, authenticate };
