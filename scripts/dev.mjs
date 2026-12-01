import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { buildElectron } from './build-electron.mjs';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');

async function start() {
  console.log('[dev] Building Electron main and preload...');
  await buildElectron();

  console.log('[dev] Starting Vite dev server...');
  const server = await createServer({
    configFile: 'vite.config.ts',
  });
  await server.listen();

  const address = server.httpServer?.address();
  const port = typeof address === 'object' && address ? address.port : 5173;
  const devUrl = `http://127.0.0.1:${port}`;
  console.log(`[dev] Vite ready at ${devUrl}`);

  const env = {
    ...process.env,
    VITE_DEV_SERVER_URL: devUrl,
  };
  delete env.ELECTRON_RUN_AS_NODE;

  console.log('[dev] Launching Electron...');
  const electronProc = spawn(String(electronBinary), ['.'], {
    stdio: 'inherit',
    env,
  });

  const cleanup = async () => {
    await server.close();
  };

  electronProc.on('close', async (code) => {
    await cleanup();
    process.exit(code ?? 0);
  });

  process.on('SIGINT', async () => {
    electronProc.kill();
    await cleanup();
    process.exit(0);
  });
}

start().catch((err) => {
  console.error('[dev] Fatal startup error:', err);
  process.exit(1);
});
