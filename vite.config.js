import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src')
    }
  },
  build: {
    // Proprietary physiology logic must not be published as original-source maps.
    sourcemap: false,
    rollupOptions: {
      // Externalize base44 runtime so Vite doesn't look for it locally
      external: ['@base44/runtime'],
      output: {
        // Keep the shared application entry from absorbing every UI dependency.
        // Framework packages stay together; independently loaded feature libraries
        // get stable chunks so route-level lazy loading remains effective.
        manualChunks(id) {
          const marker = '/node_modules/';
          const position = id.lastIndexOf(marker);
          if (position < 0) return undefined;
          const parts = id.slice(position + marker.length).split('/');
          const packageName = parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
          if (['react', 'react-dom', 'scheduler'].includes(packageName)) return 'vendor-react';
          if (packageName === '@radix-ui') return 'vendor-radix';
          if (packageName === 'framer-motion') return 'vendor-motion';
          if (packageName === 'lucide-react') return 'vendor-icons';
          if (packageName === '@tanstack') return 'vendor-query';
          if (packageName === '@base44') return 'vendor-base44';
          if (packageName === '@stripe') return 'vendor-stripe';
          if (packageName === 'react-markdown') return 'vendor-markdown';
          if (['leaflet', 'react-leaflet'].includes(packageName)) return 'vendor-maps';
          if (['moment', 'date-fns'].includes(packageName)) return 'vendor-dates';
          return undefined;
        }
      }
    }
  }
});