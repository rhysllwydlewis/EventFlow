/**
 * Stripe API 2025-03-31 moved the billing period onto subscription items and an
 * invoice's subscription under `parent`. Webhooks must read both shapes.
 */

'use strict';

jest.mock('../../db-unified');
jest.mock('../../utils/postmark');
jest.mock('../../services/partnerService');

const dbUnified = require('../../db-unified');
const handlers = require('../../webhooks/stripeWebhookHandler');

const START = 1798761600; // 2027-01-01
const END = 1801440000; // 2027-02-01
const END_ISO = '2027-02-01T00:00:00.000Z';

const record = {
  id: 'sub-1',
  userId: 'usr-1',
  plan: 'pro',
  status: 'active',
  stripeSubscriptionId: 'sub_stripe_1',
};

const updatesTo = id =>
  Object.assign(
    {},
    ...dbUnified.updateOne.mock.calls
      .filter(([collection, query]) => collection === 'subscriptions' && query.id === id)
      .map(([, , update]) => update.$set)
  );

beforeEach(() => {
  jest.clearAllMocks();
  dbUnified.read.mockResolvedValue([]);
  dbUnified.find.mockResolvedValue([]);
  dbUnified.updateOne.mockResolvedValue(true);
  dbUnified.insertOne.mockResolvedValue(true);
  // Like MongoDB, a query for an undefined id would match a record with none.
  dbUnified.findOne.mockImplementation(async (collection, query) => {
    if (collection !== 'subscriptions') {
      return null;
    }
    if (query.id) {
      return record;
    }
    if (!query.stripeSubscriptionId) {
      return { ...record, id: 'sub-unrelated', stripeSubscriptionId: null };
    }
    return query.stripeSubscriptionId === record.stripeSubscriptionId ? record : null;
  });
});

const parent = {
  type: 'subscription_details',
  subscription_details: { subscription: 'sub_stripe_1' },
};

describe.each([
  ['old', { subscription: 'sub_stripe_1' }],
  ['new', { parent }],
])('%s invoice shape', (_name, link) => {
  it('extends the period when a renewal is paid', async () => {
    await handlers.handleInvoicePaymentSucceeded({
      id: 'in_1',
      total: 1999,
      amount_paid: 1999,
      lines: { data: [{ period: { start: START, end: END } }] },
      ...link,
    });

    expect(updatesTo('sub-1').currentPeriodEnd).toBe(END_ISO);
  });
});

describe.each([
  ['old', { current_period_start: START, current_period_end: END, items: { data: [{}] } }],
  ['new', { items: { data: [{ current_period_start: START, current_period_end: END }] } }],
])('%s subscription shape', (_name, shape) => {
  it.each(['handleSubscriptionUpdated', 'handleSubscriptionCreated'])(
    '%s stores the billing period',
    async handler => {
      await handlers[handler]({ id: 'sub_stripe_1', status: 'active', ...shape });

      expect(updatesTo('sub-1').currentPeriodEnd).toBe(END_ISO);
    }
  );
});

describe('a one-off invoice with no subscription', () => {
  it.each(['handleInvoiceCreated', 'handleInvoicePaymentSucceeded', 'handleInvoicePaymentFailed'])(
    '%s changes nothing',
    async handler => {
      await handlers[handler]({
        id: 'in_2',
        total: 500,
        amount_due: 500,
        currency: 'gbp',
        parent: null,
        lines: { data: [] },
      });

      expect(dbUnified.findOne).not.toHaveBeenCalled();
      expect(dbUnified.updateOne).not.toHaveBeenCalled();
      expect(dbUnified.insertOne).not.toHaveBeenCalled();
    }
  );
});
