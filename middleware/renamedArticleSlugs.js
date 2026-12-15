'use strict';

/**
 * Guides that were renamed when the brand name left their web addresses. The old
 * addresses are indexed and linked from elsewhere, so they redirect permanently.
 * Used by server.js and by the static test server.
 */
const RENAMED_ARTICLE_SLUGS = {
  'wedding-website-on-eventflow-guide': 'wedding-website-guide',
  'hiring-suppliers-on-eventflow-guide': 'hiring-suppliers-guide',
};

const RENAMED_ARTICLE_PATH = /^\/articles\/([a-z0-9-]+?)(?:\.html)?\/?$/i;

function redirectRenamedArticle(req, res, next) {
  const target = RENAMED_ARTICLE_SLUGS[req.params[0].toLowerCase()];
  if (!target) {
    return next();
  }
  const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  return res.redirect(301, `/articles/${target}${qs}`);
}

module.exports = { RENAMED_ARTICLE_SLUGS, RENAMED_ARTICLE_PATH, redirectRenamedArticle };
