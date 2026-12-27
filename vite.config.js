import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    chunkSizeWarningLimit: 1600,
  },
  preview: {
    allowedHosts: ['oxy-project1.onrender.com', '.onrender.com'],
  },
});
