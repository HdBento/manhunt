import { createManhuntServer } from './app.js';

const instance = await createManhuntServer();
const { port, config } = instance;
console.log(`\n  MANHUNT server prêt sur http://localhost:${port}`);
console.log(`  Env: ${config.env} · DB: ${config.dbPath}`);
if (config.env === 'production' && config.jwtSecret.startsWith('manhunt-dev')) {
  console.warn('  ⚠️  Définis JWT_SECRET et MEDIA_ENCRYPTION_KEY en production !');
}
if (process.env.NODE_ENV !== 'production') {
  console.log('  Frontend dev: lance `npm run dev` (Vite sur :5173) ou `npm run build && npm start`.\n');
}

let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`\n[${signal}] arrêt propre…`);
  try { await instance.close(); } catch (err) { console.error(err); }
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
