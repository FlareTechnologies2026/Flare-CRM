import { useCallback, useEffect, useState } from 'react';
import { format } from 'date-fns';
import { expenseAPI } from '../../services/api';

export const MAX_RECEIPT_BYTES = 2 * 1024 * 1024;
export const RECEIPT_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];

export const formatINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
export const personName = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() || 'Unknown user' : 'Unknown user');
export const todayInput = () => format(new Date(), 'yyyy-MM-dd');
export const monthOf = (dateInput) => (dateInput || todayInput()).slice(0, 7);
export const errorMessage = (error, fallback) => error?.response?.data?.message || fallback;

// Budget state -> label, Badge variant and a text symbol (never colour alone)
export const BUDGET_STATE = {
  ok: { label: 'OK', variant: 'success', mark: '✓' },
  warning: { label: 'Near limit', variant: 'warning', mark: '!' },
  reached: { label: 'Limit reached', variant: 'danger', mark: '✕' },
  not_configured: { label: 'Not configured', variant: 'gray', mark: '–' }
};

export const categoryColors = {
  Travel: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300',
  Snacks: 'bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-300',
  'Office Supplies': 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-300',
  Software: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-900 dark:text-cyan-300',
  Marketing: 'bg-pink-100 text-pink-800 dark:bg-pink-900 dark:text-pink-300',
  Miscellaneous: 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300'
};

// One id per confirmation attempt, so a double click or a retry is the same settlement on the server.
export const newToken = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `t${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
};

export const canManageAll = (user) => user?.role === 'superadmin' || (user?.permissions || []).includes('expenses.manage_all');
export const can = (user, perm) => user?.role === 'superadmin' || (user?.permissions || []).includes(perm);

// Phone photos are often larger than the cap: shrink an image on a canvas (no library) before upload.
export async function prepareReceipt(file) {
  if (!RECEIPT_TYPES.includes(file.type)) return { error: 'Receipt must be a PDF, JPG or PNG file' };
  if (file.size <= MAX_RECEIPT_BYTES) return { file };
  if (file.type === 'application/pdf') return { error: 'The PDF is larger than 2 MB. Please attach a smaller file.' };
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
    if (!blob || blob.size > MAX_RECEIPT_BYTES) return { error: 'The image is still larger than 2 MB after resizing. Please attach a smaller file.' };
    return { file: new File([blob], `${file.name.replace(/\.[^.]*$/, '')}.jpg`, { type: 'image/jpeg' }), resized: true };
  } catch (e) {
    return { error: 'The image is larger than 2 MB and could not be resized. Please attach a smaller file.' };
  }
}

// Usage of every category for an IST month (YYYY-MM)
export function useBudgets(month, refreshKey = 0) {
  const [state, setState] = useState({ data: null, loading: true, error: null });
  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const res = await expenseAPI.getBudgets({ month });
      setState({ data: res.data.data, loading: false, error: null });
    } catch (e) {
      setState({ data: null, loading: false, error: errorMessage(e, 'Could not load category budgets') });
    }
  }, [month]);
  useEffect(() => { load(); }, [load, refreshKey]);
  return { ...state, reload: load };
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
