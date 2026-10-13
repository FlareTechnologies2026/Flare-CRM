/** Next occurrence calendar date, anchored on completion day. Time is applied separately. */
const computeNextOccurrenceDate = (recurrence, fromDate = new Date()) => {
  const today = new Date(fromDate);
  today.setHours(0, 0, 0, 0);

  if (recurrence.type === 'daily') {
    const next = new Date(today);
    next.setDate(next.getDate() + 1);
    return next;
  }

  if (recurrence.type === 'weekly') {
    const days = recurrence.daysOfWeek || [];
    for (let offset = 1; offset <= 7; offset++) {
      const candidate = new Date(today);
      candidate.setDate(candidate.getDate() + offset);
      if (days.includes(candidate.getDay())) return candidate;
    }
    const fallback = new Date(today);
    fallback.setDate(fallback.getDate() + 7);
    return fallback;
  }

  if (recurrence.type === 'monthly') {
    const targetMonth = today.getMonth() + 1;
    const targetYear = today.getFullYear() + Math.floor(targetMonth / 12);
    const normalizedMonth = targetMonth % 12;
    const lastDayOfTarget = new Date(targetYear, normalizedMonth + 1, 0).getDate();
    return new Date(targetYear, normalizedMonth, Math.min(recurrence.dayOfMonth || 1, lastDayOfTarget));
  }

  return null;
};

module.exports = { computeNextOccurrenceDate };
