// The one list of expense categories. The model, the Joi schemas, the budget code and (through GET /expenses/budgets)
// the frontend all read it. Stored expenses keep their category string, so adding a name here needs no data change.
const EXPENSE_CATEGORIES = ['Travel', 'Snacks', 'Office Supplies', 'Software', 'Marketing', 'Miscellaneous'];

// Amounts are rupees with at most 2 decimals. Bounds apply to new and changed amounts.
const MIN_EXPENSE_AMOUNT = 0.01;
const MAX_EXPENSE_AMOUNT = 1000000;

const toPaise = (rupees) => Math.round(Number(rupees || 0) * 100);
const fromPaise = (paise) => paise / 100;

module.exports = { EXPENSE_CATEGORIES, MIN_EXPENSE_AMOUNT, MAX_EXPENSE_AMOUNT, toPaise, fromPaise };
