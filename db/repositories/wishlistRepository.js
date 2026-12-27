const { query } = require("../pool");
const { mapRows } = require("../mappers");

/** All product ids in a user's wishlist. */
const findProductIds = async (userId) => {
  const result = await query(
    "SELECT product_id FROM user_wishlist WHERE user_id = $1 ORDER BY created_at",
    [userId]
  );
  return result.rows.map((row) => row.product_id);
};

/** All wishlist products for a user, newest first. */
const findProducts = async (userId) => {
  const result = await query(
    `SELECT p.*
       FROM user_wishlist w
       JOIN products p ON p.id = w.product_id
      WHERE w.user_id = $1
      ORDER BY w.created_at DESC`,
    [userId]
  );
  return mapRows(result.rows);
};

/** Toggle a product in the wishlist; returns true when it is now present. */
const toggle = async (userId, productId) => {
  const existing = await query(
    "SELECT 1 FROM user_wishlist WHERE user_id = $1 AND product_id = $2",
    [userId, productId]
  );
  if (existing.rowCount > 0) {
    await query(
      "DELETE FROM user_wishlist WHERE user_id = $1 AND product_id = $2",
      [userId, productId]
    );
    return false;
  }
  await query(
    "INSERT INTO user_wishlist (user_id, product_id) VALUES ($1, $2)",
    [userId, productId]
  );
  return true;
};

module.exports = { findProductIds, findProducts, toggle };
