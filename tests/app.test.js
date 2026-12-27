const test = require("node:test");
const assert = require("node:assert/strict");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "app-test-secret";

const request = require("supertest");

const app = require("../app");
const { stub, authenticate, uuid, makeUser } = require("./support");
const { generateToken } = require("../utils/jwtToken");
const userRepository = require("../db/repositories/userRepository");
const blogCategoryRepository = require("../db/repositories/blogCategoryRepository");
const categoryRepository = require("../db/repositories/categoryRepository");

test("root, health and 404 endpoints", async () => {
  const root = await request(app).get("/");
  assert.equal(root.status, 200);
  assert.equal(root.body.status, "running");

  const health = await request(app).get("/api/health");
  assert.equal(health.status, 200);
  assert.equal(health.body.status, "ok");
  assert.equal(typeof health.body.database, "string");

  const missing = await request(app).get("/api/does-not-exist");
  assert.equal(missing.status, 404);
  assert.match(missing.body.message, /Cannot GET/);
});

test("auth middleware returns 401 for missing or invalid tokens", async () => {
  const noToken = await request(app).get("/api/user/cart");
  assert.equal(noToken.status, 401);
  assert.match(noToken.body.message, /no token/i);

  const badToken = await request(app)
    .get("/api/user/cart")
    .set("Authorization", "Bearer not.a.jwt");
  assert.equal(badToken.status, 401);

  const wrongScheme = await request(app)
    .get("/api/user/cart")
    .set("Authorization", "Token abc");
  assert.equal(wrongScheme.status, 401);
});

test("auth middleware rejects blocked users and unknown users", async (t) => {
  const id = uuid();
  const token = generateToken(id);
  let result = { ...makeUser({ _id: id }), isBlocked: true };
  stub(t, userRepository, "findById", async () => result);

  const blocked = await request(app)
    .get("/api/user/cart")
    .set("Authorization", `Bearer ${token}`);
  assert.equal(blocked.status, 403);

  result = null;
  const unknown = await request(app)
    .get("/api/user/cart")
    .set("Authorization", `Bearer ${token}`);
  assert.equal(unknown.status, 401);
});

test("specific user routes are not shadowed by PUT /:id", async (t) => {
  const { token, user } = authenticate(t);
  const calls = [];
  stub(t, userRepository, "update", async (id, payload) => {
    calls.push([id, payload]);
    return { _id: id, ...payload };
  });

  const address = await request(app)
    .put("/api/user/save-address")
    .set("Authorization", `Bearer ${token}`)
    .send({ address: "1 Main St" });
  assert.equal(address.status, 200, JSON.stringify(address.body));
  assert.deepEqual(calls[0][1], { address: "1 Main St" });

  const password = await request(app)
    .put("/api/user/update-password")
    .set("Authorization", `Bearer ${token}`)
    .send({ password: "new-password" });
  assert.equal(password.status, 200, JSON.stringify(password.body));
  assert.equal(password.body.message, "Password updated");
});

test("admin-only routes are protected", async (t) => {
  const userId = uuid();
  const adminId = uuid();
  const userToken = generateToken(userId);
  const adminToken = generateToken(adminId);
  stub(t, userRepository, "findById", async (id) => ({
    ...makeUser({ _id: id }),
    role: String(id) === String(adminId) ? "admin" : "user",
  }));
  stub(t, userRepository, "findAll", async () => []);

  const allUsers = await request(app)
    .get("/api/user/all")
    .set("Authorization", `Bearer ${userToken}`);
  assert.equal(allUsers.status, 403);

  const enquiries = await request(app)
    .get("/api/enquiry/")
    .set("Authorization", `Bearer ${userToken}`);
  assert.equal(enquiries.status, 403);

  const coupons = await request(app)
    .get("/api/coupon/")
    .set("Authorization", `Bearer ${userToken}`);
  assert.equal(coupons.status, 403);

  const anonymousEnquiries = await request(app).get("/api/enquiry/");
  assert.equal(anonymousEnquiries.status, 401);

  const adminAll = await request(app)
    .get("/api/user/all")
    .set("Authorization", `Bearer ${adminToken}`);
  assert.equal(adminAll.status, 200);
});

test("blog category routes are mounted before blog /:id", async (t) => {
  stub(t, blogCategoryRepository, "findAll", async () => [
    { _id: uuid(), title: "News" },
  ]);

  const all = await request(app).get("/api/blog/category/all");
  assert.equal(all.status, 200, JSON.stringify(all.body));
  assert.equal(all.body[0].title, "News");

  const root = await request(app).get("/api/blog/category");
  assert.equal(root.status, 200);
});

test("malformed ids and filters produce 400 instead of 500", async () => {
  const badId = await request(app).get("/api/product/not-a-uuid");
  assert.equal(badId.status, 400);

  const badFilter = await request(app).get("/api/product/?price[gte]=abc");
  assert.equal(badFilter.status, 400, JSON.stringify(badFilter.body));

  const unknownFilter = await request(app).get("/api/product/?hack=1");
  assert.equal(unknownFilter.status, 400);
});

test("missing fields are rejected before the database is touched", async (t) => {
  const { token } = authenticate(t, { role: "admin" });
  const create = await request(app)
    .post("/api/product/create")
    .set("Authorization", `Bearer ${token}`)
    .send({ title: "Incomplete" });
  assert.equal(create.status, 400);
  assert.match(create.body.message, /Missing required field/);
});

test("duplicate key errors return 409", async (t) => {
  const { token } = authenticate(t, { role: "admin" });
  stub(t, categoryRepository, "create", async () => {
    const error = new Error("duplicate key value violates unique constraint");
    error.code = "23505";
    error.detail = "Key (title)=(Shoes) already exists.";
    throw error;
  });
  const res = await request(app)
    .post("/api/category/create")
    .set("Authorization", `Bearer ${token}`)
    .send({ title: "Shoes" });
  assert.equal(res.status, 409);
  assert.match(res.body.message, /already exists/);
});
