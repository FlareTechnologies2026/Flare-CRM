// The USD to INR rate is a manually maintained setting (no external service). Read when a report or score is computed.
const Settings = require('../models/Settings');
const { DEFAULT_USD_TO_INR } = require('./leadScore');

// Legacy data may hold the value wrapped as { value } or as a string.
const unwrap = (raw) => {
  const v = raw && typeof raw === 'object' ? raw.value : raw;
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

const getUsdToInr = async () => unwrap(await Settings.getValue('exchange_rate', null)) ?? DEFAULT_USD_TO_INR;

module.exports = { getUsdToInr, unwrap };
