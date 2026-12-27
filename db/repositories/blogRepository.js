const crypto = require("crypto");

const { query } = require("../pool");
const { mapRow, mapRows } = require("../mappers");
const ApiError = require("../../utils/apiError");

const findById = async (id) => {
  const result = await query("SELECT * FROM blogs WHERE id = $1", [id]);
  return result.rows[0] ? mapRow(result.rows[0]) : null;
};

const findAll = async () => {
  const result = await query("SELECT * FROM blogs ORDER BY created_at DESC");
  return mapRows(result.rows);
};

const create = async (data = {}) => {
  const id = data._id || crypto.randomUUID();
  const result = await query(
    `INSERT INTO blogs
       (id, title, description, category, num_views, is_liked, is_disliked,
        likes, dislikes, images, author)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING *`,
    [
      id,
      data.title,
      data.description,
      data.category,
      data.numViews ?? 0,
      Boolean(data.isLiked),
      Boolean(data.isDisliked),
      JSON.stringify(data.likes || []),
      JSON.stringify(data.dislikes || []),
      JSON.stringify(data.images || []),
      data.author || "Admin",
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
  if (data.description !== undefined) push("description", data.description);
  if (data.category !== undefined) push("category", data.category);
  if (data.author !== undefined) push("author", data.author);
  if (data.isLiked !== undefined) push("is_liked", Boolean(data.isLiked));
  if (data.isDisliked !== undefined) push("is_disliked", Boolean(data.isDisliked));
  if (data.likes !== undefined) push("likes", JSON.stringify(data.likes));
  if (data.dislikes !== undefined) push("dislikes", JSON.stringify(data.dislikes));
  if (data.images !== undefined) push("images", JSON.stringify(data.images));

  if (assignments.length === 0) {
    throw ApiError.badRequest("No updatable fields supplied");
  }

  const result = await query(
    `UPDATE blogs SET ${assignments.join(", ")} WHERE id = $1 RETURNING *`,
    params
  );
  return result.rows[0] ? mapRow(result.rows[0]) : null;
};

const remove = async (id) => {
  const result = await query("DELETE FROM blogs WHERE id = $1 RETURNING *", [id]);
  return result.rows[0] ? mapRow(result.rows[0]) : null;
};

/** Increment the view counter and return the updated row. */
const incrementViews = async (id) => {
  const result = await query(
    "UPDATE blogs SET num_views = num_views + 1 WHERE id = $1 RETURNING *",
    [id]
  );
  return result.rows[0] ? mapRow(result.rows[0]) : null;
};

/** Append uploaded images to a blog's image list. */
const appendImages = async (id, urls) => {
  const result = await query(
    `UPDATE blogs SET images = images || $2::jsonb WHERE id = $1 RETURNING *`,
    [id, JSON.stringify(urls)]
  );
  return result.rows[0] ? mapRow(result.rows[0]) : null;
};

module.exports = {
  findById,
  findAll,
  create,
  update,
  remove,
  incrementViews,
  appendImages,
};
