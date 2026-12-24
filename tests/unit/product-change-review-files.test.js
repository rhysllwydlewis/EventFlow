'use strict';

jest.mock('../../services/contentReviewTask.service', () => ({
  getSettings: jest.fn(),
  updateSettings: jest.fn(),
  createProductChangeTask: jest.fn(async args => ({ task: args, created: true })),
}));

const reviewTasks = require('../../services/contentReviewTask.service');
const {
  inspectDeploymentChanges,
  listChangedFiles,
} = require('../../services/productChangeReview.service');

const SHA1 = '1'.repeat(40);
const SHA2 = '2'.repeat(40);
const BASE = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);
const ok = body => ({ ok: true, status: 200, json: async () => body });
const names = (prefix, from, to) =>
  Array.from({ length: to - from }, (_, i) => ({ filename: `${prefix}${from + i}.js` }));

describe('product change review file list', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
    jest.clearAllMocks();
    delete process.env.RAILWAY_GIT_COMMIT_SHA;
  });

  test('a small comparison is read once and not marked truncated', async () => {
    global.fetch = jest.fn(async () => ok({ files: [{ filename: 'routes/a.js' }], commits: [] }));
    const result = await listChangedFiles(BASE, HEAD);
    expect(result).toEqual({ files: ['routes/a.js'], truncated: false });
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch.mock.calls[0][0]).toContain('per_page=100&page=1');
  });

  test('pages through the comparison up to the 300 file limit, then adds each commit', async () => {
    const commits = [{ sha: SHA1 }, { sha: SHA2 }];
    global.fetch = jest.fn(async url => {
      if (url.includes(`/commits/${SHA1}`)) {
        return ok({ files: [{ filename: 'routes/locations.js' }] });
      }
      if (url.includes(`/commits/${SHA2}`)) {
        return ok({ files: [{ filename: 'utils/postmark.js' }, { filename: 'file0.js' }] });
      }
      const page = Number(/&page=(\d+)/.exec(url)[1]);
      return ok({
        commits: page === 1 ? commits : [],
        files: page <= 3 ? names('file', (page - 1) * 100, page * 100) : [],
      });
    });
    const result = await listChangedFiles(BASE, HEAD);
    expect(result.files).toHaveLength(302);
    expect(result.files).toEqual(
      expect.arrayContaining(['routes/locations.js', 'utils/postmark.js'])
    );
    expect(result.truncated).toBe(false);
  });

  test('reports truncation when the range has more commits than can be looked up', async () => {
    const commits = Array.from({ length: 100 }, (_, i) => ({ sha: String(i).padStart(40, '0') }));
    global.fetch = jest.fn(async url => {
      if (url.includes('/commits/')) {
        return ok({ files: [] });
      }
      const page = Number(/&page=(\d+)/.exec(url)[1]);
      return ok({
        commits: page <= 2 ? commits : [],
        files: page <= 3 ? names('f', (page - 1) * 100, page * 100) : [],
      });
    });
    const result = await listChangedFiles(BASE, HEAD);
    expect(result.truncated).toBe(true);
  });

  test('a rate-limited commit lookup keeps the files found and reports truncation', async () => {
    global.fetch = jest.fn(async url => {
      if (url.includes(`/commits/${SHA1}`)) {
        return ok({ files: [{ filename: 'routes/locations.js' }] });
      }
      if (url.includes('/commits/')) {
        return { ok: false, status: 403 };
      }
      const page = Number(/&page=(\d+)/.exec(url)[1]);
      return ok({
        commits: page === 1 ? [{ sha: SHA1 }, { sha: SHA2 }] : [],
        files: page <= 3 ? names('f', (page - 1) * 100, page * 100) : [],
      });
    });
    const result = await listChangedFiles(BASE, HEAD);
    expect(result.files).toContain('routes/locations.js');
    expect(result.truncated).toBe(true);
  });

  test('a commit that itself hits the 300 file limit is reported as truncated', async () => {
    global.fetch = jest.fn(async url => {
      if (url.includes('/commits/')) {
        return ok({ files: names('big', 0, 300) });
      }
      const page = Number(/&page=(\d+)/.exec(url)[1]);
      return ok({
        commits: page === 1 ? [{ sha: SHA1 }] : [],
        files: page <= 3 ? names('f', (page - 1) * 100, page * 100) : [],
      });
    });
    expect((await listChangedFiles(BASE, HEAD)).truncated).toBe(true);
  });

  test('ignores commit ids that are not 40 hex characters', async () => {
    global.fetch = jest.fn(async url => {
      if (url.includes('/commits/')) {
        throw new Error('must not be called');
      }
      const page = Number(/&page=(\d+)/.exec(url)[1]);
      return ok({
        commits: page === 1 ? [{ sha: '../../x' }] : [],
        files: page <= 3 ? names('f', (page - 1) * 100, page * 100) : [],
      });
    });
    expect((await listChangedFiles(BASE, HEAD)).truncated).toBe(false);
  });

  test('a truncated list with no relevant files still creates a review task', async () => {
    process.env.RAILWAY_GIT_COMMIT_SHA = HEAD;
    reviewTasks.getSettings.mockResolvedValue({ lastInspectedDeploymentSha: BASE });
    global.fetch = jest.fn(async url => {
      if (url.includes('/commits/')) {
        return { ok: false, status: 403 };
      }
      const page = Number(/&page=(\d+)/.exec(url)[1]);
      return ok({
        commits: page === 1 ? [{ sha: SHA1 }] : [],
        files: page <= 3 ? names('x', (page - 1) * 100, page * 100) : [],
      });
    });
    await inspectDeploymentChanges();
    expect(reviewTasks.createProductChangeTask).toHaveBeenCalledWith(
      expect.objectContaining({ files: [], truncated: true })
    );
  });

  test('a failed GitHub request still throws', async () => {
    global.fetch = jest.fn(async () => ({ ok: false, status: 403 }));
    await expect(listChangedFiles(BASE, HEAD)).rejects.toThrow('GitHub comparison failed with 403');
  });

  test('files past the 300 limit still reach the review task and the baseline moves on', async () => {
    process.env.RAILWAY_GIT_COMMIT_SHA = HEAD;
    reviewTasks.getSettings.mockResolvedValue({ lastInspectedDeploymentSha: BASE });
    global.fetch = jest.fn(async url => {
      if (url.includes(`/commits/${SHA1}`)) {
        return ok({ files: [{ filename: 'routes/supplier-admin.js' }] });
      }
      const page = Number(/&page=(\d+)/.exec(url)[1]);
      return ok({
        commits: page === 1 ? [{ sha: SHA1 }] : [],
        files: page <= 3 ? names('x', (page - 1) * 100, page * 100) : [],
      });
    });
    const result = await inspectDeploymentChanges();
    expect(result.files).toEqual(['routes/supplier-admin.js']);
    expect(reviewTasks.createProductChangeTask).toHaveBeenCalledWith({
      headSha: HEAD,
      baseSha: BASE,
      files: ['routes/supplier-admin.js'],
      truncated: false,
    });
    expect(reviewTasks.updateSettings).toHaveBeenCalledWith(
      { lastInspectedDeploymentSha: HEAD },
      { id: 'system' }
    );
  });
});
