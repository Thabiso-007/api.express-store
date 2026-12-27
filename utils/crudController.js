const asyncHandler = require("express-async-handler");

const ApiError = require("./apiError");
const { assertObjectId, pick } = require("./helpers");

/**
 * Shared CRUD implementation for the simple lookup collections (category,
 * brand, blog category, color, coupon, enquiry). Every handler:
 *  - validates the UUID id,
 *  - whitelists writable fields (no mass assignment),
 *  - returns 404 instead of `null` with a 200,
 *  - lets the global error handler map unique-constraint violations to 409.
 *
 * `repository` is a CRUD repository created by `db/repositories/crudRepository`.
 */
const createCrudController = (repository, options = {}) => {
  const { label = "Resource", fields = [] } = options;

  const create = asyncHandler(async (req, res) => {
    const doc = await repository.create(pick(req.body, fields));
    res.status(201).json(doc);
  });

  const getAll = asyncHandler(async (req, res) => {
    const docs = await repository.findAll();
    res.status(200).json(docs);
  });

  const getById = asyncHandler(async (req, res) => {
    const id = assertObjectId(req.params.id, `${label} id`);
    const doc = await repository.findById(id);
    if (!doc) throw ApiError.notFound(`${label} not found`);
    res.status(200).json(doc);
  });

  const update = asyncHandler(async (req, res) => {
    const id = assertObjectId(req.params.id, `${label} id`);
    const payload = pick(req.body, fields);
    if (Object.keys(payload).length === 0) {
      throw ApiError.badRequest("No updatable fields supplied");
    }
    const doc = await repository.update(id, payload);
    if (!doc) throw ApiError.notFound(`${label} not found`);
    res.status(200).json(doc);
  });

  const remove = asyncHandler(async (req, res) => {
    const id = assertObjectId(req.params.id, `${label} id`);
    const doc = await repository.remove(id);
    if (!doc) throw ApiError.notFound(`${label} not found`);
    res.status(200).json(doc);
  });

  return { create, getAll, getById, update, remove };
};

module.exports = createCrudController;
