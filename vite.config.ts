import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  plugins: [react()],
  // GitHub Pages hosts this project beneath /<repository-name>/ rather than /.
  // Vercel and local preview use the normal root path unless explicitly overridden.
  base: process.env.VITE_BASE_PATH || '/',
  server: { headers: isolationHeaders },
  preview: { headers: isolationHeaders },
});
