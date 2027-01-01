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

describe('invoice events that must not take access away or grant it', () => {
  const line = (start, end) => ({ period: { start, end } });
  const invoice = extra => ({
    id: 'in_3',
    total: 1999,
    amount_paid: 1999,
    amount_due: 1999,
    currency: 'gbp',
    lines: { data: [] },
    parent,
    ...extra,
  });
  const storedAs = overrides => dbUnified.findOne.mockResolvedValue({ ...record, ...overrides });

  it('takes the renewal line, not the proration line listed first', async () => {
    await handlers.handleInvoicePaymentSucceeded(
      invoice({ lines: { data: [line(START - 100, START), line(START, END)] } })
    );

    expect(updatesTo('sub-1').currentPeriodEnd).toBe(END_ISO);
  });

  it('ignores a credit for unused time that reaches past the new period', async () => {
    const credit = { ...line(START, END + 1000000), amount: -15000 };

    await handlers.handleInvoicePaymentSucceeded(
      invoice({ lines: { data: [credit, line(START, END)] } })
    );

    expect(updatesTo('sub-1').currentPeriodEnd).toBe(END_ISO);
  });

  it('does not move the period back when an old invoice is paid late', async () => {
    storedAs({ currentPeriodEnd: END_ISO });

    await handlers.handleInvoicePaymentSucceeded(
      invoice({ lines: { data: [line(START - 100, START)] } })
    );

    expect(updatesTo('sub-1').currentPeriodEnd).toBeUndefined();
  });

  it('keeps a trial trialing on its £0 invoice', async () => {
    storedAs({ status: 'trialing' });

    await handlers.handleInvoicePaymentSucceeded(invoice({ total: 0, amount_paid: 0 }));

    expect(updatesTo('sub-1').status).toBeUndefined();
  });

  it('leaves a cancelled subscription cancelled after a late failure', async () => {
    storedAs({ status: 'canceled' });

    await handlers.handleInvoicePaymentFailed(invoice());

    expect(dbUnified.updateOne).not.toHaveBeenCalled();
  });

  it('ignores a failure for an invoice already paid', async () => {
    dbUnified.read.mockResolvedValue([{ stripeInvoiceId: 'in_3', status: 'paid' }]);

    await handlers.handleInvoicePaymentFailed(invoice());

    expect(dbUnified.updateOne).not.toHaveBeenCalled();
  });

  it('records tax and discount from the new fields', async () => {
    await handlers.handleInvoiceCreated(
      invoice({
        subtotal: 2000,
        total_taxes: [{ amount: 400 }],
        total_discount_amounts: [{ amount: 100 }],
      })
    );

    const [, saved] = dbUnified.insertOne.mock.calls[0];
    expect(saved).toMatchObject({ tax: 4, discount: 1 });
    expect(saved).not.toHaveProperty('stripePaymentIntentId');
  });
});

it('keeps a stored discount when the payload has no discount field', async () => {
  await handlers.handleSubscriptionUpdated({ id: 'sub_stripe_1', status: 'active' });

  expect(updatesTo('sub-1')).not.toHaveProperty('discountName');
});
