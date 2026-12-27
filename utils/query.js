const ApiError = require("./apiError");
const { parseIntInRange } = require("./helpers");

/** Only these product fields can be used as filters / sort keys / projections. */
const FILTERABLE_FIELDS = [
  "title",
  "slug",
  "description",
  "category",
  "brand",
  "price",
  "quantity",
  "sold",
  "totalrating",
  "tags",
  "color",
];
const NUMERIC_FIELDS = ["price", "quantity", "sold", "totalrating"];
const OPERATORS = ["gte", "gt", "lte", "lt", "eq", "ne", "in", "nin"];
const PAGINATION_FIELDS = ["page", "sort", "limit", "fields"];
const FORBIDDEN_KEYS = ["__proto__", "constructor", "prototype"];

const assertSafeKey = (key) => {
  if (typeof key !== "string" || key.startsWith("$") || FORBIDDEN_KEYS.includes(key)) {
    throw ApiError.badRequest("Invalid filter");
  }
};

const coerce = (field, value) => {
  if (NUMERIC_FIELDS.includes(field)) {
    const number = Number(value);
    if (!Number.isFinite(number)) {
      throw ApiError.badRequest(`Filter ${field} must be a number`);
    }
    return number;
  }
  if (typeof value === "object" && value !== null) {
    throw ApiError.badRequest(`Invalid value for filter ${field}`);
  }
  return value;
};

/**
 * Translate one filter condition into a SQL fragment. `params` accumulates
 * the bound values so every comparison is parameterised.
 */
const parseCondition = (field, raw, params) => {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    params.push(coerce(field, raw));
    return `"${field}" = $${params.length}`;
  }

  const conditions = [];
  for (const [operator, value] of Object.entries(raw)) {
    assertSafeKey(operator);
    if (!OPERATORS.includes(operator)) {
      throw ApiError.badRequest(`Unsupported filter operator: ${operator}`);
    }
    if (operator === "in" || operator === "nin") {
      const list = Array.isArray(value)
        ? value
        : String(value)
            .split(",")
            .map((item) => item.trim());
      params.push(list.map((item) => coerce(field, item)));
      const operatorSql = operator === "in" ? "= ANY" : "<> ALL";
      conditions.push(`"${field}" ${operatorSql} $${params.length}::text[]`);
    } else {
      const sqlOperator =
        operator === "eq" ? "=" : operator === "ne" ? "<>" : operator === "gte" ? ">=" : operator === "gt" ? ">" : operator === "lte" ? "<=" : "<";
      params.push(coerce(field, value));
      conditions.push(`"${field}" ${sqlOperator} $${params.length}`);
    }
  }
  return conditions.join(" AND ");
};

/**
 * Build a safe SQL query for the product listing endpoint from the request
 * query string. Supports `price[gte]=100`, `category=shoes`, `sort=-price,title`,
 * `fields=title,price`, `page=2&limit=20`.
 *
 * Returns `{ where, params, orderBy, limit, offset, page }` where `where` is a
 * SQL WHERE fragment (or `1=1` when no filters are present).
 */
const buildProductQuery = (query = {}) => {
  const params = [];
  const conditions = [];

  for (const [key, value] of Object.entries(query)) {
    if (PAGINATION_FIELDS.includes(key)) continue;
    assertSafeKey(key);
    if (!FILTERABLE_FIELDS.includes(key)) {
      throw ApiError.badRequest(`Unknown filter field: ${key}`);
    }
    // Legacy clients sometimes send a JSON encoded operator object.
    let parsed = value;
    if (typeof value === "string" && /^\{.*\}$/.test(value.trim())) {
      try {
        parsed = JSON.parse(value);
      } catch {
        throw ApiError.badRequest(`Invalid JSON in filter ${key}`);
      }
    }
    conditions.push(parseCondition(key, parsed, params));
  }

  let orderBy = "created_at DESC";
  if (query.sort !== undefined) {
    const parts = String(query.sort)
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    orderBy = parts
      .map((part) => {
        const field = part.startsWith("-") ? part.slice(1) : part;
        if (!FILTERABLE_FIELDS.includes(field) && field !== "createdAt" && field !== "updatedAt") {
          throw ApiError.badRequest(`Unknown sort field: ${field}`);
        }
        const column = field === "createdAt" ? "created_at" : field === "updatedAt" ? "updated_at" : field;
        return part.startsWith("-") ? `"${column}" DESC` : `"${column}" ASC`;
      })
      .join(", ");
  }

  const page = parseIntInRange(query.page, { field: "page", defaultValue: 1, min: 1 });
  const limit = parseIntInRange(query.limit, { field: "limit", defaultValue: 12, min: 1, max: 100 });
  const offset = (page - 1) * limit;

  return {
    where: conditions.length ? conditions.join(" AND ") : "1=1",
    params,
    orderBy,
    limit,
    offset,
    page,
  };
};

module.exports = { buildProductQuery, FILTERABLE_FIELDS };
