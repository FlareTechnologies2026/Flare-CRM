// Pure formatting helpers for agreements: Indian number grouping, amounts in words, dates, ordinals.
// Money is integer paise everywhere; these functions never see floats.
const { isDateKey, addDays } = require('../../utils/istDate');

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const pad = (n) => String(n).padStart(2, '0');

// '2026-11-06' -> '6 November 2026' ('' for anything that is not a date key)
function formatDate(key) {
  if (!isDateKey(key)) return '';
  const [y, m, d] = key.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

function ordinal(n) {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  return `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'}`;
}

// '12500000' -> '1,25,00,000'
function groupIndian(digits) {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${rest},${last3}`;
}

// 12500000 paise -> '₹1,25,000.00'
function formatINR(paise) {
  const p = Math.abs(paise);
  return `${paise < 0 ? '-' : ''}₹${groupIndian(String(Math.floor(p / 100)))}.${pad(p % 100)}`;
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function below100(n) {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '');
}

function below1000(n) {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? `${ONES[h]} Hundred` : '', r ? below100(r) : ''].filter(Boolean).join(' ');
}

// Indian system: Crore, Lakh, Thousand. Supports whole rupees below 1,000 crore.
function rupeeWords(n) {
  if (n === 0) return 'Zero';
  const parts = [];
  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const rest = n % 1000;
  if (crore) parts.push(`${below1000(crore)} Crore`);
  if (lakh) parts.push(`${below100(lakh)} Lakh`);
  if (thousand) parts.push(`${below100(thousand)} Thousand`);
  if (rest) parts.push(below1000(rest));
  return parts.join(' ');
}

// 12500000 -> 'Rupees One Lakh Twenty-Five Thousand only'; 12500050 adds 'and Fifty Paise'
function amountInWords(paise) {
  const rupees = Math.floor(paise / 100);
  const ps = paise % 100;
  return `Rupees ${rupeeWords(rupees)}${ps ? ` and ${below100(ps)} Paise` : ''} only`;
}

// Same day-of-month N months later, clamped to the end of a short month.
function addMonthsKey(key, n) {
  const [y, m, d] = key.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = total % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${pad(nm + 1)}-${pad(Math.min(d, last))}`;
}

// Last day of a term that starts on `startKey` and runs `months` months.
const termEndKey = (startKey, months) => addDays(addMonthsKey(startKey, months), -1);

module.exports = { formatDate, ordinal, groupIndian, formatINR, amountInWords, rupeeWords, addMonthsKey, termEndKey, MONTHS };
