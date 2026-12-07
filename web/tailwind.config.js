const v = (name) => `rgb(var(--${name}) / <alpha-value>)`;
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        surface: v('surface'), panel: v('panel'), raised: v('raised'), line: v('line'), ink: v('ink'), muted: v('muted'),
        accent: v('accent'), 'accent-ink': v('accent-ink'),
        navy: { DEFAULT: '#1b2a3d', 800: '#16222f', 700: '#25384f' },
        copper: { 300: '#e3ac80', 400: '#cf8d5c', 500: '#b87649', 600: '#9c5f36', 700: '#7d4b2a' },
      },
      fontFamily: { sans: ['Inter', 'Noto Sans Telugu', 'system-ui', 'sans-serif'], script: ['Courier New', 'Courier', 'Courier Prime', 'Noto Sans Telugu', 'monospace'] },
    },
  },
  plugins: [],
};
