const CardActivity = require('../../models/CardActivity');
const AuditLog = require('../../models/AuditLog');

// Activity must never fail the request that caused it.
const logActivity = async ({ board, card = null, actor = null, type, data }) => {
  try {
    return await CardActivity.create({ board: board._id || board, card: card ? (card._id || card) : null, actor: actor ? (actor._id || actor) : null, type, data });
  } catch (err) {
    console.error('[boards] Could not record activity:', err.message);
    return null;
  }
};

// Security-relevant events (deletes, member removal) also go to the audit log.
const audit = (req, action, entity, entityId, description) =>
  AuditLog.log({
    user: req.user._id,
    action,
    entity,
    entityId,
    description,
    ipAddress: req.ip,
    userAgent: req.get && req.get('user-agent')
  });

module.exports = { logActivity, audit };
