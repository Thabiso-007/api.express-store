const { createCrudRepository } = require("./crudRepository");

const categoryRepository = createCrudRepository("categories", {
  label: "Category",
  fields: ["title"],
});

module.exports = categoryRepository;
