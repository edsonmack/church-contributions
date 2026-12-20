const express = require('express');
const prisma = require('../db');
const config = require('../config');
const { requireAuth, requireRole } = require('../middleware/auth');
const { clean, parseAmount, parseMonth, todayInZone, parseDateOnly } = require('../validate');
const { logAudit } = require('../audit');

const router = express.Router();

// Treasurer and assistant can both record and void payments. The audit log shows who did what.
router.use(requireAuth, requireRole('OWNER', 'ASSISTANT'));

const METHODS = ['CASH', 'MOBILE_MONEY', 'BANK'];

const PAYMENT_SELECT = {
  id: true,
  amount: true,
  paymentDate: true,
  method: true,
  mobileRef: true,
  account: true,
  forMonth: true,
  notes: true,
  createdAt: true,
  voidedAt: true,
  voidReason: true,
  member: { select: { id: true, name: true } },
  contributionType: { select: { id: true, name: true } },
  recordedBy: { select: { id: true, name: true } },
  voidedBy: { select: { id: true, name: true } },
  methodChangedAt: true,
  methodChangedBy: { select: { id: true, name: true } },
};

// ADA-style contributions are paid once a month. Found by name, and not tied to one month.
const isMonthlyType = (type) => /^ADA\b/i.test((type.name || '').trim()) && !type.startMonth;
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (ym) => `${MONTH_NAMES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

// paymentDate is stored as a date; send it back as plain YYYY-MM-DD.
function formatPayment(p) {
  return { ...p, paymentDate: p.paymentDate.toISOString().slice(0, 10) };
}

// Record a payment. Partial payments are simply separate payments.
router.post('/', async (req, res, next) => {
  try {
    const body = req.body || {};
    const orgId = req.user.organisationId;
    const errors = [];

    const memberId = clean(body.memberId);
    const contributionTypeId = clean(body.contributionTypeId);
    if (!memberId) errors.push('memberId is required');
    if (!contributionTypeId) errors.push('contributionTypeId is required');

    const method = clean(body.method).toUpperCase().replace(/[\s-]+/g, '_');
    if (!METHODS.includes(method)) errors.push('method must be CASH, MOBILE_MONEY or BANK');

    // The reference is optional for mobile money and bank. Cash has none.
    let mobileRef = null;
    if (method === 'MOBILE_MONEY' || method === 'BANK') {
      const ref = clean(body.mobileRef).toUpperCase();
      if (ref) {
        if (ref.length < 4 || ref.length > 50) {
          errors.push('A reference, when given, must be 4 to 50 characters');
        }
        mobileRef = ref;
      }
    }
    // The money sits where it was paid: cash on hand, the mobile money account or the bank.
    const account = METHODS.includes(method) ? method : 'MOBILE_MONEY';

    const today = todayInZone(config.timezone);
    let dateString = today;
    if (body.paymentDate !== undefined && body.paymentDate !== null && body.paymentDate !== '') {
      dateString = clean(body.paymentDate);
      if (!parseDateOnly(dateString)) {
        errors.push('paymentDate must be a real date written YYYY-MM-DD');
      } else if (dateString > today) {
        errors.push('paymentDate cannot be in the future');
      }
    }

    const notes = clean(body.notes);
    if (notes.length > 500) errors.push('Notes can be up to 500 characters');

    let explicitAmount = null;
    const amountGiven = body.amount !== undefined && body.amount !== null && body.amount !== '';
    if (amountGiven) {
      const parsed = parseAmount(body.amount);
      if (!parsed.ok) errors.push('Amount must be a whole number of shillings, 1 or more');
      else explicitAmount = parsed.value;
    }

    // Which months the money is for. Either one optional forMonth, or months: [{ month, amount }]
    // to pay several months at once (one payment is saved for each month).
    const several = body.months !== undefined && body.months !== null;
    const lines = []; // { forMonth: 'YYYY-MM' | null, amount: number | null }
    if (several) {
      if (!Array.isArray(body.months) || body.months.length < 1 || body.months.length > 12) {
        errors.push('months must be a list of 1 to 12 months');
      } else {
        const seen = new Set();
        body.months.forEach((entry, i) => {
          const item = entry && typeof entry === 'object' ? entry : { month: entry };
          const m = parseMonth(item.month);
          if (!m.ok || !m.value) return errors.push(`Month ${i + 1} must be written YYYY-MM, for example 2026-12`);
          if (seen.has(m.value)) return errors.push(`The month ${m.value} is listed twice`);
          seen.add(m.value);
          let amount = null;
          if (item.amount !== undefined && item.amount !== null && item.amount !== '') {
            const parsed = parseAmount(item.amount);
            if (!parsed.ok) return errors.push(`Amount for ${m.value} must be a whole number of shillings, 1 or more`);
            amount = parsed.value;
          }
          lines.push({ forMonth: m.value, amount });
        });
      }
    } else {
      const m = parseMonth(body.forMonth);
      if (!m.ok) errors.push('forMonth must be written YYYY-MM, for example 2026-12');
      else lines.push({ forMonth: m.value, amount: null });
    }

    if (errors.length) return res.status(400).json({ error: errors.join('. ') });

    // Member and type must belong to this organisation and still be active.
    const member = await prisma.member.findFirst({ where: { id: memberId, organisationId: orgId } });
    if (!member) return res.status(400).json({ error: 'Member not found' });
    if (!member.active) return res.status(400).json({ error: 'This member is deactivated' });

    const type = await prisma.contributionType.findFirst({
      where: { id: contributionTypeId, organisationId: orgId },
    });
    if (!type) return res.status(400).json({ error: 'Contribution type not found' });
    if (!type.active) return res.status(400).json({ error: 'This contribution type is deactivated' });

    if (type.startMonth && lines.some((l) => l.forMonth)) {
      return res.status(400).json({
        error: `${type.name} is already tied to a month, so you cannot choose other months for it. Use the contribution for each month instead.`,
      });
    }

    // Each line's amount: its own, else the amount typed, else the usual amount.
    for (const line of lines) {
      line.amount = line.amount || (amountGiven ? explicitAmount : type.defaultAmount);
      if (!line.amount) {
        return res.status(400).json({
          error: several && line.forMonth
            ? `Enter the amount for ${line.forMonth}: this contribution type has no usual amount`
            : 'Amount is required: this contribution type has no default amount',
        });
      }
    }

    // One entry per member per month for ADA-style contributions. Months that already have an entry
    // are refused, so the same month is never recorded twice. Older duplicates are left as they are.
    if (isMonthlyType(type)) {
      const wanted = new Set(lines.map((l) => l.forMonth || dateString.slice(0, 7)));
      const existing = await prisma.payment.findMany({
        where: { organisationId: orgId, memberId: member.id, contributionTypeId: type.id, voidedAt: null },
        select: { amount: true, paymentDate: true, forMonth: true },
        orderBy: { paymentDate: 'asc' },
      });
      const taken = existing
        .map((p) => ({ ...p, month: p.forMonth || p.paymentDate.toISOString().slice(0, 7) }))
        .filter((p) => wanted.has(p.month));
      if (taken.length) {
        const list = taken
          .map((p) => `${monthName(p.month)} (TZS ${p.amount.toLocaleString('en-US')} received ${p.paymentDate.toISOString().slice(0, 10)})`)
          .join(', ');
        return res.status(409).json({
          error: `${member.name} already has ${type.name} recorded for ${list}. Each member can have one entry per month, so nothing was saved.`,
          takenMonths: [...new Set(taken.map((p) => p.month))],
        });
      }
    }

    // The same mobile money reference should never be entered twice (unless the first was voided).
    if (mobileRef) {
      const clash = await prisma.payment.findFirst({
        where: { organisationId: orgId, mobileRef, voidedAt: null },
        select: { paymentDate: true, member: { select: { name: true } } },
      });
      if (clash) {
        return res.status(409).json({
          error: `This reference was already recorded for ${clash.member.name} on ${clash.paymentDate
            .toISOString()
            .slice(0, 10)}`,
        });
      }
    }

    // All the months are saved together, or none of them.
    const saved = await prisma.$transaction(async (tx) => {
      const out = [];
      for (const line of lines) {
        const created = await tx.payment.create({
          data: {
            organisationId: orgId,
            memberId: member.id,
            contributionTypeId: type.id,
            amount: line.amount,
            paymentDate: parseDateOnly(dateString),
            method,
            mobileRef,
            account,
            forMonth: line.forMonth,
            notes: notes || null,
            recordedById: req.user.id,
          },
          select: PAYMENT_SELECT,
        });
        await logAudit(tx, req, 'PAYMENT_CREATED', 'Payment', created.id, {
          member: member.name,
          contributionType: type.name,
          amount: line.amount,
          paymentDate: dateString,
          forMonth: line.forMonth,
          method,
          mobileRef,
          account,
          ...(several ? { paidWithMonths: lines.map((l) => l.forMonth) } : {}),
        });
        out.push(created);
      }
      return out;
    });

    if (several) return res.status(201).json({ payments: saved.map(formatPayment) });
    res.status(201).json({ payment: formatPayment(saved[0]) });
  } catch (err) {
    next(err);
  }
});

// List payments, newest entry first. Voided payments are hidden unless ?includeVoided=true.
// Optional filters: memberId, contributionTypeId, method, from, to (YYYY-MM-DD), countsIn (YYYY-MM), limit, page.
router.get('/', async (req, res, next) => {
  try {
    const q = req.query;
    const where = { organisationId: req.user.organisationId };

    if (q.includeVoided !== 'true') where.voidedAt = null;
    if (clean(q.memberId)) where.memberId = clean(q.memberId);
    if (clean(q.contributionTypeId)) where.contributionTypeId = clean(q.contributionTypeId);

    if (clean(q.method)) {
      const method = clean(q.method).toUpperCase();
      if (!METHODS.includes(method)) return res.status(400).json({ error: 'method must be CASH, MOBILE_MONEY or BANK' });
      where.method = method;
    }

    const range = {};
    if (clean(q.from)) {
      const from = parseDateOnly(clean(q.from));
      if (!from) return res.status(400).json({ error: 'from must be a date written YYYY-MM-DD' });
      range.gte = from;
    }
    if (clean(q.to)) {
      const to = parseDateOnly(clean(q.to));
      if (!to) return res.status(400).json({ error: 'to must be a date written YYYY-MM-DD' });
      range.lte = to;
    }
    if (range.gte || range.lte) where.paymentDate = range;

    // countsIn=YYYY-MM: the payments that count in that month. A contribution with a month (a one-off such
    // as a retreat) counts in its month whenever the money arrived; the rest count by the date received.
    if (clean(q.countsIn)) {
      const m = clean(q.countsIn);
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) return res.status(400).json({ error: 'countsIn must be a month written YYYY-MM' });
      const [y, mo] = m.split('-').map(Number);
      const monthRange = { gte: new Date(Date.UTC(y, mo - 1, 1)), lte: new Date(Date.UTC(y, mo, 0)) };
      delete where.paymentDate;
      where.OR = [
        { contributionType: { startMonth: m } },
        { contributionType: { startMonth: null }, paymentDate: monthRange },
      ];
    }

    const limit = Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 200);
    const page = Math.max(parseInt(q.page, 10) || 1, 1);

    const [payments, total] = await Promise.all([
      prisma.payment.findMany({
        where,
        select: PAYMENT_SELECT,
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip: (page - 1) * limit,
      }),
      prisma.payment.count({ where }),
    ]);

    res.json({ payments: payments.map(formatPayment), page, limit, total });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const payment = await prisma.payment.findFirst({
      where: { id: req.params.id, organisationId: req.user.organisationId },
      select: PAYMENT_SELECT,
    });
    if (!payment) return res.status(404).json({ error: 'Payment not found' });
    res.json({ payment: formatPayment(payment) });
  } catch (err) {
    next(err);
  }
});

// Void a payment. It stays in the records, marked as cancelled with a reason and who did it.
// Payments cannot be deleted. Only how one was paid can be changed (below); anything else: void and record again.
router.post('/:id/void', async (req, res, next) => {
  try {
    const reason = clean((req.body || {}).reason);
    if (reason.length < 3 || reason.length > 200) {
      return res.status(400).json({ error: 'A reason of 3 to 200 characters is required' });
    }

    const orgId = req.user.organisationId;
    const target = await prisma.payment.findFirst({ where: { id: req.params.id, organisationId: orgId } });
    if (!target) return res.status(404).json({ error: 'Payment not found' });
    if (target.voidedAt) return res.status(409).json({ error: 'This payment is already voided' });

    const payment = await prisma.$transaction(async (tx) => {
      // The voidedAt: null condition makes sure two people voiding at once cannot both succeed.
      const result = await tx.payment.updateMany({
        where: { id: target.id, organisationId: orgId, voidedAt: null },
        data: { voidedAt: new Date(), voidReason: reason, voidedById: req.user.id },
      });
      if (result.count === 0) return null;

      await logAudit(tx, req, 'PAYMENT_VOIDED', 'Payment', target.id, {
        reason,
        amount: target.amount,
        memberId: target.memberId,
        paymentDate: target.paymentDate.toISOString().slice(0, 10),
      });
      return tx.payment.findFirst({ where: { id: target.id }, select: PAYMENT_SELECT });
    });

    if (!payment) return res.status(409).json({ error: 'This payment is already voided' });
    res.json({ payment: formatPayment(payment) });
  } catch (err) {
    next(err);
  }
});

const METHOD_WORDS = { CASH: 'cash', MOBILE_MONEY: 'mobile money', BANK: 'bank' };

// Change how a payment was paid: cash, mobile money or bank. Treasurer and assistant, like voiding.
// The amount, member and dates stay as they were. Money already counted as cash on hand that has been
// deposited cannot be moved off cash, because the deposit already took it.
router.post('/:id/method', async (req, res, next) => {
  try {
    const body = req.body || {};
    const orgId = req.user.organisationId;
    const method = clean(body.method).toUpperCase().replace(/[\s-]+/g, '_');
    if (!METHODS.includes(method)) return res.status(400).json({ error: 'Choose cash, mobile money or bank' });
    let ref = clean(body.mobileRef).toUpperCase();
    if (ref && (ref.length < 4 || ref.length > 50)) {
      return res.status(400).json({ error: 'A reference, when given, must be 4 to 50 characters' });
    }

    const target = await prisma.payment.findFirst({ where: { id: req.params.id, organisationId: orgId } });
    if (!target) return res.status(404).json({ error: 'Payment not found' });
    if (target.voidedAt) return res.status(409).json({ error: 'This payment is voided, so it cannot be changed' });
    if (target.method === method && target.account === method && (!ref || ref === target.mobileRef)) {
      return res.status(400).json({ error: `This payment is already recorded as ${METHOD_WORDS[method]}` });
    }

    // Cash has no reference. Otherwise keep the old reference unless a new one is given.
    const mobileRef = method === 'CASH' ? null : ref || target.mobileRef || null;
    if (mobileRef && mobileRef !== target.mobileRef) {
      const clash = await prisma.payment.findFirst({
        where: { organisationId: orgId, mobileRef, voidedAt: null, NOT: { id: target.id } },
        select: { member: { select: { name: true } } },
      });
      if (clash) return res.status(409).json({ error: `This reference was already recorded for ${clash.member.name}` });
    }

    if (target.account === 'CASH' && method !== 'CASH') {
      const { computeAccounts } = require('./money');
      const org = await prisma.organisation.findUnique({ where: { id: orgId }, select: { openingBalance: true } });
      const accounts = await computeAccounts(orgId, org ? org.openingBalance : 0);
      if (accounts.CASH - target.amount < 0) {
        return res.status(409).json({
          error: `This cash has already been deposited (cash on hand is ${accounts.CASH.toLocaleString('en-US')}), so it cannot be changed to ${METHOD_WORDS[method]}. Void the deposit first if it was wrong.`,
        });
      }
    }

    const payment = await prisma.$transaction(async (tx) => {
      const result = await tx.payment.updateMany({
        where: { id: target.id, organisationId: orgId, voidedAt: null },
        data: { method, account: method, mobileRef, methodChangedAt: new Date(), methodChangedById: req.user.id },
      });
      if (result.count === 0) return null;
      await logAudit(tx, req, 'PAYMENT_METHOD_CHANGED', 'Payment', target.id, {
        from: { method: target.method, account: target.account, mobileRef: target.mobileRef },
        to: { method, account: method, mobileRef },
        amount: target.amount,
        memberId: target.memberId,
        paymentDate: target.paymentDate.toISOString().slice(0, 10),
      });
      return tx.payment.findFirst({ where: { id: target.id }, select: PAYMENT_SELECT });
    });
    if (!payment) return res.status(409).json({ error: 'This payment is voided, so it cannot be changed' });
    res.json({ payment: formatPayment(payment) });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
