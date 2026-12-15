/**
 * Postmark Email Utility (POSTMARK ONLY)
 * Provides secure, server-side email sending exclusively via Postmark API
 *
 * Environment Variables Required:
 * - POSTMARK_API_KEY: Your Postmark Server API key
 * - POSTMARK_FROM: Default sender email address (must be verified in Postmark - use noreply@event-flow.co.uk)
 * - EMAIL_DOMAIN: Base domain for all sender addresses (default: event-flow.co.uk). Set this to customise all FROM addresses at once.
 * - POSTMARK_FROM_BILLING: Billing emails sender (overrides EMAIL_DOMAIN-derived default)
 * - POSTMARK_FROM_SUPPORT: Support emails sender (overrides EMAIL_DOMAIN-derived default)
 * - POSTMARK_FROM_HELLO: Welcome/friendly emails sender (overrides EMAIL_DOMAIN-derived default)
 * - POSTMARK_FROM_INFO: Newsletter/info emails sender (overrides EMAIL_DOMAIN-derived default)
 * - POSTMARK_FROM_ADMIN: Admin/system emails sender (overrides EMAIL_DOMAIN-derived default)
 * - BASE_URL or APP_BASE_URL: Application base URL for email links
 *
 * TEMPLATE USAGE:
 * ===============
 * This utility uses LOCAL HTML templates from /email-templates/ directory.
 * No Postmark-hosted templates are required.
 *
 * Example:
 *    sendMail({
 *      to: 'user@example.com',
 *      subject: 'Password Reset',
 *      template: 'password-reset',
 *      templateData: { name: 'John', resetLink: 'https://...' },
 *      messageStream: 'password-reset'  // Use 'password-reset' stream for resets
 *    });
 *
 * MESSAGE STREAMS:
 * ================
 * - 'outbound': Default for transactional emails (verification, notifications)
 * - 'password-reset': For password reset emails
 * - 'broadcasts': For marketing emails
 *
 * FALLBACK BEHAVIOR:
 * ==================
 * If Postmark is not configured (missing POSTMARK_API_KEY), a record of the email is saved to the
 * /outbox folder. By default that record holds METADATA ONLY (masked recipient, template name,
 * timestamp, message id), never the body: bodies carry verification links, reset links and text that
 * users typed. The full email is kept only when utils/previewSafety.js isFullOutboxAllowed() says so
 * (EVENTFLOW_OUTBOX_FULL=1 in development, or NODE_ENV=test; never in production or a PR preview).
 *
 * In a Railway PR preview no real email is sent unless every recipient is on MAIL_PREVIEW_ALLOWLIST
 * (see utils/previewSafety.js and docs/PREVIEW_ENVIRONMENTS.md); everything else takes the same
 * outbox fallback.
 */

'use strict';

const path = require('path');
const logger = require('./logger');
const { logSafe } = require('./logSafe');
const {
  getPreheader,
  renderPlainTextTemplate,
  isKnownTemplate,
} = require('./emailTemplateRegistry');
const fs = require('fs');
const crypto = require('crypto');
const emailLogService = require('../services/emailLog.service');
const { buildEmailButton } = require('./emailComponents');
const devMailbox = require('./devMailbox');
const { evaluateMailPolicy, isFullOutboxAllowed, extractAddresses } = require('./previewSafety');

// Lazy-load Postmark to avoid errors if not configured
let postmarkClient = null;
let POSTMARK_ENABLED = false;

// Configuration - POSTMARK_API_KEY and POSTMARK_FROM are required
const POSTMARK_API_KEY = process.env.POSTMARK_API_KEY;
const APP_BASE_URL = process.env.APP_BASE_URL || process.env.BASE_URL || 'http://localhost:3000';
const UNSUBSCRIBE_SECRET = process.env.UNSUBSCRIBE_SECRET || process.env.JWT_SECRET;

// Named sender addresses per email category.
// All addresses derive from EMAIL_DOMAIN by default, so forks only need to set one variable.
// Each address can still be overridden individually via its own env var.
const EMAIL_DOMAIN = process.env.EMAIL_DOMAIN || 'event-flow.co.uk';
const POSTMARK_FROM = process.env.POSTMARK_FROM || `noreply@${EMAIL_DOMAIN}`;
const FROM_NOREPLY = process.env.POSTMARK_FROM_NOREPLY || `noreply@${EMAIL_DOMAIN}`;
const FROM_HELLO = process.env.POSTMARK_FROM_HELLO || `hello@${EMAIL_DOMAIN}`;
const FROM_BILLING = process.env.POSTMARK_FROM_BILLING || `billing@${EMAIL_DOMAIN}`;
const FROM_SUPPORT = process.env.POSTMARK_FROM_SUPPORT || `support@${EMAIL_DOMAIN}`;
const FROM_INFO = process.env.POSTMARK_FROM_INFO || `info@${EMAIL_DOMAIN}`;
const FROM_ADMIN = process.env.POSTMARK_FROM_ADMIN || `admin@${EMAIL_DOMAIN}`;

/**
 * Initialize Postmark client
 */
function initializePostmark() {
  if (!POSTMARK_API_KEY) {
    logger.warn('⚠️  Postmark not configured: POSTMARK_API_KEY environment variable required');
    logger.warn('   Emails will be saved to /outbox folder instead');
    logger.warn('   Set POSTMARK_API_KEY and POSTMARK_FROM in your .env file');
    return false;
  }

  try {
    const postmark = require('postmark');
    postmarkClient = new postmark.ServerClient(POSTMARK_API_KEY);

    POSTMARK_ENABLED = true;
    logger.info(`✅ Postmark configured successfully`);
    logger.info(`   From: ${POSTMARK_FROM}`);
    logger.info(`   Base URL: ${APP_BASE_URL}`);
    // Only log API key preview in development for debugging
    if (process.env.NODE_ENV !== 'production') {
      logger.info(`   API key: ${POSTMARK_API_KEY.substring(0, 8)}...`);
    }
    return true;
  } catch (err) {
    logger.error('❌ Failed to initialize Postmark:', err.message);
    logger.error('   Run: npm install postmark');
    return false;
  }
}

// Initialize on module load
initializePostmark();

// Postmark's own 4xx errors (invalid API key, malformed request, inactive
// recipient) mean the same call will fail identically on every retry — only
// retry transient failures: 5xx/429 responses, and network-level errors.
// The postmark client's ErrorHandler wraps every thrown error in a
// PostmarkError, whose constructor defaults statusCode to 0 (not undefined)
// when the failure never reached Postmark's servers at all (timeout,
// ECONNRESET, DNS failure) — so `typeof error.statusCode !== 'number'`
// never actually catches those; check for the 0 sentinel value instead.
function isRetryablePostmarkError(error) {
  if (!error || typeof error.statusCode !== 'number') {
    return true;
  }
  return error.statusCode === 0 || error.statusCode >= 500 || error.statusCode === 429;
}

/**
 * Send via the Postmark client with retry/backoff for transient failures.
 * Direct sends (outside the BullMQ email queue, which already retries 5x)
 * previously failed permanently on the first transient error.
 */
async function sendEmailWithRetry(emailData, maxRetries = 3) {
  let lastError;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await postmarkClient.sendEmail(emailData);
    } catch (error) {
      lastError = error;

      if (!isRetryablePostmarkError(error) || attempt === maxRetries) {
        throw error;
      }

      const delay = 2 ** (attempt - 1) * 1000;
      logger.warn(
        `Postmark send failed (attempt ${attempt}/${maxRetries}): ${error.message}. Retrying in ${delay}ms...`
      );
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}

/**
 * Generate secure unsubscribe token for email address
 * @param {string} email - User email address
 * @returns {string} HMAC-SHA256 token
 */
function generateUnsubscribeToken(email) {
  return crypto.createHmac('sha256', UNSUBSCRIBE_SECRET).update(email.toLowerCase()).digest('hex');
}

/**
 * Verify unsubscribe token matches email
 * @param {string} email - User email address
 * @param {string} token - Token to verify
 * @returns {boolean} True if token is valid for this email
 */
function verifyUnsubscribeToken(email, token) {
  const expectedToken = generateUnsubscribeToken(email);
  return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expectedToken));
}

/**
 * Mask email address for logging in production
 * @param {string} email - Email address to mask
 * @returns {string} Masked email address
 */
function maskEmail(email) {
  if (!email || typeof email !== 'string') {
    return '***';
  }
  const [localPart, domain] = email.split('@');
  if (!domain) {
    return '***';
  }

  // Show first char of local part and domain
  const maskedLocal =
    localPart.length > 1 ? localPart[0] + '*'.repeat(Math.min(localPart.length - 1, 5)) : '*';
  return `${maskedLocal}@${domain}`;
}

// eslint-disable-next-line no-control-regex -- matching control characters is the purpose
const CONTROL_CHARS = /[\u0000-\u001f\u007f\u2028\u2029]+/gu;

/**
 * One line of text safe to log or to put in a mail header: control characters (including CR and LF)
 * become spaces, so a value that came from a user cannot add log lines or extra headers.
 * @param {*} value - Any value
 * @returns {string} Single-line text
 */
function singleLine(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/\n|\r/g, ' ')
    .replace(CONTROL_CHARS, ' ');
}

/**
 * Remove tags from HTML in one pass. A regular expression such as /<[^>]*>/ takes quadratic time on
 * input like "<<<<<<", and this runs on text a user wrote.
 * @param {*} html - HTML text
 * @returns {string} Text with every <...> removed
 */
function removeTags(html) {
  const text = String(html === null || html === undefined ? '' : html);
  const lastClose = text.lastIndexOf('>');
  let out = '';
  let depth = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (!depth && ch === '<') {
      // Only a '<' that is closed later starts a tag; a lone '<' stays as text.
      depth = i < lastClose;
      if (!depth) {
        out += ch;
      }
    } else if (depth && ch === '>') {
      depth = false;
    } else if (!depth) {
      out += ch;
    }
  }
  return out;
}

/**
 * Human-readable UK timestamp for email bodies, e.g. "18 October 2026 at 19:25 BST".
 * `toLocaleString()` with no arguments uses the server's locale and timezone
 * (US-style month-first on a UTC host), which reads as the wrong date to UK users.
 * The parts are joined by hand because the date/time connector ("," or "at")
 * differs between ICU versions.
 * @param {Date} date
 * @returns {string}
 */
function formatEmailTimestamp(date) {
  const parts = {};
  for (const { type, value } of new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'Europe/London',
    timeZoneName: 'short',
  }).formatToParts(date)) {
    parts[type] = value;
  }
  return `${parts.day} ${parts.month} ${parts.year} at ${parts.hour}:${parts.minute} ${parts.timeZoneName}`;
}

function safeHttpUrl(url) {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
    return '#';
  }
  return url.replace(/"/g, '%22');
}

const RAW_HTML_TEMPLATE_KEYS = new Set([
  // Backend-generated or sanitised rich content only. See docs/EMAIL_TEMPLATES.md.
  'message',
  'html',
  'features',
  'actionsHtml',
  'unsubscribeSection',
  'notesSection',
  'ctaSection',
  'replyMessageHtml',
  'trialRow',
  'previewHtml',
]);

// Trailing zero-width characters stop mail clients pulling the first lines of the
// body into the inbox preview after the preheader text.
const PREHEADER_PADDING = '&#847;&zwnj;&nbsp;'.repeat(40);

function buildHiddenPreheader(preheader) {
  if (!preheader) {
    return '';
  }
  return `<div class="ef-preheader" style="display:none!important;visibility:hidden;opacity:0;color:transparent;height:0;width:0;max-height:0;max-width:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;">${preheader}${PREHEADER_PADDING}</div>`;
}

function injectPreheader(html, preheader) {
  if (!preheader || html.includes('ef-preheader')) {
    return html;
  }
  const hidden = buildHiddenPreheader(preheader);
  if (/<body[^>]*>/i.test(html)) {
    return html.replace(/<body([^>]*)>/i, `<body$1>${hidden}`);
  }
  return `${hidden}${html}`;
}

/**
 * Load and process email template
 * @param {string} templateName - Name of template file (without .html)
 * @param {Object} data - Template variables to replace
 * @returns {string|null} Processed HTML template or null
 */
function loadEmailTemplate(templateName, data = {}) {
  try {
    if (!isKnownTemplate(templateName)) {
      logger.error(`Email template not found or not allowlisted: ${templateName}.html`);
      return null;
    }
    const templatePath = path.join(__dirname, '..', 'email-templates', `${templateName}.html`);
    if (!fs.existsSync(templatePath)) {
      logger.error(`Email template not found: ${templateName}.html`);
      return null;
    }

    let html = fs.readFileSync(templatePath, 'utf8');

    // Helper to escape HTML entities to prevent XSS
    const escapeHtml = text => {
      if (typeof text !== 'string') {
        return text;
      }
      return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
    };

    // Replace template variables with HTML-escaped values
    Object.keys(data).forEach(key => {
      const regex = new RegExp(`{{${key}}}`, 'g');
      // Don't escape if the value contains HTML tags (for message content)
      const value = RAW_HTML_TEMPLATE_KEYS.has(key) ? data[key] : escapeHtml(data[key]);
      html = html.replace(regex, value || '');
    });

    // Add current year
    html = html.replace(/{{year}}/g, new Date().getFullYear());

    // Add base URL
    html = html.replace(/{{baseUrl}}/g, APP_BASE_URL);

    const preheader = escapeHtml(data.preheader || getPreheader(templateName));
    html = html.replace(/{{preheader}}/g, preheader);
    html = injectPreheader(html, preheader);

    // Clear any remaining unresolved template placeholders
    html = html.replace(/\{\{[^}]+\}\}/g, '');

    return html;
  } catch (err) {
    logger.error('Error loading email template:', err.message);
    return null;
  }
}

async function updateEmailLogSafe(log, updates) {
  if (!log || !log.id) {
    return;
  }
  try {
    await emailLogService.updateStatus(log.id, updates);
  } catch (err) {
    logger.warn('[email-log] Failed to update email log:', err.message);
  }
}

async function createEmailAttemptLogSafe(options) {
  if (options && options.logEmail === false) {
    return null;
  }
  try {
    return await emailLogService.createAttempt(options);
  } catch (err) {
    logger.warn('[email-log] Failed to create email log:', err.message);
    return null;
  }
}

/**
 * Send email via Postmark (local templates only)
 * @param {Object} options - Email options
 * @param {string|string[]} options.to - Recipient email address(es)
 * @param {string} options.subject - Email subject line
 * @param {string} [options.text] - Plain text email body
 * @param {string} [options.html] - HTML email body
 * @param {string} [options.template] - Template name (loads from email-templates/)
 * @param {Object} [options.templateData] - Data for template variables
 * @param {string} [options.from] - Sender email (defaults to POSTMARK_FROM)
 * @param {string|string[]} [options.tags] - Postmark tags for tracking (max 10)
 * @param {boolean} [options.trackOpens] - Track email opens (default: true)
 * @param {string} [options.trackLinks] - Track link clicks (default: 'HtmlAndText')
 * @param {string} [options.replyTo] - Address replies are sent to (default: the From address)
 * @param {string} [options.messageStream] - Postmark message stream (default: 'outbound', use 'password-reset' for resets)
 * @returns {Promise<Object>} Postmark response object
 * @throws {Error} If email sending fails or required fields are missing
 */
// skipcq: JS-R1005 -- Pre-existing: template rendering, rate limiting, logging, retries and the
// outbox fallback all live in this one function; this change only adds the optional Reply-To.
async function sendMail(options) {
  if (!options || !options.to) {
    const error = new Error('Missing required email field: to');
    logger.error('❌ Email send failed:', error.message);
    throw error;
  }

  const {
    to,
    subject,
    text,
    html,
    template,
    templateData = {},
    from = POSTMARK_FROM,
    tags,
    trackOpens = true,
    trackLinks = 'HtmlAndText',
    criticalDelivery = false,
    // The BullMQ email queue (services/queue/workers/email.worker.js) already
    // retries a failed job 5x with its own exponential backoff, so it opts
    // out of sendEmailWithRetry's in-process retry here — otherwise a single
    // logical send during an outage becomes up to 5 outer attempts x 3 inner
    // attempts, and each blocked-in-process retry adds up to 3s to a job
    // BullMQ was already about to reschedule on its own.
    retryOnFailure = true,
    // When set, adds RFC 8058 one-click unsubscribe headers — required by
    // Gmail/Yahoo's bulk-sender rules (Feb 2024) or mail gets bulk-foldered
    // or rejected outright. Only pass this for marketing/broadcast sends;
    // POST /api/auth/unsubscribe (the one-click target) is the same
    // token-verified action the link itself performs.
    unsubscribeUrl,
    // Where the recipient's reply goes, when it should not be the From address (a supplier's reply
    // to a customer is sent from EventFlow, but the customer's answer should reach the supplier).
    replyTo,
  } = options;

  const logOptions = {
    ...options,
    from,
    subject: subject || '(from template)',
    messageStream: options.messageStream || 'outbound',
  };
  const emailLog = await createEmailAttemptLogSafe(logOptions);
  const logId = emailLog && emailLog.id ? emailLog.id : null;

  // Log email attempt for debugging (mask email in production)
  const isProduction = process.env.NODE_ENV === 'production';
  const recipientDisplay = isProduction
    ? maskEmail(Array.isArray(to) ? to[0] : to)
    : Array.isArray(to)
      ? to.join(',')
      : to;

  logger.info(`📧 Attempting to send email to ${singleLine(recipientDisplay)}`);
  logger.info(`   Subject: ${singleLine(subject) || '(from template)'}`);
  logger.info(`   Template: ${template || 'none'}`);
  logger.info(`   Message Stream: ${options.messageStream || 'outbound'}`);

  try {
    // In a Railway PR preview, real email only goes to allowlisted recipients (no-op elsewhere)
    const previewMailPolicy = evaluateMailPolicy(to);

    // Check if Postmark is enabled
    if (previewMailPolicy.suppress || !POSTMARK_ENABLED || !postmarkClient) {
      if (previewMailPolicy.suppress) {
        logger.warn(`⚠️  Email not sent (${previewMailPolicy.reason}) - saving to /outbox instead`);
      } else {
        logger.warn('⚠️  Postmark not configured - saving email to /outbox instead');
      }
      if (
        !previewMailPolicy.suppress &&
        criticalDelivery &&
        process.env.NODE_ENV === 'production'
      ) {
        const criticalError = new Error(
          'Critical email delivery failed: Postmark is not configured in production'
        );
        await updateEmailLogSafe(emailLog, {
          provider: 'postmark',
          status: 'failed',
          errorMessage: criticalError.message,
        });
        throw criticalError;
      }

      // Load template for outbox if needed
      let outboxHtml = html;
      if (template && !html) {
        outboxHtml = loadEmailTemplate(template, templateData);
      }

      // Save to outbox for development/testing (metadata only unless the full-body rule allows it)
      const outboxMessageId = `outbox-${Date.now()}`;
      saveEmailToOutbox(
        {
          To: Array.isArray(to) ? to.join(',') : to,
          From: from,
          Subject: subject || '(from template)',
          HtmlBody: outboxHtml,
          TextBody:
            text || (template ? renderPlainTextTemplate(template, templateData) : undefined),
        },
        { template, messageId: outboxMessageId }
      );

      const sentAt = new Date().toISOString();
      await updateEmailLogSafe(emailLog, {
        provider: 'outbox',
        status: 'sent',
        postmarkMessageId: outboxMessageId,
        sentAt,
      });

      return {
        status: 'disabled',
        message: previewMailPolicy.suppress
          ? 'Email not sent from a preview environment. Metadata saved to outbox.'
          : 'Postmark not configured. Email saved to outbox.',
        ...(previewMailPolicy.suppress ? { previewSuppressed: true } : {}),
        MessageID: outboxMessageId,
        PostmarkMessageID: null,
        emailLogId: logId,
        provider: 'outbox',
        emailLogStatus: 'sent',
        sentAt,
      };
    }

    // Require subject for all emails
    if (!subject) {
      const error = new Error('Missing required email field: subject');
      logger.error('❌ Email send failed:', error.message);
      throw error;
    }

    // Load local template if specified and HTML not provided
    let emailHtml = html;
    if (template && !html) {
      logger.info(`   Loading local template: ${template}.html`);
      emailHtml = loadEmailTemplate(template, templateData);
      if (!emailHtml) {
        const error = new Error(`Failed to load email template: ${template}`);
        logger.error('❌ Email send failed:', error.message);
        throw error;
      }
    }

    // Build email data for Postmark
    const emailData = {
      From: from,
      To: Array.isArray(to) ? to.join(',') : to,
      Subject: subject,
      TrackOpens: trackOpens,
      TrackLinks: trackLinks,
      MessageStream: options.messageStream || 'outbound',
    };
    if (replyTo) {
      emailData.ReplyTo = replyTo;
    }

    // Add body content
    if (emailHtml) {
      emailData.HtmlBody = emailHtml;
      // Provide text fallback if HTML is used. Prefer curated template text, then caller text.
      if (!text && template) {
        emailData.TextBody = renderPlainTextTemplate(template, templateData);
      } else if (!text) {
        // Simple HTML to text conversion fallback for ad-hoc HTML emails
        emailData.TextBody = removeTags(emailHtml).replace(/\s+/g, ' ').trim();
      } else {
        emailData.TextBody = text;
      }
    } else if (text) {
      emailData.TextBody = text;
    } else {
      const error = new Error('Email must have either text, html, or template content');
      logger.error('❌ Email send failed:', error.message);
      throw error;
    }

    // Add tags if provided (Postmark supports up to 10 tags)
    if (tags) {
      const tagArray = Array.isArray(tags) ? tags : [tags];
      emailData.Tag = tagArray.slice(0, 10).join(',');
    }

    // RFC 8058 one-click unsubscribe headers. Only add List-Unsubscribe-Post
    // (which promises a POST-only, no-body one-click action) alongside a
    // real https link the mail client can POST to directly — never for a
    // bare mailto: link, which can't satisfy that contract.
    if (unsubscribeUrl && /^https?:\/\//i.test(unsubscribeUrl)) {
      emailData.Headers = [
        ...(emailData.Headers || []),
        { Name: 'List-Unsubscribe', Value: `<${unsubscribeUrl}>` },
        { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
      ];
    }

    try {
      const response = retryOnFailure
        ? await sendEmailWithRetry(emailData)
        : await postmarkClient.sendEmail(emailData);
      logger.info(`✅ Email sent successfully via Postmark`);
      logger.info(`   To: ${singleLine(emailData.To)}`);
      logger.info(`   Subject: ${singleLine(emailData.Subject)}`);
      logger.info(`   MessageID: ${response.MessageID}`);
      logger.info(`   Stream: ${emailData.MessageStream}`);
      const sentAt = new Date().toISOString();
      await updateEmailLogSafe(emailLog, {
        provider: 'postmark',
        status: 'sent',
        postmarkMessageId: response.MessageID || null,
        sentAt,
      });
      return {
        ...response,
        PostmarkMessageID: response.MessageID || null,
        emailLogId: logId,
        provider: 'postmark',
        emailLogStatus: 'sent',
        sentAt,
      };
    } catch (err) {
      logger.error('❌ Postmark send error:', err.message);
      logger.error('   To:', singleLine(emailData.To));
      logger.error('   Subject:', singleLine(emailData.Subject));

      // Save to outbox as fallback for debugging outside production critical auth flows
      if (!(criticalDelivery && process.env.NODE_ENV === 'production')) {
        saveEmailToOutbox(emailData, { template });
      }

      // Re-throw error so calling code can handle it (e.g., rollback)
      throw new Error(`Failed to send email via Postmark: ${err.message}`);
    }
  } catch (error) {
    await updateEmailLogSafe(emailLog, {
      status: 'failed',
      errorMessage: error.message ? error.message.slice(0, 500) : 'Email send failed',
    });
    throw error;
  }
}

/**
 * Save a record of an email to the outbox folder (development fallback, never served).
 *
 * Only metadata reaches the disk: timestamp, message id, how many recipients, the sender and the
 * template name. Never an address, the subject or the body, because those carry verification and
 * reset links and text that users typed (for example a supplier's enquiry reply), and request data
 * must not be written to files. Where a full copy is wanted, isFullOutboxAllowed() decides
 * (EVENTFLOW_OUTBOX_FULL=1 in development, or NODE_ENV=test; never in production or a PR preview)
 * and the copy is kept in this process's memory (utils/devMailbox.js). The browser tests read it
 * through the test-only GET /__e2e/mail route.
 *
 * @param {Object} emailData - Email data (To, From, Subject, HtmlBody/TextBody)
 * @param {Object} [meta] - Non-sensitive details
 * @param {string} [meta.template] - Template name
 * @param {string} [meta.messageId] - Outbox message id
 */
function saveEmailToOutbox(emailData, meta = {}) {
  try {
    const outboxDir = path.join(__dirname, '..', 'outbox');
    if (!fs.existsSync(outboxDir)) {
      fs.mkdirSync(outboxDir, { recursive: true });
    }

    const timestamp = Date.now();
    const filename = `email-${timestamp}.eml`;
    const recipientCount = extractAddresses(emailData.To).length;
    const content = buildMetadataOutboxContent(recipientCount, meta, timestamp);

    fs.writeFileSync(path.join(outboxDir, filename), content, 'utf8');
    logger.info(`Email saved to outbox: ${filename}`);

    if (isFullOutboxAllowed()) {
      devMailbox.remember({
        to: emailData.To,
        from: emailData.From,
        subject: emailData.Subject,
        html: emailData.HtmlBody,
        text: emailData.TextBody,
      });
    }
  } catch (err) {
    logger.error('Failed to save email to outbox:', err.message);
  }
}

/**
 * Metadata-only outbox record: no address, no subject, nothing from the body.
 * @param {number} recipientCount - How many recipients the email had
 * @param {Object} meta - { template, messageId }
 * @param {number} timestamp - Epoch milliseconds
 * @returns {string} File content
 */
function buildMetadataOutboxContent(recipientCount, meta, timestamp) {
  const template =
    typeof meta.template === 'string' && /^[\w.-]{1,64}$/.test(meta.template) ? meta.template : '';
  const messageId =
    typeof meta.messageId === 'string' && /^outbox-\d+$/.test(meta.messageId)
      ? meta.messageId
      : `outbox-${timestamp}`;
  return `X-EventFlow-Outbox: metadata-only
Date: ${new Date(timestamp).toISOString()}
Message-Id: ${messageId}
Recipients: ${Number(recipientCount) || 0}
Template: ${template || 'none (custom message)'}

(Addresses, subject and body are not stored on disk. Set EVENTFLOW_OUTBOX_FULL=1 in local
development, or run with NODE_ENV=test, to keep the full email in memory for the test-only
GET /__e2e/mail route.)
`;
}

/**
 * Send verification email to user
 * @param {Object} user - User object with email, name
 * @param {string} verificationToken - Verification token
 * @returns {Promise<Object>} Send result
 * @throws {Error} If email sending fails
 */
// eslint-disable-next-line require-await -- signature locked by tests/integration/postmark-email-integration.test.js source-match assertions
async function sendVerificationEmail(user, verificationToken) {
  const verificationLink = `${APP_BASE_URL}/verify?token=${encodeURIComponent(verificationToken)}`;

  logger.info(`📧 Sending verification email to ${logSafe(user.email)}`);

  return sendMail({
    to: user.email,
    subject: 'Confirm your Event-Flow.co.uk account',
    template: 'verification',
    templateData: {
      name: user.name || 'there',
      verificationLink: verificationLink,
    },
    from: FROM_NOREPLY,
    tags: ['verification', 'transactional'],
    messageStream: 'outbound',
    criticalDelivery: true,
  });
}

/**
 * Send password reset email to user
 * @param {Object} user - User object with email, name
 * @param {string} resetToken - Password reset token
 * @returns {Promise<Object>} Send result
 * @throws {Error} If email sending fails
 */
// eslint-disable-next-line require-await -- signature locked by tests/integration/postmark-email-integration.test.js source-match assertions
async function sendPasswordResetEmail(user, resetToken) {
  const resetLink = `${APP_BASE_URL}/reset-password?token=${encodeURIComponent(resetToken)}`;

  logger.info(`📧 Sending password reset email to ${user.email}`);

  return sendMail({
    to: user.email,
    subject: 'Reset your Event-Flow.co.uk password',
    template: 'password-reset',
    templateData: {
      name: user.name || 'there',
      resetLink: resetLink,
    },
    from: FROM_NOREPLY,
    tags: ['password-reset', 'transactional'],
    messageStream: 'password-reset', // Use dedicated password-reset stream
    criticalDelivery: true,
  });
}

/**
 * Send welcome email to newly verified user
 * @param {Object} user - User object with email, name
 * @returns {Promise<Object>} Send result
 * @throws {Error} If email sending fails
 */
// eslint-disable-next-line require-await -- signature locked by tests/integration/postmark-email-integration.test.js source-match assertions
async function sendWelcomeEmail(user) {
  const from = FROM_HELLO;
  const welcomeTemplateConfig = { template: 'welcome' };
  const template = welcomeTemplateConfig.template;
  const normalizedRole = typeof user.role === 'string' ? user.role.trim().toLowerCase() : '';
  const roleTemplate = normalizedRole === 'supplier' ? 'welcome-supplier' : 'welcome-customer';

  logger.info(`📧 Sending welcome email to ${user.email}`);
  logger.info(`   Role: ${normalizedRole || 'missing (defaulting to customer)'}`);
  logger.info(`   Selected welcome template: ${roleTemplate}`);

  return sendMail({
    to: user.email,
    subject: 'Welcome to Event-Flow.co.uk!',
    template: roleTemplate || template,
    templateData: {
      name: user.name || 'there',
    },
    from,
    tags: ['welcome', normalizedRole || 'customer', 'transactional'],
    messageStream: 'outbound',
  });
}

/**
 * Send password reset confirmation email
 * @param {Object} user - User object with email, name
 * @returns {Promise<Object>} Send result
 * @throws {Error} If email sending fails
 */
function sendPasswordResetConfirmation(user) {
  logger.info(`📧 Sending password reset confirmation to ${user.email}`);

  return sendMail({
    to: user.email,
    subject: 'Your password has been reset',
    template: 'password-reset-confirmation',
    templateData: {
      name: user.name || 'there',
      resetTime: formatEmailTimestamp(new Date()),
    },
    from: FROM_NOREPLY,
    tags: ['password-reset-confirmation', 'transactional'],
    messageStream: 'outbound',
  });
}

/**
 * Send marketing email (respects user preferences)
 * @param {Object} user - User object with email, name, notify_marketing
 * @param {string} subject - Email subject
 * @param {string} message - Email message content
 * @param {Object} [options] - Additional options (template, templateData)
 * @returns {Promise<Object|null>} Send result or null if user opted out
 */
// eslint-disable-next-line require-await -- signature locked by tests/integration/postmark-email-integration.test.js source-match assertions
async function sendMarketingEmail(user, subject, message, options = {}) {
  const {
    template: selectedTemplate = 'marketing',
    templateData: extraTemplateData = {},
    messageStream: selectedMessageStream = 'broadcasts',
    ctaText,
    ctaLink,
    ...sendOptions
  } = options;

  // Check if user has opted in to marketing emails
  if (user.notify_marketing === false) {
    logger.info(`Skipping marketing email to ${user.email} (user opted out)`);
    return null;
  }

  // Generate secure unsubscribe link with token
  const unsubscribeToken = generateUnsubscribeToken(user.email);
  const unsubscribeLink = `${APP_BASE_URL}/api/auth/unsubscribe?email=${encodeURIComponent(user.email)}&token=${unsubscribeToken}`;

  // Build message with optional CTA button
  let fullMessage = message;
  if (ctaText && ctaLink) {
    fullMessage += `\n\n<div style="margin:24px 0;">${buildEmailButton(safeHttpUrl(ctaLink), ctaText)}</div>`;
  }

  const templateData = {
    ...extraTemplateData,
    name: user.name || 'there',
    title: subject,
    message: fullMessage,
    unsubscribeLink: unsubscribeLink,
  };

  return sendMail({
    ...sendOptions,
    to: user.email,
    subject: subject,
    template: selectedTemplate,
    templateData: templateData,
    from: sendOptions.from || FROM_INFO,
    tags: sendOptions.tags || ['marketing'],
    messageStream: selectedMessageStream,
    unsubscribeUrl: unsubscribeLink,
  });
}

/**
 * Send transactional notification email (respects user preferences)
 * @param {Object} user - User object with email, name, notify_account
 * @param {string} subject - Email subject
 * @param {string} message - Email message content
 * @param {Object} [options] - Additional options (template, templateData)
 * @returns {Promise<Object|null>} Send result or null if user opted out
 */
// eslint-disable-next-line require-await -- signature locked by tests/integration/postmark-email-integration.test.js source-match assertions
async function sendNotificationEmail(user, subject, message, options = {}) {
  const {
    template: selectedTemplate = 'notification',
    templateData: extraTemplateData = {},
    actionUrl: optionActionUrl,
    actionText: optionActionText,
    ...sendOptions
  } = options;

  // Check if user has opted in to account notifications
  if (user.notify_account === false) {
    logger.info(`Skipping notification email to ${user.email} (user opted out)`);
    return null;
  }

  // Build optional CTA section — avoids empty href="" in template when no CTA is needed
  const actionUrl = optionActionUrl || extraTemplateData.actionUrl;
  const actionText = optionActionText || extraTemplateData.actionText;
  const ctaSection =
    actionUrl && actionText && /^https?:\/\//i.test(actionUrl)
      ? `<table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:24px;"><tr><td align="center">${buildEmailButton(actionUrl, actionText)}</td></tr></table>`
      : '';

  const templateData = {
    ...extraTemplateData,
    name: user.name || 'there',
    title: subject,
    message: message,
    preferencesLink: `${APP_BASE_URL}/settings`,
    ctaSection,
  };

  return sendMail({
    ...sendOptions,
    to: user.email,
    subject: subject,
    template: selectedTemplate,
    templateData: templateData,
    from: sendOptions.from || FROM_SUPPORT,
    tags: sendOptions.tags || ['notification', 'transactional'],
    messageStream: sendOptions.messageStream || 'outbound',
  });
}

/**
 * Check if Postmark is properly configured and enabled
 * @returns {boolean} True if Postmark is ready to use
 */
function isPostmarkEnabled() {
  return POSTMARK_ENABLED;
}

/**
 * Get Postmark configuration status
 * @returns {Object} Configuration status
 */
function getPostmarkStatus() {
  return {
    enabled: POSTMARK_ENABLED,
    from: POSTMARK_FROM,
    appBaseUrl: APP_BASE_URL,
    apiKeyConfigured: !!POSTMARK_API_KEY,
  };
}

module.exports = {
  // Core email functions
  sendMail,
  sendVerificationEmail,
  sendPasswordResetEmail,
  sendPasswordResetConfirmation,
  sendWelcomeEmail,
  sendMarketingEmail,
  sendNotificationEmail,

  // Named sender address constants
  // Use these when calling sendMail() directly to ensure the correct from address
  FROM_NOREPLY,
  FROM_HELLO,
  FROM_BILLING,
  FROM_SUPPORT,
  FROM_INFO,
  FROM_ADMIN,

  // Status and utility functions
  isPostmarkEnabled,
  getPostmarkStatus,
  loadEmailTemplate,
  formatEmailTimestamp,
  RAW_HTML_TEMPLATE_KEYS,
  generateUnsubscribeToken,
  verifyUnsubscribeToken,
};
