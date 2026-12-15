'use strict';

/**
 * The visible name is Event-Flow.co.uk. These tests run the text builders that
 * put it in front of visitors and check the old spelling is gone.
 */

jest.mock('../../db-unified', () => ({ read: jest.fn().mockResolvedValue([]) }));
jest.mock('../../utils/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
}));

const { getEmailSubject, buildRagHtml } = require('../../services/actionPromptScheduler');
const { generateRobotsTxt } = require('../../sitemap');
const locationPages = require('../../services/locationPage.service');
const categoryPages = require('../../services/locationCategoryPage.service');

const OLD_NAME = /event\s?flow(?![-.])/i;

describe('action prompt email copy', () => {
  test.each([
    [{ ragStatus: 'amber' }, 0, /^A quick note on your Event-Flow\.co\.uk supplier profile$/],
    [{ ragStatus: 'red' }, 2, /Action required on your Event-Flow\.co\.uk supplier profile$/],
    [{ ragStatus: 'amber' }, 2, /Here.s how to get more from Event-Flow\.co\.uk$/],
  ])('subject for %j after %i emails', (report, sendCount, expected) => {
    const subject = getEmailSubject(report, sendCount);
    expect(subject).toMatch(expected);
    expect(subject).not.toMatch(OLD_NAME);
  });

  test('the email body names Event-Flow.co.uk and links to the site', () => {
    const html = buildRagHtml(
      {
        outstanding: [{ label: 'Add a photo', hint: 'Show your work' }],
        completed: [{ label: 'Business name' }],
        ragStatus: 'amber',
        completionPercent: 50,
      },
      'https://event-flow.co.uk'
    );
    expect(html).toContain('Event-Flow.co.uk');
    expect(html).toContain('href="https://event-flow.co.uk"');
    expect(html).not.toMatch(OLD_NAME);
  });
});

describe('robots.txt', () => {
  test('opens with the site name', () => {
    const text = generateRobotsTxt('https://event-flow.co.uk');
    expect(text.startsWith('# Event-Flow.co.uk Robots.txt')).toBe(true);
    expect(text).not.toMatch(OLD_NAME);
  });
});

describe('location page copy', () => {
  const city = (slug, name = 'Cardiff') => ({ slug, name, nation: 'Wales' });
  const suppliers = n =>
    Array.from({ length: n }, (_, i) => ({ supplier: { id: `s${i}`, category: 'Photography' } }));

  test('every city intro wording names Event-Flow.co.uk', () => {
    const seen = new Set();
    for (let i = 0; i < 60; i += 1) {
      const intro = locationPages.composeAutomaticIntro(city(`town-${i}`), {
        rankedSuppliers: suppliers(1 + (i % 4)),
        categories: ['Photography', 'Catering'],
        packageCount: 2,
      });
      expect(intro).toContain('Event-Flow.co.uk');
      expect(intro).not.toMatch(OLD_NAME);
      seen.add(intro.replace(/town-\d+|Cardiff|\d+/g, '').slice(0, 24));
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  test('every city × category intro wording names Event-Flow.co.uk', () => {
    const category = { slug: 'photography', name: 'Photography' };
    for (let i = 0; i < 60; i += 1) {
      const intro = categoryPages.composeAutomaticCategoryIntro(city(`town-${i}`), category, {
        rankedSuppliers: suppliers(1 + (i % 4)),
        packageCount: 1,
      });
      expect(intro).toContain('Event-Flow.co.uk');
      expect(intro).not.toMatch(OLD_NAME);
    }
  });

  test('city metadata falls back to a title and description with the site name', () => {
    const meta = locationPages.buildCityMetadata({
      city: city('cardiff'),
      rankedSuppliers: suppliers(2),
      baseUrl: 'https://event-flow.co.uk',
    });
    expect(meta.title).toMatch(/\| Event-Flow\.co\.uk$/);
    expect(meta.description).toContain('through Event-Flow.co.uk');
    expect(`${meta.title} ${meta.description}`).not.toMatch(OLD_NAME);
  });

  test('city × category metadata falls back to a title and description with the site name', () => {
    const meta = categoryPages.buildCategoryMetadata({
      city: city('cardiff'),
      category: { slug: 'photography', name: 'Photography' },
      rankedSuppliers: suppliers(2),
      baseUrl: 'https://event-flow.co.uk',
    });
    expect(meta.title).toBe('Photography in Cardiff | Event-Flow.co.uk');
    expect(meta.description).toContain('directly through Event-Flow.co.uk');
    expect(`${meta.title} ${meta.description}`).not.toMatch(OLD_NAME);
  });
});
