const HEALTH_PENALTY_PER_DAY = 5; // % lost per missed day — change this one value to retune
const MIN_HEALTH = 20;

const dateOnly = (d) => {
  const x = new Date(d);
  return new Date(x.getFullYear(), x.getMonth(), x.getDate());
};

function calculateDeadlineHealth(cards, today = new Date()) {
  const todayDateOnly = dateOnly(today);
  let totalPenalty = 0;

  for (const card of cards) {
    if (!card.deadline || card.status === 'done') continue;
    const daysLate = Math.floor((todayDateOnly - dateOnly(card.deadline)) / 86400000);
    if (daysLate > 0) {
      totalPenalty += daysLate * HEALTH_PENALTY_PER_DAY;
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
