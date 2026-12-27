const test = require("node:test");
const assert = require("node:assert/strict");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "unit-test-secret";

const multer = require("multer");
const bcrypt = require("bcryptjs");

const ApiError = require("../utils/apiError");
const {
  assertObjectId,
  isValidId,
  pick,
  requireFields,
  parseIntInRange,
  normalizeEmail,
} = require("../utils/helpers");
const { buildProductQuery } = require("../utils/query");
const { generateToken, verifyToken } = require("../utils/jwtToken");
const { generateRefreshToken } = require("../utils/refreshToken");
const { translateError, errorHandler } = require("../middleware/errorHandler");
const config = require("../config/env");
const userRepository = require("../db/repositories/userRepository");
const cloudinaryUtil = require("../utils/cloudinary");

const sampleUuid = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";

test("ApiError factories carry the right status codes", () => {
  assert.equal(ApiError.badRequest().statusCode, 400);
  assert.equal(ApiError.unauthorized().statusCode, 401);
  assert.equal(ApiError.forbidden().statusCode, 403);
  assert.equal(ApiError.notFound().statusCode, 404);
  assert.equal(ApiError.conflict().statusCode, 409);
  assert.equal(ApiError.badGateway().statusCode, 502);
});

test("helpers validate UUID ids, whitelist fields and bound integers", () => {
  assert.equal(isValidId(sampleUuid), true);
  assert.equal(assertObjectId(sampleUuid), sampleUuid);
  assert.equal(isValidId("save-address"), false);
  assert.throws(() => assertObjectId("save-address"), /Invalid/);

  assert.deepEqual(
    pick({ title: "Shoe", price: 10, role: "admin", empty: undefined }, ["title", "price", "role"]),
    { title: "Shoe", price: 10, role: "admin" }
  );
  assert.deepEqual(pick({ a: 1 }, []), {});
  assert.throws(() => requireFields({ title: "x" }, ["title", "price"]), /price/);
  assert.equal(parseIntInRange(undefined, { field: "page", defaultValue: 1 }), 1);
  assert.throws(() => parseIntInRange("nope", { field: "page", defaultValue: 1 }), /page/);
  assert.throws(() => parseIntInRange(0, { field: "page", defaultValue: 1 }), /page/);
  assert.equal(normalizeEmail("  USER@Example.COM "), "user@example.com");
});

test("buildProductQuery builds safe SQL filters and pagination defaults", () => {
  const defaults = buildProductQuery({});
  assert.equal(defaults.where, "1=1");
  assert.deepEqual(defaults.params, []);
  assert.equal(defaults.page, 1);
  assert.equal(defaults.limit, 12);
  assert.equal(defaults.offset, 0);
  assert.equal(defaults.orderBy, "created_at DESC");

  // Express (qs parser) turns ?price[gte]=10 into { price: { gte: '10' } }.
  const built = buildProductQuery({
    price: { gte: "10" },
    category: "shoes",
    sort: "-price,title",
    page: "2",
    limit: "5",
  });
  assert.match(built.where, /"price" >= \$1/);
  assert.equal(built.params[0], 10);
  assert.match(built.where, /"category" = \$2/);
  assert.equal(built.params[1], "shoes");
  assert.equal(built.orderBy, '"price" DESC, "title" ASC');
  assert.equal(built.limit, 5);
  assert.equal(built.offset, 5);

  assert.throws(() => buildProductQuery({ $where: "1" }), /Invalid filter/);
  assert.throws(() => buildProductQuery({ unknown: "1" }), /Unknown filter/);
  assert.throws(() => buildProductQuery({ price: { regex: "x" } }), /Unsupported filter/);
  assert.throws(() => buildProductQuery({ page: "0" }), /page/);
  assert.throws(() => buildProductQuery({ limit: "1000" }), /limit/);
});

test("access and refresh tokens are signed with the configured secret", () => {
  const decoded = verifyToken(generateToken(sampleUuid));
  assert.equal(decoded.id, sampleUuid);
  assert.equal(
    require("jsonwebtoken").verify(generateRefreshToken(sampleUuid), config.jwt_secret).id,
    sampleUuid
  );
  assert.throws(() => verifyToken("not-a-token"));
});

test("user repository hashes passwords and matches them", async () => {
  const hash = await userRepository.hashPassword("secret");
  assert.notEqual(hash, "secret");
  assert.equal(await userRepository.isPasswordMatched(hash, "secret"), true);
  assert.equal(await userRepository.isPasswordMatched(hash, "wrong"), false);
});

test("user repository password reset token expires in 10 minutes", () => {
  const { resetToken, hashedToken, expires } = userRepository.createPasswordResetToken();
  assert.match(resetToken, /^[a-f0-9]{64}$/);
  assert.equal(hashedToken, userRepository.hashResetToken(resetToken));
  const remaining = new Date(expires).getTime() - Date.now();
  assert.ok(remaining > 9 * 60 * 1000 && remaining <= 10 * 60 * 1000);
});

test("cloudinary util exports the alias the controllers used to import", () => {
  assert.equal(typeof cloudinaryUtil.cloudinaryUploadImg, "function");
  assert.equal(typeof cloudinaryUtil.cloudinaryDeleteImg, "function");
  assert.equal(cloudinaryUtil.cloudinaryUploads, cloudinaryUtil.cloudinaryUploadImg);
});

test("error handler maps PostgreSQL / multer errors", () => {
  const uniqueViolation = new Error("duplicate key");
  uniqueViolation.code = "23505";
  uniqueViolation.detail = "Key (email)=(a@b.com) already exists.";
  assert.equal(translateError(uniqueViolation).statusCode, 409);

  const invalidUuid = new Error("invalid input syntax for type uuid");
  invalidUuid.code = "22P02";
  invalidUuid.column = "id";
  assert.equal(translateError(invalidUuid).statusCode, 400);

  const checkViolation = new Error("check violation");
  checkViolation.code = "23514";
  checkViolation.detail = "discount must be between 1 and 100";
  assert.equal(translateError(checkViolation).message, "discount must be between 1 and 100");

  assert.equal(translateError(new multer.MulterError("LIMIT_FILE_SIZE")).statusCode, 413);
  assert.equal(translateError(ApiError.notFound("x")).statusCode, 404);
  assert.equal(translateError(new Error("unknown")), null);
});

test("error handler hides stack traces in production", () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  const originalError = console.error;
  console.error = () => {};
  try {
    let sent;
    const res = {
      status(code) { sent = { code }; return this; },
      json(body) { sent.body = body; return this; },
    };
    errorHandler(new Error("secret internals"), { method: "GET", originalUrl: "/x" }, res, () => {});
    assert.equal(sent.code, 500);
    assert.equal(sent.body.message, "Internal server error");
    assert.equal(sent.body.stack, undefined);
  } finally {
    console.error = originalError;
    process.env.NODE_ENV = previous;
  }
});
