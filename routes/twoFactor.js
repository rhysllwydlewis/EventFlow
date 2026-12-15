/**
 * Two-Factor Authentication Routes
 * Handles 2FA setup, verification, and management
 */

'use strict';

const express = require('express');
const logger = require('../utils/logger');
const speakeasy = require('speakeasy');
const QRCode = require('qrcode');
const crypto = require('crypto');

const dbUnified = require('../db-unified');
const { authRequired } = require('../middleware/auth');
const { csrfProtection } = require('../middleware/csrf');
const { writeLimiter } = require('../middleware/rateLimits');
const { encrypt, decrypt, hash, verifyHash } = require('../utils/encryption');

/**
 * Check a six-digit authenticator code against an encrypted secret. A missing or non-string code
 * simply fails, so callers never branch on what the user sent before the check runs.
 */
function verifyTotpCode(encryptedSecret, token) {
  if (!encryptedSecret) {
    return false;
  }
  return speakeasy.totp.verify({
    secret: decrypt(encryptedSecret),
    encoding: 'base32',
    token: typeof token === 'string' ? token : '',
    window: 2, // Allow 2 time steps before/after for clock skew
  });
}

/**
 * Check a backup code against the stored hashes. A missing or non-string code fails.
 */
function verifyBackupCode(backupCode, hashedCodes) {
  const code = typeof backupCode === 'string' ? backupCode.toUpperCase() : '';
  return (Array.isArray(hashedCodes) ? hashedCodes : []).some(hashed => verifyHash(code, hashed));
}

const router = express.Router();

/**
 * POST /api/me/2fa/setup
 * Generate 2FA secret and QR code
 */
router.post('/setup', csrfProtection, writeLimiter, authRequired, async (req, res) => {
  try {
    const userId = req.user.id;

    // Generate 2FA secret
    const secret = speakeasy.generateSecret({
      name: `Event-Flow.co.uk (${req.user.email})`,
      issuer: 'Event-Flow.co.uk',
    });

    // Generate QR code
    const qrCode = await QRCode.toDataURL(secret.otpauth_url);

    // Generate 10 backup codes
    const backupCodes = Array.from({ length: 10 }, () =>
      crypto.randomBytes(4).toString('hex').toUpperCase()
    );

    // Encrypt secret and hash backup codes
    const encryptedSecret = encrypt(secret.base32);
    const hashedBackupCodes = backupCodes.map(code => hash(code));

    // Save to database
    await dbUnified.updateOne(
      'users',
      { id: userId },
      {
        $set: {
          twoFactorSecret: encryptedSecret,
          twoFactorBackupCodes: hashedBackupCodes,
          twoFactorEnabled: false, // Not enabled until verified
        },
      }
    );

    res.json({
      ok: true,
      qrCode,
      backupCodes,
      message: 'Scan the QR code with your authenticator app, then verify to enable 2FA',
    });
  } catch (error) {
    logger.error('2FA setup error:', error);
    res.status(500).json({
      ok: false,
      error: 'Failed to setup 2FA',
      message: error.message,
    });
  }
});

/**
 * POST /api/me/2fa/verify
 * Verify 2FA token and enable 2FA
 */
router.post('/verify', csrfProtection, writeLimiter, authRequired, async (req, res) => {
  try {
    const userId = req.user.id;
    const { token } = req.body;

    // Get user with 2FA secret
    const user = await dbUnified.findOne('users', { id: userId });

    if (!user || !user.twoFactorSecret) {
      return res.status(400).json({
        ok: false,
        error: '2FA not set up. Please call /setup first',
      });
    }

    // Verify token
    const verified = verifyTotpCode(user.twoFactorSecret, token);

    if (!verified) {
      return res.status(400).json({
        ok: false,
        error: token ? 'Invalid token' : 'Token is required',
        message: 'The code you entered is incorrect. Please try again.',
      });
    }

    // Enable 2FA
    await dbUnified.updateOne(
      'users',
      { id: userId },
      {
        $set: { twoFactorEnabled: true },
      }
    );

    res.json({
      ok: true,
      message: '2FA has been enabled successfully',
    });
  } catch (error) {
    logger.error('2FA verify error:', error);
    res.status(500).json({
      ok: false,
      error: 'Failed to verify 2FA token',
      message: error.message,
    });
  }
});

/**
 * POST /api/me/2fa/disable
 * Disable 2FA (requires current 2FA token or backup code)
 */
router.post('/disable', csrfProtection, writeLimiter, authRequired, async (req, res) => {
  try {
    const userId = req.user.id;
    const { token, backupCode } = req.body;

    const user = await dbUnified.findOne('users', { id: userId });

    if (!user || !user.twoFactorEnabled) {
      return res.status(400).json({
        ok: false,
        error: '2FA is not enabled',
      });
    }

    // Verify with the authenticator code first, then with a backup code
    const verified =
      verifyTotpCode(user.twoFactorSecret, token) ||
      verifyBackupCode(backupCode, user.twoFactorBackupCodes);

    if (!verified) {
      return res.status(400).json({
        ok: false,
        error:
          token || backupCode ? 'Invalid token or backup code' : 'Token or backup code is required',
      });
    }

    // Disable 2FA and remove secrets
    await dbUnified.updateOne(
      'users',
      { id: userId },
      {
        $set: { twoFactorEnabled: false },
        $unset: {
          twoFactorSecret: '',
          twoFactorBackupCodes: '',
        },
      }
    );

    res.json({
      ok: true,
      message: '2FA has been disabled',
    });
  } catch (error) {
    logger.error('2FA disable error:', error);
    res.status(500).json({
      ok: false,
      error: 'Failed to disable 2FA',
      message: error.message,
    });
  }
});

/**
 * GET /api/me/2fa/status
 * Get 2FA status for current user
 */
router.get('/status', authRequired, async (req, res) => {
  try {
    const userId = req.user.id;
    const user = await dbUnified.findOne('users', { id: userId });

    res.json({
      ok: true,
      enabled: !!user?.twoFactorEnabled,
      hasBackupCodes: !!user?.twoFactorBackupCodes?.length,
    });
  } catch (error) {
    logger.error('2FA status error:', error);
    res.status(500).json({
      ok: false,
      error: 'Failed to get 2FA status',
      message: error.message,
    });
  }
});

module.exports = router;
