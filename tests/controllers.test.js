const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "controllers-test-secret";
process.env.APP_URL = "https://shop.example.com";
process.env.CLOUD_NAME = "test-cloud";
process.env.CLOUD_API_KEY = "test-key";
process.env.CLOUD_API_SECRET = "test-secret";

const request = require("supertest");
const cloudinary = require("cloudinary").v2;

const app = require("../app");
const { stub, authenticate, uuid, makeUser } = require("./support");
const { generateToken } = require("../utils/jwtToken");
const userRepository = require("../db/repositories/userRepository");
const productRepository = require("../db/repositories/productRepository");
const blogRepository = require("../db/repositories/blogRepository");
const cartRepository = require("../db/repositories/cartRepository");
const couponRepository = require("../db/repositories/couponRepository");
const orderRepository = require("../db/repositories/orderRepository");
const wishlistRepository = require("../db/repositories/wishlistRepository");

// ---------------------------------------------------------------- auth -----
test("login awaits the password comparison (wrong password is rejected)", async (t) => {
  const found = makeUser({ password: "hashed-password" });
  stub(t, userRepository, "findOne", async () => found);
  stub(t, userRepository, "isPasswordMatched", async (hash, password) =>
    password === "correct-password"
  );
  const updates = [];
  stub(t, userRepository, "update", async (id, payload) => {
    updates.push([id, payload]);
    return found;
  });

  const wrong = await request(app)
    .post("/api/user/login")
    .send({ email: "test@example.com", password: "wrong" });
  assert.equal(wrong.status, 401);

  const ok = await request(app)
    .post("/api/user/login")
    .send({ email: "test@example.com", password: "correct-password" });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.ok(ok.body.token);
  assert.equal(ok.body.password, undefined);
  assert.ok(ok.headers["set-cookie"].some((c) => c.startsWith("refreshToken=")));
  assert.equal(updates.length, 1);
  assert.match(updates[0][1].refreshToken, /^[\w-]+\.[\w-]+\.[\w-]+$/);
});

test("admin login handles unknown emails and non-admin users", async (t) => {
  let found = null;
  stub(t, userRepository, "findOne", async () => found);
  stub(t, userRepository, "update", async () => ({}));

  const unknown = await request(app)
    .post("/api/user/admin-login")
    .send({ email: "nobody@example.com", password: "whatever" });
  assert.equal(unknown.status, 401); // old code dereferenced null -> 500

  found = makeUser({ role: "user" });
  stub(t, userRepository, "isPasswordMatched", async () => true);
  const notAdmin = await request(app)
    .post("/api/user/admin-login")
    .send({ email: "test@example.com", password: "correct-password" });
  assert.equal(notAdmin.status, 403);
});

test("register whitelists fields and normalises the email", async (t) => {
  stub(t, userRepository, "existsWithEmailOrMobile", async () => false);
  const creates = [];
  stub(t, userRepository, "create", async (payload) => {
    creates.push(payload);
    return { _id: uuid(), firstName: payload.firstName };
  });

  const res = await request(app).post("/api/user/register").send({
    firstName: "Ada",
    lastName: "Lovelace",
    email: "  ADA@Example.COM ",
    mobile: " 123 ",
    password: "secret123",
    role: "admin",
    isBlocked: true,
    wishlist: ["hack"],
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(creates[0].email, "ada@example.com");
  assert.equal(creates[0].mobile, "123");
  for (const forbidden of ["role", "isBlocked", "wishlist", "refreshToken"]) {
    assert.equal(forbidden in creates[0], false, `${forbidden} was mass-assigned`);
  }
});

test("register rejects duplicate accounts with 409", async (t) => {
  stub(t, userRepository, "existsWithEmailOrMobile", async () => true);
  const res = await request(app).post("/api/user/register").send({
    firstName: "A", lastName: "B", email: "a@b.com", mobile: "1", password: "secret123",
  });
  assert.equal(res.status, 409);
});

test("refresh token sends exactly one response and validates the payload", async (t) => {
  const id = uuid();
  const token = generateToken(id);
  let found = { _id: id };
  stub(t, userRepository, "findOne", async () => found);

  const noCookie = await request(app).get("/api/user/refresh");
  assert.equal(noCookie.status, 401);

  const ok = await request(app).get("/api/user/refresh").set("Cookie", `refreshToken=${token}`);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.ok(ok.body.accessToken);

  found = { _id: uuid() }; // token belongs to a different user
  const mismatch = await request(app)
    .get("/api/user/refresh")
    .set("Cookie", `refreshToken=${token}`);
  assert.equal(mismatch.status, 403); // old code responded twice -> ERR_HTTP_HEADERS_SENT
});

test("logout clears the refresh token", async (t) => {
  const clears = [];
  stub(t, userRepository, "clearRefreshToken", async (token) => {
    clears.push(token);
  });
  const res = await request(app)
    .get("/api/user/logout")
    .set("Cookie", "refreshToken=some.token.value");
  assert.equal(res.status, 204);
  assert.deepEqual(clears, ["some.token.value"]);
  const setCookie = res.headers["set-cookie"][0];
  assert.ok(setCookie.includes("refreshToken=;"));
  assert.ok(setCookie.includes("Expires=Thu, 01 Jan 1970"), "cookie was not expired");
  assert.equal(setCookie.includes("Max-Age=86400"), false);
});

test("password reset returns 400 for an expired token instead of crashing", async (t) => {
  stub(t, userRepository, "resetPasswordWithToken", async () => false);
  const res = await request(app)
    .put("/api/user/reset-password/badtoken")
    .send({ password: "new-password" });
  assert.equal(res.status, 400, JSON.stringify(res.body));
});

test("password reset clears the token and saves the new password", async (t) => {
  let savedPassword;
  stub(t, userRepository, "resetPasswordWithToken", async (token, password) => {
    savedPassword = password;
    return true;
  });
  const res = await request(app)
    .put("/api/user/reset-password/rawtoken")
    .send({ password: "brand-new" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(savedPassword, "brand-new");
});

test("forgot-password never returns the reset token in the response", async (t) => {
  const found = makeUser();
  stub(t, userRepository, "findOne", async () => found);
  stub(t, userRepository, "createPasswordResetToken", () => ({
    resetToken: "raw-reset-token",
    hashedToken: "hashed",
    expires: new Date(Date.now() + 10000),
  }));
  const updates = [];
  stub(t, userRepository, "update", async (id, payload) => {
    updates.push(payload);
    return found;
  });

  const res = await request(app)
    .post("/api/user/forgot-password-token")
    .send({ email: "TEST@Example.com" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.token, undefined);
  assert.equal(JSON.stringify(res.body).includes("raw-reset-token"), false);
  assert.equal(updates[0].passwordResetToken, "hashed");
});

test("updateRole targets :id, not the admin making the request", async (t) => {
  const { token, user } = authenticate(t, { role: "admin" });
  const targetId = uuid();
  const calls = [];
  stub(t, userRepository, "update", async (id, payload) => {
    calls.push([id, payload]);
    return { _id: id, ...payload };
  });
  const res = await request(app)
    .put(`/api/user/role/${targetId}`)
    .set("Authorization", `Bearer ${token}`)
    .send({ role: "admin" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(String(calls[0][0]), String(targetId));
  assert.notEqual(String(calls[0][0]), String(user._id));
});

test("PUT /api/user/:id honours the id and enforces ownership", async (t) => {
  const { token, user } = authenticate(t, { role: "user" });
  const otherId = uuid();
  const calls = [];
  stub(t, userRepository, "update", async (id, payload) => {
    calls.push([id, payload]);
    return { _id: id, ...payload };
  });

  const forbidden = await request(app)
    .put(`/api/user/${otherId}`)
    .set("Authorization", `Bearer ${token}`)
    .send({ firstName: "Hacked" });
  assert.equal(forbidden.status, 403);
  assert.equal(calls.length, 0);

  const own = await request(app)
    .put(`/api/user/${user._id}`)
    .set("Authorization", `Bearer ${token}`)
    .send({ firstName: "Ada" });
  assert.equal(own.status, 200, JSON.stringify(own.body));
  assert.equal(String(calls[0][0]), String(user._id));
  assert.deepEqual(calls[0][1], { firstName: "Ada" });
});

test("getWishList returns the user with wishlist products", async (t) => {
  const { token, user } = authenticate(t);
  stub(t, userRepository, "findById", async () => ({ ...user, wishlist: [] }));
  stub(t, wishlistRepository, "findProducts", async () => [
    { _id: uuid(), title: "Shoe" },
  ]);
  const res = await request(app)
    .get("/api/user/wishlist")
    .set("Authorization", `Bearer ${token}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.wishlist[0].title, "Shoe");
});

// ------------------------------------------------------------- products ----
test("rating uses the postedby field and stores a numeric average", async (t) => {
  const { token, user } = authenticate(t);
  const prodId = uuid();
  stub(t, productRepository, "findById", async () => ({
    _id: prodId,
    ratings: [
      { star: 1, comment: "bad", postedby: uuid() },
      { star: 2, comment: "old", postedby: user._id },
    ],
  }));
  const calls = [];
  stub(t, productRepository, "update", async (id, payload) => {
    calls.push([id, payload]);
    return { _id: id, ...payload };
  });

  const res = await request(app)
    .put("/api/product/rating")
    .set("Authorization", `Bearer ${token}`)
    .send({ star: 5, prodId: String(prodId), comment: "great" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const payload = calls[0][1];
  assert.equal(payload.ratings.length, 2);
  assert.equal(payload.ratings[1].star, 5);
  assert.equal(payload.totalrating, 3); // (1 + 5) / 2
  assert.equal(typeof payload.totalrating, "number");
});

test("rating rejects out-of-range stars", async (t) => {
  const { token } = authenticate(t);
  const res = await request(app)
    .put("/api/product/rating")
    .set("Authorization", `Bearer ${token}`)
    .send({ star: 9, prodId: String(uuid()) });
  assert.equal(res.status, 400);
});

test("updateProduct uses the repository and regenerates the slug", async (t) => {
  const { token } = authenticate(t, { role: "admin" });
  stub(t, productRepository, "findBySlug", async () => null);
  const calls = [];
  stub(t, productRepository, "update", async (id, payload) => {
    calls.push([id, payload]);
    return { _id: id, ...payload };
  });
  const id = uuid();
  const res = await request(app)
    .put(`/api/product/${id}`)
    .set("Authorization", `Bearer ${token}`)
    .send({ title: "Brand New Shoe" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(String(calls[0][0]), String(id));
  assert.equal(calls[0][1].slug, "brand-new-shoe");
});

test("getAllProducts applies pagination and reports the total count", async (t) => {
  stub(t, productRepository, "count", async () => 25);
  stub(t, productRepository, "findAll", async () => [{ title: "Shoe" }]);

  const res = await request(app).get("/api/product/?page=2&limit=5&sort=-price");
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body, [{ title: "Shoe" }]);
  assert.equal(res.headers["x-total-count"], "25");
});

// ---------------------------------------------------------------- blogs ----
test("liking a blog is per-user, toggles, and sends one response", async (t) => {
  const { token, user } = authenticate(t);
  const blogId = uuid();
  let current = {
    _id: blogId,
    likes: [uuid()],
    dislikes: [],
    isLiked: true,
    isDisliked: false,
  };
  stub(t, blogRepository, "findById", async () => current);
  const calls = [];
  stub(t, blogRepository, "update", async (id, payload) => {
    calls.push([id, payload]);
    return { _id: id, ...payload };
  });

  const first = await request(app)
    .put("/api/blog/likes")
    .set("Authorization", `Bearer ${token}`)
    .send({ blogId: String(blogId) });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.likes.length, 2);
  assert.ok(first.body.likes.map(String).includes(String(user._id)));

  current = { ...current, ...calls[0][1] };
  const second = await request(app)
    .put("/api/blog/likes")
    .set("Authorization", `Bearer ${token}`)
    .send({ blogId: String(blogId) });
  assert.equal(second.status, 200);
  assert.equal(second.body.likes.length, 1);
  assert.equal(second.body.likes.map(String).includes(String(user._id)), false);
});

test("getBlog returns the view-incremented row", async (t) => {
  const id = uuid();
  stub(t, blogRepository, "incrementViews", async () => ({ _id: id, numViews: 7 }));
  const res = await request(app).get(`/api/blog/${id}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.numViews, 7);
});

// ----------------------------------------------------------------- cart ----
test("getUserCart returns every cart line", async (t) => {
  const { token } = authenticate(t);
  stub(t, cartRepository, "findByUser", async () => [
    { _id: uuid(), quantity: 1 },
    { _id: uuid(), quantity: 2 },
  ]);
  const res = await request(app)
    .get("/api/user/cart")
    .set("Authorization", `Bearer ${token}`);
  assert.equal(res.status, 200);
  assert.equal(Array.isArray(res.body), true);
  assert.equal(res.body.length, 2);
});

test("userCart reads the price from the database, not the request", async (t) => {
  const { token, user } = authenticate(t);
  const prodId = uuid();
  stub(t, productRepository, "findById", async () => ({ _id: prodId, price: 99, quantity: 10 }));
  const calls = [];
  stub(t, cartRepository, "upsert", async (data) => {
    calls.push(data);
    return { ...data, _id: uuid() };
  });
  const res = await request(app)
    .post("/api/user/cart")
    .set("Authorization", `Bearer ${token}`)
    .send({ productId: String(prodId), quantity: 2, price: 1 });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.price, 99);
  assert.equal(calls[0].price, 99);
  assert.equal(String(calls[0].userId), String(user._id));
});

test("cart quantity can be updated via the repository", async (t) => {
  const { token } = authenticate(t);
  const itemId = uuid();
  stub(t, cartRepository, "updateQuantity", async () => ({ _id: itemId, quantity: 3 }));
  const res = await request(app)
    .put(`/api/user/cart/${itemId}/3`)
    .set("Authorization", `Bearer ${token}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.quantity, 3);
});

test("applyCoupon calculates the discount from cart contents", async (t) => {
  const { token } = authenticate(t);
  stub(t, couponRepository, "findByName", async () => ({
    name: "SAVE10",
    discount: 10,
    expiry: new Date(Date.now() + 60000),
  }));
  stub(t, cartRepository, "findPricesByUser", async () => [
    { price: 20, quantity: 2 },
    { price: 10, quantity: 1 },
  ]);
  const res = await request(app)
    .post("/api/user/cart/apply-coupon")
    .set("Authorization", `Bearer ${token}`)
    .send({ coupon: "save10" });
  assert.equal(res.status, 200);
  assert.equal(res.body.cartTotal, 50);
  assert.equal(res.body.discountAmount, 5);
  assert.equal(res.body.totalAfterDiscount, 45);
});

test("createOrder recomputes prices server-side and updates stock", async (t) => {
  const { token, user } = authenticate(t);
  const p1 = uuid();
  const p2 = uuid();
  stub(t, productRepository, "findByIds", async () => [
    { _id: p1, price: 10, quantity: 100, title: "A" },
    { _id: p2, price: 5, quantity: 100, title: "B" },
  ]);
  const creates = [];
  stub(t, orderRepository, "createOrder", async (payload, stockUpdates) => {
    creates.push([payload, stockUpdates]);
    return { _id: uuid(), ...payload };
  });

  const res = await request(app)
    .post("/api/user/cart/create-order")
    .set("Authorization", `Bearer ${token}`)
    .send({
      shippingInfo: {
        firstName: "A", lastName: "B", address: "1 Main", city: "JHB", state: "Gauteng", pincode: "2000",
      },
      orderItems: [
        { product: String(p1), quantity: 2, price: 1 },
        { product: String(p2), quantity: 1, price: 1 },
      ],
    });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const [order, stockUpdates] = creates[0];
  assert.equal(order.totalPrice, 25);
  assert.equal(order.totalPriceAfterDiscount, 25);
  assert.equal(order.orderItems[0].price, 10);
  assert.equal(String(order.userId), String(user._id));
  assert.equal(stockUpdates.size, 2);
});

test("createOrder refuses to oversell", async (t) => {
  const { token } = authenticate(t);
  const p1 = uuid();
  stub(t, productRepository, "findByIds", async () => [
    { _id: p1, price: 10, quantity: 1, title: "A" },
  ]);
  const res = await request(app)
    .post("/api/user/cart/create-order")
    .set("Authorization", `Bearer ${token}`)
    .send({
      shippingInfo: {
        firstName: "A", lastName: "B", address: "1 Main", city: "JHB", state: "Gauteng", pincode: "2000",
      },
      orderItems: [{ product: String(p1), quantity: 5 }],
    });
  assert.equal(res.status, 400);
  assert.match(res.body.message, /Insufficient stock/);
});

// -------------------------------------------------------------- uploads ----
test("product image uploads are persisted with appendImages", async (t) => {
  const { token } = authenticate(t, { role: "admin" });
  const id = uuid();
  stub(t, cloudinary.uploader, "upload_stream", (options, callback) => {
    const stream = new EventEmitter();
    stream.end = () =>
      callback(null, {
        secure_url: "https://cdn.example.com/image.jpg",
        asset_id: "asset-1",
        public_id: "express-store/products/image",
      });
    return stream;
  });
  stub(t, productRepository, "findById", async () => ({ _id: id }));
  const calls = [];
  stub(t, productRepository, "appendImages", async (productId, urls) => {
    calls.push([productId, urls]);
    return { _id: productId, images: urls };
  });

  const res = await request(app)
    .put(`/api/product/uploads/${id}`)
    .set("Authorization", `Bearer ${token}`)
    .attach("images", Buffer.from("fake-jpeg-bytes"), "photo.jpg");
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const [, urls] = calls[0];
  assert.equal(urls.length, 1);
  assert.equal(urls[0].url, "https://cdn.example.com/image.jpg");
  assert.equal(urls[0].public_id, "express-store/products/image");
});

test("image deletion supports public ids containing slashes", async (t) => {
  const { token } = authenticate(t, { role: "admin" });
  const calls = [];
  stub(t, cloudinary.uploader, "destroy", async (...args) => {
    calls.push(args);
    return { result: "ok" };
  });
  const res = await request(app)
    .delete("/api/uploads/delete-img/express-store/products/image")
    .set("Authorization", `Bearer ${token}`);
  assert.equal(res.status, 200);
  assert.equal(calls[0][0], "express-store/products/image");
});
