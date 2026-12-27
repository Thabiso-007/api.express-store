const { createCrudRepository } = require("./crudRepository");

const colorRepository = createCrudRepository("colors", {
  label: "Color",
  fields: ["title"],
});

module.exports = colorRepository;
