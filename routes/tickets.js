/**
 * Tickets Routes
 * Handles support ticket functionality
 */

'use strict';

const express = require('express');
const logger = require('../utils/logger');
const { authRequired } = require('../middleware/auth');
const { csrfProtection } = require('../middleware/csrf');
const { writeLimiter } = require('../middleware/rateLimits');
const { featureRequired } = require('../middleware/features');
const { auditLog } = require('../middleware/audit');
const dbUnified = require('../db-unified');
const mongoDb = require('../db');
const postmark = require('../utils/postmark');
const NotificationService = require('../services/notification.service');
const { uid } = require('../store');
const {
  normalizeTicketRecord,
  canUserAccessTicket,
  normalizePriority: normalizeTicketPriority,
} = require('../utils/ticketNormalization');
const { deriveTicketPriority } = require('../utils/tierPriority');

const { getUserDisplayName } = require('../utils/user-display-name');
const router = express.Router();

const ALLOWED_STATUSES = ['open', 'in_progress', 'resolved', 'closed'];
const TICKET_ROLES = ['customer', 'supplier'];
const TICKET_CATEGORIES = ['general', 'billing', 'technical', 'account', 'supplier', 'other'];
const TICKET_SORTS = ['newest', 'oldest', 'updated'];
const MAX_SUBJECT_LENGTH = 180;
const MAX_MESSAGE_LENGTH = 5000;

/**
 * Escape HTML special characters to prevent injection in email bodies.
 * @param {string} str - Raw string
 * @returns {string} HTML-safe string
 */
function escHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeLineBreakHtml(str) {
  return escHtml(str)
    .split(/\r?\n/)
    .map(line => (line.trim() ? line : '&nbsp;'))
    .join('<br>');
}

// Customers read their tickets on /support (login required). There is no per-ticket
// page, so an emailed `/tickets/<id>` link 404s.
function publicTicketUrl() {
  const baseUrl = process.env.APP_BASE_URL || process.env.BASE_URL || 'https://event-flow.co.uk';
  return `${baseUrl.replace(/\/$/, '')}/support`;
}

/**
 * Get a NotificationService instance using the live DB and WebSocket server.
 * @param {Object} req - Express request (used to resolve the WS server)
 * @returns {Promise<NotificationService|null>}
 */
async function getNotificationService(req) {
  try {
    const db = await mongoDb.getDb();
    const wsServer =
      req && req.app ? req.app.get('wsServerV2') || req.app.get('wsServer') || null : null;
    return new NotificationService(db, wsServer);
  } catch (err) {
    logger.warn('Could not create NotificationService for tickets route:', err.message);
    return null;
  }
}

function normalizeLimit(rawLimit, defaultValue = 50, maxValue = 200) {
  const parsed = Number.parseInt(rawLimit, 10);
  if (Number.isNaN(parsed) || parsed <= 0) {
    return defaultValue;
  }
  return Math.min(parsed, maxValue);
}

function canTransitionStatus(currentStatus, nextStatus, role) {
  if (role === 'admin') {
    return true;
  }

  // Non-admin users can only reopen their own resolved/closed tickets.
  if (nextStatus === 'in_progress' && ['resolved', 'closed'].includes(currentStatus)) {
    return true;
  }

  return false;
}

function summarizeTickets(tickets) {
  return tickets.reduce(
    (acc, ticket) => {
      const status = ALLOWED_STATUSES.includes(ticket.status) ? ticket.status : 'open';
      acc.byStatus[status] += 1;
      acc.total += 1;
      return acc;
    },
    {
      total: 0,
      byStatus: {
        open: 0,
        in_progress: 0,
        resolved: 0,
        closed: 0,
      },
    }
  );
}

/**
 * POST /api/tickets
 * Create a new support ticket
 */
router.post(
  '/',
  featureRequired('supportTickets'),
  authRequired,
  csrfProtection,
  writeLimiter,
  async (req, res) => {
    try {
      const userId = req.user.id;
      const { senderType, subject, message, category } = req.body;

      // Validation
      if (!subject || !message) {
        return res.status(400).json({ error: 'Subject and message are required' });
      }

      if (typeof subject !== 'string' || subject.trim().length < 3) {
        return res.status(400).json({ error: 'Subject must be at least 3 characters' });
      }

      if (subject.trim().length > MAX_SUBJECT_LENGTH) {
        return res
          .status(400)
          .json({ error: `Subject is too long (max ${MAX_SUBJECT_LENGTH} characters)` });
      }

      if (typeof message !== 'string' || message.trim().length < 10) {
        return res.status(400).json({ error: 'Message must be at least 10 characters' });
      }

      if (message.trim().length > MAX_MESSAGE_LENGTH) {
        return res
          .status(400)
          .json({ error: `Message is too long (max ${MAX_MESSAGE_LENGTH} characters)` });
      }

      if (!senderType || !TICKET_ROLES.includes(senderType)) {
        return res.status(400).json({ error: 'Invalid sender type' });
      }

      if (req.user.role !== senderType) {
        return res.status(403).json({ error: 'Sender type does not match your account role' });
      }

      // Create ticket
      const now = new Date().toISOString();
      // Auto-derive priority from the sender's subscription tier.
      // User-supplied priority values are intentionally ignored.
      const { priority, accountTier, prioritySource } = await deriveTicketPriority(
        senderType,
        userId,
        dbUnified
      );

      const newTicket = {
        id: uid(),
        senderId: userId,
        senderType: senderType,
        // Who the ticket is from comes from the signed-in account, never from the request: an admin's
        // reply is emailed to this address.
        senderName: getUserDisplayName(req.user, 'User'),
        senderEmail: req.user.email,
        subject: subject.trim(),
        message: message.trim(),
        category: TICKET_CATEGORIES.includes(category) ? category : 'general',
        status: 'open',
        priority,
        accountTier,
        prioritySource,
        assignedTo: null,
        lastReplyAt: now,
        lastReplyBy: senderType,
        responses: [],
        createdAt: now,
        updatedAt: now,
      };

      const savedTicket = await dbUnified.insertOne('tickets', newTicket);
      if (!savedTicket) {
        logger.error('[TICKET] insertOne failed', { ticketId: newTicket.id });
        return res.status(500).json({ error: 'Failed to save ticket. Please try again.' });
      }

      // Notify admin users about the new ticket
      try {
        const adminUsers = await dbUnified.find('users', { role: 'admin' });
        const notifSvc = await getNotificationService(req);
        const baseUrl =
          process.env.APP_BASE_URL || process.env.BASE_URL || 'https://event-flow.co.uk';
        const ticketCreatorName = newTicket.senderName || getUserDisplayName(req.user, 'User');

        for (const adminUser of adminUsers) {
          if (notifSvc) {
            await notifSvc.notifyNewTicket(
              adminUser.id,
              ticketCreatorName,
              newTicket.id,
              newTicket.subject
            );
          }
          if (adminUser.email) {
            await postmark
              .sendMail({
                to: adminUser.email,
                subject: `New support ticket: ${newTicket.subject}`,
                text: `A new support ticket has been submitted.\n\nFrom: ${ticketCreatorName}\nSubject: ${newTicket.subject}\n\nView and manage tickets at: ${baseUrl}/admin-tickets`,
                html: `
                <h2>New Support Ticket</h2>
                <p><strong>From:</strong> ${escHtml(ticketCreatorName)}</p>
                <p><strong>Subject:</strong> ${escHtml(newTicket.subject)}</p>
                <p><a href="${escHtml(`${baseUrl}/admin-tickets`)}">View Ticket</a></p>
              `,
              })
              .catch(emailErr => {
                logger.error('Failed to send new ticket email to admin:', emailErr);
              });
          }
        }
      } catch (notifError) {
        logger.error('Failed to send admin notifications for new ticket:', notifError);
      }

      // Audit log
      auditLog({
        adminId: userId,
        adminEmail: req.user.email,
        action: 'TICKET_CREATED',
        targetType: 'ticket',
        targetId: newTicket.id,
        details: { subject, priority, accountTier, prioritySource },
      });

      res.status(201).json({ ticketId: newTicket.id, ticket: newTicket });
    } catch (error) {
      logger.error('Error creating ticket:', error);
      res.status(500).json({
        error: 'Failed to create ticket',
        details: process.env.NODE_ENV !== 'production' ? error.message : undefined,
      });
    }
  }
);

/**
 * GET /api/tickets
 * Get all tickets for the current user
 */
router.get('/', authRequired, async (req, res) => {
  try {
    const userId = req.user.id;
    const userRole = req.user.role;
    const { status, limit, q, sort = 'newest' } = req.query;

    let tickets = (await dbUnified.read('tickets')).map(ticket =>
      normalizeTicketRecord(ticket, { generateId: uid })
    );

    // Filter based on user role
    if (userRole === 'customer') {
      tickets = tickets.filter(t => t.senderId === userId && t.senderType === 'customer');
    } else if (userRole === 'supplier') {
      tickets = tickets.filter(t => t.senderId === userId && t.senderType === 'supplier');
    } else if (userRole === 'admin') {
      // Admins can see all tickets
    } else {
      return res.status(403).json({ error: 'Access denied' });
    }

    // Filter by status if provided
    if (status) {
      if (!ALLOWED_STATUSES.includes(status)) {
        return res.status(400).json({ error: 'Invalid status filter' });
      }
      tickets = tickets.filter(t => t.status === status);
    }

    // Optional free-text search (subject/message/sender)
    const queryText = typeof q === 'string' ? q.trim().toLowerCase() : '';
    if (queryText) {
      tickets = tickets.filter(ticket => {
        const searchable = [ticket.subject, ticket.message, ticket.senderName, ticket.senderEmail]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return searchable.includes(queryText);
      });
    }

    if (!TICKET_SORTS.includes(sort)) {
      return res.status(400).json({ error: 'Invalid sort option' });
    }

    // Sort list
    tickets.sort((a, b) => {
      const aCreated = new Date(a.createdAt).getTime();
      const bCreated = new Date(b.createdAt).getTime();
      const aUpdated = new Date(a.updatedAt || a.createdAt).getTime();
      const bUpdated = new Date(b.updatedAt || b.createdAt).getTime();

      if (sort === 'oldest') {
        return aCreated - bCreated;
      }
      if (sort === 'updated') {
        return bUpdated - aUpdated;
      }
      return bCreated - aCreated;
    });

    const summary = summarizeTickets(tickets);

    // Apply limit
    const limitNum = normalizeLimit(limit, 50, 200);
    tickets = tickets.slice(0, limitNum);

    res.json({
      tickets,
      meta: {
        limit: limitNum,
        sort,
        query: queryText,
        returned: tickets.length,
      },
      summary,
    });
  } catch (error) {
    logger.error('Error fetching tickets:', error);
    res.status(500).json({
      error: 'Failed to fetch tickets',
      details: process.env.NODE_ENV !== 'production' ? error.message : undefined,
    });
  }
});

/**
 * GET /api/tickets/:id
 * Get a specific ticket by ID
 */
router.get('/:id', authRequired, async (req, res) => {
  try {
    const { id } = req.params;

    const rawTicket = await dbUnified.findOne('tickets', { id });
    const ticket = rawTicket ? normalizeTicketRecord(rawTicket, { generateId: uid }) : null;

    if (!ticket) {
      return res.status(404).json({ error: 'Ticket not found' });
    }

    // Check access permissions
    if (!canUserAccessTicket(req.user, ticket)) {
      return res.status(403).json({ error: 'Access denied' });
    }

    res.json({ ticket });
  } catch (error) {
    logger.error('Error fetching ticket:', error);
    res.status(500).json({
      error: 'Failed to fetch ticket',
      details: process.env.NODE_ENV !== 'production' ? error.message : undefined,
    });
  }
});

/**
 * PUT /api/tickets/:id
 * Update a ticket (status, add responses)
 */
router.put('/:id', authRequired, csrfProtection, writeLimiter, async (req, res) => {
  try {
    const userId = req.user.id;
    const userRole = req.user.role;
    const { id } = req.params;
    const { status, response, priority, assignedTo, resolutionNote } = req.body;

    const rawTicketToUpdate = await dbUnified.findOne('tickets', { id });
    if (!rawTicketToUpdate) {
      return res.status(404).json({ error: 'Ticket not found' });
    }

    const ticket = normalizeTicketRecord(rawTicketToUpdate, { generateId: uid });

    // Check access permissions
    if (!canUserAccessTicket(req.user, ticket)) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const now = new Date().toISOString();

    // Update status
    if (status) {
      if (!ALLOWED_STATUSES.includes(status)) {
        return res.status(400).json({ error: 'Invalid status' });
      }

      if (!canTransitionStatus(ticket.status, status, userRole)) {
        return res.status(403).json({ error: 'You cannot update ticket status to that value' });
      }

      ticket.status = status;

      if (status === 'resolved' || status === 'closed') {
        ticket.resolutionNote =
          typeof resolutionNote === 'string' && resolutionNote.trim()
            ? resolutionNote.trim().slice(0, MAX_MESSAGE_LENGTH)
            : ticket.resolutionNote || null;
      }
    }

    // Priority can only be changed by admins.
    if (priority !== undefined) {
      if (userRole !== 'admin') {
        return res.status(403).json({ error: 'Only admins can update ticket priority' });
      }

      ticket.priority = normalizeTicketPriority(priority);
      ticket.prioritySource = 'admin';
    }

    // Ticket assignment is admin-only.
    if (assignedTo !== undefined) {
      if (userRole !== 'admin') {
        return res.status(403).json({ error: 'Only admins can assign tickets' });
      }

      ticket.assignedTo = typeof assignedTo === 'string' && assignedTo.trim() ? assignedTo : null;
    }

    // Add response if provided
    if (response && response.trim()) {
      if (!ticket.responses) {
        ticket.responses = [];
      }
      ticket.responses.push({
        id: uid(),
        userId: userId,
        userName: getUserDisplayName(req.user, 'User'),
        userRole: userRole,
        message: response.trim(),
        createdAt: now,
      });

      // Customer/supplier response re-opens closed loops for triage.
      if (userRole !== 'admin' && ['resolved', 'closed'].includes(ticket.status)) {
        ticket.status = 'in_progress';
        ticket.resolutionNote = null;
      }

      ticket.lastReplyAt = now;
      ticket.lastReplyBy = userRole;
    }

    ticket.updatedAt = now;
    await dbUnified.updateOne('tickets', { id: ticket.id }, { $set: ticket });

    // Audit log
    auditLog({
      adminId: userId,
      adminEmail: req.user.email,
      action: 'TICKET_UPDATED',
      targetType: 'ticket',
      targetId: ticket.id,
      details: { status, hasResponse: !!response, priority, assignedTo },
    });

    res.json({ ticket });
  } catch (error) {
    logger.error('Error updating ticket:', error);
    res.status(500).json({
      error: 'Failed to update ticket',
      details: process.env.NODE_ENV !== 'production' ? error.message : undefined,
    });
  }
});

/**
 * DELETE /api/tickets/:id
 * Delete a ticket (admins only)
 */
router.delete('/:id', authRequired, csrfProtection, writeLimiter, async (req, res) => {
  try {
    const userRole = req.user.role;
    const { id } = req.params;

    // Only admins can delete tickets
    if (userRole !== 'admin') {
      return res.status(403).json({ error: 'Only admins can delete tickets' });
    }

    const rawTicketForAction = await dbUnified.findOne('tickets', { id });
    if (!rawTicketForAction) {
      return res.status(404).json({ error: 'Ticket not found' });
    }

    const ticket = normalizeTicketRecord(rawTicketForAction, { generateId: uid });
    await dbUnified.deleteOne('tickets', ticket.id);

    // Audit log
    auditLog({
      adminId: req.user.id,
      adminEmail: req.user.email,
      action: 'TICKET_DELETED',
      targetType: 'ticket',
      targetId: ticket.id,
      details: { subject: ticket.subject },
    });

    res.json({ success: true });
  } catch (error) {
    logger.error('Error deleting ticket:', error);
    res.status(500).json({
      error: 'Failed to delete ticket',
      details: process.env.NODE_ENV !== 'production' ? error.message : undefined,
    });
  }
});

/**
 * POST /api/tickets/:id/reply
 * Add a reply to a support ticket
 * Body: { message }
 */
router.post('/:id/reply', authRequired, csrfProtection, writeLimiter, async (req, res) => {
  try {
    const userId = req.user.id;
    const userRole = req.user.role;
    const { id } = req.params;
    const { message } = req.body;

    // Validation
    if (!message || typeof message !== 'string' || message.trim().length === 0) {
      return res.status(400).json({ error: 'Reply message is required' });
    }

    const trimmedMessage = message.trim();

    if (trimmedMessage.length > 5000) {
      return res.status(400).json({ error: 'Reply message is too long (max 5000 characters)' });
    }

    const rawTicketForAction = await dbUnified.findOne('tickets', { id });
    if (!rawTicketForAction) {
      return res.status(404).json({ error: 'Ticket not found' });
    }

    const ticket = normalizeTicketRecord(rawTicketForAction, { generateId: uid });

    // Check access: admins can reply to any ticket, users can only reply to their own
    if (!canUserAccessTicket(req.user, ticket)) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const now = new Date().toISOString();

    // Create reply object
    const reply = {
      id: uid('reply'),
      userId: req.user.id,
      userName: getUserDisplayName(req.user, 'User'),
      userRole,
      message: trimmedMessage,
      createdAt: now,
    };

    // Add reply to responses array
    if (!ticket.responses) {
      ticket.responses = [];
    }
    ticket.responses.push(reply);

    // Update ticket metadata
    ticket.updatedAt = now;
    if (ticket.status === 'open' && userRole === 'admin') {
      ticket.status = 'in_progress';
    } else if (userRole !== 'admin' && ['resolved', 'closed'].includes(ticket.status)) {
      ticket.status = 'in_progress';
      ticket.resolutionNote = null;
    }
    ticket.lastReplyAt = now;
    ticket.lastReplyBy = userRole;

    await dbUnified.updateOne('tickets', { id: ticket.id }, { $set: ticket });

    // Send email notification to ticket creator (if reply is from admin)
    if (userRole === 'admin' && ticket.senderEmail) {
      try {
        const ticketUrl = publicTicketUrl();
        await postmark.sendMail({
          to: ticket.senderEmail,
          from: postmark.FROM_SUPPORT,
          subject: `Reply to your Event-Flow.co.uk support ticket: ${ticket.subject}`,
          template: 'support-ticket-reply',
          templateData: {
            name: ticket.senderName || 'there',
            ticketSubject: ticket.subject,
            replyMessageHtml: safeLineBreakHtml(message),
            ticketUrl,
            supportEmail: postmark.FROM_SUPPORT,
            preheader: 'The Event-Flow.co.uk Support Team has replied to your ticket.',
          },
          text: `You have received a reply to your Event-Flow.co.uk support ticket.

Ticket: ${ticket.subject}

Reply:
${message}

View your ticket: ${ticketUrl}`,
          tags: ['support', 'ticket-reply', 'transactional'],
          messageStream: 'outbound',
        });
      } catch (emailError) {
        logger.error('Failed to send reply notification email:', emailError);
      }
    }

    // Notify admin users when a non-admin replies to a ticket
    if (userRole !== 'admin') {
      try {
        const adminUsers = await dbUnified.find('users', { role: 'admin' });
        const notifSvc = await getNotificationService(req);
        const baseUrl =
          process.env.APP_BASE_URL || process.env.BASE_URL || 'https://event-flow.co.uk';
        const replierName = reply.userName || 'User';

        for (const adminUser of adminUsers) {
          if (notifSvc) {
            await notifSvc.notifyTicketReply(adminUser.id, replierName, ticket.id, ticket.subject);
          }
          if (adminUser.email) {
            await postmark
              .sendMail({
                to: adminUser.email,
                subject: `New reply on ticket: ${ticket.subject}`,
                text: `${replierName} has replied to a support ticket.\n\nTicket: ${ticket.subject}\n\nReply: ${message}\n\nView and manage tickets at: ${baseUrl}/admin-tickets`,
                html: `
                <h2>New Reply on Support Ticket</h2>
                <p><strong>From:</strong> ${escHtml(replierName)}</p>
                <p><strong>Ticket:</strong> ${escHtml(ticket.subject)}</p>
                <p><strong>Reply:</strong></p>
                <p>${escHtml(message).replace(/\n/g, '<br>')}</p>
                <p><a href="${escHtml(`${baseUrl}/admin-tickets`)}">View Ticket</a></p>
              `,
              })
              .catch(emailErr => {
                logger.error('Failed to send ticket reply email to admin:', emailErr);
              });
          }
        }
      } catch (notifError) {
        logger.error('Failed to send admin notifications for ticket reply:', notifError);
      }
    }

    // Audit log
    auditLog({
      adminId: userId,
      adminEmail: req.user.email,
      action: 'TICKET_REPLIED',
      targetType: 'ticket',
      targetId: ticket.id,
      details: { subject: ticket.subject, replyBy: userRole },
    });

    res.json({
      success: true,
      reply,
      ticket,
    });
  } catch (error) {
    logger.error('Error adding ticket reply:', error);
    res.status(500).json({
      error: 'Failed to add reply',
      details: process.env.NODE_ENV !== 'production' ? error.message : undefined,
    });
  }
});

module.exports = router;
