const crypto = require("crypto");
const bcrypt = require("bcryptjs");

const { query } = require("../pool");
const { mapRow, mapRows, buildSelect } = require("../mappers");
const ApiError = require("../../utils/apiError");

const USERS_COLUMNS = [
  "id",
  "first_name",
  "last_name",
  "email",
  "mobile",
  "password",
  "role",
  "is_blocked",
  "address",
  "refresh_token",
  "password_changed_at",
  "password_reset_token",
  "password_reset_expires",
  "created_at",
  "updated_at",
];

// Columns that must never be returned to clients unless explicitly selected.
const SENSITIVE_COLUMNS = ["password", "refresh_token", "password_reset_token", "password_reset_expires"];

const hashPassword = (password) => bcrypt.hash(password, 10);

const isPasswordMatched = (hash, enteredPassword) => {
  if (!hash || typeof enteredPassword !== "string") return Promise.resolve(false);
  return bcrypt.compare(enteredPassword, hash);
};

/** Generate a password-reset token; returns the raw token (never stored). */
const createPasswordResetToken = () => {
  const resetToken = crypto.randomBytes(32).toString("hex");
  const hashedToken = crypto.createHash("sha256").update(resetToken).digest("hex");
  const expires = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes
  return { resetToken, hashedToken, expires };
};

/** Hash a reset token the same way the token is stored. */
const hashResetToken = (token) =>
  crypto.createHash("sha256").update(String(token)).digest("hex");

const findById = async (id, { select } = {}) => {
  const columns = select ? buildSelect(USERS_COLUMNS, select) : "*";
  const result = await query(`SELECT ${columns} FROM users WHERE id = $1`, [id]);
  return result.rows[0] ? mapRow(result.rows[0]) : null;
};

const findOne = async (filter = {}, { select } = {}) => {
  const columns = select ? buildSelect(USERS_COLUMNS, select) : "*";
  const conditions = [];
  const params = [];
  for (const [key, value] of Object.entries(filter)) {
    params.push(value);
    conditions.push(`"${key}" = $${params.length}`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const result = await query(`SELECT ${columns} FROM users ${where} LIMIT 1`, params);
  return result.rows[0] ? mapRow(result.rows[0]) : null;
};

/** True when a user exists with either the given email or mobile. */
const existsWithEmailOrMobile = async (email, mobile) => {
  const result = await query(
    "SELECT id FROM users WHERE email = $1 OR mobile = $2 LIMIT 1",
    [email, mobile]
  );
  return Boolean(result.rows[0]);
};

const findAll = async ({ select } = {}) => {
  const columns = select ? buildSelect(USERS_COLUMNS, select) : "*";
  const result = await query(`SELECT ${columns} FROM users ORDER BY created_at DESC`);
  return mapRows(result.rows);
};

/**
 * Insert a new user, hashing the password first. `data` uses camelCase keys
 * matching the API; they are mapped to columns here.
 */
const create = async (data = {}) => {
  const id = data._id || crypto.randomUUID();
  const hashed = data.password ? await hashPassword(data.password) : null;
  const result = await query(
    `INSERT INTO users
       (id, first_name, last_name, email, mobile, password, role, is_blocked, address)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING *`,
    [
      id,
      data.firstName,
      data.lastName,
      data.email,
      data.mobile,
      hashed,
      data.role || "user",
      Boolean(data.isBlocked),
      data.address ?? null,
    ]
  );
  return mapRow(result.rows[0]);
};

/**
 * Partial update. `data` uses camelCase keys; unknown keys are ignored.
 * Passwords are hashed before being written.
 */
const update = async (id, data = {}, { select } = {}) => {
  const assignments = [];
  const params = [id];
  const push = (column, value) => {
    params.push(value);
    assignments.push(`"${column}" = $${params.length}`);
  };

  if (data.firstName !== undefined) push("first_name", data.firstName);
  if (data.lastName !== undefined) push("last_name", data.lastName);
  if (data.email !== undefined) push("email", data.email);
  if (data.mobile !== undefined) push("mobile", data.mobile);
  if (data.role !== undefined) push("role", data.role);
  if (data.isBlocked !== undefined) push("is_blocked", Boolean(data.isBlocked));
  if (data.address !== undefined) push("address", data.address);
  if (data.refreshToken !== undefined) push("refresh_token", data.refreshToken);
  if (data.passwordResetToken !== undefined) push("password_reset_token", data.passwordResetToken);
  if (data.passwordResetExpires !== undefined) {
    push("password_reset_expires", data.passwordResetExpires);
  }
  if (data.password) {
    push("password", await hashPassword(data.password));
    push("password_changed_at", new Date());
  }

  if (assignments.length === 0) {
    throw ApiError.badRequest("No updatable fields supplied");
  }

  const columns = select ? buildSelect(USERS_COLUMNS, select) : "*";
  const result = await query(
    `UPDATE users SET ${assignments.join(", ")} WHERE id = $1 RETURNING ${columns}`,
    params
  );
  return result.rows[0] ? mapRow(result.rows[0]) : null;
};

const remove = async (id) => {
  const result = await query("DELETE FROM users WHERE id = $1 RETURNING *", [id]);
  return result.rows[0] ? mapRow(result.rows[0]) : null;
};

/** Clear the refresh token for the user that currently holds it. */
const clearRefreshToken = async (token) => {
  await query("UPDATE users SET refresh_token = NULL WHERE refresh_token = $1", [token]);
};

/**
 * Set the new password and clear the reset token in one statement, but only
 * when the token is valid (matches and not expired).
 */
const resetPasswordWithToken = async (rawToken, newPassword) => {
  const hashedToken = hashResetToken(rawToken);
  const result = await query(
    `UPDATE users
       SET password = $2,
           password_reset_token = NULL,
           password_reset_expires = NULL,
           password_changed_at = now()
     WHERE password_reset_token = $1
       AND password_reset_expires > now()
     RETURNING id`,
    [hashedToken, await hashPassword(newPassword)]
  );
  return result.rowCount > 0;
};

module.exports = {
  USERS_COLUMNS,
  SENSITIVE_COLUMNS,
  hashPassword,
  isPasswordMatched,
  createPasswordResetToken,
  hashResetToken,
  findById,
  findOne,
  existsWithEmailOrMobile,
  findAll,
  create,
  update,
  remove,
  clearRefreshToken,
  resetPasswordWithToken,
};
