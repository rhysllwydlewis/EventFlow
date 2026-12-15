/**
 * Admin Routes
 * Handles admin-only operations: approvals, metrics, moderation, and exports
 */

'use strict';

const path = require('path');
const logger = require('../utils/logger');
const { logSafe } = require('../utils/logSafe');
const { resolveInside } = require('../utils/safePath');
const { getSafeStripeSecretKey } = require('../utils/previewSafety');
const { priceFields, packagePriceText } = require('../utils/packagePrice');
const { dropLiveSessions } = require('../utils/accountRestriction');
const fs = require('fs');
const crypto = require('crypto');
const validator = require('validator');
const express = require('express');
const multer = require('multer');
const { uid } = require('../store');
const { authRequired, roleRequired } = require('../middleware/auth');
const { auditLog, AUDIT_ACTIONS } = require('../middleware/audit');
const { csrfProtection } = require('../middleware/csrf');
const { writeLimiter, apiLimiter } = require('../middleware/rateLimits');
const { CORE_FEATURE_FLAGS, enforceCoreFeatureFlags } = require('../middleware/features');
const dbUnified = require('../db-unified');
const mongoDb = require('../db');
const NotificationService = require('../services/notification.service');
const { normalizeTicketRecord } = require('../utils/ticketNormalization');
const { PRIORITY_RANK } = require('../utils/tierPriority');
const {
  buildSupplierProGrantUpdate,
  buildSupplierProRevokeUpdate,
} = require('../utils/supplierProGrant');
const { PLACEHOLDER_PACKAGE_IMAGE } = require('../utils/constants');
const { validatePackageImageUrl } = require('../utils/packageImageUrl');
const photoUpload = require('../photo-upload');
const { deleteUnusedStoredCopies } = require('../utils/photoStoredCopies');
const { supplierPhotoRecords } = require('../utils/removedRecordPhotos');
const postmark = require('../utils/postmark');
const { FROM_SUPPORT: POSTMARK_FROM_SUPPORT_ADDR } = postmark;
const { VERIFICATION_STATES } = require('../utils/supplierVerificationStateMachine');
const { sanitiseText } = require('../utils/sanitise');
const { COLLAGE_TILE_MIN_WIDTH, pickVideoFile } = require('../utils/pexels-video-files');
const {
  stripSecretFields,
  stripMessageBody,
  withoutPrivateText,
} = require('../utils/adminExportSanitizer');
const { runActionPrompts, notifyCronChanged } = require('../services/actionPromptScheduler');
const locationRegistry = require('../services/locationRegistry.service');
const locationPageService = require('../services/locationPage.service');
const { approvalDecision } = require('../services/seoRecordLifecycle.util');
const { buildPaymentsView } = require('../services/adminPaymentsView');
const { addPublicProfilePath } = require('../utils/publicSupplierProfilePath');

const router = express.Router();

// Constants
const BATCH_PHOTO_LIMIT = 50; // Maximum photos that can be processed in a single batch operation

/**
 * Check if collage debug logging is enabled
 * @returns {boolean} True if debug logging should be enabled
 */
function isCollageDebugEnabled() {
  return process.env.NODE_ENV === 'development' || process.env.DEBUG_COLLAGE === 'true';
}

// Initialize Stripe if available
let stripe = null;
let STRIPE_ENABLED = false;

try {
  const stripeSecretKey = getSafeStripeSecretKey();
  if (stripeSecretKey) {
    // Try to load Stripe module - it might not be installed
    try {
      const stripeLib = require('stripe');
      stripe = stripeLib(stripeSecretKey, {
        apiVersion: '2025-12-15.clover',
      });
      STRIPE_ENABLED = true;
      logger.info('Stripe initialized successfully for admin routes');
    } catch (requireErr) {
      logger.warn('Stripe package not available:', requireErr.message);
    }
  } else {
    logger.info('Stripe secret key not configured, Stripe features will be disabled');
  }
} catch (err) {
  logger.error('Failed to initialize Stripe in admin routes:', err.message);
}

// This will be set by the main server.js when mounting these routes
let supplierIsProActiveFn = null;
let seedFn = null;

/**
 * Set helper functions (injected from server.js)
 * @param {Function} supplierIsProActive - Check if supplier Pro plan is active
 * @param {Function} seed - Re-seed database function
 */
function setHelperFunctions(supplierIsProActive, seed) {
  supplierIsProActiveFn = supplierIsProActive;
  seedFn = seed;
}

/**
 * Get a NotificationService instance using the live DB and WebSocket server.
 * @param {Object} req - Express request (used to resolve the WS server)
 * @returns {Promise<NotificationService|null>}
 */
async function getNotificationService(req) {
  try {
    const db = await mongoDb.getDb();
    const wsServer =
      req && req.app ? req.app.get('wsServerV2') || req.app.get('wsServer') || null : null;
    return new NotificationService(db, wsServer);
  } catch (err) {
    logger.warn('Could not create NotificationService for admin routes:', err.message);
    return null;
  }
}

/**
 * GET /api/admin/db-status
 * Get database connection status
 */
router.get('/db-status', authRequired, roleRequired('admin'), (_req, res) => {
  const status = dbUnified.getDatabaseStatus();
  const metrics = dbUnified.getQueryMetrics();
  res.json({
    dbType: status.type,
    initialized: status.state === 'completed',
    state: status.state,
    connected: status.connected,
    error: status.error,
    queryMetrics: {
      totalQueries: metrics.totalQueries,
      avgQueryTimeMs: Math.round(metrics.avgQueryTime * 100) / 100,
      slowQueries: metrics.slowQueries,
    },
  });
});

// Cache for dashboard stats
let dashboardStatsCache = null;
let dashboardStatsCacheTime = 0;
const DASHBOARD_STATS_CACHE_TTL = 60000; // 60 seconds

/**
 * Calculate dashboard statistics using efficient counting
 * @returns {Promise<Object>} Dashboard statistics
 */
async function calculateDashboardStats() {
  // Use Promise.all with count operations instead of full reads
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const [
    totalUsers,
    verifiedUsers,
    unverifiedUsers,
    suspendedUsers,
    customerCount,
    supplierCount,
    adminCount,
    totalSuppliers,
    pendingSuppliers,
    approvedSuppliers,
    verifiedSuppliers,
    proSuppliers,
    featuredSuppliers,
    totalPackages,
    pendingPackages,
    approvedPackages,
    featuredPackages,
    totalPhotos,
    approvedPhotos,
    rejectedPhotos,
    totalTickets,
    openTickets,
    inProgressTickets,
    closedTickets,
    totalPlans,
    activePlans,
    totalMarketplace,
  ] = await Promise.all([
    dbUnified.count('users'),
    dbUnified.count('users', { verified: true }),
    dbUnified.count('users', { verified: false }),
    dbUnified.count('users', { suspended: true }),
    dbUnified.count('users', { role: 'customer' }),
    dbUnified.count('users', { role: 'supplier' }),
    dbUnified.count('users', { role: 'admin' }),
    dbUnified.count('suppliers'),
    dbUnified.count('suppliers', { approved: false }),
    dbUnified.count('suppliers', { approved: true }),
    dbUnified.count('suppliers', { verified: true }),
    dbUnified.count('suppliers', { isPro: true }),
    dbUnified.count('suppliers', { featured: true }),
    dbUnified.count('packages'),
    dbUnified.count('packages', { approved: false }),
    dbUnified.count('packages', { approved: true }),
    dbUnified.count('packages', { featured: true }),
    dbUnified.count('photos'),
    dbUnified.count('photos', { approved: true }),
    dbUnified.count('photos', { rejected: true }),
    dbUnified.count('tickets'),
    dbUnified.count('tickets', { status: 'open' }),
    dbUnified.count('tickets', { status: 'in_progress' }),
    dbUnified.count('tickets', { status: 'closed' }),
    dbUnified.count('plans'),
    dbUnified.count('plans', { status: 'active' }),
    dbUnified.count('marketplace_listings'),
  ]);

  // For complex filters (date comparisons, multiple conditions), we need to use MongoDB's query language
  // For local storage fallback, we still need to load and filter
  const dbType = dbUnified.getDatabaseType();
  let recentSignups = 0;
  let pendingPhotos = 0;
  let highPriorityTickets = 0;
  let pendingMarketplace = 0;
  let activeMarketplace = 0;
  let recentActivity24h = 0;
  let recentActivity7d = 0;

  if (dbType === 'mongodb') {
    // Use MongoDB date queries for efficiency
    const [
      recentSignupsResult,
      pendingPhotosResult,
      highPriorityResult,
      pendingMarketplaceResult,
      activeMarketplaceResult,
      recent24hResult,
      recent7dResult,
    ] = await Promise.all([
      dbUnified.count('users', { createdAt: { $gte: dayAgo.toISOString() } }),
      dbUnified.count('photos', { approved: false, rejected: false }),
      dbUnified.count('tickets', { priority: 'high', status: { $ne: 'closed' } }),
      dbUnified.count('marketplace_listings', { approved: false, status: 'pending' }),
      dbUnified.count('marketplace_listings', { approved: true, status: 'active' }),
      dbUnified.count('audit_logs', { timestamp: { $gte: dayAgo.toISOString() } }),
      dbUnified.count('audit_logs', { timestamp: { $gte: weekAgo.toISOString() } }),
    ]);

    recentSignups = recentSignupsResult;
    pendingPhotos = pendingPhotosResult;
    highPriorityTickets = highPriorityResult;
    pendingMarketplace = pendingMarketplaceResult;
    activeMarketplace = activeMarketplaceResult;
    recentActivity24h = recent24hResult;
    recentActivity7d = recent7dResult;
  } else {
    // Fallback for local storage - need to load and filter
    const [users, photos, ticketsRaw, marketplaceListings, auditLogs] = await Promise.all([
      dbUnified.read('users'),
      dbUnified.read('photos'),
      dbUnified.read('tickets'),
      dbUnified.read('marketplace_listings'),
      dbUnified.read('audit_logs'),
    ]);

    const tickets = ticketsRaw.map(ticket => normalizeTicketRecord(ticket, { generateId: uid }));

    recentSignups = users.filter(u => {
      const createdAt = new Date(u.createdAt);
      return createdAt > dayAgo;
    }).length;

    pendingPhotos = photos.filter(p => !p.approved && !p.rejected).length;

    highPriorityTickets = tickets.filter(
      t => t.priority === 'high' && t.status !== 'closed'
    ).length;

    pendingMarketplace = marketplaceListings.filter(
      l => !l.approved && l.status === 'pending'
    ).length;

    activeMarketplace = marketplaceListings.filter(l => l.approved && l.status === 'active').length;

    recentActivity24h = auditLogs.filter(log => {
      const logTime = new Date(log.timestamp);
      return logTime > dayAgo;
    }).length;

    recentActivity7d = auditLogs.filter(log => {
      const logTime = new Date(log.timestamp);
      return logTime > weekAgo;
    }).length;
  }

  return {
    users: {
      total: totalUsers,
      verified: verifiedUsers,
      unverified: unverifiedUsers,
      suspended: suspendedUsers,
      customers: customerCount,
      suppliers: supplierCount,
      admins: adminCount,
      recentSignups,
    },
    suppliers: {
      total: totalSuppliers,
      pending: pendingSuppliers,
      approved: approvedSuppliers,
      verified: verifiedSuppliers,
      pro: proSuppliers,
      featured: featuredSuppliers,
    },
    packages: {
      total: totalPackages,
      pending: pendingPackages,
      approved: approvedPackages,
      featured: featuredPackages,
    },
    photos: {
      total: totalPhotos,
      pending: pendingPhotos,
      approved: approvedPhotos,
      rejected: rejectedPhotos,
    },
    tickets: {
      total: totalTickets,
      open: openTickets,
      inProgress: inProgressTickets,
      closed: closedTickets,
      highPriority: highPriorityTickets,
    },
    marketplace: {
      total: totalMarketplace,
      pending: pendingMarketplace,
      active: activeMarketplace,
    },
    plans: {
      total: totalPlans,
      active: activePlans,
    },
    recentActivity: {
      last24Hours: recentActivity24h,
      last7Days: recentActivity7d,
    },
    pendingActions: {
      totalPending: pendingSuppliers + pendingPackages + pendingPhotos + pendingMarketplace,
      breakdown: {
        suppliers: pendingSuppliers,
        packages: pendingPackages,
        photos: pendingPhotos,
        marketplace: pendingMarketplace,
      },
    },
  };
}

/**
 * GET /api/admin/dashboard/stats
 * Get comprehensive dashboard statistics for admin overview
 */
router.get('/dashboard/stats', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    const now = Date.now();

    // Return cached stats if still valid
    if (dashboardStatsCache && now - dashboardStatsCacheTime < DASHBOARD_STATS_CACHE_TTL) {
      return res.json(dashboardStatsCache);
    }

    // Calculate fresh stats using Promise.all([dbUnified.read('users'), dbUnified.read('suppliers'), ...])
    // Returns: { users:, suppliers:, packages:, photos:, tickets:, marketplace:, pendingActions: }
    const stats = await calculateDashboardStats();

    // Update cache
    dashboardStatsCache = stats;
    dashboardStatsCacheTime = now;

    res.json(stats);
  } catch (error) {
    logger.error('Error fetching dashboard stats:', error);
    res.status(500).json({ error: 'Failed to fetch dashboard statistics' });
  }
});

/**
 * GET /api/admin/dashboard/recent-activity
 * Get recent admin activity for timeline view
 */
router.get('/dashboard/recent-activity', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    const limit = parseInt(req.query.limit, 10) || 20;
    const auditLogs = await dbUnified.read('audit_logs');

    // Sort by timestamp descending (newest first) and limit
    const recentLogs = auditLogs
      .sort((a, b) => {
        const aTime = new Date(a.timestamp).getTime();
        const bTime = new Date(b.timestamp).getTime();
        return bTime - aTime;
      })
      .slice(0, limit);

    // Enrich with human-readable descriptions
    const enrichedLogs = recentLogs.map(log => ({
      ...log,
      description: formatActionDescription(log),
      timeAgo: getTimeAgo(log.timestamp),
    }));

    res.json({ activities: enrichedLogs });
  } catch (error) {
    logger.error('Error fetching recent activity:', error);
    res.status(500).json({ error: 'Failed to fetch recent activity' });
  }
});

// Helper function to parse duration strings into milliseconds
// Supports: '1d', '2h', '30m', '7days', '24hours', '60minutes'
function parseDuration(str) {
  if (!str) {
    return 0;
  }
  const days = str.match(/(\d{1,9})\s{0,10}d(ay)?s?/i);
  const hours = str.match(/(\d{1,9})\s{0,10}h(our)?s?/i);
  const minutes = str.match(/(\d{1,9})\s{0,10}m(in(ute)?)?s?/i);
  return (
    (days ? Number(days[1]) * 86400000 : 0) +
    (hours ? Number(hours[1]) * 3600000 : 0) +
    (minutes ? Number(minutes[1]) * 60000 : 0)
  );
}

// Helper function to format action descriptions
function formatActionDescription(log) {
  const action = log.action || '';
  const targetType = log.targetType || '';

  const actionMap = {
    user_suspended: `Suspended user`,
    user_unsuspended: `Unsuspended user`,
    user_verified: `Verified user`,
    user_banned: `Banned user`,
    supplier_approved: `Approved supplier`,
    supplier_rejected: `Rejected supplier`,
    package_approved: `Approved package`,
    package_rejected: `Rejected package`,
    photo_approved: `Approved photo`,
    photo_rejected: `Rejected photo`,
    marketplace_listing_approved: `Approved marketplace listing`,
    marketplace_listing_rejected: `Rejected marketplace listing`,
    BULK_PACKAGES_APPROVED: `Bulk approved packages`,
    BULK_PACKAGES_FEATURED: `Bulk featured packages`,
    BULK_USERS_VERIFIED: `Bulk verified users`,
    BULK_USERS_SUSPENDED: `Bulk suspended users`,
  };

  return actionMap[action] || `Performed ${action} on ${targetType}`;
}

// Helper function to get human-readable time ago
function getTimeAgo(timestamp) {
  const now = Date.now();
  const time = new Date(timestamp).getTime();
  const diff = now - time;

  const minutes = Math.floor(diff / (1000 * 60));
  const hours = Math.floor(diff / (1000 * 60 * 60));
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));

  if (minutes < 1) {
    return 'just now';
  } else if (minutes < 60) {
    return `${minutes} minute${minutes !== 1 ? 's' : ''} ago`;
  } else if (hours < 24) {
    return `${hours} hour${hours !== 1 ? 's' : ''} ago`;
  } else if (days < 30) {
    return `${days} day${days !== 1 ? 's' : ''} ago`;
  } else {
    return new Date(timestamp).toLocaleDateString();
  }
}

/**
 * GET /api/admin/export/all
 * Export all core collections as JSON. Credentials (password hashes, tokens, 2FA codes)
 * and private text (message bodies, plan notes) are left out; message records keep only
 * their metadata.
 */
router.get('/export/all', authRequired, roleRequired('admin'), async (req, res) => {
  const readClean = async (collection, clean = stripSecretFields) =>
    ((await dbUnified.read(collection)) || []).map(record => clean(record));
  const payload = {
    exportedAt: new Date().toISOString(),
    users: await readClean('users'),
    suppliers: await readClean('suppliers'),
    packages: await readClean('packages'),
    plans: await readClean('plans'),
    notes: await readClean('notes', withoutPrivateText(['text'])),
    events: await readClean('events'),
    threads: await readClean('threads', withoutPrivateText(['lastMessage', 'messages'])),
    messages: await readClean('messages', stripMessageBody),
  };
  await auditLog({
    adminId: req.user.id,
    adminEmail: req.user.email,
    action: AUDIT_ACTIONS.DATA_EXPORT,
    targetType: 'export',
    targetId: 'export-all',
    details: {
      format: 'json',
      counts: Object.fromEntries(
        Object.entries(payload)
          .filter(([, value]) => Array.isArray(value))
          .map(([key, value]) => [key, value.length])
      ),
    },
    ipAddress: req.ip,
    userAgent: req.get('user-agent'),
  });
  const json = JSON.stringify(payload, null, 2);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="ef-export.json"');
  res.send(json);
});

/**
 * GET /api/admin/metrics/timeseries
 * Get real timeseries data for admin charts (last 14 days)
 */
router.get('/metrics/timeseries', authRequired, roleRequired('admin'), async (_req, res) => {
  try {
    const today = new Date();
    const days = 14;

    // Build date labels for the last 14 days
    const dateLabels = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      dateLabels.push(d.toISOString().slice(0, 10));
    }

    // Load users and plans to count by createdAt date
    const [users, plans] = await Promise.all([
      dbUnified.read('users').then(d => d || []),
      dbUnified.read('plans').then(d => d || []),
    ]);

    // Count signups per day
    const signupsByDate = {};
    users.forEach(u => {
      if (u.createdAt) {
        const day = new Date(u.createdAt).toISOString().slice(0, 10);
        signupsByDate[day] = (signupsByDate[day] || 0) + 1;
      }
    });

    // Count plan creations per day
    const plansByDate = {};
    plans.forEach(p => {
      if (p.createdAt) {
        const day = new Date(p.createdAt).toISOString().slice(0, 10);
        plansByDate[day] = (plansByDate[day] || 0) + 1;
      }
    });

    const series = dateLabels.map(iso => ({
      date: iso,
      // visitors: no visitor tracking collection — omitted
      signups: signupsByDate[iso] || 0,
      plans: plansByDate[iso] || 0,
    }));

    res.json({ series });
  } catch (error) {
    logger.error('Error fetching timeseries metrics:', error);
    res.status(500).json({ error: 'Failed to fetch timeseries metrics', series: [] });
  }
});

/**
 * GET /api/admin/metrics
 * Get admin dashboard metrics
 */
router.get('/metrics', authRequired, roleRequired('admin'), async (_req, res) => {
  try {
    const [users, suppliers, plans, msgs, pkgs, threads] = await Promise.all([
      dbUnified.read('users').then(d => d || []),
      dbUnified.read('suppliers').then(d => d || []),
      dbUnified.read('plans').then(d => d || []),
      dbUnified.read('messages').then(d => d || []),
      dbUnified.read('packages').then(d => d || []),
      dbUnified.read('threads').then(d => d || []),
    ]);
    // New accounts in the last 7 and 30 days, counted here so the Analytics page does not have to
    // download every user just to count them
    const signedUpWithin = days => {
      const since = Date.now() - days * 24 * 60 * 60 * 1000;
      return users.filter(u => {
        const createdAt = u.createdAt ? Date.parse(u.createdAt) : NaN;
        return Number.isFinite(createdAt) && createdAt >= since;
      }).length;
    };
    res.json({
      counts: {
        usersTotal: users.length,
        signupsLast7Days: signedUpWithin(7),
        signupsLast30Days: signedUpWithin(30),
        usersByRole: users.reduce((a, u) => {
          a[u.role] = (a[u.role] || 0) + 1;
          return a;
        }, {}),
        suppliersTotal: suppliers.length,
        pendingSuppliers: suppliers.filter(s => s.approved !== true && s.verified !== true).length,
        proSuppliers: suppliers.filter(s => {
          if (s.subscription && s.subscription.status === 'active') {
            return true;
          }
          return s.isPro === true;
        }).length,
        packagesTotal: pkgs.length,
        pendingPackages: pkgs.filter(p => p.approved !== true).length,
        featuredPackages: pkgs.filter(p => p.featured === true).length,
        plansTotal: plans.length,
        messagesTotal: msgs.length,
        threadsTotal: threads.length,
      },
    });
  } catch (error) {
    logger.error('Error fetching metrics:', error);
    res.status(500).json({
      error: 'Failed to fetch metrics',
      counts: {
        usersTotal: 0,
        signupsLast7Days: 0,
        signupsLast30Days: 0,
        usersByRole: {},
        suppliersTotal: 0,
        pendingSuppliers: 0,
        proSuppliers: 0,
        packagesTotal: 0,
        pendingPackages: 0,
        featuredPackages: 0,
        plansTotal: 0,
        messagesTotal: 0,
        threadsTotal: 0,
      },
    });
  }
});

/**
 * POST /api/admin/reset-demo
 * Reset demo data by clearing all collections and re-seeding
 */
router.post(
  '/reset-demo',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      // Clear key collections and rerun seeding
      const collections = [
        'users',
        'suppliers',
        'packages',
        'plans',
        'notes',
        'messages',
        'threads',
        'events',
      ];
      await Promise.all(collections.map(name => dbUnified.write(name, [])));
      if (seedFn) {
        seedFn();
      }
      res.json({ ok: true });
    } catch (err) {
      logger.error('Reset demo failed', err);
      res.status(500).json({ error: 'Reset demo failed' });
    }
  }
);

/**
 * GET /api/admin/suppliers
 * List all suppliers for admin moderation
 */
router.get('/suppliers', authRequired, roleRequired('admin'), async (_req, res) => {
  try {
    const raw = await dbUnified.read('suppliers');

    // Build a set of valid user IDs so we can flag orphaned supplier profiles
    // (those whose ownerUserId no longer exists in the users collection).
    const users = await dbUnified.read('users');
    const validUserIds = new Set(users.map(u => u.id).filter(Boolean));

    const items = await Promise.all(
      raw.map(async s => {
        const isOrphaned = s.ownerUserId && !validUserIds.has(s.ownerUserId);
        return {
          ...s,
          isPro: supplierIsProActiveFn ? await supplierIsProActiveFn(s) : s.isPro,
          proExpiresAt: s.proExpiresAt || null,
          // Expose orphan flag so the admin UI can highlight / filter these
          _ownerDeleted: isOrphaned,
        };
      })
    );
    res.json({ items });
  } catch (error) {
    logger.error('Error reading suppliers:', error);
    res.status(500).json({ error: 'Failed to load suppliers' });
  }
});

/**
 * GET /api/admin/suppliers/verification-requests
 * This endpoint has been removed. Use GET /api/admin/suppliers/pending-verification
 * to retrieve suppliers awaiting verification via the state-machine system.
 * Must be declared BEFORE /suppliers/:id to prevent Express wildcard capture.
 */
router.get('/suppliers/verification-requests', authRequired, roleRequired('admin'), (_req, res) => {
  res.status(410).json({
    error: 'This endpoint has been removed.',
    message: 'Use GET /api/admin/suppliers/pending-verification to retrieve pending suppliers.',
    code: 'ENDPOINT_REMOVED',
  });
});

/**
 * GET /api/admin/suppliers/pending-verification
 * Get suppliers awaiting verification.
 * Must be declared BEFORE /suppliers/:id to prevent Express wildcard capture.
 */
router.get(
  '/suppliers/pending-verification',
  authRequired,
  roleRequired('admin'),
  async (_req, res) => {
    try {
      const suppliers = (await dbUnified.read('suppliers')) || [];
      const pending = suppliers.filter(
        s =>
          !s.verified &&
          (!s.verificationStatus ||
            s.verificationStatus === 'pending' ||
            s.verificationStatus === 'unverified' ||
            s.verificationStatus === 'pending_review')
      );

      res.json({
        suppliers: pending.map(s => ({
          id: s.id,
          name: s.name,
          category: s.category,
          location: s.location,
          ownerUserId: s.ownerUserId,
          createdAt: s.createdAt,
          verificationStatus: s.verificationStatus || 'unverified',
          submittedAt: s.verificationSubmittedAt || null,
        })),
        count: pending.length,
      });
    } catch (error) {
      logger.error('Error fetching pending verification suppliers:', error);
      res.status(500).json({ suppliers: [], count: 0, error: 'Failed to fetch pending suppliers' });
    }
  }
);

/**
 * GET /api/admin/suppliers/duplicates
 * Identify duplicate supplier profiles (same ownerUserId).
 * Suppliers that are missing ownerUserId are NOT grouped as duplicates — they are
 * returned separately in `missingOwnerSuppliers` for admin visibility.
 * Must be declared BEFORE /suppliers/:id to prevent Express wildcard capture.
 */
router.get('/suppliers/duplicates', authRequired, roleRequired('admin'), async (_req, res) => {
  try {
    const suppliers = await dbUnified.read('suppliers');

    // Separate suppliers that have no ownerUserId — these must not be grouped
    // together as "duplicates" since they are unrelated orphaned records.
    const missingOwnerSuppliers = suppliers
      .filter(s => !s.ownerUserId)
      .map(s => ({
        id: s.id,
        name: s.name,
        email: s.email,
        approved: s.approved,
        verified: s.verified,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      }));

    // Group only suppliers that have an ownerUserId
    const byOwner = {};
    for (const s of suppliers) {
      if (!s.ownerUserId) {
        continue; // skip; reported separately above
      }
      if (!byOwner[s.ownerUserId]) {
        byOwner[s.ownerUserId] = [];
      }
      byOwner[s.ownerUserId].push(s);
    }

    const duplicateGroups = Object.entries(byOwner)
      .filter(([, group]) => group.length > 1)
      .map(([ownerUserId, group]) => ({
        ownerUserId,
        count: group.length,
        suppliers: group.map(s => ({
          id: s.id,
          name: s.name,
          email: s.email,
          approved: s.approved,
          verified: s.verified,
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
        })),
      }));

    logger.info('Admin: duplicate supplier scan completed', {
      totalSuppliers: suppliers.length,
      duplicateGroups: duplicateGroups.length,
      missingOwnerCount: missingOwnerSuppliers.length,
    });

    res.json({
      ok: true,
      totalSuppliers: suppliers.length,
      duplicateGroups,
      duplicateCount: duplicateGroups.reduce((sum, g) => sum + g.count - 1, 0),
      missingOwnerSuppliers,
    });
  } catch (error) {
    logger.error('Error scanning for duplicate suppliers:', error);
    res.status(500).json({ error: 'Failed to scan for duplicates' });
  }
});

/**
 * POST /api/admin/suppliers/cleanup-duplicates
 * Clean up duplicate supplier profiles for a given ownerUserId.
 * Strategy: keep the most recently updated profile; delete the rest.
 * Reassigns packages, reviews, threads, and messages references before deleting.
 *
 * Body params:
 *   ownerUserId {string}  — required; must be a real user ID (not empty / __no_owner__)
 *   keepId      {string}  — optional; which supplier profile to retain
 *   dryRun      {boolean} — optional (default true); when true returns planned actions
 *                           without mutating the database
 *   confirm     {boolean} — required when dryRun=false; must be true to allow
 *                           destructive updates/deletes (safety gate)
 *
 * Collections reassigned: packages, reviews, threads, messages
 * Collections NOT reassigned (embedded/derived): analytics view counts, featured flags
 * (these are aggregated metrics and do not reference supplierId as a FK).
 */
router.post(
  '/suppliers/cleanup-duplicates',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    const { ownerUserId, keepId, dryRun = true, confirm } = req.body || {};

    if (!ownerUserId || !ownerUserId.trim()) {
      return res
        .status(400)
        .json({ error: 'ownerUserId is required and must not be blank', code: 'INVALID_OWNER_ID' });
    }

    // Guard: refuse to process the sentinel value used for missing-owner records.
    if (ownerUserId === '__no_owner__') {
      return res.status(400).json({
        error: 'Cannot clean up suppliers with missing ownerUserId via this endpoint',
        code: 'INVALID_OWNER_ID',
      });
    }

    // Safety gate: destructive operations require explicit confirmation.
    if (dryRun === false && confirm !== true) {
      return res.status(400).json({
        error: 'Destructive cleanup requires confirm=true in the request body',
        code: 'CONFIRMATION_REQUIRED',
      });
    }

    try {
      const suppliers = await dbUnified.read('suppliers');
      const group = suppliers.filter(s => s.ownerUserId === ownerUserId);

      if (group.length <= 1) {
        return res.json({
          ok: true,
          message: 'No duplicates found for this user',
          removed: 0,
          dryRun: !!dryRun,
        });
      }

      // Determine which profile to keep:
      // If keepId is specified and valid, use it; otherwise keep the most recently updated.
      let keepProfile;
      if (keepId) {
        keepProfile = group.find(s => s.id === keepId);
        if (!keepProfile) {
          return res.status(400).json({ error: 'keepId does not belong to this ownerUserId' });
        }
      } else {
        keepProfile = group.reduce((best, s) => {
          const bestTs = new Date(best.updatedAt || best.createdAt || 0).getTime();
          const sTs = new Date(s.updatedAt || s.createdAt || 0).getTime();
          return sTs > bestTs ? s : best;
        });
      }

      const toDelete = group.filter(s => s.id !== keepProfile.id);
      const removedIds = toDelete.map(s => s.id);

      // -----------------------------------------------------------------------
      // Build the list of reassignment actions across all collections that store
      // supplierId as a foreign key.  Reassignment is planned first (dry-run safe)
      // then executed only when dryRun is false.
      // -----------------------------------------------------------------------
      const collectionsToReassign = ['packages', 'reviews', 'threads', 'messages'];
      const reassignmentPlan = {}; // collectionName -> [{ id, fromSupplierId }]

      for (const collectionName of collectionsToReassign) {
        let items;
        try {
          items = (await dbUnified.read(collectionName)) || [];
        } catch (_err) {
          logger.warn(
            `cleanup-duplicates: could not read collection "${collectionName}" — skipping reassignment for this collection`,
            { collectionName, err: _err.message }
          );
          items = [];
        }
        const affected = items.filter(
          item => item.supplierId && removedIds.includes(item.supplierId)
        );
        reassignmentPlan[collectionName] = affected.map(item => ({
          id: item.id,
          fromSupplierId: item.supplierId,
        }));
      }

      // Return the planned actions without mutating when dryRun is true
      if (dryRun) {
        return res.json({
          ok: true,
          dryRun: true,
          message: `Dry run: would clean up ${toDelete.length} duplicate profile(s) for user ${ownerUserId}`,
          keptSupplierId: keepProfile.id,
          wouldRemoveSupplierIds: removedIds,
          wouldRemove: toDelete.length,
          reassignmentPlan,
        });
      }

      // Execute reassignments
      for (const [collectionName, items] of Object.entries(reassignmentPlan)) {
        for (const item of items) {
          await dbUnified.updateOne(
            collectionName,
            { id: item.id },
            { $set: { supplierId: keepProfile.id } }
          );
          logger.info(`Reassigned ${collectionName} record to kept supplier profile`, {
            collectionName,
            recordId: item.id,
            fromSupplierId: item.fromSupplierId,
            toSupplierId: keepProfile.id,
          });
        }
      }

      // Delete the duplicate profiles
      for (const dup of toDelete) {
        await dbUnified.deleteOne('suppliers', { id: dup.id });
        logger.info('Deleted duplicate supplier profile', {
          deletedId: dup.id,
          keptId: keepProfile.id,
          ownerUserId,
          deletedBy: req.user?.id,
        });
      }

      // Write audit log entry
      try {
        const auditLogInserted = await dbUnified.insertOne('audit_log', {
          id: uid('audit'),
          action: 'supplier_duplicate_cleanup',
          ownerUserId,
          keptSupplierId: keepProfile.id,
          removedSupplierIds: removedIds,
          reassignmentPlan,
          performedBy: req.user?.id,
          performedAt: new Date().toISOString(),
        });
        if (!auditLogInserted) {
          logger.warn('[ADMIN] audit_log insertOne failed — non-critical');
        }
      } catch (auditErr) {
        logger.warn('Failed to write audit log for duplicate cleanup:', auditErr.message);
      }

      res.json({
        ok: true,
        dryRun: false,
        message: `Cleaned up ${toDelete.length} duplicate profile(s) for user ${ownerUserId}`,
        keptSupplierId: keepProfile.id,
        removedSupplierIds: removedIds,
        removed: toDelete.length,
        reassignmentPlan,
      });
    } catch (error) {
      logger.error('Error cleaning up duplicate suppliers:', error);
      res.status(500).json({ error: 'Failed to clean up duplicates' });
    }
  }
);

/**
 * GET /api/admin/suppliers/directory-health
 * Pass-through to routes/supplier-admin.js which is mounted on the same prefix after
 * this router. Must be declared BEFORE /suppliers/:id to prevent the wildcard from
 * capturing the static path and returning "Supplier not found".
 */
// prettier-ignore
router.get('/suppliers/directory-health', (_req, _res, next) => next('router'));

/**
 * GET /api/admin/suppliers/:id/visibility-diagnostics
 * Pass-through to routes/supplier-admin.js.
 * Must be declared after /suppliers/directory-health but handled by supplier-admin router.
 * The wildcard /suppliers/:id in THIS router would otherwise shadow it — we explicitly
 * skip to allow the supplier-admin router (mounted later) to handle it.
 */
// prettier-ignore
router.get('/suppliers/:id/visibility-diagnostics', (_req, _res, next) => next('router'));

/**
 * Action-prompt sub-routes on /suppliers/:id — pass through to supplier-admin router.
 * Must appear before the /suppliers/:id wildcard GET handler.
 */
// prettier-ignore
router.get('/suppliers/:id/action-prompts/diagnostics', (_req, _res, next) => next('router'));
// prettier-ignore
router.post('/suppliers/:id/action-prompts/reset-cadence', (_req, _res, next) => next('router'));
// prettier-ignore
router.post('/suppliers/:id/action-prompts/set-enabled', (_req, _res, next) => next('router'));

/**
 * GET /api/admin/suppliers/:id
 * Get details of a specific supplier
 * NOTE: dbUnified.read() fetches the full collection; use dbUnified.findOne() for efficiency
 * when the underlying store supports indexed lookups.
 */
router.get('/suppliers/:id', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    // Prefer findOne (O(1) index lookup) when available; fall back to read+find
    const supplier = dbUnified.findOne
      ? await dbUnified.findOne('suppliers', { id: req.params.id })
      : await dbUnified.findOne('suppliers', { id: req.params.id });

    if (!supplier) {
      return res.status(404).json({ error: 'Supplier not found' });
    }

    // Add computed fields
    const enrichedSupplier = {
      ...supplier,
      isPro: supplierIsProActiveFn ? await supplierIsProActiveFn(supplier) : supplier.isPro,
      proExpiresAt: supplier.proExpiresAt || null,
    };

    res.json({ supplier: addPublicProfilePath(enrichedSupplier) });
  } catch (error) {
    logger.error('Error reading supplier:', error);
    res.status(500).json({ error: 'Failed to load supplier' });
  }
});

/**
 * DELETE /api/admin/suppliers/:id
 * Delete a supplier
 */
// prettier-ignore
router.delete('/suppliers/:id', authRequired, roleRequired('admin'), csrfProtection, async (req, res) => {
    try {
      const all = await dbUnified.read('suppliers');
      const idx = all.findIndex(s => s.id === req.params.id);
      if (idx < 0) {
        return res.status(404).json({ error: 'Not found' });
      }
      const removedSupplier = all[idx];
      // `deleteOne` answers false, rather than throwing, when the database failed or nothing matched.
      // It is given the stored supplier's own id (the one just matched against the request), not the
      // request value itself, so request text never reaches a database filter.
      const deleted = await dbUnified.deleteOne('suppliers', removedSupplier.id);
      await auditLog({
        action: AUDIT_ACTIONS.SUPPLIER_DELETED || 'supplier_deleted',
        userId: req.user.id,
        targetId: req.params.id,
      });
      // The supplier's stored photos go with it (except any something else uses, or another user's);
      // after the delete above, so the supplier does not count as a use of its own images. With no
      // owner on record there is nobody to compare with, so they are left for the orphan sweep
      // (scripts/sweep-orphan-photos.js). Never throws.
      if (deleted && removedSupplier.ownerUserId) {
        await deleteUnusedStoredCopies({
          dbUnified,
          photoUpload,
          records: supplierPhotoRecords(removedSupplier),
          ownerUserId: removedSupplier.ownerUserId,
        });
      }
      res.json({ success: true });
    } catch (error) {
      logger.error('Error deleting supplier:', error);
      res.status(500).json({ error: 'Failed to delete supplier' });
    }
  }
);

/**
 * POST /api/admin/suppliers/:id/approve
 * Approve a supplier and optionally record notes in the audit trail.
 * Body: { approved?: boolean, notes?: string }
 */
// prettier-ignore
router.post('/suppliers/:id/approve', authRequired, roleRequired('admin'), csrfProtection, async (req, res) => {
    try {
      const all = await dbUnified.read('suppliers');
      const i = all.findIndex(s => s.id === req.params.id);
      if (i < 0) {
        return res.status(404).json({ error: 'Not found' });
      }
      const approved = req.body && req.body.approved !== undefined ? !!(req.body.approved) : true;
      const approval = approvalDecision(all[i]);
      if (approved && !approval.allowed) {
        return res.status(409).json({ error: 'Fixture approval blocked', code: approval.reason });
      }
      const notes = (req.body && typeof req.body.notes === 'string') ? req.body.notes.trim() : '';
      const now = new Date().toISOString();
      const updates = {
        approved,
        // Record when first approved; preserve existing timestamp on re-approval.
        // Do not clear verifiedAt on unapproval — the record of previous approval is retained.
        ...(approved ? { verifiedAt: all[i].verifiedAt || now } : {}),
        ...(notes ? { verificationNotes: notes } : {}),
      };
      await dbUnified.updateOne('suppliers', { id: req.params.id }, { $set: updates });
      await auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: approved ? (AUDIT_ACTIONS.SUPPLIER_APPROVED || 'supplier_approved') : 'supplier_approval_revoked',
        targetType: 'supplier',
        targetId: req.params.id,
        details: { name: all[i].name, notes },
        ipAddress: req.ip,
      });
      res.json({ ok: true, supplier: { ...all[i], ...updates } });
    } catch (error) {
      logger.error('Error approving supplier:', error);
      res.status(500).json({ error: 'Failed to approve supplier' });
    }
  }
);

/**
 * POST /api/admin/suppliers/:id/reject
 * Reject a supplier (sets approved=false and records reason)
 */
router.post(
  '/suppliers/:id/reject',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      const all = await dbUnified.read('suppliers');
      const i = all.findIndex(s => s.id === req.params.id);
      if (i < 0) {
        return res.status(404).json({ error: 'Not found' });
      }
      const { reason } = req.body || {};
      const now = new Date().toISOString();
      const rejectedFields = {
        approved: false,
        rejected: true,
        rejectedAt: now,
        rejectedReason: reason || '',
      };
      await dbUnified.updateOne('suppliers', { id: req.params.id }, { $set: rejectedFields });
      await auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: 'supplier_rejected',
        targetType: 'supplier',
        targetId: req.params.id,
        details: { reason: reason || '' },
        ipAddress: req.ip,
      });
      res.json({ ok: true, supplier: { ...all[i], ...rejectedFields } });
    } catch (error) {
      logger.error('Error rejecting supplier:', error);
      res.status(500).json({ error: 'Failed to reject supplier' });
    }
  }
);

/**
 * POST /api/admin/suppliers/:id/pro
 * Manage supplier Pro subscription. Writes the same complete field set as
 * routes/supplier-admin.js's identical endpoint and
 * routes/admin-user-management.js's /suppliers/:id/subscription — see
 * utils/supplierProGrant.js for why that consistency matters.
 */
router.post(
  '/suppliers/:id/pro',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      const { mode, duration, tier } = req.body || {};
      const all = await dbUnified.read('suppliers');
      const i = all.findIndex(s => s.id === req.params.id);
      if (i < 0) {
        return res.status(404).json({ error: 'Not found' });
      }

      const s = all[i];
      const now = Date.now();
      let updates;

      if (mode === 'cancel') {
        updates = buildSupplierProRevokeUpdate({ revokedBy: req.user.id });
      } else if (mode === 'duration') {
        let ms = 0;
        switch (duration) {
          case '1d':
            ms = 1 * 24 * 60 * 60 * 1000;
            break;
          case '7d':
            ms = 7 * 24 * 60 * 60 * 1000;
            break;
          case '1m':
            ms = 30 * 24 * 60 * 60 * 1000;
            break;
          case '1y':
            ms = 365 * 24 * 60 * 60 * 1000;
            break;
          default:
            return res.status(400).json({ error: 'Invalid duration' });
        }
        updates = buildSupplierProGrantUpdate({
          tier: tier === 'pro_plus' ? 'pro_plus' : 'pro',
          expiresAt: new Date(now + ms).toISOString(),
          grantedBy: req.user.id,
        });
      } else {
        return res.status(400).json({ error: 'Invalid mode' });
      }

      Object.assign(s, updates);

      // Optionally mirror Pro flag to the owning user, if present.
      try {
        if (s.ownerUserId) {
          await dbUnified.updateOne('users', { id: s.ownerUserId }, { $set: { isPro: !!s.isPro } });
        }
      } catch {
        // ignore errors from user store
      }

      all[i] = s;
      await dbUnified.updateOne('suppliers', { id: req.params.id }, { $set: updates });

      const active = supplierIsProActiveFn ? await supplierIsProActiveFn(s) : s.isPro;
      res.json({
        ok: true,
        supplier: {
          ...s,
          isPro: active,
          proExpiresAt: s.proExpiresAt || null,
        },
      });
    } catch (error) {
      logger.error('Error updating supplier Pro status:', error);
      res.status(500).json({ error: 'Failed to update supplier Pro status' });
    }
  }
);

/**
 * POST /api/admin/suppliers/import-demo
 * Import demo suppliers from data/suppliers.json into the database
 * Idempotent: uses supplier ID as unique key (upsert behavior)
 */
router.post(
  '/suppliers/import-demo',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      // Read demo suppliers from JSON file
      const demoSuppliersPath = path.join(__dirname, '../data/suppliers.json');

      if (!fs.existsSync(demoSuppliersPath)) {
        return res.status(500).json({
          error: 'Demo suppliers file not found at data/suppliers.json',
        });
      }

      let demoSuppliers;
      try {
        const fileContent = fs.readFileSync(demoSuppliersPath, 'utf8');
        demoSuppliers = JSON.parse(fileContent);
      } catch (parseError) {
        logger.error('Error parsing suppliers.json:', parseError);
        return res.status(500).json({
          error: `Failed to parse demo suppliers file: ${parseError.message}`,
        });
      }

      if (!Array.isArray(demoSuppliers)) {
        return res.status(500).json({
          error: 'Invalid demo suppliers format: expected an array',
        });
      }

      // Get current suppliers from database
      const existingSuppliers = await dbUnified.read('suppliers');

      // Create a map of existing suppliers by ID for quick lookup with their indices
      const existingById = new Map();
      existingSuppliers.forEach((supplier, index) => {
        existingById.set(supplier.id, index);
      });

      let insertedCount = 0;
      let updatedCount = 0;
      const now = new Date().toISOString();

      // Process each demo supplier (idempotent upsert)
      const upsertOps = [];
      for (const demoSupplier of demoSuppliers) {
        if (!demoSupplier.id) {
          logger.warn('Skipping supplier without ID:', demoSupplier);
          continue;
        }

        const existingIndex = existingById.get(demoSupplier.id);
        if (existingIndex !== undefined) {
          upsertOps.push(
            dbUnified.updateOne(
              'suppliers',
              { id: demoSupplier.id },
              {
                $set: { ...demoSupplier, updatedAt: now },
              }
            )
          );
          updatedCount++;
        } else {
          upsertOps.push(
            dbUnified.insertOne('suppliers', {
              ...demoSupplier,
              createdAt: demoSupplier.createdAt || now,
              updatedAt: now,
            })
          );
          insertedCount++;
        }
      }

      await Promise.all(upsertOps);

      // Create audit log using DATA_EXPORT action as it's the closest match for data import
      auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: AUDIT_ACTIONS.DATA_EXPORT,
        targetType: 'suppliers',
        targetId: 'demo-import',
        details: {
          imported: true,
          inserted: insertedCount,
          updated: updatedCount,
          total: demoSuppliers.length,
        },
      });

      res.json({
        ok: true,
        inserted: insertedCount,
        updated: updatedCount,
        total: demoSuppliers.length,
        message: `Successfully imported ${demoSuppliers.length} demo supplier(s): ${insertedCount} new, ${updatedCount} updated`,
      });
    } catch (error) {
      logger.error('Error importing demo suppliers:', error);
      res.status(500).json({
        error: `Failed to import demo suppliers: ${error.message}`,
      });
    }
  }
);

/**
 * GET /api/admin/packages
 * List all packages for admin moderation (optionally filtered by supplierId and/or featured)
 */
router.get('/packages', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    let items = await dbUnified.read('packages');
    const { supplierId, featured } = req.query;
    if (supplierId) {
      items = items.filter(pkg => pkg.supplierId === supplierId || pkg.supplier_id === supplierId);
    }
    if (featured === 'true') {
      items = items.filter(pkg => pkg.featured === true);
    }
    res.json({ items });
  } catch (error) {
    logger.error('Error reading packages:', error);
    res.status(500).json({ error: 'Failed to load packages' });
  }
});

/**
 * Generate a URL-safe slug from a title
 * @param {string} title - The title to convert to a slug
 * @returns {string} URL-safe slug
 */
function generateSlug(title) {
  if (!title) {
    return '';
  }
  return String(title)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .split('-')
    .filter(Boolean)
    .join('-');
}

/**
 * POST /api/admin/packages
 * Create a new package
 */
router.post('/packages', authRequired, roleRequired('admin'), csrfProtection, async (req, res) => {
  try {
    const { supplierId, title, description, price_display, price, image, approved, featured } =
      req.body;

    // Validate required fields
    if (!supplierId || !title) {
      return res.status(400).json({ error: 'Supplier ID and title are required' });
    }

    // Validate that supplier exists
    const suppliers = await dbUnified.read('suppliers');
    const supplier = suppliers.find(s => s.id === supplierId);
    if (!supplier) {
      return res.status(400).json({ error: 'Invalid supplier ID' });
    }

    const packages = await dbUnified.read('packages');
    const now = new Date().toISOString();

    // Generate slug from title
    const slug = generateSlug(title);
    if (!slug) {
      return res
        .status(400)
        .json({ error: 'Title must contain valid characters for slug generation' });
    }

    // Check if slug already exists
    const existingPackage = packages.find(p => p.slug === slug);
    if (existingPackage) {
      return res
        .status(400)
        .json({ error: 'A package with this title already exists. Please use a different title.' });
    }

    // The image is stored as-is and rendered into <img src> on public pages, so reject anything
    // that is not a real image address (see utils/packageImageUrl.js).
    const checkedImage = validatePackageImageUrl(image || '');
    if (!checkedImage.ok) {
      return res.status(400).json({ error: 'Invalid image', details: checkedImage.error });
    }

    // Create new package
    const newPackage = {
      id: uid(),
      supplierId,
      title,
      slug,
      description: description || '',
      // The admin screens edit price_display and suppliers edit price: store one price in both.
      ...priceFields(price_display || price),
      image: checkedImage.value || PLACEHOLDER_PACKAGE_IMAGE,
      approved: approved === true,
      featured: featured === true,
      createdAt: now,
      updatedAt: now,
      createdBy: req.user.id,
      versionHistory: [],
    };
    const packageApproval = approvalDecision(newPackage);
    if (newPackage.approved && !packageApproval.allowed) {
      return res
        .status(409)
        .json({ error: 'Fixture approval blocked', code: packageApproval.reason });
    }

    const adminPkgInserted = await dbUnified.insertOne('packages', newPackage);
    if (!adminPkgInserted) {
      logger.error('[ADMIN] package insertOne failed', { pkgId: newPackage.id });
    }

    // Create audit log
    auditLog({
      adminId: req.user.id,
      adminEmail: req.user.email,
      action: AUDIT_ACTIONS.PACKAGE_CREATED,
      targetType: 'package',
      targetId: newPackage.id,
      details: { packageTitle: newPackage.title },
    });

    res.status(201).json({ success: true, package: newPackage });
  } catch (error) {
    logger.error('Error creating package:', error);
    res.status(500).json({ error: 'Failed to create package' });
  }
});

/**
 * POST /api/admin/packages/:id/approve
 * Approve or reject a package
 */
router.post(
  '/packages/:id/approve',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    const pkg = await dbUnified.findOne('packages', { id: req.params.id });
    if (!pkg) {
      return res.status(404).json({ error: 'Not found' });
    }
    const approved = !!(req.body && req.body.approved);
    const approval = approvalDecision(pkg);
    if (approved && !approval.allowed) {
      return res.status(409).json({ error: 'Fixture approval blocked', code: approval.reason });
    }
    await dbUnified.updateOne('packages', { id: req.params.id }, { $set: { approved } });
    res.json({ ok: true, package: { ...pkg, approved } });
  }
);

/**
 * POST /api/admin/packages/:id/feature
 * Feature or unfeature a package
 */
router.post(
  '/packages/:id/feature',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    const pkg = await dbUnified.findOne('packages', { id: req.params.id });
    if (!pkg) {
      return res.status(404).json({ error: 'Not found' });
    }
    const featured = !!(req.body && req.body.featured);
    await dbUnified.updateOne('packages', { id: req.params.id }, { $set: { featured } });
    res.json({ ok: true, package: { ...pkg, featured } });
  }
);

/**
 * POST /api/admin/packages/bulk-approve
 * Bulk approve packages
 * Body: { packageIds: string[], approved: boolean }
 */
router.post(
  '/packages/bulk-approve',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      const { packageIds, approved = true } = req.body;

      if (!Array.isArray(packageIds) || packageIds.length === 0) {
        return res.status(400).json({ error: 'packageIds must be a non-empty array' });
      }

      // Limit batch size to prevent overload
      const MAX_BATCH_SIZE = 100;
      if (packageIds.length > MAX_BATCH_SIZE) {
        return res.status(400).json({
          error: `Batch size cannot exceed ${MAX_BATCH_SIZE} items`,
        });
      }

      const packages = await dbUnified.read('packages');
      const blocked = approved
        ? packages.filter(pkg => packageIds.includes(pkg.id) && !approvalDecision(pkg).allowed)
        : [];
      if (blocked.length) {
        return res.status(409).json({
          error: 'Fixture approval blocked',
          blockedIds: blocked.map(pkg => pkg.id),
        });
      }
      const now = new Date().toISOString();
      const toUpdate = packageIds.filter(id => packages.some(p => p.id === id));
      const updatedCount = toUpdate.length;

      if (updatedCount > 0) {
        await Promise.all(
          toUpdate.map(id =>
            dbUnified.updateOne(
              'packages',
              { id },
              {
                $set: { approved: !!approved, updatedAt: now, approvedBy: req.user.id },
              }
            )
          )
        );
      }

      // Create audit log
      await auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: approved ? 'BULK_PACKAGES_APPROVED' : 'BULK_PACKAGES_REJECTED',
        targetType: 'packages',
        targetId: 'bulk',
        details: { packageIds, count: updatedCount, approved },
        ipAddress: req.ip || req.connection.remoteAddress,
        userAgent: req.get('user-agent'),
      });

      res.json({
        success: true,
        message: `Successfully ${approved ? 'approved' : 'rejected'} ${updatedCount} package(s)`,
        updatedCount,
      });
    } catch (error) {
      logger.error('Error bulk approving packages:', error);
      res.status(500).json({ error: 'Failed to bulk approve packages' });
    }
  }
);

/**
 * POST /api/admin/packages/bulk-feature
 * Bulk feature/unfeature packages
 * Body: { packageIds: string[], featured: boolean }
 */
router.post(
  '/packages/bulk-feature',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      const { packageIds, featured = true } = req.body;

      if (!Array.isArray(packageIds) || packageIds.length === 0) {
        return res.status(400).json({ error: 'packageIds must be a non-empty array' });
      }

      const packages = await dbUnified.read('packages');
      const now = new Date().toISOString();
      const toUpdate = packageIds.filter(id => packages.some(p => p.id === id));
      const updatedCount = toUpdate.length;

      if (updatedCount > 0) {
        await Promise.all(
          toUpdate.map(id =>
            dbUnified.updateOne(
              'packages',
              { id },
              {
                $set: { featured: !!featured, updatedAt: now, featuredBy: req.user.id },
              }
            )
          )
        );
      }

      // Create audit log
      await auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: featured ? 'BULK_PACKAGES_FEATURED' : 'BULK_PACKAGES_UNFEATURED',
        targetType: 'packages',
        targetId: 'bulk',
        details: { packageIds, count: updatedCount, featured },
        ipAddress: req.ip || req.connection.remoteAddress,
        userAgent: req.get('user-agent'),
      });

      res.json({
        success: true,
        message: `Successfully ${featured ? 'featured' : 'unfeatured'} ${updatedCount} package(s)`,
        updatedCount,
      });
    } catch (error) {
      logger.error('Error bulk featuring packages:', error);
      res.status(500).json({ error: 'Failed to bulk feature packages' });
    }
  }
);

/**
 * POST /api/admin/packages/bulk-delete
 * Bulk delete packages
 * Body: { packageIds: string[] }
 */
router.post(
  '/packages/bulk-delete',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      const { packageIds } = req.body;

      if (!Array.isArray(packageIds) || packageIds.length === 0) {
        return res.status(400).json({ error: 'packageIds must be a non-empty array' });
      }

      // Limit batch size to prevent overload
      const MAX_BATCH_SIZE = 100;
      if (packageIds.length > MAX_BATCH_SIZE) {
        return res.status(400).json({
          error: `Batch size cannot exceed ${MAX_BATCH_SIZE} items`,
        });
      }

      const packages = await dbUnified.read('packages');
      const toDelete = packageIds.filter(id => packages.some(p => p.id === id));
      const deletedCount = toDelete.length;

      if (deletedCount > 0) {
        await Promise.all(toDelete.map(id => dbUnified.deleteOne('packages', id)));
      }

      // Create audit log
      await auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: 'BULK_PACKAGES_DELETED',
        targetType: 'packages',
        targetId: 'bulk',
        details: { packageIds, count: deletedCount },
        ipAddress: req.ip || req.connection.remoteAddress,
        userAgent: req.get('user-agent'),
      });

      res.json({
        success: true,
        message: `Successfully deleted ${deletedCount} package(s)`,
        deletedCount,
      });
    } catch (error) {
      logger.error('Error bulk deleting packages:', error);
      res.status(500).json({ error: 'Failed to bulk delete packages' });
    }
  }
);

// ---------- Bulk Supplier Actions ----------

/**
 * POST /api/admin/suppliers/bulk-approve
 * Bulk approve/reject suppliers
 */
// prettier-ignore
router.post('/suppliers/bulk-approve', authRequired, roleRequired('admin'), csrfProtection, async (req, res) => {
    try {
      const { supplierIds, approved = true } = req.body;
      if (!Array.isArray(supplierIds) || supplierIds.length === 0) {
        return res.status(400).json({ error: 'supplierIds must be a non-empty array' });
      }
      const all = await dbUnified.read('suppliers');
      const blocked = approved
        ? all.filter(supplier => supplierIds.includes(supplier.id) && !approvalDecision(supplier).allowed)
        : [];
      if (blocked.length) {
        return res.status(409).json({ error: 'Fixture approval blocked', blockedIds: blocked.map(s => s.id) });
      }
      const now = new Date().toISOString();
      const toUpdate = supplierIds.filter(id => all.some(s => s.id === id));
      const count = toUpdate.length;
      await Promise.all(
        toUpdate.map(id =>
          dbUnified.updateOne('suppliers', { id }, {
            $set: { approved, approvedAt: approved ? now : null },
          })
        )
      );
      await auditLog({
        action: AUDIT_ACTIONS.SUPPLIER_APPROVED,
        userId: req.user.id,
        meta: { count },
      });
      res.json({ success: true, count });
    } catch (error) {
      logger.error('Bulk approve suppliers error:', error);
      res.status(500).json({ error: 'Failed to bulk approve suppliers' });
    }
  }
);

/**
 * POST /api/admin/suppliers/bulk-reject
 * Bulk reject suppliers
 */
// prettier-ignore
router.post('/suppliers/bulk-reject', authRequired, roleRequired('admin'), csrfProtection, async (req, res) => {
    try {
      const { supplierIds, notes } = req.body;
      if (!Array.isArray(supplierIds) || supplierIds.length === 0) {
        return res.status(400).json({ error: 'supplierIds must be a non-empty array' });
      }
      const MAX_BATCH_SIZE = 100;
      if (supplierIds.length > MAX_BATCH_SIZE) {
        return res.status(400).json({ error: `Batch size cannot exceed ${MAX_BATCH_SIZE} items` });
      }
      const sanitised = sanitiseText(typeof notes === 'string' ? notes : '');
      const rejectionNotes = sanitised || 'Bulk rejected by admin';
      const all = await dbUnified.read('suppliers');
      const now = new Date().toISOString();
      const toUpdate = supplierIds.filter(id => all.some(s => s.id === id));
      const count = toUpdate.length;
      await Promise.all(
        toUpdate.map(id => {
          const s = all.find(sup => sup.id === id);
          const newRejectionCount = ((s && s.verificationRejectionCount) || 0) + 1;
          return dbUnified.updateOne('suppliers', { id }, {
            $set: {
              approved: false,
              verified: false,
              verificationStatus: VERIFICATION_STATES.REJECTED,
              verificationNotes: rejectionNotes,
              verificationRejectionCount: newRejectionCount,
              rejectedAt: now,
              rejectedBy: req.user.id,
              updatedAt: now,
            },
          });
        })
      );
      await auditLog({
        action: AUDIT_ACTIONS.SUPPLIER_REJECTED,
        userId: req.user.id,
        meta: { count, notes: rejectionNotes },
      });
      res.json({ success: true, count });
    } catch (error) {
      logger.error('Bulk reject suppliers error:', error);
      res.status(500).json({ error: 'Failed to bulk reject suppliers' });
    }
  }
);

/**
 * POST /api/admin/suppliers/bulk-delete
 * Bulk delete suppliers
 */
// prettier-ignore
router.post('/suppliers/bulk-delete', authRequired, roleRequired('admin'), csrfProtection, async (req, res) => {
    try {
      const { supplierIds } = req.body;
      if (!Array.isArray(supplierIds) || supplierIds.length === 0) {
        return res.status(400).json({ error: 'supplierIds must be a non-empty array' });
      }
      const all = await dbUnified.read('suppliers');
      const toDelete = supplierIds.filter(id => all.some(s => s.id === id));
      await Promise.all(toDelete.map(id => dbUnified.deleteOne('suppliers', id)));
      await auditLog({
        action: AUDIT_ACTIONS.SUPPLIER_DELETED,
        userId: req.user.id,
        meta: { count: toDelete.length },
      });
      res.json({ success: true, deleted: toDelete.length });
    } catch (error) {
      logger.error('Bulk delete suppliers error:', error);
      res.status(500).json({ error: 'Failed to bulk delete suppliers' });
    }
  }
);

// ---------- Bulk User Actions ----------

/**
 * POST /api/admin/users/bulk-verify
 * Bulk verify users
 */
router.post(
  '/users/bulk-verify',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      const { userIds } = req.body;
      if (!Array.isArray(userIds) || userIds.length === 0) {
        return res.status(400).json({ error: 'userIds must be a non-empty array' });
      }
      const all = await dbUnified.read('users');
      let count = 0;
      const now = new Date().toISOString();
      const verifyPromises = userIds.map(userId => {
        const user = all.find(u => u.id === userId);
        if (user) {
          count++;
          return dbUnified.updateOne(
            'users',
            { id: userId },
            {
              $set: { verified: true, verifiedAt: now },
            }
          );
        }
        return Promise.resolve();
      });
      await Promise.all(verifyPromises);
      await auditLog({
        action: AUDIT_ACTIONS.BULK_USERS_VERIFIED,
        userId: req.user.id,
        meta: { count },
      });
      res.json({ success: true, count, BULK_USERS_VERIFIED: AUDIT_ACTIONS.BULK_USERS_VERIFIED });
    } catch (error) {
      logger.error('Bulk verify users error:', error);
      res.status(500).json({ error: 'Failed to bulk verify users' });
    }
  }
);

/**
 * POST /api/admin/users/bulk-suspend
 * Bulk suspend users (cannot suspend self)
 */
router.post(
  '/users/bulk-suspend',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      const { userIds, duration } = req.body;
      if (!Array.isArray(userIds) || userIds.length === 0) {
        return res.status(400).json({ error: 'userIds must be a non-empty array' });
      }
      // Prevent self-suspension
      const filteredIds = userIds.filter(id => id !== req.user.id);
      if (filteredIds.length === 0 && userIds.length > 0) {
        return res.status(400).json({ error: 'Cannot suspend your own account' });
      }
      const suspendUntil = duration ? new Date(Date.now() + parseDuration(duration)) : null;
      const all = await dbUnified.read('users');
      let count = 0;
      const suspendedAt = new Date().toISOString();
      const suspendPromises = filteredIds
        .filter(id => id !== req.user.id && all.find(u => u.id === id))
        .map(userId => {
          count++;
          return dbUnified
            .updateOne(
              'users',
              { id: userId },
              {
                $set: {
                  suspended: true,
                  suspendedAt,
                  suspendedUntil: suspendUntil ? suspendUntil.toISOString() : null,
                  suspensionExpiresAt: suspendUntil ? suspendUntil.toISOString() : null,
                },
              }
            )
            .then(result => {
              dropLiveSessions(userId);
              return result;
            });
        });
      await Promise.all(suspendPromises);
      await auditLog({
        action: AUDIT_ACTIONS.BULK_USERS_SUSPENDED,
        userId: req.user.id,
        meta: { count },
      });
      res.json({ success: true, count, BULK_USERS_SUSPENDED: AUDIT_ACTIONS.BULK_USERS_SUSPENDED });
    } catch (error) {
      logger.error('Bulk suspend users error:', error);
      res.status(500).json({ error: 'Failed to bulk suspend users' });
    }
  }
);

// ---------- User Search ----------

/**
 * GET /api/admin/users/search
 * Search users with filters and pagination
 */
router.get('/users/search', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    const { q, role, verified, suspended, startDate, endDate, limit = 20, offset = 0 } = req.query;
    let users = await dbUnified.read('users');

    // Apply filters
    if (q) {
      const query = q.toLowerCase();
      users = users.filter(
        u =>
          (u.email || '').toLowerCase().includes(query) ||
          (u.name || '').toLowerCase().includes(query)
      );
    }
    if (role) {
      users = users.filter(u => u.role === role);
    }
    if (verified !== undefined) {
      users = users.filter(u => u.verified === (verified === 'true'));
    }
    if (suspended !== undefined) {
      users = users.filter(u => u.suspended === (suspended === 'true'));
    }
    if (startDate) {
      users = users.filter(u => new Date(u.createdAt) >= new Date(startDate));
    }
    if (endDate) {
      users = users.filter(u => new Date(u.createdAt) <= new Date(endDate));
    }

    const total = users.length;
    const startIndex = Number(offset);
    const endIndex = startIndex + Number(limit);
    const page = users.slice(startIndex, endIndex);
    const hasMore = endIndex < total;

    // Sanitize: remove sensitive fields
    const sanitizedUsers = page.map(u => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      verified: u.verified,
      suspended: u.suspended,
      createdAt: u.createdAt,
    }));

    res.json({ users: sanitizedUsers, total, hasMore, offset: startIndex, limit: Number(limit) });
  } catch (error) {
    logger.error('Users search error:', error);
    res.status(500).json({ error: 'Failed to search users' });
  }
});

// ---------- Photo Moderation ----------

/**
 * GET /api/admin/photos/pending
 * Returns pending photos for admin moderation, enriched with supplier information.
 * Reads from the 'photos' collection (explicit photo records with status field).
 * When photoAutoApprove is ON, returns an empty list (no moderation needed).
 */
router.get('/photos/pending', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    const settings = (await dbUnified.read('settings')) || {};
    if ((settings.features || {}).photoAutoApprove !== false) {
      return res.json({
        success: true,
        count: 0,
        photos: [],
        autoApprove: true,
        message: 'Auto-approve is enabled — photos are approved on upload.',
      });
    }
    const photos = await dbUnified.read('photos');
    const suppliers = await dbUnified.read('suppliers');
    const pendingPhotos = photos
      .filter(p => p.status === 'pending')
      .map(p => {
        const supplier = suppliers.find(s => s.id === p.supplierId);
        return {
          ...p,
          supplierName: supplier ? supplier.name : 'Unknown',
        };
      });
    res.json({
      success: true,
      count: pendingPhotos.length,
      photos: pendingPhotos,
      autoApprove: false,
    });
  } catch (error) {
    logger.error('Error fetching pending photos:', error);
    res.status(500).json({
      error: 'Failed to fetch pending photos',
      details: process.env.NODE_ENV !== 'production' ? error.message : undefined,
    });
  }
});

/**
 * POST /api/admin/photos/:id/approve
 * Approve a photo record and add it to the supplier's photosGallery.
 */
router.post(
  '/photos/:id/approve',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      const { id } = req.params;
      const photos = await dbUnified.read('photos');
      const photoIndex = photos.findIndex(p => p.id === id);

      if (photoIndex === -1) {
        return res.status(404).json({ error: 'Photo not found' });
      }

      const photo = photos[photoIndex];
      const now = new Date().toISOString();

      photo.status = 'approved';
      photo.approvedAt = now;
      photo.approvedBy = req.user.id;

      await dbUnified.updateOne(
        'photos',
        { id: photo.id },
        {
          $set: {
            status: photo.status,
            approvedAt: photo.approvedAt,
            approvedBy: photo.approvedBy,
          },
        }
      );

      // Add photo to supplier's photosGallery if not already there
      const suppliers = await dbUnified.read('suppliers');
      const supplierIndex = suppliers.findIndex(s => s.id === photo.supplierId);

      if (supplierIndex !== -1) {
        if (!suppliers[supplierIndex].photosGallery) {
          suppliers[supplierIndex].photosGallery = [];
        }
        const alreadyInGallery = suppliers[supplierIndex].photosGallery.some(
          p => p.url === photo.url
        );
        if (!alreadyInGallery) {
          suppliers[supplierIndex].photosGallery.push({
            url: photo.url,
            thumbnail: photo.thumbnail || photo.url,
            large: photo.large || photo.url,
            original: photo.original || photo.url,
            approved: true,
            uploadedAt: photo.uploadedAt || new Date().toISOString(),
          });
          await dbUnified.updateOne(
            'suppliers',
            { id: suppliers[supplierIndex].id },
            { $set: { photosGallery: suppliers[supplierIndex].photosGallery } }
          );
        }
      }

      await auditLog({
        action: AUDIT_ACTIONS.CONTENT_APPROVED,
        adminId: req.user.id,
        targetId: id,
        targetType: 'photo',
        details: { photoUrl: photo.url, supplierId: photo.supplierId },
      });

      res.json({ success: true, message: 'Photo approved successfully', photo });
    } catch (error) {
      logger.error('Error approving photo:', error);
      res.status(500).json({
        error: 'Failed to approve photo',
        details: process.env.NODE_ENV !== 'production' ? error.message : undefined,
      });
    }
  }
);

/**
 * POST /api/admin/photos/:id/reject
 * Reject a photo record with an optional rejection reason.
 */
router.post(
  '/photos/:id/reject',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      const { id } = req.params;
      const { rejectionReason } = req.body || {};

      const photos = await dbUnified.read('photos');
      const photoIndex = photos.findIndex(p => p.id === id);

      if (photoIndex === -1) {
        return res.status(404).json({ error: 'Photo not found' });
      }

      const photo = photos[photoIndex];
      const now = new Date().toISOString();

      photo.status = 'rejected';
      photo.rejectedAt = now;
      photo.rejectedBy = req.user.id;
      photo.rejectionReason = rejectionReason || '';

      await dbUnified.updateOne(
        'photos',
        { id: photo.id },
        {
          $set: {
            status: photo.status,
            rejectedAt: photo.rejectedAt,
            rejectedBy: photo.rejectedBy,
            rejectionReason: photo.rejectionReason,
          },
        }
      );

      await auditLog({
        action: AUDIT_ACTIONS.CONTENT_REJECTED,
        adminId: req.user.id,
        targetId: id,
        targetType: 'photo',
        details: { rejectionReason, supplierId: photo.supplierId },
      });

      res.json({ success: true, message: 'Photo rejected successfully', photo });
    } catch (error) {
      logger.error('Error rejecting photo:', error);
      res.status(500).json({
        error: 'Failed to reject photo',
        details: process.env.NODE_ENV !== 'production' ? error.message : undefined,
      });
    }
  }
);

/**
 * POST /api/admin/photos/batch-approve
 * Batch approve or reject multiple photos by ID.
 * Body: { photoIds: string[], action: 'approve' | 'reject', rejectionReason?: string }
 */
router.post(
  '/photos/batch-approve',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      const { photoIds, action, rejectionReason } = req.body || {};

      if (!Array.isArray(photoIds) || photoIds.length === 0) {
        return res.status(400).json({ error: 'photoIds must be a non-empty array' });
      }

      if (photoIds.length > BATCH_PHOTO_LIMIT) {
        return res
          .status(400)
          .json({ error: `Batch size cannot exceed ${BATCH_PHOTO_LIMIT} photos` });
      }

      if (action !== 'approve' && action !== 'reject') {
        return res.status(400).json({ error: 'action must be approve or reject' });
      }

      const photos = await dbUnified.read('photos');
      const suppliers = await dbUnified.read('suppliers');
      const results = { success: [], failed: [] };

      for (const photoId of photoIds) {
        const photoIndex = photos.findIndex(p => p.id === photoId);
        if (photoIndex === -1) {
          results.failed.push({ id: photoId, error: 'Not found' });
          continue;
        }

        const photo = photos[photoIndex];
        const now = new Date().toISOString();

        try {
          if (action === 'approve') {
            const approveSet = { status: 'approved', approvedAt: now, approvedBy: req.user.id };
            await dbUnified.updateOne('photos', { id: photoId }, { $set: approveSet });
            Object.assign(photo, approveSet);

            // Persist photo URL to supplier photosGallery
            const supplierIndex = suppliers.findIndex(s => s.id === photo.supplierId);
            if (supplierIndex !== -1) {
              if (!suppliers[supplierIndex].photosGallery) {
                suppliers[supplierIndex].photosGallery = [];
              }
              const alreadyInGallery = suppliers[supplierIndex].photosGallery.some(
                p => p.url === photo.url
              );
              if (!alreadyInGallery) {
                suppliers[supplierIndex].photosGallery.push({
                  url: photo.url,
                  thumbnail: photo.thumbnail || photo.url,
                  large: photo.large || photo.url,
                  original: photo.original || photo.url,
                  approved: true,
                  uploadedAt: photo.uploadedAt || new Date().toISOString(),
                });
                await dbUnified.updateOne(
                  'suppliers',
                  { id: suppliers[supplierIndex].id },
                  { $set: { photosGallery: suppliers[supplierIndex].photosGallery } }
                );
              }
            }
          } else {
            const rejectSet = {
              status: 'rejected',
              rejectedAt: now,
              rejectedBy: req.user.id,
              rejectionReason: rejectionReason || '',
            };
            await dbUnified.updateOne('photos', { id: photoId }, { $set: rejectSet });
          }
          results.success.push(photoId);
        } catch (err) {
          results.failed.push({ id: photoId, error: err.message });
        }
      }

      res.json({
        success: true,
        results: {
          total: photoIds.length,
          succeeded: results.success.length,
          failed: results.failed.length,
          details: results,
        },
      });
    } catch (error) {
      logger.error('Error in batch photo action:', error);
      res.status(500).json({
        error: 'Failed to process batch photo action',
        details: process.env.NODE_ENV !== 'production' ? error.message : undefined,
      });
    }
  }
);

// ---------- Smart Tagging ----------

/**
 * POST /api/admin/suppliers/smart-tags
 * Generate smart tags for the selected suppliers (body: { supplierIds }) based on their
 * descriptions and categories
 *
 * Smart tagging logic:
 * 1. Only processes approved suppliers
 * 2. Combines supplier name, descriptions, category, and amenities into searchable text
 * 3. Applies three types of tags:
 *    - Category-based tags: Direct mapping from supplier category (e.g., "Venues" -> venue, location, space)
 *    - Context-based tags: Keywords found in supplier text (e.g., "wedding", "luxury", "outdoor")
 *    - Location-based tags: Extracts words from location field (min 4 characters)
 * 4. Limits each supplier to 10 tags maximum to avoid overwhelming the system
 * 5. Creates an audit log entry tracking how many suppliers were tagged
 */
router.post(
  '/suppliers/smart-tags',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      // The page sends the suppliers the admin selected; tagging anyone else would change
      // profiles they never chose. Without a list (older callers) every approved supplier is tagged.
      const { supplierIds } = req.body || {};
      if (supplierIds !== undefined && (!Array.isArray(supplierIds) || supplierIds.length === 0)) {
        return res.status(400).json({ error: 'supplierIds must be a non-empty list' });
      }
      const selectedIds = supplierIds ? new Set(supplierIds.map(String)) : null;
      const suppliers = (await dbUnified.read('suppliers')).filter(
        supplier => !selectedIds || selectedIds.has(String(supplier.id))
      );
      let taggedCount = 0;

      // Common wedding/event industry tags mapped to supplier categories
      // These tags are automatically applied based on the supplier's category field
      const tagMapping = {
        venues: ['venue', 'location', 'space', 'ceremony', 'reception'],
        catering: ['food', 'catering', 'menu', 'dining', 'buffet', 'meal'],
        photography: ['photo', 'photography', 'photographer', 'camera', 'pictures'],
        entertainment: ['music', 'band', 'dj', 'entertainment', 'performance'],
        flowers: ['flowers', 'floral', 'bouquet', 'decoration', 'decor'],
        transport: ['transport', 'car', 'vehicle', 'limousine', 'travel'],
        extras: ['extras', 'accessories', 'favors', 'gifts'],
      };

      // Context-based tags that are applied when keywords are found in supplier text
      // Key = tag to add, Value = array of keywords that trigger the tag
      const contextTags = {
        wedding: ['wedding', 'bride', 'groom', 'marriage', 'nuptial'],
        outdoor: ['outdoor', 'garden', 'countryside', 'open-air'],
        indoor: ['indoor', 'barn', 'hall', 'ballroom'],
        luxury: ['luxury', 'premium', 'exclusive', 'upscale'],
        rustic: ['rustic', 'countryside', 'barn', 'rural'],
        modern: ['modern', 'contemporary', 'stylish'],
        traditional: ['traditional', 'classic', 'formal'],
        budget: ['affordable', 'budget', 'value'],
      };

      const tagUpdates = [];
      suppliers.forEach(supplier => {
        // Skip unapproved suppliers - only tag suppliers that are live on the platform
        if (!supplier.approved) {
          return;
        }

        const tags = new Set(); // Use Set to automatically handle duplicates

        // Combine all searchable text from supplier profile
        const text = [
          supplier.name || '',
          supplier.description_short || '',
          supplier.description_long || '',
          supplier.category || '',
          ...(supplier.amenities || []),
        ]
          .join(' ')
          .toLowerCase();

        // Step 1: Add category-based tags
        // Normalize category name (remove spaces/special chars) to match mapping keys
        const categoryKey = (supplier.category || '').toLowerCase().replace(/[^a-z]/g, '');
        if (tagMapping[categoryKey]) {
          tagMapping[categoryKey].forEach(tag => tags.add(tag));
        }

        // Step 2: Add context-based tags by scanning text for keywords
        Object.entries(contextTags).forEach(([tag, keywords]) => {
          // If ANY keyword is found in the text, add the tag
          if (keywords.some(keyword => text.includes(keyword))) {
            tags.add(tag);
          }
        });

        // Step 3: Add location-based tags
        // Extract meaningful words from location (min 4 chars to avoid "UK", "NY", etc.)
        if (supplier.location) {
          const locationWords = supplier.location.toLowerCase().split(/[,\s]+/);
          locationWords.forEach(word => {
            if (word.length > 3) {
              tags.add(word);
            }
          });
        }

        // Only update supplier if we generated at least one tag
        if (tags.size > 0) {
          const supplierTags = Array.from(tags).slice(0, 10); // Limit to 10 tags per supplier
          tagUpdates.push(
            dbUnified.updateOne('suppliers', { id: supplier.id }, { $set: { tags: supplierTags } })
          );
          taggedCount++;
        }
      });

      await Promise.all(tagUpdates);

      // Create audit log for tracking when tags were generated
      auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: 'SMART_TAGS_GENERATED',
        targetType: 'suppliers',
        targetId: null,
        details: { suppliersTagged: taggedCount },
      });

      return res.json({
        success: true,
        message: `Smart tags generated for ${taggedCount} suppliers`,
        taggedCount,
      });
    } catch (error) {
      logger.error('Error generating smart tags:', error);
      return res.status(500).json({
        error: 'Failed to generate smart tags',
        details: process.env.NODE_ENV !== 'production' ? error.message : undefined,
      });
    }
  }
);

// ---------- Badge Counts ----------

/**
 * Generate a unique ID using crypto module
 * @param {string} prefix - Prefix for the ID (e.g., 'announcement', 'faq')
 * @returns {string} Unique ID
 */
function generateUniqueId(prefix) {
  // Use crypto.randomUUID if available (Node 14.17+)
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  // Fallback for older Node versions using cryptographically secure randomBytes
  const timestamp = Date.now();
  const random = crypto.randomBytes(8).toString('hex');
  return `${prefix}_${timestamp}_${random}`;
}

/**
 * GET /api/admin/badge-counts
 * Get counts for sidebar badges (pending items for admin review)
 * Returns: pending suppliers, packages, photos, reviews, reports, and totals
 */
router.get('/badge-counts', authRequired, roleRequired('admin'), async (req, res) => {
  // Response shape includes pending: and totals: sections for dashboard badges.
  try {
    // Use efficient counting instead of loading full collections
    const [
      pendingSuppliers,
      pendingPackages,
      pendingReviews,
      pendingReports,
      pendingCalendarRequests,
      totalCalendarEvents,
      totalSuppliers,
      totalPackages,
      totalReviews,
      totalReports,
      pendingExternalContacts,
    ] = await Promise.all([
      dbUnified.count('suppliers', { approved: false }),
      dbUnified.count('packages', { approved: false }),
      // Matches the flagged-queue filter used by the Reviews moderation page
      // (routes/reviews.js getFlaggedReviews): flagged AND not yet approved.
      // Counting plain status:'pending' here previously inflated this badge
      // relative to what the moderation list actually shows.
      dbUnified.count('reviews', { flagged: true, approved: { $ne: true } }),
      dbUnified.count('reports', { status: 'pending' }),
      dbUnified.count('public_calendar_publisher_requests', { status: 'pending' }),
      dbUnified.count('public_calendar_events'),
      dbUnified.count('suppliers'),
      dbUnified.count('packages'),
      dbUnified.count('reviews'),
      dbUnified.count('reports'),
      // Matches the "new" status filter the External Contacts admin page
      // defaults to (routes/admin-external-contacts.js), and reads the same
      // external_contacts collection the page itself lists from.
      dbUnified.count('external_contacts', { status: 'new' }),
    ]);

    // pendingSuppliers = suppliers where !s.approved
    // pendingReviews includes status 'pending' and flagged reviews
    // pendingPhotos mirrors GET /api/admin/photos/pending exactly (same
    // 'photos' collection, same status filter, same photoAutoApprove gate)
    // so the badge count never disagrees with what that page shows.
    let pendingPhotos = 0;
    const settings = (await dbUnified.read('settings')) || {};
    if ((settings.features || {}).photoAutoApprove === false) {
      const photos = await dbUnified.read('photos');
      pendingPhotos = photos.filter(p => p.status === 'pending').length;
    }

    const allTickets = await dbUnified.read('tickets');
    const openTickets = allTickets.filter(
      t => t.status === 'open' || t.status === 'in_progress'
    ).length;

    // Cities the nightly auto-publish job made live with nobody having looked
    // at them since — the closest thing this endpoint can do to the alert
    // that job never sent when it fired.
    let pendingLocationsReview = 0;
    try {
      const locationRecords = await locationPageService.loadPageRecords(dbUnified);
      pendingLocationsReview = locationRegistry.listCities().filter(city => {
        const record = locationRecords.get(city.slug);
        return Boolean(record) && record.managedBy === 'automation' && !record.lastReviewedAt;
      }).length;
    } catch (locationError) {
      logger.error('Error counting locations needing review:', locationError);
    }

    res.json({
      pending: {
        suppliers: pendingSuppliers,
        packages: pendingPackages,
        photos: pendingPhotos,
        reviews: pendingReviews,
        reports: pendingReports,
        tickets: openTickets,
        publicCalendarRequests: pendingCalendarRequests,
        locations: pendingLocationsReview,
        externalContacts: pendingExternalContacts,
      },
      totals: {
        suppliers: totalSuppliers,
        packages: totalPackages,
        reviews: totalReviews,
        reports: totalReports,
        publicCalendarEvents: totalCalendarEvents,
      },
      openTickets,
    });
  } catch (error) {
    logger.error('Error fetching badge counts:', error);
    // Return zeroed counts instead of crashing
    res.status(500).json({
      error: 'Failed to fetch badge counts',
      pending: {
        suppliers: 0,
        packages: 0,
        photos: 0,
        reviews: 0,
        reports: 0,
        tickets: 0,
        publicCalendarRequests: 0,
        locations: 0,
        externalContacts: 0,
      },
      totals: {
        suppliers: 0,
        packages: 0,
        reviews: 0,
        reports: 0,
        publicCalendarEvents: 0,
      },
      openTickets: 0,
    });
  }
});

/**
 * GET /api/admin/dashboard/counts
 * Get badge counts for admin dashboard
 * Returns counts for pending items that need admin action
 */
router.get('/dashboard/counts', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    const photos = await dbUnified.read('photos');
    const suppliers = await dbUnified.read('suppliers');
    const reviews = await dbUnified.read('reviews');
    const reports = await dbUnified.read('reports');
    const tickets = await dbUnified.read('tickets');

    const pendingPhotos = photos.filter(p => p.status === 'pending').length;
    const pendingSuppliers = suppliers.filter(s => s.approvalStatus === 'pending').length;
    const pendingReviews = reviews.filter(r => r.status === 'pending').length;
    const openReports = reports.filter(r => r.status === 'open').length;
    const openTickets = tickets.filter(t => t.status === 'open').length;

    res.json({
      success: true,
      counts: {
        pendingPhotos,
        pendingSuppliers,
        pendingReviews,
        openReports,
        openTickets,
      },
    });
  } catch (error) {
    logger.error('Error fetching dashboard counts:', error);
    res.status(500).json({
      error: 'Failed to fetch dashboard counts',
      counts: {
        pendingPhotos: 0,
        pendingSuppliers: 0,
        pendingReviews: 0,
        openReports: 0,
        openTickets: 0,
      },
    });
  }
});

// ---------- Content Management ----------

/**
 * GET /api/admin/content/homepage
 * Get homepage hero content
 */
router.get('/content/homepage', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    const content = (await dbUnified.read('content')) || {};
    const homepage = content.homepage || {
      title: 'Plan Your Perfect Event',
      subtitle: 'Discover amazing suppliers and packages for your special day',
      ctaText: 'Start Planning',
    };
    res.json(homepage);
  } catch (error) {
    logger.error('Error reading content/homepage:', error);
    res.status(500).json({ error: 'Failed to load homepage content' });
  }
});

/**
 * PUT /api/admin/content/homepage
 * Update homepage hero content
 */
router.put(
  '/content/homepage',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    const { title, subtitle, ctaText } = req.body;

    const content = (await dbUnified.read('content')) || {};
    content.homepage = {
      title: title || 'Plan Your Perfect Event',
      subtitle: subtitle || 'Discover amazing suppliers and packages for your special day',
      ctaText: ctaText || 'Start Planning',
      updatedAt: new Date().toISOString(),
      updatedBy: req.user.email,
    };

    await dbUnified.write('content', content);

    auditLog({
      adminId: req.user.id,
      adminEmail: req.user.email,
      action: 'CONTENT_UPDATED',
      targetType: 'homepage',
      targetId: null,
      details: { title, subtitle, ctaText },
    });

    res.json({ success: true, content: content.homepage });
  }
);

/**
 * POST /api/admin/homepage/hero-image
 * Upload hero image for homepage
 */
const heroImageUploadDir = path.join(__dirname, '../public/uploads/hero');

// Ensure upload directory exists
if (!fs.existsSync(heroImageUploadDir)) {
  fs.mkdirSync(heroImageUploadDir, { recursive: true });
}

const heroImageUpload = multer({
  storage: multer.diskStorage({
    destination: function (req, file, cb) {
      cb(null, heroImageUploadDir);
    },
    filename: function (req, file, cb) {
      const uniqueSuffix = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}`;
      const ext = path.extname(file.originalname);
      cb(null, `hero-${uniqueSuffix}${ext}`);
    },
  }),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit
  },
  fileFilter: function (req, file, cb) {
    // Allow only images
    const allowedTypes = /^image\/(jpeg|jpg|png|gif|webp)$/;
    if (!allowedTypes.test(file.mimetype)) {
      cb(new Error('Only image files are allowed (JPEG, PNG, GIF, WebP)'));
      return;
    }
    cb(null, true);
  },
});

router.post(
  '/homepage/hero-image',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  heroImageUpload.single('image'),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'No image file provided' });
      }

      const imageUrl = `/uploads/hero/${req.file.filename}`;

      // Optionally resize image using sharp if available
      try {
        const sharp = require('sharp');
        const outputPath = resolveInside(heroImageUploadDir, req.file.filename);
        if (!outputPath) {
          throw new Error('Upload path is outside the hero image folder');
        }
        await sharp(outputPath)
          .resize(1920, 1080, { fit: 'cover', position: 'center' })
          .jpeg({ quality: 85 })
          .toFile(`${outputPath}.optimized`);

        // Replace original with optimized
        fs.renameSync(`${outputPath}.optimized`, outputPath);
      } catch (sharpError) {
        // Sharp not available or error, use original image
        logger.info('Sharp not available for image optimization:', sharpError.message);
      }

      // Save to homepage settings
      const content = (await dbUnified.read('content')) || {};
      if (!content.homepage) {
        content.homepage = {};
      }
      content.homepage.heroImage = imageUrl;
      content.homepage.heroImageUpdatedAt = new Date().toISOString();
      content.homepage.heroImageUpdatedBy = req.user.email;
      await dbUnified.write('content', content);

      // Audit log
      auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: 'CONTENT_UPDATED',
        targetType: 'homepage',
        targetId: 'hero-image',
        details: { imageUrl },
      });

      res.json({
        success: true,
        imageUrl,
        filename: req.file.filename,
      });
    } catch (error) {
      logger.error('Hero image upload error:', error);
      res.status(500).json({
        error: 'Failed to upload hero image',
        message: error.message,
      });
    }
  }
);

/**
 * GET /api/admin/content/announcements
 * Get all announcements
 */
router.get('/content/announcements', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    const content = (await dbUnified.read('content')) || {};
    const announcements = content.announcements || [];
    res.json(announcements);
  } catch (error) {
    logger.error('Error reading content/announcements:', error);
    res.status(500).json({ error: 'Failed to load announcements' });
  }
});

/**
 * POST /api/admin/content/announcements
 * Create a new announcement
 */
router.post(
  '/content/announcements',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    const { message, type, active } = req.body;

    if (!message) {
      return res.status(400).json({ error: 'Message is required' });
    }

    const content = (await dbUnified.read('content')) || {};
    if (!content.announcements) {
      content.announcements = [];
    }

    const announcement = {
      id: generateUniqueId('announcement'),
      message,
      type: type || 'info',
      active: active !== false,
      createdAt: new Date().toISOString(),
      createdBy: req.user.email,
    };

    content.announcements.push(announcement);
    await dbUnified.write('content', content);

    auditLog({
      adminId: req.user.id,
      adminEmail: req.user.email,
      action: 'ANNOUNCEMENT_CREATED',
      targetType: 'announcement',
      targetId: announcement.id,
      details: { message, type },
    });

    res.json({ success: true, announcement });
  }
);

/**
 * GET /api/admin/content/announcements/:id
 * Get a specific announcement
 */
router.get('/content/announcements/:id', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    const content = (await dbUnified.read('content')) || {};
    const announcements = content.announcements || [];
    const announcement = announcements.find(a => a.id === req.params.id);

    if (!announcement) {
      return res.status(404).json({ error: 'Announcement not found' });
    }

    res.json(announcement);
  } catch (error) {
    logger.error('Error reading announcement:', error);
    res.status(500).json({ error: 'Failed to load announcement' });
  }
});

/**
 * PUT /api/admin/content/announcements/:id
 * Update an announcement
 */
router.put(
  '/content/announcements/:id',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    const { message, type, active } = req.body;

    const content = (await dbUnified.read('content')) || {};
    if (!content.announcements) {
      return res.status(404).json({ error: 'Announcement not found' });
    }

    const announcementIndex = content.announcements.findIndex(a => a.id === req.params.id);
    if (announcementIndex === -1) {
      return res.status(404).json({ error: 'Announcement not found' });
    }

    content.announcements[announcementIndex] = {
      ...content.announcements[announcementIndex],
      message: message || content.announcements[announcementIndex].message,
      type: type || content.announcements[announcementIndex].type,
      active: active !== undefined ? active : content.announcements[announcementIndex].active,
      updatedAt: new Date().toISOString(),
      updatedBy: req.user.email,
    };

    await dbUnified.write('content', content);

    auditLog({
      adminId: req.user.id,
      adminEmail: req.user.email,
      action: 'ANNOUNCEMENT_UPDATED',
      targetType: 'announcement',
      targetId: req.params.id,
      details: { message, type, active },
    });

    res.json({ success: true, announcement: content.announcements[announcementIndex] });
  }
);

/**
 * DELETE /api/admin/content/announcements/:id
 * Delete an announcement
 */
router.delete(
  '/content/announcements/:id',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    const content = (await dbUnified.read('content')) || {};
    if (!content.announcements) {
      return res.status(404).json({ error: 'Announcement not found' });
    }

    const announcementIndex = content.announcements.findIndex(a => a.id === req.params.id);
    if (announcementIndex === -1) {
      return res.status(404).json({ error: 'Announcement not found' });
    }

    const deleted = content.announcements.splice(announcementIndex, 1)[0];
    await dbUnified.write('content', content);

    auditLog({
      adminId: req.user.id,
      adminEmail: req.user.email,
      action: 'ANNOUNCEMENT_DELETED',
      targetType: 'announcement',
      targetId: req.params.id,
      details: { message: deleted.message },
    });

    res.json({ success: true, message: 'Announcement deleted' });
  }
);

/**
 * POST /api/admin/content/announcements/notify
 * Quick Notify: create an announcement AND send it as in-app notifications in one step.
 * Body: { message, type, target }
 *   target: "all" | "customers" | "suppliers" | "admins" (default: "all")
 */
router.post(
  '/content/announcements/notify',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  writeLimiter,
  async (req, res) => {
    const { message, type = 'info', target = 'all' } = req.body;

    if (!message) {
      return res.status(400).json({ error: 'Message is required' });
    }

    const VALID_TARGETS = ['all', 'customers', 'suppliers', 'admins'];
    if (!VALID_TARGETS.includes(target)) {
      return res
        .status(400)
        .json({ error: 'Invalid target. Must be one of: all, customers, suppliers, admins' });
    }

    try {
      // Create the announcement in the content store
      const content = (await dbUnified.read('content')) || {};
      if (!content.announcements) {
        content.announcements = [];
      }

      const announcement = {
        id: generateUniqueId('announcement'),
        message,
        type,
        active: true,
        createdAt: new Date().toISOString(),
        createdBy: req.user.email,
        notifiedCount: 0,
        lastNotifiedAt: null,
      };

      content.announcements.push(announcement);
      await dbUnified.write('content', content);

      auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: 'ANNOUNCEMENT_CREATED',
        targetType: 'announcement',
        targetId: announcement.id,
        details: { message, type },
      });

      // Fetch users by target audience
      const allUsers = (await dbUnified.read('users')) || [];
      let targetedUsers;
      if (target === 'all') {
        targetedUsers = allUsers;
      } else {
        const roleMap = { customers: 'customer', suppliers: 'supplier', admins: 'admin' };
        targetedUsers = allUsers.filter(u => u.role === roleMap[target]);
      }

      // Send notifications
      const notificationService = await getNotificationService(req);
      let notifiedCount = 0;
      if (notificationService && targetedUsers.length > 0) {
        const notifications = targetedUsers.map(u => ({
          userId: u.id,
          type: 'announcement',
          title: 'Announcement',
          message,
          metadata: { announcementType: type },
        }));
        await notificationService.createBatch(notifications);
        notifiedCount = notifications.length;
      }

      // Update announcement with notification stats
      const updatedIndex = content.announcements.findIndex(a => a.id === announcement.id);
      if (updatedIndex !== -1) {
        content.announcements[updatedIndex].notifiedCount = notifiedCount;
        content.announcements[updatedIndex].lastNotifiedAt = new Date().toISOString();
        await dbUnified.write('content', content);
      }

      auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: 'ANNOUNCEMENT_NOTIFIED',
        targetType: 'announcement',
        targetId: announcement.id,
        details: { target, notifiedCount },
      });

      res.json({ success: true, announcement, notifiedCount });
    } catch (error) {
      logger.error('Error in quick notify announcement:', error);
      res.status(500).json({ error: 'Failed to create and notify announcement' });
    }
  }
);

/**
 * POST /api/admin/content/announcements/:id/notify
 * Send an existing announcement as in-app notifications to targeted users.
 * Body: { target } — "all" | "customers" | "suppliers" | "admins" (default: "all")
 */
router.post(
  '/content/announcements/:id/notify',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  writeLimiter,
  async (req, res) => {
    const { target = 'all' } = req.body;

    const VALID_TARGETS = ['all', 'customers', 'suppliers', 'admins'];
    if (!VALID_TARGETS.includes(target)) {
      return res
        .status(400)
        .json({ error: 'Invalid target. Must be one of: all, customers, suppliers, admins' });
    }

    try {
      const content = (await dbUnified.read('content')) || {};
      const announcementIndex = (content.announcements || []).findIndex(
        a => a.id === req.params.id
      );

      if (announcementIndex === -1) {
        return res.status(404).json({ error: 'Announcement not found' });
      }

      const announcement = content.announcements[announcementIndex];

      // Fetch users by target audience
      const allUsers = (await dbUnified.read('users')) || [];
      let targetedUsers;
      if (target === 'all') {
        targetedUsers = allUsers;
      } else {
        const roleMap = { customers: 'customer', suppliers: 'supplier', admins: 'admin' };
        targetedUsers = allUsers.filter(u => u.role === roleMap[target]);
      }

      // Send notifications
      const notificationService = await getNotificationService(req);
      let notifiedCount = 0;
      if (notificationService && targetedUsers.length > 0) {
        const notifications = targetedUsers.map(u => ({
          userId: u.id,
          type: 'announcement',
          title: 'Announcement',
          message: announcement.message,
          metadata: { announcementType: announcement.type },
        }));
        await notificationService.createBatch(notifications);
        notifiedCount = notifications.length;
      }

      // Update announcement with notification stats
      content.announcements[announcementIndex] = {
        ...announcement,
        notifiedCount: (announcement.notifiedCount || 0) + notifiedCount,
        lastNotifiedAt: new Date().toISOString(),
      };
      await dbUnified.write('content', content);

      auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: 'ANNOUNCEMENT_NOTIFIED',
        targetType: 'announcement',
        targetId: req.params.id,
        details: { target, notifiedCount },
      });

      res.json({ success: true, notifiedCount });
    } catch (error) {
      logger.error('Error notifying announcement:', error);
      res.status(500).json({ error: 'Failed to send announcement notifications' });
    }
  }
);

/**
 * GET /api/admin/content/faqs
 * Get all FAQs
 */
router.get('/content/faqs', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    const content = (await dbUnified.read('content')) || {};
    const faqs = content.faqs || [];
    res.json(faqs);
  } catch (error) {
    logger.error('Error reading content/faqs:', error);
    res.status(500).json({ error: 'Failed to load FAQs' });
  }
});

/**
 * POST /api/admin/content/faqs
 * Create a new FAQ
 */
router.post(
  '/content/faqs',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    const { question, answer, category } = req.body;

    if (!question || !answer) {
      return res.status(400).json({ error: 'Question and answer are required' });
    }

    const content = (await dbUnified.read('content')) || {};
    if (!content.faqs) {
      content.faqs = [];
    }

    const faq = {
      id: generateUniqueId('faq'),
      question,
      answer,
      category: category || 'General',
      createdAt: new Date().toISOString(),
      createdBy: req.user.email,
    };

    content.faqs.push(faq);
    await dbUnified.write('content', content);

    auditLog({
      adminId: req.user.id,
      adminEmail: req.user.email,
      action: 'FAQ_CREATED',
      targetType: 'faq',
      targetId: faq.id,
      details: { question, category },
    });

    res.json({ success: true, faq });
  }
);

/**
 * GET /api/admin/content/faqs/:id
 * Get a specific FAQ
 */
router.get('/content/faqs/:id', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    const content = (await dbUnified.read('content')) || {};
    const faqs = content.faqs || [];
    const faq = faqs.find(f => f.id === req.params.id);

    if (!faq) {
      return res.status(404).json({ error: 'FAQ not found' });
    }

    res.json(faq);
  } catch (error) {
    logger.error('Error reading FAQ:', error);
    res.status(500).json({ error: 'Failed to load FAQ' });
  }
});

/**
 * PUT /api/admin/content/faqs/:id
 * Update a FAQ
 */
router.put(
  '/content/faqs/:id',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    const { question, answer, category } = req.body;

    const content = (await dbUnified.read('content')) || {};
    if (!content.faqs) {
      return res.status(404).json({ error: 'FAQ not found' });
    }

    const faqIndex = content.faqs.findIndex(f => f.id === req.params.id);
    if (faqIndex === -1) {
      return res.status(404).json({ error: 'FAQ not found' });
    }

    content.faqs[faqIndex] = {
      ...content.faqs[faqIndex],
      question: question || content.faqs[faqIndex].question,
      answer: answer || content.faqs[faqIndex].answer,
      category: category || content.faqs[faqIndex].category,
      updatedAt: new Date().toISOString(),
      updatedBy: req.user.email,
    };

    await dbUnified.write('content', content);

    auditLog({
      adminId: req.user.id,
      adminEmail: req.user.email,
      action: 'FAQ_UPDATED',
      targetType: 'faq',
      targetId: req.params.id,
      details: { question, category },
    });

    res.json({ success: true, faq: content.faqs[faqIndex] });
  }
);

/**
 * DELETE /api/admin/content/faqs/:id
 * Delete a FAQ
 */
router.delete(
  '/content/faqs/:id',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    const content = (await dbUnified.read('content')) || {};
    if (!content.faqs) {
      return res.status(404).json({ error: 'FAQ not found' });
    }

    const faqIndex = content.faqs.findIndex(f => f.id === req.params.id);
    if (faqIndex === -1) {
      return res.status(404).json({ error: 'FAQ not found' });
    }

    const deleted = content.faqs.splice(faqIndex, 1)[0];
    await dbUnified.write('content', content);

    auditLog({
      adminId: req.user.id,
      adminEmail: req.user.email,
      action: 'FAQ_DELETED',
      targetType: 'faq',
      targetId: req.params.id,
      details: { question: deleted.question },
    });

    res.json({ success: true, message: 'FAQ deleted' });
  }
);

// ---------- System Settings ----------

/**
 * GET /api/admin/settings/site
 * Get site configuration
 */
router.get('/settings/site', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    const settings = (await dbUnified.read('settings')) || {};
    const site = settings.site || {
      name: 'Event-Flow.co.uk',
      tagline: 'Event planning made simple',
      contactEmail: 'hello@event-flow.co.uk',
      supportEmail: 'support@event-flow.co.uk',
    };
    res.json(site);
  } catch (error) {
    logger.error('Error reading site settings:', error);
    res.status(500).json({ error: 'Failed to read settings' });
  }
});

/**
 * PUT /api/admin/settings/site
 * Update site configuration
 */
router.put(
  '/settings/site',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      const { name, tagline, contactEmail, supportEmail } = req.body;

      const settings = (await dbUnified.read('settings')) || {};
      settings.site = {
        name: name || 'Event-Flow.co.uk',
        tagline: tagline || 'Event planning made simple',
        contactEmail: contactEmail || 'hello@event-flow.co.uk',
        supportEmail: supportEmail || 'support@event-flow.co.uk',
        updatedAt: new Date().toISOString(),
        updatedBy: req.user.email,
      };

      // Write and verify to ensure persistence
      const result = await dbUnified.writeAndVerify('settings', settings);

      auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: 'SETTINGS_UPDATED',
        targetType: 'site',
        targetId: null,
        details: { name, tagline },
      });

      // Return verified data from database
      res.json({ success: true, site: result.data.site });
    } catch (error) {
      logger.error('Error updating site settings:', error);
      res.status(500).json({ error: 'Failed to update settings' });
    }
  }
);

/**
 * GET /api/admin/settings/features
 * Get feature flags
 */
router.get('/settings/features', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    const settings = (await dbUnified.read('settings')) || {};
    const features = enforceCoreFeatureFlags(
      settings.features || {
        registration: true,
        supplierApplications: true,
        reviews: true,
        photoUploads: true,
        supportTickets: true,
        pexelsCollage: false,
        requirePackageApproval: false,
        requirePublicCalendarApproval: false,
      }
    );

    // Ensure metadata fields are included in response
    // If they don't exist (older data), keep them undefined so frontend can handle gracefully
    const response = {
      registration: features.registration !== false,
      supplierApplications: features.supplierApplications !== false,
      reviews: features.reviews !== false,
      photoUploads: features.photoUploads !== false,
      supportTickets: features.supportTickets !== false,
      pexelsCollage: features.pexelsCollage === true,
      requirePackageApproval: features.requirePackageApproval === true,
      requirePublicCalendarApproval: features.requirePublicCalendarApproval === true,
      photoAutoApprove: features.photoAutoApprove !== false,
      autoApproveReviews: features.autoApproveReviews !== false,
      autoApproveSupplierVerification: features.autoApproveSupplierVerification === true,
      marketplaceAvailability: features.marketplaceAvailability === true,
      quoteBooking: features.quoteBooking === true,
      bookingPayments: features.bookingPayments === true,
      updatedAt: features.updatedAt,
      updatedBy: features.updatedBy,
    };

    res.json(response);
  } catch (error) {
    logger.error('Error reading feature settings:', error);
    res.status(500).json({ error: 'Failed to read settings' });
  }
});

/**
 * PUT /api/admin/settings/features
 * Update feature flags with timeout protection
 */
router.put(
  '/settings/features',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    const startTime = Date.now();
    const requestId = `features-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;

    logger.info(`[${requestId}] Starting feature flags update by ${req.user.email}`);

    try {
      const {
        pexelsCollage,
        requirePackageApproval,
        requirePublicCalendarApproval,
        photoAutoApprove,
        autoApproveReviews,
        autoApproveSupplierVerification,
        marketplaceAvailability,
        quoteBooking,
        bookingPayments,
      } = req.body;

      logger.info(`[${requestId}] Request body validated, reading current settings...`);

      // Helper function to create timeout promise
      const createTimeout = (ms, operation) => {
        return new Promise((_, reject) => {
          setTimeout(() => reject(new Error(`${operation} timed out after ${ms}ms`)), ms);
        });
      };

      // Read current settings with timeout
      const settings = await Promise.race([
        dbUnified.read('settings'),
        createTimeout(5000, 'Read operation'),
      ]).then(result => result || {});

      logger.info(`[${requestId}] Current settings read in ${Date.now() - startTime}ms`);

      // Validate all request data (all should be boolean or undefined)
      const featureFlags = [
        'registration',
        'supplierApplications',
        'reviews',
        'photoUploads',
        'supportTickets',
        'pexelsCollage',
        'requirePackageApproval',
        'requirePublicCalendarApproval',
        'photoAutoApprove',
        'autoApproveReviews',
        'autoApproveSupplierVerification',
        'marketplaceAvailability',
        'quoteBooking',
        'bookingPayments',
      ];

      for (const flag of featureFlags) {
        const value = req.body[flag];
        if (value !== undefined && typeof value !== 'boolean') {
          logger.error(
            `[${requestId}] Invalid ${logSafe(flag)} value:`,
            logSafe(JSON.stringify(value))
          );
          return res.status(400).json({
            error: `Invalid feature flag value: ${flag} must be boolean`,
            field: flag,
          });
        }
      }

      const requestedCoreDisables = CORE_FEATURE_FLAGS.filter(flag => req.body[flag] === false);
      if (requestedCoreDisables.length > 0) {
        return res.status(400).json({
          error: 'Core platform features are permanently enabled',
          code: 'CORE_FEATURE_LOCKED_ON',
          fields: requestedCoreDisables,
        });
      }

      // IMPORTANT: this endpoint is called with partial payloads from several
      // pages (e.g. admin-reviews-init.js sends only { autoApproveReviews }),
      // as well as the full 11-flag payload from admin-settings. Merge onto
      // the existing stored flags rather than replacing wholesale, or a
      // partial save from any one page silently resets every flag it didn't
      // send back to hardcoded defaults.
      const existing = settings.features || {};
      const merge = (incoming, existingValue, fallback) =>
        incoming !== undefined ? incoming : existingValue !== undefined ? existingValue : fallback;

      const newFeatures = {
        registration: true,
        supplierApplications: true,
        reviews: true,
        photoUploads: true,
        supportTickets: true,
        pexelsCollage: merge(pexelsCollage, existing.pexelsCollage, false) === true,
        requirePackageApproval:
          merge(requirePackageApproval, existing.requirePackageApproval, false) === true,
        requirePublicCalendarApproval:
          merge(requirePublicCalendarApproval, existing.requirePublicCalendarApproval, false) ===
          true,
        photoAutoApprove: merge(photoAutoApprove, existing.photoAutoApprove, true) !== false,
        autoApproveReviews: merge(autoApproveReviews, existing.autoApproveReviews, true) !== false,
        autoApproveSupplierVerification:
          merge(
            autoApproveSupplierVerification,
            existing.autoApproveSupplierVerification,
            false
          ) === true,
        marketplaceAvailability:
          merge(marketplaceAvailability, existing.marketplaceAvailability, false) === true,
        quoteBooking: merge(quoteBooking, existing.quoteBooking, false) === true,
        bookingPayments: merge(bookingPayments, existing.bookingPayments, false) === true,
        updatedAt: new Date().toISOString(),
        updatedBy: req.user.email,
      };

      settings.features = newFeatures;

      logger.info(`[${requestId}] Writing new feature flags to database...`, {
        pexelsCollage: newFeatures.pexelsCollage,
        registration: newFeatures.registration,
      });

      // Write and verify with timeout protection
      const writeStart = Date.now();
      const result = await Promise.race([
        dbUnified.writeAndVerify('settings', settings),
        createTimeout(5000, 'Write and verify operation'),
      ]);

      logger.info(
        `[${requestId}] Database write and verify completed in ${Date.now() - writeStart}ms`
      );

      // Log Pexels feature flag changes specifically
      if (pexelsCollage !== undefined) {
        logger.info(
          `[${requestId}] Pexels collage feature flag ${pexelsCollage ? 'ENABLED' : 'DISABLED'} by ${req.user.email}`
        );
      }

      auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: 'FEATURES_UPDATED',
        targetType: 'features',
        targetId: null,
        details: result.data.features,
      });

      const totalTime = Date.now() - startTime;
      logger.info(`[${requestId}] Feature flags update completed successfully in ${totalTime}ms`);

      // When auto-approve is being enabled, immediately approve all suppliers
      // that are currently awaiting review (pending_review) or are unapproved.
      // This prevents existing suppliers from remaining stuck in a pending state
      // after the admin flips the switch. Only run this on the false→true
      // transition — now that saves correctly preserve unrelated flags
      // (see the merge() above), autoApproveSupplierVerification can stay
      // true across many unrelated saves, and this would otherwise rescan
      // the entire suppliers table on every single one of them.
      let bulkAutoApproved = 0;
      if (
        newFeatures.autoApproveSupplierVerification === true &&
        existing.autoApproveSupplierVerification !== true
      ) {
        try {
          const { VERIFICATION_STATES } = require('../utils/supplierVerificationStateMachine'); // skipcq: JS-0123 - narrow try-block import, unrelated to the module-level import
          // Only suppliers still waiting for a decision. An admin's earlier decision to reject,
          // ask for changes or suspend must survive this switch being flipped.
          const decidedStates = [
            VERIFICATION_STATES.REJECTED,
            VERIFICATION_STATES.NEEDS_CHANGES,
            VERIFICATION_STATES.SUSPENDED,
          ];
          const awaiting = await dbUnified.find('suppliers', {
            $or: [
              { approved: { $ne: true } },
              { verificationStatus: VERIFICATION_STATES.PENDING_REVIEW },
              { verificationStatus: VERIFICATION_STATES.UNVERIFIED },
            ],
          });
          const pendingSuppliers = awaiting.filter(
            candidate => !decidedStates.includes(candidate.verificationStatus)
          );
          const approvedAt = new Date().toISOString();
          for (const s of pendingSuppliers) {
            if (s.approved === true && s.verificationStatus === VERIFICATION_STATES.APPROVED) {
              continue; // already fully approved, skip
            }
            if (!approvalDecision(s).allowed) {
              logger.warn(`[${requestId}] Auto-approval skipped fixture/quarantined supplier`, {
                supplierId: s.id,
              });
              continue;
            }
            await dbUnified.updateOne(
              'suppliers',
              { id: s.id },
              {
                $set: {
                  approved: true,
                  approvedAt,
                  approvedBy: 'system',
                  verified: true,
                  verificationStatus: VERIFICATION_STATES.APPROVED,
                  updatedAt: approvedAt,
                },
              }
            );
            bulkAutoApproved += 1;
          }
          if (bulkAutoApproved > 0) {
            logger.info(
              `[${requestId}] Auto-approve enabled: bulk-approved ${bulkAutoApproved} pending supplier(s)`
            );
            auditLog({
              adminId: req.user.id,
              adminEmail: req.user.email,
              action: 'SUPPLIERS_BULK_AUTO_APPROVED',
              targetType: 'suppliers',
              targetId: null,
              details: { count: bulkAutoApproved, triggeredBy: 'autoApproveSupplierVerification' },
            });
          }
        } catch (bulkErr) {
          // Non-fatal: log and continue — the feature flag was saved successfully
          logger.error(
            `[${requestId}] Bulk auto-approve migration failed (feature flag still saved):`,
            bulkErr.message
          );
        }
      }

      // Return verified data from database
      res.json({ success: true, features: result.data.features, bulkAutoApproved });
    } catch (error) {
      const totalTime = Date.now() - startTime;
      logger.error(
        `[${requestId}] Error updating feature settings after ${totalTime}ms:`,
        error.message
      );
      logger.error(`[${requestId}] Stack trace:`, error.stack);

      // Provide detailed error message based on error type
      if (error.message.includes('timed out')) {
        return res.status(504).json({
          error: 'Request timed out',
          details: 'Database operation took too long to complete. Please try again.',
          duration: totalTime,
        });
      }

      res.status(500).json({
        error: 'Failed to update settings',
        details: process.env.NODE_ENV === 'development' ? error.message : undefined,
        duration: totalTime,
      });
    }
  }
);

// ---------- Email Automation Settings ----------

/**
 * GET /api/admin/settings/email-automation
 * Get email automation settings (action-prompt emails)
 */
router.get('/settings/email-automation', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    const settings = (await dbUnified.read('settings')) || {};
    const defaults = {
      // Explicitly opt-in — disabled by default to prevent accidental bulk emails on new installations
      enabled: false,
      cron: '0 9 * * *',
      promptTypes: {
        missingPackages: true,
        incompleteProfile: true,
        missingPhotos: true,
        uncategorized: true,
        packagesMissingPhotos: true,
      },
    };
    const emailAutomation = settings.emailAutomation || {};
    const actionPrompts = emailAutomation.actionPrompts || {};
    const response = {
      enabled: actionPrompts.enabled !== undefined ? actionPrompts.enabled : defaults.enabled,
      cron: actionPrompts.cron || defaults.cron,
      promptTypes: {
        missingPackages: actionPrompts.promptTypes?.missingPackages !== false,
        incompleteProfile: actionPrompts.promptTypes?.incompleteProfile !== false,
        missingPhotos: actionPrompts.promptTypes?.missingPhotos !== false,
        uncategorized: actionPrompts.promptTypes?.uncategorized !== false,
        packagesMissingPhotos: actionPrompts.promptTypes?.packagesMissingPhotos !== false,
      },
      updatedAt: actionPrompts.updatedAt,
      updatedBy: actionPrompts.updatedBy,
      lastRun: actionPrompts.lastRun || null,
      runHistory: actionPrompts.runHistory || [],
      lastForceRunAt: actionPrompts.lastForceRunAt || null,
    };
    res.json(response);
  } catch (error) {
    logger.error('Error reading email-automation settings:', error);
    res.status(500).json({ error: 'Failed to read settings' });
  }
});

/**
 * PUT /api/admin/settings/email-automation
 * Update email automation settings (action-prompt emails)
 */
router.put(
  '/settings/email-automation',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  writeLimiter,
  async (req, res) => {
    try {
      const { enabled, cron, promptTypes } = req.body;

      if (enabled !== undefined && typeof enabled !== 'boolean') {
        return res.status(400).json({ error: 'enabled must be a boolean' });
      }
      if (cron !== undefined && typeof cron !== 'string') {
        return res.status(400).json({ error: 'cron must be a string' });
      }
      if (cron !== undefined) {
        // node-schedule silently returns null for an unparseable expression
        // instead of throwing, so validate with a real (never-fired) job.
        // eslint-disable-next-line global-require
        const schedule = require('node-schedule');
        let probeJob = null;
        try {
          probeJob = schedule.scheduleJob(cron, () => {});
        } catch {
          probeJob = null;
        }
        if (probeJob) {
          probeJob.cancel();
        } else {
          return res.status(400).json({
            error: `Invalid cron expression: "${cron}". Expected a standard 5-field cron string, e.g. "0 9 * * *".`,
          });
        }
      }
      if (promptTypes !== undefined && typeof promptTypes !== 'object') {
        return res.status(400).json({ error: 'promptTypes must be an object' });
      }

      const settings = (await dbUnified.read('settings')) || {};
      const existingActionPrompts = settings.emailAutomation?.actionPrompts || {};

      const newActionPrompts = {
        ...existingActionPrompts,
        ...(enabled !== undefined ? { enabled } : {}),
        ...(cron !== undefined ? { cron } : {}),
        promptTypes: {
          missingPackages:
            promptTypes?.missingPackages !== undefined
              ? promptTypes.missingPackages
              : existingActionPrompts.promptTypes?.missingPackages !== false,
          incompleteProfile:
            promptTypes?.incompleteProfile !== undefined
              ? promptTypes.incompleteProfile
              : existingActionPrompts.promptTypes?.incompleteProfile !== false,
          missingPhotos:
            promptTypes?.missingPhotos !== undefined
              ? promptTypes.missingPhotos
              : existingActionPrompts.promptTypes?.missingPhotos !== false,
          uncategorized:
            promptTypes?.uncategorized !== undefined
              ? promptTypes.uncategorized
              : existingActionPrompts.promptTypes?.uncategorized !== false,
          packagesMissingPhotos:
            promptTypes?.packagesMissingPhotos !== undefined
              ? promptTypes.packagesMissingPhotos
              : existingActionPrompts.promptTypes?.packagesMissingPhotos !== false,
        },
        updatedAt: new Date().toISOString(),
        updatedBy: req.user.email,
      };

      settings.emailAutomation = {
        ...(settings.emailAutomation || {}),
        actionPrompts: newActionPrompts,
      };

      await dbUnified.writeAndVerify('settings', settings);

      auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: 'EMAIL_AUTOMATION_UPDATED',
        targetType: 'settings',
        targetId: null,
        details: newActionPrompts,
      });

      res.json({ success: true, actionPrompts: newActionPrompts });

      // Trigger immediate reschedule if cron changed (fire-and-forget)
      notifyCronChanged().catch(() => {});
    } catch (error) {
      logger.error('Error updating email-automation settings:', error);
      res.status(500).json({ error: 'Failed to update settings' });
    }
  }
);

// Minimum gap enforced between forced ("Send Now") runs, regardless of who
// triggers them — prevents an admin (or a second admin) from repeatedly
// force-blasting the same suppliers by re-clicking the button.
const FORCE_RUN_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/**
 * POST /api/admin/email-automation/action-prompts/run
 * Manually trigger an action-prompt email run.
 * Body: { dryRun: boolean, confirm?: boolean, limit?: number, force?: boolean }
 * - dryRun=true: returns a summary without sending any emails (safe)
 * - dryRun=false: requires confirm=true to prevent accidental bulk sends
 * - force=true (non-dry-run only): bypasses each supplier's cadence timing —
 *   including the 24h delay on a supplier's very first reminder — so "Send Now"
 *   actually sends now. Rate-limited to once per 24h server-side.
 */
router.post(
  '/email-automation/action-prompts/run',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  writeLimiter,
  async (req, res) => {
    try {
      const { dryRun = true, confirm = false, limit, force = false } = req.body;

      if (typeof dryRun !== 'boolean') {
        return res.status(400).json({ error: 'dryRun must be a boolean' });
      }

      if (typeof force !== 'boolean') {
        return res.status(400).json({ error: 'force must be a boolean' });
      }

      if (!dryRun && !confirm) {
        return res.status(400).json({
          error: 'confirm=true required for non-dry-run to prevent accidental bulk sends',
        });
      }

      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
        return res.status(400).json({ error: 'limit must be a positive integer' });
      }

      if (force && !dryRun) {
        const settings = (await dbUnified.read('settings')) || {};
        const lastForceRunAt = settings.emailAutomation?.actionPrompts?.lastForceRunAt;
        const lastForceRunMs = lastForceRunAt ? Date.parse(lastForceRunAt) : NaN;
        if (Number.isFinite(lastForceRunMs)) {
          const elapsedMs = Date.now() - lastForceRunMs;
          if (elapsedMs < FORCE_RUN_COOLDOWN_MS) {
            const retryAfterMs = FORCE_RUN_COOLDOWN_MS - elapsedMs;
            return res.status(429).json({
              error: 'Send Now was used recently — please wait before forcing another send.',
              lastForceRunAt,
              retryAfterMs,
              retryAt: new Date(Date.now() + retryAfterMs).toISOString(),
            });
          }
        }
      }

      logger.info('[Admin] Manual action-prompt run triggered', {
        adminId: req.user.id,
        dryRun,
        force,
        limit: limit ?? 'default',
      });

      const summary = await runActionPrompts({
        dryRun,
        force,
        trigger: 'manual',
        ...(limit !== undefined ? { limit } : {}),
      });

      auditLog({
        adminEmail: req.user.email,
        action: 'EMAIL_AUTOMATION_RUN',
        targetType: 'action_prompts',
        targetId: null,
        details: { dryRun, force, limit, summary },
      });

      res.json({ success: true, summary });
    } catch (error) {
      logger.error('Error running action-prompt emails:', error);
      res.status(500).json({ error: 'Failed to run action-prompt emails' });
    }
  }
);

/**
 * POST /api/admin/email-automation/action-prompts/preview
 * Body: { supplierUserId: string }
 * Renders the exact action-prompt email HTML (using the same template + data as production)
 * and returns it to the admin — WITHOUT sending. Safe, idempotent.
 */
router.post(
  '/email-automation/action-prompts/preview',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  apiLimiter,
  async (req, res) => {
    try {
      const { supplierUserId } = req.body;
      if (!supplierUserId || typeof supplierUserId !== 'string') {
        return res.status(400).json({ error: 'supplierUserId is required' });
      }

      const [allSuppliers, allUsers, allPackages, settings] = await Promise.all([
        dbUnified.read('suppliers'),
        dbUnified.read('users'),
        dbUnified.read('packages'),
        dbUnified.read('settings'),
      ]);

      const user = allUsers.find(u => u.id === supplierUserId || u.email === supplierUserId);
      if (!user) {
        return res.status(404).json({ error: 'User not found' });
      }

      const supplier = allSuppliers.find(s => s.ownerUserId === user.id);
      if (!supplier) {
        return res.status(404).json({ error: 'No supplier profile linked to this user' });
      }

      const { computeFullReport, evaluateCadence } = require('../services/actionPromptService');
      const {
        buildRagHtml,
        getEmailSubject,
        generateActionPromptUnsubscribeToken,
      } = require('../services/actionPromptScheduler');
      const { loadEmailTemplate } = postmark;

      const report = computeFullReport(supplier, allPackages, settings || {}, user);
      const state = user.actionPromptState;
      const totalSendCount =
        (state?.sendCountDaily ?? 0) +
        (state?.sendCountWeekly ?? 0) +
        (state?.sendCountMonthly ?? 0);
      const subject = getEmailSubject(report, totalSendCount);

      const baseUrl = process.env.APP_BASE_URL || process.env.BASE_URL || 'http://localhost:3000';
      const actionsHtml = buildRagHtml(report, baseUrl);
      const unsubscribeToken = generateActionPromptUnsubscribeToken(user.id, user.email);
      const unsubscribeUrl = unsubscribeToken
        ? `${baseUrl}/email/action-prompts/unsubscribe?token=${encodeURIComponent(unsubscribeToken)}`
        : null;

      const templateData = {
        name: user.firstName || user.name || 'there',
        actionsHtml,
        loginUrl: `${baseUrl}/dashboard/supplier`,
        managePrefsUrl: `${baseUrl}/settings`,
        unsubscribeSection: unsubscribeUrl
          ? `&nbsp;&middot;&nbsp;<a href="${unsubscribeUrl}" style="color:#006D7F;text-decoration:none;font-weight:600;">Unsubscribe from reminders</a>`
          : '',
      };

      const html = loadEmailTemplate('action-prompts', templateData);

      const cadenceEval = evaluateCadence(state, new Date());

      res.json({
        ok: true,
        to: user.email,
        subject,
        html: html || '<p>(Template could not be loaded)</p>',
        actions: report.outstanding,
        eligibility: {
          globalEnabled: settings?.emailAutomation?.actionPrompts?.enabled === true,
          userVerified: user.verified === true,
          userPrefsEnabled: user.emailPrefs?.actionPrompts?.enabled !== false,
          hasOutstandingActions: report.outstanding.length > 0,
          wouldSendNow: cadenceEval.shouldSend,
        },
        cadence: user.actionPromptState || null,
      });
    } catch (error) {
      logger.error('Error generating action-prompt email preview:', error);
      res.status(500).json({ error: 'Failed to generate email preview' });
    }
  }
);

/**
 * POST /api/admin/email-automation/action-prompts/send-preview-to-admin
 * Body: { supplierUserId: string, confirm: true }
 * Renders the action-prompt email for the given supplier and sends it to the
 * requesting admin's email address (NOT the supplier). Requires confirm=true.
 */
router.post(
  '/email-automation/action-prompts/send-preview-to-admin',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  writeLimiter,
  async (req, res) => {
    try {
      const { supplierUserId, confirm } = req.body;

      if (!supplierUserId || typeof supplierUserId !== 'string') {
        return res.status(400).json({ error: 'supplierUserId is required' });
      }
      if (confirm !== true) {
        return res.status(400).json({ error: 'confirm must be true to send the preview email' });
      }

      const adminEmail = req.user.email;
      if (!adminEmail) {
        return res.status(400).json({ error: 'Admin user has no email address on record' });
      }

      const [allSuppliers, allUsers, allPackages, settings] = await Promise.all([
        dbUnified.read('suppliers'),
        dbUnified.read('users'),
        dbUnified.read('packages'),
        dbUnified.read('settings'),
      ]);

      const user = allUsers.find(u => u.id === supplierUserId || u.email === supplierUserId);
      if (!user) {
        return res.status(404).json({ error: 'User not found' });
      }

      const supplier = allSuppliers.find(s => s.ownerUserId === user.id);
      if (!supplier) {
        return res.status(404).json({ error: 'No supplier profile linked to this user' });
      }

      const { computeFullReport } = require('../services/actionPromptService');
      const {
        buildRagHtml,
        getEmailSubject,
        generateActionPromptUnsubscribeToken,
      } = require('../services/actionPromptScheduler');

      const report = computeFullReport(supplier, allPackages, settings || {}, user);
      const state = user.actionPromptState;
      const totalSendCount =
        (state?.sendCountDaily ?? 0) +
        (state?.sendCountWeekly ?? 0) +
        (state?.sendCountMonthly ?? 0);
      const subject = `[ADMIN PREVIEW] ${getEmailSubject(report, totalSendCount)}`;

      const baseUrl = process.env.APP_BASE_URL || process.env.BASE_URL || 'http://localhost:3000';
      const actionsHtml = buildRagHtml(report, baseUrl);
      const unsubscribeToken = generateActionPromptUnsubscribeToken(user.id, user.email);
      const unsubscribeUrl = unsubscribeToken
        ? `${baseUrl}/email/action-prompts/unsubscribe?token=${encodeURIComponent(unsubscribeToken)}`
        : null;

      const templateData = {
        name: user.firstName || user.name || 'there',
        actionsHtml,
        loginUrl: `${baseUrl}/dashboard/supplier`,
        managePrefsUrl: `${baseUrl}/settings`,
        unsubscribeSection: unsubscribeUrl
          ? `&nbsp;&middot;&nbsp;<a href="${unsubscribeUrl}" style="color:#006D7F;text-decoration:none;font-weight:600;">Unsubscribe from reminders</a>`
          : '',
      };

      await postmark.sendMail({
        to: adminEmail,
        subject,
        template: 'action-prompts',
        templateData,
        from: postmark.FROM_NOREPLY,
        messageStream: 'outbound',
        tags: ['action_prompt_preview'],
      });

      auditLog({
        adminId: req.user.id,
        adminEmail,
        action: 'ACTION_PROMPT_PREVIEW_SENT',
        targetType: 'user',
        targetId: user.id,
        details: { supplierUserId, sentTo: adminEmail },
      });

      res.json({
        ok: true,
        message: `Preview email sent to ${adminEmail}`,
        sentTo: adminEmail,
        subject,
      });
    } catch (error) {
      logger.error('Error sending action-prompt preview email:', error);
      res.status(500).json({ error: 'Failed to send preview email' });
    }
  }
);

/**
 * GET /api/admin/settings/maintenance
 * Get maintenance mode settings
 */
router.get('/settings/maintenance', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    const settings = (await dbUnified.read('settings')) || {};
    const maintenance = settings.maintenance || {
      enabled: false,
      message: "We're performing scheduled maintenance. We'll be back soon!",
    };
    res.json(maintenance);
  } catch (error) {
    logger.error('Error reading maintenance settings:', error);
    res.status(500).json({ error: 'Failed to read settings' });
  }
});

/**
 * PUT /api/admin/settings/maintenance
 * Update maintenance mode settings
 */
// prettier-ignore
router.put('/settings/maintenance', authRequired, roleRequired('admin'), csrfProtection, writeLimiter, async (req, res) => {
    try {
      const { enabled, message, duration } = req.body;

      const settings = (await dbUnified.read('settings')) || {};

      // Calculate expiration time if duration is provided and maintenance is being enabled
      let expiresAt = null;
      if (enabled && duration && Number(duration) > 0) {
        const durationMs = Number(duration) * 60 * 1000; // duration is in minutes
        expiresAt = new Date(Date.now() + durationMs).toISOString();
      }

      settings.maintenance = {
        enabled: enabled === true,
        message: message || "We're performing scheduled maintenance. We'll be back soon!",
        duration: duration ? Number(duration) : null, // Store duration in minutes
        expiresAt: expiresAt,
        updatedAt: new Date().toISOString(),
        updatedBy: req.user.email,
      };

      // Write and verify to ensure persistence
      const result = await dbUnified.writeAndVerify('settings', settings);

      auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: 'MAINTENANCE_UPDATED',
        targetType: 'maintenance',
        targetId: null,
        details: { enabled, message, duration, expiresAt },
      });

      // Return verified data from database
      res.json({ success: true, maintenance: result.data.maintenance });
    } catch (error) {
      logger.error('Error updating maintenance settings:', error);
      res.status(500).json({ error: 'Failed to update settings' });
    }
  }
);

/**
 * GET /api/admin/settings/signup-popup
 * Get homepage sign-up popup settings
 */
const SIGNUP_POPUP_MODES = ['disabled', 'popup', 'banner'];

/**
 * Normalize a stored/legacy signup popup record to the current { mode, enabled, delaySeconds } shape.
 * Pre-three-way-toggle records only had a boolean `enabled`, which maps to the 'popup' mode.
 *
 * @param {Object} signupPopup - raw settings.signupPopup record (may be undefined)
 * @returns {{mode: string, enabled: boolean, delaySeconds: number}}
 */
function normalizeSignupPopup(signupPopup) {
  const record = signupPopup || {};
  let mode = SIGNUP_POPUP_MODES.includes(record.mode) ? record.mode : null;
  if (!mode) {
    mode = record.enabled === true ? 'popup' : 'disabled';
  }
  return {
    mode,
    enabled: mode !== 'disabled',
    delaySeconds: Number.isInteger(record.delaySeconds) ? record.delaySeconds : 5,
  };
}

router.get('/settings/signup-popup', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    const settings = (await dbUnified.read('settings')) || {};
    res.json(normalizeSignupPopup(settings.signupPopup));
  } catch (error) {
    logger.error('Error reading signup popup settings:', error);
    res.status(500).json({ error: 'Failed to read settings' });
  }
});

/**
 * PUT /api/admin/settings/signup-popup
 * Update homepage sign-up popup settings
 */
// prettier-ignore
router.put('/settings/signup-popup', authRequired, roleRequired('admin'), csrfProtection, writeLimiter, async (req, res) => {
    try {
      const { mode, delaySeconds } = req.body;

      if (!SIGNUP_POPUP_MODES.includes(mode)) {
        return res
          .status(400)
          .json({ error: `mode must be one of: ${SIGNUP_POPUP_MODES.join(', ')}` });
      }

      const parsedDelay = Number(delaySeconds);
      if (!Number.isInteger(parsedDelay) || parsedDelay < 0 || parsedDelay > 300) {
        return res
          .status(400)
          .json({ error: 'delaySeconds must be a whole number between 0 and 300' });
      }

      const settings = (await dbUnified.read('settings')) || {};

      settings.signupPopup = {
        mode,
        enabled: mode !== 'disabled',
        delaySeconds: parsedDelay,
        updatedAt: new Date().toISOString(),
        updatedBy: req.user.email,
      };

      // Write and verify to ensure persistence
      const result = await dbUnified.writeAndVerify('settings', settings);

      auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: 'SIGNUP_POPUP_UPDATED',
        targetType: 'signupPopup',
        targetId: null,
        details: { mode, enabled: settings.signupPopup.enabled, delaySeconds: parsedDelay },
      });

      // Return verified data from database
      res.json({ success: true, signupPopup: result.data.signupPopup });
    } catch (error) {
      logger.error('Error updating signup popup settings:', error);
      res.status(500).json({ error: 'Failed to update settings' });
    }
  }
);

/**
 * GET /api/admin/settings/system-info
 * Get system information
 */
router.get('/settings/system-info', authRequired, roleRequired('admin'), (req, res) => {
  const uptime = process.uptime();
  const hours = Math.floor(uptime / 3600);
  const minutes = Math.floor((uptime % 3600) / 60);
  const uptimeStr = `${hours}h ${minutes}m`;

  const dbStatus = dbUnified.getDatabaseStatus();
  const databaseLabel = dbStatus.type === 'mongodb' ? 'MongoDB' : 'Local File Store';

  res.json({
    // eslint-disable-next-line global-require
    version: `v${require('../package.json').version}`,
    environment: process.env.NODE_ENV || 'production',
    database: databaseLabel,
    uptime: uptimeStr,
  });
});

// ---------- Public API Endpoints ----------

/**
 * GET /api/public/features
 * Get feature flags status (public endpoint, no auth required)
 * Returns which features are enabled/disabled for frontend UI
 */
router.get('/public/features', async (req, res) => {
  try {
    const settings = (await dbUnified.read('settings')) || {};
    const features = enforceCoreFeatureFlags(settings.features || {});

    res.json({
      registration: features.registration !== false,
      supplierApplications: features.supplierApplications !== false,
      reviews: features.reviews !== false,
      photoUploads: features.photoUploads !== false,
      supportTickets: features.supportTickets !== false,
      pexelsCollage: features.pexelsCollage === true,
      marketplaceAvailability: features.marketplaceAvailability === true,
      quoteBooking: features.quoteBooking === true,
      bookingPayments: features.bookingPayments === true,
    });
  } catch (error) {
    logger.error('Error reading feature flags:', error);
    // Return all features enabled as fallback
    res.json({
      registration: true,
      supplierApplications: true,
      reviews: true,
      photoUploads: true,
      supportTickets: true,
      pexelsCollage: false,
      marketplaceAvailability: false,
      quoteBooking: false,
      bookingPayments: false,
    });
  }
});

// ---------- Tickets Management ----------

const ADMIN_TICKET_STATUSES = ['open', 'in_progress', 'resolved', 'closed'];
const ADMIN_TICKET_PRIORITIES = ['low', 'medium', 'high', 'urgent'];

/**
 * GET /api/admin/tickets
 * List all support tickets
 */
router.get('/tickets', authRequired, roleRequired('admin'), async (_req, res) => {
  try {
    const tickets = (await dbUnified.read('tickets')).map(ticket =>
      normalizeTicketRecord(ticket, { generateId: uid })
    );

    // Queue-oriented sort: surface unresolved, urgent/high-priority, and unassigned
    // tickets first so admins can triage the most critical work immediately.
    const ACTIVE_STATUSES = new Set(['open', 'in_progress']);
    tickets.sort((a, b) => {
      // 1. Active tickets before resolved/closed
      const aActive = ACTIVE_STATUSES.has(a.status) ? 1 : 0;
      const bActive = ACTIVE_STATUSES.has(b.status) ? 1 : 0;
      if (bActive !== aActive) {
        return bActive - aActive;
      }

      // 2. Higher priority first (urgent > high > medium > low)
      const aPriority = PRIORITY_RANK[a.priority] || 2;
      const bPriority = PRIORITY_RANK[b.priority] || 2;
      if (bPriority !== aPriority) {
        return bPriority - aPriority;
      }

      // 3. Unassigned before assigned (unassigned needs attention sooner)
      const aUnassigned = a.assignedTo ? 0 : 1;
      const bUnassigned = b.assignedTo ? 0 : 1;
      if (bUnassigned !== aUnassigned) {
        return bUnassigned - aUnassigned;
      }

      // 4. Oldest first within the same bucket (FIFO within priority)
      const aTime = new Date(a.createdAt || 0).getTime();
      const bTime = new Date(b.createdAt || 0).getTime();
      return aTime - bTime;
    });

    res.json({ items: tickets });
  } catch (error) {
    logger.error('Error loading admin tickets:', error);
    res.status(500).json({ error: 'Failed to load tickets' });
  }
});

/**
 * GET /api/admin/tickets/:id
 * Get single ticket details
 */
router.get('/tickets/:id', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    const tickets = (await dbUnified.read('tickets')).map(ticket =>
      normalizeTicketRecord(ticket, { generateId: uid })
    );
    const ticket = tickets.find(t => t.id === req.params.id);

    if (!ticket) {
      return res.status(404).json({ error: 'Ticket not found' });
    }

    res.json({ ticket });
  } catch (error) {
    logger.error('Error loading admin ticket:', error);
    res.status(500).json({ error: 'Failed to load ticket' });
  }
});

/**
 * PUT /api/admin/tickets/:id
 * Update ticket (status, priority, assigned)
 */
router.put(
  '/tickets/:id',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      const tickets = (await dbUnified.read('tickets')).map(ticket =>
        normalizeTicketRecord(ticket, { generateId: uid })
      );
      const index = tickets.findIndex(t => t.id === req.params.id);

      if (index < 0) {
        return res.status(404).json({ error: 'Ticket not found' });
      }

      const { status, priority, assignedTo } = req.body;
      const ticket = tickets[index];

      if (status) {
        if (!ADMIN_TICKET_STATUSES.includes(status)) {
          return res.status(400).json({ error: 'Invalid status' });
        }
        ticket.status = status;
      }
      if (priority) {
        if (!ADMIN_TICKET_PRIORITIES.includes(priority)) {
          return res.status(400).json({ error: 'Invalid priority' });
        }
        ticket.priority = priority;
        ticket.prioritySource = 'admin';
      }
      if (assignedTo !== undefined) {
        ticket.assignedTo = assignedTo || null;
      }

      ticket.updatedAt = new Date().toISOString();
      ticket.updatedBy = req.user.id;

      tickets[index] = ticket;
      await dbUnified.updateOne(
        'tickets',
        { id: ticket.id },
        {
          $set: {
            status: ticket.status,
            priority: ticket.priority,
            prioritySource: ticket.prioritySource,
            assignedTo: ticket.assignedTo,
            updatedAt: ticket.updatedAt,
            updatedBy: ticket.updatedBy,
          },
        }
      );

      res.json({ ticket });
    } catch (error) {
      logger.error('Error updating admin ticket:', error);
      res.status(500).json({ error: 'Failed to update ticket' });
    }
  }
);

/**
 * POST /api/admin/tickets/:id/reply
 * Add a reply to a ticket and notify the ticket creator by email.
 */
router.post(
  '/tickets/:id/reply',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      const tickets = (await dbUnified.read('tickets')).map(ticket =>
        normalizeTicketRecord(ticket, { generateId: uid })
      );
      const index = tickets.findIndex(t => t.id === req.params.id);

      if (index < 0) {
        return res.status(404).json({ error: 'Ticket not found' });
      }

      const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
      if (!message) {
        return res.status(400).json({ error: 'Message is required' });
      }

      const ticket = tickets[index];
      const now = new Date().toISOString();
      const reply = {
        id: uid('reply'),
        userId: req.user.id,
        userName: req.user.name || req.user.email,
        userRole: 'admin',
        message,
        createdAt: now,
      };

      ticket.responses = Array.isArray(ticket.responses)
        ? ticket.responses
        : Array.isArray(ticket.replies)
          ? ticket.replies
          : [];
      ticket.responses.push(reply);
      ticket.updatedAt = now;
      ticket.lastReplyAt = now;
      ticket.lastReplyBy = 'admin';
      if (ticket.status === 'open') {
        ticket.status = 'in_progress';
      }

      delete ticket.replies;
      await dbUnified.updateOne(
        'tickets',
        { id: ticket.id },
        {
          $set: {
            responses: ticket.responses,
            updatedAt: ticket.updatedAt,
            status: ticket.status,
            lastReplyAt: ticket.lastReplyAt,
            lastReplyBy: ticket.lastReplyBy,
          },
          $unset: { replies: '' },
        }
      );

      // Notify the ticket creator by email (best-effort, non-blocking)
      if (ticket.senderEmail) {
        const baseUrl =
          process.env.BASE_URL || process.env.APP_BASE_URL || 'https://event-flow.co.uk';
        // /support lists the customer's tickets; there is no per-ticket page.
        const ticketUrl = `${baseUrl.replace(/\/$/, '')}/support`;
        const senderName = ticket.senderName || 'there';
        const subjectText = ticket.subject || 'your support ticket';

        // Escape user-supplied values before embedding in HTML to prevent XSS
        const escapeHtml = str =>
          String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');

        const safeLineBreakHtml = str =>
          escapeHtml(str)
            .split(/\r?\n/)
            .map(line => (line.trim() ? line : '&nbsp;'))
            .join('<br>');

        try {
          // Use the same branded support-ticket-reply template as the
          // customer-facing /api/tickets/:id/reply endpoint (routes/tickets.js)
          // — this endpoint previously sent a bare, unbranded inline-HTML
          // email instead, even though it's the one the live admin ticket
          // UI (admin-tickets.html) actually calls.
          await postmark.sendMail({
            to: ticket.senderEmail,
            from: process.env.POSTMARK_FROM_SUPPORT || process.env.POSTMARK_FROM,
            subject: `Reply to your Event-Flow.co.uk support ticket: ${subjectText}`,
            template: 'support-ticket-reply',
            templateData: {
              name: senderName,
              ticketSubject: subjectText,
              replyMessageHtml: safeLineBreakHtml(message),
              ticketUrl,
              supportEmail: process.env.POSTMARK_FROM_SUPPORT || process.env.POSTMARK_FROM,
              preheader: 'The Event-Flow.co.uk Support Team has replied to your ticket.',
            },
            text: [
              `Hi ${senderName},`,
              '',
              `You have received a reply to your support ticket: "${subjectText}"`,
              '',
              `Reply from support team:`,
              message,
              '',
              `To view and respond to your ticket, please visit:`,
              ticketUrl,
              '',
              '— The Event-Flow.co.uk Support Team',
            ].join('\n'),
            messageStream: 'outbound',
          });
          logger.info(
            `📧 Admin reply notification sent to ${ticket.senderEmail} for ticket ${ticket.id}`
          );
        } catch (emailError) {
          // Non-fatal — log but do not fail the API response
          logger.error(
            `Failed to send admin reply notification email for ticket ${ticket.id}:`,
            emailError
          );
        }
      }

      // Audit log
      auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: 'TICKET_REPLIED',
        targetType: 'ticket',
        targetId: ticket.id,
        details: { subject: ticket.subject, replyBy: 'admin', notified: !!ticket.senderEmail },
      });

      res.json({ ticket, reply });
    } catch (error) {
      logger.error('Error replying to admin ticket:', error);
      res.status(500).json({ error: 'Failed to reply to ticket' });
    }
  }
);

// ---------- Contact Enquiries (External / Contact Form) ----------

const CONTACT_ENQUIRY_STATUSES = ['new', 'in_progress', 'resolved', 'closed'];

/**
 * GET /api/admin/contact-enquiries
 * List all contact form enquiries from external visitors
 */
router.get('/contact-enquiries', authRequired, roleRequired('admin'), async (_req, res) => {
  try {
    const enquiries = await dbUnified.read('contact_enquiries');
    // Sort: newest first
    enquiries.sort(
      (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
    );
    res.json({ items: enquiries });
  } catch (error) {
    logger.error('Error loading contact enquiries:', error);
    res.status(500).json({ error: 'Failed to load contact enquiries' });
  }
});

/**
 * PUT /api/admin/contact-enquiries/:id
 * Update enquiry status or assignment
 */
router.put(
  '/contact-enquiries/:id',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      const enquiries = await dbUnified.read('contact_enquiries');
      const index = enquiries.findIndex(e => e.id === req.params.id);
      if (index < 0) {
        return res.status(404).json({ error: 'Enquiry not found' });
      }

      const { status, assignedTo } = req.body;
      const enquiry = enquiries[index];

      if (status) {
        if (!CONTACT_ENQUIRY_STATUSES.includes(status)) {
          return res.status(400).json({ error: 'Invalid status' });
        }
        enquiry.status = status;
      }
      if (assignedTo !== undefined) {
        enquiry.assignedTo = assignedTo || null;
      }

      enquiry.updatedAt = new Date().toISOString();
      enquiry.updatedBy = req.user.id;

      await dbUnified.updateOne(
        'contact_enquiries',
        { id: enquiry.id },
        {
          $set: {
            status: enquiry.status,
            assignedTo: enquiry.assignedTo,
            updatedAt: enquiry.updatedAt,
            updatedBy: enquiry.updatedBy,
          },
        }
      );

      res.json({ enquiry });
    } catch (error) {
      logger.error('Error updating contact enquiry:', error);
      res.status(500).json({ error: 'Failed to update contact enquiry' });
    }
  }
);

/**
 * POST /api/admin/contact-enquiries/:id/reply
 * Reply to a contact form enquiry — sends email to the original sender via Postmark
 */
router.post(
  '/contact-enquiries/:id/reply',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      const enquiries = await dbUnified.read('contact_enquiries');
      const index = enquiries.findIndex(e => e.id === req.params.id);
      if (index < 0) {
        return res.status(404).json({ error: 'Enquiry not found' });
      }

      const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
      if (!message) {
        return res.status(400).json({ error: 'Message is required' });
      }

      const enquiry = enquiries[index];
      const now = new Date().toISOString();

      const reply = {
        id: uid('reply'),
        userId: req.user.id,
        userName: req.user.name || req.user.email,
        userRole: 'admin',
        message,
        createdAt: now,
      };

      if (!Array.isArray(enquiry.responses)) {
        enquiry.responses = [];
      }
      enquiry.responses.push(reply);
      enquiry.updatedAt = now;
      enquiry.lastReplyAt = now;
      if (enquiry.status === 'new') {
        enquiry.status = 'in_progress';
      }

      await dbUnified.updateOne(
        'contact_enquiries',
        { id: enquiry.id },
        {
          $set: {
            responses: enquiry.responses,
            updatedAt: enquiry.updatedAt,
            lastReplyAt: enquiry.lastReplyAt,
            status: enquiry.status,
          },
        }
      );

      // Email the original sender via Postmark (best-effort, non-blocking)
      if (enquiry.senderEmail) {
        const baseUrl =
          process.env.BASE_URL || process.env.APP_BASE_URL || 'https://event-flow.co.uk';
        // Enquiries saved before the contact form stopped escaping on the way in hold "Can&#x27;t";
        // turn those back so the customer's subject line reads normally. The email template
        // escapes these values itself.
        const senderName = validator.unescape(String(enquiry.senderName || '')) || 'there';
        const subjectText = validator.unescape(String(enquiry.subject || '')) || 'your enquiry';

        // XSS-escape user content before embedding in HTML
        const escapeHtml = str =>
          String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');

        const safeMessage = escapeHtml(message).replace(/\n/g, '<br>');

        try {
          // Uses the branded contact-enquiry-reply template instead of bare
          // inline HTML (see docs/EMAIL_TEMPLATES.md for the template list).
          await postmark.sendMail({
            to: enquiry.senderEmail,
            from: POSTMARK_FROM_SUPPORT_ADDR,
            subject: `Re: ${subjectText}`,
            template: 'contact-enquiry-reply',
            templateData: {
              name: senderName,
              enquirySubject: subjectText,
              replyMessageHtml: safeMessage,
              supportEmail: POSTMARK_FROM_SUPPORT_ADDR,
            },
            text: [
              `Hi ${senderName},`,
              '',
              `Thank you for contacting Event-Flow.co.uk. We have a reply to your enquiry: "${subjectText}"`,
              '',
              message,
              '',
              'If you have any further questions, please visit our contact page:',
              `${baseUrl}/contact`,
              '',
              '— The Event-Flow.co.uk Team',
            ].join('\n'),
            messageStream: 'outbound',
          });
          logger.info(
            `📧 Contact enquiry reply sent to ${enquiry.senderEmail} for enquiry ${enquiry.id}`
          );
        } catch (emailError) {
          logger.error(`Failed to send contact enquiry reply email for ${enquiry.id}:`, emailError);
        }
      }

      // Audit log
      auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: 'CONTACT_ENQUIRY_REPLIED',
        targetType: 'contact_enquiry',
        targetId: enquiry.id,
        details: { subject: enquiry.subject, notified: !!enquiry.senderEmail },
      });

      res.json({ enquiry, reply });
    } catch (error) {
      logger.error('Error replying to contact enquiry:', error);
      res.status(500).json({ error: 'Failed to reply to contact enquiry' });
    }
  }
);

// ---------- Payments ----------

/**
 * GET /api/admin/payments
 * Payments for the admin Payments page, mapped from the records Stripe checkout creates
 * (customer, plan, amount after refunds, status group) with the headline numbers worked out
 * from them. See services/adminPaymentsView.js.
 */
router.get('/payments', authRequired, roleRequired('admin'), async (_req, res) => {
  try {
    // Strict reads: if the database cannot be read this must fail, not quietly show totals worked
    // out from an empty or stale local copy
    const strict = { throwOnError: true };
    const [payments, users, invoices, subscriptions] = await Promise.all([
      dbUnified.read('payments', strict),
      dbUnified.read('users', strict),
      dbUnified.read('invoices', strict),
      dbUnified.read('subscriptions', strict),
    ]);
    const { items, summary } = buildPaymentsView({
      payments: payments || [],
      users: users || [],
      invoices: invoices || [],
      subscriptions: subscriptions || [],
    });
    res.json({ items, summary });
  } catch (error) {
    logger.error('Error reading payments:', error);
    res.status(500).json({ error: 'Failed to load payments' });
  }
});

/**
 * POST /api/admin/payments/:id/refund
 * Issue a Stripe refund for a payment record. paymentService.processRefund
 * already existed but was never called from any route — this is the first
 * way to actually issue a refund from the product rather than the Stripe
 * dashboard directly.
 */
router.post(
  '/payments/:id/refund',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    if (!STRIPE_ENABLED || !stripe) {
      return res.status(503).json({ error: 'Stripe is not configured' });
    }
    try {
      const payment = await dbUnified.findOne('payments', { id: req.params.id });
      if (!payment) {
        return res.status(404).json({ error: 'Payment not found' });
      }
      if (!payment.stripePaymentId) {
        return res.status(400).json({ error: 'Payment has no associated Stripe payment intent' });
      }
      if (payment.status === 'refunded') {
        return res.status(400).json({ error: 'Payment has already been refunded' });
      }

      const { amount, reason } = req.body || {};
      const refundReason = reason || 'requested_by_customer';
      const paymentService = require('../services/paymentService');
      const refund = await paymentService.processRefund(
        payment.stripePaymentId,
        amount || null,
        refundReason
      );

      await dbUnified.updateOne(
        'payments',
        { id: payment.id },
        {
          $set: {
            status: 'refunded',
            metadata: {
              ...payment.metadata,
              refundId: refund.id,
              refundAmount: refund.amount / 100,
              refundReason,
              refundedBy: req.user.id,
              refundedAt: new Date().toISOString(),
            },
            updatedAt: new Date().toISOString(),
          },
        }
      );

      await auditLog({
        action: AUDIT_ACTIONS.PAYMENT_REFUNDED || 'payment_refunded',
        userId: req.user.id,
        targetId: payment.id,
        details: {
          paymentUserId: payment.userId,
          amount: refund.amount / 100,
          currency: refund.currency,
          reason: refundReason,
        },
      });

      res.json({
        ok: true,
        refund: {
          id: refund.id,
          amount: refund.amount / 100,
          currency: refund.currency,
          status: refund.status,
        },
      });
    } catch (error) {
      logger.error('Error processing refund:', error);
      const statusCode = error.type === 'StripeInvalidRequestError' ? 400 : 500;
      res.status(statusCode).json({ error: 'Failed to process refund', message: error.message });
    }
  }
);

/**
 * GET /api/admin/stripe-analytics
 * Get live Stripe analytics data for admin dashboard
 */
router.get('/stripe-analytics', authRequired, roleRequired('admin'), async (_req, res) => {
  if (!STRIPE_ENABLED || !stripe) {
    return res.json({
      error: 'Stripe not configured',
      available: false,
      message: 'Stripe analytics are not available. Using local payment data instead.',
    });
  }

  try {
    const now = Math.floor(Date.now() / 1000);
    const thirtyDaysAgo = now - 30 * 24 * 60 * 60;

    // Fetch data from Stripe
    const [charges, subscriptions, customers, balance] = await Promise.all([
      stripe.charges.list({
        limit: 100,
        created: { gte: thirtyDaysAgo },
      }),
      stripe.subscriptions.list({
        limit: 100,
        status: 'active',
      }),
      stripe.customers.list({
        limit: 100,
        created: { gte: thirtyDaysAgo },
      }),
      stripe.balance.retrieve(),
    ]);

    // Calculate analytics
    const totalRevenue = charges.data.reduce((sum, charge) => {
      return sum + (charge.amount_captured || 0);
    }, 0);

    const monthRevenue = charges.data
      .filter(charge => charge.created >= thirtyDaysAgo)
      .reduce((sum, charge) => {
        return sum + (charge.amount_captured || 0);
      }, 0);

    // What was actually kept: captured money less what was refunded, successful charges only
    const netRevenueLast30Days = charges.data
      .filter(charge => charge.paid && charge.status === 'succeeded')
      .reduce(
        (sum, charge) => sum + (charge.amount_captured || 0) - (charge.amount_refunded || 0),
        0
      );

    const analytics = {
      available: true,
      totalRevenue: totalRevenue / 100, // Convert from pence to pounds
      monthRevenue: monthRevenue / 100,
      netRevenueLast30Days: netRevenueLast30Days / 100,
      activeSubscriptions: subscriptions.data.length,
      totalCharges: charges.data.length,
      newCustomers: customers.data.length,
      availableBalance:
        balance.available && balance.available.length > 0 ? balance.available[0].amount / 100 : 0,
      pendingBalance:
        balance.pending && balance.pending.length > 0 ? balance.pending[0].amount / 100 : 0,
      currency:
        balance.available && balance.available.length > 0 ? balance.available[0].currency : 'gbp',
      recentCharges: charges.data.slice(0, 10).map(charge => ({
        id: charge.id,
        amount: charge.amount / 100,
        currency: charge.currency,
        status: charge.status,
        created: charge.created,
        description: charge.description,
        customer: charge.customer,
      })),
      subscriptionBreakdown: {
        active: subscriptions.data.filter(s => s.status === 'active').length,
        trialing: subscriptions.data.filter(s => s.status === 'trialing').length,
        past_due: subscriptions.data.filter(s => s.status === 'past_due').length,
      },
    };

    res.json(analytics);
  } catch (error) {
    logger.error('Error fetching Stripe analytics:', error);
    res.status(500).json({
      error: 'Failed to fetch Stripe analytics',
      available: false,
      message: error.message,
    });
  }
});

// ---------- Audit Logs ----------

const AUDIT_FILTER_KEYS = [
  'adminId',
  'adminEmail',
  'action',
  'targetType',
  'targetId',
  'startDate',
  'endDate',
];

/**
 * Lists audit logs, newest first, one page at a time.
 * Query: the filters above, plus page (1-based) and limit (at most 100).
 * Responds { logs, count, total, page, limit }: count is the size of this page, total is
 * everything that matches.
 */
async function listAuditLogs(req, res) {
  const filters = { page: req.query.page, limit: req.query.limit };
  for (const key of AUDIT_FILTER_KEYS) {
    if (req.query[key]) {
      filters[key] = req.query[key];
    }
  }

  const { getAuditLogsPage } = require('../middleware/audit');
  const result = await getAuditLogsPage(filters);
  if (result.failed) {
    return res.status(500).json({ error: 'Failed to load audit logs' });
  }
  return res.json({
    logs: result.logs,
    count: result.logs.length,
    total: result.total,
    page: result.page,
    limit: result.limit,
  });
}

/**
 * GET /api/admin/audit-logs
 * Get audit logs with optional filtering (canonical endpoint)
 */
router.get('/audit-logs', authRequired, roleRequired('admin'), listAuditLogs);

/**
 * GET /api/admin/audit-logs/filters
 * The actions and target types the audit log can be filtered by
 */
router.get('/audit-logs/filters', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    const { getAuditFilterOptions } = require('../middleware/audit');
    res.json(await getAuditFilterOptions());
  } catch (error) {
    logger.error('Error loading audit filter options:', error);
    res.status(500).json({ error: 'Failed to load audit filters' });
  }
});

/**
 * GET /api/admin/audit
 * Get audit logs with optional filtering
 * Backwards compatible endpoint - returns same format as /api/admin/audit-logs
 */
router.get('/audit', authRequired, roleRequired('admin'), listAuditLogs);

// ---------- Marketplace Admin ----------

/**
 * GET /api/admin/marketplace/listings
 * Get all marketplace listings (including pending) for admin moderation
 */
router.get('/marketplace/listings', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    const listings = await dbUnified.read('marketplace_listings');
    const users = await dbUnified.read('users');

    // Enrich listings with user info
    const enrichedListings = listings.map(listing => {
      const user = users.find(u => u.id === listing.userId);
      return {
        ...listing,
        userEmail: user ? user.email : 'Unknown',
        userName: user ? `${user.firstName || ''} ${user.lastName || ''}`.trim() : 'Unknown',
      };
    });

    res.json({ listings: enrichedListings });
  } catch (error) {
    logger.error('Error fetching admin marketplace listings:', error);
    res.status(500).json({ error: 'Failed to fetch listings' });
  }
});

/**
 * POST /api/admin/marketplace/listings/:id/approve
 * Approve or reject a marketplace listing
 */
router.post(
  '/marketplace/listings/:id/approve',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      const { approved } = req.body || {};
      const listings = await dbUnified.read('marketplace_listings');
      const listing = listings.find(l => l.id === req.params.id);

      if (!listing) {
        return res.status(404).json({ error: 'Listing not found' });
      }

      listing.approved = !!approved;
      // A rejected listing leaves the pending queue (the admin page has a Removed filter for it)
      listing.status = approved ? 'active' : 'removed';
      listing.updatedAt = new Date().toISOString();

      await dbUnified.updateOne(
        'marketplace_listings',
        { id: listing.id },
        {
          $set: {
            approved: listing.approved,
            status: listing.status,
            updatedAt: listing.updatedAt,
          },
        }
      );

      // Log audit using auditLog function
      await auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: approved ? 'marketplace_listing_approved' : 'marketplace_listing_rejected',
        targetType: 'marketplace_listing',
        targetId: listing.id,
        details: { listingTitle: listing.title, approved },
        ipAddress: req.ip || req.connection.remoteAddress,
        userAgent: req.get('user-agent'),
      });

      res.json({ ok: true, listing });
    } catch (error) {
      logger.error('Error approving marketplace listing:', error);
      res.status(500).json({ error: 'Failed to approve listing' });
    }
  }
);

/**
 * DELETE /api/admin/marketplace/listings/:id
 * Admin delete marketplace listing with image cleanup
 */
router.delete(
  '/marketplace/listings/:id',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      const listings = await dbUnified.read('marketplace_listings');
      const listing = listings.find(l => l.id === req.params.id);

      if (!listing) {
        return res.status(404).json({ error: 'Listing not found' });
      }

      // Delete associated marketplace images from database
      const deletedImageCount = await photoUpload.deleteMarketplaceImages(req.params.id);

      // Remove listing
      await dbUnified.deleteOne('marketplace_listings', req.params.id);

      // Log audit
      await auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: 'marketplace_listing_deleted',
        targetType: 'marketplace_listing',
        targetId: listing.id,
        details: {
          listingTitle: listing.title,
          deletedImageCount,
        },
        ipAddress: req.ip || req.connection.remoteAddress,
        userAgent: req.get('user-agent'),
      });

      res.json({ ok: true, deletedImageCount });
    } catch (error) {
      logger.error('Error deleting marketplace listing:', error);
      res.status(500).json({ error: 'Failed to delete listing' });
    }
  }
);

// ============================================
// COLLAGE WIDGET ENDPOINTS
// ============================================

/**
 * Configure multer for local collage media storage
 * Stores files in /public/uploads/homepage-collage/
 */
const collageUploadDir = path.join(__dirname, '../public/uploads/homepage-collage');

// Ensure upload directory exists
if (!fs.existsSync(collageUploadDir)) {
  fs.mkdirSync(collageUploadDir, { recursive: true });
}

const collageUpload = multer({
  storage: multer.diskStorage({
    destination: function (req, file, cb) {
      cb(null, collageUploadDir);
    },
    filename: function (req, file, cb) {
      const uniqueSuffix = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}`;
      const ext = path.extname(file.originalname);
      cb(null, `collage-${uniqueSuffix}${ext}`);
    },
  }),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit for videos
  },
  fileFilter: function (req, file, cb) {
    // Allow images and videos
    const allowedTypes = /^(image|video)\//;
    if (!allowedTypes.test(file.mimetype)) {
      cb(new Error('Only image and video files are allowed'));
      return;
    }
    cb(null, true);
  },
});

/**
 * GET /api/admin/homepage/collage-widget
 * Get collage widget configuration
 */
router.get('/homepage/collage-widget', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    const settings = (await dbUnified.read('settings')) || {};
    const collageWidget = settings.collageWidget || {
      enabled: false,
      source: 'pexels',
      mediaTypes: { photos: true, videos: true },
      intervalSeconds: 2.5,
      pexelsQueries: {
        venues: 'wedding venue elegant ballroom',
        catering: 'wedding catering food elegant',
        entertainment: 'live band wedding party',
        photography: 'wedding photography professional',
      },
      pexelsVideoQueries: {
        venues: 'wedding venue video aerial',
        catering: 'catering food preparation video',
        entertainment: 'live band music performance video',
        photography: 'wedding videography cinematic',
      },
      uploadGallery: [],
      fallbackToPexels: true,
      heroVideo: {
        enabled: true,
        autoplay: false,
        muted: true,
        loop: true,
        quality: 'hd',
      },
      videoQuality: {
        preference: 'hd',
        adaptive: true,
        mobileOptimized: true,
      },
      transition: {
        effect: 'fade',
        duration: 1000,
      },
      preloading: {
        enabled: true,
        count: 3,
      },
      mobileOptimizations: {
        slowerTransitions: true,
        disableVideos: false,
        touchControls: true,
      },
      contentFiltering: {
        aspectRatio: 'any',
        orientation: 'any',
        minResolution: 'SD',
      },
      playbackControls: {
        showControls: false,
        pauseOnHover: true,
        fullscreen: false,
      },
    };

    res.json(collageWidget);
  } catch (error) {
    logger.error('Error reading collage widget config:', error);
    res.status(500).json({ error: 'Failed to read collage widget configuration' });
  }
});

/**
 * PUT /api/admin/homepage/collage-widget
 * Update collage widget configuration
 */
router.put(
  '/homepage/collage-widget',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      const {
        enabled,
        source,
        mediaTypes,
        intervalSeconds,
        pexelsQueries,
        pexelsVideoQueries,
        uploadGallery,
        fallbackToPexels,
        heroVideo,
        videoQuality,
        transition,
        preloading,
        mobileOptimizations,
        contentFiltering,
        playbackControls,
      } = req.body;

      // Validation
      if (enabled !== undefined && typeof enabled !== 'boolean') {
        return res.status(400).json({ error: 'enabled must be a boolean' });
      }

      if (source && !['pexels', 'uploads'].includes(source)) {
        return res.status(400).json({ error: 'source must be "pexels" or "uploads"' });
      }

      if (intervalSeconds !== undefined) {
        const interval = Number(intervalSeconds);
        if (isNaN(interval) || interval < 1 || interval > 60) {
          return res.status(400).json({ error: 'intervalSeconds must be between 1 and 60' });
        }
      }

      if (
        transition?.effect &&
        !['fade', 'slide', 'zoom', 'crossfade'].includes(transition.effect)
      ) {
        return res.status(400).json({ error: 'Invalid transition effect' });
      }

      if (preloading?.count !== undefined) {
        const count = Number(preloading.count);
        if (isNaN(count) || count < 0 || count > 5) {
          return res.status(400).json({ error: 'Preloading count must be between 0 and 5' });
        }
      }

      if (videoQuality?.preference && !['hd', 'sd', 'auto'].includes(videoQuality.preference)) {
        return res.status(400).json({ error: 'Invalid video quality preference' });
      }

      // Validate uploadGallery structure if provided
      if (uploadGallery !== undefined) {
        if (!Array.isArray(uploadGallery)) {
          return res.status(400).json({ error: 'uploadGallery must be an array' });
        }
        // Validate all items are non-empty strings
        const invalidItems = uploadGallery.filter(item => typeof item !== 'string' || !item.trim());
        if (invalidItems.length > 0) {
          return res
            .status(400)
            .json({ error: 'All uploadGallery items must be non-empty strings' });
        }
      }

      // Mutual exclusivity check - only validate if source is uploads AND enabled is true
      if (enabled && source === 'uploads' && (!uploadGallery || uploadGallery.length === 0)) {
        return res.status(400).json({
          error: 'Upload gallery cannot be empty when source is "uploads" and widget is enabled',
        });
      }

      const settings = (await dbUnified.read('settings')) || {};
      if (!settings.collageWidget) {
        settings.collageWidget = {};
      }

      // Update only provided fields
      if (enabled !== undefined) {
        settings.collageWidget.enabled = enabled;
      }
      if (source) {
        settings.collageWidget.source = source;
      }
      if (mediaTypes) {
        settings.collageWidget.mediaTypes = mediaTypes;
      }
      if (intervalSeconds !== undefined) {
        settings.collageWidget.intervalSeconds = intervalSeconds;
      }
      if (pexelsQueries) {
        settings.collageWidget.pexelsQueries = pexelsQueries;
      }
      if (pexelsVideoQueries) {
        settings.collageWidget.pexelsVideoQueries = pexelsVideoQueries;
      }
      if (uploadGallery) {
        settings.collageWidget.uploadGallery = uploadGallery;
      }
      if (fallbackToPexels !== undefined) {
        settings.collageWidget.fallbackToPexels = fallbackToPexels;
      }
      if (heroVideo !== undefined) {
        settings.collageWidget.heroVideo = { ...settings.collageWidget.heroVideo, ...heroVideo };
      }
      if (videoQuality !== undefined) {
        settings.collageWidget.videoQuality = {
          ...settings.collageWidget.videoQuality,
          ...videoQuality,
        };
      }
      if (transition !== undefined) {
        settings.collageWidget.transition = { ...settings.collageWidget.transition, ...transition };
      }
      if (preloading !== undefined) {
        settings.collageWidget.preloading = { ...settings.collageWidget.preloading, ...preloading };
      }
      if (mobileOptimizations !== undefined) {
        settings.collageWidget.mobileOptimizations = {
          ...settings.collageWidget.mobileOptimizations,
          ...mobileOptimizations,
        };
      }
      if (contentFiltering !== undefined) {
        settings.collageWidget.contentFiltering = {
          ...settings.collageWidget.contentFiltering,
          ...contentFiltering,
        };
      }
      if (playbackControls !== undefined) {
        settings.collageWidget.playbackControls = {
          ...settings.collageWidget.playbackControls,
          ...playbackControls,
        };
      }

      settings.collageWidget.updatedAt = new Date().toISOString();
      settings.collageWidget.updatedBy = req.user.email;

      // Write and verify to ensure persistence
      const result = await dbUnified.writeAndVerify('settings', settings);

      auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: 'COLLAGE_WIDGET_UPDATED',
        targetType: 'homepage',
        targetId: 'collage-widget',
        details: { enabled, source, mediaTypes },
      });

      // Return verified data from database, not in-memory object
      res.json({
        success: true,
        collageWidget: result.data.collageWidget,
      });
    } catch (error) {
      logger.error('Error updating collage widget config:', error);
      res.status(500).json({ error: 'Failed to update collage widget configuration' });
    }
  }
);

/**
 * GET /api/admin/homepage/collage-media
 * List all uploaded collage media files
 */
router.get('/homepage/collage-media', authRequired, roleRequired('admin'), (req, res) => {
  try {
    if (!fs.existsSync(collageUploadDir)) {
      return res.json({ media: [] });
    }

    const files = fs.readdirSync(collageUploadDir);
    const media = files
      .filter(file => {
        const ext = path.extname(file).toLowerCase();
        return ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.mp4', '.webm', '.mov'].includes(ext);
      })
      .map(file => {
        const filePath = path.join(collageUploadDir, file);
        const stats = fs.statSync(filePath);
        const ext = path.extname(file).toLowerCase();
        const isVideo = ['.mp4', '.webm', '.mov'].includes(ext);

        return {
          filename: file,
          url: `/uploads/homepage-collage/${file}`,
          type: isVideo ? 'video' : 'photo',
          size: stats.size,
          uploadedAt: stats.birthtime.toISOString(),
        };
      })
      .sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt));

    res.json({ media });
  } catch (error) {
    logger.error('Error listing collage media:', error);
    res.status(500).json({ error: 'Failed to list collage media' });
  }
});

/**
 * POST /api/admin/homepage/collage-media
 * Upload new collage media (photo or video)
 */
router.post(
  '/homepage/collage-media',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  collageUpload.array('media', 10), // Allow up to 10 files at once
  (req, res) => {
    try {
      if (!req.files || req.files.length === 0) {
        return res.status(400).json({ error: 'No media files provided' });
      }

      const uploadedMedia = req.files.map(file => {
        const ext = path.extname(file.filename).toLowerCase();
        const isVideo = ['.mp4', '.webm', '.mov'].includes(ext);

        return {
          filename: file.filename,
          url: `/uploads/homepage-collage/${file.filename}`,
          type: isVideo ? 'video' : 'photo',
          size: file.size,
          uploadedAt: new Date().toISOString(),
        };
      });

      auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: 'COLLAGE_MEDIA_UPLOADED',
        targetType: 'homepage',
        targetId: 'collage-media',
        details: { count: uploadedMedia.length, files: uploadedMedia.map(m => m.filename) },
      });

      res.json({
        success: true,
        media: uploadedMedia,
      });
    } catch (error) {
      logger.error('Error uploading collage media:', error);
      res.status(500).json({ error: 'Failed to upload collage media' });
    }
  }
);

/**
 * DELETE /api/admin/homepage/collage-media/:filename
 * Delete a collage media file
 */
router.delete(
  '/homepage/collage-media/:filename',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      const { filename } = req.params;

      // Security: prevent directory traversal
      if (filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
        return res.status(400).json({ error: 'Invalid filename' });
      }

      const filePath = path.join(collageUploadDir, filename);

      if (!fs.existsSync(filePath)) {
        return res.status(404).json({ error: 'File not found' });
      }

      // Use async file deletion
      await fs.promises.unlink(filePath);

      // Update settings to remove from uploadGallery if present
      const settings = (await dbUnified.read('settings')) || {};
      if (settings.collageWidget && settings.collageWidget.uploadGallery) {
        const fileUrl = `/uploads/homepage-collage/${filename}`;
        // Filter by comparing URLs without query parameters to handle cache busting
        settings.collageWidget.uploadGallery = settings.collageWidget.uploadGallery.filter(url => {
          const urlWithoutParams = url.split('?')[0];
          return urlWithoutParams !== fileUrl;
        });
        settings.collageWidget.updatedAt = new Date().toISOString();
        settings.collageWidget.updatedBy = req.user.email;
        await dbUnified.writeAndVerify('settings', settings);
      }

      auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: 'COLLAGE_MEDIA_DELETED',
        targetType: 'homepage',
        targetId: 'collage-media',
        details: { filename },
      });

      res.json({
        success: true,
        message: 'Media file deleted successfully',
      });
    } catch (error) {
      logger.error('Error deleting collage media:', error);
      res.status(500).json({ error: 'Failed to delete collage media' });
    }
  }
);

/**

/**
 * GET /api/maintenance/message (PUBLIC - no auth required)
 * Get maintenance mode message for display on maintenance page
 * This is intentionally not under /api/admin to avoid auth requirement
 */
router.get('/maintenance/message', async (req, res) => {
  try {
    const settings = (await dbUnified.read('settings')) || {};
    const maintenance = settings.maintenance || {
      enabled: false,
      message: "We're performing scheduled maintenance. We'll be back soon!",
    };

    // Only return the message and enabled status, not admin details
    res.json({
      enabled: maintenance.enabled,
      message: maintenance.message,
    });
  } catch (error) {
    logger.error('Error reading maintenance message:', error);
    // Return default message on error
    res.json({
      enabled: false,
      message: "We're performing scheduled maintenance. We'll be back soon!",
    });
  }
});

/**
 * GET /api/public/pexels-collage
 * Public endpoint to fetch Pexels images for homepage collage
 * Uses Pexels API when configured, falls back to curated fallback URLs when API unavailable
 */
router.get('/public/pexels-collage', async (req, res) => {
  try {
    // Check if Pexels collage is enabled via new collageWidget configuration
    const settings = (await dbUnified.read('settings')) || {};
    const collageWidget = settings.collageWidget || {};

    // Check both new collageWidget format and legacy pexelsCollage feature flag for backward compatibility
    const isEnabled = collageWidget.enabled === true || settings.features?.pexelsCollage === true;
    const source = collageWidget.source || 'pexels';

    // Debug logging to help diagnose configuration issues
    if (isCollageDebugEnabled()) {
      logger.info('[Pexels Collage Endpoint] Configuration check:', {
        isEnabled,
        collageWidgetEnabled: collageWidget.enabled,
        legacyPexelsEnabled: settings.features?.pexelsCollage,
        source,
        category: req.query.category,
        photos: req.query.photos,
        videos: req.query.videos,
      });
    }

    if (!isEnabled) {
      return res.status(404).json({
        error: 'Pexels collage feature is not enabled',
        errorType: 'feature_disabled',
      });
    }

    // If source is not 'pexels' (and not empty/undefined), return an error (uploads source should use upload gallery)
    if (source && source !== 'pexels') {
      return res.status(400).json({
        error: 'This endpoint only supports Pexels source',
        errorType: 'invalid_source',
        message: 'Configure collage widget to use Pexels source or use upload gallery',
      });
    }

    const { category, photos = 'true', videos = 'true' } = req.query;

    if (!category) {
      return res.status(400).json({
        error: 'Category parameter required',
        errorType: 'validation',
      });
    }

    const validCategories = ['venues', 'catering', 'entertainment', 'photography'];
    if (!validCategories.includes(category)) {
      return res.status(400).json({
        error: `Invalid category. Must be one of: ${validCategories.join(', ')}`,
        errorType: 'validation',
        validCategories,
      });
    }

    // Use new collageWidget.pexelsQueries, fallback to legacy pexelsCollageSettings for backward compatibility
    const pexelsQueries = collageWidget.pexelsQueries ||
      settings.pexelsCollageSettings?.queries || {
        venues: 'wedding venue elegant ballroom',
        catering: 'wedding catering food elegant',
        entertainment: 'live band wedding party',
        photography: 'wedding photography professional',
      };

    // Get video queries if videos are enabled
    const pexelsVideoQueries = collageWidget.pexelsVideoQueries || {
      venues: 'wedding venue video aerial',
      catering: 'catering food preparation video',
      entertainment: 'live band music performance video',
      photography: 'wedding videography cinematic',
    };

    // Support legacy pexelsCollageSettings for collection IDs if configured
    const pexelsCollageSettings = settings.pexelsCollageSettings || {};

    // Import Pexels service
    const { getPexelsService } = require('../utils/pexels-service');
    const pexels = getPexelsService();

    // Determine if we should fetch photos and/or videos
    const shouldFetchPhotos = photos === 'true';
    const shouldFetchVideos = videos === 'true';

    // Try to use Pexels API first
    if (pexels.isConfigured()) {
      try {
        // Check if collection ID is configured for this category or globally
        const collectionId =
          pexelsCollageSettings.collectionIds?.[category] || pexelsCollageSettings.collectionId;

        if (collectionId) {
          // Use collection-based fetching
          logger.info(`📚 Fetching media from collection ${collectionId} for ${category}`);
          const results = await pexels.getCollectionMedia(collectionId, 8, 1, 'all');

          // Filter based on media type settings
          let media = results.media;
          if (!shouldFetchPhotos) {
            media = media.filter(item => item.type !== 'Photo');
          }
          if (!shouldFetchVideos) {
            media = media.filter(item => item.type !== 'Video');
          }

          if (media.length === 0) {
            logger.warn(`⚠️  No media found in collection ${collectionId}, falling back to search`);
            // Fall through to search-based approach
          } else {
            return res.json({
              success: true,
              category,
              collectionId,
              photos: media.filter(item => item.type === 'Photo'),
              videos: media.filter(item => item.type === 'Video'),
              usingFallback: false,
              source: 'collection',
            });
          }
        }

        // Use query-based searching (default behavior or fallback from empty collection)
        const fetchPromises = [];

        if (shouldFetchPhotos) {
          const photoQuery = pexelsQueries[category] || category;
          logger.info(`🔍 Searching photos with query: "${photoQuery}" for ${category}`);
          fetchPromises.push(
            pexels.searchPhotos(photoQuery, 4, 1).then(results => ({
              type: 'photos',
              items: results.photos,
            }))
          );
        }

        if (shouldFetchVideos) {
          const videoQuery = pexelsVideoQueries[category] || category;
          logger.info(`🎥 Searching videos with query: "${videoQuery}" for ${category}`);
          fetchPromises.push(
            pexels.searchVideos(videoQuery, 4, 1).then(results => ({
              type: 'videos',
              items: results.videos
                .map(video => {
                  // Smallest rendition that is still big enough for a collage tile.
                  // Taking the first `hd` file shipped 5-9 MB of video per tile.
                  const videoFile = pickVideoFile(video.videoFiles || [], {
                    minWidth: COLLAGE_TILE_MIN_WIDTH,
                  });

                  // Add validation before using
                  if (!videoFile || !videoFile.link) {
                    if (isCollageDebugEnabled()) {
                      logger.warn(
                        `[Pexels Collage] No valid video file found for video ${video.id}`
                      );
                    }
                    return null; // Filter out invalid videos
                  }

                  return {
                    type: 'video',
                    id: video.id,
                    url: video.url,
                    src: {
                      large: videoFile.link,
                      original: videoFile.link,
                    },
                    thumbnail: video.image,
                    videographer: video.user?.name || 'Pexels',
                    videographer_url: video.user?.url || 'https://www.pexels.com',
                    duration: video.duration,
                    width: video.width,
                    height: video.height,
                  };
                })
                .filter(v => v !== null), // Filter out null values
            }))
          );
        }

        const results = await Promise.all(fetchPromises);

        // Separate photos and videos
        const photosResult = results.find(r => r.type === 'photos');
        const videosResult = results.find(r => r.type === 'videos');

        return res.json({
          success: true,
          category,
          photos: photosResult?.items || [],
          videos: videosResult?.items || [],
          usingFallback: false,
          source: 'search',
        });
      } catch (apiError) {
        logger.warn(
          `⚠️  Pexels API failed for ${logSafe(category)} (${logSafe(apiError.type || 'unknown')}): ${logSafe(apiError.message)}`
        );
        logger.warn('💡 Falling back to curated URLs');
        // Fall through to fallback logic below
      }
    } else {
      logger.info('ℹ️  Pexels API not configured, using fallback URLs');
    }

    // If API not configured or failed, use fallback URLs from config
    const {
      getRandomFallbackPhotos,
      getRandomFallbackVideos,
    } = require('../config/pexels-fallback');

    let fallbackPhotos = [];
    let fallbackVideos = [];

    if (shouldFetchPhotos) {
      const rawPhotos = getRandomFallbackPhotos(4);
      // Convert fallback photo format to match Pexels API format
      fallbackPhotos = rawPhotos.map(photo => ({
        id: photo.id,
        url: photo.url,
        photographer: photo.photographer,
        photographer_url: photo.photographer_url || 'https://www.pexels.com',
        src: {
          original: photo.src.original,
          large: photo.src.large,
          medium: photo.src.medium,
          small: photo.src.small,
        },
        alt: photo.alt,
      }));
    }

    if (shouldFetchVideos) {
      const rawVideos = getRandomFallbackVideos(4);
      // Convert fallback video format to match expected format
      fallbackVideos = rawVideos.map(video => {
        const videoFile = video.videoFiles?.[0];
        return {
          type: 'video',
          id: video.id,
          url: video.url,
          src: {
            large: videoFile?.link || '',
            original: videoFile?.link || '',
          },
          thumbnail: video.image,
          videographer: 'Pexels',
          videographer_url: 'https://www.pexels.com',
          duration: video.duration,
          width: videoFile?.width || 1920,
          height: videoFile?.height || 1080,
        };
      });
    }

    res.json({
      success: true,
      category,
      photos: fallbackPhotos,
      videos: fallbackVideos,
      usingFallback: true,
      source: 'fallback',
      message: 'Using curated fallback media from Pexels collection',
    });
  } catch (error) {
    logger.error('❌ Error fetching Pexels collage images:', error);
    logger.error('🔖 Error type:', error.type || 'unknown');

    // Return appropriate status code based on error type
    const statusCode = error.statusCode || 500;

    res.status(statusCode).json({
      error: 'Failed to fetch Pexels images',
      message: error.userFriendlyMessage || error.message,
      errorType: error.type || 'unknown',
      details: process.env.NODE_ENV !== 'production' ? error.message : undefined,
    });
  }
});

/**
 * GET /api/admin/public/pexels-video
 * Public endpoint to fetch Pexels videos for homepage hero section
 * Uses Pexels API when configured, falls back to curated fallback URLs when API unavailable
 */
router.get('/public/pexels-video', async (req, res) => {
  try {
    // Check if Pexels collage is enabled via collageWidget configuration
    const settings = (await dbUnified.read('settings')) || {};
    const collageWidget = settings.collageWidget || {};

    // Check both new collageWidget format and legacy pexelsCollage feature flag for backward compatibility
    const isEnabled = collageWidget.enabled === true || settings.features?.pexelsCollage === true;
    const source = collageWidget.source || 'pexels';

    // Debug logging
    if (isCollageDebugEnabled()) {
      logger.info('[Pexels Video Endpoint] Configuration check:', {
        isEnabled,
        collageWidgetEnabled: collageWidget.enabled,
        legacyPexelsEnabled: settings.features?.pexelsCollage,
        source,
        query: req.query.query,
        mediaTypesVideos: collageWidget.mediaTypes?.videos,
      });
    }

    if (!isEnabled) {
      return res.status(404).json({
        error: 'Pexels collage feature is not enabled',
        errorType: 'feature_disabled',
      });
    }

    // Check if videos are enabled in mediaTypes - default to true if not explicitly disabled
    const videosEnabled = collageWidget.mediaTypes?.videos !== false;
    if (!videosEnabled) {
      return res.status(400).json({
        error: 'Videos are not enabled in collage widget settings',
        errorType: 'videos_disabled',
      });
    }

    // If source is not 'pexels', return an error
    if (source && source !== 'pexels') {
      return res.status(400).json({
        error: 'This endpoint only supports Pexels source',
        errorType: 'invalid_source',
        message: 'Configure collage widget to use Pexels source',
      });
    }

    const { query } = req.query;

    if (!query) {
      return res.status(400).json({
        error: 'Query parameter required',
        errorType: 'validation',
      });
    }

    // Import Pexels service
    const { getPexelsService } = require('../utils/pexels-service');
    const pexels = getPexelsService();

    // Try to use Pexels API first
    if (pexels.isConfigured()) {
      try {
        if (isCollageDebugEnabled()) {
          logger.info(`🎥 Searching videos with query: "${logSafe(query)}"`);
        }

        const results = await pexels.searchVideos(query, 5, 1);

        if (results.videos && results.videos.length > 0) {
          // Transform to expected frontend format
          const videos = results.videos.map(video => ({
            id: video.id,
            url: video.url,
            image: video.image,
            duration: video.duration,
            user: {
              name: video.user?.name || 'Pexels',
              url: video.user?.url || 'https://www.pexels.com',
            },
            video_files: (video.videoFiles || []).map(file => ({
              id: file.id,
              quality: file.quality,
              file_type: file.fileType,
              width: file.width,
              height: file.height,
              link: file.link,
            })),
          }));

          return res.json({
            success: true,
            videos,
            query,
            usingFallback: false,
            source: 'pexels-api',
          });
        }

        // If no videos found, fall through to fallback
        logger.warn(`⚠️  No videos found for query "${logSafe(query)}", using fallback`);
      } catch (apiError) {
        logger.warn(
          `⚠️  Pexels API failed for video query "${logSafe(query)}" (${logSafe(apiError.type || 'unknown')}): ${logSafe(apiError.message)}`
        );
        logger.warn('💡 Falling back to curated video URLs');
        // Fall through to fallback logic below
      }
    } else {
      logger.info('ℹ️  Pexels API not configured, using fallback video URLs');
    }

    // If API not configured or failed, use fallback URLs from config
    const { getRandomFallbackVideos } = require('../config/pexels-fallback');

    const fallbackVideos = getRandomFallbackVideos(5);

    // Transform fallback videos to match expected frontend format
    const videos = fallbackVideos.map(video => {
      const videoFile = video.videoFiles?.[0];
      return {
        id: video.id,
        url: video.url,
        image: video.image,
        duration: video.duration,
        user: {
          name: 'Pexels',
          url: 'https://www.pexels.com',
        },
        video_files: [
          {
            quality: videoFile?.quality || 'hd',
            file_type: 'video/mp4',
            width: videoFile?.width || 1920,
            height: videoFile?.height || 1080,
            link: videoFile?.link || '',
          },
        ],
      };
    });

    res.json({
      success: true,
      videos,
      query,
      usingFallback: true,
      source: 'fallback',
      message: 'Using curated fallback videos from Pexels collection',
    });
  } catch (error) {
    logger.error('❌ Error fetching Pexels videos:', error);
    logger.error('🔖 Error type:', error.type || 'unknown');

    // Return appropriate status code based on error type
    const statusCode = error.statusCode || 500;

    res.status(statusCode).json({
      error: 'Failed to fetch Pexels videos',
      message: error.userFriendlyMessage || error.message,
      errorType: error.type || 'unknown',
      details: process.env.NODE_ENV !== 'production' ? error.message : undefined,
    });
  }
});

/**
 * PUT /api/admin/content-config
 * Retained for older admin clients; policy metadata is version-controlled.
 */
router.put('/content-config', csrfProtection, authRequired, roleRequired('admin'), (_req, res) => {
  // Dates are editorial facts committed with the wording. Mutating source
  // files at runtime is unreliable in deployed images and can falsely imply
  // that an unchanged policy was updated.
  return res.status(409).json({
    success: false,
    error: 'Policy dates require a reviewed code change',
    message:
      'Update config/policyMetadata.js in the same pull request as the reviewed policy wording. Runtime date changes are disabled.',
  });
});

/**
 * One quoted CSV cell. A value a spreadsheet would read as a formula (starting = + - @) gets a
 * leading apostrophe so opening the export cannot run it.
 * @param {*} value - Cell value
 * @returns {string} Quoted cell
 */
function csvCell(value) {
  const text = String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * GET /api/admin/audit/export
 * Export audit logs with optional filtering
 * Query params: format (csv|json), startDate, endDate (inclusive), action, targetType
 */
router.get('/audit/export', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    const { format = 'json', startDate, endDate, action, targetType } = req.query;

    if (!['csv', 'json'].includes(format)) {
      return res.status(400).json({ error: 'Invalid format. Use csv or json' });
    }

    // Same filters, same day-inclusive dates and same ordering as the Audit Log screen, so the
    // file holds what the admin was looking at
    const { filterAuditLogs } = require('../middleware/audit');
    const logs = filterAuditLogs(await dbUnified.read('audit_logs'), {
      startDate,
      endDate,
      action,
      targetType,
    });

    // Audit the export action
    await auditLog({
      adminId: req.user.id,
      adminEmail: req.user.email,
      action: 'AUDIT_LOG_EXPORT',
      targetType: 'audit_log',
      targetId: 'export',
      details: { format, startDate, endDate, action, targetType, count: logs.length },
    });

    if (format === 'csv') {
      // Generate CSV
      const headers = [
        'Timestamp',
        'Admin Email',
        'Action',
        'Target Type',
        'Target ID',
        'Details',
        'IP Address',
      ];
      const rows = logs.map(log => [
        log.timestamp || log.createdAt,
        log.adminEmail || '',
        log.action || '',
        log.targetType || '',
        log.targetId || '',
        JSON.stringify(log.details || {}),
        log.ipAddress || '',
      ]);

      const csvContent = [
        headers.join(','),
        ...rows.map(row => row.map(cell => csvCell(cell)).join(',')),
      ].join('\n');

      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="audit-logs-${Date.now()}.csv"`);
      res.send(csvContent);
    } else {
      // JSON format
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="audit-logs-${Date.now()}.json"`);
      res.json({ logs, count: logs.length, exportedAt: new Date().toISOString() });
    }
  } catch (error) {
    logger.error('Error exporting audit logs:', error);
    res.status(500).json({
      error: 'Failed to export audit logs',
      details: process.env.NODE_ENV !== 'production' ? error.message : undefined,
    });
  }
});

/**
 * POST /api/admin/backup/create
 * Create a full database backup
 */
router.post(
  '/backup/create',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  writeLimiter,
  async (req, res) => {
    try {
      const backupsDir = path.join(__dirname, '..', 'backups');

      // Ensure backups directory exists
      if (!fs.existsSync(backupsDir)) {
        fs.mkdirSync(backupsDir, { recursive: true });
      }

      // Read all collections
      const collections = [
        'users',
        'suppliers',
        'packages',
        'categories',
        'plans',
        'notes',
        'messages',
        'threads',
        'events',
        'reviews',
        'reports',
        'audit_logs',
        'search_history',
        'photos',
        'payments',
        'settings',
        'badges',
        'marketplace_listings',
        'tickets',
        'newsletterSubscribers',
        'savedItems',
      ];

      const backup = {
        createdAt: new Date().toISOString(),
        createdBy: req.user.email,
        version: '1.0',
        data: {},
      };

      // Read all collections
      for (const collection of collections) {
        try {
          backup.data[collection] = await dbUnified.read(collection);
        } catch (error) {
          logger.warn(`Warning: Could not backup collection ${collection}:`, error.message);
          backup.data[collection] = [];
        }
      }

      // Save backup with timestamp
      const timestamp = new Date().toISOString().replace(/:/g, '-').replace(/\..+/, '');
      const filename = `backup-${timestamp}.json`;
      const filepath = path.join(backupsDir, filename);

      fs.writeFileSync(filepath, JSON.stringify(backup, null, 2), 'utf8');

      // Audit log
      await auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: 'BACKUP_CREATED',
        targetType: 'backup',
        targetId: filename,
        details: { collections: collections.length, filename },
      });

      res.json({
        success: true,
        message: 'Backup created successfully',
        filename,
        size: fs.statSync(filepath).size,
        createdAt: backup.createdAt,
      });
    } catch (error) {
      logger.error('Error creating backup:', error);
      res.status(500).json({
        error: 'Failed to create backup',
        details: process.env.NODE_ENV !== 'production' ? error.message : undefined,
      });
    }
  }
);

/**
 * GET /api/admin/backup/list
 * List all available backups
 */
router.get('/backup/list', authRequired, roleRequired('admin'), writeLimiter, (req, res) => {
  try {
    const backupsDir = path.join(__dirname, '..', 'backups');

    if (!fs.existsSync(backupsDir)) {
      return res.json({ backups: [] });
    }

    const files = fs
      .readdirSync(backupsDir)
      .filter(f => f.endsWith('.json') && f.startsWith('backup-'))
      .map(filename => {
        const filepath = path.join(backupsDir, filename);
        const stats = fs.statSync(filepath);
        return {
          filename,
          size: stats.size,
          createdAt: stats.mtime.toISOString(),
        };
      })
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    res.json({ backups: files });
  } catch (error) {
    logger.error('Error listing backups:', error);
    res.status(500).json({
      error: 'Failed to list backups',
      details: process.env.NODE_ENV !== 'production' ? error.message : undefined,
    });
  }
});

/**
 * POST /api/admin/backup/restore
 * Restore database from backup
 * Body: { filename }
 */
router.post(
  '/backup/restore',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  writeLimiter,
  async (req, res) => {
    try {
      const { filename } = req.body;

      if (!filename) {
        return res.status(400).json({ error: 'Filename is required' });
      }

      // Security: only accept filenames this endpoint itself would have
      // generated (backup-<timestamp>.json) — rejects path traversal
      // (e.g. "../../.env") and any other attempt to read arbitrary files.
      if (typeof filename !== 'string' || !/^backup-[\w-]+\.json$/.test(filename)) {
        return res.status(400).json({ error: 'Invalid filename' });
      }

      const backupsDir = path.join(__dirname, '..', 'backups');
      const filepath = resolveInside(backupsDir, filename);
      if (!filepath) {
        return res.status(400).json({ error: 'Invalid filename' });
      }

      if (!fs.existsSync(filepath)) {
        return res.status(404).json({ error: 'Backup file not found' });
      }

      // Read backup file
      const backupData = JSON.parse(fs.readFileSync(filepath, 'utf8'));

      if (!backupData.data || typeof backupData.data !== 'object') {
        return res.status(400).json({ error: 'Invalid backup file format' });
      }

      // Restore all collections
      let restoredCount = 0;
      for (const [collection, data] of Object.entries(backupData.data)) {
        try {
          await dbUnified.write(collection, data);
          restoredCount++;
        } catch (error) {
          logger.warn(`Warning: Could not restore collection ${collection}:`, error.message);
        }
      }

      // Audit log
      await auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: 'BACKUP_RESTORED',
        targetType: 'backup',
        targetId: filename,
        details: { filename, collectionsRestored: restoredCount },
      });

      res.json({
        success: true,
        message: 'Backup restored successfully',
        collectionsRestored: restoredCount,
        backupDate: backupData.createdAt,
      });
    } catch (error) {
      logger.error('Error restoring backup:', error);
      res.status(500).json({
        error: 'Failed to restore backup',
        details: process.env.NODE_ENV !== 'production' ? error.message : undefined,
      });
    }
  }
);

/**
 * POST /api/admin/packages/:id/duplicate
 * Duplicate a package with (Copy) suffix
 */
router.post(
  '/packages/:id/duplicate',
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      const { id } = req.params;

      const packages = await dbUnified.read('packages');
      const originalPkg = packages.find(p => p.id === id);

      if (!originalPkg) {
        return res.status(404).json({ error: 'Package not found' });
      }

      // Create duplicate with new ID
      const now = new Date().toISOString();
      const duplicatePkg = {
        ...originalPkg,
        id: uid('pkg'),
        title: `${originalPkg.title} (Copy)`,
        slug: `${originalPkg.slug}-copy-${Date.now()}`,
        approved: false,
        featured: false,
        createdAt: now,
        updatedAt: now,
        duplicatedFrom: originalPkg.id,
        duplicatedAt: now,
        duplicatedBy: req.user.id,
      };

      // Remove version history from duplicate
      delete duplicatePkg.versionHistory;

      const adminDupPkgInserted = await dbUnified.insertOne('packages', duplicatePkg);
      if (!adminDupPkgInserted) {
        logger.error('[ADMIN] dup package insertOne failed');
      }

      // Audit log
      await auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: 'PACKAGE_DUPLICATED',
        targetType: 'package',
        targetId: duplicatePkg.id,
        details: { originalId: originalPkg.id, newId: duplicatePkg.id, title: duplicatePkg.title },
      });

      res.status(201).json({
        success: true,
        message: 'Package duplicated successfully',
        package: duplicatePkg,
      });
    } catch (error) {
      logger.error('Error duplicating package:', error);
      res.status(500).json({
        error: 'Failed to duplicate package',
        details: process.env.NODE_ENV !== 'production' ? error.message : undefined,
      });
    }
  }
);

/**
 * GET /api/admin/pexels/test
 * Test Pexels API configuration
 */
router.get('/pexels/test', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    const apiKey = process.env.PEXELS_API_KEY;

    if (!apiKey) {
      return res.status(400).json({
        success: false,
        error: 'Pexels API key not configured',
        message: 'Please set PEXELS_API_KEY environment variable',
      });
    }

    // Test API by fetching sample images (using Node.js 18+ built-in fetch)
    const response = await fetch('https://api.pexels.com/v1/search?query=event&per_page=5', {
      headers: {
        Authorization: apiKey,
      },
    });

    if (!response.ok) {
      return res.status(response.status).json({
        success: false,
        error: 'Pexels API request failed',
        status: response.status,
        message: response.statusText,
      });
    }

    const data = await response.json();

    res.json({
      success: true,
      message: 'Pexels API is working correctly',
      apiKey: `${apiKey.substring(0, 10)}...`,
      sampleImages: data.photos
        ? data.photos.slice(0, 3).map(p => ({
            id: p.id,
            url: p.src.medium,
            photographer: p.photographer,
          }))
        : [],
      totalResults: data.total_results || 0,
    });
  } catch (error) {
    logger.error('Error testing Pexels API:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to test Pexels API',
      details: process.env.NODE_ENV !== 'production' ? error.message : undefined,
    });
  }
});

/**

/**
 * GET /api/admin/analytics/competitors (P3-17: Competitor Analysis)
 * Get competitor analysis dashboard data
 */
router.get('/analytics/competitors', authRequired, roleRequired('admin'), (req, res) => {
  try {
    // Define key competitors
    const competitors = [
      {
        name: 'Bridebook',
        url: 'bridebook.co.uk',
        description: 'Leading UK wedding planning platform',
      },
      {
        name: 'Hitched',
        url: 'hitched.co.uk',
        description: 'Wedding venue and supplier directory',
      },
      {
        name: 'WeddingWire',
        url: 'weddingwire.co.uk',
        description: 'International wedding marketplace',
      },
    ];

    // Basic competitor feature analysis
    const analysis = competitors.map(competitor => ({
      name: competitor.name,
      url: competitor.url,
      description: competitor.description,
      features: {
        marketplace: true,
        planning_tools: competitor.name === 'Bridebook',
        guest_management: true,
        supplier_directory: true,
        budget_tracker: competitor.name === 'Bridebook',
        seating_planner: competitor.name === 'Bridebook' || competitor.name === 'Hitched',
      },
      pricing: {
        free_tier: true,
        supplier_pricing: 'Subscription-based',
        customer_pricing: 'Free',
      },
      userExperience: {
        mobile_app: competitor.name === 'Bridebook' || competitor.name === 'WeddingWire',
        modern_design: true,
        easy_navigation: true,
      },
      marketPosition: {
        primary_market: 'UK',
        focus: competitor.name === 'Bridebook' ? 'Planning tools' : 'Supplier directory',
      },
    }));

    res.json({
      success: true,
      competitors: analysis,
      lastUpdated: new Date().toISOString(),
    });
  } catch (error) {
    logger.error('Error analyzing competitors:', error);
    res.status(500).json({
      error: 'Failed to analyze competitors',
      details: process.env.NODE_ENV !== 'production' ? error.message : undefined,
    });
  }
});

/**
 * GET /api/admin/users/segments (P3-31: User Segmentation)
 * Get user segmentation for marketing and analytics
 */

// ---------- Content Date Management Routes ----------

/**
 * GET /api/admin/content-dates
 * Get current date configuration and git-based dates
 */
router.get('/content-dates', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    // Get date service from app.locals (injected by server.js)
    const dateService = req.app.locals.dateService;

    if (!dateService) {
      return res.status(503).json({
        error: 'Date management service not available',
        message: 'The date management service is not initialized',
      });
    }

    // Get current config
    const { getConfig } = require('../config/content-config.js');
    const config = getConfig();
    const reviewSettings = await require('../services/contentReviewTask.service').getSettings();

    // Get change detection info
    const changeCheck = await dateService.hasLegalContentChanged();

    // Get service status
    const status = dateService.getStatus();
    const { getPublicPolicyMetadata } = require('../config/policyMetadata');

    res.json({
      success: true,
      config: { ...config.dates, autoUpdateEnabled: reviewSettings.enabled },
      policies: getPublicPolicyMetadata(),
      changeCheck,
      status,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    logger.error('Error getting content dates:', error);
    res.status(500).json({
      error: 'Failed to get content dates',
      message: error.message,
    });
  }
});

/**
 * POST /api/admin/content-dates
 * Retained for older admin clients; policy metadata is version-controlled.
 */
router.post(
  '/content-dates',
  writeLimiter,
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  (_req, res) => {
    return res.status(409).json({
      success: false,
      error: 'Policy dates require a reviewed code change',
      message:
        'Update config/policyMetadata.js in the same pull request as the reviewed policy wording. Runtime date changes are disabled.',
    });
  }
);

/**
 * GET /api/admin/content-dates/articles
 * Get all article dates from git history
 */
router.get('/content-dates/articles', authRequired, roleRequired('admin'), async (req, res) => {
  try {
    const dateService = req.app.locals.dateService;

    if (!dateService) {
      return res.status(503).json({
        error: 'Date management service not available',
      });
    }

    const articles = await dateService.getArticleDates();

    res.json({
      success: true,
      articles,
      count: articles.length,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    logger.error('Error getting article dates:', error);
    res.status(500).json({
      error: 'Failed to get article dates',
      message: error.message,
    });
  }
});

/**
 * POST /api/admin/content-dates/schedule
 * Enable/disable automated monthly policy review reminders
 */
router.post(
  '/content-dates/schedule',
  writeLimiter,
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      const dateService = req.app.locals.dateService;

      if (!dateService) {
        return res.status(503).json({
          error: 'Date management service not available',
        });
      }

      const { enabled } = req.body;

      if (typeof enabled !== 'boolean') {
        return res.status(400).json({
          error: 'Invalid parameter',
          message: 'enabled must be a boolean',
        });
      }

      await require('../services/contentReviewTask.service').updateSettings({ enabled }, req.user);

      // Restart or stop scheduler based on enabled state
      let scheduleResult;
      if (enabled) {
        scheduleResult = dateService.scheduleMonthlyUpdate();
      } else {
        scheduleResult = dateService.cancelScheduledUpdate();
      }

      // Create audit log
      auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: enabled ? 'ENABLE_POLICY_REVIEW_REMINDERS' : 'DISABLE_POLICY_REVIEW_REMINDERS',
        targetType: 'content_dates',
        targetId: 'automation',
        details: { enabled },
      });

      res.json({
        success: true,
        message: `Policy review reminders ${enabled ? 'enabled' : 'disabled'} successfully`,
        enabled,
        schedule: scheduleResult,
      });
    } catch (error) {
      logger.error('Error updating schedule:', error);
      res.status(500).json({
        error: 'Failed to update schedule',
        message: error.message,
      });
    }
  }
);

/**
 * GET /api/admin/content-dates/health
 * Issue 3 Fix: Health check endpoint for date automation system
 */
router.get(
  '/content-dates/health',
  apiLimiter,
  authRequired,
  roleRequired('admin'),
  async (req, res) => {
    try {
      const dateService = req.app.locals.dateService;
      const fs = require('fs').promises; // skipcq: JS-0123 - narrow local re-require, unrelated to the module-level import
      const path = require('path'); // skipcq: JS-0123 - narrow local re-require, unrelated to the module-level import

      if (!dateService) {
        return res.status(503).json({
          success: false,
          error: 'Date management service not available',
        });
      }

      // Get service config and status
      const { getConfig } = require('../config/content-config');
      const config = getConfig();
      const reviewSettings = await require('../services/contentReviewTask.service').getSettings();
      const changeCheck = await dateService.hasLegalContentChanged();

      // Test if config file is writable
      let configWritable = false;
      try {
        const configPath = path.join(__dirname, '../config/content-config.js');
        await fs.access(configPath, fs.constants.W_OK);
        configWritable = true;
      } catch {
        configWritable = false;
      }

      res.json({
        success: true,
        health: {
          serviceLoaded: !!dateService,
          autoUpdateEnabled: reviewSettings.enabled,
          lastAutoCheck: config.dates.lastAutoCheck,
          lastManualUpdate: config.dates.lastManualUpdate,
          gitAvailable: changeCheck.evidenceAvailable !== false,
          contentUpToDate: changeCheck.evidenceAvailable === false ? null : !changeCheck.changed,
          configWritable: configWritable,
          currentDates: {
            legalLastUpdated: config.dates.legalLastUpdated,
            legalEffectiveDate: config.dates.legalEffectiveDate,
            currentYear: config.dates.currentYear,
          },
        },
      });
    } catch (error) {
      logger.error('Error checking health:', error);
      res.status(500).json({
        success: false,
        error: error.message,
      });
    }
  }
);

/**
 * POST /api/admin/content-dates/check-now
 * Manually trigger a date check (without waiting for scheduled time)
 */
router.post(
  '/content-dates/check-now',
  writeLimiter,
  authRequired,
  roleRequired('admin'),
  csrfProtection,
  async (req, res) => {
    try {
      const dateService = req.app.locals.dateService;

      if (!dateService) {
        return res.status(503).json({
          error: 'Date management service not available',
        });
      }

      const result = await dateService.performMonthlyCheck({
        trigger: 'manual',
        userId: req.user.id || req.user.email,
      });

      // Create audit log
      auditLog({
        adminId: req.user.id,
        adminEmail: req.user.email,
        action: 'MANUAL_DATE_CHECK',
        targetType: 'content_dates',
        targetId: 'check',
        details: result,
      });

      res.json({
        success: true,
        message: result.changed
          ? 'Review check completed; policy review is required and public dates were not changed'
          : 'Review check completed; no policy source files changed after review',
        result,
      });
    } catch (error) {
      logger.error('Error performing date check:', error);
      res.status(500).json({
        error: 'Failed to perform date check',
        message: error.message,
      });
    }
  }
);

/**
 * GET /api/admin/search
 * Cross-entity admin search
 * Query params: q (required), types (comma-separated: users,suppliers,packages,tickets,reports),
 * limit (per category, default 10, max 100), offset
 * Responds { query, results, totals } where totals is the full match count per category
 */
router.get('/search', authRequired, roleRequired('admin'), async (req, res) => {
  const { q, types } = req.query;
  // 10 a category by default; "Show more" asks again with an offset. At most 100 (the API cap).
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
  const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
  if (!q || q.trim().length < 2) {
    return res.status(400).json({ error: 'Search query must be at least 2 characters' });
  }
  const term = q.trim().toLowerCase();
  const searchTypes = types
    ? types.split(',').map(t => t.trim())
    : ['users', 'suppliers', 'packages', 'tickets', 'reports'];
  const results = {};
  // How many things matched in each category, so the page can say "10 of 37"
  const totals = {};
  const takePage = (type, matches) => {
    totals[type] = matches.length;
    return matches.slice(offset, offset + limit);
  };

  try {
    if (searchTypes.includes('users')) {
      const users = await dbUnified.read('users');
      results.users = takePage(
        'users',
        users.filter(
          u =>
            (u.email && u.email.toLowerCase().includes(term)) ||
            (u.name && u.name.toLowerCase().includes(term))
        )
      ).map(u => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        createdAt: u.createdAt,
      }));
    }

    if (searchTypes.includes('suppliers')) {
      const suppliers = await dbUnified.read('suppliers');
      results.suppliers = takePage(
        'suppliers',
        suppliers.filter(
          s =>
            (s.businessName && s.businessName.toLowerCase().includes(term)) ||
            (s.name && s.name.toLowerCase().includes(term)) ||
            (s.email && s.email.toLowerCase().includes(term)) ||
            (s.category && s.category.toLowerCase().includes(term))
        )
      ).map(s => ({
        id: s.id,
        businessName: s.businessName || s.name,
        email: s.email,
        category: s.category,
        verificationStatus: s.verificationStatus,
      }));
    }

    if (searchTypes.includes('packages')) {
      const packages = await dbUnified.read('packages');
      results.packages = takePage(
        'packages',
        packages.filter(
          p =>
            (p.title && p.title.toLowerCase().includes(term)) ||
            (p.description && p.description.toLowerCase().includes(term)) ||
            (p.supplierName && p.supplierName.toLowerCase().includes(term))
        )
      ).map(p => ({
        id: p.id,
        title: p.title,
        supplierName: p.supplierName,
        price: packagePriceText(p),
        status: p.status,
      }));
    }

    if (searchTypes.includes('tickets')) {
      const tickets = await dbUnified.read('tickets');
      results.tickets = takePage(
        'tickets',
        tickets.filter(
          t =>
            (t.subject && t.subject.toLowerCase().includes(term)) ||
            (t.message && t.message.toLowerCase().includes(term)) ||
            (t.senderEmail && t.senderEmail.toLowerCase().includes(term)) ||
            (t.userEmail && t.userEmail.toLowerCase().includes(term))
        )
      ).map(t => ({
        id: t.id,
        subject: t.subject,
        status: t.status,
        priority: t.priority,
        senderEmail: t.senderEmail || t.userEmail,
        createdAt: t.createdAt,
      }));
    }

    if (searchTypes.includes('reports')) {
      const reports = await dbUnified.read('reports');
      results.reports = takePage(
        'reports',
        reports.filter(
          r =>
            (r.type && r.type.toLowerCase().includes(term)) ||
            (r.reason && r.reason.toLowerCase().includes(term)) ||
            (r.reporterEmail && r.reporterEmail.toLowerCase().includes(term)) ||
            (r.details && r.details.toLowerCase().includes(term))
        )
      ).map(r => ({
        id: r.id,
        type: r.type,
        reason: r.reason,
        status: r.status,
        reporterEmail: r.reporterEmail,
        createdAt: r.createdAt,
      }));
    }

    res.json({ query: q, results, totals, limit, offset });
  } catch (err) {
    logger.error('Admin search error:', err);
    res.status(500).json({ error: 'Search failed' });
  }
});

module.exports = router;
module.exports.setHelperFunctions = setHelperFunctions;
