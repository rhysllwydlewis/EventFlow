/**
 * Integration tests: Messenger v4 stabilization — notification pipeline,
 * context type validation, route mounts, and unread count consistency.
 *
 * All assertions are static (file/source inspection) so they run without a
 * live database, matching the style of existing integration tests in this
 * directory.
 */

'use strict';

const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------------------
// Source files under test
// ---------------------------------------------------------------------------

const ROOT = path.resolve(__dirname, '..', '..');

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

const routerSrc = read('routes/messenger-v4.js');
const svcSrc = read('services/notification.service.js');
const notifSvcSrc = read('services/notificationService.js');
const modelSrc = read('models/ConversationV4.js');
const routeIndexSrc = read('routes/index.js');
const unreadBadgeSrc = read('public/assets/js/unread-badge-manager.js');
const messengerAppV4Src = read('public/messenger/js/MessengerAppV4.js');
const notifBridgeSrc = read('public/messenger/js/NotificationBridgeV4.js');

// ---------------------------------------------------------------------------
// 1. Consolidated notification service
// ---------------------------------------------------------------------------

describe('Notification service consolidation', () => {
  it('notification.service.js is the canonical service used by routes/notifications.js', () => {
    const notifRoutes = read('routes/notifications.js');
    expect(notifRoutes).toContain("require('../services/notification.service')");
  });

  it('notificationService.js carries a deprecation notice', () => {
    expect(notifSvcSrc).toMatch(/@deprecated/i);
    expect(notifSvcSrc).toContain('notification.service.js');
  });

  it('messenger-v4 route imports NotificationService from the canonical module', () => {
    expect(routerSrc).toContain("require('../services/notification.service')");
  });

  it('messenger-v4 creates a getNotificationService() helper', () => {
    expect(routerSrc).toContain('getNotificationService');
  });

  it('messenger-v4 service enqueues notification jobs after send', () => {
    const messengerSvcSrc = read('services/messenger-v4.service.js');
    expect(messengerSvcSrc).toContain('enqueueNotificationJob');
    expect(messengerSvcSrc).toContain('messageId: String(message._id)');
  });

  it('email worker strips CR/LF from sender name to prevent header injection', () => {
    const emailWorkerSrc = read('services/queue/workers/email.worker.js');
    expect(emailWorkerSrc).toContain("replace(/[\\r\\n]/g, ' ')");
  });

  it('email worker strips CR/LF from context title to prevent header injection', () => {
    const emailWorkerSrc = read('services/queue/workers/email.worker.js');
    expect(emailWorkerSrc).toContain('contextTitle');
    expect(emailWorkerSrc).toContain("replace(/[\\r\\n]/g, ' ')");
  });

  it('queue jobs use deterministic BullMQ-safe message and recipient IDs', () => {
    const queueSrc = read('services/queue/index.js');
    expect(queueSrc).toContain('jobId: notificationJobId(job.messageId)');
    expect(queueSrc).toContain('jobId: emailJobId(job.messageId, job.recipientId)');
    expect(queueSrc).toContain("return stableJobId('message', [messageId])");
    expect(queueSrc).toContain("return stableJobId('message-email', [messageId, recipientId])");
  });

  it('notifyNewMessage actionUrl points to /messenger/ (not legacy /messages.html)', () => {
    const fnStart = svcSrc.indexOf('async notifyNewMessage(');
    const fnEnd = svcSrc.indexOf('async notifyBookingUpdate');
    const fnBody = svcSrc.substring(fnStart, fnEnd > fnStart ? fnEnd : undefined);
    expect(fnBody).toContain('/messenger/?conversation=');
    expect(fnBody).not.toContain('/messages.html');
  });
});

// ---------------------------------------------------------------------------
// 2. Shared context type constants
// ---------------------------------------------------------------------------

describe('Shared messenger context type constants (utils/messengerContextTypes.js)', () => {
  let constants;

  beforeAll(() => {
    constants = require(path.join(ROOT, 'utils/messengerContextTypes'));
  });

  it('exports CONVERSATION_CONTEXT_TYPES array', () => {
    expect(Array.isArray(constants.CONVERSATION_CONTEXT_TYPES)).toBe(true);
    expect(constants.CONVERSATION_CONTEXT_TYPES.length).toBeGreaterThan(0);
  });

  it('exports CONVERSATION_V4_TYPES array', () => {
    expect(Array.isArray(constants.CONVERSATION_V4_TYPES)).toBe(true);
    expect(constants.CONVERSATION_V4_TYPES.length).toBeGreaterThan(0);
  });

  it('CONVERSATION_CONTEXT_TYPES covers all required context categories', () => {
    const { CONVERSATION_CONTEXT_TYPES: types } = constants;
    expect(types).toContain('supplier_profile');
    expect(types).toContain('package');
    expect(types).toContain('marketplace_listing');
    expect(types).toContain('find_a_supplier');
  });

  it('CONVERSATION_V4_TYPES covers all standard conversation types', () => {
    const { CONVERSATION_V4_TYPES: types } = constants;
    expect(types).toContain('direct');
    expect(types).toContain('marketplace');
    expect(types).toContain('enquiry');
    expect(types).toContain('supplier_network');
    expect(types).toContain('support');
  });

  it('model imports from messengerContextTypes instead of defining its own arrays', () => {
    expect(modelSrc).toContain("require('../utils/messengerContextTypes')");
  });

  it('route imports CONVERSATION_CONTEXT_TYPES from model (which re-exports from utils)', () => {
    expect(routerSrc).toContain('CONVERSATION_CONTEXT_TYPES');
  });

  it('route validates context.type against CONVERSATION_CONTEXT_TYPES', () => {
    expect(routerSrc).toContain('CONVERSATION_CONTEXT_TYPES.includes(contextType)');
  });
});

// ---------------------------------------------------------------------------
// 3. Route mounts and deprecated-route cleanup
// ---------------------------------------------------------------------------

describe('Route mounts — messenger-v4 is the active production path', () => {
  it('routes/index.js mounts messenger-v4 at /api/v4/messenger', () => {
    expect(routeIndexSrc).toContain("app.use('/api/v4/messenger'");
  });

  it('routes/index.js redirects /messages to /messenger/', () => {
    expect(routeIndexSrc).toContain("'/messages'");
    expect(routeIndexSrc).toContain("'/messenger/'");
  });

  it('routes/index.js redirects /messages.html to /messenger/', () => {
    expect(routeIndexSrc).toContain("'/messages.html'");
    expect(routeIndexSrc).toContain("'/messenger/'");
  });

  it('messenger-v4 route is initialised via initialize() before mounting', () => {
    expect(routeIndexSrc).toContain('messengerV4.initialize');
  });

  it('messenger/index.html carries meta robots noindex (private SPA must not be indexed)', () => {
    const messengerHtml = read('public/messenger/index.html');
    expect(messengerHtml).toContain('name="robots"');
    expect(messengerHtml).toContain('noindex');
  });
});

// ---------------------------------------------------------------------------
// 4. Unread count consistency
// ---------------------------------------------------------------------------

describe('Unread count consistency', () => {
  it('UnreadBadgeManager polls /api/v4/messenger/unread-count (canonical endpoint)', () => {
    expect(unreadBadgeSrc).toContain('/api/v4/messenger/unread-count');
  });

  it('UnreadBadgeManager listens for messenger:unread-count events from MessengerAppV4', () => {
    expect(unreadBadgeSrc).toContain("'messenger:unread-count'");
  });

  it('MessengerAppV4 dispatches messenger:unread-count CustomEvent', () => {
    expect(messengerAppV4Src).toContain("'messenger:unread-count'");
  });

  it('NotificationBridgeV4 listens for messenger:unread-count to update the badge', () => {
    expect(notifBridgeSrc).toContain("'messenger:unread-count'");
  });

  it('messenger-v4 service exposes getUnreadCount for the badge API endpoint', () => {
    const messengerSvcSrc = read('services/messenger-v4.service.js');
    expect(messengerSvcSrc).toContain('getUnreadCount');
  });

  it('messenger-v4 route exposes GET /unread-count endpoint', () => {
    expect(routerSrc).toContain("'/unread-count'");
    expect(routerSrc).toContain('getUnreadCount');
  });

  it('UnreadBadgeManager.updatePageTitle matches /messenger/ path (not just /messages)', () => {
    // '/messenger/'.includes('messages') === false — must check 'messenger' explicitly
    expect(unreadBadgeSrc).toContain("pathname.includes('messenger')");
  });

  it('UnreadBadgeManager.updatePageTitle uses canonical page title "Messenger | Event-Flow.co.uk"', () => {
    expect(unreadBadgeSrc).toContain('Messenger | Event-Flow.co.uk');
  });
});

// ---------------------------------------------------------------------------
// 5. Frontend context type usage
// ---------------------------------------------------------------------------

describe('Frontend data-context-type attribute values', () => {
  const VALID_CONTEXT_TYPES = [
    'package',
    'supplier_profile',
    'marketplace_listing',
    'find_a_supplier',
  ];

  // Search all HTML and JS files in public/ for data-context-type= usages
  // Excludes JSDoc/comment lines (lines starting with * or // after trim)
  function collectContextTypeValues() {
    const found = [];
    const publicDir = path.join(ROOT, 'public');

    function walk(dir) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(fullPath);
          continue;
        }
        if (!entry.name.endsWith('.html') && !entry.name.endsWith('.js')) {
          continue;
        }
        const src = fs.readFileSync(fullPath, 'utf8');
        for (const line of src.split('\n')) {
          // Skip comment lines (JSDoc, inline comments)
          const trimmed = line.trimStart();
          if (trimmed.startsWith('*') || trimmed.startsWith('//')) {
            continue;
          }
          const regex = /data-context-type=["']([^"']+)["']/g;
          let m;
          while ((m = regex.exec(line)) !== null) {
            found.push({ value: m[1], file: path.relative(ROOT, fullPath) });
          }
        }
      }
    }

    walk(publicDir);
    return found;
  }

  it('all data-context-type values in public/ HTML/JS are valid CONVERSATION_CONTEXT_TYPES', () => {
    const usages = collectContextTypeValues();
    const invalid = usages.filter(u => !VALID_CONTEXT_TYPES.includes(u.value));
    if (invalid.length > 0) {
      const details = invalid.map(u => `  "${u.value}" in ${u.file}`).join('\n');
      throw new Error(
        `Found invalid data-context-type values (must be one of: ${VALID_CONTEXT_TYPES.join(', ')}):\n${details}`
      );
    }
    // At least one usage must exist to confirm the attribute is in use
    expect(usages.length).toBeGreaterThan(0);
  });

  it('supplier.html uses supplier_profile (not the bare "supplier") as context type', () => {
    const supplierHtml = read('public/supplier.html');
    const matches = [...supplierHtml.matchAll(/data-context-type=["']([^"']+)["']/g)];
    matches.forEach(m => {
      expect(VALID_CONTEXT_TYPES).toContain(m[1]);
    });
  });
});
