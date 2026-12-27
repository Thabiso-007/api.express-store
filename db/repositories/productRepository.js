const crypto = require("crypto");

const { query } = require("../pool");
const { mapRow, mapRows } = require("../mappers");
const ApiError = require("../../utils/apiError");

const PRODUCT_COLUMNS = [
  "id",
  "title",
  "slug",
  "description",
  "price",
  "category",
  "brand",
  "quantity",
  "sold",
  "images",
  "color",
  "tags",
  "ratings",
  "totalrating",
  "created_at",
  "updated_at",
];

const findById = async (id) => {
  const result = await query("SELECT * FROM products WHERE id = $1", [id]);
  return result.rows[0] ? mapRow(result.rows[0]) : null;
};

const findBySlug = async (slug, excludeId) => {
  const result = await query(
    "SELECT id FROM products WHERE slug = $1 AND id <> $2 LIMIT 1",
    [slug, excludeId]
  );
  return result.rows[0] ? result.rows[0].id : null;
};

/** Fetch several products by id (used by order creation stock checks). */
const findByIds = async (ids) => {
  if (!ids.length) return [];
  const result = await query(
    `SELECT * FROM products WHERE id = ANY($1::uuid[])`,
    [ids]
  );
  return mapRows(result.rows);
};

const findAll = async ({ where = "1=1", params = [], orderBy = "created_at DESC", limit, offset } = {}) => {
  const limitClause = Number.isInteger(limit) ? ` LIMIT ${limit}` : "";
  const offsetClause = Number.isInteger(offset) ? ` OFFSET ${offset}` : "";
  const result = await query(
    `SELECT * FROM products WHERE ${where} ORDER BY ${orderBy}${limitClause}${offsetClause}`,
    params
  );
  return mapRows(result.rows);
};

const count = async ({ where = "1=1", params = [] } = {}) => {
  const result = await query(`SELECT COUNT(*)::int AS total FROM products WHERE ${where}`, params);
  return result.rows[0]?.total ?? 0;
};

const create = async (data = {}) => {
  const id = data._id || crypto.randomUUID();
  const result = await query(
    `INSERT INTO products
       (id, title, slug, description, price, category, brand, quantity, sold,
        images, color, tags, ratings, totalrating)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     RETURNING *`,
    [
      id,
      data.title,
      data.slug,
      data.description,
      data.price,
      data.category,
      data.brand,
      data.quantity ?? 0,
      data.sold ?? 0,
      JSON.stringify(data.images || []),
      JSON.stringify(data.color || []),
      data.tags ?? null,
      JSON.stringify(data.ratings || []),
      data.totalrating ?? 0,
    ]
  );
  return mapRow(result.rows[0]);
};

const update = async (id, data = {}) => {
  const assignments = [];
  const params = [id];
  const push = (column, value) => {
    params.push(value);
    assignments.push(`"${column}" = $${params.length}`);
  };

  if (data.title !== undefined) push("title", data.title);
  if (data.slug !== undefined) push("slug", data.slug);
  if (data.description !== undefined) push("description", data.description);
  if (data.price !== undefined) push("price", data.price);
  if (data.category !== undefined) push("category", data.category);
  if (data.brand !== undefined) push("brand", data.brand);
  if (data.quantity !== undefined) push("quantity", data.quantity);
  if (data.sold !== undefined) push("sold", data.sold);
  if (data.tags !== undefined) push("tags", data.tags);
  if (data.totalrating !== undefined) push("totalrating", data.totalrating);
  if (data.images !== undefined) push("images", JSON.stringify(data.images));
  if (data.color !== undefined) push("color", JSON.stringify(data.color));
  if (data.ratings !== undefined) push("ratings", JSON.stringify(data.ratings));

  if (assignments.length === 0) {
    throw ApiError.badRequest("No updatable fields supplied");
  }

  const result = await query(
    `UPDATE products SET ${assignments.join(", ")} WHERE id = $1 RETURNING *`,
    params
  );
  return result.rows[0] ? mapRow(result.rows[0]) : null;
};

const remove = async (id) => {
  const result = await query("DELETE FROM products WHERE id = $1 RETURNING *", [id]);
  return result.rows[0] ? mapRow(result.rows[0]) : null;
};

/** Append uploaded images to a product's image list. */
const appendImages = async (id, urls) => {
  const result = await query(
    `UPDATE products
       SET images = images || $2::jsonb
     WHERE id = $1
     RETURNING *`,
    [id, JSON.stringify(urls)]
  );
  return result.rows[0] ? mapRow(result.rows[0]) : null;
};

module.exports = {
  PRODUCT_COLUMNS,
  findById,
  findByIds,
  findBySlug,
  findAll,
  count,
  create,
  update,
  remove,
  appendImages,
};
