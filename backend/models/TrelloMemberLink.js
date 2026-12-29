const mongoose = require('mongoose');

const { Schema } = mongoose;

// A member of a linked Trello board and the CRM user they are (null until a superadmin maps them).
const trelloMemberLinkSchema = new Schema({
  trelloMemberId: { type: String, required: true, unique: true },
  trelloUsername: { type: String },
  trelloFullName: { type: String },
  user: { type: Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: true });

// One Trello member per CRM user. Partial, because many members can be unmapped (null) at once.
trelloMemberLinkSchema.index({ user: 1 }, { unique: true, partialFilterExpression: { user: { $type: 'objectId' } } });

module.exports = mongoose.model('TrelloMemberLink', trelloMemberLinkSchema);
