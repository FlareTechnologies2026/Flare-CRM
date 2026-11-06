const mongoose = require('mongoose');

const { Schema } = mongoose;

// A generated vendor agreement. Only a small tracking record is kept: the form values, the company details used and the
// template version. No PDF and no clause text is stored; the PDF is rebuilt from these whenever it is viewed or downloaded
// (the clause text of a released template version never changes, see templates/manifest.json).
// Immutable once created: every field is `immutable: true` except the void trio and `status`, and the hooks below refuse
// any other update and every delete. There is no update route. A revised agreement is a NEW record linked by `supersedes`.
const imm = (def) => ({ ...def, immutable: true });

const agreementSchema = new Schema({
  referenceNumber: imm({ type: String, required: true, unique: true }),
  version: imm({ type: Number, default: 1 }),
  supersedes: imm({ type: Schema.Types.ObjectId, ref: 'Agreement', default: null }),
  status: { type: String, enum: ['generated', 'void'], default: 'generated' },
  templateVersion: imm({ type: String, required: true }),
  // Which document format was generated (derived by the server from the vendor type). Records made before the short
  // format existed have no value and are treated as the full ('enterprise') format.
  agreementFormat: imm({ type: String, enum: ['individual', 'enterprise'] }),
  input: imm({ type: Schema.Types.Mixed, required: true }),
  company: imm({ type: Schema.Types.Mixed, required: true }),
  // Denormalised for the register list
  vendorName: imm({ type: String, required: true }),
  effectiveDate: imm({ type: String, required: true }),
  amountSummary: imm({ type: String, default: '' }),
  paymentArrangement: imm({ type: String, enum: ['one-time', 'recurring', 'milestone'], required: true }),
  createdBy: imm({ type: Schema.Types.ObjectId, ref: 'User', required: true }),
  voidedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  voidedAt: { type: Date },
  voidReason: { type: String, maxlength: 500 }
}, { timestamps: { createdAt: true, updatedAt: false }, strict: 'throw' });

agreementSchema.index({ createdAt: -1 });
agreementSchema.index({ vendorName: 1 });
agreementSchema.index({ status: 1, createdAt: -1 });

const VOID_FIELDS = new Set(['status', 'voidedBy', 'voidedAt', 'voidReason']);

// Only the void service may update, and only the void fields.
const refuseOtherUpdates = function refuse(next) {
  const update = this.getUpdate() || {};
  const keys = [];
  for (const [k, v] of Object.entries(update)) {
    // Mongoose adds $setOnInsert.createdAt to every update when timestamps are on; it does nothing unless the update
    // can insert, and an upsert would create a record outside the generate flow, so that is refused.
    if (k === '$setOnInsert') {
      if (this.getOptions().upsert) return next(new Error('Agreements cannot be edited'));
      continue;
    }
    if (k.startsWith('$')) keys.push(...Object.keys(v || {}));
    else keys.push(k);
  }
  if (keys.length === 0 || keys.some((k) => !VOID_FIELDS.has(k))) return next(new Error('Agreements cannot be edited'));
  return next();
};
for (const op of ['updateOne', 'updateMany', 'findOneAndUpdate']) agreementSchema.pre(op, refuseOtherUpdates);
for (const op of ['replaceOne', 'findOneAndReplace', 'deleteOne', 'deleteMany', 'findOneAndDelete', 'findOneAndRemove']) {
  agreementSchema.pre(op, function refuse(next) { next(new Error('Agreements cannot be changed or deleted')); });
}
agreementSchema.pre('deleteOne', { document: true, query: false }, function refuseDoc(next) { next(new Error('Agreements cannot be deleted')); });

module.exports = mongoose.model('Agreement', agreementSchema);
