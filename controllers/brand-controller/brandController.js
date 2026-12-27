const createCrudController = require("../../utils/crudController");
const brandRepository = require("../../db/repositories/brandRepository");

const brand = createCrudController(brandRepository, {
  label: "Brand",
  fields: ["title"],
});

brand.createBrand = brand.create;
brand.getAllBrand = brand.getAll;
brand.getBrand = brand.getById;
brand.updateBrand = brand.update;
brand.deleteBrand = brand.remove;

module.exports = { brand };
