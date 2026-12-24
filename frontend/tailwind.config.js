/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: {
          950: '#070d18',
          900: '#0b1220',
          850: '#0e172a',
          800: '#121c30',
          700: '#1b2842',
          600: '#273859',
        },
        amberx: {
          400: '#fbbf24',
          500: '#f59e0b',
          600: '#d97706',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      boxShadow: {
        glass: '0 4px 20px rgba(0, 0, 0, 0.35)',
        amber: '0 4px 16px rgba(245, 158, 11, 0.22)',
      },
    },
  },
  plugins: [],
};
