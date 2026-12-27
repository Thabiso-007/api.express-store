const crypto = require("crypto");

const { query } = require("../pool");
const { mapRow, mapRows } = require("../mappers");

/**
 * Add or update a cart line. Duplicate lines (same user + product + color)
 * are merged: the price is refreshed from the product and the quantity is
 * replaced, matching the previous upsert behaviour.
 */
const upsert = async ({ userId, productId, colorId, price, quantity }) => {
  const result = await query(
    `INSERT INTO cart_items (id, user_id, product_id, color_id, price, quantity)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (user_id, product_id, color_id)
     DO UPDATE SET price = EXCLUDED.price, quantity = EXCLUDED.quantity
     RETURNING *`,
    [crypto.randomUUID(), userId, productId, colorId ?? null, price, quantity]
  );
  return mapRow(result.rows[0]);
};

/** All cart lines for a user, with the referenced product and color. */
const findByUser = async (userId) => {
  const result = await query(
    `SELECT c.*,
            p.title, p.slug, p.price AS product_price, p.images, p.category, p.brand,
            col.title AS color_title
       FROM cart_items c
       JOIN products p ON p.id = c.product_id
       LEFT JOIN colors col ON col.id = c.color_id
      WHERE c.user_id = $1
      ORDER BY c.created_at`,
    [userId]
  );
  return result.rows.map((row) => ({
    _id: row.id,
    userId: row.user_id,
    productId: {
      _id: row.product_id,
      title: row.title,
      slug: row.slug,
      price: Number(row.product_price),
      images: row.images,
      category: row.category,
      brand: row.brand,
    },
    color: row.color_id ? { _id: row.color_id, title: row.color_title } : null,
    quantity: row.quantity,
    price: Number(row.price),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
};

const findOneById = async (id, userId) => {
  const result = await query(
    "SELECT * FROM cart_items WHERE id = $1 AND user_id = $2",
    [id, userId]
  );
  return result.rows[0] ? mapRow(result.rows[0]) : null;
};

const updateQuantity = async (id, userId, quantity) => {
  const result = await query(
    `UPDATE cart_items SET quantity = $3 WHERE id = $1 AND user_id = $2 RETURNING *`,
    [id, userId, quantity]
  );
  return result.rows[0] ? mapRow(result.rows[0]) : null;
};

const removeOne = async (id, userId) => {
  const result = await query(
    "DELETE FROM cart_items WHERE id = $1 AND user_id = $2 RETURNING *",
    [id, userId]
  );
  return result.rows[0] ? mapRow(result.rows[0]) : null;
};

const removeAllForUser = async (userId) => {
  const result = await query("DELETE FROM cart_items WHERE user_id = $1", [userId]);
  return result.rowCount;
};

/** Raw cart lines (price/quantity only) used to compute coupon discounts. */
const findPricesByUser = async (userId) => {
  const result = await query(
    "SELECT price, quantity FROM cart_items WHERE user_id = $1",
    [userId]
  );
  return result.rows.map((row) => ({ price: Number(row.price), quantity: row.quantity }));
};

module.exports = {
  upsert,
  findByUser,
  findOneById,
  updateQuantity,
  removeOne,
  removeAllForUser,
  findPricesByUser,
};
