const createCrudController = require("../../utils/crudController");
const colorRepository = require("../../db/repositories/colorRepository");

const color = createCrudController(colorRepository, {
  label: "Color",
  fields: ["title"],
});

color.createColor = color.create;
color.getallColor = color.getAll;
color.getColor = color.getById;
color.updateColor = color.update;
color.deleteColor = color.remove;

module.exports = { color };
