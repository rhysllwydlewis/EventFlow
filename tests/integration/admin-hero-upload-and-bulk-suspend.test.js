/**
 * Two admin routes that take user input: the homepage hero upload (the file is resized in place,
 * inside the hero folder) and bulk suspend (the duration text turns into an end date).
 */

'use strict';

const request = require('supertest');
const express = require('express');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

jest.mock('../../middleware/auth', () => ({
  authRequired: (req, _res, next) => {
    req.user = { id: 'admin-1', email: 'admin@example.com', role: 'admin' };
    next();
  },
  roleRequired: () => (_req, _res, next) => next(),
}));
jest.mock('../../middleware/csrf', () => ({
  csrfProtection: (_req, _res, next) => next(),
}));
jest.mock('../../middleware/audit', () => ({
  auditLog: jest.fn().mockResolvedValue(undefined),
  auditMiddleware: () => (_req, _res, next) => next(),
  AUDIT_ACTIONS: { BULK_USERS_SUSPENDED: 'BULK_USERS_SUSPENDED' },
}));

const mockUpdateOne = jest.fn().mockResolvedValue({ modifiedCount: 1 });
jest.mock('../../db-unified', () => ({
  count: jest.fn(async () => 0),
  read: jest.fn(async name => (name === 'users' ? [{ id: 'u1' }, { id: 'u2' }] : {})),
  write: jest.fn(async () => undefined),
  updateOne: (...args) => mockUpdateOne(...args),
  findWithOptions: jest.fn(async () => []),
  getDatabaseType: jest.fn(() => 'local'),
}));

const adminRoutes = require('../../routes/admin');

const app = express();
app.use(express.json());
app.use('/api/admin', adminRoutes);

describe('POST /api/admin/homepage/hero-image', () => {
  const uploaded = [];

  afterAll(() => {
    for (const file of uploaded) {
      fs.rmSync(path.join(__dirname, '../../public/uploads/hero', file), { force: true });
    }
  });

  test('resizes the uploaded image in place and records it', async () => {
    const png = await sharp({
      create: { width: 40, height: 30, channels: 3, background: '#336699' },
    })
      .png()
      .toBuffer();

    const res = await request(app)
      .post('/api/admin/homepage/hero-image')
      .attach('image', png, { filename: 'hero.png', contentType: 'image/png' });

    expect(res.status).toBe(200);
    uploaded.push(res.body.filename);
    expect(res.body.imageUrl).toBe(`/uploads/hero/${res.body.filename}`);
    const saved = path.join(__dirname, '../../public/uploads/hero', res.body.filename);
    const meta = await sharp(saved).metadata();
    expect(meta.width).toBe(1920);
    expect(meta.height).toBe(1080);
    expect(fs.existsSync(`${saved}.optimized`)).toBe(false);
  });

  test('refuses a request with no image', async () => {
    const res = await request(app).post('/api/admin/homepage/hero-image');
    expect(res.status).toBe(400);
  });
});

describe('POST /api/admin/users/bulk-suspend duration', () => {
  beforeEach(() => mockUpdateOne.mockClear());

  const suspendedUntil = async duration => {
    const before = Date.now();
    const res = await request(app)
      .post('/api/admin/users/bulk-suspend')
      .send({ userIds: ['u1'], duration });
    expect(res.status).toBe(200);
    const update = mockUpdateOne.mock.calls[0][2].$set;
    return { until: update.suspendedUntil, before };
  };

  test.each([
    ['1d', 86400000],
    ['2 days', 2 * 86400000],
    ['3h', 3 * 3600000],
    ['30m', 30 * 60000],
    ['1d 2h 30min', 86400000 + 2 * 3600000 + 30 * 60000],
  ])('reads %s', async (text, ms) => {
    const { until, before } = await suspendedUntil(text);
    const offset = new Date(until).getTime() - before;
    expect(offset).toBeGreaterThanOrEqual(ms);
    expect(offset).toBeLessThan(ms + 5000);
  });

  test('no duration means suspended until someone lifts it', async () => {
    const res = await request(app)
      .post('/api/admin/users/bulk-suspend')
      .send({ userIds: ['u1'] });
    expect(res.status).toBe(200);
    expect(mockUpdateOne.mock.calls[0][2].$set.suspendedUntil).toBeNull();
  });

  test('text with no number counts as no time at all', async () => {
    const { until, before } = await suspendedUntil('soon');
    expect(new Date(until).getTime() - before).toBeLessThan(5000);
  });
});
