/**
 * Readers for Stripe fields that moved in API version 2025-03-31 (basil).
 *
 * Our clients pin a newer version, but a webhook payload is shaped by the
 * version set on the endpoint in the Stripe dashboard, so both shapes are read.
 */

'use strict';

/** Billing period as unix timestamps: on the subscription, or now on its item. */
function subscriptionPeriod(subscription) {
  const item = subscription?.items?.data?.[0];
  return {
    start: subscription?.current_period_start ?? item?.current_period_start ?? null,
    end: subscription?.current_period_end ?? item?.current_period_end ?? null,
  };
}

/** The subscription an invoice bills, or null for a one-off invoice. */
function invoiceSubscriptionId(invoice) {
  const value = invoice?.subscription ?? invoice?.parent?.subscription_details?.subscription;
  return (typeof value === 'string' ? value : value?.id) || null;
}

module.exports = { subscriptionPeriod, invoiceSubscriptionId };
