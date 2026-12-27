const { query } = require("../pool");
const { mapRow } = require("../mappers");

const findByName = async (name) => {
  const result = await query("SELECT * FROM coupons WHERE name = $1 LIMIT 1", [name]);
  return result.rows[0] ? mapRow(result.rows[0]) : null;
};

module.exports = { findByName };
