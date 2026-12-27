const createCrudController = require("../../utils/crudController");
const blogCategoryRepository = require("../../db/repositories/blogCategoryRepository");

const blogcat = createCrudController(blogCategoryRepository, {
  label: "Blog category",
  fields: ["title"],
});

blogcat.createCategory = blogcat.create;
blogcat.getAllCategories = blogcat.getAll;
blogcat.getCategory = blogcat.getById;
blogcat.updateCategory = blogcat.update;
blogcat.deleteCategory = blogcat.remove;

module.exports = { blogcat };
