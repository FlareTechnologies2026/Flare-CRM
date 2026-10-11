// Shared helpers for the KPI database tests (not a test file itself).
const mongoose = require('mongoose');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(32);
process.env.RESEND_API_KEY = process.env.RESEND_API_KEY || 're_test';
process.env.RESEND_BASE_URL = process.env.RESEND_BASE_URL || 'http://127.0.0.1:9';

require('../models');
const User = require('../models/User');
const Project = require('../models/Project');
const Card = require('../models/Card');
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
const mkProject = (over = {}) => {
  const n = next();
  return Project.create({ name: `Project ${n}`, code: `P-${n}`, client: oid(), startDate: new Date('2026-01-01'), status: 'in_progress', isActive: true, ...over });
};
const mkCard = (project, assignees, over = {}) => Card.create({ title: `Card ${next()}`, project: project._id, createdBy: (assignees[0] && assignees[0]._id) || oid(), assignees: assignees.map((a) => a._id || a), status: 'todo', ...over });
const mkLead = (over = {}) => Lead.create({ firstName: 'Lee', lastName: 'Lead', email: `lead${next()}@x.com`, company: 'Co', category: 'general_marketing', ...over });
const mkInvestor = (over = {}) => Investor.create({ firstName: 'Ina', lastName: 'Inv', email: `inv${next()}@x.com`, ...over });

// a CardCompletion row, written the way the controllers write it
const mkCompletion = (assignees, doneAt, deadline = null, over = {}) =>
  CardCompletion.create({ card: oid(), project: oid(), title: `Done ${next()}`, assignees: assignees.map((a) => a._id || a), doneAt, deadline, onTime: deadline ? doneAt.getTime() <= deadline.getTime() : null, ...over });

const clearAll = () => Promise.all([
  User.deleteMany({}), Project.deleteMany({}), Card.deleteMany({}), CardCompletion.deleteMany({}), Lead.deleteMany({}),
  Investor.deleteMany({}), AuditLog.deleteMany({}), KpiDefinition.deleteMany({}), KpiAssignment.deleteMany({}), KpiPeriodResult.deleteMany({})
]);

// October 2026 in IST, as UTC instants
const OCT = { start: new Date('2026-09-30T18:30:00Z'), end: new Date('2026-10-31T18:30:00Z') };

module.exports = { mongoose, oid, mkUser, mkProject, mkCard, mkLead, mkInvestor, mkCompletion, clearAll, OCT, models: { User, Project, Card, CardCompletion, Lead, Investor, AuditLog, KpiDefinition, KpiAssignment, KpiPeriodResult } };
