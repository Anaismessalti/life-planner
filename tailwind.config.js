/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        rasp: 'rgb(var(--c-rasp) / <alpha-value>)',
        plum: 'rgb(var(--c-plum) / <alpha-value>)',
        mauve: 'rgb(var(--c-mauve) / <alpha-value>)',
        blush: 'rgb(var(--c-blush) / <alpha-value>)',
        cream: 'rgb(var(--c-cream) / <alpha-value>)',
        ink: 'rgb(var(--c-ink) / <alpha-value>)',
        soft: 'rgb(var(--c-soft) / <alpha-value>)',
        card: 'rgb(var(--c-card) / <alpha-value>)',
        line: 'rgb(var(--c-line) / <alpha-value>)',
        sunk: 'rgb(var(--c-sunk) / <alpha-value>)',
        hero: 'rgb(var(--c-hero) / <alpha-value>)',
        onhero: 'rgb(var(--c-onhero) / <alpha-value>)',
        misty: 'rgb(var(--c-misty) / <alpha-value>)',
        sakura: 'rgb(var(--c-sakura) / <alpha-value>)',
        sage: 'rgb(var(--c-sage) / <alpha-value>)',
        sageink: 'rgb(var(--c-sageink) / <alpha-value>)',
        sagetint: 'rgb(var(--c-sagetint) / <alpha-value>)',
        onaccent: 'rgb(var(--c-onaccent) / <alpha-value>)',
        bar: 'rgb(var(--c-bar) / <alpha-value>)',
        onbar: 'rgb(var(--c-onbar) / <alpha-value>)',
        onbarsoft: 'rgb(var(--c-onbar-soft) / <alpha-value>)',
      },
      fontFamily: {
        serif: ['"Newsreader Variable"', 'Georgia', 'serif'],
        sans: ['"Inter Variable"', 'system-ui', '-apple-system', 'sans-serif'],
      },
      borderRadius: { xl2: '1.25rem' },
      boxShadow: {
        soft: '0 2px 12px -2px rgb(var(--c-shadow) / 0.10), 0 1px 3px rgb(var(--c-shadow) / 0.06)',
        lift: '0 10px 30px -8px rgb(var(--c-shadow) / 0.30)',
      },
    },
  },
  plugins: [],
};
