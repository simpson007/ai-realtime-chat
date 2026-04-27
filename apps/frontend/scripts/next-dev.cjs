const { spawn } = require('node:child_process');
const path = require('node:path');

const frontendDir = path.resolve(__dirname, '..');
const rootDir = path.resolve(frontendDir, '..', '..');
const nextBin = path.join(rootDir, 'node_modules', '.bin', 'next');
const child = spawn(nextBin, ['dev'], {
  cwd: frontendDir,
  stdio: 'inherit',
  env: process.env,
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code || 0);
});
