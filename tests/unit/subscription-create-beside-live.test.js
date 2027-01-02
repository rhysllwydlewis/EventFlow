/**
 * A late webhook can record a lapsed subscription for a user who holds a live
 * one. Recording it must not take the live plan away.
 */

'use strict';

jest.mock('../../db-unified');

const dbUnified = require('../../db-unified');
const subscriptionService = require('../../services/subscriptionService');

const live = {
  id: 'sub-live',
  userId: 'usr-1',
  plan: 'pro',
  status: 'active',
  currentPeriodEnd: new Date(Date.now() + 30 * 86400000).toISOString(),
};

const userWrites = () => dbUnified.updateOne.mock.calls.filter(([name]) => name === 'users');

const record = status =>
  subscriptionService.createSubscription({
    userId: 'usr-1',
    plan: 'pro',
    status,
    stripeSubscriptionId: 'sub_old',
    stripeCustomerId: 'cus_1',
  });

beforeEach(() => {
  jest.clearAllMocks();
  dbUnified.insertOne.mockResolvedValue(true);
  dbUnified.updateOne.mockResolvedValue(true);
});

it('leaves the user alone when another subscription is live', async () => {
  dbUnified.find.mockResolvedValue([live]);
  await record('unpaid');

  expect(userWrites()).toHaveLength(0);
});

it('marks the user free when nothing else is live', async () => {
  dbUnified.find.mockResolvedValue([]);
  await record('unpaid');

  expect(userWrites()[0][2].$set).toMatchObject({ subscriptionTier: 'free', isPro: false });
});
