const express = require('express');
const prisma = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { clean, parseAmount, parseMonth } = require('../validate');
const { logAudit } = require('../audit');

const router = express.Router();

// Treasurer and assistant can view types. Only the treasurer (OWNER) changes them.
router.use(requireAuth, requireRole('OWNER', 'ASSISTANT'));

const FIELDS = {
  id: true,
  name: true,
  defaultAmount: true,
  startMonth: true,
  potKind: true,
  target: true,
  budget: true,
  active: true,
  createdAt: true,
};
const POT_KINDS = ['GENERAL', 'OWN'];

const pickFields = (t) => ({
  id: t.id,
  name: t.name,
  defaultAmount: t.defaultAmount,
  startMonth: t.startMonth,
  potKind: t.potKind,
  target: t.target,
  budget: t.budget,
  active: t.active,
  createdAt: t.createdAt,
});


// potKind, target and budget, shared by create and edit. Writes the valid ones into data.
function readMoneyFields(body, data, errors) {
  if (body.potKind !== undefined) {
    const kind = clean(body.potKind).toUpperCase();
    if (!POT_KINDS.includes(kind)) errors.push('potKind must be GENERAL or OWN');
    else data.potKind = kind;
  }
  [
    ['target', 'Target'],
    ['budget', 'Budget'],
  ].forEach(([key, label]) => {
    if (body[key] === undefined) return;
    const parsed = parseAmount(body[key]);
    if (!parsed.ok) errors.push(`${label} must be a whole number of shillings, 1 or more, or empty`);
    else data[key] = parsed.value;
  });
}

// List contribution types. Optional: ?active=true|false
router.get('/', async (req, res, next) => {
  try {
    const where = { organisationId: req.user.organisationId };
    if (req.query.active === 'true') where.active = true;
    if (req.query.active === 'false') where.active = false;

    const types = await prisma.contributionType.findMany({
      where,
      select: FIELDS,
      orderBy: { name: 'asc' },
    });
    res.json({ contributionTypes: types });
  } catch (err) {
    next(err);
  }
});

// Create a type, for example "Monthly fee" with a default of 10000.
router.post('/', requireRole('OWNER'), async (req, res, next) => {
  try {
    const body = req.body || {};
    const name = clean(body.name);
    const errors = [];
    if (!name || name.length > 100) errors.push('Name is required (up to 100 characters)');

    let defaultAmount = null;
    if (body.defaultAmount !== undefined) {
      const parsed = parseAmount(body.defaultAmount);
      if (!parsed.ok) errors.push('Default amount must be a whole number of shillings, 1 or more');
      else defaultAmount = parsed.value;
    }
    let startMonth = null;
    if (body.startMonth !== undefined) {
      const parsed = parseMonth(body.startMonth);
      if (!parsed.ok) errors.push('Month must be written YYYY-MM, for example 2026-08');
      else startMonth = parsed.value;
    }
    const money = {};
    readMoneyFields(body, money, errors);
    if (errors.length) return res.status(400).json({ error: errors.join('. ') });

    const clash = await prisma.contributionType.findFirst({
      where: { organisationId: req.user.organisationId, name: { equals: name, mode: 'insensitive' } },
    });
    if (clash) {
      return res.status(409).json({ error: 'A contribution type with this name already exists' });
    }

    const type = await prisma.$transaction(async (tx) => {
      const created = await tx.contributionType.create({
        data: { organisationId: req.user.organisationId, name, defaultAmount, startMonth, ...money },
        select: FIELDS,
      });
      await logAudit(tx, req, 'CONTRIBUTION_TYPE_CREATED', 'ContributionType', created.id, {
        name,
        defaultAmount,
        startMonth,
        ...money,
      });
      return created;
    });

    res.status(201).json({ contributionType: type });
  } catch (err) {
    next(err);
  }
});

// Rename, change the default amount or the month (clear the month with null), or deactivate / reactivate.
router.patch('/:id', requireRole('OWNER'), async (req, res, next) => {
  try {
    const body = req.body || {};
    const errors = [];
    const data = {};

    if (body.name !== undefined) {
      const name = clean(body.name);
      if (!name || name.length > 100) errors.push('Name is required (up to 100 characters)');
      else data.name = name;
    }
    if (body.defaultAmount !== undefined) {
      const parsed = parseAmount(body.defaultAmount);
      if (!parsed.ok) errors.push('Default amount must be a whole number of shillings, 1 or more');
      else data.defaultAmount = parsed.value;
    }
    if (body.startMonth !== undefined) {
      const parsed = parseMonth(body.startMonth);
      if (!parsed.ok) errors.push('Month must be written YYYY-MM, for example 2026-08');
      else data.startMonth = parsed.value;
    }
    if (body.active !== undefined) {
      if (typeof body.active !== 'boolean') errors.push('active must be true or false');
      else data.active = body.active;
    }
    readMoneyFields(body, data, errors);
    if (errors.length) return res.status(400).json({ error: errors.join('. ') });
    if (Object.keys(data).length === 0) {
      return res.status(400).json({ error: 'Nothing to change' });
    }

    const target = await prisma.contributionType.findFirst({
      where: { id: req.params.id, organisationId: req.user.organisationId },
    });
    if (!target) return res.status(404).json({ error: 'Contribution type not found' });

    if (data.name) {
      const clash = await prisma.contributionType.findFirst({
        where: { organisationId: req.user.organisationId, name: { equals: data.name, mode: 'insensitive' } },
      });
      if (clash && clash.id !== target.id) {
        return res.status(409).json({ error: 'A contribution type with this name already exists' });
      }
    }

    const changes = {};
    Object.keys(data).forEach((key) => {
      if (data[key] !== target[key]) changes[key] = { from: target[key], to: data[key] };
    });
    if (Object.keys(changes).length === 0) {
      return res.json({ contributionType: pickFields(target) });
    }

    const type = await prisma.$transaction(async (tx) => {
      const updated = await tx.contributionType.update({
        where: { id: target.id },
        data,
        select: FIELDS,
      });
      await logAudit(tx, req, 'CONTRIBUTION_TYPE_UPDATED', 'ContributionType', target.id, changes);
      return updated;
    });

    res.json({ contributionType: type });
  } catch (err) {
    next(err);
  }
});

// Move all the payments of one type onto another, for example from "ADA - AUGUST 2026" onto a single "ADA".
// A payment moved off a type tied to a month is marked "for" that month, so every report stays the same.
// The old type is switched off (never deleted). Without confirm: true this only previews what would move.
// POST /api/contribution-types/:id/move-payments   { targetId, confirm }
router.post('/:id/move-payments', requireRole('OWNER'), async (req, res, next) => {
  try {
    const orgId = req.user.organisationId;
    const body = req.body || {};
    const targetId = clean(body.targetId);
    if (!targetId) return res.status(400).json({ error: 'Choose the contribution to move the payments to' });
    if (targetId === req.params.id) return res.status(400).json({ error: 'Choose a different contribution' });

    const source = await prisma.contributionType.findFirst({ where: { id: req.params.id, organisationId: orgId } });
    if (!source) return res.status(404).json({ error: 'Contribution type not found' });
    const target = await prisma.contributionType.findFirst({ where: { id: targetId, organisationId: orgId } });
    if (!target) return res.status(404).json({ error: 'The contribution to move to was not found' });
    if (target.startMonth) {
      return res.status(400).json({
        error: `${target.name} is tied to one month. Move the payments to a contribution that repeats every month, such as ADA with no month.`,
      });
    }

    const payments = await prisma.payment.findMany({
      where: { organisationId: orgId, contributionTypeId: source.id },
      select: { id: true, amount: true, voidedAt: true },
    });
    const live = payments.filter((p) => !p.voidedAt);
    const preview = {
      source: { id: source.id, name: source.name, startMonth: source.startMonth },
      target: { id: target.id, name: target.name },
      count: payments.length,
      voidedCount: payments.length - live.length,
      total: live.reduce((sum, p) => sum + p.amount, 0),
      countsForMonth: source.startMonth || null,
    };

    if (body.confirm !== true) return res.json({ moved: false, ...preview });
    if (payments.length === 0) {
      return res.status(400).json({ error: `${source.name} has no payments to move` });
    }

    await prisma.$transaction(async (tx) => {
      const data = { contributionTypeId: target.id };
      if (source.startMonth) data.forMonth = source.startMonth; // keeps them in the same month in every report
      await tx.payment.updateMany({ where: { organisationId: orgId, contributionTypeId: source.id }, data });
      await tx.contributionType.update({ where: { id: source.id }, data: { active: false } });
      await logAudit(tx, req, 'PAYMENTS_MOVED', 'ContributionType', source.id, {
        from: source.name,
        to: target.name,
        fromId: source.id,
        toId: target.id,
        count: payments.length,
        total: preview.total,
        forMonth: source.startMonth || null,
        paymentIds: payments.map((p) => p.id),
        deactivatedSource: source.active,
      });
    });

    res.json({ moved: true, ...preview });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
