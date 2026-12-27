const { createCrudRepository } = require("./crudRepository");

const couponCrudRepository = createCrudRepository("coupons", {
  label: "Coupon",
  fields: ["name", "expiry", "discount"],
});

module.exports = couponCrudRepository;
