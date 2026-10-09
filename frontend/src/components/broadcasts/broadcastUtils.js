import { variants } from '../common/Badge';

export const STATUS = {
  draft: { label: 'Draft', variant: 'gray' },
  scheduled: { label: 'Scheduled', variant: 'warning' },
  sending: { label: 'Sending', variant: 'info' },
  sent: { label: 'Done', variant: 'success' },
  failed: { label: 'Failed', variant: 'danger' },
};

export const statusClasses = (status) => variants[(STATUS[status] || STATUS.draft).variant];

// Mirrors backend/utils/broadcastAttachments.js (the server is authoritative; this just gives faster feedback).
export const MAX_ATTACHMENT_BYTES = 400 * 1024;
export const MAX_ATTACHMENTS = 5;
export const ATTACHMENT_EXTENSIONS = ['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'txt', 'csv', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'];
export const ATTACHMENT_ACCEPT = ATTACHMENT_EXTENSIONS.map((e) => `.${e}`).join(',');

export const formatBytes = (n) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`);

export const attachmentProblem = (file) => {
  const ext = file.name.includes('.') ? file.name.split('.').pop().toLowerCase() : '';
  if (!ATTACHMENT_EXTENSIONS.includes(ext)) return `"${file.name}" isn't an allowed file type. Allowed: PDF, images, Word, Excel, PowerPoint, TXT or CSV.`;
  if (file.size <= 0) return `"${file.name}" is empty`;
  if (file.size > MAX_ATTACHMENT_BYTES) return `"${file.name}" is ${formatBytes(file.size)}. Each file must be ${formatBytes(MAX_ATTACHMENT_BYTES)} or smaller.`;
  return null;
};

export const fileToBase64 = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });

// Plain-text length of an HTML fragment (for the "is the body empty?" check)
export const htmlIsEmpty = (html) => {
  const div = document.createElement('div');
  div.innerHTML = html || '';
  return (div.textContent || '').trim().length === 0;
};

export const tzName = () => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { return ''; }
};
