import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs/promises';
import path from 'node:path';

const pdfAssets = {
  name: 'pdf-print-resources',
  async writeBundle({ dir }) {
    for (const folder of ['cmaps', 'standard_fonts', 'wasm']) {
      await fs.cp(path.resolve('node_modules/pdfjs-dist', folder), path.join(dir, 'assets/pdf-print', folder), { recursive: true });
    }
  }
};

export default defineConfig({
  plugins: [react(), pdfAssets],
  server: {
    port: 3000,
    open: false,
    host: '127.0.0.1',
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true
      }
    }
  }
});
