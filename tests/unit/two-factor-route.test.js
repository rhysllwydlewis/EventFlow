'use strict';

/**
 * POST /api/me/2fa/verify and /disable: the code is checked before anything changes, whatever
 * the request carries, and a missing or non-string code is just a failed check.
 */

jest.mock('../../middleware/auth', () => ({
  authRequired: (req, _res, next) => {
    req.user = { id: 'u1' };
    next();
  },
}));
jest.mock('../../middleware/csrf', () => ({ csrfProtection: (_req, _res, next) => next() }));
jest.mock('../../middleware/rateLimits', () => ({ writeLimiter: (_req, _res, next) => next() }));
jest.mock('../../utils/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
}));
jest.mock('../../utils/encryption', () => ({
  encrypt: jest.fn(v => `enc:${v}`),
  decrypt: jest.fn(v => String(v).replace(/^enc:/, '')),
  hash: jest.fn(v => `hash:${v}`),
  verifyHash: jest.fn((plain, hashed) => hashed === `hash:${plain}`),
}));

const mockUser = { current: null };
const mockUpdateOne = jest.fn().mockResolvedValue(true);
jest.mock('../../db-unified', () => ({
  findOne: jest.fn(async () => mockUser.current),
  updateOne: (...args) => mockUpdateOne(...args),
}));

const express = require('express');
const request = require('supertest');
const speakeasy = require('speakeasy');
const router = require('../../routes/twoFactor');

const app = express();
app.use(express.json());
app.use('/api/me/2fa', router);

const secret = speakeasy.generateSecret({ length: 20 }).base32;
const validToken = () => speakeasy.totp({ secret, encoding: 'base32' });

beforeEach(() => {
  mockUpdateOne.mockClear();
  mockUser.current = {
    id: 'u1',
    twoFactorSecret: `enc:${secret}`,
    twoFactorEnabled: false,
    twoFactorBackupCodes: ['hash:ABCD1234'],
  };
});

describe('POST /api/me/2fa/verify', () => {
  test('a correct code turns 2FA on', async () => {
    const res = await request(app).post('/api/me/2fa/verify').send({ token: validToken() });
    expect(res.status).toBe(200);
    expect(mockUpdateOne).toHaveBeenCalledWith(
      'users',
      { id: 'u1' },
      { $set: { twoFactorEnabled: true } }
    );
  });

  test('a wrong code is refused and nothing changes', async () => {
    const res = await request(app).post('/api/me/2fa/verify').send({ token: '000000' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Invalid token');
    expect(mockUpdateOne).not.toHaveBeenCalled();
  });

  test.each([{}, { token: 123456 }, { token: ['1', '2'] }, { token: { a: 1 } }])(
    'a missing or non-string code (%j) is refused',
    async body => {
      const res = await request(app).post('/api/me/2fa/verify').send(body);
      expect(res.status).toBe(400);
      expect(mockUpdateOne).not.toHaveBeenCalled();
    }
  );

  test('a missing code gets the "Token is required" message', async () => {
    const res = await request(app).post('/api/me/2fa/verify').send({});
    expect(res.body.error).toBe('Token is required');
  });

  test('a user who has not run setup is told to', async () => {
    mockUser.current = { id: 'u1' };
    const res = await request(app).post('/api/me/2fa/verify').send({ token: validToken() });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/not set up/);
  });
});

describe('POST /api/me/2fa/disable', () => {
  beforeEach(() => {
    mockUser.current.twoFactorEnabled = true;
  });

  test('a correct authenticator code turns 2FA off and removes the secrets', async () => {
    const res = await request(app).post('/api/me/2fa/disable').send({ token: validToken() });
    expect(res.status).toBe(200);
    expect(mockUpdateOne).toHaveBeenCalledWith(
      'users',
      { id: 'u1' },
      {
        $set: { twoFactorEnabled: false },
        $unset: { twoFactorSecret: '', twoFactorBackupCodes: '' },
      }
    );
  });

  test('a correct backup code works, in any letter case', async () => {
    const res = await request(app).post('/api/me/2fa/disable').send({ backupCode: 'abcd1234' });
    expect(res.status).toBe(200);
    expect(mockUpdateOne).toHaveBeenCalledTimes(1);
  });

  test('a wrong code and a wrong backup code are refused and nothing changes', async () => {
    const res = await request(app)
      .post('/api/me/2fa/disable')
      .send({ token: '000000', backupCode: 'NOPE0000' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Invalid token or backup code');
    expect(mockUpdateOne).not.toHaveBeenCalled();
  });

  test('an account with no stored secret can still be switched off with a backup code', async () => {
    delete mockUser.current.twoFactorSecret;
    const refused = await request(app).post('/api/me/2fa/disable').send({ token: validToken() });
    expect(refused.status).toBe(400);
    expect(mockUpdateOne).not.toHaveBeenCalled();
    const res = await request(app).post('/api/me/2fa/disable').send({ backupCode: 'ABCD1234' });
    expect(res.status).toBe(200);
    expect(mockUpdateOne).toHaveBeenCalledTimes(1);
  });

  test('sending neither is refused with the "required" message', async () => {
    const res = await request(app).post('/api/me/2fa/disable').send({});
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Token or backup code is required');
    expect(mockUpdateOne).not.toHaveBeenCalled();
  });

  test('a backup code that is not a string is refused instead of crashing', async () => {
    const res = await request(app)
      .post('/api/me/2fa/disable')
      .send({ backupCode: { a: 1 } });
    expect(res.status).toBe(400);
    expect(mockUpdateOne).not.toHaveBeenCalled();
  });

  test('a user without 2FA on is told so', async () => {
    mockUser.current.twoFactorEnabled = false;
    const res = await request(app).post('/api/me/2fa/disable').send({ token: validToken() });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('2FA is not enabled');
  });
});
