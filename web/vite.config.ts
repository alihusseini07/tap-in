import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // One .env at the repo root (see .env.example). Only VITE_ variables
  // reach the browser.
  envDir: '..',
  test: {
    environment: 'jsdom',
  },
})
