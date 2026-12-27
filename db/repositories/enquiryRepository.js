const { createCrudRepository } = require("./crudRepository");

const enquiryRepository = createCrudRepository("enquiries", {
  label: "Enquiry",
  fields: ["name", "email", "mobile", "comment", "status"],
});

module.exports = enquiryRepository;
