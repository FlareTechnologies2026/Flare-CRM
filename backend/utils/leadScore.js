// Lead score: budget (from the proposal, in rupees) and timeline (days to the expected close date, IST) are 25 points
// each; authority (job title) and need (services) are unchanged. Pure functions: the caller supplies the exchange rate.
const { todayKey, daysBetween } = require('./istDate');

const DEFAULT_USD_TO_INR = 89.62;

// Rupee value of an amount in INR or USD.
const toInr = (amount, currency, usdToInr = DEFAULT_USD_TO_INR) => (currency === 'USD' ? amount * usdToInr : amount);

const budgetPoints = (proposal, usdToInr) => {
  if (!proposal || !(proposal.amount > 0)) return 0;
  const inr = toInr(proposal.amount, proposal.currency, usdToInr);
  if (inr >= 250000) return 25;
  if (inr >= 150000) return 20;
  if (inr >= 100000) return 15;
  if (inr >= 60000) return 10;
  return 5;
};

// A past close date counts as "within 30 days". The score is computed on save, so this part ages until the next save.
const timelinePoints = (expectedCloseDate, now = new Date()) => {
  if (!expectedCloseDate) return 0;
  const days = daysBetween(todayKey(now), expectedCloseDate);
  if (days <= 30) return 25;
  if (days <= 90) return 15;
  return 5;
};

const EXECUTIVE_TITLES = ['ceo', 'cto', 'cio', 'vp', 'director', 'head', 'chief'];

const authorityPoints = (jobTitle) => {
  if (!jobTitle) return 0;
  const title = jobTitle.toLowerCase();
  if (EXECUTIVE_TITLES.some((t) => title.includes(t))) return 25;
  if (title.includes('manager')) return 15;
  return 10;
};

const needPoints = (servicesCount) => (servicesCount ? Math.min(25, servicesCount * 8) : 0);

function scoreLead({ proposal, expectedCloseDate, jobTitle, servicesCount }, { usdToInr = DEFAULT_USD_TO_INR, now = new Date() } = {}) {
  const breakdown = {
    budget: budgetPoints(proposal, usdToInr),
    authority: authorityPoints(jobTitle),
    need: needPoints(servicesCount),
    timeline: timelinePoints(expectedCloseDate, now)
  };
  return { score: breakdown.budget + breakdown.authority + breakdown.need + breakdown.timeline, breakdown };
}

module.exports = { DEFAULT_USD_TO_INR, toInr, budgetPoints, timelinePoints, scoreLead };
