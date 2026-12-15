'use strict';

const fs = require('fs');
const path = require('path');
const { buildEmailButton } = require('./emailComponents');

const APP_BASE_URL = process.env.APP_BASE_URL || process.env.BASE_URL || 'http://localhost:3000';
const SUPPORT_EMAIL = process.env.SUPPORT_EMAIL || 'support@event-flow.co.uk';
const HELLO_EMAIL = process.env.HELLO_EMAIL || 'hello@event-flow.co.uk';

const TEMPLATES_DIR = path.join(__dirname, '..', 'email-templates');

const CATEGORY_LABELS = {
  account: 'Account/security',
  welcome: 'Welcome/onboarding',
  marketing: 'Marketing/newsletter',
  supplier: 'Supplier/admin',
  partner: 'Partner',
  billing: 'Billing/subscription',
};

const PREHEADERS = {
  verification: 'Confirm your email address to finish setting up your Event-Flow.co.uk account.',
  'password-reset':
    'Use this secure link to reset your Event-Flow.co.uk password. It expires in 1 hour.',
  'password-reset-confirmation': 'Your Event-Flow.co.uk password was changed successfully.',
  welcome: 'Your Event-Flow.co.uk account is ready.',
  'welcome-customer': 'Your event planning dashboard is ready.',
  'welcome-supplier': 'Complete your supplier profile and prepare to receive enquiries.',
  marketing: 'See the latest Event-Flow.co.uk updates and planning improvements.',
  notification: 'You have a new Event-Flow.co.uk account update.',
  'new-message': 'You have a new message on Event-Flow.co.uk.',
  'new-enquiry': 'A customer has sent you an enquiry on Event-Flow.co.uk.',
  'supplier-enquiry-reply': 'A supplier has replied to your enquiry on Event-Flow.co.uk.',
  'action-prompts': 'Review the supplier profile improvements recommended by Event-Flow.co.uk.',
  'newsletter-confirm': 'Confirm your subscription to receive Event-Flow.co.uk updates.',
  'newsletter-welcome': 'You are subscribed to Event-Flow.co.uk updates.',
  'partner-welcome': 'Your referral code and partner dashboard are ready.',
  'supplier-verification-status': 'Your supplier verification status has been updated.',
  'subscription-activated': 'Your supplier subscription is now active.',
  'subscription-cancelled': 'Your supplier subscription cancellation has been confirmed.',
  'subscription-upgraded': 'Your supplier subscription has been upgraded.',
  'subscription-downgrade-scheduled': 'Your supplier subscription downgrade has been scheduled.',
  'subscription-payment-failed':
    'Please update your payment method to keep your supplier features active.',
  'subscription-renewal-reminder': 'Your supplier subscription renewal is coming up.',
  'subscription-trial-ending': 'Your supplier subscription trial is ending soon.',
  'support-ticket-reply': 'The Event-Flow.co.uk Support Team has replied to your ticket.',
  'contact-enquiry-reply': 'Event-Flow.co.uk has replied to your enquiry.',
  'review-request': 'You have been invited to share your experience on Event-Flow.co.uk.',
};

const META = {
  verification: {
    category: 'account',
    purpose: 'Email address verification',
    variables: ['name', 'verificationLink'],
  },
  'password-reset': {
    category: 'account',
    purpose: 'Password reset link',
    variables: ['name', 'resetLink'],
  },
  'password-reset-confirmation': {
    category: 'account',
    purpose: 'Password reset confirmation',
    variables: ['name', 'resetTime'],
  },
  welcome: {
    category: 'welcome',
    purpose: 'Generic verified account welcome',
    variables: ['name'],
  },
  'welcome-customer': {
    category: 'welcome',
    purpose: 'Customer onboarding welcome',
    variables: ['name'],
  },
  'welcome-supplier': {
    category: 'welcome',
    purpose: 'Supplier onboarding welcome',
    variables: ['name'],
  },
  marketing: {
    category: 'marketing',
    purpose: 'Marketing or admin campaign update',
    variables: ['name', 'title', 'message', 'unsubscribeLink'],
  },
  notification: {
    category: 'account',
    purpose: 'Transactional account notification',
    variables: ['name', 'title', 'message', 'ctaSection'],
  },
  'new-message': {
    category: 'account',
    purpose: 'New messenger message notification',
    variables: ['senderName', 'contextSuffix', 'previewHtml', 'conversationUrl'],
  },
  'new-enquiry': {
    category: 'account',
    purpose: 'A customer sent a supplier an enquiry or quote request',
    variables: ['senderName', 'enquiryLabel', 'previewHtml', 'enquiryUrl'],
  },
  'supplier-enquiry-reply': {
    category: 'supplier',
    purpose: "A supplier's reply to a customer enquiry, sent from the supplier dashboard",
    variables: ['customerName', 'supplierName', 'replyMessageHtml'],
  },
  'support-ticket-reply': {
    category: 'account',
    purpose: 'Support ticket reply',
    variables: [
      'name',
      'ticketSubject',
      'replyMessageHtml',
      'ticketUrl',
      'supportEmail',
      'preheader',
    ],
  },
  'contact-enquiry-reply': {
    category: 'account',
    purpose: 'Contact form enquiry reply',
    variables: ['name', 'enquirySubject', 'replyMessageHtml', 'supportEmail'],
  },
  'review-request': {
    category: 'supplier',
    purpose: 'Customer review request sent on behalf of a supplier',
    variables: ['name', 'supplierName', 'reviewLink', 'expiresInDays'],
  },
  'action-prompts': {
    category: 'supplier',
    purpose: 'Supplier profile action prompt digest',
    variables: ['name', 'actionsHtml', 'loginUrl', 'managePrefsUrl', 'unsubscribeSection'],
  },
  'newsletter-confirm': {
    category: 'marketing',
    purpose: 'Newsletter double opt-in confirmation',
    variables: ['confirmLink'],
  },
  'newsletter-welcome': {
    category: 'marketing',
    purpose: 'Newsletter welcome',
    variables: ['unsubscribeLink'],
  },
  'partner-welcome': {
    category: 'partner',
    purpose: 'Partner portal welcome and referral code',
    variables: ['name', 'refCode', 'refLink', 'dashboardLink'],
  },
  'supplier-verification-status': {
    category: 'supplier',
    purpose: 'Supplier verification decision update',
    variables: [
      'name',
      'statusTitle',
      'statusMessage',
      'notesSection',
      'dashboardUrl',
      'supportEmail',
      'headerGradient',
      'ctaGradient',
      'ctaText',
    ],
  },
  'subscription-activated': {
    category: 'billing',
    purpose: 'Subscription activation confirmation',
    variables: [
      'name',
      'planName',
      'status',
      'trialRow',
      'renewalDate',
      'amount',
      'billingCycle',
      'features',
    ],
  },
  'subscription-cancelled': {
    category: 'billing',
    purpose: 'Subscription cancellation confirmation',
    variables: ['name', 'planName', 'endDate'],
  },
  'subscription-upgraded': {
    category: 'billing',
    purpose: 'Subscription upgrade confirmation',
    variables: [
      'name',
      'previousPlan',
      'newPlan',
      'effectiveDate',
      'amount',
      'billingCycle',
      'features',
    ],
  },
  'subscription-downgrade-scheduled': {
    category: 'billing',
    purpose: 'Scheduled subscription downgrade confirmation',
    variables: [
      'name',
      'currentPlan',
      'newPlan',
      'currentAmount',
      'newAmount',
      'billingCycle',
      'effectiveDate',
    ],
  },
  'subscription-payment-failed': {
    category: 'billing',
    purpose: 'Failed payment action required',
    variables: ['name', 'planName', 'amount', 'attemptDate', 'nextRetryDate'],
  },
  'subscription-renewal-reminder': {
    category: 'billing',
    purpose: 'Upcoming subscription renewal reminder',
    variables: [
      'name',
      'planName',
      'daysUntilRenewal',
      'daysUntilRenewalLabel',
      'renewalDate',
      'amount',
      'autoRenew',
      'renewalMessage',
      'ctaText',
    ],
  },
  'subscription-trial-ending': {
    category: 'billing',
    purpose: 'Subscription trial ending reminder',
    variables: [
      'name',
      'planName',
      'trialDays',
      'daysLeft',
      'daysLeftLabel',
      'trialEndDate',
      'amount',
      'billingCycle',
    ],
  },
};

function buildSampleData(name) {
  const common = {
    name: 'Amelia Clarke',
    preheader: getPreheader(name),
    supportEmail: SUPPORT_EMAIL,
    baseUrl: APP_BASE_URL,
  };
  const samples = {
    verification: { verificationLink: `${APP_BASE_URL}/verify?token=preview-token` },
    'password-reset': { resetLink: `${APP_BASE_URL}/reset-password?token=preview-token` },
    'password-reset-confirmation': { resetTime: '12 March 2026, 14:30' },
    welcome: {},
    'welcome-customer': {},
    'welcome-supplier': {},
    marketing: {
      title: 'Planning updates from Event-Flow.co.uk',
      message:
        '<p>We have improved supplier discovery and planning tools to help you keep your next event on track.</p><ul><li>Clearer supplier comparison</li><li>Updated planning guidance</li><li>More useful reminders</li></ul>',
      unsubscribeLink: `${APP_BASE_URL}/api/auth/unsubscribe?preview=1`,
    },
    notification: {
      title: 'Your Event-Flow.co.uk notification settings were updated',
      message: 'This is a sample account notification for preview and deliverability review.',
      preferencesLink: `${APP_BASE_URL}/settings`,
      ctaSection: `<table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:24px;"><tr><td align="center">${buildEmailButton(`${APP_BASE_URL}/settings`, 'Review settings')}</td></tr></table>`,
    },
    'support-ticket-reply': {
      name: 'Olivia Hart',
      ticketSubject: 'Question about supplier package approval',
      replyMessageHtml:
        '<p>Thanks for getting in touch. Your package is now with our supplier review team.</p><p>We will update you as soon as the review is complete, usually within one working day.</p>',
      ticketUrl: `${APP_BASE_URL}/support`,
      supportEmail: SUPPORT_EMAIL,
      preheader: 'The Event-Flow.co.uk Support Team has replied to your ticket.',
    },
    'action-prompts': {
      summaryHtml: '<p>Your supplier profile is nearly ready for review.</p>',
      actionsHtml:
        '<ul><li>Add two more portfolio images.</li><li>Confirm your service area.</li></ul>',
      loginUrl: `${APP_BASE_URL}/dashboard/supplier`,
      managePrefsUrl: `${APP_BASE_URL}/settings`,
      unsubscribeSection: ` &middot; <a href="${APP_BASE_URL}/api/auth/unsubscribe?preview=1" style="color:#006D7F;text-decoration:none;font-weight:600;">Unsubscribe from reminders</a>`,
    },
    'newsletter-confirm': {
      confirmLink: `${APP_BASE_URL}/api/newsletter/confirm?token=preview-token`,
    },
    'newsletter-welcome': {
      unsubscribeLink: `${APP_BASE_URL}/newsletter/unsubscribe?email=preview%40example.com`,
    },
    'partner-welcome': {
      refCode: 'EVENTFLOW25',
      refLink: `${APP_BASE_URL}/partner?ref=EVENTFLOW25`,
      dashboardLink: `${APP_BASE_URL}/partner/dashboard`,
    },
    'supplier-verification-status': {
      statusTitle: 'Verification approved',
      statusMessage: 'Your supplier profile has passed review and is ready to receive enquiries.',
      notesSection:
        '<div style="background:#F0FDF4;border:1px solid #BBF7D0;border-radius:10px;padding:12px 14px;margin-bottom:24px;"><strong>Reviewer note:</strong> Portfolio and insurance details look complete.</div>',
      dashboardUrl: `${APP_BASE_URL}/dashboard/supplier`,
      headerGradient: 'linear-gradient(135deg,#059669,#10B981)',
      ctaGradient: 'linear-gradient(135deg,#059669,#10B981)',
      ctaText: 'Open Supplier Dashboard',
    },
    // NOTE: `amount` is always a bare number string (e.g. "29.00") in every
    // billing template below — each template's own markup prepends the "£"
    // symbol (`£{{amount}}`), matching exactly how webhooks/stripeWebhookHandler.js
    // calls (unitAmount / 100).toFixed(2). Including "£" here double-renders it.
    'subscription-activated': {
      planName: 'Professional',
      status: 'Active',
      trialRow: '',
      renewalDate: '12 April 2026',
      amount: '29.00',
      billingCycle: 'month',
      features:
        '<li>Unlimited messaging</li><li>Advanced analytics</li><li>Priority listing</li><li>Priority support</li>',
    },
    'subscription-cancelled': {
      planName: 'Professional',
      endDate: '12 April 2026',
    },
    'subscription-upgraded': {
      previousPlan: 'Starter',
      newPlan: 'Professional',
      effectiveDate: '12 March 2026',
      amount: '29.00',
      billingCycle: 'month',
      features: '<li>Unlimited packages</li><li>Priority placement</li>',
    },
    'subscription-downgrade-scheduled': {
      currentPlan: 'Professional',
      newPlan: 'Starter',
      currentAmount: '29.00',
      newAmount: '9.00',
      billingCycle: 'month',
      effectiveDate: '12 April 2026',
    },
    'subscription-payment-failed': {
      planName: 'Professional',
      amount: '29.00',
      attemptDate: '12 March 2026',
      nextRetryDate: '19 March 2026',
    },
    'subscription-renewal-reminder': {
      planName: 'Professional',
      daysUntilRenewal: '3',
      daysUntilRenewalLabel: '3 days',
      renewalDate: '12 April 2026',
      amount: '29.00',
      autoRenew: 'Enabled',
      renewalMessage: 'Your subscription will renew automatically.',
      ctaText: 'Manage Subscription',
    },
    'subscription-trial-ending': {
      planName: 'Professional',
      trialDays: '14',
      daysLeft: '3',
      daysLeftLabel: '3 days',
      trialEndDate: '19 March 2026',
      amount: '29.00',
      billingCycle: 'month',
    },
    'new-message': {
      senderName: 'Jordan Lee',
      contextSuffix: ' about "Wedding catering enquiry"',
      previewHtml:
        'Hi! Just checking if you have availability for a 120-guest wedding in June — could you send over a quote?',
      conversationUrl: `${APP_BASE_URL}/messenger/?conversation=preview-convo-id`,
    },
    'new-enquiry': {
      senderName: 'Jordan Lee',
      enquiryLabel: 'a quote request',
      previewHtml:
        'Hi! Are you free for a 120-guest wedding on 12 June? Could you send over a quote?',
      enquiryUrl: `${APP_BASE_URL}/dashboard/supplier#sdh-enquiries`,
    },
    'supplier-enquiry-reply': {
      customerName: 'Jordan Lee',
      supplierName: 'Bloom & Co Florists',
      replyMessageHtml:
        '<p>Thanks for getting in touch. We are free on 12 June and would love to quote.</p><p>Could you tell us the venue and how many tables you have?</p>',
    },
    'contact-enquiry-reply': {
      name: 'Jordan Lee',
      enquirySubject: 'Question about listing a venue',
      replyMessageHtml:
        '<p>Thanks for reaching out — venues can list for free during our launch period.</p><p>Let us know if you have any other questions!</p>',
      supportEmail: SUPPORT_EMAIL,
    },
    'review-request': {
      supplierName: 'Bloom & Co Florists',
      reviewLink: `${APP_BASE_URL}/review-request/preview-token`,
      expiresInDays: '14',
    },
  };
  return { ...common, ...(samples[name] || {}) };
}

function listTemplateNames() {
  return fs
    .readdirSync(TEMPLATES_DIR)
    .filter(file => file.endsWith('.html'))
    .map(file => path.basename(file, '.html'))
    .sort();
}

function isKnownTemplate(name) {
  return (
    typeof name === 'string' && /^[a-z0-9_-]+$/.test(name) && listTemplateNames().includes(name)
  );
}

function getPreheader(name) {
  return PREHEADERS[name] || 'An update from Event-Flow.co.uk.';
}

function getTemplateDetails(name) {
  if (!isKnownTemplate(name)) {
    return null;
  }
  const meta = META[name] || {
    category: 'account',
    purpose: 'Event-Flow.co.uk email template',
    variables: [],
  };
  return {
    name,
    filePath: `email-templates/${name}.html`,
    category: meta.category,
    categoryLabel: CATEGORY_LABELS[meta.category] || meta.category,
    purpose: meta.purpose,
    variables: meta.variables,
    preheader: getPreheader(name),
    sampleData: buildSampleData(name),
  };
}

function listTemplateDetails() {
  return listTemplateNames().map(getTemplateDetails).filter(Boolean);
}

function stripHtml(value) {
  // Repeat until nothing changes, so a tag rebuilt out of the pieces left behind is removed too.
  let text = String(value || '');
  let previous = null;
  do {
    previous = text;
    text = text
      .replace(/<style[\s\S]*?<\/style[^>]*>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script[^>]*>/gi, ' ')
      .replace(/<[^>]+>/g, ' ');
  } while (text !== previous);

  // &amp; goes last so "&amp;lt;" ends up as the text "&lt;" and is not decoded a second time.
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/**
 * Plain-text bodies per template. Each builder receives the sample data merged
 * with the real send data and returns the lines that follow the greeting.
 * Templates without an entry use `defaultPlainTextBody`.
 */
const PLAIN_TEXT_BODIES = {
  verification: m => [
    'Confirm your email address to finish setting up your Event-Flow.co.uk account.',
    '',
    `Confirm your email: ${m.verificationLink}`,
    '',
    'If you did not create an Event-Flow.co.uk account, you can ignore this email.',
  ],
  'password-reset': m => [
    'Use this secure link to reset your Event-Flow.co.uk password. It expires in 1 hour.',
    '',
    `Reset your password: ${m.resetLink}`,
    '',
    'If you did not request this reset, ignore this email and your password will stay unchanged.',
  ],
  'password-reset-confirmation': m => [
    `Your Event-Flow.co.uk password was changed successfully${m.resetTime ? ` at ${m.resetTime}` : ''}.`,
    '',
    `If this was not you, contact ${SUPPORT_EMAIL} immediately.`,
  ],
  'welcome-customer': () => [
    'Your event planning dashboard is ready.',
    '',
    `Start planning: ${APP_BASE_URL}/dashboard/customer`,
    '',
    `Need help? Email ${HELLO_EMAIL}.`,
  ],
  welcome: () => [
    'Your event planning dashboard is ready.',
    '',
    `Start planning: ${APP_BASE_URL}/start`,
    '',
    `Need help? Email ${HELLO_EMAIL}.`,
  ],
  'welcome-supplier': () => [
    'Complete your supplier profile and prepare to receive enquiries.',
    '',
    `Open your supplier dashboard: ${APP_BASE_URL}/dashboard/supplier`,
    '',
    `Need support? Email ${SUPPORT_EMAIL}.`,
  ],
  'partner-welcome': m => [
    `Your referral code is ${m.refCode}.`,
    '',
    `Referral link: ${m.refLink}`,
    `Partner dashboard: ${m.dashboardLink}`,
  ],
  'supplier-verification-status': m => [
    m.statusTitle,
    stripHtml(m.statusMessage),
    stripHtml(m.notesSection),
    '',
    `${m.ctaText || 'Open dashboard'}: ${m.dashboardUrl}`,
    '',
    `Questions? Email ${m.supportEmail || SUPPORT_EMAIL}.`,
  ],
  'support-ticket-reply': m => [
    'We’ve replied to your support ticket.',
    '',
    `Ticket: ${m.ticketSubject}`,
    '',
    stripHtml(m.replyMessageHtml),
    '',
    `View your ticket: ${m.ticketUrl}`,
    '',
    `The Event-Flow.co.uk Support Team — ${m.supportEmail || SUPPORT_EMAIL}`,
  ],
  'contact-enquiry-reply': m => [
    'We’ve replied to your enquiry.',
    '',
    `Enquiry: ${m.enquirySubject}`,
    '',
    stripHtml(m.replyMessageHtml),
    '',
    `Contact us again: ${APP_BASE_URL}/contact`,
    '',
    `The Event-Flow.co.uk Team — ${m.supportEmail || SUPPORT_EMAIL}`,
  ],
  'review-request': m => [
    `${m.supplierName} invited you to leave a review on Event-Flow.co.uk.`,
    '',
    `Leave a review: ${m.reviewLink}`,
    '',
    `This link expires in ${m.expiresInDays} days.`,
  ],
  marketing: m => [m.title, '', stripHtml(m.message), '', `Unsubscribe: ${m.unsubscribeLink}`],
  'newsletter-confirm': m => [
    'Confirm your subscription to receive Event-Flow.co.uk updates.',
    '',
    `Confirm subscription: ${m.confirmLink}`,
  ],
  'newsletter-welcome': m => [
    'You are now subscribed to Event-Flow.co.uk updates.',
    '',
    `Browse suppliers: ${APP_BASE_URL}/suppliers`,
    '',
    `Unsubscribe: ${m.unsubscribeLink}`,
  ],
  'subscription-payment-failed': m => [
    `We could not collect £${m.amount} for your ${m.planName} supplier subscription on ${m.attemptDate}.`,
    '',
    `Your premium features are paused. Update your payment method to restore them straight away — we'll also automatically retry the charge on ${m.nextRetryDate}.`,
    '',
    `Manage billing: ${APP_BASE_URL}/supplier/subscription`,
    '',
    `Need help? Email ${SUPPORT_EMAIL}.`,
  ],
  'subscription-activated': m => [
    `Your ${m.planName} supplier subscription is active.`,
    '',
    `Amount: £${m.amount}/${m.billingCycle}`,
    `Next billing date: ${m.renewalDate}`,
    '',
    `Manage subscription: ${APP_BASE_URL}/supplier/subscription`,
  ],
  'subscription-cancelled': m => [
    `Your ${m.planName} supplier subscription cancellation has been confirmed.`,
    '',
    `Access remains available until: ${m.endDate}`,
    '',
    `Manage subscription: ${APP_BASE_URL}/supplier/subscription`,
  ],
  'subscription-upgraded': m => [
    `Your Event-Flow.co.uk plan has been upgraded from ${m.previousPlan} to ${m.newPlan}.`,
    '',
    `Effective date: ${m.effectiveDate}`,
    `Amount: £${m.amount}/${m.billingCycle}`,
    '',
    `Open your dashboard: ${APP_BASE_URL}/dashboard/supplier`,
  ],
  'subscription-downgrade-scheduled': m => [
    `Your Event-Flow.co.uk plan will change from ${m.currentPlan} to ${m.newPlan} on ${m.effectiveDate}.`,
    `You keep your ${m.currentPlan} features until then.`,
    '',
    `Current billing: £${m.currentAmount}/${m.billingCycle}`,
    `New billing: £${m.newAmount}/${m.billingCycle}`,
    '',
    `Manage subscription: ${APP_BASE_URL}/supplier/subscription`,
  ],
  'subscription-renewal-reminder': m => [
    `Your ${m.planName} subscription renews in ${m.daysUntilRenewalLabel}, on ${m.renewalDate}.`,
    '',
    `Amount: £${m.amount}`,
    `Auto-renew: ${m.autoRenew}`,
    '',
    m.renewalMessage,
    '',
    `Manage subscription: ${APP_BASE_URL}/supplier/subscription`,
  ],
  'subscription-trial-ending': m => [
    `Your ${m.trialDays}-day free trial of ${m.planName} ends in ${m.daysLeftLabel}, on ${m.trialEndDate}.`,
    '',
    `After the trial your paid subscription begins automatically: £${m.amount}/${m.billingCycle}. You can cancel before ${m.trialEndDate} at no charge.`,
    '',
    `Manage subscription: ${APP_BASE_URL}/supplier/subscription`,
  ],
  'supplier-enquiry-reply': m => [
    `Hi ${m.customerName}, ${m.supplierName} has replied to your enquiry on Event-Flow.co.uk:`,
    '',
    stripHtml(m.replyMessageHtml),
    '',
    `Reply to this email to answer ${m.supplierName} directly.`,
  ],
  'new-enquiry': m => [
    `${m.senderName} sent you ${m.enquiryLabel} through your Event-Flow.co.uk profile:`,
    '',
    `"${stripHtml(m.previewHtml)}"`,
    '',
    `View the enquiry: ${m.enquiryUrl}`,
    '',
    'Reply to them directly using the contact details in the enquiry.',
  ],
  'new-message': m => {
    const contextText = m.contextSuffix ? ` ${stripHtml(m.contextSuffix)}` : '';
    return [
      `${m.senderName} sent you a message${contextText}:`,
      '',
      `"${stripHtml(m.previewHtml)}"`,
      '',
      `View conversation: ${m.conversationUrl}`,
    ];
  },
};

/**
 * Fallback plain-text body for templates without a curated one.
 * @param {Object} m - Merged template data
 * @param {string} name - Template name
 * @returns {string[]} Lines after the greeting
 */
const defaultPlainTextBody = (m, name) => [
  m.title || getPreheader(name),
  '',
  stripHtml(m.message || m.statusMessage || ''),
  '',
  `Open Event-Flow.co.uk: ${APP_BASE_URL}`,
];

/**
 * Render the plain-text alternative of a local template.
 * @param {string} name - Template name
 * @param {Object} [data] - Real send data; missing keys fall back to sample data
 * @returns {string} Plain text with no HTML and no unresolved placeholders
 */
function renderPlainTextTemplate(name, data = {}) {
  const merged = { ...buildSampleData(name), ...data };
  const body = Object.hasOwn(PLAIN_TEXT_BODIES, name)
    ? PLAIN_TEXT_BODIES[name](merged)
    : defaultPlainTextBody(merged, name);
  const lines = ['Event-Flow.co.uk', '', `Hi ${merged.name || 'there'},`, '', ...body];
  return lines
    .filter((line, index, arr) => line !== '' || arr[index - 1] !== '')
    .join('\n')
    .replace(/\{\{[^}]+\}\}/g, '')
    .trim();
}

module.exports = {
  TEMPLATES_DIR,
  CATEGORY_LABELS,
  PREHEADERS,
  listTemplateNames,
  listTemplateDetails,
  getTemplateDetails,
  getPreheader,
  buildSampleData,
  renderPlainTextTemplate,
  isKnownTemplate,
  stripHtml,
};
