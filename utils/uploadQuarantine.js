'use strict';

/**
 * Holding area for uploads that have not been checked yet.
 *
 * multer streams each upload into a private folder under a random name. The route then reads the
 * first few bytes, checks them against the declared type, and only then moves the file into the
 * public uploads folder. Nothing the visitor sent is ever passed to a write call in our own code.
 * The folder starts with a dot, so express.static never serves it.
 * A crash in the middle of a request can leave a file here; nothing serves it, and a later
 * clean-up can delete anything old in this folder.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { resolveInside } = require('./safePath');
const { validateMessengerAttachment } = require('./messengerAttachmentValidation');

const QUARANTINE_DIR = path.join(__dirname, '..', 'uploads', '.incoming');
const SIGNATURE_SAMPLE_BYTES = 512;

/**
 * multer storage that writes to the holding folder under a random name.
 *
 * @param {string} [dir] Holding folder.
 * @returns {object} A multer storage engine.
 */
function createQuarantineStorage(dir = QUARANTINE_DIR) {
  return multer.diskStorage({
    destination(req, file, cb) {
      fs.mkdir(dir, { recursive: true, mode: 0o750 }, error => cb(error, dir));
    },
    filename(req, file, cb) {
      cb(null, crypto.randomBytes(16).toString('hex'));
    },
  });
}

/**
 * Where a held upload lives, or null if its stored name points outside the holding folder.
 *
 * @param {{filename?: string}} file A multer file.
 * @param {string} [dir] Holding folder.
 * @returns {string|null} Absolute path inside the holding folder.
 */
function quarantinePath(file, dir = QUARANTINE_DIR) {
  if (!file || typeof file.filename !== 'string' || file.filename === '') {
    return null;
  }
  return resolveInside(dir, file.filename);
}

/**
 * Read the first bytes of a held upload.
 *
 * @param {string} filePath Absolute path inside the holding folder.
 * @param {object} [fsImpl] Promise-based fs (injectable for tests).
 * @returns {Promise<Buffer>} The leading bytes, at most SIGNATURE_SAMPLE_BYTES long.
 */
async function readSignatureSample(filePath, fsImpl = fs.promises) {
  const handle = await fsImpl.open(filePath, 'r');
  try {
    const sample = Buffer.alloc(SIGNATURE_SAMPLE_BYTES);
    const { bytesRead } = await handle.read(sample, 0, SIGNATURE_SAMPLE_BYTES, 0);
    return sample.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/**
 * Check a held upload: declared type, size and file signature (the same rules as before, applied
 * to the bytes on disk).
 *
 * @param {object} file A multer disk-storage file.
 * @param {{dir?: string, fsImpl?: object}} [options] Overrides for tests.
 * @returns {Promise<object>} validateMessengerAttachment's result.
 */
async function validateQuarantinedAttachment(file, options = {}) {
  if (!file) {
    return validateMessengerAttachment(file);
  }
  const source = quarantinePath(file, options.dir);
  if (!source) {
    return { ok: false, reason: 'Attachment buffer missing' };
  }
  const sample = await readSignatureSample(source, options.fsImpl);
  return validateMessengerAttachment({ ...file, buffer: sample });
}

/**
 * Move a checked upload out of the holding folder.
 *
 * @param {object} file A multer disk-storage file.
 * @param {string} target Absolute destination inside the public uploads folder.
 * @param {{dir?: string, fsImpl?: object}} [options] Overrides for tests.
 * @returns {Promise<void>}
 */
async function moveQuarantined(file, target, options = {}) {
  const fsImpl = options.fsImpl || fs.promises;
  const source = quarantinePath(file, options.dir);
  if (!source) {
    throw new Error('Attachment is not in the holding folder');
  }
  await fsImpl.rename(source, target);
  // The holding folder is private; once moved the file is readable by the app only, as before.
  await fsImpl.chmod(target, 0o640);
}

/**
 * Delete whatever is still in the holding folder for these uploads. Safe to call after a move
 * (the file is no longer there) and never throws.
 *
 * @param {object[]} files multer disk-storage files.
 * @param {{dir?: string, fsImpl?: object}} [options] Overrides for tests.
 * @returns {Promise<void>}
 */
async function discardQuarantined(files, options = {}) {
  const fsImpl = options.fsImpl || fs.promises;
  await Promise.all(
    files.map(async file => {
      const source = quarantinePath(file, options.dir);
      if (!source) {
        return;
      }
      try {
        await fsImpl.unlink(source);
      } catch {
        // Already moved or already gone: nothing to clean up.
      }
    })
  );
}

/**
 * Express middleware: once the response is finished or the connection drops, remove any upload
 * that was never moved into place (validation failed, the handler errored, or the client left).
 *
 * @param {object} req Express request.
 * @param {object} res Express response.
 * @param {Function} next Next middleware.
 * @returns {void}
 */
function cleanupQuarantineOnClose(req, res, next) {
  res.once('close', () => {
    const held = [];
    if (req.file) {
      held.push(req.file);
    }
    if (Array.isArray(req.files)) {
      held.push(...req.files);
    }
    if (held.length > 0) {
      discardQuarantined(held);
    }
  });
  next();
}

module.exports = {
  QUARANTINE_DIR,
  SIGNATURE_SAMPLE_BYTES,
  createQuarantineStorage,
  quarantinePath,
  readSignatureSample,
  validateQuarantinedAttachment,
  moveQuarantined,
  discardQuarantined,
  cleanupQuarantineOnClose,
};
