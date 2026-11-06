const mongoose = require('mongoose');

// The legal contracting entity printed on every agreement. A single document (_id 'company'); only the superadmin-only
// route writes it and every change is audited. Nothing is seeded: a superadmin enters the details in the app, and
// generating is blocked until `verified` is true.
const companyProfileSchema = new mongoose.Schema({
  _id: { type: String },
  legalName: { type: String, trim: true, maxlength: 200 },
  brandName: { type: String, trim: true, maxlength: 100 },
  cin: { type: String, trim: true, uppercase: true, maxlength: 30 },
  // Legal address: parties block, notices, jurisdiction.
  registeredOffice: { type: String, trim: true, maxlength: 400 },
  // Display only: the city shown in the header and footer. Never the registered office.
  letterheadLocation: { type: String, trim: true, maxlength: 100 },
  website: { type: String, trim: true, maxlength: 100 },
  founderName: { type: String, trim: true, maxlength: 100 },
  founderDesignation: { type: String, trim: true, maxlength: 100 },
  referencePrefix: { type: String, trim: true, uppercase: true, maxlength: 10 },
  noticesEmail: { type: String, trim: true, lowercase: true, maxlength: 200 },
  verified: { type: Boolean, default: false },
  verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  verifiedAt: { type: Date },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

module.exports = mongoose.model('CompanyProfile', companyProfileSchema);
