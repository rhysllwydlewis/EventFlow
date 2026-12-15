'use strict';

/**
 * The development-only token debug middleware shows the start of the token, on one line, and
 * does nothing in production.
 */

jest.mock('../../utils/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
}));

const logger = require('../../utils/logger');
const { debugTokenMiddleware } = require('../../middleware/token');

const run = req => {
  const next = jest.fn();
  debugTokenMiddleware(req, {}, next);
  return next;
};

describe('debugTokenMiddleware', () => {
  const original = process.env.NODE_ENV;
  afterEach(() => {
    process.env.NODE_ENV = original;
    jest.clearAllMocks();
  });

  test('logs only the first 30 characters of a bearer token, with line breaks removed', () => {
    process.env.NODE_ENV = 'test';
    const next = run({
      headers: { authorization: `Bearer ab\r\ncd${'x'.repeat(60)}` },
      query: {},
      cookies: {},
    });
    expect(next).toHaveBeenCalledTimes(1);
    const tokenLine = logger.info.mock.calls.map(c => c.join(' ')).find(l => l.includes('Token:'));
    expect(tokenLine).toBeDefined();
    expect(tokenLine).not.toMatch(/[\r\n]/);
    expect(tokenLine).toContain('abcd');
    expect(tokenLine).not.toContain('x'.repeat(40));
  });

  test('logs nothing when there is no token', () => {
    process.env.NODE_ENV = 'test';
    const next = run({ headers: {}, query: {}, cookies: {} });
    expect(next).toHaveBeenCalledTimes(1);
    expect(logger.info).not.toHaveBeenCalled();
  });

  test('does nothing in production', () => {
    process.env.NODE_ENV = 'production';
    const next = run({ headers: { authorization: 'Bearer abc' }, query: {}, cookies: {} });
    expect(next).toHaveBeenCalledTimes(1);
    expect(logger.info).not.toHaveBeenCalled();
  });
});
