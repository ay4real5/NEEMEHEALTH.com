import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Clinical status colours, used consistently across the dashboard so
        // "red" always means the same thing to a supervisor scanning a board.
        status: {
          ok: '#0f766e',
          warning: '#b45309',
          critical: '#b91c1c',
          info: '#1d4ed8',
          muted: '#64748b',
        },
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'system-ui', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'monospace'],
      },
    },
  },
  plugins: [],
};

export default config;
