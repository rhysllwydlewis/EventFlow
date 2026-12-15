/**
 * An address nobody serves answers 404, and the log line for it stays on one line however the
 * address was written.
 */

'use strict';

const request = require('supertest');
const logger = require('../../utils/logger');
const app = require('../../server');

describe('404 handler', () => {
  test('logs a missing page once, with line breaks stripped from the address', async () => {
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => {});
    const res = await request(app)
      .get('/no-such-page-here%0d%0aFORGED')
      .set('Accept', 'application/json');
    expect(res.status).toBe(404);
    const lines = warn.mock.calls
      .map(call => String(call[0]))
      .filter(l => l.includes('404 Not Found'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toMatch(/[\r\n]/);
    expect(lines[0]).toContain('FORGED');
    warn.mockRestore();
  });

  test('does not log a missing image or stylesheet', async () => {
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => {});
    await request(app).get('/definitely-missing.png');
    expect(warn.mock.calls.some(call => String(call[0]).includes('404 Not Found'))).toBe(false);
    warn.mockRestore();
  });
});
