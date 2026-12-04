// The UI accent (--primary-500 in index.css) as a real colour, for places that can't use CSS variables (canvas charts).
export const accentColor = (alpha = 1) => {
  const raw = typeof document !== 'undefined' ? getComputedStyle(document.documentElement).getPropertyValue('--primary-500').trim() : '';
  const [r, g, b] = (raw || '112 136 207').split(/\s+/).map(Number);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};
