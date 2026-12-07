import {
  createLogger,
  createSecretBox,
  loadSecretKey,
  startHttpServer,
} from '@ismou-workspace/server-kit';
import { openMailDatabase } from './database/mail-database';
import { createMailApp } from './mail.app';
import { loadMailConfig } from './mail.config';

const logger = createLogger({ name: 'mail-api' });
const config = loadMailConfig();
const { database, close } = openMailDatabase(config);
const secrets = createSecretBox(
  loadSecretKey({ databasePath: config.databasePath, key: config.secretKey }),
);
const mail = await createMailApp({ database, config, secrets, logger });
startHttpServer({
  app: mail.app,
  port: config.port,
  name: 'mail-api',
  logger,
  onClosing: () => {
    void mail.close();
  },
  onShutdown: close,
});
await mail.start();
