'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

/** Writes through a random exclusive temp name so a planted link at a guessable name is never followed. */
/** @param {string} file @param {string | Uint8Array} data @param {number} [mode] */
async function writeFileAtomic(file, data, mode) {
  const tmp = `${file}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`;
  try {
    await fs.writeFile(tmp, data, { flag: 'wx', flush: true });
    if (mode !== undefined) await fs.chmod(tmp, mode);
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

/**
 * Atomic save over a file the user picked: writes through a symlink, keeps the file mode, and refuses a
 * read-only target, which a rename would otherwise replace.
 * @param {string} file @param {string | Uint8Array} data
 */
async function saveOverFile(file, data) {
  let target = file;
  try {
    target = await fs.realpath(file);
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code !== 'ENOENT') throw err;
    const link = await fs.readlink(file).catch(() => null);
    if (link !== null) target = path.resolve(path.dirname(file), link);
  }
  const stat = await fs.stat(target).catch((/** @type {NodeJS.ErrnoException} */ err) => {
    if (err.code === 'ENOENT') return null;
    throw err;
  });
  if (stat) {
    const writable = (stat.mode & 0o222) !== 0 && (await fs.access(target, fs.constants.W_OK).then(() => true, () => false));
    if (!writable) throw new Error('That file is read-only. Save under a different name, or remove the read-only setting.');
  }
  await writeFileAtomic(target, data, stat ? stat.mode & 0o777 : undefined);
}

/** Returns a writer that runs atomic writes to one file strictly in call order. */
function createSerialWriter() {
  let tail = Promise.resolve();
  return (/** @type {string} */ file, /** @type {string | Uint8Array} */ data) => {
    const run = tail.then(() => writeFileAtomic(file, data));
    tail = run.catch(() => {});
    return run;
  };
}

module.exports = { writeFileAtomic, saveOverFile, createSerialWriter };
