const express = require('express');
const prisma = require('../db');
const config = require('../config');
const { requireAuth, requireRole, requirePage } = require('../middleware/auth');
const { clean, parseAmount, todayInZone, parseDateOnly } = require('../validate');
const { logAudit } = require('../audit');

const router = express.Router();

// Money out and the account balance.
// Treasurer and assistant can see balances and add expenses. Only the treasurer voids expenses,
// moves money between pots and sets the opening balance.
router.use(requireAuth, requireRole('OWNER', 'ASSISTANT'), requirePage('money'));

const GENERAL = 'general'; // the id used in addresses for the General fund
const isoDate = (d) => (d ? d.toISOString().slice(0, 10) : null);

// The pot an expense or move belongs to: "general" (or empty) means the General fund (null in the
// database). Anything else must be a contribution type of this organisation that keeps its own pot.
async function resolvePot(orgId, value) {
  const id = clean(value);
  if (!id || id === GENERAL) return { ok: true, id: null, name: 'General fund' };
  const type = await prisma.contributionType.findFirst({ where: { id, organisationId: orgId } });
  if (!type) return { ok: false, error: 'That pot was not found' };
  if (type.potKind !== 'OWN') {
    return { ok: false, error: `${type.name} goes into the General fund. Choose the General fund, or give ${type.name} its own pot first.` };
  }
  return { ok: true, id: type.id, name: type.name, type };
}

// A date written YYYY-MM-DD, today by default, never in the future.
function parseDay(value, label) {
  const today = todayInZone(config.timezone);
  if (value === undefined || value === null || value === '') return { ok: true, date: parseDateOnly(today) };
  const s = clean(value);
  const d = parseDateOnly(s);
  if (!d) return { ok: false, error: `${label} must be a real date written YYYY-MM-DD` };
  if (s > today) return { ok: false, error: `${label} cannot be in the future` };
  return { ok: true, date: d };
}

// Works out every pot's money from the records. Voided entries never count.
// A contribution with its own pot: its payments, minus its expenses, plus moves in, minus moves out.
// The General fund: the opening balance, plus every General fund contribution, plus expenses and moves
// with no pot. The account balance is the sum of all pots, so the breakdown always adds up.
async function computeBalances(orgId) {
  const [org, types, paid, spent, movedOut, movedIn, received] = await Promise.all([
    prisma.organisation.findUnique({ where: { id: orgId }, select: { openingBalance: true, openingBalanceDate: true } }),
    prisma.contributionType.findMany({
      where: { organisationId: orgId },
      select: { id: true, name: true, potKind: true, target: true, budget: true, active: true, startMonth: true },
      orderBy: { name: 'asc' },
    }),
    prisma.payment.groupBy({ by: ['contributionTypeId'], where: { organisationId: orgId, voidedAt: null }, _sum: { amount: true } }),
    prisma.expense.groupBy({ by: ['potId'], where: { organisationId: orgId, voidedAt: null }, _sum: { amount: true } }),
    prisma.fundMove.groupBy({ by: ['fromPotId'], where: { organisationId: orgId, voidedAt: null }, _sum: { amount: true } }),
    prisma.fundMove.groupBy({ by: ['toPotId'], where: { organisationId: orgId, voidedAt: null }, _sum: { amount: true } }),
    prisma.income.groupBy({ by: ['potId'], where: { organisationId: orgId, voidedAt: null }, _sum: { amount: true } }),
  ]);

  const sumMap = (rows, key) => {
    const m = new Map();
    rows.forEach((r) => m.set(r[key] === null ? GENERAL : r[key], r._sum.amount || 0));
    return m;
  };
  const paidBy = sumMap(paid, 'contributionTypeId');
  const spentBy = sumMap(spent, 'potId');
  const outBy = sumMap(movedOut, 'fromPotId');
  const inBy = sumMap(movedIn, 'toPotId');
  const receivedBy = sumMap(received, 'potId');

  const opening = (org && org.openingBalance) || 0;
  const general = {
    id: GENERAL,
    name: 'General fund',
    kind: 'GENERAL',
    openingBalance: opening,
    openingBalanceDate: org ? isoDate(org.openingBalanceDate) : null,
    collected: 0,
    received: receivedBy.get(GENERAL) || 0, // money given for it, such as church funds
    spent: spentBy.get(GENERAL) || 0,
    movedIn: inBy.get(GENERAL) || 0,
    movedOut: outBy.get(GENERAL) || 0,
    contributions: [], // the contributions that feed the General fund, with what each brought in
  };

  const pots = [];
  types.forEach((t) => {
    const collected = paidBy.get(t.id) || 0;
    const spentHere = spentBy.get(t.id) || 0;
    const moveIn = inBy.get(t.id) || 0;
    const moveOut = outBy.get(t.id) || 0;
    const got = receivedBy.get(t.id) || 0;
    if (t.potKind === 'OWN') {
      const balance = collected + got - spentHere + moveIn - moveOut;
      pots.push({
        id: t.id,
        name: t.name,
        kind: 'OWN',
        active: t.active,
        target: t.target,
        budget: t.budget,
        collected,
        received: got,
        spent: spentHere,
        movedIn: moveIn,
        movedOut: moveOut,
        balance,
        shortfall: balance < 0 ? -balance : 0,
        targetGap: t.target ? Math.max(t.target - collected, 0) : null,
      });
    } else {
      // A General fund contribution. Anything recorded against it while it had its own pot joins the fund too.
      general.collected += collected;
      general.received += got;
      general.spent += spentHere;
      general.movedIn += moveIn;
      general.movedOut += moveOut;
      if (collected) general.contributions.push({ id: t.id, name: t.name, collected });
    }
  });
  general.contributions.sort((a, b) => b.collected - a.collected);
  general.balance = general.openingBalance + general.collected + general.received - general.spent + general.movedIn - general.movedOut;
  general.shortfall = general.balance < 0 ? -general.balance : 0;

  // Pots with money or activity first, then the rest; finished empty pots stay listed but last.
  pots.sort((a, b) => (b.active - a.active) || Math.abs(b.balance) - Math.abs(a.balance) || a.name.localeCompare(b.name));

  const total = general.balance + pots.reduce((sum, p) => sum + p.balance, 0);
  const accounts = await computeAccounts(orgId, opening);
  return { total, general, pots, accounts };
}

const ACCOUNTS = ['MOBILE_MONEY', 'BANK', 'CASH'];

// Where the money is held: the mobile money account, the bank, and cash collected but not yet deposited.
// Payments add to the account they were paid into, expenses take from the account they were paid from,
// deposits move cash into an account. The opening balance counts in mobile money.
// The three add up to the same total as the pots, because every entry counts once on each side.
async function computeAccounts(orgId, opening) {
  const [paid, spent, depOut, depIn, received] = await Promise.all([
    prisma.payment.groupBy({ by: ['account'], where: { organisationId: orgId, voidedAt: null }, _sum: { amount: true } }),
    prisma.expense.groupBy({ by: ['account'], where: { organisationId: orgId, voidedAt: null }, _sum: { amount: true } }),
    prisma.deposit.groupBy({ by: ['fromAccount'], where: { organisationId: orgId, voidedAt: null }, _sum: { amount: true } }),
    prisma.deposit.groupBy({ by: ['toAccount'], where: { organisationId: orgId, voidedAt: null }, _sum: { amount: true } }),
    prisma.income.groupBy({ by: ['account'], where: { organisationId: orgId, voidedAt: null }, _sum: { amount: true } }),
  ]);
  const out = { MOBILE_MONEY: opening || 0, BANK: 0, CASH: 0 };
  paid.forEach((r) => { out[r.account] += r._sum.amount || 0; });
  spent.forEach((r) => { out[r.account] -= r._sum.amount || 0; });
  depOut.forEach((r) => { out[r.fromAccount] -= r._sum.amount || 0; });
  depIn.forEach((r) => { out[r.toAccount] += r._sum.amount || 0; });
  received.forEach((r) => { out[r.account] += r._sum.amount || 0; });
  return out;
}

const EXPENSE_SELECT = {
  id: true,
  amount: true,
  expenseDate: true,
  note: true,
  account: true,
  createdAt: true,
  voidedAt: true,
  voidReason: true,
  pot: { select: { id: true, name: true } },
  recordedBy: { select: { id: true, name: true } },
  voidedBy: { select: { id: true, name: true } },
};
const MOVE_SELECT = {
  id: true,
  amount: true,
  moveDate: true,
  note: true,
  createdAt: true,
  voidedAt: true,
  voidReason: true,
  fromPot: { select: { id: true, name: true } },
  toPot: { select: { id: true, name: true } },
  recordedBy: { select: { id: true, name: true } },
  voidedBy: { select: { id: true, name: true } },
};
const INCOME_SELECT = {
  id: true,
  amount: true,
  incomeDate: true,
  source: true,
  note: true,
  account: true,
  createdAt: true,
  voidedAt: true,
  voidReason: true,
  pot: { select: { id: true, name: true } },
  recordedBy: { select: { id: true, name: true } },
  voidedBy: { select: { id: true, name: true } },
};
const potRef = (p) => (p ? { id: p.id, name: p.name } : { id: GENERAL, name: 'General fund' });
const formatExpense = (e) => ({ ...e, expenseDate: isoDate(e.expenseDate), pot: potRef(e.pot) });
const formatIncome = (i) => ({ ...i, incomeDate: isoDate(i.incomeDate), pot: potRef(i.pot) });
const formatMove = (m) => ({ ...m, moveDate: isoDate(m.moveDate), fromPot: potRef(m.fromPot), toPot: potRef(m.toPot) });

// GET /api/money/balance: the account balance and its breakdown by pot.
router.get('/balance', async (req, res, next) => {
  try {
    res.json(await computeBalances(req.user.organisationId));
  } catch (err) {
    next(err);
  }
});

// GET /api/money/pots/:id   (:id is a contribution type id, or "general")
// One pot's figures with its expenses and moves, newest first. Voided ones are included and marked.
router.get('/pots/:id', async (req, res, next) => {
  try {
    const orgId = req.user.organisationId;
    const balances = await computeBalances(orgId);
    const isGeneral = req.params.id === GENERAL;
    const pot = isGeneral ? balances.general : balances.pots.find((p) => p.id === req.params.id);
    if (!pot) return res.status(404).json({ error: 'Pot not found' });

    // For the General fund this covers expenses with no pot and those of General fund contributions.
    let potIds = [req.params.id];
    let includeNull = false;
    if (isGeneral) {
      const generalTypes = await prisma.contributionType.findMany({
        where: { organisationId: orgId, potKind: 'GENERAL' },
        select: { id: true },
      });
      potIds = generalTypes.map((t) => t.id);
      includeNull = true;
    }
    const potFilter = (field) => ({
      OR: [{ [field]: { in: potIds } }, ...(includeNull ? [{ [field]: null }] : [])],
    });

    const [expenses, moves, incomes] = await Promise.all([
      prisma.expense.findMany({
        where: { organisationId: orgId, ...potFilter('potId') },
        select: EXPENSE_SELECT,
        orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }],
        take: 300,
      }),
      prisma.fundMove.findMany({
        where: { organisationId: orgId, OR: [potFilter('fromPotId'), potFilter('toPotId')] },
        select: MOVE_SELECT,
        orderBy: [{ moveDate: 'desc' }, { createdAt: 'desc' }],
        take: 300,
      }),
      prisma.income.findMany({
        where: { organisationId: orgId, ...potFilter('potId') },
        select: INCOME_SELECT,
        orderBy: [{ incomeDate: 'desc' }, { createdAt: 'desc' }],
        take: 300,
      }),
    ]);

    res.json({ pot, expenses: expenses.map(formatExpense), moves: moves.map(formatMove), incomes: incomes.map(formatIncome) });
  } catch (err) {
    next(err);
  }
});

// GET /api/money/expenses?from=YYYY-MM-DD&to=YYYY-MM-DD   Expenses in a period (voided ones included and marked).
router.get('/expenses', async (req, res, next) => {
  try {
    const where = { organisationId: req.user.organisationId };
    const range = {};
    if (clean(req.query.from)) {
      const d = parseDateOnly(clean(req.query.from));
      if (!d) return res.status(400).json({ error: 'from must be a date written YYYY-MM-DD' });
      range.gte = d;
    }
    if (clean(req.query.to)) {
      const d = parseDateOnly(clean(req.query.to));
      if (!d) return res.status(400).json({ error: 'to must be a date written YYYY-MM-DD' });
      range.lte = d;
    }
    if (range.gte || range.lte) where.expenseDate = range;
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
    const expenses = await prisma.expense.findMany({
      where,
      select: EXPENSE_SELECT,
      orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }],
      take: limit,
    });
    res.json({ expenses: expenses.map(formatExpense) });
  } catch (err) {
    next(err);
  }
});

// POST /api/money/expenses   { amount, potId ("general" or a contribution with its own pot), expenseDate, note }
router.post('/expenses', async (req, res, next) => {
  try {
    const orgId = req.user.organisationId;
    const body = req.body || {};
    const errors = [];

    const amount = parseAmount(body.amount);
    if (!amount.ok || !amount.value) errors.push('Amount must be a whole number of shillings, 1 or more');
    const day = parseDay(body.expenseDate, 'The date');
    if (!day.ok) errors.push(day.error);
    const note = clean(body.note);
    if (note.length < 2 || note.length > 200) errors.push('Write a short note of 2 to 200 characters, for example "Bus hire"');
    if (errors.length) return res.status(400).json({ error: errors.join('. ') });

    const pot = await resolvePot(orgId, body.potId);
    if (!pot.ok) return res.status(400).json({ error: pot.error });
    const account = clean(body.account).toUpperCase() || 'MOBILE_MONEY';
    if (!ACCOUNTS.includes(account)) return res.status(400).json({ error: 'Paid from must be mobile money, bank or cash' });

    const expense = await prisma.$transaction(async (tx) => {
      const created = await tx.expense.create({
        data: {
          organisationId: orgId,
          potId: pot.id,
          amount: amount.value,
          expenseDate: day.date,
          note,
          account,
          recordedById: req.user.id,
        },
        select: EXPENSE_SELECT,
      });
      await logAudit(tx, req, 'EXPENSE_CREATED', 'Expense', created.id, {
        amount: amount.value,
        pot: pot.name,
        potId: pot.id,
        expenseDate: isoDate(day.date),
        note,
        paidFrom: account,
      });
      return created;
    });
    res.status(201).json({ expense: formatExpense(expense) });
  } catch (err) {
    next(err);
  }
});

// POST /api/money/expenses/:id/void   { reason }   Treasurer only. The expense stays in the records, marked.
router.post('/expenses/:id/void', requireRole('OWNER'), async (req, res, next) => {
  try {
    const reason = clean((req.body || {}).reason);
    if (reason.length < 3 || reason.length > 200) {
      return res.status(400).json({ error: 'A reason of 3 to 200 characters is required' });
    }
    const orgId = req.user.organisationId;
    const target = await prisma.expense.findFirst({ where: { id: req.params.id, organisationId: orgId } });
    if (!target) return res.status(404).json({ error: 'Expense not found' });
    if (target.voidedAt) return res.status(409).json({ error: 'This expense is already voided' });

    const expense = await prisma.$transaction(async (tx) => {
      const result = await tx.expense.updateMany({
        where: { id: target.id, organisationId: orgId, voidedAt: null },
        data: { voidedAt: new Date(), voidReason: reason, voidedById: req.user.id },
      });
      if (result.count === 0) return null;
      await logAudit(tx, req, 'EXPENSE_VOIDED', 'Expense', target.id, {
        reason,
        amount: target.amount,
        potId: target.potId,
        expenseDate: isoDate(target.expenseDate),
        note: target.note,
      });
      return tx.expense.findFirst({ where: { id: target.id }, select: EXPENSE_SELECT });
    });
    if (!expense) return res.status(409).json({ error: 'This expense is already voided' });
    res.json({ expense: formatExpense(expense) });
  } catch (err) {
    next(err);
  }
});

// POST /api/money/moves   { fromPotId, toPotId, amount, moveDate, note }   Treasurer only.
// For example the General fund covering a retreat's shortfall, or a finished event's leftover going back.
router.post('/moves', requireRole('OWNER'), async (req, res, next) => {
  try {
    const orgId = req.user.organisationId;
    const body = req.body || {};
    const errors = [];
    const amount = parseAmount(body.amount);
    if (!amount.ok || !amount.value) errors.push('Amount must be a whole number of shillings, 1 or more');
    const day = parseDay(body.moveDate, 'The date');
    if (!day.ok) errors.push(day.error);
    const note = clean(body.note);
    if (note.length > 200) errors.push('The note can be up to 200 characters');
    if (errors.length) return res.status(400).json({ error: errors.join('. ') });

    const from = await resolvePot(orgId, body.fromPotId);
    if (!from.ok) return res.status(400).json({ error: from.error });
    const to = await resolvePot(orgId, body.toPotId);
    if (!to.ok) return res.status(400).json({ error: to.error });
    if (from.id === to.id) return res.status(400).json({ error: 'Choose two different pots' });

    const move = await prisma.$transaction(async (tx) => {
      const created = await tx.fundMove.create({
        data: {
          organisationId: orgId,
          fromPotId: from.id,
          toPotId: to.id,
          amount: amount.value,
          moveDate: day.date,
          note: note || null,
          recordedById: req.user.id,
        },
        select: MOVE_SELECT,
      });
      await logAudit(tx, req, 'FUNDS_MOVED', 'FundMove', created.id, {
        amount: amount.value,
        from: from.name,
        to: to.name,
        fromPotId: from.id,
        toPotId: to.id,
        moveDate: isoDate(day.date),
        note: note || null,
      });
      return created;
    });
    res.status(201).json({ move: formatMove(move) });
  } catch (err) {
    next(err);
  }
});

// POST /api/money/moves/:id/void   { reason }   Treasurer only.
router.post('/moves/:id/void', requireRole('OWNER'), async (req, res, next) => {
  try {
    const reason = clean((req.body || {}).reason);
    if (reason.length < 3 || reason.length > 200) {
      return res.status(400).json({ error: 'A reason of 3 to 200 characters is required' });
    }
    const orgId = req.user.organisationId;
    const target = await prisma.fundMove.findFirst({ where: { id: req.params.id, organisationId: orgId } });
    if (!target) return res.status(404).json({ error: 'Move not found' });
    if (target.voidedAt) return res.status(409).json({ error: 'This move is already voided' });

    const move = await prisma.$transaction(async (tx) => {
      const result = await tx.fundMove.updateMany({
        where: { id: target.id, organisationId: orgId, voidedAt: null },
        data: { voidedAt: new Date(), voidReason: reason, voidedById: req.user.id },
      });
      if (result.count === 0) return null;
      await logAudit(tx, req, 'FUNDS_MOVE_VOIDED', 'FundMove', target.id, {
        reason,
        amount: target.amount,
        fromPotId: target.fromPotId,
        toPotId: target.toPotId,
      });
      return tx.fundMove.findFirst({ where: { id: target.id }, select: MOVE_SELECT });
    });
    if (!move) return res.status(409).json({ error: 'This move is already voided' });
    res.json({ move: formatMove(move) });
  } catch (err) {
    next(err);
  }
});

// POST /api/money/incomes   { amount, potId, source, account, incomeDate, note }
// Money given for a pot that is not a member's contribution, such as church funds for an event.
// Treasurer and assistant, like expenses.
router.post('/incomes', async (req, res, next) => {
  try {
    const orgId = req.user.organisationId;
    const body = req.body || {};
    const errors = [];
    const amount = parseAmount(body.amount);
    if (!amount.ok || !amount.value) errors.push('Amount must be a whole number of shillings, 1 or more');
    const day = parseDay(body.incomeDate, 'The date');
    if (!day.ok) errors.push(day.error);
    const source = clean(body.source) || 'Church';
    if (source.length > 100) errors.push('Who gave it can be up to 100 characters');
    const note = clean(body.note);
    if (note.length > 200) errors.push('The note can be up to 200 characters');
    const account = clean(body.account).toUpperCase() || 'MOBILE_MONEY';
    if (!ACCOUNTS.includes(account)) errors.push('Received into must be mobile money, bank or cash');
    if (errors.length) return res.status(400).json({ error: errors.join('. ') });

    const pot = await resolvePot(orgId, body.potId);
    if (!pot.ok) return res.status(400).json({ error: pot.error });

    const income = await prisma.$transaction(async (tx) => {
      const created = await tx.income.create({
        data: {
          organisationId: orgId,
          potId: pot.id,
          amount: amount.value,
          incomeDate: day.date,
          source,
          note: note || null,
          account,
          recordedById: req.user.id,
        },
        select: INCOME_SELECT,
      });
      await logAudit(tx, req, 'INCOME_RECORDED', 'Income', created.id, {
        amount: amount.value,
        pot: pot.name,
        potId: pot.id,
        source,
        account,
        incomeDate: isoDate(day.date),
        note: note || null,
      });
      return created;
    });
    res.status(201).json({ income: formatIncome(income) });
  } catch (err) {
    next(err);
  }
});

// POST /api/money/incomes/:id/void   { reason }   Treasurer only, like other voids.
router.post('/incomes/:id/void', requireRole('OWNER'), async (req, res, next) => {
  try {
    const reason = clean((req.body || {}).reason);
    if (reason.length < 3 || reason.length > 200) {
      return res.status(400).json({ error: 'A reason of 3 to 200 characters is required' });
    }
    const orgId = req.user.organisationId;
    const target = await prisma.income.findFirst({ where: { id: req.params.id, organisationId: orgId } });
    if (!target) return res.status(404).json({ error: 'Not found' });
    if (target.voidedAt) return res.status(409).json({ error: 'This is already voided' });
    const income = await prisma.$transaction(async (tx) => {
      const result = await tx.income.updateMany({
        where: { id: target.id, organisationId: orgId, voidedAt: null },
        data: { voidedAt: new Date(), voidReason: reason, voidedById: req.user.id },
      });
      if (result.count === 0) return null;
      await logAudit(tx, req, 'INCOME_VOIDED', 'Income', target.id, {
        reason,
        amount: target.amount,
        potId: target.potId,
        source: target.source,
        incomeDate: isoDate(target.incomeDate),
      });
      return tx.income.findFirst({ where: { id: target.id }, select: INCOME_SELECT });
    });
    if (!income) return res.status(409).json({ error: 'This is already voided' });
    res.json({ income: formatIncome(income) });
  } catch (err) {
    next(err);
  }
});

const DEPOSIT_SELECT = {
  id: true,
  fromAccount: true,
  toAccount: true,
  amount: true,
  depositDate: true,
  note: true,
  createdAt: true,
  voidedAt: true,
  voidReason: true,
  recordedBy: { select: { id: true, name: true } },
  voidedBy: { select: { id: true, name: true } },
};
const formatDeposit = (d) => ({ ...d, depositDate: isoDate(d.depositDate) });

// GET /api/money/deposits   Cash deposits, newest first (voided ones included and marked).
router.get('/deposits', async (req, res, next) => {
  try {
    const deposits = await prisma.deposit.findMany({
      where: { organisationId: req.user.organisationId },
      select: DEPOSIT_SELECT,
      orderBy: [{ depositDate: 'desc' }, { createdAt: 'desc' }],
      take: 100,
    });
    res.json({ deposits: deposits.map(formatDeposit) });
  } catch (err) {
    next(err);
  }
});

// POST /api/money/deposits   { amount, toAccount (MOBILE_MONEY or BANK), depositDate, note }
// Treasurer and assistant. Cash on hand goes into an account. It cannot be more than the cash on hand.
router.post('/deposits', async (req, res, next) => {
  try {
    const orgId = req.user.organisationId;
    const body = req.body || {};
    const errors = [];
    const amount = parseAmount(body.amount);
    if (!amount.ok || !amount.value) errors.push('Amount must be a whole number of shillings, 1 or more');
    const day = parseDay(body.depositDate, 'The date');
    if (!day.ok) errors.push(day.error);
    const toAccount = clean(body.toAccount).toUpperCase() || 'MOBILE_MONEY';
    if (!['MOBILE_MONEY', 'BANK'].includes(toAccount)) errors.push('Deposit into mobile money or the bank');
    const note = clean(body.note);
    if (note.length > 200) errors.push('The note can be up to 200 characters');
    if (errors.length) return res.status(400).json({ error: errors.join('. ') });

    const org = await prisma.organisation.findUnique({ where: { id: orgId }, select: { openingBalance: true } });
    const accounts = await computeAccounts(orgId, org ? org.openingBalance : 0);
    if (amount.value > accounts.CASH) {
      return res.status(400).json({
        error: `Cash on hand is ${accounts.CASH.toLocaleString('en-US')}, so a deposit of ${amount.value.toLocaleString('en-US')} is more than there is.`,
      });
    }

    const deposit = await prisma.$transaction(async (tx) => {
      const created = await tx.deposit.create({
        data: {
          organisationId: orgId,
          fromAccount: 'CASH',
          toAccount,
          amount: amount.value,
          depositDate: day.date,
          note: note || null,
          recordedById: req.user.id,
        },
        select: DEPOSIT_SELECT,
      });
      await logAudit(tx, req, 'CASH_DEPOSITED', 'Deposit', created.id, {
        amount: amount.value,
        from: 'CASH',
        to: toAccount,
        depositDate: isoDate(day.date),
        note: note || null,
      });
      return created;
    });
    res.status(201).json({ deposit: formatDeposit(deposit) });
  } catch (err) {
    next(err);
  }
});

// POST /api/money/deposits/:id/void   { reason }   Treasurer only, like other voids. The money goes back to cash on hand.
router.post('/deposits/:id/void', requireRole('OWNER'), async (req, res, next) => {
  try {
    const reason = clean((req.body || {}).reason);
    if (reason.length < 3 || reason.length > 200) {
      return res.status(400).json({ error: 'A reason of 3 to 200 characters is required' });
    }
    const orgId = req.user.organisationId;
    const target = await prisma.deposit.findFirst({ where: { id: req.params.id, organisationId: orgId } });
    if (!target) return res.status(404).json({ error: 'Deposit not found' });
    if (target.voidedAt) return res.status(409).json({ error: 'This deposit is already voided' });

    const deposit = await prisma.$transaction(async (tx) => {
      const result = await tx.deposit.updateMany({
        where: { id: target.id, organisationId: orgId, voidedAt: null },
        data: { voidedAt: new Date(), voidReason: reason, voidedById: req.user.id },
      });
      if (result.count === 0) return null;
      await logAudit(tx, req, 'CASH_DEPOSIT_VOIDED', 'Deposit', target.id, {
        reason,
        amount: target.amount,
        to: target.toAccount,
        depositDate: isoDate(target.depositDate),
      });
      return tx.deposit.findFirst({ where: { id: target.id }, select: DEPOSIT_SELECT });
    });
    if (!deposit) return res.status(409).json({ error: 'This deposit is already voided' });
    res.json({ deposit: formatDeposit(deposit) });
  } catch (err) {
    next(err);
  }
});

// PUT /api/money/opening-balance   { amount, date }   Treasurer only. Money already in the account before
// the app was used; it counts in the General fund. Send amount null to clear it.
router.put('/opening-balance', requireRole('OWNER'), async (req, res, next) => {
  try {
    const orgId = req.user.organisationId;
    const body = req.body || {};
    let amount = null;
    if (body.amount !== null && body.amount !== '' && body.amount !== undefined) {
      const n = typeof body.amount === 'string' && /^\d+$/.test(body.amount.trim()) ? Number(body.amount.trim()) : body.amount;
      if (!Number.isInteger(n) || n < 0 || n > 1_000_000_000) {
        return res.status(400).json({ error: 'The opening balance must be a whole number of shillings, 0 or more' });
      }
      amount = n;
    }
    let date = null;
    if (amount !== null) {
      const day = parseDay(body.date, 'The date');
      if (!day.ok) return res.status(400).json({ error: day.error });
      date = day.date;
    }
    const before = await prisma.organisation.findUnique({
      where: { id: orgId },
      select: { openingBalance: true, openingBalanceDate: true },
    });
    await prisma.$transaction(async (tx) => {
      await tx.organisation.update({ where: { id: orgId }, data: { openingBalance: amount, openingBalanceDate: date } });
      await logAudit(tx, req, 'OPENING_BALANCE_SET', 'Organisation', orgId, {
        from: { amount: before.openingBalance, date: isoDate(before.openingBalanceDate) },
        to: { amount, date: isoDate(date) },
      });
    });
    res.json(await computeBalances(orgId));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
module.exports.computeBalances = computeBalances;
module.exports.computeAccounts = computeAccounts;
