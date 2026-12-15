'use strict';

const { EventEmitter } = require('events');
const path = require('path');
const {
  QUARANTINE_DIR,
  SIGNATURE_SAMPLE_BYTES,
  createQuarantineStorage,
  quarantinePath,
  readSignatureSample,
  validateQuarantinedAttachment,
  moveQuarantined,
  discardQuarantined,
  cleanupQuarantineOnClose,
} = require('../../utils/uploadQuarantine');

const HOLDING = '/srv/test-holding';

function fakeFs(files = {}) {
  const store = new Map(Object.entries(files));
  return {
    store,
    open: jest.fn(async filepath => {
      if (!store.has(filepath)) {
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      }
      const data = store.get(filepath);
      return {
        read: async (target, offset, length, position) => ({
          bytesRead: data.copy(target, offset, position, position + length),
        }),
        close: jest.fn().mockResolvedValue(undefined),
      };
    }),
    rename: jest.fn(async (from, to) => {
      store.set(to, store.get(from));
      store.delete(from);
    }),
    chmod: jest.fn().mockResolvedValue(undefined),
    unlink: jest.fn(async filepath => {
      if (!store.delete(filepath)) {
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      }
    }),
  };
}

describe('uploadQuarantine', () => {
  it('keeps the holding folder inside uploads, behind a dot so it is never served', () => {
    expect(path.basename(QUARANTINE_DIR)).toBe('.incoming');
    expect(path.basename(path.dirname(QUARANTINE_DIR))).toBe('uploads');
  });

  it('names held uploads with random hex and creates the folder privately', done => {
    const mkdir = jest
      .spyOn(require('fs'), 'mkdir')
      .mockImplementation((dir, opts, cb) => cb(null));
    const storage = createQuarantineStorage(HOLDING);
    storage.getDestination({}, { originalname: 'x.png' }, (error, destination) => {
      expect(error).toBeNull();
      expect(destination).toBe(HOLDING);
      expect(mkdir).toHaveBeenCalledWith(
        HOLDING,
        { recursive: true, mode: 0o750 },
        expect.any(Function)
      );
      mkdir.mockRestore();
      storage.getFilename({}, { originalname: '../../x.png' }, (nameError, filename) => {
        expect(nameError).toBeNull();
        expect(filename).toMatch(/^[a-f0-9]{32}$/);
        done();
      });
    });
  });

  it('resolves a held name inside the folder and refuses one that escapes it', () => {
    expect(quarantinePath({ filename: 'abc' }, HOLDING)).toBe(`${HOLDING}/abc`);
    expect(quarantinePath({ filename: '../../etc/passwd' }, HOLDING)).toBeNull();
    expect(quarantinePath({ filename: '' }, HOLDING)).toBeNull();
    expect(quarantinePath({}, HOLDING)).toBeNull();
    expect(quarantinePath(null, HOLDING)).toBeNull();
  });

  it('reads only the leading bytes and always closes the handle', async () => {
    const big = Buffer.alloc(SIGNATURE_SAMPLE_BYTES * 4, 0x61);
    const fsImpl = fakeFs({ [`${HOLDING}/big`]: big });
    const sample = await readSignatureSample(`${HOLDING}/big`, fsImpl);
    expect(sample.length).toBe(SIGNATURE_SAMPLE_BYTES);

    const handle = await fsImpl.open.mock.results[0].value;
    expect(handle.close).toHaveBeenCalled();
  });

  it('validates a held file from its bytes on disk', async () => {
    const fsImpl = fakeFs({
      [`${HOLDING}/ok`]: Buffer.from('%PDF-1.7\n'),
      [`${HOLDING}/spoof`]: Buffer.from('%PDF-1.7\n'),
    });
    const ok = await validateQuarantinedAttachment(
      { filename: 'ok', mimetype: 'application/pdf', size: 9, originalname: 'a.pdf' },
      { fsImpl, dir: HOLDING }
    );
    expect(ok).toMatchObject({ ok: true, extension: '.pdf' });

    const spoof = await validateQuarantinedAttachment(
      { filename: 'spoof', mimetype: 'image/png', size: 9, originalname: 'a.png' },
      { fsImpl, dir: HOLDING }
    );
    expect(spoof.ok).toBe(false);

    const missing = await validateQuarantinedAttachment(undefined, { fsImpl, dir: HOLDING });
    expect(missing).toEqual({ ok: false, reason: 'No file supplied' });

    const escaped = await validateQuarantinedAttachment(
      { filename: '../x', mimetype: 'application/pdf', size: 9 },
      { fsImpl, dir: HOLDING }
    );
    expect(escaped.ok).toBe(false);
  });

  it('moves a held file into place and tightens its mode', async () => {
    const fsImpl = fakeFs({ [`${HOLDING}/abc`]: Buffer.from('x') });
    await moveQuarantined({ filename: 'abc' }, '/srv/uploads/final.png', { fsImpl, dir: HOLDING });
    expect(fsImpl.rename).toHaveBeenCalledWith(`${HOLDING}/abc`, '/srv/uploads/final.png');
    expect(fsImpl.chmod).toHaveBeenCalledWith('/srv/uploads/final.png', 0o640);

    await expect(
      moveQuarantined({ filename: '../abc' }, '/srv/uploads/final.png', { fsImpl, dir: HOLDING })
    ).rejects.toThrow(/holding folder/);
  });

  it('discards held files and ignores ones already moved or with a bad name', async () => {
    const fsImpl = fakeFs({ [`${HOLDING}/stay`]: Buffer.from('x') });
    await expect(
      discardQuarantined([{ filename: 'stay' }, { filename: 'moved' }, { filename: '../bad' }], {
        fsImpl,
        dir: HOLDING,
      })
    ).resolves.toBeUndefined();
    expect(fsImpl.store.size).toBe(0);
    expect(fsImpl.unlink).toHaveBeenCalledTimes(2);
  });

  it('cleans up single and multiple uploads when the response closes', () => {
    const fsPromises = require('fs').promises;
    const unlink = jest.spyOn(fsPromises, 'unlink').mockResolvedValue(undefined);
    try {
      const res = new EventEmitter();
      const next = jest.fn();
      const hex = 'a'.repeat(32);
      const other = 'b'.repeat(32);
      cleanupQuarantineOnClose(
        { file: { filename: hex }, files: [{ filename: other }] },
        res,
        next
      );
      expect(next).toHaveBeenCalled();
      expect(unlink).not.toHaveBeenCalled();
      res.emit('close');
      expect(unlink).toHaveBeenCalledWith(path.join(QUARANTINE_DIR, hex));
      expect(unlink).toHaveBeenCalledWith(path.join(QUARANTINE_DIR, other));

      unlink.mockClear();
      const quiet = new EventEmitter();
      cleanupQuarantineOnClose({}, quiet, jest.fn());
      quiet.emit('close');
      expect(unlink).not.toHaveBeenCalled();
    } finally {
      unlink.mockRestore();
    }
  });
});
