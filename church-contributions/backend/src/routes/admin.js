const express = require('express');
const bcrypt = require('bcryptjs');
const prisma = require('../db');
const { requireAuth, requireAdmin, PAGES } = require('../middleware/auth');
const { clean } = require('../validate');
const { logAudit } = require('../audit');
const { computeBalances } = require('./money');

const router = express.Router();

// The main admin's own tools: add a group with its treasurer, see each group's totals, and switch
// pages on or off. The admin sees totals only, never members or their individual payments.
router.use(requireAuth, requireAdmin);

const ORG_TYPES = ['CHURCH', 'WEDDING', 'FUNERAL', 'SENDOFF', 'OTHER'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// GET /api/admin/spaces   Every group with its member count, money in by contribution, spent and balance.
router.get('/spaces', async (req, res, next) => {
  try {
    const orgs = await prisma.organisation.findMany({
      orderBy: { createdAt: 'asc' },
      select: { id: true, name: true, type: true, createdAt: true, disabledPages: true },
    });
    const spaces = [];
    for (const org of orgs) {
      const [members, users, byType, types, balances] = await Promise.all([
        prisma.member.count({ where: { organisationId: org.id, active: true } }),
        prisma.user.findMany({
          where: { organisationId: org.id, active: true },
          select: { name: true, role: true },
          orderBy: { createdAt: 'asc' },
        }),
        prisma.payment.groupBy({
          by: ['contributionTypeId'],
          where: { organisationId: org.id, voidedAt: null },
          _sum: { amount: true },
        }),
        prisma.contributionType.findMany({ where: { organisationId: org.id }, select: { id: true, name: true } }),
        computeBalances(org.id),
      ]);
      const names = new Map(types.map((t) => [t.id, t.name]));
      const contributions = byType
        .map((r) => ({ name: names.get(r.contributionTypeId) || 'Unknown', collected: r._sum.amount || 0 }))
        .sort((a, b) => b.collected - a.collected);
      const spent = balances.general.spent + balances.pots.reduce((sum, p) => sum + p.spent, 0);
      spaces.push({
        id: org.id,
        name: org.name,
        type: org.type,
        createdAt: org.createdAt,
        disabledPages: org.disabledPages,
        activeMembers: members,
        treasurers: users.filter((u) => u.role === 'OWNER').map((u) => u.name),
        contributions,
        collected: contributions.reduce((sum, c) => sum + c.collected, 0),
        spent,
        balance: balances.total,
        isMine: org.id === req.user.organisationId,
      });
    }
    res.json({ spaces, pages: PAGES });
  } catch (err) {
    next(err);
  }
});

// POST /api/admin/spaces   { name, type, treasurerName, treasurerEmail, password }
// Adds a group and its treasurer's login. The admin passes the password on to the treasurer,
// who can change it after signing in.
router.post('/spaces', async (req, res, next) => {
  try {
    const body = req.body || {};
    const name = clean(body.name);
    const type = clean(body.type).toUpperCase() || 'CHURCH';
    const treasurerName = clean(body.treasurerName);
    const email = clean(body.treasurerEmail).toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    const errors = [];
    if (!name || name.length > 100) errors.push('Group name is required (up to 100 characters)');
    if (!ORG_TYPES.includes(type)) errors.push(`Type must be one of: ${ORG_TYPES.join(', ')}`);
    if (!treasurerName) errors.push("The treasurer's name is required");
    if (!EMAIL_RE.test(email)) errors.push("A valid email for the treasurer is required");
    if (password.length < 8 || password.length > 72) errors.push('The password must be between 8 and 72 characters');
    if (errors.length) return res.status(400).json({ error: errors.join('. ') });

    const sameName = await prisma.organisation.findFirst({ where: { name: { equals: name, mode: 'insensitive' } } });
    if (sameName) return res.status(409).json({ error: 'A group with this name already exists' });
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) return res.status(409).json({ error: 'An account with this email already exists' });

    const passwordHash = await bcrypt.hash(password, 12);
    const space = await prisma.$transaction(async (tx) => {
      const org = await tx.organisation.create({ data: { name, type } });
      const user = await tx.user.create({
        data: { organisationId: org.id, name: treasurerName, email, passwordHash, role: 'OWNER' },
      });
      // Recorded in the admin's own group, where the admin can see it.
      await logAudit(tx, req, 'SPACE_CREATED', 'Organisation', org.id, { name, type, treasurer: treasurerName, email });
      await tx.auditLog.create({
        data: {
          organisationId: org.id,
          userId: user.id,
          action: 'SPACE_CREATED_BY_ADMIN',
          entity: 'Organisation',
          entityId: org.id,
          details: { by: req.user.name },
        },
      });
      return { id: org.id, name: org.name, type: org.type, treasurer: { name: user.name, email: user.email } };
    });
    res.status(201).json({ space });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/spaces/:id   { name?, disabledPages? }   Rename a group or switch its pages on or off.
router.patch('/spaces/:id', async (req, res, next) => {
  try {
    const body = req.body || {};
    const org = await prisma.organisation.findUnique({ where: { id: req.params.id } });
    if (!org) return res.status(404).json({ error: 'Group not found' });
    const data = {};
    if (body.name !== undefined) {
      const name = clean(body.name);
      if (!name || name.length > 100) return res.status(400).json({ error: 'Group name is required (up to 100 characters)' });
      const clash = await prisma.organisation.findFirst({ where: { name: { equals: name, mode: 'insensitive' } } });
      if (clash && clash.id !== org.id) return res.status(409).json({ error: 'A group with this name already exists' });
      data.name = name;
    }
    if (body.disabledPages !== undefined) {
      if (!Array.isArray(body.disabledPages) || body.disabledPages.some((p) => !PAGES.includes(p))) {
        return res.status(400).json({ error: `Pages must be from: ${PAGES.join(', ')}` });
      }
      data.disabledPages = [...new Set(body.disabledPages)];
    }
    if (Object.keys(data).length === 0) return res.status(400).json({ error: 'Nothing to change' });
    await prisma.$transaction(async (tx) => {
      await tx.organisation.update({ where: { id: org.id }, data });
      await logAudit(tx, req, 'SPACE_UPDATED', 'Organisation', org.id, {
        group: org.name,
        ...(data.name ? { name: { from: org.name, to: data.name } } : {}),
        ...(data.disabledPages ? { disabledPages: { from: org.disabledPages, to: data.disabledPages } } : {}),
      });
    });
    res.json({ updated: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
