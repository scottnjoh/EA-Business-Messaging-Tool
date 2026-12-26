// Starts the EA Meet server. Settings come from environment variables (deploy/env.example).
import { loadConfig } from './config.mjs';
import { createApp, checkDataDir } from './app.mjs';
import { createDb, migrate } from './db.mjs';

const stamp = () => new Date().toISOString();
const log = (...a) => console.log(stamp(), ...a);

let cfg;
try {
  cfg = loadConfig();
  checkDataDir(cfg.dataDir);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}

// Bring the database up to date first (does nothing when it already is).
const db = createDb(cfg.databaseUrl, 1);
try {
  await migrate(db, undefined, (m) => log('database:', m));
} catch (e) {
  console.error(`Could not prepare the database: ${e.message}`);
  process.exit(1);
} finally {
  await db.end();
}

const app = await createApp(cfg, { log });
const at = await app.start();
log(`EA Meet server listening on ${at.address}:${at.port} for ${cfg.publicUrl} (email: ${app.mail.mode})`);
if (!app.mail.ready) log('warning: email is not set up, so invites, password resets and sign-in links cannot be sent');

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    log('stopping');
    void app.stop().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
process.on('unhandledRejection', (e) => log('error (unhandled):', e?.stack || e));
