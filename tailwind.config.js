/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: ['./src/renderer/**/*.{js,jsx,ts,tsx,html}'],
  theme: {
    extend: {
      colors: {
        // === Primitive Colors (CSS variables) ===
        'light-100': 'rgb(var(--color-light-100) / <alpha-value>)',
        'light-200': 'rgb(var(--color-light-200) / <alpha-value>)',
        'light-300': 'rgb(var(--color-light-300) / <alpha-value>)',
        'light-400': 'rgb(var(--color-light-400) / <alpha-value>)',
        'light-500': 'rgb(var(--color-light-500) / <alpha-value>)',
        'light-600': 'rgb(var(--color-light-600) / <alpha-value>)',
        'light-700': 'rgb(var(--color-light-700) / <alpha-value>)',
        'mid-100': 'rgb(var(--color-mid-100) / <alpha-value>)',
        'mid-200': 'rgb(var(--color-mid-200) / <alpha-value>)',
        'mid-300': 'rgb(var(--color-mid-300) / <alpha-value>)',
        'mid-400': 'rgb(var(--color-mid-400) / <alpha-value>)',
        'mid-500': 'rgb(var(--color-mid-500) / <alpha-value>)',
        'dark-100': 'rgb(var(--color-dark-100) / <alpha-value>)',
        'dark-200': 'rgb(var(--color-dark-200) / <alpha-value>)',
        'dark-300': 'rgb(var(--color-dark-300) / <alpha-value>)',
        'dark-400': 'rgb(var(--color-dark-400) / <alpha-value>)',
        'dark-500': 'rgb(var(--color-dark-500) / <alpha-value>)',
        'dark-600': 'rgb(var(--color-dark-600) / <alpha-value>)',
        // === Semantic Colors (single-class, no -light/-dark) ===
        // Text/Icon
        'text-icon-5': 'rgb(var(--color-text-icon-5) / <alpha-value>)',
        'text-icon-4': 'rgb(var(--color-text-icon-4) / <alpha-value>)',
        'text-icon-3': 'rgb(var(--color-text-icon-3) / <alpha-value>)',
        'text-icon-2': 'rgb(var(--color-text-icon-2) / <alpha-value>)',
        'text-icon-1': 'rgb(var(--color-text-icon-1) / <alpha-value>)',
        // Container
        'container-1': 'rgb(var(--color-container-1) / <alpha-value>)',
        'container-2': 'rgb(var(--color-container-2) / <alpha-value>)',
        'container-3': 'rgb(var(--color-container-3) / <alpha-value>)',
        // Border
        'border-1': 'rgb(var(--color-border-1) / <alpha-value>)',
        'border-2': 'rgb(var(--color-border-2) / <alpha-value>)',
        'border-3': 'rgb(var(--color-border-3) / <alpha-value>)',
        'border-4': 'rgb(var(--color-border-4) / <alpha-value>)',
        'border-5': 'rgb(var(--color-border-5) / <alpha-value>)',
        // Primary Component
        'primary-1': 'rgb(var(--color-primary-1) / <alpha-value>)',
        'primary-2': 'rgb(var(--color-primary-2) / <alpha-value>)',
        'primary-3': 'rgb(var(--color-primary-3) / <alpha-value>)',
        'primary-4': 'rgb(var(--color-primary-4) / <alpha-value>)',
        // Secondary Component
        'secondary-1': 'rgb(var(--color-secondary-1) / <alpha-value>)',
        'secondary-2': 'rgb(var(--color-secondary-2) / <alpha-value>)',
        'secondary-3': 'rgb(var(--color-secondary-3) / <alpha-value>)',
        'secondary-4': 'rgb(var(--color-secondary-4) / <alpha-value>)',
        // Status feedback
        'status-error': 'rgb(var(--color-status-error) / <alpha-value>)',
        'status-warning': 'rgb(var(--color-status-warning) / <alpha-value>)',
        // Overlay Components
        'overlay-review-button': 'rgb(var(--color-overlay-review-button) / <alpha-value>)',
        'overlay-scrim': 'rgb(var(--color-overlay-scrim) / <alpha-value>)'
      },
      boxShadow: {
        theme: 'var(--shadow)'
      },
      fontSize: {
        h1: ['0.875rem', { lineHeight: '1.25rem' }], // 14px, line height: 20px
        h2: ['0.75rem', { lineHeight: '1rem' }], // 12px, line height: 16px
        bodyL: ['1rem', { lineHeight: '1.75rem' }], // 16px, line height: 28px
        bodyR: ['0.875rem', { lineHeight: '1.25rem' }], // 14px, line height: 20px
        bodyS: ['0.75rem', { lineHeight: '1rem' }] // 12px, line height: 16px
      },
      fontWeight: {
        medium: 500,
        regular: 400
      },
      spacing: {
        22: '5.5rem' // 88px
      },
      width: {
        13: '3.25rem' // 52px
      }
    }
  },
  plugins: []
}
