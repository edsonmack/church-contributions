const express = require('express');
const prisma = require('../db');
const config = require('../config');
const { requireAuth, requireRole } = require('../middleware/auth');
const { clean, parseAmount, todayInZone, parseDateOnly } = require('../validate');
const { logAudit } = require('../audit');

const router = express.Router();

// Sales on credit, for example T-shirts handed over before they are paid for.
// Treasurer and assistant record sales and the payments that clear them. Only the treasurer voids a sale.
router.use(requireAuth, requireRole('OWNER', 'ASSISTANT'));

const METHODS = ['CASH', 'MOBILE_MONEY', 'BANK'];
const isoDate = (d) => (d ? d.toISOString().slice(0, 10) : null);

const SALE_SELECT = {
  id: true,
  quantity: true,
  amount: true,
  saleDate: true,
  note: true,
  createdAt: true,
  voidedAt: true,
  voidReason: true,
  member: { select: { id: true, name: true, memberNumber: true, phone: true } },
  contributionType: { select: { id: true, name: true } },
  recordedBy: { select: { id: true, name: true } },
  voidedBy: { select: { id: true, name: true } },
  payments: {
    where: { voidedAt: null },
    select: { id: true, amount: true, paymentDate: true, method: true, createdAt: true },
    orderBy: { paymentDate: 'asc' },
  },
};

// What has been paid and what is still owed, worked out from the linked payments (voided ones never count).
function formatSale(s) {
  const paid = s.payments.reduce((sum, p) => sum + p.amount, 0);
  return {
    ...s,
    saleDate: isoDate(s.saleDate),
    payments: s.payments.map((p) => ({ ...p, paymentDate: isoDate(p.paymentDate) })),
    paid,
    owed: Math.max(0, s.amount - paid),
  };
}

// A date written YYYY-MM-DD, today by default, never in the future.
function parseDay(value, label) {
  const today = todayInZone(config.timezone);
  if (value === undefined || value === null || value === '') return { ok: true, date: parseDateOnly(today), text: today };
  const s = clean(value);
  const d = parseDateOnly(s);
  if (!d) return { ok: false, error: `${label} must be a real date written YYYY-MM-DD` };
  if (s > today) return { ok: false, error: `${label} cannot be in the future` };
  return { ok: true, date: d, text: s };
}

// GET /api/credit-sales?contributionTypeId=...   Sales not voided, newest first, with what is still owed.
router.get('/', async (req, res, next) => {
  try {
    const orgId = req.user.organisationId;
    const where = { organisationId: orgId, voidedAt: null };
    const typeId = clean(req.query.contributionTypeId);
    if (typeId) where.contributionTypeId = typeId;
    const rows = await prisma.creditSale.findMany({
      where,
      select: SALE_SELECT,
      orderBy: [{ saleDate: 'desc' }, { createdAt: 'desc' }],
      take: 1000,
    });
    const sales = rows.map(formatSale);
    const open = sales.filter((s) => s.owed > 0);
    res.json({
      sales,
      totals: {
        owed: open.reduce((sum, s) => sum + s.owed, 0),
        people: new Set(open.map((s) => s.member.id)).size,
        openSales: open.length,
      },
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/credit-sales   { memberId, contributionTypeId, quantity, amount, saleDate, note }
router.post('/', async (req, res, next) => {
  try {
    const orgId = req.user.organisationId;
    const body = req.body || {};
    const errors = [];
    const memberId = clean(body.memberId);
    const contributionTypeId = clean(body.contributionTypeId);
    if (!memberId) errors.push('Choose who took it');
    if (!contributionTypeId) errors.push('Choose the contribution it belongs to');
    const amount = parseAmount(body.amount);
    if (!amount.ok || !amount.value) errors.push('The amount owed must be a whole number of shillings, 1 or more');
    const quantity = body.quantity === undefined || body.quantity === null || body.quantity === '' ? 1 : Number(body.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 500) errors.push('How many must be a whole number from 1 to 500');
    const day = parseDay(body.saleDate, 'The date');
    if (!day.ok) errors.push(day.error);
    const note = clean(body.note);
    if (note.length > 200) errors.push('The note can be up to 200 characters');
    if (errors.length) return res.status(400).json({ error: errors.join('. ') });

    const member = await prisma.member.findFirst({ where: { id: memberId, organisationId: orgId } });
    if (!member) return res.status(400).json({ error: 'Member not found' });
    if (!member.active) return res.status(400).json({ error: 'This member is deactivated' });
    const type = await prisma.contributionType.findFirst({ where: { id: contributionTypeId, organisationId: orgId } });
    if (!type) return res.status(400).json({ error: 'Contribution type not found' });
    if (!type.active) return res.status(400).json({ error: 'This contribution type is deactivated' });

    const sale = await prisma.$transaction(async (tx) => {
      const created = await tx.creditSale.create({
        data: {
          organisationId: orgId,
          memberId: member.id,
          contributionTypeId: type.id,
          quantity,
          amount: amount.value,
          saleDate: day.date,
          note: note || null,
          recordedById: req.user.id,
        },
        select: SALE_SELECT,
      });
      await logAudit(tx, req, 'CREDIT_SALE_RECORDED', 'CreditSale', created.id, {
        member: member.name,
        contributionType: type.name,
        quantity,
        amount: amount.value,
        saleDate: day.text,
        note: note || null,
      });
      return created;
    });
    res.status(201).json({ sale: formatSale(sale) });
  } catch (err) {
    next(err);
  }
});

// POST /api/credit-sales/:id/payments   { amount, method, paymentDate, mobileRef }
// Saves an ordinary payment of the sale's contribution, linked to the sale, so the money counts in
// the pot and the account, and the sale owes less. Part payments are allowed; never more than is owed.
router.post('/:id/payments', async (req, res, next) => {
  try {
    const orgId = req.user.organisationId;
    const body = req.body || {};
    const errors = [];
    const amount = parseAmount(body.amount);
    if (!amount.ok || !amount.value) errors.push('Amount must be a whole number of shillings, 1 or more');
    const method = clean(body.method).toUpperCase().replace(/[\s-]+/g, '_') || 'MOBILE_MONEY';
    if (!METHODS.includes(method)) errors.push('Paid by must be cash, mobile money or bank');
    const day = parseDay(body.paymentDate, 'The date');
    if (!day.ok) errors.push(day.error);
    let mobileRef = null;
    if (method !== 'CASH') {
      const ref = clean(body.mobileRef).toUpperCase();
      if (ref) {
        if (ref.length < 4 || ref.length > 50) errors.push('A reference, when given, must be 4 to 50 characters');
        mobileRef = ref;
      }
    }
    if (errors.length) return res.status(400).json({ error: errors.join('. ') });

    const sale = await prisma.creditSale.findFirst({
      where: { id: req.params.id, organisationId: orgId },
      select: { ...SALE_SELECT, memberId: true, contributionTypeId: true },
    });
    if (!sale) return res.status(404).json({ error: 'Not found' });
    if (sale.voidedAt) return res.status(409).json({ error: 'This sale was voided' });
    const owed = formatSale(sale).owed;
    if (owed <= 0) return res.status(409).json({ error: `${sale.member.name} has already paid this in full` });
    if (amount.value > owed) {
      return res.status(400).json({ error: `${sale.member.name} owes TZS ${owed.toLocaleString('en-US')} on this sale, so the payment cannot be more than that` });
    }
    if (mobileRef) {
      const clash = await prisma.payment.findFirst({
        where: { organisationId: orgId, mobileRef, voidedAt: null },
        select: { paymentDate: true, member: { select: { name: true } } },
      });
      if (clash) {
        return res.status(409).json({ error: `This reference was already recorded for ${clash.member.name} on ${isoDate(clash.paymentDate)}` });
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      const payment = await tx.payment.create({
        data: {
          organisationId: orgId,
          memberId: sale.memberId,
          contributionTypeId: sale.contributionTypeId,
          amount: amount.value,
          paymentDate: day.date,
          method,
          mobileRef,
          account: method,
          notes: `Payment for sale on credit of ${sale.saleDate.toISOString().slice(0, 10)}`,
          recordedById: req.user.id,
          creditSaleId: sale.id,
        },
        select: { id: true },
      });
      await logAudit(tx, req, 'PAYMENT_CREATED', 'Payment', payment.id, {
        member: sale.member.name,
        contributionType: sale.contributionType.name,
        amount: amount.value,
        paymentDate: day.text,
        method,
        mobileRef,
        account: method,
        creditSaleId: sale.id,
      });
      return tx.creditSale.findFirst({ where: { id: sale.id }, select: SALE_SELECT });
    });
    res.status(201).json({ sale: formatSale(updated) });
  } catch (err) {
    next(err);
  }
});

// POST /api/credit-sales/:id/void   { reason }   Treasurer only. A sale with payments still on it
// cannot be voided: void those payments first, so no money is lost from the records.
router.post('/:id/void', requireRole('OWNER'), async (req, res, next) => {
  try {
    const reason = clean((req.body || {}).reason);
    if (reason.length < 3 || reason.length > 200) {
      return res.status(400).json({ error: 'A reason of 3 to 200 characters is required' });
    }
    const orgId = req.user.organisationId;
    const target = await prisma.creditSale.findFirst({ where: { id: req.params.id, organisationId: orgId }, select: SALE_SELECT });
    if (!target) return res.status(404).json({ error: 'Not found' });
    if (target.voidedAt) return res.status(409).json({ error: 'This is already voided' });
    if (target.payments.length) {
      return res.status(409).json({ error: 'Payments are recorded on this sale. Void those payments first, then the sale.' });
    }
    const sale = await prisma.$transaction(async (tx) => {
      const result = await tx.creditSale.updateMany({
        where: { id: target.id, organisationId: orgId, voidedAt: null },
        data: { voidedAt: new Date(), voidReason: reason, voidedById: req.user.id },
      });
      if (result.count === 0) return null;
      await logAudit(tx, req, 'CREDIT_SALE_VOIDED', 'CreditSale', target.id, {
        reason,
        member: target.member.name,
        contributionType: target.contributionType.name,
        amount: target.amount,
        quantity: target.quantity,
        saleDate: isoDate(target.saleDate),
      });
      return tx.creditSale.findFirst({ where: { id: target.id }, select: SALE_SELECT });
    });
    if (!sale) return res.status(409).json({ error: 'This is already voided' });
    res.json({ sale: formatSale(sale) });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
