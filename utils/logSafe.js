'use strict';

/**
 * Make a value safe to put in a log line. Anything that came from a request, a webhook payload
 * or a third-party response can carry line breaks, and a line break in a log entry lets the
 * sender write a fake entry of their own (log injection). Line breaks and other control
 * characters become a single space, and very long values are cut short.
 *
 * @param {*} value Anything. null and undefined become an empty string.
 * @param {number} [maxLength=500] Longest result, in characters.
 * @returns {string}
 */
function logSafe(value, maxLength = 500) {
  if (value === null || value === undefined) {
    return '';
  }
  const text = typeof value === 'string' ? value : String(value);
  return (
    text
      .replace(/\n|\r/g, ' ')
      .replace(/[\u2028\u2029]/g, ' ')
      // eslint-disable-next-line no-control-regex -- stripping control characters is the point
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .slice(0, maxLength)
  );
}

module.exports = { logSafe };
