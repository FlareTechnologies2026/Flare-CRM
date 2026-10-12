// Query-string parsing shared by the KPI and analytics controllers.
const mongoose = require('mongoose');
const { AppError } = require('../middleware/errorHandler');
const { FREQUENCIES } = require('../services/kpi/periods');

function parseDate(value) {
  if (!value) return new Date();
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new AppError('Choose a valid date.', 400);
  return d;
}

function parseFrequency(value, fallback = null) {
  const f = value || fallback;
  if (f && !FREQUENCIES.includes(f)) throw new AppError('Frequency must be weekly, monthly or quarterly.', 400);
  return f;
}

// Returns the id as a string, or null when absent. Anything else that isn't an ObjectId is a 400.
function parseObjectId(value, label) {
  if (value === undefined || value === null || value === '') return null;
  const s = String(value);
  if (!mongoose.Types.ObjectId.isValid(s) || !/^[0-9a-fA-F]{24}$/.test(s)) throw new AppError(`Choose a valid ${label}.`, 400);
  return s;
}

function clampInt(value, def, min, max) {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(Math.max(n, min), max);
}

module.exports = { parseDate, parseFrequency, parseObjectId, clampInt };
