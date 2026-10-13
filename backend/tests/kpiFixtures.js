// Shared helpers for the KPI / boards database tests (not a test file itself).
const mongoose = require('mongoose');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(32);
process.env.RESEND_API_KEY = process.env.RESEND_API_KEY || 're_test';
process.env.RESEND_BASE_URL = process.env.RESEND_BASE_URL || 'http://127.0.0.1:9';

require('../models');
const User = require('../models/User');
const Board = require('../models/Board');
const BoardList = require('../models/BoardList');
const Card = require('../models/Card');
const CardComment = require('../models/CardComment');
const CardActivity = require('../models/CardActivity');
const CardCompletion = require('../models/CardCompletion');
const Lead = require('../models/Lead');
const Investor = require('../models/Investor');
const AuditLog = require('../models/AuditLog');
const KpiDefinition = require('../models/KpiDefinition');
const KpiAssignment = require('../models/KpiAssignment');
const KpiPeriodResult = require('../models/KpiPeriodResult');

let seq = 0;
const next = () => ++seq;
const oid = () => new mongoose.Types.ObjectId();

const mkUser = (email, over = {}) => User.create({ firstName: 'Una', lastName: String(email).split('@')[0], email, password: 'secret12', role: 'fte', ...over });

// members: [{ user, role }] (users or ids). The creator is any id: tests rarely care.
const mkBoard = (over = {}) => {
  const n = next();
  const members = (over.members || []).map((m) => (m && m.user ? { user: m.user._id || m.user, role: m.role || 'member' } : { user: (m && m._id) || m, role: 'member' }));
  return Board.create({ name: `Board ${n}`, createdBy: oid(), ...over, members });
};

// BoardList. Defaults to a plain "To Do" list at the end of the board.
const mkList = (board, over = {}) => {
  const n = next();
  return BoardList.create({ board: board._id, name: `List ${n}`, position: n * 1024, ...over });
};

// A card. Pass `list` in `over` to place it; otherwise it goes in a default list created once per board.
// Legacy `status` is still accepted so older tests read naturally: 'done' sets doneAt, anything else is ignored.
const defaultLists = new Map();
const mkCard = async (board, assignees, over = {}) => {
  const { status, list, ...rest } = over;
  let listDoc = list;
  if (!listDoc) {
    const k = String(board._id);
    if (!defaultLists.has(k)) defaultLists.set(k, mkList(board, { name: 'To Do' }));
    listDoc = await defaultLists.get(k);
  }
  if (status === 'done' && !rest.doneAt) rest.doneAt = new Date();
  return Card.create({
    title: `Card ${next()}`,
    board: board._id,
    list: listDoc._id,
    position: next() * 1024,
    createdBy: (assignees[0] && assignees[0]._id) || oid(),
    assignees: assignees.map((a) => a._id || a),
    ...rest
  });
};
const mkLead = (over = {}) => Lead.create({ firstName: 'Lee', lastName: 'Lead', email: `lead${next()}@x.com`, company: 'Co', category: 'general_marketing', ...over });
const mkInvestor = (over = {}) => Investor.create({ firstName: 'Ina', lastName: 'Inv', email: `inv${next()}@x.com`, ...over });

// a CardCompletion row, written the way the services write it
const mkCompletion = (assignees, doneAt, deadline = null, over = {}) =>
  CardCompletion.create({ card: oid(), board: oid(), title: `Done ${next()}`, assignees: assignees.map((a) => a._id || a), doneAt, deadline, onTime: deadline ? doneAt.getTime() <= deadline.getTime() : null, ...over });

const clearAll = async () => {
  defaultLists.clear();
  await Promise.all([
    User.deleteMany({}), Board.deleteMany({}), BoardList.deleteMany({}), Card.deleteMany({}), CardComment.deleteMany({}),
    CardActivity.deleteMany({}), CardCompletion.deleteMany({}), Lead.deleteMany({}),
    Investor.deleteMany({}), AuditLog.deleteMany({}), KpiDefinition.deleteMany({}), KpiAssignment.deleteMany({}), KpiPeriodResult.deleteMany({})
  ]);
};

// October 2026 in IST, as UTC instants
const OCT = { start: new Date('2026-09-30T18:30:00Z'), end: new Date('2026-10-31T18:30:00Z') };

module.exports = {
  mongoose, oid, mkUser, mkBoard, mkList, mkCard, mkLead, mkInvestor, mkCompletion, clearAll, OCT,
  models: { User, Board, BoardList, Card, CardComment, CardActivity, CardCompletion, Lead, Investor, AuditLog, KpiDefinition, KpiAssignment, KpiPeriodResult }
};
