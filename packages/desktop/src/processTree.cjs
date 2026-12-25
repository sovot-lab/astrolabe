// @ts-check
'use strict';

/** Ending a hook process together with everything it started. */

const { spawnSync } = require('node:child_process');

/**
 * Synchronous, so it also works while the app quits. Off Windows the hook leads its own process group.
 * @param {number} pid
 * @param {{ platform?: string, kill?: (pid: number, signal: string) => void, run?: (exe: string, args: string[]) => unknown }} [deps]
 */
function killProcessTree(pid, deps = {}) {
  const platform = deps.platform ?? process.platform;
  const kill = deps.kill ?? ((p, signal) => void process.kill(p, signal));
  const run = deps.run ?? ((exe, args) => spawnSync(exe, args, { windowsHide: true, stdio: 'ignore' }));
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (platform === 'win32') {
    run('taskkill', ['/pid', String(pid), '/T', '/F']);
    return;
  }
  for (const target of [-pid, pid]) {
    try {
      kill(target, 'SIGKILL');
    } catch {
      // The process or group already ended.
    }
  }
}

module.exports = { killProcessTree };
