// Slate and gray words and lines read their colour from src/index.css, where light mode turns them black
const fromVar = (name) => `rgb(var(${name}) / <alpha-value>)`;
const shades = (kind, colour, list) => Object.fromEntries(list.map((n) => [n, fromVar(`--${kind}-${colour}-${n}`)]));
const textShades = [300, 400, 500, 600, 700, 800];
const lineShades = [100, 200, 300, 400];

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./src/**/*.{js,jsx,ts,tsx}",
    "./public/index.html"
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // Flare Technologies — extracted from logo
        flare: {
          red:     '#FF4500',
          orange:  '#FF8C00',
          yellow:  '#FFD700',
          green:   '#00C851',
          teal:    '#00C9B1',
          blue:    '#0099FF',
          purple:  '#7B2FBE',
          violet:  '#A855F7',
          dark:    '#0D0D1A',
        },
        sidebar: {
          DEFAULT: '#0D0D1A',
          light:   '#1A1A2E',
          dark:    '#08080F',
        },
        brand: {
          50:  '#fff5f0',
          100: '#ffe8db',
          200: '#ffc9a8',
          300: '#ffa575',
          400: '#ff7043',
          500: '#FF4500',
          600: '#e03d00',
          700: '#b83200',
          800: '#8a2500',
          900: '#5c1800',
        },
        // The accent of the UI (progress, highlights, links). Defined once as CSS variables in src/index.css
        // (--primary-50 ... --primary-900) so the whole app can switch accent by editing that one block.
        primary: Object.fromEntries([50, 100, 200, 300, 400, 500, 600, 700, 800, 900]
          .map((n) => [n, `rgb(var(--primary-${n}) / <alpha-value>)`])),
        // Ink: the near-black of pills, primary buttons and the active navigation (inverted in dark mode by the classes)
        ink: {
          DEFAULT: '#111318',
          soft: '#2a2d35',
          muted: '#6b7080',
          line: '#e4e7ee',
        },
        accent: {
          50:  '#fff5f0',
          100: '#ffe8db',
          200: '#ffc9a8',
          300: '#ffa575',
          400: '#ff7043',
          500: '#FF4500',
          600: '#e03d00',
          700: '#b83200',
          800: '#8a2500',
          900: '#5c1800',
        },
      },
      textColor: {
        slate: shades('text', 'slate', textShades),
        gray: shades('text', 'gray', textShades),
        ink: { muted: fromVar('--text-ink-muted') },
      },
      borderColor: {
        slate: shades('line', 'slate', lineShades),
        gray: shades('line', 'gray', lineShades),
        ink: { line: fromVar('--line-ink') },
      },
      fontFamily: {
        sans: ['Roboto', 'system-ui', '-apple-system', 'sans-serif'],
      },
      borderRadius: {
        '4xl': '2rem',
      },
      boxShadow: {
        // soft, layered glass shadows (light) / deep ones (dark)
        'glass': '0 1px 0 rgba(255,255,255,0.7) inset, 0 12px 32px -12px rgba(31,41,72,0.18), 0 2px 6px -2px rgba(31,41,72,0.06)',
        'glass-dark': '0 1px 0 rgba(255,255,255,0.05) inset, 0 16px 40px -16px rgba(0,0,0,0.7)',
        'pill': '0 6px 16px -6px rgba(17,19,24,0.45)',
        'lift': '0 18px 44px -18px rgba(31,41,72,0.35)',
        'flare': '0 4px 24px rgba(255,69,0,0.25)',
        'teal':  '0 4px 24px rgba(0,201,177,0.25)',
        'soft':  '0 2px 15px -3px rgba(0,0,0,0.4)',
        'card':  '0 1px 3px rgba(0,0,0,0.4)',
      },
      backgroundImage: {
        'flare-gradient': 'linear-gradient(135deg, #FF4500, #FF8C00, #00C9B1)',
        'dark-base': 'linear-gradient(145deg, #0D0D1A, #12102A)',
      },
    },
  },
  plugins: [],
};
