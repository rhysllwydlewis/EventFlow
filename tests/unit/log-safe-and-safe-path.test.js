'use strict';

const path = require('path');
const { logSafe } = require('../../utils/logSafe');
const { resolveInside } = require('../../utils/safePath');

describe('logSafe', () => {
  const lineBreaks = [10, 13, 0x2028, 0x2029, 0].map(code => String.fromCharCode(code));

  test('turns line breaks and control characters into plain text on one line', () => {
    const [lf, cr, ls, ps, nul] = lineBreaks;
    const forged = `ok${lf}INFO fake entry${cr}${lf}more${ls}and${ps}more${nul}end`;
    const result = logSafe(forged);
    for (const char of lineBreaks) {
      expect(result.includes(char)).toBe(false);
    }
    expect(result).toContain('INFO fake entry');
  });

  test('null and undefined become an empty string, other values are stringified', () => {
    expect(logSafe(null)).toBe('');
    expect(logSafe(undefined)).toBe('');
    expect(logSafe(42)).toBe('42');
    expect(logSafe({ toString: () => 'obj' })).toBe('obj');
  });

  test('cuts very long values short', () => {
    expect(logSafe('a'.repeat(1000))).toHaveLength(500);
    expect(logSafe('a'.repeat(1000), 10)).toHaveLength(10);
  });
});

describe('resolveInside', () => {
  const root = path.join(path.sep, 'srv', 'app', 'uploads');

  test('returns the absolute path for a name inside the folder', () => {
    expect(resolveInside(root, 'a.png')).toBe(path.join(root, 'a.png'));
    expect(resolveInside(root, 'sub', 'b.png')).toBe(path.join(root, 'sub', 'b.png'));
  });

  test.each(['../secret.txt', '../../etc/passwd', 'sub/../../out.txt', '..', '.'])(
    'refuses %s',
    name => {
      expect(resolveInside(root, name)).toBeNull();
    }
  );

  test('a leading slash stays under the folder instead of replacing it', () => {
    expect(resolveInside(root, '/index.html')).toBe(path.join(root, 'index.html'));
    expect(resolveInside(root, '/etc/passwd')).toBe(path.join(root, 'etc', 'passwd'));
  });

  test('refuses a sibling folder that only shares the start of the name', () => {
    expect(resolveInside(root, '../uploads-private/x.txt')).toBeNull();
  });
});
