const { createCrudRepository } = require("./crudRepository");

const blogCategoryRepository = createCrudRepository("blog_categories", {
  label: "Blog category",
  fields: ["title"],
});

module.exports = blogCategoryRepository;
