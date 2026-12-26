/**
 * WCAG 2.5.3 (Label in Name): voice-control users say the words they can see, so a
 * control's accessible name has to contain its visible text. Also guards the /plan list
 * blocks, which kept dark-theme colours on a white card and were unreadable.
 */

const fs = require('fs');
const path = require('path');

const read = file => fs.readFileSync(path.join(__dirname, '../../public', file), 'utf8');

describe('accessible names contain the visible text', () => {
  it.each([
    ['Add to plan', 'aria-label="Add to plan: ${escapeHtml(pkg.title)}"'],
    ['Detailed View', 'aria-label="Detailed View: ${escapeHtml(pkg.title)}"'],
    ['View Profile', 'aria-label="View Profile: ${escapeHtml(supplier.name)}"'],
  ])('supplier search "%s" leads its name with that text', (_text, label) => {
    expect(read('assets/js/pages/suppliers-init.js')).toContain(label);
  });

  it('supplier profile "Add to plan" leads its name with that text', () => {
    expect(read('assets/js/supplier-profile-packages-v2.js')).toContain(
      '`Add to plan: ${titleText}`'
    );
  });

  it.each([
    ['assets/js/pages/start-wizard.js', /aria-label="Use [^"]*template"/],
    ['assets/js/templates.js', /aria-label="Use [^"]*template"/],
    ['assets/js/recommendations-widget.js', /class="recommendation-card" aria-label=/],
    ['assets/js/pages/guides-init.js', /data-guide-title="[^"]*" aria-label="[^"]*">\s*<div/],
    ['guides.html', /class="guides-tool-card" aria-label=/],
    ['notifications.html', /id="mark-all-read-btn" aria-label=/],
    ['assets/js/pages/suppliers-mobile.js', /setAttribute\('aria-label'[^\n]*advanced filters/],
  ])('%s does not override the visible text', (file, override) => {
    expect(read(file)).not.toMatch(override);
  });
});

describe('/plan list blocks on a white card', () => {
  const css = read('assets/css/styles.css');
  const rule = selector => css.match(new RegExp(`\\n${selector} \\{([^}]*)\\}`))[1];

  it('has a near-transparent background', () => {
    const alpha = Number(rule('\\.plan-list-block').match(/background: rgba\([^)]*,([\d.]+)\)/)[1]);
    expect(alpha).toBeLessThanOrEqual(0.05);
  });

  it('does not fade the empty-state text', () => {
    expect(rule('\\.plan-list-empty')).not.toContain('opacity');
  });
});
