/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Dynamic Accent using CSS Variables
        'accent': 'var(--accent)',
        'accent-soft': 'rgba(var(--accent-rgb), 0.12)',
        'accent-glow': 'rgba(var(--accent-rgb), 0.35)',

        // Layered Obsidian Surface System (Linear / Apple-inspired depth)
        'bg-base': '#000000',     // Pure OLED canvas
        'bg-panel': '#09090B',    // Grounded chrome (header, mobile tab bar)
        'bg-card': '#0E0E11',     // Primary card surface
        'bg-elevated': '#141418', // Nested surfaces, inputs, segmented tracks
        'bg-control': '#1C1C22',  // Hover / interactive controls

        'danger': '#FF1111',      // Canonical danger red (synced with index.css & Color.kt)
        'success': '#10B981',     // Emerald
        'warning': '#F59E0B',     // Amber

        'text-main': '#FAFAFA',
        'text-muted': '#A1A1AA',  // Zinc-400 (>= 7.5:1 on bg-card)
        'text-dim': '#71717A',    // Zinc-500 (icons & decorative only)

        'border-subtle': 'rgba(255,255,255,0.07)',
        'border-glass': 'rgba(255,255,255,0.11)',
      },
      fontFamily: {
        inter: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
      },
      borderRadius: {
        'card': '16px',
        'card-lg': '20px',
        'control': '10px',
      },
      animation: {
        'pulse-slow': 'pulse 3s cubic-bezier(0.4, 0, 0.6, 1) infinite',
      }
    },
  },
  plugins: [],
}
