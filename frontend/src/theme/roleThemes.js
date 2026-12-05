// The app's colour theme, read by pages that style with inline values (getTheme(role, isDark)).
// One monochrome "glass" look for every role: near-black ink for the active navigation, pills and accents in light
// mode, near-white in dark mode; translucent white surfaces on a pale blue-grey wash. Role colours (from the logo) are
// no longer used for chrome; the keys stay so every caller keeps working.
// `accent` must stay a 6-digit hex: callers append an alpha (`${theme.accent}18`).

const MONO = {
  sidebar: { dark: 'rgba(255,255,255,0.03)', light: 'rgba(255,255,255,0.55)' },
  sidebarBorder: { dark: 'rgba(255,255,255,0.08)', light: 'rgba(255,255,255,0.7)' },
  activeNav: { dark: '#f2f3f5', light: '#111318' },
  activeNavShadow: { dark: 'rgba(0,0,0,0.5)', light: 'rgba(17,19,24,0.35)' },
  activeNavText: { dark: '#111318', light: '#ffffff' },
  accent: '#111318',            // light mode
  accentLight: '#e9ebf0',       // dark mode
  headerBg: { dark: 'rgba(12,13,17,0.6)', light: 'rgba(238,241,246,0.65)' },
  headerBorder: { dark: 'rgba(255,255,255,0.06)', light: 'rgba(255,255,255,0.7)' },
  avatarBg: { dark: '#f2f3f5', light: '#111318' },
  avatarText: { dark: '#111318', light: '#ffffff' },
  cardBg: { dark: 'rgba(255,255,255,0.04)', light: 'rgba(255,255,255,0.72)' },
  cardBorder: { dark: 'rgba(255,255,255,0.08)', light: 'rgba(255,255,255,0.75)' },
  pageBg: { dark: 'transparent', light: 'transparent' }, // the body carries the wash (src/index.css --page-wash)
  rowBg: { dark: 'rgba(255,255,255,0.03)', light: 'rgba(255,255,255,0.55)' },
  textPrimary: { dark: '#ffffff', light: '#111318' },
  textSecondary: { dark: 'rgba(255,255,255,0.55)', light: 'rgba(17,19,24,0.55)' },
  textMuted: { dark: 'rgba(255,255,255,0.3)', light: 'rgba(17,19,24,0.35)' },
  chartTick: { dark: 'rgba(255,255,255,0.35)', light: 'rgba(17,19,24,0.45)' },
  chartGrid: { dark: 'rgba(255,255,255,0.06)', light: 'rgba(17,19,24,0.06)' },
  iconBg: { dark: 'rgba(255,255,255,0.08)', light: 'rgba(17,19,24,0.06)' }
};

export const roleThemes = Object.fromEntries(
  ['superadmin', 'sales', 'developer', 'fte', 'intern'].map((label) => [label, { ...MONO, label }])
);

export const getTheme = (role, isDark = true) => {
  const t = roleThemes[role] || roleThemes.intern;
  const r = (key) => (isDark ? t[key].dark : t[key].light);
  return {
    ...t,
    // resolved flat values
    sidebar: r('sidebar'),
    sidebarBorder: r('sidebarBorder'),
    activeNav: r('activeNav'),
    activeNavShadow: r('activeNavShadow'),
    activeNavText: r('activeNavText'),
    headerBg: r('headerBg'),
    headerBorder: r('headerBorder'),
    avatarBg: r('avatarBg'),
    avatarText: r('avatarText'),
    cardBg: r('cardBg'),
    cardBorder: r('cardBorder'),
    pageBg: r('pageBg'),
    rowBg: r('rowBg'),
    textPrimary: r('textPrimary'),
    textSecondary: r('textSecondary'),
    textMuted: r('textMuted'),
    chartTick: r('chartTick'),
    chartGrid: r('chartGrid'),
    iconBg: r('iconBg'),
    accent: isDark ? t.accentLight : t.accent
  };
};
