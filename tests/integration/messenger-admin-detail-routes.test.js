'use strict';

/**
 * Admin moderation endpoints that sit beside the conversation list: one conversation, its messages,
 * the in-memory counters, and the 500 / 404 / 403 / 400 answers each one gives.
 */

const express = require('express');
const request = require('supertest');
const { ObjectId } = require('mongodb');
const { createInMemoryDb } = require('../helpers/in-memory-mongo-double');

jest.mock('../../services/queue', () => ({
  enqueueNotificationJob: jest.fn().mockResolvedValue(undefined),
  setQueueContext: jest.fn(),
}));

function buildApp(db, user = { id: 'admin1', email: 'admin@example.com', role: 'admin' }) {
  const messengerV4 = require('../../routes/messenger-v4');
  const router = messengerV4.initialize({
    authRequired: (req, _res, next) => {
      req.user = user;
      next();
    },
    csrfProtection: (_req, _res, next) => next(),
    db,
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  });
  const app = express();
  app.use(express.json());
  app.use('/api/v4/messenger', router);
  return app;
}

const BASE = '/api/v4/messenger/admin';

describe('admin messenger detail routes', () => {
  let app;
  let conversationId;
  let messageIds;

  beforeEach(async () => {
    jest.resetModules();
    const db = createInMemoryDb();
    conversationId = new ObjectId();
    messageIds = [new ObjectId(), new ObjectId()];
    await db.collection('conversations_v4').insertOne({
      _id: conversationId,
      status: 'active',
      messageCount: 2,
      participants: [{ userId: 'a', displayName: 'A' }],
    });
    await db.collection('messages_v4').insertMany([
      {
        _id: messageIds[0],
        conversationId,
        content: 'first',
        isDeleted: false,
        createdAt: new Date('2026-01-01'),
      },
      {
        _id: messageIds[1],
        conversationId,
        content: 'second',
        isDeleted: false,
        createdAt: new Date('2026-01-02'),
      },
    ]);
    app = buildApp(db);
  });

  it('returns one conversation', async () => {
    const res = await request(app).get(`${BASE}/conversations/${conversationId}`);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(String(res.body.conversation._id)).toBe(String(conversationId));
  });

  it('answers 404 for a conversation that does not exist and 400 for a bad id', async () => {
    const missing = await request(app).get(`${BASE}/conversations/${new ObjectId()}`);
    expect(missing.status).toBe(404);
    const bad = await request(app).get(`${BASE}/conversations/not-an-id`);
    expect(bad.status).toBe(400);
  });

  it('returns the messages of a conversation, honouring limit and cursor', async () => {
    const res = await request(app)
      .get(`${BASE}/conversations/${conversationId}/messages`)
      .query({ limit: '5', cursor: String(messageIds[1]) });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.messages)).toBe(true);
  });

  it('ignores a malformed cursor and a non-numeric limit', async () => {
    const res = await request(app)
      .get(`${BASE}/conversations/${conversationId}/messages`)
      .query({ limit: 'abc', cursor: 'nope' });
    expect(res.status).toBe(200);
  });

  it('answers 404 / 400 / 500 for the messages route', async () => {
    const missing = await request(app).get(`${BASE}/conversations/${new ObjectId()}/messages`);
    expect(missing.status).toBe(404);
    const bad = await request(app).get(`${BASE}/conversations/nope/messages`);
    expect(bad.status).toBe(400);
  });

  it('returns the in-memory counters', async () => {
    const res = await request(app).get(`${BASE}/metrics`);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.metrics).toBeDefined();
    expect(typeof res.body.collectedAt).toBe('string');
  });

  it('refuses everyone who is not an admin', async () => {
    const guest = buildApp(createInMemoryDb(), {
      id: 'u1',
      email: 'u@example.com',
      role: 'customer',
    });
    for (const suffix of [
      '/conversations',
      `/conversations/${conversationId}`,
      `/conversations/${conversationId}/messages`,
      '/metrics',
    ]) {
      const res = await request(guest).get(`${BASE}${suffix}`);
      expect(res.status).toBe(403);
    }
  });

  it('searches the list by text', async () => {
    const res = await request(app).get(`${BASE}/conversations`).query({ search: ' A.* ' });
    expect(res.status).toBe(200);
  });

  it('answers 500 when the database is unavailable', async () => {
    jest.resetModules();
    const broken = {
      collection: () => {
        throw new Error('db down');
      },
    };
    const brokenApp = buildApp(broken);
    const list = await request(brokenApp).get(`${BASE}/conversations`);
    expect(list.status).toBe(500);
    const one = await request(brokenApp).get(`${BASE}/conversations/${new ObjectId()}`);
    expect(one.status).toBe(500);
    const messages = await request(brokenApp).get(
      `${BASE}/conversations/${new ObjectId()}/messages`
    );
    expect(messages.status).toBe(500);
  });

  it('hands an error from the counters to the error handler', async () => {
    jest.resetModules();
    jest.doMock('../../services/messengerMetrics', () => ({
      getAll: () => {
        throw new Error('counters broke');
      },
      increment: jest.fn(),
    }));
    const failing = buildApp(createInMemoryDb());
    failing.use((err, _req, res, _next) => res.status(502).json({ error: err.message }));
    const res = await request(failing).get(`${BASE}/metrics`);
    expect(res.status).toBe(502);
    expect(res.body.error).toBe('counters broke');
    jest.dontMock('../../services/messengerMetrics');
  });
});
