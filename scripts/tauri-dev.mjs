import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const DEFAULT_PORT = 5173;
const MAX_TRIES = 50;

function isPortAvailable(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.on('error', () => resolve(false));
    server.listen({ port, host: '127.0.0.1' }, () => {
      server.close(() => resolve(true));
    });
  });
}

async function findFreePort(startPort = DEFAULT_PORT) {
  for (let offset = 0; offset < MAX_TRIES; offset++) {
    const port = startPort + offset;
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found in range ${startPort}-${startPort + MAX_TRIES - 1}`);
}

async function main() {
  const port = await findFreePort(DEFAULT_PORT);
  if (port !== DEFAULT_PORT) {
    console.log(`[MetaMerge] Port ${DEFAULT_PORT} is in use. Automatically switched to port ${port}.`);
  } else {
    console.log(`[MetaMerge] Starting Tauri dev on port ${port}.`);
  }

  const tempConfigPath = path.join(os.tmpdir(), `metamerge-tauri-dev-${port}-${process.pid}.json`);
  const configOverride = {
    build: {
      devUrl: `http://localhost:${port}`,
      beforeDevCommand: `npm run dev -- --port ${port} --strictPort`,
    },
  };
  fs.writeFileSync(tempConfigPath, JSON.stringify(configOverride, null, 2), 'utf8');

  const cleanup = () => {
    try {
      if (fs.existsSync(tempConfigPath)) {
        fs.unlinkSync(tempConfigPath);
      }
    } catch {
      // Ignore cleanup errors
    }
  };

  const isWin = process.platform === 'win32';
  const extraArgs = process.argv.slice(2);
  const child = spawn(
    isWin ? 'npx.cmd' : 'npx',
    ['tauri', 'dev', '--config', tempConfigPath, ...extraArgs],
    {
      stdio: 'inherit',
      shell: isWin,
    }
  );

  process.on('SIGINT', () => {
    cleanup();
    child.kill('SIGINT');
  });

  child.on('exit', (code, signal) => {
    cleanup();
    if (signal) {
      process.kill(process.pid, signal);
    } else {
      process.exit(code ?? 0);
    }
  });
}

main().catch((err) => {
  console.error('[MetaMerge] Failed to launch Tauri dev:', err);
  process.exit(1);
});
