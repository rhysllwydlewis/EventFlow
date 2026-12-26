'use strict';

/**
 * The dashboard's "Edit profile" and "Create package" buttons when the profile request fails. The
 * page does not know whether there is a profile, so neither editor may open: a blank one told a
 * supplier who already had a profile to create it.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const appJs = fs.readFileSync(path.join(__dirname, '../../public/assets/js/app.js'), 'utf8');
const source = appJs.slice(
  appJs.indexOf('function bindSupplierEditorButtons()'),
  appJs.indexOf('async function initDashSupplier()')
);
const FAILED = 'error:Your profile could not be loaded. Reload the page and try again.';

/** Runs the real function against two stand-in buttons and records what a press does. */
function dashboard() {
  const events = [];
  const buttons = {};
  ['toggle-profile-form', 'toggle-package-form'].forEach(id => {
    buttons[id] = {
      disabled: false,
      setAttribute() {},
      removeAttribute() {},
      addEventListener(type, listener) {
        this.press = listener;
      },
    };
  });
  const context = {
    window: {},
    document: { getElementById: id => buttons[id], querySelector: () => null },
    queueMicrotask: run => run(),
    toggleProfileForm: () => events.push('profile'),
    togglePackageForm: () => events.push('package'),
    efSay: (message, type) => events.push(`${type}:${message}`),
  };
  vm.createContext(context);
  const editors = vm.runInContext(`${source}\nbindSupplierEditorButtons();`, context);
  return { events, buttons, editors, window: context.window };
}

describe('supplier dashboard editors after a failed profile load', () => {
  test.each(['toggle-profile-form', 'toggle-package-form'])(
    'a later press on %s says so instead of opening a blank editor',
    id => {
      const page = dashboard();
      page.editors.ready();
      page.buttons[id].press();
      expect(page.events).toEqual([FAILED]);
    }
  );

  test('a press held while loading says so when the load fails', () => {
    const page = dashboard();
    page.buttons['toggle-profile-form'].press();
    page.editors.ready();
    expect(page.events).toEqual([FAILED]);
  });

  test('a supplier with no profile yet can still open the editor to create one', () => {
    const page = dashboard();
    page.window._efCachedSuppliers = [];
    page.editors.ready();
    page.buttons['toggle-profile-form'].press();
    expect(page.events).toEqual(['profile']);
  });

  test('a failed load leaves the profile list unset, which is what the buttons go by', () => {
    const load = appJs.slice(
      appJs.indexOf('async function loadSuppliers()'),
      appJs.indexOf('function populateSupplierForm(')
    );
    const onFailure = load.slice(load.indexOf('} catch (err) {'));
    expect(onFailure).toContain('showSupplierLoadError()');
    expect(onFailure).not.toContain('_efCachedSuppliers');
  });

  test("the profile card's Try again reloads the page, the only thing that asks for it again", () => {
    const home = fs.readFileSync(
      path.join(__dirname, '../../public/assets/js/pages/supplier-dashboard-home.js'),
      'utf8'
    );
    const card = appJs.slice(
      appJs.indexOf('function showSupplierLoadError()'),
      appJs.indexOf('function renderSupplierCards(')
    );
    expect(card).toContain('data-sdh-action="reload-page"');
    expect(home).toContain("'reload-page': () => window.location.reload()");
  });
});
