'use strict';

/**
 * Real multipart uploads through POST /conversations/:id/messages: the file waits in the private
 * holding folder, is checked, and only then lands in the public messenger uploads folder.
 */

const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');
const { createInMemoryDb } = require('../helpers/in-memory-mongo-double');

jest.mock('../../services/queue', () => ({
  enqueueNotificationJob: jest.fn().mockResolvedValue(undefined),
  setQueueContext: jest.fn(),
}));
jest.mock('../../services/spamDetection', () => ({
  checkSpam: jest.fn().mockResolvedValue({ isSpam: false, score: 0, reason: null }),
  cleanupCache: jest.fn(),
}));
jest.mock('../../services/contentSanitizer', () => ({
  sanitizeContent: jest.fn(content => content),
}));

const BASE = '/api/v4/messenger';
const silentLogger = { info: () => {}, warn: () => {}, error: () => {} };
const UPLOADS_DIR = path.join(__dirname, '..', '..', 'uploads', 'messenger');
const HOLDING_DIR = path.join(__dirname, '..', '..', 'uploads', '.incoming');

function heldNames() {
  return fs.existsSync(HOLDING_DIR) ? fs.readdirSync(HOLDING_DIR) : [];
}

describe('messenger attachment upload (multipart)', () => {
  let app;
  let conversationId;
  const savedFiles = [];

  beforeEach(async () => {
    jest.resetModules();
    const db = createInMemoryDb();
    await db.collection('users').insertMany([
      { _id: 'u1', id: 'u1', displayName: 'Alice', role: 'customer' },
      { _id: 'u2', id: 'u2', displayName: 'Bob', role: 'customer' },
    ]);
    const MessengerV4Service = require('../../services/messenger-v4.service');
    const service = new MessengerV4Service(db, silentLogger);
    const conversation = await service.createConversation({
      type: 'direct',
      creatorUserId: 'u1',
      participants: ['u1', 'u2'].map(userId => ({ userId, displayName: userId, role: 'customer' })),
    });
    conversationId = conversation._id.toString();

    const router = require('../../routes/messenger-v4').initialize({
      authRequired: (req, _res, next) => {
        req.user = { id: 'u1', email: 'u1@example.com', role: 'customer' };
        next();
      },
      csrfProtection: (_req, _res, next) => next(),
      requireVerifiedUser: (_req, _res, next) => next(),
      db,
      logger: silentLogger,
      wsServer: null,
    });
    app = express();
    app.use(express.json());
    app.use(BASE, router);
  });

  afterEach(() => {
    while (savedFiles.length > 0) {
      fs.rmSync(savedFiles.pop(), { force: true });
    }
  });

  it('stores a valid PDF in the messenger uploads folder and empties the holding folder', async () => {
    const before = heldNames().length;
    const res = await request(app)
      .post(`${BASE}/conversations/${conversationId}/messages`)
      .field('content', 'Quote attached')
      .attach('attachments', Buffer.from('%PDF-1.7\n'), {
        filename: 'quote.pdf',
        contentType: 'application/pdf',
      });

    expect(res.status).toBe(201);
    const [attachment] = res.body.message.attachments;
    expect(attachment.url).toMatch(/^\/uploads\/messenger\/[a-f0-9]{32}\.pdf$/);
    expect(attachment.filename).toBe('quote.pdf');

    const saved = path.join(UPLOADS_DIR, path.basename(attachment.url));
    savedFiles.push(saved);
    expect(fs.readFileSync(saved, 'utf8')).toBe('%PDF-1.7\n');
    expect(heldNames().length).toBe(before);
  });

  it('rejects a file that is not what it claims to be and leaves nothing behind', async () => {
    const before = heldNames().length;
    const res = await request(app)
      .post(`${BASE}/conversations/${conversationId}/messages`)
      .field('content', 'Look at this')
      .attach('attachments', Buffer.from('%PDF-1.7\n'), {
        filename: 'photo.png',
        contentType: 'image/png',
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/does not match/i);
    expect(heldNames().length).toBe(before);
  });

  it('clears the holding folder when the message itself is rejected', async () => {
    const before = heldNames().length;
    const res = await request(app)
      .post(`${BASE}/conversations/${conversationId}/messages`)
      .field('type', 'not-a-type')
      .attach('attachments', Buffer.from('%PDF-1.7\n'), {
        filename: 'quote.pdf',
        contentType: 'application/pdf',
      });

    expect(res.status).toBe(400);
    // The cleanup runs when the response closes, which can land just after supertest resolves.
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(heldNames().length).toBe(before);
  });
});
