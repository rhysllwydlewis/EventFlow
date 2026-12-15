'use strict';

const path = require('path');

/**
 * Join a relative path onto a directory and refuse anything that lands outside it.
 *
 * @param {string} rootDir Directory the result must stay inside.
 * @param {...string} segments Path parts that may come from a request.
 * @returns {string|null} The absolute path, or null when it would leave rootDir.
 */
function resolveInside(rootDir, ...segments) {
  const root = path.resolve(rootDir);
  // join, not resolve: a segment that starts with / stays under rootDir instead of replacing it
  const resolved = path.resolve(path.join(root, ...segments));
  if (!resolved.startsWith(root + path.sep)) {
    return null;
  }
  return resolved;
}

module.exports = { resolveInside };
