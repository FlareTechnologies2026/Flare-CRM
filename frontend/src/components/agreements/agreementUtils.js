import { downloadBlob } from '../expenses/expenseUtils';

export { downloadBlob };
export const can = (user, perm) => user?.role === 'superadmin' || (user?.permissions || []).includes(perm);
export const errorMessage = (error, fallback) => error?.response?.data?.message || fallback;

// Today's calendar date in India Standard Time as YYYY-MM-DD (the date the server uses for "today").
export const todayIST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export const base64ToBytes = (b64) => {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
};

export const VENDOR_TYPE_LABELS = { individual: 'Individual', proprietorship: 'Proprietorship', partnership: 'Partnership firm', llp: 'LLP', company: 'Company', other: 'Other' };
export const ENGAGEMENT_LABELS = { services: 'Services', goods: 'Goods', both: 'Services and goods' };

// What the form starts with. Dates, amounts and other values are only ever typed by the user; the rules about them are the server's.
export const emptyForm = () => ({
  vendor: { name: '', type: '', address: { line1: '', line2: '', city: '', state: '', pin: '', country: 'India' }, contactPerson: '', email: '', phone: '', pan: '', gstRegistered: false, gstin: '', registrationNo: '', msme: false, udyam: '', signatoryName: '', signatoryDesignation: '' },
  agreement: { title: 'Vendor Services Agreement', engagementType: 'services', effectiveDate: todayIST(), commencementDate: '', termType: 'fixed', durationMonths: '12', endDate: '', renewalType: 'none', renewalNoticeDays: '', placeOfExecution: '', terminationNoticeDays: '30', subcontracting: false, personalData: false, nonSolicitation: false, witnesses: false, stampPaper: false, liabilityCapType: 'default', liabilityCap: '' },
  scope: { scope: '', deliverables: [{ description: '', dueDate: '' }], acceptanceDays: '7', deemedAcceptance: false, serviceLocation: '', sla: '', goodsItems: '', goodsDelivery: '', specialTerms: '', dpCategories: '', dpPurpose: '', dpDuration: '', dpSecurity: '' },
  payment: { structure: 'one-time', oneTime: { amount: '', timingType: 'days', date: '', days: '30', from: 'acceptance' }, recurring: { amount: '', frequency: 'monthly', frequencyText: '', basis: 'unspecified', timingType: 'window', fromDay: '1', toDay: '6', toLast: false, days: '', from: 'invoice', periods: '', total: '', proRata: false }, milestones: [{ title: '', description: '', dueDate: '', amount: '' }], milestoneDays: '15', gstTreatment: '', invoiceRequired: false, expensesReimbursable: false, expenseConditions: '', additionalConditions: '' }
});

// Immutable update of a nested value by a dotted path ('vendor.address.city', 'scope.deliverables.0.description').
export function setPath(obj, path, value) {
  const [head, ...rest] = path.split('.');
  const key = Array.isArray(obj) ? Number(head) : head;
  const copy = Array.isArray(obj) ? obj.slice() : { ...obj };
  copy[key] = rest.length ? setPath(obj[key], rest.join('.'), value) : value;
  return copy;
}

export const issueMap = (issues) => {
  const map = {};
  (issues || []).forEach((i) => { if (!map[i.field]) map[i.field] = i.message; });
  return map;
};
