const cron = require('node-cron');
const Expense = require('../models/Expense');
const { notifyExpenseCycleConsolidated } = require('../utils/notifications');
const { getJustCompletedCycleBounds } = require('../utils/expenseCycle');

async function processExpenseCycle() {
  const { end: cutoff, label: cycleLabel } = getJustCompletedCycleBounds();
  const unsettled = await Expense.find({ isActive: true, settledAt: null, date: { $lte: cutoff } })
    .populate('paidBy', 'firstName lastName email')
    .sort({ date: 1 });

  const byEmployee = new Map();
  for (const expense of unsettled) {
    if (!expense.paidBy) continue;
    const key = expense.paidBy._id.toString();
    if (!byEmployee.has(key)) byEmployee.set(key, { user: expense.paidBy, expenses: [] });
    byEmployee.get(key).expenses.push(expense);
  }

  for (const { user, expenses } of byEmployee.values()) {
    try {
      const result = await notifyExpenseCycleConsolidated(user, expenses, cycleLabel);
      if (!result?.success) {
        console.error(`[processExpenseCycle] Email failed for ${user.email}:`, result?.error);
        continue; // do NOT settle — leave these expenses unsettled for the next run
      }
      const ids = expenses.map(e => e._id);
      const settledAt = new Date();
      await Expense.updateMany(
        { _id: { $in: ids }, settledAt: null },
        { settledAt }
      );
      console.log(`[processExpenseCycle] Settled ${ids.length} expense(s) for ${user.email}`);
    } catch (err) {
      console.error(`[processExpenseCycle] Error processing ${user.email}:`, err);
      // no settle on exception either — same as the explicit failure path above
    }
  }
}

function startExpenseCycleJob() {
  // 02:00 on the 1st and 15th of every month
  cron.schedule('0 2 1,15 * *', processExpenseCycle);
}

module.exports = { startExpenseCycleJob, processExpenseCycle };
