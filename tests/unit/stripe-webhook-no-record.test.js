'use strict';

/**
 * Each Stripe webhook handler logs the id it was given on one line, and stops cleanly when the
 * matching record is not in the database (Stripe can send events for things we never stored).
 */

jest.mock('../../utils/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
}));
jest.mock('../../utils/postmark', () => ({ sendMail: jest.fn(), sendTemplate: jest.fn() }));
jest.mock('../../services/subscriptionService', () => ({
  getSubscriptionByStripeId: jest.fn().mockResolvedValue(null),
}));
jest.mock('../../services/paymentService', () => ({
  getPaymentByStripeId: jest.fn().mockResolvedValue(null),
  updatePaymentRecord: jest.fn(),
}));
jest.mock('../../db-unified', () => ({
  read: jest.fn().mockResolvedValue([]),
  findOne: jest.fn().mockResolvedValue(null),
  insertOne: jest.fn(),
  updateOne: jest.fn(),
  write: jest.fn(),
}));

const logger = require('../../utils/logger');
const paymentService = require('../../services/paymentService');
const handlers = require('../../webhooks/stripeWebhookHandler');

const FORGED = 'evt_1\nFORGED LINE';

const allLogged = () =>
  [...logger.info.mock.calls, ...logger.warn.mock.calls, ...logger.error.mock.calls]
    .flat()
    .filter(arg => typeof arg === 'string');

beforeEach(() => {
  jest.clearAllMocks();
});

describe.each([
  ['handleInvoiceCreated', { id: FORGED, subscription: 'sub_x' }],
  ['handleInvoicePaymentSucceeded', { id: FORGED, subscription: 'sub_x' }],
  ['handleInvoicePaymentFailed', { id: FORGED, subscription: 'sub_x' }],
  ['handleInvoiceUpcoming', { id: FORGED, subscription: 'sub_x' }],
  ['handleSubscriptionTrialWillEnd', { id: FORGED, customer: 'cus_x' }],
  ['handleSubscriptionUpdated', { id: FORGED, customer: 'cus_x' }],
  ['handleSubscriptionCreated', { id: FORGED, customer: 'cus_x' }],
])('%s', (name, event) => {
  test('stops without error when nothing matches, logging one clean line per message', async () => {
    await expect(handlers[name](event)).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalled();
    for (const line of allLogged()) {
      expect(line).not.toMatch(/[\r\n]/);
    }
  });
});

describe('payment and charge handlers', () => {
  test('payment_intent.succeeded and payment_failed log the id and tolerate no payment', async () => {
    await handlers.handlePaymentIntentSucceeded({ id: FORGED });
    await handlers.handlePaymentIntentFailed({ id: FORGED });
    expect(paymentService.updatePaymentRecord).not.toHaveBeenCalled();
    expect(logger.info.mock.calls.flat().some(a => String(a).includes('FORGED'))).toBe(true);
    for (const line of allLogged()) {
      expect(line).not.toMatch(/[\r\n]/);
    }
  });

  test('charge.refunded marks a known payment refunded', async () => {
    paymentService.getPaymentByStripeId.mockResolvedValueOnce({ id: 'p1', metadata: {} });
    await handlers.handleChargeRefunded({
      id: FORGED,
      payment_intent: 'pi_1',
      amount_refunded: 500,
    });
    expect(paymentService.updatePaymentRecord).toHaveBeenCalledWith('p1', {
      status: 'refunded',
      metadata: { refundAmount: 5 },
    });
  });

  test('charge.refunded with no stored payment changes nothing', async () => {
    await handlers.handleChargeRefunded({
      id: FORGED,
      payment_intent: 'pi_1',
      amount_refunded: 500,
    });
    expect(paymentService.updatePaymentRecord).not.toHaveBeenCalled();
  });

  test('checkout.session.completed without a user id logs an error and stops', async () => {
    await expect(handlers.handleCheckoutSessionCompleted({ id: FORGED })).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalled();
    for (const line of allLogged()) {
      expect(line).not.toMatch(/[\r\n]/);
    }
  });
});
