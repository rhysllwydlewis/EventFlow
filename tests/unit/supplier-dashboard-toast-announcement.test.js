'use strict';

/**
 * Dashboard toasts are read out through the page's live region, which is always there. The toast
 * itself is hidden between messages, so text put in as it appears is often not read.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = fs.readFileSync(
  path.join(__dirname, '../../public/assets/js/pages/supplier-dashboard-home.js'),
  'utf8'
);
const notices = source.slice(
  source.indexOf('  let announceTimer = 0;'),
  source.indexOf('  /**\n   * Puts a node in the browser')
);

const element = () => ({
  textContent: '',
  dataset: {},
  attributes: {},
  setAttribute(name, value) {
    this.attributes[name] = value;
  },
});

/** Runs the real notice functions against a stand-in page that holds only the live region. */
function load() {
  const announcer = element();
  const added = [];
  const context = {
    window: { setTimeout, clearTimeout },
    document: {
      querySelector: () => added[0] || null,
      createElement: element,
      body: { appendChild: node => added.push(node) },
    },
    byId: id => (id === 'sr-announcer' ? announcer : null),
    showOnTop() {},
    hideOnTop() {},
  };
  vm.createContext(context);
  const api = vm.runInContext(`${notices}\n({ announce, toast });`, context);
  return { ...api, region: () => announcer.textContent, shown: () => added };
}

describe('supplier dashboard toast announcements', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test('a toast is written to the live region after it has been emptied', () => {
    const { toast, region, shown } = load();
    toast('Reply sent.', 'success');
    expect(region()).toBe('');
    jest.advanceTimersByTime(100);
    expect(region()).toBe('Reply sent.');
    expect(shown()[0].textContent).toBe('Reply sent.');
  });

  test('the toast is not a second live region, so the message is read once', () => {
    const { toast, shown } = load();
    toast('Reply sent.', 'success');
    expect(shown()[0].attributes).toEqual({});
  });

  test('the same message again empties the region first, so it is read again', () => {
    const { toast, region } = load();
    toast('Profile link copied.');
    jest.advanceTimersByTime(100);
    toast('Profile link copied.');
    expect(region()).toBe('');
    jest.advanceTimersByTime(100);
    expect(region()).toBe('Profile link copied.');
  });

  test('messages arriving together are all read', () => {
    const { announce, toast, region } = load();
    toast('Package deleted.');
    announce('Profile health: 80% complete');
    jest.advanceTimersByTime(100);
    expect(region()).toBe('Package deleted. Profile health: 80% complete');
    jest.advanceTimersByTime(1000);
    expect(region()).toBe('');
  });
});
