/**
 * Page guards compare the path as sent, while express.static decodes and
 * normalises it, so a disguised spelling must be made plain before any guard.
 */

'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');
const { canonicalHtmlPathMiddleware } = require('../../middleware/canonicalHtmlPath');
const { adminPageProtectionMiddleware } = require('../../middleware/adminPages');

const root = path.join(__dirname, '../../public');

const app = express();
app.use(canonicalHtmlPathMiddleware({ root }));
app.use((req, res) => res.json({ url: req.url, originalUrl: req.originalUrl }));

// A raw request: supertest and fetch both tidy up paths before sending them.
let server;
beforeAll(done => {
  server = app.listen(0, done);
});
afterAll(done => {
  server.close(done);
});

function seenAs(requestPath, method = 'GET') {
  return new Promise((resolve, reject) => {
    const options = { port: server.address().port, path: requestPath, method };
    http
      .request(options, res => {
        let body = '';
        res.on('data', chunk => (body += chunk));
        res.on('end', () => resolve(body ? JSON.parse(body) : null));
      })
      .on('error', reject)
      .end();
  });
}

describe('canonicalHtmlPathMiddleware', () => {
  it.each([
    ['//admin-users.html', '/admin-users.html'],
    ['/%61dmin-users.html', '/admin-users.html'],
    ['/./admin-users.html', '/admin-users.html'],
    ['/x/../admin-users.html', '/admin-users.html'],
    ['/%2Fadmin-users.html', '/admin-users.html'],
    ['/admin-users%2Ehtml', '/admin-users.html'],
    ['//admin-settings', '/admin-settings'],
    ['//messenger/', '/messenger/'],
    ['/%6Dessenger/', '/messenger/'],
    ['/partner//dashboard.html', '/partner/dashboard.html'],
    ['//gallery?type=supplier&id=a%2Fb', '/gallery?type=supplier&id=a%2Fb'],
    ['//other.host/../plan', '/plan'],
    ['//admin-users.html#', '/admin-users.html'],
    ['/%61dmin-users.html#', '/admin-users.html'],
    ['/admin-users.html#', '/admin-users.html'],
    ['/\\admin-users.html#', '/admin-users.html'],
    ['http://x/%61dmin-users.html', '/admin-users.html'],
    ['http://x/plan', '/plan'],
    ['//plan?a=1#frag', '/plan?a=1'],
  ])('reads %s as %s', async (sent, expected) => {
    await expect(seenAs(sent)).resolves.toEqual({ url: expected, originalUrl: expected });
  });

  it.each([
    '/plan',
    '/api/unsubscribe/ab%2Fcd%3D',
    '//api/suppliers',
    '/uploads/a%20photo.jpg',
    '/%E0',
    '//no-such-page.html',
  ])('leaves %s as sent', async sent => {
    await expect(seenAs(sent)).resolves.toEqual({ url: sent, originalUrl: sent });
  });

  it('leaves other methods alone', async () => {
    await expect(seenAs('//plan', 'POST')).resolves.toEqual({
      url: '//plan',
      originalUrl: '//plan',
    });
  });

  it('is mounted ahead of everything that reads the path', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../server.js'), 'utf8');
    const mounted = source.indexOf('app.use(canonicalHtmlPathMiddleware(');
    expect(mounted).toBeGreaterThan(-1);
    expect(mounted).toBe(source.indexOf('app.use('));
  });

  // These are guarded at the clean URL only.
  it.each(['gallery', 'support', 'partner/dashboard'])(
    'redirects /%s.html to the guarded URL',
    page => {
      const source = fs.readFileSync(path.join(__dirname, '../../server.js'), 'utf8');
      const list = source.match(/const canonicalPages = \[([\s\S]*?)\];/)[1];
      expect(list).toContain(`'${page}'`);
    }
  );
});

describe('admin page guard', () => {
  function redirectFor(requestPath) {
    const res = { redirect: jest.fn() };
    const req = { path: requestPath, cookies: {}, ip: '::1', get: () => '' };
    adminPageProtectionMiddleware()(req, res, () => {});
    return res.redirect.mock.calls.length > 0;
  }

  it.each([
    '/admin/community',
    '/ADMIN/COMMUNITY/',
    '/admin-community/',
    '/Admin-Community',
    '/admin-users',
  ])('asks for a login at %s', requestPath => {
    expect(redirectFor(requestPath)).toBe(true);
  });

  it('lets an ordinary page through', () => {
    expect(redirectFor('/pricing')).toBe(false);
  });
});
