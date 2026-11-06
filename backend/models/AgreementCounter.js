const mongoose = require('mongoose');

// One document per calendar year (_id '2026'), advanced atomically with $inc so two people generating at the same
// instant never get the same reference number. A failed save can leave a gap in the numbers; that is accepted.
const agreementCounterSchema = new mongoose.Schema({
  _id: { type: String },
  seq: { type: Number, default: 0 }
});

module.exports = mongoose.model('AgreementCounter', agreementCounterSchema);
