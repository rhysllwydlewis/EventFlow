'use strict';

const logger = require('../utils/logger');
const reviewTasks = require('./contentReviewTask.service');

const RELEVANT_PATHS = [
  /^public\/(community|pricing|privacy|terms|legal|data-rights)/,
  /^public\/assets\/js\/.*(community|messag|subscription|payment|analytics|cookie|supplier|profile|location|photo|media|upload)/,
  /^routes\/integrations/,
  /^routes\/(community|payment|subscription|messag|analytics|cookie|supplier|profile|location|photo|media|upload|auth|reviews)/,
  /^services\/(community|payment|subscription|messag|analytics|cookie|supplier|profile|location|photo|media|upload|geocod)/,
  /^config\/(billing|policy|content|analytics|cookie)/,
  /^utils\/(postmark|stripe|geocod|analytics)/,
];

function isRelevantPath(file) {
  return RELEVANT_PATHS.some(pattern => pattern.test(String(file || '').replace(/\\/g, '/')));
}

const GITHUB_REPO_API = 'https://api.github.com/repos/rhysllwydlewis/EventFlow';
const PAGE_SIZE = 100;
// GitHub's compare endpoint never lists more than 300 files, however many pages are read.
const COMPARE_FILE_LIMIT = 300;
const MAX_COMPARE_PAGES = 10;
const MAX_COMMIT_LOOKUPS = 100;

async function githubJson(url) {
  const response = await fetch(url, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'EventFlow-policy-review' },
  });
  if (!response.ok) {
    throw new Error(`GitHub comparison failed with ${response.status}`);
  }
  return response.json();
}

/**
 * Every file changed between two commits. The compare API stops at 300 files, so when
 * that limit is hit the files of each commit in the range are added (a single commit
 * rarely reaches the limit). `truncated` is true if the list may still be incomplete.
 */
async function listChangedFiles(baseSha, headSha) {
  const compareUrl = `${GITHUB_REPO_API}/compare/${encodeURIComponent(baseSha)}...${encodeURIComponent(headSha)}`;
  const files = new Set();
  const commits = [];
  for (let page = 1; page <= MAX_COMPARE_PAGES; page++) {
    const comparison = await githubJson(`${compareUrl}?per_page=${PAGE_SIZE}&page=${page}`);
    const pageFiles = comparison.files || [];
    const pageCommits = comparison.commits || [];
    pageFiles.forEach(file => files.add(file.filename));
    commits.push(...pageCommits);
    if (pageFiles.length < PAGE_SIZE && pageCommits.length < PAGE_SIZE) {
      break;
    }
  }
  if (files.size < COMPARE_FILE_LIMIT) {
    return { files: [...files], truncated: false };
  }

  const shas = commits
    .map(commit => String(commit.sha || ''))
    .filter(sha => /^[a-f0-9]{40}$/i.test(sha));
  const lookups = shas.slice(0, MAX_COMMIT_LOOKUPS);
  let looked = 0;
  let commitFilesCapped = false;
  try {
    for (const sha of lookups) {
      const commit = await githubJson(`${GITHUB_REPO_API}/commits/${encodeURIComponent(sha)}`);
      const commitFiles = commit.files || [];
      commitFiles.forEach(file => files.add(file.filename));
      if (commitFiles.length >= COMPARE_FILE_LIMIT) {
        commitFilesCapped = true;
      }
      looked += 1;
    }
  } catch (error) {
    // Most likely GitHub's unauthenticated rate limit: keep what was found and say it is partial.
    logger.warn('Product change review: commit lookup stopped early', { message: error.message });
  }
  return { files: [...files], truncated: commitFilesCapped || looked < shas.length };
}

async function inspectDeploymentChanges() {
  const headSha = process.env.RAILWAY_GIT_COMMIT_SHA || process.env.GIT_COMMIT_SHA || '';
  if (!/^[a-f0-9]{40}$/i.test(headSha)) {
    return { skipped: true, reason: 'deployment SHA unavailable' };
  }
  const settings = await reviewTasks.getSettings();
  const baseSha = settings.lastInspectedDeploymentSha;
  if (!baseSha) {
    await reviewTasks.updateSettings({ lastInspectedDeploymentSha: headSha }, { id: 'system' });
    return { skipped: true, reason: 'deployment baseline recorded', headSha };
  }
  if (baseSha === headSha) {
    return { skipped: true, reason: 'deployment already inspected', headSha };
  }

  const { files: changedFiles, truncated } = await listChangedFiles(baseSha, headSha);
  const files = changedFiles.filter(isRelevantPath);
  let task = null;
  if (files.length || truncated) {
    task = await reviewTasks.createProductChangeTask({ headSha, baseSha, files, truncated });
  }
  await reviewTasks.updateSettings({ lastInspectedDeploymentSha: headSha }, { id: 'system' });
  return { skipped: false, headSha, baseSha, files, truncated, task };
}

module.exports = { RELEVANT_PATHS, listChangedFiles, inspectDeploymentChanges, isRelevantPath };
