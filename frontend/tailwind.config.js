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
        primary: {
          50:  '#f0fffe',
          100: '#ccfff9',
          200: '#99fff3',
          300: '#5cf5e8',
          400: '#26e5d5',
          500: '#00C9B1',
          600: '#00a08d',
          700: '#007a6b',
          800: '#005549',
          900: '#002e28',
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
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
      },
      boxShadow: {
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
