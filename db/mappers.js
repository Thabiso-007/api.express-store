/**
 * Map a PostgreSQL row (snake_case columns) to the JSON shape the API has
 * always returned (camelCase fields, `_id` for the primary key). Numeric
 * columns come back as strings from `pg`, so they are coerced back to numbers.
 */
const NUMERIC_COLUMNS = new Set([
  "price",
  "discount",
  "total_price",
  "total_price_after_discount",
  "totalrating",
]);

const toCamel = (key) => key.replace(/_([a-z0-9])/g, (_, char) => char.toUpperCase());

const mapRow = (row) => {
  if (!row) return row;
  const mapped = {};
  for (const [key, value] of Object.entries(row)) {
    if (key === "id") {
      mapped._id = value;
      continue;
    }
    const camel = toCamel(key);
    mapped[camel] = NUMERIC_COLUMNS.has(key) && value !== null ? Number(value) : value;
  }
  return mapped;
};

const mapRows = (rows) => (rows || []).map(mapRow);

/** Build a SELECT column list, excluding the given column names. */
const buildSelect = (columns, exclude = []) => {
  const excluded = new Set(exclude);
  const parts = [];
  for (const column of columns) {
    if (!excluded.has(column)) parts.push(`"${column}"`);
  }
  return parts.join(", ");
};

module.exports = { mapRow, mapRows, buildSelect, NUMERIC_COLUMNS };
