const createCrudController = require("../../utils/crudController");
const enquiryRepository = require("../../db/repositories/enquiryRepository");

const enquiry = createCrudController(enquiryRepository, {
  label: "Enquiry",
  fields: ["name", "email", "mobile", "comment", "status"],
});

enquiry.createEnquiry = enquiry.create;
enquiry.getallEnquiry = enquiry.getAll;
enquiry.getEnquiry = enquiry.getById;
enquiry.updateEnquiry = enquiry.update;
enquiry.deleteEnquiry = enquiry.remove;

module.exports = { enquiry };
