import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '..', '');
  const api = `http://localhost:${env.PORT || 4000}`;
  return {
    plugins: [react()],
    server: {
      port: 5173,
      proxy: { '/api': api, '/uploads': api, '/socket.io': { target: api, ws: true } },
    },
    build: {
      chunkSizeWarningLimit: 900,
      rollupOptions: { output: { manualChunks: { editor: ['@tiptap/react', '@tiptap/starter-kit', '@tiptap/pm/state', '@tiptap/pm/view'], react: ['react', 'react-dom', 'react-router-dom', '@tanstack/react-query'] } } },
    },
  };
});
