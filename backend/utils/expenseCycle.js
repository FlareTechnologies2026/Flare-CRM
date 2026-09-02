function startOfDay(year, monthIndex, day) {
  return new Date(year, monthIndex, day, 0, 0, 0, 0);
}

function endOfDay(year, monthIndex, day) {
  return new Date(year, monthIndex, day, 23, 59, 59, 999);
}

function monthLabel(date) {
  return date.toLocaleString('en-US', { month: 'short' });
}

function getCurrentCycleBounds(now = new Date()) {
  const year = now.getFullYear();
  const month = now.getMonth();
  const day = now.getDate();

  if (day < 15) {
    return {
      start: startOfDay(year, month, 1),
      end: endOfDay(year, month, 14),
      label: `${monthLabel(now)} 1–15`
    };
  }

  const lastDay = new Date(year, month + 1, 0).getDate();
  return {
    start: startOfDay(year, month, 15),
    end: endOfDay(year, month, lastDay),
    label: `${monthLabel(now)} 15–1`
  };
}

function getJustCompletedCycleBounds(now = new Date()) {
  const day = now.getDate();
  if (day === 1) {
    return getCurrentCycleBounds(new Date(now.getFullYear(), now.getMonth() - 1, 15));
  }
  if (day === 15) {
    return getCurrentCycleBounds(new Date(now.getFullYear(), now.getMonth(), 1));
  }
  const { start } = getCurrentCycleBounds(now);
  return getCurrentCycleBounds(new Date(start.getTime() - 1));
}

function getJustCompletedCycleEnd(now = new Date()) {
  return getJustCompletedCycleBounds(now).end;
}

module.exports = {
  getCurrentCycleBounds,
  getJustCompletedCycleBounds,
  getJustCompletedCycleEnd
};
