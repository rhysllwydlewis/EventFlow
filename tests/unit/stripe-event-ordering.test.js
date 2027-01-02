/**
 * Stripe does not deliver webhooks in order, and events resent after an outage
 * arrive mixed. Handlers act on what Stripe says now, not on an old snapshot.
 */

'use strict';

jest.mock('../../db-unified');
jest.mock('../../utils/postmark');
jest.mock('../../services/partnerService');
jest.mock('../../services/subscriptionService');
jest.mock('../../config/stripe');

const dbUnified = require('../../db-unified');
const postmark = require('../../utils/postmark');
const subscriptionService = require('../../services/subscriptionService');
const stripeConfig = require('../../config/stripe');
const handlers = require('../../webhooks/stripeWebhookHandler');

const NOW = Math.floor(Date.now() / 1000);
const DAY = 86400;

const stripe = { subscriptions: { retrieve: jest.fn() }, invoices: { retrieve: jest.fn() } };
const stripeSub = (extra = {}) => ({
  id: 'sub_stripe_1',
  status: 'active',
  customer: 'cus_1',
  metadata: { planId: 'pro' },
  items: { data: [{ current_period_start: NOW, current_period_end: NOW + 30 * DAY }] },
  ...extra,
});
const invoice = (extra = {}) => ({
  id: 'in_1',
  subscription: 'sub_stripe_1',
  amount_due: 1900,
  amount_paid: 1900,
  total: 1900,
  currency: 'gbp',
  lines: { data: [] },
  ...extra,
});

let record;

beforeEach(() => {
  jest.clearAllMocks();
  record = { id: 'sub-1', userId: 'usr-1', plan: 'pro', status: 'active', metadata: {} };
  stripeConfig.isStripeEnabled.mockReturnValue(true);
  stripeConfig.getStripeClient.mockReturnValue(stripe);
  subscriptionService.getSubscriptionByStripeId.mockImplementation(async () => record);
  dbUnified.read.mockImplementation(async name =>
    name === 'users'
      ? [{ id: 'usr-1', email: 'a@example.com' }]
      : name === 'payments'
        ? [{ userId: 'usr-1', stripeCustomerId: 'cus_1' }]
        : []
  );
});

const checkout = () =>
  handlers.handleCheckoutSessionCompleted({
    id: 'cs_1',
    customer: 'cus_1',
    subscription: 'sub_stripe_1',
    metadata: { userId: 'usr-1', planId: 'pro' },
  });

describe('a subscription Stripe has since ended', () => {
  beforeEach(() => {
    stripe.subscriptions.retrieve.mockResolvedValue(stripeSub({ status: 'canceled' }));
  });

  it.each([
    ['created', () => handlers.handleSubscriptionCreated(stripeSub())],
    ['checkout', checkout],
  ])('is not started by a late %s event', async (_name, deliver) => {
    record = null;
    await deliver();

    expect(subscriptionService.createSubscription).not.toHaveBeenCalled();
  });

  it('does not get its plan back from an old update', async () => {
    record = { ...record, plan: 'free', status: 'canceled' };
    await handlers.handleSubscriptionUpdated(stripeSub());

    expect(subscriptionService.updateSubscription).not.toHaveBeenCalled();
  });

  it('gets no reminders', async () => {
    await handlers.handleSubscriptionTrialWillEnd(stripeSub({ trial_end: NOW + DAY }));
    await handlers.handleInvoiceUpcoming(invoice({ next_payment_attempt: NOW + DAY }));

    expect(postmark.sendMail).not.toHaveBeenCalled();
  });
});

describe('old events about a live subscription', () => {
  it('an update applies the current status, not its own', async () => {
    stripe.subscriptions.retrieve.mockResolvedValue(stripeSub({ status: 'past_due' }));
    await handlers.handleSubscriptionUpdated(stripeSub());

    expect(subscriptionService.updateSubscription).toHaveBeenCalledWith(
      'sub-1',
      expect.objectContaining({ status: 'past_due' })
    );
  });

  it('a checkout starts the record with the current status and period', async () => {
    record = null;
    stripe.subscriptions.retrieve.mockResolvedValue(stripeSub({ status: 'past_due' }));
    await checkout();

    expect(subscriptionService.createSubscription).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'past_due',
        currentPeriodEnd: new Date((NOW + 30 * DAY) * 1000).toISOString(),
      })
    );
  });

  it('a failure for an invoice since paid takes nothing away', async () => {
    stripe.invoices.retrieve.mockResolvedValue({ status: 'paid' });
    await handlers.handleInvoicePaymentFailed(invoice());

    expect(subscriptionService.updateSubscription).not.toHaveBeenCalled();
    expect(postmark.sendMail).not.toHaveBeenCalled();
  });

  it('a failure still applies while the invoice is open', async () => {
    stripe.invoices.retrieve.mockResolvedValue({ status: 'open' });
    await handlers.handleInvoicePaymentFailed(invoice());

    expect(subscriptionService.updateSubscription).toHaveBeenCalledWith(
      'sub-1',
      expect.objectContaining({ status: 'past_due' })
    );
  });

  it.each([
    ['a later invoice', 'in_2', false],
    ['this invoice', 'in_1', true],
  ])(
    'a failure when %s is the latest applies only to that invoice',
    async (_name, latest, applied) => {
      stripe.invoices.retrieve.mockResolvedValue({ status: 'open' });
      stripe.subscriptions.retrieve.mockResolvedValue(stripeSub({ latest_invoice: latest }));
      await handlers.handleInvoicePaymentFailed(invoice());

      const markedPastDue = subscriptionService.updateSubscription.mock.calls.some(
        ([, updates]) => updates.status === 'past_due'
      );
      expect(markedPastDue).toBe(applied);
    }
  );

  it.each([
    ['incomplete', 'unpaid'],
    ['paused', 'unpaid'],
  ])('a %s subscription is recorded as %s, not active', async (stripeStatus, stored) => {
    record = null;
    stripe.subscriptions.retrieve.mockResolvedValue(stripeSub({ status: stripeStatus }));
    await checkout();

    expect(subscriptionService.createSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ status: stored })
    );
  });

  it('an old payment does not reactivate a subscription still past due', async () => {
    record = { ...record, status: 'past_due' };
    stripe.subscriptions.retrieve.mockResolvedValue(stripeSub({ status: 'past_due' }));
    await handlers.handleInvoicePaymentSucceeded(invoice());

    expect(subscriptionService.updateSubscription).not.toHaveBeenCalled();
  });
});

describe('when Stripe cannot be asked', () => {
  it('throws on a passing failure, so the event is delivered again', async () => {
    stripe.subscriptions.retrieve.mockRejectedValue(new Error('timeout'));

    await expect(handlers.handleSubscriptionUpdated(stripeSub())).rejects.toThrow('timeout');
    expect(subscriptionService.updateSubscription).not.toHaveBeenCalled();
  });

  it('uses the event when Stripe has no such object', async () => {
    stripe.subscriptions.retrieve.mockRejectedValue(
      Object.assign(new Error('No such subscription'), { code: 'resource_missing' })
    );
    await handlers.handleSubscriptionUpdated(stripeSub({ status: 'past_due' }));

    expect(subscriptionService.updateSubscription).toHaveBeenCalledWith(
      'sub-1',
      expect.objectContaining({ status: 'past_due' })
    );
  });
});

describe('reminders that arrive after their date', () => {
  it('are not sent', async () => {
    await handlers.handleSubscriptionTrialWillEnd(stripeSub({ trial_end: NOW - DAY }));
    await handlers.handleInvoiceUpcoming(invoice({ next_payment_attempt: NOW - DAY }));

    expect(postmark.sendMail).not.toHaveBeenCalled();
  });
});
