import { ismouPage } from '@ismou-workspace/ui/vite';
import { phosphorIcons } from '@ismou-workspace/ui/vite/phosphor-icons';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** The mail API in development; in production it serves this client itself. */
const MAIL_API_URL = 'http://localhost:4700';

export default defineConfig({
  plugins: [react(), tailwindcss(), ismouPage('mail'), phosphorIcons()],
  server: {
    port: 5180,
    strictPort: true,
    proxy: {
      '/api': MAIL_API_URL,
      '/.well-known': MAIL_API_URL,
    },
  },
});
