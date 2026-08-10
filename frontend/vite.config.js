import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: '/admin',
  server: {
    proxy: {
      '/api': 'http://localhost:5002'
    }
  },
  build: {
    outDir: 'build'
  },
  // This codebase's .js files contain JSX (never renamed to .jsx under CRA).
  // Vite needs to be told explicitly to treat them as JSX, both for dev
  // (esbuild) and for dependency pre-bundling.
  esbuild: {
    loader: 'jsx',
    include: /src\/.*\.js$/,
    exclude: []
  },
  optimizeDeps: {
    esbuildOptions: {
      loader: {
        '.js': 'jsx'
      }
    }
  }
});
