/**
 * Stripe Webhook Handler
 * Processes webhook events from Stripe for subscriptions, invoices, and payments
 */

'use strict';
const logger = require('../utils/logger.js');
const { logSafe } = require('../utils/logSafe');

const subscriptionService = require('../services/subscriptionService');
const paymentService = require('../services/paymentService');
const dbUnified = require('../db-unified');
const { uid } = require('../store');
const postmark = require('../utils/postmark');
const { normalisePlanRequest } = require('../config/billingPlans');
const { renderDetailRow } = require('../utils/emailComponents');
const { subscriptionPeriod, invoiceSubscriptionId } = require('../utils/stripeShapes');
const { fetchCurrent, ENDED_STATUSES } = require('../utils/stripeCurrent');

function timestampToIso(timestamp) {
  return timestamp ? new Date(timestamp * 1000).toISOString() : null;
}

/** The status our records hold for a Stripe one they have no name for. */
const RECORD_STATUS = { incomplete: 'unpaid', paused: 'unpaid', incomplete_expired: 'canceled' };

function recordStatus(stripeStatus) {
  return RECORD_STATUS[stripeStatus] || stripeStatus;
}

/**
 * The subscription as it stands in Stripe, or the event's copy if Stripe cannot
 * say. `status` is set only when it is current and our records can hold it.
 */
async function currentSubscription(snapshot) {
  const current = await fetchCurrent('subscriptions', snapshot.id);
  if (!current) {
    return { subscription: snapshot, status: null, ended: false };
  }
  return {
    // Newer API versions dropped `discount`; keep the one the event carried.
    subscription: {
      ...('discount' in snapshot && { discount: snapshot.discount }),
      ...current,
    },
    status: recordStatus(current.status),
    ended: ENDED_STATUSES.includes(current.status),
  };
}

function sumAmounts(entries) {
  return (entries || []).reduce((total, entry) => total + (entry.amount || 0), 0);
}

/**
 * Format an internal plan tier key into a human-readable display name.
 * @param {string} tier - Internal tier key ('free' | 'pro' | 'pro_plus')
 * @returns {string} Display name, e.g. 'Pro Plus'
 */
function formatPlanName(tier) {
  const names = {
    free: 'Free',
    pro: 'Pro',
    pro_plus: 'Pro Plus',
  };
  return names[tier] || tier || 'Unknown';
}

/**
 * "1 day" / "3 days". Email subjects and bodies both use this so a reminder
 * never says "1 days".
 * @param {number} count
 * @returns {string}
 */
function formatDayCount(count) {
  return `${count} day${count === 1 ? '' : 's'}`;
}

/**
 * HTML feature list items per plan tier, used in the subscription-activated email.
 * Each value is a set of <li> fragments for the {{features}} template slot.
 */
const PLAN_EMAIL_FEATURES = {
  free: '<li>Basic messaging</li><li>Standard listing</li>',
  pro: '<li>Unlimited messaging</li><li>Advanced analytics</li><li>Priority listing</li><li>Priority support</li>',
  pro_plus:
    '<li>Unlimited messaging</li><li>Advanced analytics</li><li>Priority listing</li>' +
    '<li>Priority support</li><li>Custom branding</li><li>Homepage carousel</li>',
};

/**
 * Resolve a Stripe plan identifier to an internal tier key.
 *
 * Resolution order (most to least authoritative):
 *   1. Exact match on a canonical planId value (set in Stripe metadata by the checkout session).
 *      Accepted values: 'pro', 'pro_plus', 'pro_monthly', 'pro_yearly',
 *                       'pro_plus_monthly', 'pro_plus_yearly'
 *   2. Canonical billing-plan aliases such as "Pro Plus" / "professional_plus".
 *   3. Substring heuristic on the lower-cased name as a last-resort fallback.
 *      Pro Plus variants are checked before Pro to prevent false matches.
 *
 * @param {string} planName - Raw plan identifier from Stripe metadata or price nickname
 * @returns {string} Canonical tier: 'pro_plus' | 'pro' | 'free'
 */
function resolvePlanTier(planName) {
  const raw = (planName || '').trim();
  const lc = raw.toLowerCase();

  // 1. Exact match on known canonical planId values (set by checkout session metadata)
  const exactMap = {
    pro: 'pro',
    pro_monthly: 'pro',
    pro_yearly: 'pro',
    pro_plus: 'pro_plus',
    pro_plus_monthly: 'pro_plus',
    pro_plus_yearly: 'pro_plus',
  };
  if (Object.prototype.hasOwnProperty.call(exactMap, lc)) {
    return exactMap[lc];
  }

  const normalized = normalisePlanRequest(raw);
  if (normalized) {
    return normalized.planId;
  }

  // 3. Substring heuristic fallback — check Pro Plus variants before Pro to avoid false matches
  if (
    lc.includes('pro_plus') ||
    lc.includes('pro plus') ||
    lc.includes('professional plus') ||
    lc.includes('proplus') ||
    lc.includes('pro+')
  ) {
    return 'pro_plus';
  }
  if (lc.includes('pro')) {
    logger.info(
      `resolvePlanTier: falling back to substring match for "${logSafe(raw)}". ` +
        'Set metadata.planId on the Stripe subscription for deterministic tier mapping.'
    );
    return 'pro';
  }
  return 'free';
}

/**
 * Handle invoice.created event
 * @param {Object} invoice - Stripe invoice object
 */
async function handleInvoiceCreated(invoice) {
  logger.info('Processing invoice.created:', logSafe(invoice.id));

  const subscription = await subscriptionService.getSubscriptionByStripeId(
    invoiceSubscriptionId(invoice)
  );

  if (!subscription) {
    logger.warn('Subscription not found for invoice:', logSafe(invoice.id));
    return;
  }

  // Create invoice record in database
  const lineItems = invoice.lines.data.map(line => ({
    name: line.description || 'Subscription',
    description: line.description || '',
    quantity: line.quantity || 1,
    unitPrice: line.amount / 100, // Convert from cents
    amount: line.amount / 100,
  }));

  const invoiceRecord = {
    id: uid('inv'),
    subscriptionId: subscription.id,
    userId: subscription.userId,
    stripeInvoiceId: invoice.id,
    // Omitted when absent (API 2025-03-31 dropped it): the schema wants a string.
    ...(invoice.payment_intent && { stripePaymentIntentId: invoice.payment_intent }),
    amount: invoice.total / 100,
    currency: invoice.currency,
    status: invoice.status === 'paid' ? 'paid' : 'open',
    dueDate: invoice.due_date ? new Date(invoice.due_date * 1000).toISOString() : null,
    lineItems,
    subtotal: invoice.subtotal / 100,
    tax: (invoice.tax ?? sumAmounts(invoice.total_taxes)) / 100,
    discount: (invoice.discount ?? sumAmounts(invoice.total_discount_amounts)) / 100,
    attemptCount: 0,
    metadata: {
      stripeInvoiceNumber: invoice.number || '',
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  await dbUnified.insertOne('invoices', invoiceRecord);
}

/**
 * Handle invoice.payment_succeeded event
 * @param {Object} invoice - Stripe invoice object
 */
async function handleInvoicePaymentSucceeded(invoice) {
  logger.info('Processing invoice.payment_succeeded:', logSafe(invoice.id));

  const subscription = await subscriptionService.getSubscriptionByStripeId(
    invoiceSubscriptionId(invoice)
  );

  if (!subscription) {
    logger.warn('Subscription not found for invoice:', logSafe(invoice.id));
    return;
  }

  // Update invoice status
  const invoices = await dbUnified.read('invoices');
  const invoiceRecord = invoices.find(inv => inv.stripeInvoiceId === invoice.id);

  if (invoiceRecord) {
    await dbUnified.updateOne(
      'invoices',
      { stripeInvoiceId: invoice.id },
      {
        $set: {
          status: 'paid',
          paidAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      }
    );

    // Add billing record to subscription
    await subscriptionService.addBillingRecord(subscription.id, {
      invoiceId: invoiceRecord.id,
      amount: invoice.total / 100,
      currency: invoice.currency,
      paid: true,
      date: new Date().toISOString(),
    });
  }

  // Update subscription status to active if it was past_due. A trial's £0
  // invoice does not end the trial.
  const amountPaid = typeof invoice.amount_paid === 'number' ? invoice.amount_paid : invoice.total;
  // An old invoice's payment says nothing about whether later ones were paid.
  const needsActivating =
    subscription.status === 'past_due' || (subscription.status === 'trialing' && amountPaid > 0);
  const stripeNow = needsActivating
    ? await fetchCurrent('subscriptions', invoiceSubscriptionId(invoice))
    : null;
  if (needsActivating && (!stripeNow || stripeNow.status === 'active')) {
    await subscriptionService.updateSubscription(subscription.id, {
      status: 'active',
    });
  }

  // Update billing dates from the line reaching furthest: after a plan change
  // the proration lines for the old period come first, and a credit for unused
  // time can reach past the new period. Never move backwards, so an old invoice
  // paid late cannot end a newer period.
  const [latest] = invoice.lines.data
    .filter(line => line.period && !(line.amount < 0))
    .sort((a, b) => b.period.end - a.period.end);
  const storedEnd = Date.parse(subscription.currentPeriodEnd) || 0;
  if (latest && latest.period.end * 1000 >= storedEnd) {
    await subscriptionService.updateBillingDates(
      subscription.id,
      new Date(latest.period.start * 1000),
      new Date(latest.period.end * 1000)
    );
  }

  // Award partner subscription bonus for first successful payment (non-blocking)
  // Skip trial activations and £0/free invoices — only award on real paid invoices
  try {
    if (amountPaid > 0) {
      const partnerService = require('../services/partnerService');
      await partnerService.awardSubscriptionBonus(subscription.userId);
    } else {
      logger.info(`Partner subscription bonus skipped: zero-amount invoice ${logSafe(invoice.id)}`);
    }
  } catch (_pe) {
    logger.warn('Partner subscription bonus award failed (non-blocking):', _pe.message);
  }
}

/**
 * Handle invoice.payment_failed event
 * @param {Object} invoice - Stripe invoice object
 */
async function handleInvoicePaymentFailed(invoice) {
  logger.info('Processing invoice.payment_failed:', logSafe(invoice.id));

  const subscription = await subscriptionService.getSubscriptionByStripeId(
    invoiceSubscriptionId(invoice)
  );

  if (!subscription) {
    logger.warn('Subscription not found for invoice:', logSafe(invoice.id));
    return;
  }

  // Update invoice status and attempt count
  const invoices = await dbUnified.read('invoices');
  const invoiceRecord = invoices.find(inv => inv.stripeInvoiceId === invoice.id);

  // A late or retried failure must not reopen a paid invoice or a cancelled plan.
  const invoiceNow = await fetchCurrent('invoices', invoice.id);
  const stripeNow = await fetchCurrent('subscriptions', invoiceSubscriptionId(invoice));
  // An older invoice can stay open after a later one has been paid.
  const latestInvoice = stripeNow?.latest_invoice?.id || stripeNow?.latest_invoice;
  const overtaken =
    ['active', 'trialing'].includes(stripeNow?.status) &&
    Boolean(latestInvoice) &&
    latestInvoice !== invoice.id;
  if (
    subscription.status === 'canceled' ||
    invoiceRecord?.status === 'paid' ||
    ['paid', 'void'].includes(invoiceNow?.status) ||
    overtaken
  ) {
    logger.info(`Ignoring stale payment failure for invoice ${logSafe(invoice.id)}`);
    return;
  }

  if (invoiceRecord) {
    await dbUnified.updateOne(
      'invoices',
      { stripeInvoiceId: invoice.id },
      {
        $set: {
          status: 'open',
          attemptCount: (invoiceRecord.attemptCount || 0) + 1,
          nextPaymentAttempt: invoice.next_payment_attempt
            ? new Date(invoice.next_payment_attempt * 1000).toISOString()
            : null,
          updatedAt: new Date().toISOString(),
        },
      }
    );
  }

  // Update subscription status to past_due
  await subscriptionService.updateSubscription(subscription.id, {
    status: 'past_due',
    metadata: {
      ...subscription.metadata,
      lastPaymentFailed: new Date().toISOString(),
      failedInvoiceId: invoice.id,
    },
  });

  // Get user details for notification
  const users = await dbUnified.read('users');
  const user = users.find(u => u.id === subscription.userId);

  if (user) {
    logger.info(
      `Payment failed for user ${logSafe(user.email)}: Invoice ${logSafe(invoice.id)}, Amount: ${invoice.amount_due / 100} ${logSafe(invoice.currency.toUpperCase())}`
    );

    // Send payment failed email using the subscription-payment-failed
    // template. Entitlement is already gone by the time this sends —
    // subscriptionService.updateSubscription's status:'past_due' write above
    // makes isLiveEntitlement() false immediately, no grace window. The
    // "nextRetryDate" below is genuinely informative (Stripe really will
    // retry then), but must not be framed as a deadline before access is
    // lost — it's already lost.
    try {
      const nextRetryDate = invoice.next_payment_attempt
        ? new Date(invoice.next_payment_attempt * 1000).toLocaleDateString('en-GB', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          })
        : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toLocaleDateString('en-GB', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          });

      await postmark.sendMail({
        to: user.email,
        subject: 'Action Required: Your Event-Flow.co.uk Payment Failed',
        template: 'subscription-payment-failed',
        templateData: {
          name: user.name || 'there',
          planName: formatPlanName(subscription.plan),
          amount: (invoice.amount_due / 100).toFixed(2),
          attemptDate: new Date().toLocaleDateString('en-GB', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          }),
          nextRetryDate,
        },
        from: postmark.FROM_BILLING,
        tags: ['payment-failed', 'transactional'],
        messageStream: 'outbound',
      });
      logger.info(`Payment failed email sent to ${user.email}`);
    } catch (emailErr) {
      logger.error('Failed to send payment failed email:', emailErr.message);
    }
  }

  // Handle dunning
  await paymentService.handleFailedPayment(subscription.id, invoice);
}

/**
 * Handle customer.subscription.created event
 * @param {Object} stripeSubscription - Stripe subscription object
 */
async function handleSubscriptionCreated(snapshot) {
  logger.info('Processing customer.subscription.created:', logSafe(snapshot.id));

  const { subscription: stripeSubscription, status, ended } = await currentSubscription(snapshot);
  if (ended) {
    logger.info('Subscription has since ended, ignoring:', logSafe(snapshot.id));
    return;
  }

  // Check if subscription already exists (created by checkout.session.completed)
  // If it does, enrich it with the billing details available from the Stripe event
  const existing = await subscriptionService.getSubscriptionByStripeId(stripeSubscription.id);
  if (existing) {
    logger.info('Subscription already exists, enriching with Stripe billing data:', existing.id);
    const enrichItem = stripeSubscription.items?.data?.[0];
    const enrichInterval = enrichItem?.price?.recurring?.interval || null;
    const enrichPeriod = subscriptionPeriod(stripeSubscription);
    const enrichStart = timestampToIso(enrichPeriod.start);
    const enrichEnd = timestampToIso(enrichPeriod.end);
    const enrichCoupon = stripeSubscription.discount?.coupon || null;
    const enrichUpdates = {
      ...(status && { status }),
      ...(enrichInterval && { billingInterval: enrichInterval }),
      ...(enrichStart && { currentPeriodStart: enrichStart }),
      ...(enrichEnd && { currentPeriodEnd: enrichEnd, nextBillingDate: enrichEnd }),
      ...('discount' in stripeSubscription && {
        discountName: enrichCoupon?.name || enrichCoupon?.id || null,
        discountPercent: enrichCoupon?.percent_off || null,
      }),
    };
    await subscriptionService.updateSubscription(existing.id, enrichUpdates);
    return;
  }

  // Find user by Stripe customer ID
  const payments = await dbUnified.read('payments');
  const payment = payments.find(p => p.stripeCustomerId === stripeSubscription.customer);

  if (!payment) {
    logger.warn('User not found for Stripe customer:', logSafe(stripeSubscription.customer));
    return;
  }

  // Determine plan from metadata.planId (canonical, set by checkout session) first,
  // then fall back to planName/price nickname for older subscriptions
  const planId =
    stripeSubscription.metadata?.planId ||
    stripeSubscription.metadata?.planName ||
    stripeSubscription.items?.data?.[0]?.price?.nickname ||
    '';
  const plan = resolvePlanTier(planId);

  // Create subscription record
  const trialEnd = stripeSubscription.trial_end
    ? new Date(stripeSubscription.trial_end * 1000)
    : null;

  const priceItem = stripeSubscription.items?.data?.[0];
  const billingInterval = priceItem?.price?.recurring?.interval || null;
  const period = subscriptionPeriod(stripeSubscription);
  const currentPeriodStart = timestampToIso(period.start);
  const currentPeriodEnd = timestampToIso(period.end);
  const discountCoupon = stripeSubscription.discount?.coupon || null;
  const discountName = discountCoupon?.name || discountCoupon?.id || null;
  const discountPercent = discountCoupon?.percent_off || null;

  await subscriptionService.createSubscription({
    userId: payment.userId,
    plan,
    stripeSubscriptionId: stripeSubscription.id,
    stripeCustomerId: stripeSubscription.customer,
    status,
    trialEnd,
    billingInterval,
    currentPeriodStart,
    currentPeriodEnd,
    discountName,
    discountPercent,
  });

  // Send subscription activated email
  try {
    const users = await dbUnified.read('users');
    const user = users.find(u => u.id === payment.userId);
    if (user) {
      const item = stripeSubscription.items?.data?.[0];
      const unitAmount = item?.price?.unit_amount ?? 0;
      const emailBillingInterval = item?.price?.recurring?.interval ?? 'month';
      const amount = (unitAmount / 100).toFixed(2);

      const trialDaysCount = trialEnd
        ? Math.round((trialEnd - new Date()) / (1000 * 60 * 60 * 24))
        : 0;

      const renewalDate = trialEnd
        ? trialEnd.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
        : period.end
          ? new Date(period.end * 1000).toLocaleDateString('en-GB', {
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            })
          : 'N/A';

      const status = trialEnd ? 'Trial' : 'Active';
      const features = PLAN_EMAIL_FEATURES[plan] || PLAN_EMAIL_FEATURES.free;
      // Only show a "Trial period" row when there actually was one — showing
      // "Trial period: 0 days" on a direct paid activation reads as if a
      // trial existed and already ran out, which is confusing.
      const trialRow =
        trialDaysCount > 0 ? renderDetailRow('Trial period', formatDayCount(trialDaysCount)) : '';

      await postmark.sendMail({
        to: user.email,
        subject: `Welcome to Event-Flow.co.uk ${formatPlanName(plan)}! Your subscription is active`,
        template: 'subscription-activated',
        templateData: {
          name: user.name || 'there',
          planName: formatPlanName(plan),
          status,
          trialRow,
          renewalDate,
          amount,
          billingCycle: emailBillingInterval,
          features,
        },
        from: postmark.FROM_BILLING,
        tags: ['subscription-activated', 'transactional'],
        messageStream: 'outbound',
      });
      logger.info(`Subscription activated email sent to ${user.email}`);
    }
  } catch (emailErr) {
    logger.error('Failed to send subscription activated email:', emailErr.message);
  }
}

/**
 * Handle customer.subscription.updated event
 * @param {Object} stripeSubscription - Stripe subscription object
 */
async function handleSubscriptionUpdated(snapshot) {
  logger.info('Processing customer.subscription.updated:', logSafe(snapshot.id));

  const subscription = await subscriptionService.getSubscriptionByStripeId(snapshot.id);

  if (!subscription) {
    logger.warn('Subscription not found:', logSafe(snapshot.id));
    return;
  }

  const { subscription: stripeSubscription, ended } = await currentSubscription(snapshot);
  // Nothing is left to change, and the plan must not come back from metadata.
  if (ended && subscription.status === 'canceled') {
    return;
  }

  // Update subscription status and dates
  const period = subscriptionPeriod(stripeSubscription);
  const periodStart = timestampToIso(period.start);
  const periodEnd = timestampToIso(period.end);
  const updates = { status: recordStatus(stripeSubscription.status) };
  if (periodStart) {
    updates.currentPeriodStart = periodStart;
  }
  if (periodEnd) {
    updates.currentPeriodEnd = periodEnd;
    updates.nextBillingDate = periodEnd;
  }

  // Billing interval
  const updatedItem = stripeSubscription.items?.data?.[0];
  const updatedInterval = updatedItem?.price?.recurring?.interval;
  if (updatedInterval) {
    updates.billingInterval = updatedInterval;
  }

  // Discount / coupon
  const updatedCoupon = stripeSubscription.discount?.coupon || null;
  if ('discount' in stripeSubscription) {
    updates.discountName = updatedCoupon?.name || updatedCoupon?.id || null;
    updates.discountPercent = updatedCoupon?.percent_off || null;
  }

  if (stripeSubscription.canceled_at) {
    updates.canceledAt = timestampToIso(stripeSubscription.canceled_at);
  }

  // Detect an explicit plan change pushed via Stripe metadata — this is how
  // both a downgrade Subscription Schedule's second phase (see
  // routes/subscriptions-v2.js scheduleDowngradeToLowerPaidPlan) and a direct
  // admin/manual metadata edit surface here. Prefer metadata.planId
  // (canonical) then planName/nickname as fallback.
  const planIdentifier =
    stripeSubscription.metadata?.planId ||
    stripeSubscription.metadata?.planName ||
    stripeSubscription.items?.data?.[0]?.price?.nickname ||
    '';
  const metadataPlan = planIdentifier ? resolvePlanTier(planIdentifier) : null;

  const hasActiveDowngradeSchedule = Boolean(
    subscription.pendingPlan && subscription.metadata?.stripeScheduleId
  );

  if (subscription.pendingPlan && metadataPlan === subscription.pendingPlan) {
    // The downgrade schedule's second phase has taken effect: Stripe swapped
    // to the new (lower) price and updated the subscription's metadata to
    // match. The subscription itself was never cancelled, so billing carries
    // on uninterrupted at the new price from here.
    updates.plan = subscription.pendingPlan;
    updates.pendingPlan = null;
    updates.cancelAtPeriodEnd = false;
    updates.metadata = { ...subscription.metadata, stripeScheduleId: null };
    logger.info(
      `Applying scheduled downgrade for subscription ${subscription.id}: ` +
        `${subscription.plan} → ${subscription.pendingPlan}`
    );
  } else if (
    !hasActiveDowngradeSchedule &&
    subscription.cancelAtPeriodEnd &&
    !stripeSubscription.cancel_at_period_end &&
    subscription.pendingPlan
  ) {
    // Legacy path: a downgrade-to-free whose cancellation got lifted before
    // it took effect (e.g. reactivated from the Stripe dashboard). Excluded
    // whenever a downgrade schedule is active — cancel_at_period_end on the
    // subscription itself is always false in that flow (the schedule, not a
    // cancellation, is what's pending), so this branch would otherwise fire
    // on every update event and apply the downgrade before phase 2 arrives.
    updates.plan = subscription.pendingPlan;
    updates.pendingPlan = null;
    updates.cancelAtPeriodEnd = false;
    logger.info(
      `Applying pending downgrade for subscription ${subscription.id}: ` +
        `${subscription.plan} → ${subscription.pendingPlan}`
    );
  } else {
    // Not a pending downgrade taking effect. Mirror Stripe's cancellation
    // flag as usual — except while a downgrade schedule is actively pending,
    // where the underlying subscription's own cancel_at_period_end is always
    // false (the schedule, not cancellation, is what's pending) and mirroring
    // it here would blank out the "downgrade scheduled" banner prematurely.
    if (!hasActiveDowngradeSchedule) {
      updates.cancelAtPeriodEnd = Boolean(stripeSubscription.cancel_at_period_end);
    }
    if (metadataPlan && metadataPlan !== subscription.plan && !subscription.pendingPlan) {
      updates.plan = metadataPlan;
    }
  }

  await subscriptionService.updateSubscription(subscription.id, updates);
}

/**
 * Handle customer.subscription.trial_will_end event
 * Sent 3 days before trial ends
 * @param {Object} stripeSubscription - Stripe subscription object
 */
async function handleSubscriptionTrialWillEnd(stripeSubscription) {
  logger.info('Processing customer.subscription.trial_will_end:', logSafe(stripeSubscription.id));

  const subscription = await subscriptionService.getSubscriptionByStripeId(stripeSubscription.id);

  if (!subscription) {
    logger.warn('Subscription not found:', logSafe(stripeSubscription.id));
    return;
  }

  // A resent event can arrive after the trial, or the subscription, is over.
  if (
    stripeSubscription.trial_end * 1000 <= Date.now() ||
    subscription.status === 'canceled' ||
    (await currentSubscription(stripeSubscription)).ended
  ) {
    logger.info('Nothing left to remind about:', logSafe(stripeSubscription.id));
    return;
  }

  // Get user details for sending email
  const users = await dbUnified.read('users');
  const user = users.find(u => u.id === subscription.userId);

  if (!user) {
    logger.warn('User not found for subscription:', subscription.userId);
    return;
  }

  // Calculate days remaining
  const trialEndDate = new Date(stripeSubscription.trial_end * 1000);
  const now = new Date();
  const daysRemaining = Math.ceil((trialEndDate - now) / (1000 * 60 * 60 * 24));

  logger.info(
    `Trial ending soon for user ${user.email}: ${daysRemaining} days remaining (ends ${trialEndDate.toISOString()})`
  );

  // Send trial ending reminder email using the subscription-trial-ending template
  try {
    // Calculate total trial days from subscription record if available
    const trialStart = subscription.trialStart ? new Date(subscription.trialStart) : null;
    const trialDays =
      trialStart && trialEndDate > trialStart
        ? Math.round((trialEndDate - trialStart) / (1000 * 60 * 60 * 24))
        : 14; // Default to 14-day trial if not recorded

    // Determine billing amount and cycle from Stripe subscription items
    const item = stripeSubscription.items?.data?.[0];
    const unitAmount = item?.price?.unit_amount ?? 0;
    const billingInterval = item?.price?.recurring?.interval ?? 'month';
    const amount = (unitAmount / 100).toFixed(2);

    const formattedTrialEnd = trialEndDate.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });

    await postmark.sendMail({
      to: user.email,
      subject: `Your Event-Flow.co.uk trial ends in ${formatDayCount(daysRemaining)}`,
      template: 'subscription-trial-ending',
      templateData: {
        name: user.name || 'there',
        planName: formatPlanName(subscription.plan),
        trialDays: String(trialDays),
        daysLeft: String(daysRemaining),
        daysLeftLabel: formatDayCount(daysRemaining),
        trialEndDate: formattedTrialEnd,
        amount,
        billingCycle: billingInterval,
      },
      from: postmark.FROM_BILLING,
      tags: ['trial-ending', 'transactional'],
      messageStream: 'outbound',
    });
    logger.info(`Trial ending email sent to ${user.email}`);
  } catch (emailErr) {
    logger.error('Failed to send trial ending email:', emailErr.message);
  }

  // Update subscription metadata to track notification sent
  await subscriptionService.updateSubscription(subscription.id, {
    metadata: {
      ...subscription.metadata,
      trialEndingNotificationSent: new Date().toISOString(),
    },
  });
}

/**
 * Handle customer.subscription.deleted event
 * @param {Object} stripeSubscription - Stripe subscription object
 */
async function handleSubscriptionDeleted(stripeSubscription) {
  logger.info('Processing customer.subscription.deleted:', logSafe(stripeSubscription.id));

  const subscription = await subscriptionService.getSubscriptionByStripeId(stripeSubscription.id);

  if (!subscription) {
    logger.warn('Subscription not found:', logSafe(stripeSubscription.id));
    return;
  }

  const hasPendingDowngrade = Boolean(subscription.pendingPlan);
  const planAfterDeletion = hasPendingDowngrade ? subscription.pendingPlan : 'free';

  if (hasPendingDowngrade) {
    // Scheduled downgrade: the Stripe subscription is deleted at period end, but the user
    // should receive lower-tier (not free) entitlements going forward.
    // Apply the pending plan and keep the subscription active with no Stripe backing.
    await subscriptionService.updateSubscription(subscription.id, {
      plan: planAfterDeletion,
      pendingPlan: null,
      status: 'active',
      stripeSubscriptionId: null,
      cancelAtPeriodEnd: false,
      currentPeriodEnd: null, // no Stripe billing period — lower-tier access continues indefinitely until user re-subscribes or is manually adjusted
      canceledAt: null,
    });

    // Sync user record to the new lower tier
    await dbUnified.updateOne(
      'users',
      { id: subscription.userId },
      {
        $set: {
          subscriptionTier: planAfterDeletion,
          isPro: planAfterDeletion !== 'free',
          proExpiresAt: null,
          updatedAt: new Date().toISOString(),
        },
      }
    );

    logger.info(
      `Applied pending downgrade for subscription ${subscription.id}: ` +
        `${subscription.plan} → ${planAfterDeletion} (Stripe subscription deleted)`
    );
  } else {
    // True cancellation: remove all paid entitlements
    await subscriptionService.updateSubscription(subscription.id, {
      status: 'canceled',
      plan: 'free',
      canceledAt: new Date().toISOString(),
    });

    // Also clear proExpiresAt on the user record so the gate sees them as free immediately
    await dbUnified.updateOne(
      'users',
      { id: subscription.userId },
      {
        $set: {
          subscriptionTier: 'free',
          isPro: false,
          proExpiresAt: null,
          updatedAt: new Date().toISOString(),
        },
      }
    );
  }

  const users = await dbUnified.read('users');
  const user = users.find(u => u.id === subscription.userId);
  if (user) {
    // Send subscription cancelled email only for true cancellations (not downgrades)
    if (!hasPendingDowngrade) {
      try {
        const endDate = subscription.currentPeriodEnd
          ? new Date(subscription.currentPeriodEnd).toLocaleDateString('en-GB', {
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            })
          : new Date().toLocaleDateString('en-GB', {
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            });

        await postmark.sendMail({
          to: user.email,
          subject: `Your Event-Flow.co.uk ${formatPlanName(subscription.plan)} subscription has been cancelled`,
          template: 'subscription-cancelled',
          templateData: {
            name: user.name || 'there',
            planName: formatPlanName(subscription.plan),
            endDate,
          },
          from: postmark.FROM_BILLING,
          tags: ['subscription-cancelled', 'transactional'],
          messageStream: 'outbound',
        });
        logger.info(`Subscription cancelled email sent to ${user.email}`);
      } catch (emailErr) {
        logger.error('Failed to send subscription cancelled email:', emailErr.message);
      }
    }
  }
}

/**
 * Handle invoice.upcoming event
 * Sent by Stripe 7 days before the next invoice is finalized
 * @param {Object} invoice - Stripe upcoming invoice object
 */
async function handleInvoiceUpcoming(invoice) {
  logger.info('Processing invoice.upcoming:', logSafe(invoice.id || '(draft)'));

  const subscription = await subscriptionService.getSubscriptionByStripeId(
    invoiceSubscriptionId(invoice)
  );

  if (!subscription) {
    logger.warn(
      'Subscription not found for upcoming invoice:',
      logSafe(invoiceSubscriptionId(invoice))
    );
    return;
  }

  const users = await dbUnified.read('users');
  const user = users.find(u => u.id === subscription.userId);

  if (!user) {
    logger.warn('User not found for subscription:', subscription.userId);
    return;
  }

  // Calculate days until renewal
  const renewalTimestamp = invoice.next_payment_attempt || invoice.period_end;
  if (!renewalTimestamp) {
    logger.warn('No renewal date on upcoming invoice, skipping reminder');
    return;
  }

  const renewalDate = new Date(renewalTimestamp * 1000);
  const now = new Date();
  if (
    renewalDate <= now ||
    subscription.status === 'canceled' ||
    (await currentSubscription({ id: invoiceSubscriptionId(invoice) })).ended
  ) {
    logger.info('No renewal to remind about:', logSafe(subscription.id));
    return;
  }
  const daysUntilRenewal = Math.ceil((renewalDate - now) / (1000 * 60 * 60 * 24));

  const formattedRenewalDate = renewalDate.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  // A downgrade to a lower PAID plan (pendingPlan set, not 'free') still bills
  // going forward at the new price — cancelAtPeriodEnd there does not mean the
  // subscription is ending, so it must not trigger the "reactivate" wording.
  const isEndingCompletely =
    subscription.cancelAtPeriodEnd &&
    (!subscription.pendingPlan || subscription.pendingPlan === 'free');
  const isDowngradingToPaidPlan =
    subscription.cancelAtPeriodEnd &&
    subscription.pendingPlan &&
    subscription.pendingPlan !== 'free';

  const autoRenew = isEndingCompletely ? 'Disabled' : 'Enabled';
  let renewalMessage;
  let ctaText;
  if (isEndingCompletely) {
    renewalMessage =
      'Your subscription is set to cancel at the end of the current period. Reactivate to keep your premium access.';
    ctaText = 'Reactivate Subscription';
  } else if (isDowngradingToPaidPlan) {
    renewalMessage = `Your plan will change to ${formatPlanName(subscription.pendingPlan)} on ${formattedRenewalDate} and continue billing at the new plan's price.`;
    ctaText = 'Manage Subscription';
  } else {
    renewalMessage = `Your ${formatPlanName(subscription.plan)} subscription will automatically renew on ${formattedRenewalDate}.`;
    ctaText = 'Manage Subscription';
  }

  try {
    await postmark.sendMail({
      to: user.email,
      subject: `Your Event-Flow.co.uk subscription renews in ${formatDayCount(daysUntilRenewal)}`,
      template: 'subscription-renewal-reminder',
      templateData: {
        name: user.name || 'there',
        planName: formatPlanName(subscription.plan),
        daysUntilRenewal: String(daysUntilRenewal),
        daysUntilRenewalLabel: formatDayCount(daysUntilRenewal),
        renewalDate: formattedRenewalDate,
        amount: (invoice.amount_due / 100).toFixed(2),
        autoRenew,
        renewalMessage,
        ctaText,
      },
      from: postmark.FROM_BILLING,
      tags: ['renewal-reminder', 'transactional'],
      messageStream: 'outbound',
    });
    logger.info(`Renewal reminder email sent to ${user.email}`);
  } catch (emailErr) {
    logger.error('Failed to send renewal reminder email:', emailErr.message);
  }
}

/**
 * Handle payment_intent.succeeded event
 * @param {Object} paymentIntent - Stripe payment intent object
 */
async function handlePaymentIntentSucceeded(paymentIntent) {
  logger.info('Processing payment_intent.succeeded:', logSafe(paymentIntent.id));

  const payment = await paymentService.getPaymentByStripeId(paymentIntent.id);

  if (payment) {
    await paymentService.updatePaymentRecord(payment.id, {
      status: 'succeeded',
    });
  }
}

/**
 * Handle payment_intent.payment_failed event
 * @param {Object} paymentIntent - Stripe payment intent object
 */
async function handlePaymentIntentFailed(paymentIntent) {
  logger.info('Processing payment_intent.payment_failed:', logSafe(paymentIntent.id));

  const payment = await paymentService.getPaymentByStripeId(paymentIntent.id);

  if (payment) {
    await paymentService.updatePaymentRecord(payment.id, {
      status: 'failed',
      metadata: {
        ...payment.metadata,
        failureMessage: paymentIntent.last_payment_error?.message || 'Payment failed',
      },
    });
  }
}

/**
 * Handle charge.refunded event
 * @param {Object} charge - Stripe charge object
 */
async function handleChargeRefunded(charge) {
  logger.info('Processing charge.refunded:', logSafe(charge.id));

  const payment = await paymentService.getPaymentByStripeId(charge.payment_intent);

  if (payment) {
    await paymentService.updatePaymentRecord(payment.id, {
      status: 'refunded',
      metadata: {
        ...payment.metadata,
        refundAmount: charge.amount_refunded / 100,
      },
    });
  }
}

/**
 * Handle checkout.session.completed event.
 *
 * This is the primary event that provisions a subscription after the user
 * completes Stripe Checkout. It is the most reliable hook for granting access
 * because it fires after payment is confirmed and always carries our metadata.
 *
 * Flow:
 *   1. Read userId + planId from session.metadata (set when we created the session).
 *   2. Ensure a payments record exists that maps userId → stripeCustomerId so that
 *      the customer.subscription.created handler also works if it fires before this.
 *   3. Create (or skip if duplicate) the subscription record and set the user tier.
 *
 * @param {Object} session - Stripe Checkout Session object
 */
async function handleCheckoutSessionCompleted(session) {
  logger.info('Processing checkout.session.completed:', logSafe(session.id));

  const userId = session.metadata?.userId || session.client_reference_id;
  const planId = session.metadata?.planId;

  if (!userId) {
    logger.error(
      'checkout.session.completed: no userId in session metadata or client_reference_id'
    );
    return;
  }

  const plan = planId ? resolvePlanTier(planId) : 'pro';
  const stripeSubscriptionId = session.subscription;
  const stripeCustomerId = session.customer;

  // 1. Ensure payment record exists (maps userId → stripeCustomerId for other handlers)
  if (stripeCustomerId) {
    const existing = await dbUnified.read('payments');
    const hasRecord = existing.some(
      p => p.userId === userId && p.stripeCustomerId === stripeCustomerId
    );
    if (!hasRecord) {
      await dbUnified.insertOne('payments', {
        id: uid('pay'),
        userId,
        stripeCustomerId,
        stripePaymentId: session.payment_intent || session.id,
        amount: 0,
        currency: session.currency || 'gbp',
        status: 'succeeded',
        type: 'subscription',
        metadata: { sessionId: session.id, planId: planId || plan },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    } else {
      // Update existing pending record to succeeded
      const rec = existing.find(
        p => p.userId === userId && p.stripeCustomerId === stripeCustomerId
      );
      if (rec && rec.status === 'pending') {
        await dbUnified.updateOne(
          'payments',
          { id: rec.id },
          {
            $set: {
              status: 'succeeded',
              stripePaymentId: session.payment_intent || session.id,
              updatedAt: new Date().toISOString(),
            },
          }
        );
      }
    }
  }

  // 2. Create subscription record if not already present
  if (stripeSubscriptionId) {
    const existing = await subscriptionService.getSubscriptionByStripeId(stripeSubscriptionId);
    const now = existing ? null : await currentSubscription({ id: stripeSubscriptionId });
    if (now?.ended) {
      logger.info(
        `checkout.session.completed: subscription ${logSafe(stripeSubscriptionId)} has since ended`
      );
    } else if (!existing) {
      const period = subscriptionPeriod(now.subscription);
      const trialEnd = now.subscription.trial_end || session.subscription_trial_end;
      await subscriptionService.createSubscription({
        userId,
        plan,
        status: now.status,
        stripeSubscriptionId,
        stripeCustomerId: stripeCustomerId || null,
        trialEnd: trialEnd ? new Date(trialEnd * 1000) : null,
        billingInterval: session.metadata?.billingInterval || null,
        currentPeriodStart: timestampToIso(period.start),
        currentPeriodEnd: timestampToIso(period.end),
      });
      logger.info(
        `checkout.session.completed: subscription created for user ${logSafe(userId)}, plan=${logSafe(plan)}`
      );
    } else {
      logger.info(
        `checkout.session.completed: subscription ${logSafe(stripeSubscriptionId)} already exists — skipping`
      );
    }
  } else {
    // No Stripe subscription ID yet (unusual but guard gracefully)
    // Directly update the user tier so they get access immediately
    await dbUnified.updateOne(
      'users',
      { id: userId },
      {
        $set: {
          subscriptionTier: plan,
          isPro: plan !== 'free',
          updatedAt: new Date().toISOString(),
        },
      }
    );
    logger.warn(
      `checkout.session.completed: no subscription ID in session ${logSafe(session.id)} — updated user tier directly`
    );
  }
}

/**
 * Check and record event idempotency.
 * Returns true if the event was already processed (caller should skip it).
 * Uses the `webhook_events` collection as a lightweight dedupe store.
 *
 * @param {string} eventId - Stripe event ID (e.g. "evt_1abc...")
 * @returns {Promise<boolean>} true → already processed, false → new event
 */
async function isEventAlreadyProcessed(eventId) {
  if (!eventId) {
    return false; // No ID (e.g. test payload) — allow through
  }
  const existing = await dbUnified.findOne('webhook_events', { eventId });
  return existing !== null;
}

async function markEventProcessed(eventId) {
  if (!eventId || (await isEventAlreadyProcessed(eventId))) {
    return;
  }

  await dbUnified.insertOne('webhook_events', {
    eventId,
    processedAt: new Date().toISOString(),
  });
}

/**
 * Process Stripe webhook event
 * @param {Object} event - Stripe event object
 */
async function processWebhookEvent(event) {
  // Idempotency: skip events that were fully processed before. We intentionally
  // mark events only after successful processing so Stripe retries are not lost
  // if a handler fails midway through.
  if (await isEventAlreadyProcessed(event.id)) {
    logger.info(`Skipping already-processed webhook event: ${logSafe(event.id)}`);
    return;
  }

  try {
    switch (event.type) {
      // Checkout events — primary subscription provisioning path
      case 'checkout.session.completed':
        await handleCheckoutSessionCompleted(event.data.object);
        break;

      // Invoice events
      case 'invoice.created':
        await handleInvoiceCreated(event.data.object);
        break;
      case 'invoice.payment_succeeded':
        await handleInvoicePaymentSucceeded(event.data.object);
        break;
      case 'invoice.payment_failed':
        await handleInvoicePaymentFailed(event.data.object);
        break;
      case 'invoice.upcoming':
        await handleInvoiceUpcoming(event.data.object);
        break;

      // Subscription events
      case 'customer.subscription.created':
        await handleSubscriptionCreated(event.data.object);
        break;
      case 'customer.subscription.updated':
        await handleSubscriptionUpdated(event.data.object);
        break;
      case 'customer.subscription.deleted':
        await handleSubscriptionDeleted(event.data.object);
        break;
      case 'customer.subscription.trial_will_end':
        await handleSubscriptionTrialWillEnd(event.data.object);
        break;

      // Payment events
      case 'payment_intent.succeeded':
        await handlePaymentIntentSucceeded(event.data.object);
        break;
      case 'payment_intent.payment_failed':
        await handlePaymentIntentFailed(event.data.object);
        break;
      case 'charge.refunded':
        await handleChargeRefunded(event.data.object);
        break;

      default:
        logger.info('Unhandled webhook event type:', logSafe(event.type));
    }

    await markEventProcessed(event.id);
  } catch (error) {
    logger.error(`Error processing webhook event ${logSafe(event.type)}:`, error);
    throw error;
  }
}

module.exports = {
  processWebhookEvent,
  isEventAlreadyProcessed,
  markEventProcessed,
  formatPlanName,
  resolvePlanTier,
  handleCheckoutSessionCompleted,
  handleInvoiceCreated,
  handleInvoicePaymentSucceeded,
  handleInvoicePaymentFailed,
  handleInvoiceUpcoming,
  handleSubscriptionCreated,
  handleSubscriptionUpdated,
  handleSubscriptionDeleted,
  handleSubscriptionTrialWillEnd,
  handlePaymentIntentSucceeded,
  handlePaymentIntentFailed,
  handleChargeRefunded,
};
