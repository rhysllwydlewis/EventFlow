/**
 * Adding or subtracting months near the end of a month must not overflow into
 * the following month (31 January + 1 month is not 3 March).
 */

'use strict';

jest.mock('../../db-unified');

const dbUnified = require('../../db-unified');
const { createSubscription } = require('../../services/subscriptionService');
const { getDetailedMetrics } = require('../../services/adminService');

beforeEach(() => {
  dbUnified.read.mockResolvedValue([]);
  dbUnified.find.mockResolvedValue([]);
  dbUnified.insertOne.mockResolvedValue(true);
  dbUnified.updateOne.mockResolvedValue(true);
});

afterEach(() => {
  jest.useRealTimers();
});

describe('subscription period end', () => {
  it.each([
    ['month', '2027-01-31T12:00:00.000Z', '2027-02-28T12:00:00.000Z'],
    ['month', '2028-01-30T12:00:00.000Z', '2028-02-29T12:00:00.000Z'],
    ['month', '2027-03-31T23:30:00.000Z', '2027-04-30T23:30:00.000Z'],
    ['month', '2027-12-31T00:00:00.000Z', '2028-01-31T00:00:00.000Z'],
    ['month', '2027-02-28T12:00:00.000Z', '2027-03-28T12:00:00.000Z'],
    ['year', '2028-02-29T12:00:00.000Z', '2029-02-28T12:00:00.000Z'],
    ['year', '2027-01-31T12:00:00.000Z', '2028-01-31T12:00:00.000Z'],
  ])('one %s after %s is %s', async (billingInterval, currentPeriodStart, expected) => {
    const subscription = await createSubscription({
      userId: 'usr-1',
      plan: 'pro',
      billingInterval,
      currentPeriodStart,
    });

    expect(subscription.currentPeriodEnd).toBe(expected);
  });
});

describe('admin signups by month', () => {
  it('lists twelve consecutive months when today is the 31st', async () => {
    jest.useFakeTimers({ now: new Date('2027-03-31T12:00:00.000Z') });
    dbUnified.read.mockImplementation(async collection =>
      collection === 'users' ? [{ role: 'customer', createdAt: '2027-02-10T09:00:00.000Z' }] : []
    );

    const { data } = await getDetailedMetrics();

    expect(Object.keys(data.users.signupsByMonth)).toEqual([
      '2026-04',
      '2026-05',
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
      '2027-03',
    ]);
    expect(data.users.signupsByMonth['2027-02']).toBe(1);
  });
});
