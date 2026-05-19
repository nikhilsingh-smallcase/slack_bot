import bolt from '@slack/bolt';
import { loadConfig } from './config.js';
import { registerMentionHandler } from './handlers/mention.js';
import { registerDmHandler } from './handlers/dm.js';
import { registerRefineModal } from './handlers/refine_modal.js';
import { registerRetryButton } from './handlers/retry_button.js';
import { startHealthServer } from './health/server.js';
import { threads } from './state/threads.js';
import { log } from './util/logger.js';

const { App } = bolt;

async function main(): Promise<void> {
  const config = loadConfig();
  log('config.loaded', { env: config.NODE_ENV, log_level: config.LOG_LEVEL });
  const app = new App({
    token: config.SLACK_BOT_TOKEN,
    appToken: config.SLACK_APP_TOKEN,
    signingSecret: config.SLACK_SIGNING_SECRET,
    socketMode: true,
  });

  registerMentionHandler(app, config);
  registerDmHandler(app, config);
  registerRefineModal(app, config);
  registerRetryButton(app, config);

  threads.startSweep();

  await app.start();
  log('bolt.start', { mode: 'socket' });

  await startHealthServer(config.HEALTH_PORT);
}

main().catch((err) => {
  log('boot.fatal', { err: err instanceof Error ? err.message : String(err) }, 'error');
  process.exit(1);
});
