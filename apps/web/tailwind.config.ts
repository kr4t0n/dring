import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: 'var(--nx-paper)',
        bg: 'var(--nx-bg)',
        ink: 'var(--nx-ink)',
        dark: 'var(--nx-dark)',
        muted: 'var(--nx-muted)',
        faint: 'var(--nx-faint)',
        grid: 'var(--nx-grid)',
        border: 'var(--nx-border)',
        surface: 'var(--nx-surfaceFill)',
        field: 'var(--nx-fieldFill)',
        'field-border': 'var(--nx-fieldBorder)',
        'on-dark-muted': 'var(--nx-onDarkMuted)',
        'on-dark-faint': 'var(--nx-onDarkFaint)',
        'mark-heavy': 'var(--nx-markHeavy)',
        'mark-strong': 'var(--nx-markStrong)',
        'mark-deep': 'var(--nx-markDeep)',
        'mark-muted': 'var(--nx-markMuted)',
        'mark-medium': 'var(--nx-markMedium)',
        'mark-light': 'var(--nx-markLight)',
        'mark-soft': 'var(--nx-markSoft)',
        'mark-quiet': 'var(--nx-markQuiet)',
        'mark-pale': 'var(--nx-markPale)',
        'plot-track': 'var(--nx-plotTrack)',
        'plot-grid': 'var(--nx-plotGrid)',
        'plot-rule': 'var(--nx-plotRule)',
        'plot-floor': 'var(--nx-plotFloor)',
      },
      fontFamily: {
        sans: ['var(--nx-font-sans)'],
        heading: ['var(--nx-font-heading)'],
        ui: ['var(--nx-font-ui)'],
        mono: ['var(--nx-font-mono)'],
      },
      borderRadius: {
        card: 'var(--nx-radius-card)',
        pill: 'var(--nx-radius-pill)',
        checkbox: 'var(--nx-radius-checkbox)',
        code: 'var(--nx-radius-code)',
        tooltip: 'var(--nx-radius-tooltip)',
        avatar: 'var(--nx-radius-avatar)',
      },
      spacing: {
        page: 'var(--nx-space-pagePadding)',
        'grid-gap': 'var(--nx-space-gridGap)',
      },
      transitionDuration: {
        control: 'var(--nx-motion-control-duration)',
        surface: 'var(--nx-motion-surface-duration)',
      },
    },
  },
  plugins: [],
};

export default config;
