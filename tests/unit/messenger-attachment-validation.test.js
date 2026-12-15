const {
  detectMimeFromBuffer,
  validateMessengerAttachment,
  MAX_ATTACHMENT_SIZE_BYTES,
} = require('../../utils/messengerAttachmentValidation');

function file({ mimetype, buffer, size, originalname = 'file.bin' }) {
  return {
    mimetype,
    buffer,
    size: size === null || size === undefined ? buffer.length : size,
    originalname,
  };
}

describe('messenger attachment validation', () => {
  it('detects safe image and PDF signatures', () => {
    expect(detectMimeFromBuffer(Buffer.from([0xff, 0xd8, 0xff, 0x00]))).toBe('image/jpeg');
    expect(detectMimeFromBuffer(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00]))).toBe('image/png');
    expect(detectMimeFromBuffer(Buffer.from('%PDF-1.7\n'))).toBe('application/pdf');
  });

  it('accepts a file when declared type matches signature', () => {
    const result = validateMessengerAttachment(
      file({
        mimetype: 'application/pdf',
        buffer: Buffer.from('%PDF-1.7\n'),
        originalname: 'quote.pdf',
      })
    );

    expect(result.ok).toBe(true);
    expect(result.extension).toBe('.pdf');
  });

  it('rejects mismatched declared type and file content', () => {
    const result = validateMessengerAttachment(
      file({
        mimetype: 'image/png',
        buffer: Buffer.from('%PDF-1.7\n'),
        originalname: 'not-a-real.png',
      })
    );

    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/does not match/i);
  });

  it('rejects unsupported file types', () => {
    const result = validateMessengerAttachment(
      file({
        mimetype: 'application/x-msdownload',
        buffer: Buffer.from('MZ fake exe'),
        originalname: 'bad.exe',
      })
    );

    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/unsupported/i);
  });

  it('rejects oversized attachments', () => {
    const result = validateMessengerAttachment(
      file({
        mimetype: 'text/plain',
        buffer: Buffer.from('safe text'),
        size: MAX_ATTACHMENT_SIZE_BYTES + 1,
        originalname: 'too-large.txt',
      })
    );

    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/10MB/i);
  });
});

describe('messenger v4 route attachment wiring', () => {
  const HOLDING = '/srv/test-holding';
  const UPLOADS = '/srv/test-uploads/messenger';

  // Minimal promise-based fs holding the bytes multer would already have written.
  function fakeFs() {
    const files = new Map();
    return {
      files,
      mkdir: jest.fn().mockResolvedValue(undefined),
      open: jest.fn(async filepath => {
        if (!files.has(filepath)) {
          throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
        }
        const data = files.get(filepath);
        return {
          read: async (target, offset, length, position) => ({
            bytesRead: data.copy(target, offset, position, position + length),
          }),
          close: async () => undefined,
        };
      }),
      rename: jest.fn(async (from, to) => {
        files.set(to, files.get(from));
        files.delete(from);
      }),
      chmod: jest.fn().mockResolvedValue(undefined),
      unlink: jest.fn(async filepath => {
        files.delete(filepath);
      }),
    };
  }

  let counter = 0;
  function held(fsImpl, { mimetype, buffer, size, originalname = 'file.bin' }) {
    const filename = `held${++counter}`;
    fsImpl.files.set(`${HOLDING}/${filename}`, buffer);
    return {
      mimetype,
      filename,
      size: size === null || size === undefined ? buffer.length : size,
      originalname,
    };
  }

  it('checks held uploads with validateQuarantinedAttachment instead of an inline MIME map', () => {
    const source = require('fs').readFileSync(
      require('path').join(process.cwd(), 'routes/messenger-v4.js'),
      'utf8'
    );

    expect(source).toContain("require('../utils/uploadQuarantine')");
    expect(source).toContain('validateQuarantinedAttachment(file, options)');
    expect(source).not.toContain('MIME_TO_EXT');
  });

  it('validates every attachment before moving any file out of the holding folder', async () => {
    const { persistValidatedMessengerAttachments } = require('../../routes/messenger-v4')._private;
    const fsImpl = fakeFs();
    const files = [
      held(fsImpl, {
        mimetype: 'application/pdf',
        buffer: Buffer.from('%PDF-1.7\n'),
        originalname: 'safe.pdf',
      }),
      held(fsImpl, {
        mimetype: 'image/png',
        buffer: Buffer.from('%PDF-1.7\n'),
        originalname: 'spoof.png',
      }),
    ];

    await expect(
      persistValidatedMessengerAttachments(files, {
        fsImpl,
        dir: HOLDING,
        uploadsDir: UPLOADS,
      })
    ).rejects.toMatchObject({ statusCode: 400, message: expect.stringMatching(/does not match/i) });

    expect(fsImpl.mkdir).not.toHaveBeenCalled();
    expect(fsImpl.rename).not.toHaveBeenCalled();
    // Rejected batches leave nothing behind in the holding folder.
    expect(fsImpl.files.size).toBe(0);
  });

  it('moves each attachment into place privately, and refuses a name that leaves the folder', async () => {
    const { persistValidatedMessengerAttachments } = require('../../routes/messenger-v4')._private;
    const fsImpl = fakeFs();
    const file = held(fsImpl, {
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-1.7\n'),
      originalname: 'safe.pdf',
    });

    const saved = await persistValidatedMessengerAttachments([file], {
      fsImpl,
      dir: HOLDING,
      uploadsDir: UPLOADS,
    });
    expect(saved).toHaveLength(1);
    expect(fsImpl.rename).toHaveBeenCalledWith(
      `${HOLDING}/${file.filename}`,
      expect.stringMatching(/^\/srv\/test-uploads\/messenger\/[a-f0-9]{32}\.pdf$/)
    );
    expect(fsImpl.chmod).toHaveBeenCalledWith(expect.stringMatching(/\.pdf$/), 0o640);
    expect(fsImpl.files.has(`${HOLDING}/${file.filename}`)).toBe(false);

    fsImpl.rename.mockClear();
    const second = held(fsImpl, {
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-1.7\n'),
      originalname: 'safe.pdf',
    });
    await expect(
      persistValidatedMessengerAttachments([second], {
        fsImpl,
        dir: HOLDING,
        uploadsDir: UPLOADS,
        cryptoImpl: { randomBytes: () => ({ toString: () => '../../escape' }) },
      })
    ).rejects.toThrow(/outside the uploads folder/);
    expect(fsImpl.rename).not.toHaveBeenCalled();
  });

  it('rejects spoofed and oversized attachments with safe 400 errors', async () => {
    const { persistValidatedMessengerAttachments } = require('../../routes/messenger-v4')._private;
    const fsImpl = fakeFs();
    const options = { fsImpl, dir: HOLDING, uploadsDir: UPLOADS };

    await expect(
      persistValidatedMessengerAttachments(
        [
          held(fsImpl, {
            mimetype: 'image/png',
            buffer: Buffer.from('%PDF-1.7\n'),
            originalname: 'spoof.png',
          }),
        ],
        options
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'File content does not match declared type',
    });

    await expect(
      persistValidatedMessengerAttachments(
        [
          held(fsImpl, {
            mimetype: 'text/plain',
            buffer: Buffer.from('safe text'),
            size: MAX_ATTACHMENT_SIZE_BYTES + 1,
            originalname: 'too-large.txt',
          }),
        ],
        options
      )
    ).rejects.toMatchObject({ statusCode: 400, message: 'Attachment exceeds 10MB limit' });
  });

  it('accepts valid PDF, image, and text files and keeps saved filenames random and safe', async () => {
    const { persistValidatedMessengerAttachments } = require('../../routes/messenger-v4')._private;
    const fsImpl = fakeFs();
    let randomCounter = 0;
    const cryptoImpl = {
      randomBytes: jest.fn(() => Buffer.alloc(16, ++randomCounter)),
    };

    const attachments = await persistValidatedMessengerAttachments(
      [
        held(fsImpl, {
          mimetype: 'application/pdf',
          buffer: Buffer.from('%PDF-1.7\n'),
          originalname: '../../quote.pdf',
        }),
        held(fsImpl, {
          mimetype: 'image/png',
          buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d]),
          originalname: 'photo.png',
        }),
        held(fsImpl, {
          mimetype: 'text/plain',
          buffer: Buffer.from('hello from Event-Flow.co.uk'),
          originalname: 'notes.txt',
        }),
      ],
      { fsImpl, cryptoImpl, dir: HOLDING, uploadsDir: UPLOADS }
    );

    expect(fsImpl.mkdir).toHaveBeenCalledWith(UPLOADS, { recursive: true });
    expect(fsImpl.rename).toHaveBeenCalledTimes(3);
    expect(attachments.map(attachment => attachment.url)).toEqual([
      expect.stringMatching(/^\/uploads\/messenger\/[a-f0-9]{32}\.pdf$/),
      expect.stringMatching(/^\/uploads\/messenger\/[a-f0-9]{32}\.png$/),
      expect.stringMatching(/^\/uploads\/messenger\/[a-f0-9]{32}\.txt$/),
    ]);
    expect(attachments[0].filename).toBe('../../quote.pdf');
    const savedPaths = [...fsImpl.files.keys()];
    expect(savedPaths).toHaveLength(3);
    expect(
      savedPaths.every(
        saved =>
          saved.startsWith(`${UPLOADS}/`) &&
          !saved.includes('quote.pdf') &&
          !saved.includes('photo.png') &&
          !saved.includes('notes.txt')
      )
    ).toBe(true);
  });
});
