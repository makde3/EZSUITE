import type { Config } from 'tailwindcss'

const config: Config = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: '#F7F6F1',
        ink: '#0F2D46',
        muted: '#5C6B7A',
        line: '#E2E0D8',
        card: '#FFFFFF',
        accent: '#F4C430',
        'accent-ink': '#0F2D46',
        navy: '#0F2D46',
        'navy-soft': '#1F3A56',
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'Inter', 'sans-serif'],
        display: ['var(--font-display)', 'Montserrat', 'sans-serif'],
        mono: ['var(--font-mono)', 'monospace'],
      },
      boxShadow: {
        card: '0 1px 2px rgba(28, 25, 21, 0.04), 0 12px 32px rgba(28, 25, 21, 0.04)',
      },
    },
  },
  plugins: [],
}

export default config
