/**
 * What Stripe says now about the object an event describes.
 *
 * Stripe does not deliver events in order, and resending missed ones mixes old
 * with new, so an event's own snapshot can be out of date.
 */

'use strict';

const stripeConfig = require('../config/stripe');

/** Subscription statuses Stripe never leaves. */
const ENDED_STATUSES = ['canceled', 'incomplete_expired'];

/**
 * @param {'subscriptions'|'invoices'} resource
 * @param {string} [id]
 * @returns {Promise<Object|null>} null when Stripe is not configured or has no
 *   such object. Any other failure throws, so that Stripe delivers the event again.
 */
async function fetchCurrent(resource, id) {
  if (!id || (!stripeConfig.isStripeEnabled() && !stripeConfig.initializeStripe())) {
    return null;
  }
  try {
    return await stripeConfig.getStripeClient()[resource].retrieve(id);
  } catch (error) {
    if (error.code === 'resource_missing') {
      return null;
    }
    throw error;
  }
}

module.exports = { fetchCurrent, ENDED_STATUSES };
