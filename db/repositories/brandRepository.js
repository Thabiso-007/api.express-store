const { createCrudRepository } = require("./crudRepository");

const brandRepository = createCrudRepository("brands", {
  label: "Brand",
  fields: ["title"],
});

module.exports = brandRepository;
