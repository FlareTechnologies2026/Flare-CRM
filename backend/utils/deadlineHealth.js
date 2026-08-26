const HEALTH_PENALTY_PER_DAY = 5; // % lost per missed day — change this one value to retune
const MIN_HEALTH = 20;
const MS_PER_DAY = 86400000;

const isExactMidnight = (d) => {
  const localMidnight =
    d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0 && d.getMilliseconds() === 0;
  const utcMidnight =
    d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0;
  return localMidnight || utcMidnight;
};

// Legacy date-only deadlines stored as midnight get end-of-day grace (health only).
const effectiveDeadline = (deadline) => {
  const d = new Date(deadline);
  if (isExactMidnight(d)) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
  }
  return d;
};

function calculateDeadlineHealth(cards, now = new Date()) {
  const nowMs = new Date(now).getTime();
  let totalPenalty = 0;

  for (const card of cards) {
    if (!card.deadline || card.status === 'done') continue;
    const msLate = nowMs - effectiveDeadline(card.deadline).getTime();
    if (msLate > 0) {
       totalPenalty += /*(msLate / MS_PER_DAY) */ HEALTH_PENALTY_PER_DAY;
    }
  }

  return Math.max(MIN_HEALTH, 100 - totalPenalty);
}

function getHealthStatus(percentage) {
  if (percentage >= 100) return 'perfect';
  if (percentage >= 80) return 'good';
  if (percentage >= 40) return 'average';
  return 'critical';
}

module.exports = { calculateDeadlineHealth, getHealthStatus, HEALTH_PENALTY_PER_DAY, MIN_HEALTH };
