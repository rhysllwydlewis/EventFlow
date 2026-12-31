/**
 * One spelling per HTML page.
 *
 * Page guards and the template renderer compare the request path as sent, but
 * express.static percent-decodes and normalises it before picking a file. So
 * `//admin-users.html` or `/%61dmin-users.html` matched no guard and was still
 * served. This rewrites such a request to the plain path before anything else
 * looks at it. Only requests that land on an HTML page are touched, so encoded
 * path parameters elsewhere (tokens, slugs) arrive exactly as sent.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { resolveInside } = require('../utils/safePath');

function isFile(rootDir, relativePath) {
  const file = resolveInside(rootDir, relativePath);
  try {
    return Boolean(file) && fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

// The files a path can end up serving: itself, `<path>.html` (the template
// renderer) or a directory's index.html (express.static).
function servesHtmlPage(rootDir, pagePath) {
  const base = pagePath.replace(/\/$/, '');
  return [base, `${base}.html`, `${base}/index.html`].some(
    candidate => candidate.endsWith('.html') && isFile(rootDir, candidate)
  );
}

/**
 * @param {{root: string}} options Directory the pages are served from.
 * @returns {Function} Express middleware
 */
function canonicalHtmlPathMiddleware({ root }) {
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return next();
    }

    const queryStart = req.url.indexOf('?');
    const rawPath = queryStart === -1 ? req.url : req.url.slice(0, queryStart);
    let decodedPath;
    try {
      decodedPath = decodeURIComponent(rawPath);
    } catch {
      return next(); // Malformed encoding names no file
    }

    const pagePath = path.posix.normalize(decodedPath);
    if (pagePath === rawPath || !pagePath.startsWith('/') || !servesHtmlPage(root, pagePath)) {
      return next();
    }

    req.url = encodeURI(pagePath) + (queryStart === -1 ? '' : req.url.slice(queryStart));
    // Guards build their login `?redirect=` from originalUrl. Left as sent, a value
    // such as //other.host/../plan would be carried into it.
    req.originalUrl = req.url;
    return next();
  };
}

module.exports = { canonicalHtmlPathMiddleware };
