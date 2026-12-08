import { createApp } from './app.mjs';

const port = Number(process.env.PORT) || 3001;
const host = process.env.HOST || '127.0.0.1';
const app = createApp();
const server = app.listen(port, host, () => {
  console.log(`Hydroxide Chat is ready at http://${host}:${port}`);
  const address = server.address();
  if (address && typeof address !== 'string')
    app.locals.startRemote?.(`http://${address.address === '::1' ? '[::1]' : '127.0.0.1'}:${address.port}`);
});
if (app.locals.accountUpgrade) server.on('upgrade', app.locals.accountUpgrade);
server.on('error', (error) => {
  console.error(`Could not start Hydroxide Chat: ${error.message}`);
  process.exitCode = 1;
});
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => {
    const stopped = app.locals.stopAgent?.();
    server.close(() => { void Promise.resolve(stopped).finally(() => process.exit(0)); });
  });
