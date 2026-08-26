const HEALTH_PENALTY_PER_DAY = 5; // % lost per completed missed day
const MIN_HEALTH = 20;
const MS_PER_DAY = 86400000;

function calculateDeadlineHealth(cards, now = new Date()) {
  const nowMs = new Date(now).getTime();
  let totalPenalty = 0;

  for (const card of cards) {
    if (!card.deadline || card.status === 'done') continue;

    const deadlineMs = new Date(card.deadline).getTime();
    const msLate = nowMs - deadlineMs;

    // No penalty until the exact deadline time has passed.
    if (msLate <= 0) continue;

    // Apply exactly one 5% penalty when the deadline is missed,
    // then another 5% for each additional full 24-hour period overdue.
    const missedDays = Math.floor(msLate / MS_PER_DAY) + 1;

    totalPenalty += missedDays * HEALTH_PENALTY_PER_DAY;
  }

  return Math.max(MIN_HEALTH, 100 - totalPenalty);
}

function getHealthStatus(percentage) {
  if (percentage >= 100) return 'perfect';
  if (percentage >= 80) return 'good';
  if (percentage >= 40) return 'average';
  return 'critical';
}

module.exports = {
  calculateDeadlineHealth,
  getHealthStatus,
  HEALTH_PENALTY_PER_DAY,
  MIN_HEALTH
};