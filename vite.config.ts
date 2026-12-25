import { defineConfig } from 'vite';
import { fightPacksPlugin } from './scripts/vite-plugin-fight-packs';

export default defineConfig({
  base: './',
  plugins: [fightPacksPlugin()],
  server: {
    port: 5173,
    // Only this computer can connect. Use `npm run dev -- --host` to play from a phone on the same network.
    host: '127.0.0.1',
    fs: {
      // Vite's defaults, plus the folders that hold private photos and backups.
      deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/raw-photos/**', '**/.forge-backups/**'],
    },
  },
});
