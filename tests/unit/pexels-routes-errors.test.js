'use strict';

/**
 * Every Pexels admin route answers with a clean error, and logs the failure on one line, when the
 * Pexels service throws.
 */

const express = require('express');
const request = require('supertest');

const service = { isConfigured: () => true };
const failing = [
  'searchPhotos',
  'getCuratedPhotos',
  'getPhotoById',
  'searchVideos',
  'getPopularVideos',
  'getVideoById',
  'getFeaturedCollections',
  'getUserCollections',
  'getCollectionMedia',
];
for (const name of failing) {
  service[name] = jest
    .fn()
    .mockRejectedValue(
      Object.assign(new Error('boom\nFORGED LOG LINE'), { statusCode: 502, type: 'upstream' })
    );
}

jest.mock('../../utils/pexels-service', () => ({ getPexelsService: () => service }));
jest.mock('../../middleware/auth', () => ({
  authRequired: (_req, _res, next) => next(),
  roleRequired: () => (_req, _res, next) => next(),
}));
jest.mock('../../middleware/csrf', () => ({
  csrfProtection: (_req, _res, next) => next(),
}));
jest.mock('../../utils/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
}));

const logger = require('../../utils/logger');
const router = require('../../routes/pexels');

const app = express();
app.use('/api/pexels', router);

const routes = [
  '/search?q=cake',
  '/curated',
  '/photo/12',
  '/videos/search?q=cake',
  '/videos/popular',
  '/videos/12',
  '/collections/featured',
  '/collections',
  '/collections/abc',
  '/collection/abc/media',
];

describe('Pexels routes when the service fails', () => {
  it.each(routes)('GET %s returns the error and logs one clean line', async route => {
    logger.error.mockClear();
    const res = await request(app).get(`/api/pexels${route}`);
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(res.body.error).toEqual(expect.any(String));
    expect(logger.error).toHaveBeenCalled();
    const logged = logger.error.mock.calls.flat().filter(arg => typeof arg === 'string');
    for (const line of logged) {
      expect(line).not.toMatch(/[\r\n]/);
    }
  });
});

describe('Pexels routes when the service works', () => {
  beforeEach(() => {
    logger.info.mockClear();
    for (const name of failing) {
      service[name].mockResolvedValueOnce({ photos: [], videos: [], collections: [], media: [] });
    }
  });

  it.each([
    '/search?q=cake&orientation=landscape&size=large&color=red&locale=en-US',
    '/videos/search?q=cake&orientation=portrait&size=small&locale=en-US',
    '/videos/12',
    '/collections/abc',
    '/collection/abc/media',
  ])('GET %s answers and logs the request on one line', async route => {
    const res = await request(app).get(`/api/pexels${route}`);
    expect(res.status).toBeLessThan(500);
    expect(logger.info).toHaveBeenCalled();
    for (const arg of logger.info.mock.calls.flat().filter(a => typeof a === 'string')) {
      expect(arg).not.toMatch(/[\r\n]/);
    }
  });

  it('keeps a forged line break in the search text off the log', async () => {
    const res = await request(app).get('/api/pexels/search?q=cake%0d%0aFORGED');
    expect(res.status).toBeLessThan(500);
    const logged = logger.info.mock.calls.flat().filter(a => typeof a === 'string');
    expect(logged.some(a => a.includes('cakeFORGED'))).toBe(true);
    for (const arg of logged) {
      expect(arg).not.toMatch(/[\r\n]/);
    }
  });
});
