/**
 * Stripe does not deliver webhooks in order, and events resent after an outage
 * arrive mixed. An older subscription event must not overwrite a newer one.
 */

'use strict';

jest.mock('../../db-unified');
jest.mock('../../utils/postmark');
jest.mock('../../services/partnerService');

const dbUnified = require('../../db-unified');
const postmark = require('../../utils/postmark');
const { processWebhookEvent } = require('../../webhooks/stripeWebhookHandler');

const NOW = Math.floor(Date.now() / 1000);
const DAY = 86400;

let record;
let user;
let nextId = 0;

const send = (type, created, object) =>
  processWebhookEvent({ id: `evt_${++nextId}`, type, created, data: { object } });

const stripeSub = (extra = {}) => ({
  id: 'sub_stripe_1',
  status: 'active',
  metadata: { planId: 'pro' },
  items: { data: [{ current_period_start: NOW, current_period_end: NOW + 30 * DAY }] },
  ...extra,
});

const invoice = (extra = {}) => ({
  id: 'in_1',
  subscription: 'sub_stripe_1',
  amount_due: 1900,
  currency: 'gbp',
  ...extra,
});

beforeEach(() => {
  jest.clearAllMocks();
  record = {
    id: 'sub-1',
    userId: 'usr-1',
    plan: 'pro',
    status: 'active',
    stripeSubscriptionId: 'sub_stripe_1',
    metadata: {},
  };
  user = { id: 'usr-1', email: 'a@example.com' };
  dbUnified.read.mockImplementation(async name => (name === 'users' ? [user] : []));
  dbUnified.find.mockResolvedValue([]);
  dbUnified.insertOne.mockResolvedValue(true);
  dbUnified.findOne.mockImplementation(async name => (name === 'subscriptions' ? record : null));
  dbUnified.updateOne.mockImplementation(async (name, _query, { $set }) => {
    if (name === 'subscriptions') {
      Object.assign(record, $set);
    }
    return true;
  });
});

describe('subscription events out of order', () => {
  it('keeps the newer state when an older update arrives late', async () => {
    await send('customer.subscription.updated', 2000, stripeSub({ status: 'past_due' }));
    await send('customer.subscription.updated', 1000, stripeSub({ status: 'active' }));

    expect(record.status).toBe('past_due');
  });

  it('applies updates created in the same second, and newer ones', async () => {
    await send('customer.subscription.updated', 1000, stripeSub({ status: 'past_due' }));
    await send('customer.subscription.updated', 1000, stripeSub({ status: 'unpaid' }));
    expect(record.status).toBe('unpaid');

    await send('customer.subscription.updated', 1001, stripeSub());
    expect(record.status).toBe('active');
  });

  it.each([1000, 2000, 3000])(
    'does not revive a deleted subscription (update created at %i)',
    async created => {
      await send('customer.subscription.deleted', 2000, stripeSub({ status: 'canceled' }));
      await send('customer.subscription.updated', created, stripeSub());

      expect(record).toMatchObject({ status: 'canceled', plan: 'free' });
    }
  );

  it('ignores an old created event once a newer update has applied', async () => {
    await send('customer.subscription.updated', 2000, stripeSub());
    const end = record.currentPeriodEnd;
    await send(
      'customer.subscription.created',
      1000,
      stripeSub({
        items: { data: [{ current_period_start: NOW - 30 * DAY, current_period_end: NOW }] },
      })
    );

    expect(record.currentPeriodEnd).toBe(end);
  });

  it('ignores a payment failure older than the reported recovery', async () => {
    await send('customer.subscription.updated', 2000, stripeSub());
    await send('invoice.payment_failed', 1000, invoice());

    expect(record.status).toBe('active');
    expect(postmark.sendMail).not.toHaveBeenCalled();
  });

  it('still handles a failure when the past_due update was created just after it', async () => {
    await send('customer.subscription.updated', 1001, stripeSub({ status: 'past_due' }));
    await send('invoice.payment_failed', 1000, invoice());

    expect(postmark.sendMail).toHaveBeenCalledTimes(1);
  });
});

describe('reminders that arrive after their date', () => {
  it('sends no trial reminder once the trial is over', async () => {
    await send('customer.subscription.trial_will_end', 1000, stripeSub({ trial_end: NOW - DAY }));

    expect(postmark.sendMail).not.toHaveBeenCalled();
  });

  it('sends no renewal reminder once the renewal date has passed', async () => {
    await send('invoice.upcoming', 1000, invoice({ next_payment_attempt: NOW - DAY }));

    expect(postmark.sendMail).not.toHaveBeenCalled();
  });

  it('still sends both while the date is ahead', async () => {
    await send('customer.subscription.trial_will_end', 1000, stripeSub({ trial_end: NOW + DAY }));
    await send('invoice.upcoming', 1000, invoice({ next_payment_attempt: NOW + DAY }));

    expect(postmark.sendMail).toHaveBeenCalledTimes(2);
  });
});
