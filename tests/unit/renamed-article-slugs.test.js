const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const http = require('http');

const ROOT = path.join(__dirname, '..', '..');
const OLD_TO_NEW = {
  'wedding-website-on-eventflow-guide': 'wedding-website-guide',
  'hiring-suppliers-on-eventflow-guide': 'hiring-suppliers-guide',
};

describe('guides renamed to take the brand name out of their web addresses', () => {
  test.each(Object.entries(OLD_TO_NEW))('%s now lives at %s', (oldSlug, newSlug) => {
    expect(fs.existsSync(path.join(ROOT, 'public/articles', `${newSlug}.html`))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, 'public/articles', `${oldSlug}.html`))).toBe(false);
  });

  test('no page, sitemap or data file still links to an old address', () => {
    const files = [
      'public/sitemap.xml',
      'public/assets/data/guides.json',
      'public/guides.html',
      'public/index.html',
    ];
    for (const file of files) {
      const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
      for (const oldSlug of Object.keys(OLD_TO_NEW)) {
        expect(text).not.toContain(oldSlug);
      }
    }
  });

  test('server.js and the static test server both use the shared redirect', () => {
    const { RENAMED_ARTICLE_SLUGS } = require('../../middleware/renamedArticleSlugs');
    expect(RENAMED_ARTICLE_SLUGS).toEqual(OLD_TO_NEW);
    for (const file of ['server.js', 'scripts/serve-static.js']) {
      const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
      expect(source).toContain('app.get(RENAMED_ARTICLE_PATH, redirectRenamedArticle)');
    }
  });

  describe('redirectRenamedArticle', () => {
    const express = require('express');
    const request = require('supertest');
    const {
      RENAMED_ARTICLE_PATH,
      redirectRenamedArticle,
    } = require('../../middleware/renamedArticleSlugs');
    const app = express();
    app.get(RENAMED_ARTICLE_PATH, redirectRenamedArticle);
    app.get('/articles/:slug', (_req, res) =>
      res.status(200).type('text/plain').send('article page')
    );

    test.each(Object.entries(OLD_TO_NEW))('%s redirects permanently to %s', async (o, n) => {
      const res = await request(app).get(`/articles/${o}`);
      expect(res.status).toBe(301);
      expect(res.headers.location).toBe(`/articles/${n}`);
    });

    test('keeps the query string and accepts .html, a trailing slash and any case', async () => {
      const res = await request(app).get(
        '/articles/Wedding-Website-On-EventFlow-Guide.html?utm_source=x'
      );
      expect(res.status).toBe(301);
      expect(res.headers.location).toBe('/articles/wedding-website-guide?utm_source=x');
      const slash = await request(app).get('/articles/hiring-suppliers-on-eventflow-guide/');
      expect(slash.headers.location).toBe('/articles/hiring-suppliers-guide');
    });

    test('leaves every other article alone', async () => {
      const res = await request(app).get('/articles/budget-planner-guide');
      expect(res.status).toBe(200);
      expect(res.text).toBe('article page');
    });
  });

  test('the static server answers the old addresses with a 301 to the new one', async () => {
    const port = 45000 + Math.floor(Math.random() * 1000);
    const child = spawn('node', [path.join(ROOT, 'scripts/serve-static.js')], {
      env: { ...process.env, PORT: String(port) },
      stdio: 'ignore',
    });
    const get = urlPath =>
      new Promise((resolve, reject) => {
        const req = http.get({ host: '127.0.0.1', port, path: urlPath }, res => {
          res.resume();
          resolve({ status: res.statusCode, location: res.headers.location });
        });
        req.on('error', reject);
      });
    try {
      let ready = false;
      for (let i = 0; i < 60 && !ready; i += 1) {
        try {
          ready = (await get('/api/health')).status === 200;
        } catch (_error) {
          await new Promise(r => setTimeout(r, 250));
        }
      }
      expect(ready).toBe(true);
      const plain = await get('/articles/wedding-website-on-eventflow-guide?ref=x');
      expect(plain).toEqual({ status: 301, location: '/articles/wedding-website-guide?ref=x' });
      const withHtml = await get('/articles/hiring-suppliers-on-eventflow-guide.html');
      expect(withHtml).toEqual({ status: 301, location: '/articles/hiring-suppliers-guide' });
    } finally {
      child.kill();
    }
  }, 30000);
});
