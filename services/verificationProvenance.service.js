'use strict';

const dbUnified = require('../db-unified');
const emailLogService = require('./emailLog.service');

const LOOKBACK_DAYS = 30;

function iso(value) {
  if (!value) {
    return null;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

function hasGoogleLink(user) {
  return Boolean(user && (user.googleSub || (user.authProviderIds && user.authProviderIds.google)));
}

/**
 * Whether a raw user record has a linked Facebook identity.
 * @param {Object} user - Raw user record
 * @returns {boolean}
 */
function hasFacebookLink(user) {
  return Boolean(user && (user.facebookSub || user.authProviderIds?.facebook));
}

function maskEmail(email) {
  const value = String(email || '');
  const parts = value.split('@');
  if (parts.length !== 2) {
    return value ? '***' : null;
  }
  return `${parts[0].slice(0, 1)}***@${parts[1]}`;
}

function inferSignupMethod(user) {
  if (!user) {
    return 'unknown';
  }
  if (user.signupMethod) {
    return user.signupMethod;
  }
  if (user.isOwner) {
    return 'owner_seed';
  }
  if (user.createdBy && user.verified === true) {
    return 'admin_created';
  }
  if (hasGoogleLink(user)) {
    return 'google';
  }
  if (hasFacebookLink(user)) {
    return 'facebook';
  }
  if (user.passwordHash) {
    return 'email_password';
  }
  return 'unknown';
}

function inferAuthProvider(user) {
  if (!user) {
    return 'unknown';
  }
  const linkedCount = [hasGoogleLink(user), hasFacebookLink(user)].filter(Boolean).length;
  if (linkedCount > 1 || (linkedCount > 0 && user.passwordHash)) {
    return 'mixed';
  }
  if (user.authProvider) {
    return user.authProvider;
  }
  if (hasGoogleLink(user)) {
    return 'google';
  }
  if (hasFacebookLink(user)) {
    return 'facebook';
  }
  if (user.createdBy && user.verified === true && !user.passwordHash) {
    return 'admin';
  }
  if (user.passwordHash) {
    return 'local';
  }
  return 'unknown';
}

function inferVerificationMethod(user) {
  if (!user) {
    return 'unknown';
  }
  if (user.verificationMethod) {
    return user.verificationMethod;
  }
  if (user.verified !== true && user.emailVerified !== true) {
    return 'pending';
  }
  if (user.isOwner) {
    return 'owner_account';
  }
  if (user.createdBy) {
    return 'admin_created';
  }
  if (hasGoogleLink(user)) {
    return 'google_verified_email';
  }
  if (hasFacebookLink(user)) {
    return 'facebook_verified_email';
  }
  if (user.verifiedAt && user.verificationEmailSentAt) {
    return 'eventflow_email';
  }
  return 'unknown';
}

function inferVerifiedBy(user, method) {
  if (user && user.verifiedBy && typeof user.verifiedBy === 'object') {
    return {
      type: user.verifiedBy.type || null,
      provider: user.verifiedBy.provider || null,
      userId: user.verifiedBy.userId || null,
      reason: user.verifiedBy.reason ? String(user.verifiedBy.reason).slice(0, 180) : null,
    };
  }
  if (method === 'google_verified_email') {
    return {
      type: 'google',
      provider: 'google',
      reason: 'Google account email was verified by Google',
    };
  }
  if (method === 'facebook_verified_email') {
    return {
      type: 'facebook',
      provider: 'facebook',
      reason: 'Facebook account email was confirmed via the Facebook Graph API',
    };
  }
  if (method === 'admin_created') {
    return {
      type: 'admin',
      userId: user && user.createdBy ? user.createdBy : null,
      reason: 'Account was created by an admin',
    };
  }
  if (method === 'owner_account') {
    return { type: 'owner', reason: 'Owner/system account does not require email verification' };
  }
  if (method === 'eventflow_email') {
    return { type: 'user', reason: 'User completed Event-Flow.co.uk email verification' };
  }
  return null;
}

function isVerificationLog(log) {
  if (!log) {
    return false;
  }
  const subject = String(log.subject || '').toLowerCase();
  return (
    log.template === 'verification' ||
    (Array.isArray(log.tags) && log.tags.includes('verification')) ||
    subject.includes('verify your email') ||
    subject.includes('confirm your eventflow account')
  );
}

function findVerificationLogsForUser(user, logs) {
  const email = String((user && user.email) || '').toLowerCase();
  if (!email) {
    return [];
  }
  return (logs || [])
    .filter(log => {
      if (!isVerificationLog(log)) {
        return false;
      }
      const recipients = Array.isArray(log.recipients) ? log.recipients : [log.to];
      return recipients
        .map(value => String(value || '').toLowerCase())
        .some(value => value.includes(email));
    })
    .sort((a, b) =>
      String(b.createdAt || b.attemptedAt || '').localeCompare(
        String(a.createdAt || a.attemptedAt || '')
      )
    );
}

function inferEmailDeliveryStatus(user, logs) {
  if (user && user.emailDeliveryStatus) {
    return user.emailDeliveryStatus;
  }
  const method = inferVerificationMethod(user);
  if (
    [
      'google_verified_email',
      'facebook_verified_email',
      'admin_created',
      'owner_account',
      'not_required',
    ].includes(method)
  ) {
    return 'not_required';
  }
  const matching = findVerificationLogsForUser(user, logs);
  if (matching.some(log => log.status === 'bounced')) {
    return 'bounced';
  }
  if (matching.some(log => log.status === 'failed')) {
    return 'failed';
  }
  if (matching.some(log => log.provider === 'outbox')) {
    return 'outbox';
  }
  if (matching.some(log => ['sent', 'delivered', 'opened', 'clicked'].includes(log.status))) {
    return 'sent';
  }
  return user && user.verified === true ? 'unknown' : 'pending';
}

/**
 * Facebook-specific parts of a user's verification summary. Facebook-verified
 * accounts without an explicit verifiedAt fall back to when Facebook was linked.
 * @param {Object} user - Raw user record
 * @param {string} verificationMethod - Inferred verification method
 * @param {string|null} verifiedAt - verifiedAt computed so far
 * @returns {{verifiedAt: string|null, hasFacebookLink: boolean, facebookLinkedAt: string|null}}
 */
function summariseFacebookFields(user, verificationMethod, verifiedAt) {
  const facebookLinkedAt = iso(user?.facebookLinkedAt);
  const facebookVerifiedAt =
    verificationMethod === 'facebook_verified_email'
      ? facebookLinkedAt || iso(user?.createdAt)
      : null;
  return {
    verifiedAt: verifiedAt || facebookVerifiedAt,
    hasFacebookLink: hasFacebookLink(user),
    facebookLinkedAt,
  };
}

function summariseUser(user, logs) {
  const signupMethod = inferSignupMethod(user);
  const authProvider = inferAuthProvider(user);
  const verificationMethod = inferVerificationMethod(user);
  const userLogs = findVerificationLogsForUser(user, logs);
  const lastLog = userLogs[0] || null;
  const verifiedAt =
    iso(user && user.verifiedAt) ||
    (verificationMethod === 'google_verified_email'
      ? iso((user && user.googleLinkedAt) || (user && user.createdAt))
      : null) ||
    (verificationMethod === 'admin_created' ? iso(user && user.createdAt) : null) ||
    (verificationMethod === 'owner_account' ? iso(user && user.createdAt) : null);
  return {
    signupMethod,
    authProvider,
    verificationMethod,
    verified: Boolean(user && (user.verified === true || user.emailVerified === true)),
    verifiedAt,
    verifiedBy: inferVerifiedBy(user, verificationMethod),
    verificationEmailSentAt:
      iso(user && user.verificationEmailSentAt) || iso(lastLog && lastLog.sentAt),
    lastVerificationEmailLogId:
      (user && user.lastVerificationEmailLogId) || (lastLog && lastLog.id) || null,
    lastVerificationEmailPostmarkMessageId:
      (user && user.lastVerificationEmailPostmarkMessageId) ||
      (lastLog && lastLog.postmarkMessageId) ||
      null,
    emailDeliveryStatus: inferEmailDeliveryStatus(user, logs),
    hasGoogleLink: hasGoogleLink(user),
    googleLinkedAt: iso(user && user.googleLinkedAt),
    ...summariseFacebookFields(user, verificationMethod, verifiedAt),
  };
}

async function readVerificationLogs() {
  const logs = await dbUnified.read(emailLogService.COLLECTION || 'email_logs');
  return (logs || []).filter(isVerificationLog);
}

function addIssue(issues, severity, user, issue, message, details) {
  issues.push({
    severity,
    userId: user && user.id ? user.id : null,
    email: maskEmail(user && user.email),
    issue,
    message,
    details: details || {},
  });
}

/**
 * Flag inconsistent Facebook provider fields on a user.
 * @param {Object[]} issues - Issue list to append to
 * @param {Object} user - Raw user record
 */
function addFacebookProviderIssues(issues, user) {
  if (user.authProvider === 'facebook' && !hasFacebookLink(user)) {
    addIssue(
      issues,
      'critical',
      user,
      'facebook_provider_missing_facebook_link',
      'Facebook-authenticated user has no Facebook link field.'
    );
  }
  if (hasFacebookLink(user) && !['facebook', 'mixed'].includes(user.authProvider)) {
    addIssue(
      issues,
      'warning',
      user,
      'facebook_link_with_non_facebook_provider',
      'User has Facebook linkage but stored authProvider is not facebook or mixed.',
      { authProvider: user.authProvider || 'missing' }
    );
  }
}

async function getVerificationIntegrity(options) {
  const lookbackDays = Number((options && options.lookbackDays) || LOOKBACK_DAYS);
  const users = await dbUnified.read('users');
  const logs = await readVerificationLogs();
  const threshold = Date.now() - lookbackDays * 24 * 60 * 60 * 1000;
  const logsInLookback = logs.filter(log => {
    const created = Date.parse(log.createdAt || log.attemptedAt || log.sentAt || 0);
    return created && created >= threshold;
  });
  const checkedUsers = (users || []).filter(user => {
    const created = Date.parse(user.createdAt || 0);
    return created && created >= threshold;
  });
  const issues = [];
  const production = process.env.NODE_ENV === 'production';
  const emailEnabled = String(process.env.EMAIL_ENABLED || 'false').toLowerCase() === 'true';
  const postmarkConfigured = Boolean(process.env.POSTMARK_API_KEY);

  if (production && !postmarkConfigured) {
    addIssue(
      issues,
      'critical',
      null,
      'postmark_not_configured_in_production',
      'Postmark is not configured in production.'
    );
  }
  if (production && !emailEnabled) {
    addIssue(
      issues,
      'critical',
      null,
      'email_disabled_in_production',
      'Email sending is disabled in production.'
    );
  }

  for (const user of checkedUsers) {
    const summary = summariseUser(user, logs);
    const userLogs = findVerificationLogsForUser(user, logs);
    if (
      summary.signupMethod === 'email_password' &&
      summary.verificationMethod !== 'not_required' &&
      userLogs.length === 0
    ) {
      addIssue(
        issues,
        'critical',
        user,
        'email_password_user_missing_verification_email_log',
        'Email/password user has no verification email log.'
      );
    }
    if (user.verified === true && !summary.verifiedAt) {
      addIssue(
        issues,
        'warning',
        user,
        'verified_user_missing_verified_at',
        'Verified user has no verifiedAt timestamp.',
        { verificationMethod: summary.verificationMethod }
      );
    }
    if (
      user.verified === true &&
      (!summary.verificationMethod || summary.verificationMethod === 'unknown')
    ) {
      addIssue(
        issues,
        'warning',
        user,
        'verified_user_unknown_verification_method',
        'Verified user has unknown verification method.'
      );
    }
    if (summary.verificationMethod === 'eventflow_email' && !summary.verifiedAt) {
      addIssue(
        issues,
        'warning',
        user,
        'eventflow_email_verification_missing_verified_at',
        'EventFlow-email verified user has no verifiedAt timestamp.'
      );
    }
    if (user.verified === true && summary.signupMethod === 'unknown') {
      addIssue(
        issues,
        'warning',
        user,
        'verified_user_unknown_signup_method',
        'Verified user has unknown signup method.'
      );
    }
    if (user.authProvider === 'google' && !hasGoogleLink(user)) {
      addIssue(
        issues,
        'critical',
        user,
        'google_provider_missing_google_link',
        'Google-authenticated user has no Google link field.'
      );
    }
    if (hasGoogleLink(user) && !['google', 'mixed'].includes(user.authProvider)) {
      addIssue(
        issues,
        'warning',
        user,
        'google_link_with_non_google_provider',
        'User has Google linkage but stored authProvider is not google or mixed.',
        { authProvider: user.authProvider || 'missing' }
      );
    }
    addFacebookProviderIssues(issues, user);
    for (const log of userLogs) {
      if (production && log.provider === 'outbox') {
        addIssue(
          issues,
          'critical',
          user,
          'verification_email_logged_as_outbox_in_production',
          'Verification email used outbox in production.',
          { emailLogId: log.id }
        );
      }
      if (log.status === 'failed') {
        addIssue(
          issues,
          'critical',
          user,
          'verification_email_failed',
          'Verification email failed.',
          { emailLogId: log.id, errorMessage: log.errorMessage || null }
        );
      }
      if (log.status === 'bounced') {
        addIssue(
          issues,
          'critical',
          user,
          'verification_email_bounced',
          'Verification email bounced.',
          { emailLogId: log.id }
        );
      }
    }
  }

  if (checkedUsers.length > 0 && logsInLookback.length === 0) {
    addIssue(
      issues,
      'warning',
      null,
      'recent_users_but_no_recent_verification_logs',
      'Recent users exist but no verification email logs were found.',
      { checkedUsers: checkedUsers.length }
    );
  }

  const sortedLogs = logsInLookback
    .slice()
    .sort(
      (a, b) =>
        Date.parse(b.sentAt || b.createdAt || b.attemptedAt || 0) -
        Date.parse(a.sentAt || a.createdAt || a.attemptedAt || 0)
    );
  const successfulLogs = sortedLogs.filter(log =>
    ['sent', 'delivered', 'opened', 'clicked'].includes(log.status)
  );
  const failedLogs = sortedLogs.filter(log => ['failed', 'bounced'].includes(log.status));

  const summary = {
    checkedUsers: checkedUsers.length,
    criticalIssues: issues.filter(issue => issue.severity === 'critical').length,
    warnings: issues.filter(issue => issue.severity === 'warning').length,
    info: issues.filter(issue => issue.severity === 'info').length,
    emailPasswordUsersMissingVerificationEmailLogs: issues.filter(
      issue => issue.issue === 'email_password_user_missing_verification_email_log'
    ).length,
    googleUsersWithValidProvenance: checkedUsers.filter(
      user => summariseUser(user, logs).verificationMethod === 'google_verified_email'
    ).length,
    facebookUsersWithValidProvenance: checkedUsers.filter(
      user => summariseUser(user, logs).verificationMethod === 'facebook_verified_email'
    ).length,
    verificationEmailLogs: logsInLookback.length,
    outboxVerificationEmailLogs: logsInLookback.filter(log => log.provider === 'outbox').length,
    failedVerificationEmailLogs: logsInLookback.filter(log => log.status === 'failed').length,
    bouncedVerificationEmailLogs: logsInLookback.filter(log => log.status === 'bounced').length,
    lastVerificationEmailAttemptAt: iso(
      sortedLogs[0] &&
        (sortedLogs[0].sentAt || sortedLogs[0].createdAt || sortedLogs[0].attemptedAt)
    ),
    lastSuccessfulVerificationEmailAt: iso(
      successfulLogs[0] &&
        (successfulLogs[0].sentAt || successfulLogs[0].createdAt || successfulLogs[0].attemptedAt)
    ),
    lastFailedVerificationEmailAt: iso(
      failedLogs[0] &&
        (failedLogs[0].sentAt || failedLogs[0].createdAt || failedLogs[0].attemptedAt)
    ),
  };

  return { ok: true, lookbackDays, summary, issues };
}

module.exports = {
  hasGoogleLink,
  hasFacebookLink,
  inferSignupMethod,
  inferAuthProvider,
  inferVerificationMethod,
  inferEmailDeliveryStatus,
  summariseUser,
  getVerificationIntegrity,
  findVerificationLogsForUser,
  readVerificationLogs,
};
