const { query } = require("../pool");
const { mapRow, mapRows } = require("../mappers");
const ApiError = require("../../utils/apiError");

/**
 * Generic CRUD repository for the simple lookup tables (category, brand,
 * blog category, color, coupon, enquiry). `fields` lists the writable
 * columns; every statement is parameterised and column names come from the
 * fixed allow-list, never from user input.
 */
const createCrudRepository = (table, options = {}) => {
  const { label = "Resource", fields = [], orderBy = "created_at DESC" } = options;

  const create = async (data = {}) => {
    const keys = fields.filter((field) => data[field] !== undefined);
    if (keys.length === 0) {
      throw ApiError.badRequest("No fields supplied");
    }
    const placeholders = keys.map((_, index) => `$${index + 1}`).join(", ");
    const columns = keys.map((key) => `"${key}"`).join(", ");
    const result = await query(
      `INSERT INTO "${table}" (${columns}) VALUES (${placeholders}) RETURNING *`,
      keys.map((key) => data[key])
    );
    return mapRow(result.rows[0]);
  };

  const findAll = async () => {
    const result = await query(`SELECT * FROM "${table}" ORDER BY ${orderBy}`);
    return mapRows(result.rows);
  };

  const findById = async (id) => {
    const result = await query(`SELECT * FROM "${table}" WHERE id = $1`, [id]);
    return result.rows[0] ? mapRow(result.rows[0]) : null;
  };

  const update = async (id, data = {}) => {
    const keys = fields.filter((field) => data[field] !== undefined);
    if (keys.length === 0) {
      throw ApiError.badRequest("No updatable fields supplied");
    }
    const setClause = keys
      .map((key, index) => `"${key}" = $${index + 2}`)
      .join(", ");
    const result = await query(
      `UPDATE "${table}" SET ${setClause}, updated_at = now() WHERE id = $1 RETURNING *`,
      [id, ...keys.map((key) => data[key])]
    );
    return result.rows[0] ? mapRow(result.rows[0]) : null;
  };

  const remove = async (id) => {
    const result = await query(`DELETE FROM "${table}" WHERE id = $1 RETURNING *`, [id]);
    return result.rows[0] ? mapRow(result.rows[0]) : null;
  };

  return { label, table, create, findAll, findById, update, remove };
};

module.exports = { createCrudRepository };
