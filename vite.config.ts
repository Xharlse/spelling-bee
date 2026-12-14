import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Project page on GitHub Pages: https://xharlse.github.io/spelling-bee/
export default defineConfig({
  base: '/spelling-bee/',
  plugins: [react()],
})
