/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        canvas: 'rgb(var(--canvas) / <alpha-value>)',
        surface: 'rgb(var(--surface) / <alpha-value>)',
        ink: 'rgb(var(--ink) / <alpha-value>)',
        onink: 'rgb(var(--onink) / <alpha-value>)',
        muted: 'rgb(var(--muted) / <alpha-value>)',
        line: 'rgb(var(--line) / <alpha-value>)',
        skyfill: 'rgb(var(--skyfill) / <alpha-value>)',
        skyborder: 'rgb(var(--skyborder) / <alpha-value>)',
        skytext: 'rgb(var(--skytext) / <alpha-value>)',
        walkon: 'rgb(var(--walkon) / <alpha-value>)',
        walkontext: 'rgb(var(--walkontext) / <alpha-value>)',
        modfill: 'rgb(var(--modfill) / <alpha-value>)',
        modtext: 'rgb(var(--modtext) / <alpha-value>)',
        peakfill: 'rgb(var(--peakfill) / <alpha-value>)',
        peaktext: 'rgb(var(--peaktext) / <alpha-value>)',
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'Helvetica Neue', 'Arial', 'sans-serif'],
        display: ['"Space Grotesk"', 'Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        card: '0 1px 2px rgba(15, 23, 42, 0.05), 0 8px 24px rgba(15, 23, 42, 0.05)',
      },
    },
  },
  plugins: [],
}
