'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { getFile, clearCache } = require('../../utils/template-renderer');

const PUBLIC_DIR = path.join(__dirname, '../../public');

describe('footer copyright year', () => {
  const originalEnv = process.env.NODE_ENV;
  let dir;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ef-year-'));
    clearCache();
  });

  afterEach(() => {
    jest.useRealTimers();
    process.env.NODE_ENV = originalEnv;
    clearCache();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('a cached page moves to the new year without a restart', async () => {
    process.env.NODE_ENV = 'production';
    const file = path.join(dir, 'page.html');
    fs.writeFileSync(file, '<html><body>2025-{{CURRENT_YEAR}} {{COPYRIGHT_YEAR}}</body></html>');
    jest.useFakeTimers({ advanceTimers: true });

    jest.setSystemTime(new Date(2026, 11, 31, 23, 59, 0));
    expect((await getFile(file, '/page.html', {})).content).toContain('2025-2026 2026');
    expect((await getFile(file, '/page.html', {})).fromCache).toBe(true);

    jest.setSystemTime(new Date(2027, 0, 1, 0, 1, 0));
    const newYear = await getFile(file, '/page.html', {});
    expect(newYear.fromCache).toBe(false);
    expect(newYear.content).toContain('2025-2027 2027');
  });

  test('no public page hardcodes a copyright year', () => {
    const hardcoded = fs
      .readdirSync(PUBLIC_DIR, { recursive: true })
      .filter(name => String(name).endsWith('.html'))
      .filter(name =>
        // Catches "© 2027" and "© 2025–2027"; "© 2025–{{CURRENT_YEAR}}" is fine.
        /(©|&copy;)\s*(\d{4}\s*(-|–|&ndash;)\s*)?\d{4}(?!\d|\s*(-|–|&ndash;))/.test(
          fs.readFileSync(path.join(PUBLIC_DIR, String(name)), 'utf8')
        )
      );

    expect(hardcoded).toEqual([]);
  });
});
