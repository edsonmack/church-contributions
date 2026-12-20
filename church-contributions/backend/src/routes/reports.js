const express = require('express');
const prisma = require('../db');
const config = require('../config');
const { requireAuth, requireRole, requirePage } = require('../middleware/auth');
const { clean, todayInZone } = require('../validate');
const { logAudit } = require('../audit');

const router = express.Router();
const ExcelJS = require('exceljs');
const { computeBalances } = require('./money');

router.use(requireAuth, requireRole('OWNER', 'ASSISTANT'));

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const isoDate = (d) => d.toISOString().slice(0, 10);

// First and last day of a month (YYYY-MM), as dates at midnight UTC.
function monthRange(month) {
  const [y, m] = month.split('-').map(Number);
  return { from: new Date(Date.UTC(y, m - 1, 1)), to: new Date(Date.UTC(y, m, 0)) };
}

function yearRange(year) {
  const y = Number(year);
  return { from: new Date(Date.UTC(y, 0, 1)), to: new Date(Date.UTC(y, 12, 0)) };
}

// Which payments belong to a period (a month range or a year range).
// A contribution type tied to a month (startMonth) counts in that month, whenever the money arrived.
// A type with no month counts by the date the money was received.
// With basis "received", every payment counts by the date the money was received, whatever its type.
function paymentsInPeriod(orgId, range, basis) {
  if (basis === 'received') return { organisationId: orgId, paymentDate: { gte: range.from, lte: range.to } };
  const fromMonth = isoDate(range.from).slice(0, 7);
  const toMonth = isoDate(range.to).slice(0, 7);
  return {
    organisationId: orgId,
    OR: [
      // A type tied to a month counts in that month.
      { contributionType: { startMonth: { gte: fromMonth, lte: toMonth } } },
      // Otherwise a payment marked "for month" counts in that month...
      { contributionType: { startMonth: null }, forMonth: { gte: fromMonth, lte: toMonth } },
      // ...and one with no month marked counts by the date received.
      { contributionType: { startMonth: null }, forMonth: null, paymentDate: { gte: range.from, lte: range.to } },
    ],
  };
}

// The month a payment counts for: its type's month if it has one, else the month it was marked for,
// else the month it was received. With basis "received" it is always the month it was received.
const effectiveMonth = (p, basis) =>
  (basis !== 'received' && ((p.contributionType && p.contributionType.startMonth) || p.forMonth)) ||
  isoDate(p.paymentDate).slice(0, 7);

// ?basis=contribution (default) or ?basis=received. Returns null when the value is not allowed.
function parseBasis(value) {
  const v = clean(value) || 'contribution';
  return v === 'contribution' || v === 'received' ? v : null;
}
const BASIS_ERROR = 'basis must be contribution or received';

// Builds the monthly status report for one contribution type. Shared by the screen and the Excel export.
// For a type tied to a month, that month is used (whatever month was asked for) and payments count
// whenever they were received. Otherwise payments are counted by the date they were received.
async function monthlyStatus(orgId, type, askedMonth, basis) {
  const byReceived = basis === 'received';
  const month = (!byReceived && type.startMonth) || askedMonth;
  const { from, to } = monthRange(month);

  const where = { organisationId: orgId, contributionTypeId: type.id, voidedAt: null };
  if (byReceived) {
    where.paymentDate = { gte: from, lte: to };
  } else if (!type.startMonth) {
    // Marked for this month, or not marked and received in it.
    where.OR = [{ forMonth: month }, { forMonth: null, paymentDate: { gte: from, lte: to } }];
  }
  const payments = await prisma.payment.findMany({
    where,
    select: { memberId: true, amount: true },
  });

  const paidBy = new Map();
  payments.forEach((p) => paidBy.set(p.memberId, (paidBy.get(p.memberId) || 0) + p.amount));

  // Everyone active is expected to pay. Someone deactivated since still appears if they paid.
  const memberSelect = { id: true, name: true, phone: true, leaderRank: true };
  const active = await prisma.member.findMany({
    where: { organisationId: orgId, active: true },
    select: memberSelect,
  });
  const activeIds = new Set(active.map((m) => m.id));
  const extraIds = [...paidBy.keys()].filter((id) => !activeIds.has(id));
  const extra = extraIds.length
    ? await prisma.member.findMany({
        where: { organisationId: orgId, id: { in: extraIds } },
        select: memberSelect,
      })
    : [];

  const expected = type.defaultAmount;
  const members = [...active, ...extra].map((m) => {
    const paid = paidBy.get(m.id) || 0;
    const status = paid >= expected ? 'PAID' : paid > 0 ? 'PARTIAL' : 'UNPAID';
    return {
      memberId: m.id,
      name: m.name,
      phone: m.phone,
      leaderRank: m.leaderRank,
      paid,
      owing: Math.max(expected - paid, 0),
      status,
    };
  });

  // People who still owe come first.
  const order = { UNPAID: 0, PARTIAL: 1, PAID: 2 };
  members.sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name));

  const count = (status) => members.filter((m) => m.status === status).length;
  return {
    month,
    period: { from: isoDate(from), to: isoDate(to) },
    contributionType: { id: type.id, name: type.name, defaultAmount: expected, startMonth: type.startMonth || null },
    totals: {
      memberCount: members.length,
      paidCount: count('PAID'),
      partialCount: count('PARTIAL'),
      unpaidCount: count('UNPAID'),
      expected: members.length * expected,
      collected: members.reduce((sum, m) => sum + m.paid, 0),
      outstanding: members.reduce((sum, m) => sum + m.owing, 0),
    },
    members,
  };
}

// Money collected in a period. Pass the year (YYYY) to also get the total for each month of it.
async function summarise(orgId, range, yearParam, basis) {
  const rows = await prisma.payment.findMany({
    where: paymentsInPeriod(orgId, range, basis),
    select: {
      amount: true,
      method: true,
      paymentDate: true,
      forMonth: true,
      voidedAt: true,
      contributionType: { select: { id: true, name: true, startMonth: true } },
    },
  });

  let totalCollected = 0;
  let paymentCount = 0;
  const voided = { count: 0, total: 0 };
  const byMethod = { CASH: { total: 0, count: 0 }, MOBILE_MONEY: { total: 0, count: 0 }, BANK: { total: 0, count: 0 } };
  const byType = new Map();
  const byMonth = new Map();
  const grid = new Map(); // contribution -> its total in each month (whole-year reports only)

  if (yearParam) {
    for (let m = 1; m <= 12; m += 1) {
      byMonth.set(`${yearParam}-${String(m).padStart(2, '0')}`, { month: `${yearParam}-${String(m).padStart(2, '0')}`, total: 0, count: 0 });
    }
  }

  rows.forEach((p) => {
    if (p.voidedAt) {
      voided.count += 1;
      voided.total += p.amount;
      return;
    }
    totalCollected += p.amount;
    paymentCount += 1;

    byMethod[p.method].total += p.amount;
    byMethod[p.method].count += 1;

    const t = byType.get(p.contributionType.id) || {
      contributionTypeId: p.contributionType.id,
      name: p.contributionType.name,
      total: 0,
      count: 0,
    };
    t.total += p.amount;
    t.count += 1;
    byType.set(p.contributionType.id, t);

    const month = effectiveMonth(p, basis);
    const bucket = byMonth.get(month);
    if (bucket) {
      bucket.total += p.amount;
      bucket.count += 1;
      let line = grid.get(p.contributionType.id);
      if (!line) {
        line = { contributionTypeId: p.contributionType.id, name: p.contributionType.name, total: 0, months: {} };
        grid.set(p.contributionType.id, line);
      }
      line.total += p.amount;
      line.months[month] = (line.months[month] || { total: 0, count: 0 });
      line.months[month].total += p.amount;
      line.months[month].count += 1;
    }
  });

  const response = {
    period: { from: isoDate(range.from), to: isoDate(range.to) },
    totalCollected,
    paymentCount,
    byContributionType: [...byType.values()].sort((a, b) => b.total - a.total),
    byMethod,
    voided,
  };
  if (yearParam) {
    response.byMonth = [...byMonth.values()];
    // One line per contribution with its total in each month, in the same order as byMonth, for example
    // ADA: Oct 20,000, Nov 18,000. Months with nothing paid are 0.
    response.byContributionMonth = [...grid.values()]
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
      .map((line) => ({
        contributionTypeId: line.contributionTypeId,
        name: line.name,
        total: line.total,
        months: response.byMonth.map((m) => ({
          month: m.month,
          total: line.months[m.month] ? line.months[m.month].total : 0,
          count: line.months[m.month] ? line.months[m.month].count : 0,
        })),
      }));
  }
  return response;
}

// Who has paid, paid part, or not paid for one contribution type in one month.
// Payments are counted by the date money was received (paymentDate), never by entry time,
// unless the contribution type is tied to a month (startMonth). Then its payments count for that
// month whenever they were received, and the month asked for is ignored.
// Voided payments are ignored. Several partial payments add up.
// GET /api/reports/monthly?contributionTypeId=...&month=2026-11   (month defaults to this month)
router.get('/monthly', async (req, res, next) => {
  try {
    const orgId = req.user.organisationId;

    const month = clean(req.query.month) || todayInZone(config.timezone).slice(0, 7);
    if (!MONTH_RE.test(month)) {
      return res.status(400).json({ error: 'month must be written YYYY-MM, for example 2026-11' });
    }

    const typeId = clean(req.query.contributionTypeId);
    if (!typeId) return res.status(400).json({ error: 'contributionTypeId is required' });

    const type = await prisma.contributionType.findFirst({
      where: { id: typeId, organisationId: orgId },
    });
    if (!type) return res.status(404).json({ error: 'Contribution type not found' });
    if (!type.defaultAmount) {
      return res.status(400).json({
        error:
          'This contribution type has no default amount, so there is nothing to compare payments against. Use the summary report instead.',
      });
    }

    res.json(await monthlyStatus(orgId, type, month));
  } catch (err) {
    next(err);
  }
});

// Money collected in a period, split by contribution type and by payment method.
// GET /api/reports/summary?month=2026-11    or    ?year=2026   (defaults to this month)
// With ?year=, also returns the total for each month of that year.
router.get('/summary', requirePage('reports'), async (req, res, next) => {
  try {
    const orgId = req.user.organisationId;
    const monthParam = clean(req.query.month);
    const yearParam = clean(req.query.year);
    const basis = parseBasis(req.query.basis);
    if (!basis) return res.status(400).json({ error: BASIS_ERROR });

    if (monthParam && yearParam) {
      return res.status(400).json({ error: 'Use either month or year, not both' });
    }

    let range;
    if (yearParam) {
      const y = Number(yearParam);
      if (!/^\d{4}$/.test(yearParam) || y < 2000 || y > 2100) {
        return res.status(400).json({ error: 'year must be four digits, for example 2026' });
      }
      range = yearRange(yearParam);
    } else {
      const month = monthParam || todayInZone(config.timezone).slice(0, 7);
      if (!MONTH_RE.test(month)) {
        return res.status(400).json({ error: 'month must be written YYYY-MM, for example 2026-11' });
      }
      range = monthRange(month);
    }

    const response = await summarise(orgId, range, yearParam, basis);
    res.json(response);
  } catch (err) {
    next(err);
  }
});

// ---------- Member grid: who paid what, month by month ----------

// One contribution over one year: every member down the side, the 12 months across, and in each box
// what that member paid toward it that month. A payment counts in the month it is for (its type's
// month, or the month it was marked for), otherwise in the month it was received. Voided ones never count.
async function memberGrid(orgId, type, year) {
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const range = yearRange(year);
  const payments = await prisma.payment.findMany({
    where: { ...paymentsInPeriod(orgId, range, 'contribution'), contributionTypeId: type.id, voidedAt: null },
    select: {
      memberId: true,
      amount: true,
      paymentDate: true,
      forMonth: true,
      contributionType: { select: { startMonth: true } },
    },
  });

  const cells = new Map(); // memberId -> { month -> amount }
  payments.forEach((p) => {
    const month = effectiveMonth(p, 'contribution');
    if (!months.includes(month)) return;
    const row = cells.get(p.memberId) || {};
    row[month] = (row[month] || 0) + p.amount;
    cells.set(p.memberId, row);
  });

  // Everyone active, plus anyone deactivated since who paid this year.
  const active = await prisma.member.findMany({
    where: { organisationId: orgId, active: true },
    select: { id: true, name: true, memberNumber: true },
  });
  const activeIds = new Set(active.map((m) => m.id));
  const extraIds = [...cells.keys()].filter((id) => !activeIds.has(id));
  const extra = extraIds.length
    ? await prisma.member.findMany({
        where: { organisationId: orgId, id: { in: extraIds } },
        select: { id: true, name: true, memberNumber: true },
      })
    : [];

  const members = [...active, ...extra]
    .map((m) => {
      const row = cells.get(m.id) || {};
      const amounts = months.map((mo) => row[mo] || 0);
      return {
        memberId: m.id,
        memberNumber: m.memberNumber,
        name: m.name,
        amounts,
        total: amounts.reduce((a, b) => a + b, 0),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const monthTotals = months.map((_, i) => members.reduce((sum, m) => sum + m.amounts[i], 0));
  const monthPayers = months.map((_, i) => members.filter((m) => m.amounts[i] > 0).length);
  return {
    year: String(year),
    contributionType: { id: type.id, name: type.name },
    months,
    members,
    monthTotals,
    monthPayers,
    total: monthTotals.reduce((a, b) => a + b, 0),
  };
}

async function gridInput(req, res) {
  const orgId = req.user.organisationId;
  const year = clean(req.query.year) || todayInZone(config.timezone).slice(0, 4);
  if (!/^\d{4}$/.test(year) || Number(year) < 2000 || Number(year) > 2100) {
    res.status(400).json({ error: 'year must be four digits, for example 2026' });
    return null;
  }
  const typeId = clean(req.query.contributionTypeId);
  if (!typeId) {
    res.status(400).json({ error: 'contributionTypeId is required' });
    return null;
  }
  const type = await prisma.contributionType.findFirst({ where: { id: typeId, organisationId: orgId } });
  if (!type) {
    res.status(404).json({ error: 'Contribution type not found' });
    return null;
  }
  return { orgId, year, type };
}

// GET /api/reports/grid?contributionTypeId=...&year=2026
router.get('/grid', requirePage('whoPaid'), async (req, res, next) => {
  try {
    const input = await gridInput(req, res);
    if (!input) return;
    res.json(await memberGrid(input.orgId, input.type, input.year));
  } catch (err) {
    next(err);
  }
});

// ---------- Excel export ----------

const INK = 'FF1F3A93';
const TZS_FORMAT = '#,##0';
const METHOD_LABEL = { CASH: 'Cash', MOBILE_MONEY: 'Mobile money', BANK: 'Bank' };
const STATUS_LABEL = { PAID: 'Paid', PARTIAL: 'Part paid', UNPAID: 'Not paid' };

function monthName(month) {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

// A time shown the way people in Tanzania read it, for example "2026-11-04 23:15".
function tanzaniaTime(date) {
  if (!date) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: config.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (t) => parts.find((x) => x.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
}

function styleHeader(row) {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: INK } };
  row.alignment = { vertical: 'middle', wrapText: true };
}

// GET /api/reports/export?month=2026-11    or    ?year=2026
// An Excel file with a summary, every payment in the period (voided ones marked), and for a month
// also who has paid or still owes for each contribution that has a usual amount.
router.get('/export', requirePage('reports'), requirePage('downloads'), async (req, res, next) => {
  try {
    const orgId = req.user.organisationId;
    const monthParam = clean(req.query.month);
    const yearParam = clean(req.query.year);
    const basis = parseBasis(req.query.basis);
    if (!basis) return res.status(400).json({ error: BASIS_ERROR });
    const byReceived = basis === 'received';

    if (monthParam && yearParam) {
      return res.status(400).json({ error: 'Use either month or year, not both' });
    }

    let range;
    let label;
    let fileLabel;
    if (yearParam) {
      const y = Number(yearParam);
      if (!/^\d{4}$/.test(yearParam) || y < 2000 || y > 2100) {
        return res.status(400).json({ error: 'year must be four digits, for example 2026' });
      }
      range = yearRange(yearParam);
      label = yearParam;
      fileLabel = yearParam;
    } else {
      const month = monthParam || todayInZone(config.timezone).slice(0, 7);
      if (!MONTH_RE.test(month)) {
        return res.status(400).json({ error: 'month must be written YYYY-MM, for example 2026-11' });
      }
      range = monthRange(month);
      label = monthName(month);
      fileLabel = month;
    }

    const org = await prisma.organisation.findUnique({
      where: { id: orgId },
      select: { name: true },
    });
    const summary = await summarise(orgId, range, yearParam || null, basis);

    const payments = await prisma.payment.findMany({
      where: paymentsInPeriod(orgId, range, basis),
      orderBy: { paymentDate: 'asc' },
      select: {
        amount: true,
        method: true,
        mobileRef: true,
        paymentDate: true,
        forMonth: true,
        notes: true,
        createdAt: true,
        voidedAt: true,
        voidReason: true,
        member: { select: { name: true, phone: true } },
        contributionType: { select: { name: true, startMonth: true } },
        recordedBy: { select: { name: true } },
        voidedBy: { select: { name: true } },
      },
    });
    payments.sort((a, b) => a.paymentDate - b.paymentDate || a.createdAt - b.createdAt);

    const wb = new ExcelJS.Workbook();
    wb.creator = org ? org.name : 'Contributions';
    wb.created = new Date();

    // --- Summary ---
    const ws = wb.addWorksheet('Summary', { views: [{ showGridLines: false }] });
    ws.columns = [{ width: 34 }, { width: 18 }, { width: 14 }];
    ws.addRow([org ? org.name : '']).font = { bold: true, size: 16, color: { argb: INK } };
    ws.addRow([byReceived ? `Contributions received in ${label}` : `Contributions for ${label}`]).font = { size: 12 };
    ws.addRow([
      byReceived
        ? 'Every payment counts in the month the money was received, whatever month the contribution is for.'
        : 'Each contribution counts in the month it belongs to, whenever the money was received.',
    ]).font = {
      italic: true,
      color: { argb: 'FF666666' },
    };
    ws.addRow([`Period: ${summary.period.from} to ${summary.period.to}`]);
    ws.addRow([`Prepared ${tanzaniaTime(new Date())} (Tanzania time). All amounts are Tanzanian shillings (TZS).`]).font = {
      italic: true,
      color: { argb: 'FF666666' },
    };
    ws.addRow([]);

    const section = (title, headers) => {
      const t = ws.addRow([title]);
      t.font = { bold: true, size: 12, color: { argb: INK } };
      const h = ws.addRow(headers);
      styleHeader(h);
    };
    const money = (row, cols) => cols.forEach((c) => (row.getCell(c).numFmt = TZS_FORMAT));

    section('Total', ['', 'Amount (TZS)', 'Payments']);
    const total = ws.addRow(['Total collected', summary.totalCollected, summary.paymentCount]);
    total.font = { bold: true };
    money(total, [2]);
    ws.addRow([]);

    section('By contribution', ['Contribution', 'Amount (TZS)', 'Payments']);
    if (summary.byContributionType.length === 0) ws.addRow(['No payments in this period']);
    summary.byContributionType.forEach((t) => money(ws.addRow([t.name, t.total, t.count]), [2]));
    ws.addRow([]);

    section('By payment method', ['Method', 'Amount (TZS)', 'Payments']);
    Object.entries(summary.byMethod).forEach(([m, v]) => money(ws.addRow([METHOD_LABEL[m], v.total, v.count]), [2]));
    ws.addRow([]);

    if (summary.byMonth) {
      section('By month', ['Month', 'Amount (TZS)', 'Payments']);
      summary.byMonth.forEach((m) => money(ws.addRow([monthName(m.month), m.total, m.count]), [2]));
      ws.addRow([]);
    }

    section('Voided payments (not counted above)', ['', 'Amount (TZS)', 'Payments']);
    money(ws.addRow(['Voided', summary.voided.total, summary.voided.count]), [2]);

    // --- Each contribution, month by month (whole year only) ---
    if (summary.byContributionMonth) {
      const wg = wb.addWorksheet('By contribution and month', { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] });
      wg.columns = [
        { header: 'Contribution', key: 'name', width: 28 },
        ...summary.byMonth.map((m) => ({
          header: monthName(m.month).replace(/^(\w{3})\w*/, '$1'),
          key: m.month,
          width: 13,
          style: { numFmt: TZS_FORMAT },
        })),
        { header: 'Total', key: 'total', width: 16, style: { numFmt: TZS_FORMAT } },
      ];
      styleHeader(wg.getRow(1));
      summary.byContributionMonth.forEach((line) => {
        const row = { name: line.name, total: line.total };
        line.months.forEach((m) => {
          row[m.month] = m.total;
        });
        wg.addRow(row);
      });
      if (summary.byContributionMonth.length === 0) wg.addRow({ name: 'No payments in this period' });
      const all = { name: 'All contributions', total: summary.totalCollected };
      summary.byMonth.forEach((m) => {
        all[m.month] = m.total;
      });
      const totalRow = wg.addRow(all);
      totalRow.font = { bold: true };
      wg.addRow([]);
      wg.addRow([
        byReceived
          ? 'Each payment counts in the month the money was received.'
          : 'Each payment counts in the month the contribution is for, whenever the money was received.',
      ]).font = { italic: true, color: { argb: 'FF666666' } };
    }

    // --- Payments ---
    const wp = wb.addWorksheet('Payments', { views: [{ state: 'frozen', ySplit: 1 }] });
    wp.columns = [
      { header: 'Date received', key: 'date', width: 14 },
      { header: 'Member', key: 'member', width: 26 },
      { header: 'Phone', key: 'phone', width: 16 },
      { header: 'Contribution', key: 'type', width: 22 },
      { header: 'Counts for month', key: 'forMonth', width: 18 },
      { header: 'Amount (TZS)', key: 'amount', width: 15, style: { numFmt: TZS_FORMAT } },
      { header: 'Paid by', key: 'method', width: 14 },
      { header: 'Mobile money reference', key: 'ref', width: 24 },
      { header: 'Status', key: 'status', width: 10 },
      { header: 'Recorded by', key: 'by', width: 18 },
      { header: 'Recorded at', key: 'at', width: 18 },
      { header: 'Void reason', key: 'voidReason', width: 30 },
      { header: 'Voided by', key: 'voidedBy', width: 18 },
      { header: 'Note', key: 'notes', width: 30 },
    ];
    styleHeader(wp.getRow(1));
    payments.forEach((p) => {
      const row = wp.addRow({
        date: p.paymentDate,
        member: p.member ? p.member.name : '',
        phone: p.member && p.member.phone ? p.member.phone : '',
        type: p.contributionType ? p.contributionType.name : '',
        forMonth: monthName(effectiveMonth(p)),
        amount: p.amount,
        method: METHOD_LABEL[p.method] || p.method,
        ref: p.mobileRef || '',
        status: p.voidedAt ? 'VOIDED' : 'Valid',
        by: p.recordedBy ? p.recordedBy.name : '',
        at: tanzaniaTime(p.createdAt),
        voidReason: p.voidReason || '',
        voidedBy: p.voidedBy ? p.voidedBy.name : '',
        notes: p.notes || '',
      });
      row.getCell('date').numFmt = 'yyyy-mm-dd';
      row.getCell('phone').numFmt = '@';
      if (p.voidedAt) row.font = { strike: true, color: { argb: 'FFB3261E' } };
    });
    wp.autoFilter = { from: 'A1', to: 'N1' };

    // --- Who has paid (one month only) ---
    if (monthParam || !yearParam) {
      const month = range.from.toISOString().slice(0, 7);
      const types = await prisma.contributionType.findMany({
        where: { organisationId: orgId, active: true },
        orderBy: { name: 'asc' },
      });
      // A type tied to another month belongs in that month's file, not this one.
      const withAmount = types.filter((t) => t.defaultAmount && (byReceived || !t.startMonth || t.startMonth === month));
      if (withAmount.length) {
        const wm = wb.addWorksheet('Who has paid', { views: [{ state: 'frozen', ySplit: 1 }] });
        wm.columns = [
          { header: 'Contribution', key: 'type', width: 22 },
          { header: 'Member', key: 'member', width: 26 },
          { header: 'Phone', key: 'phone', width: 16 },
          { header: 'Usual amount (TZS)', key: 'expected', width: 18, style: { numFmt: TZS_FORMAT } },
          { header: 'Paid (TZS)', key: 'paid', width: 14, style: { numFmt: TZS_FORMAT } },
          { header: 'Still owing (TZS)', key: 'owing', width: 17, style: { numFmt: TZS_FORMAT } },
          { header: 'Status', key: 'status', width: 12 },
        ];
        styleHeader(wm.getRow(1));
        for (const type of withAmount) {
          const report = await monthlyStatus(orgId, type, month, basis);
          report.members.forEach((m) => {
            const row = wm.addRow({
              type: type.name,
              member: m.name,
              phone: m.phone || '',
              expected: type.defaultAmount,
              paid: m.paid,
              owing: m.owing,
              status: STATUS_LABEL[m.status],
            });
            row.getCell('phone').numFmt = '@';
          });
        }
      }
    }

    // --- Expenses in the period (by the date the money was spent) ---
    const expenses = await prisma.expense.findMany({
      where: { organisationId: orgId, expenseDate: { gte: range.from, lte: range.to } },
      orderBy: [{ expenseDate: 'asc' }, { createdAt: 'asc' }],
      select: {
        amount: true,
        expenseDate: true,
        note: true,
        createdAt: true,
        voidedAt: true,
        voidReason: true,
        pot: { select: { name: true } },
        recordedBy: { select: { name: true } },
      },
    });
    const we = wb.addWorksheet('Expenses', { views: [{ state: 'frozen', ySplit: 1 }] });
    we.columns = [
      { header: 'Date spent', key: 'date', width: 14 },
      { header: 'Pot', key: 'pot', width: 24 },
      { header: 'What it was for', key: 'note', width: 40 },
      { header: 'Amount (TZS)', key: 'amount', width: 15, style: { numFmt: TZS_FORMAT } },
      { header: 'Status', key: 'status', width: 10 },
      { header: 'Recorded by', key: 'by', width: 18 },
      { header: 'Recorded at', key: 'at', width: 18 },
      { header: 'Void reason', key: 'voidReason', width: 30 },
    ];
    styleHeader(we.getRow(1));
    let spentTotal = 0;
    expenses.forEach((e) => {
      if (!e.voidedAt) spentTotal += e.amount;
      const row = we.addRow({
        date: e.expenseDate,
        pot: e.pot ? e.pot.name : 'General fund',
        note: e.note,
        amount: e.amount,
        status: e.voidedAt ? 'VOIDED' : 'Valid',
        by: e.recordedBy ? e.recordedBy.name : '',
        at: tanzaniaTime(e.createdAt),
        voidReason: e.voidReason || '',
      });
      row.getCell('date').numFmt = 'yyyy-mm-dd';
      if (e.voidedAt) row.font = { strike: true, color: { argb: 'FFB3261E' } };
    });
    if (expenses.length === 0) we.addRow({ pot: 'No expenses in this period' });
    const spentRow = we.addRow({ note: 'Total spent (voided not counted)', amount: spentTotal });
    spentRow.font = { bold: true };

    // --- Balances by pot, as they stand today (all time, not just this period) ---
    const balances = await computeBalances(orgId);
    const wbal = wb.addWorksheet('Balances by pot', { views: [{ state: 'frozen', ySplit: 1 }] });
    wbal.columns = [
      { header: 'Pot', key: 'name', width: 26 },
      { header: 'Target (TZS)', key: 'target', width: 14, style: { numFmt: TZS_FORMAT } },
      { header: 'Budget (TZS)', key: 'budget', width: 14, style: { numFmt: TZS_FORMAT } },
      { header: 'Opening (TZS)', key: 'opening', width: 14, style: { numFmt: TZS_FORMAT } },
      { header: 'Collected (TZS)', key: 'collected', width: 15, style: { numFmt: TZS_FORMAT } },
      { header: 'Received from church etc. (TZS)', key: 'received', width: 18, style: { numFmt: TZS_FORMAT } },
      { header: 'Spent (TZS)', key: 'spent', width: 14, style: { numFmt: TZS_FORMAT } },
      { header: 'Moved in (TZS)', key: 'movedIn', width: 15, style: { numFmt: TZS_FORMAT } },
      { header: 'Moved out (TZS)', key: 'movedOut', width: 15, style: { numFmt: TZS_FORMAT } },
      { header: 'Balance (TZS)', key: 'balance', width: 15, style: { numFmt: TZS_FORMAT } },
    ];
    styleHeader(wbal.getRow(1));
    const g = balances.general;
    wbal.addRow({ name: g.name, opening: g.openingBalance, collected: g.collected, received: g.received, spent: g.spent, movedIn: g.movedIn, movedOut: g.movedOut, balance: g.balance });
    balances.pots.forEach((pot) => {
      const row = wbal.addRow({
        name: pot.name,
        target: pot.target,
        budget: pot.budget,
        collected: pot.collected,
        received: pot.received,
        spent: pot.spent,
        movedIn: pot.movedIn,
        movedOut: pot.movedOut,
        balance: pot.balance,
      });
      if (pot.balance < 0) row.getCell('balance').font = { bold: true, color: { argb: 'FFB3261E' } };
    });
    const totalBal = wbal.addRow({ name: 'Account balance', balance: balances.total });
    totalBal.font = { bold: true };
    wbal.addRow([]);
    wbal.addRow([`Balances as of ${tanzaniaTime(new Date())} (Tanzania time), from every record so far.`]).font = {
      italic: true,
      color: { argb: 'FF666666' },
    };

    await logAudit(prisma, req, 'REPORT_EXPORTED', 'Report', fileLabel, {
      period: summary.period,
      basis,
      payments: payments.length,
    });

    const buffer = await wb.xlsx.writeBuffer();
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="contributions-${fileLabel}${byReceived ? '-received' : ''}.xlsx"`,
      'Cache-Control': 'no-store',
    });
    res.send(Buffer.from(buffer));
  } catch (err) {
    next(err);
  }
});

// GET /api/reports/grid/export?contributionTypeId=...&year=2026   The member grid as an Excel file to share.
router.get('/grid/export', requirePage('whoPaid'), requirePage('downloads'), async (req, res, next) => {
  try {
    const input = await gridInput(req, res);
    if (!input) return;
    const grid = await memberGrid(input.orgId, input.type, input.year);
    const org = await prisma.organisation.findUnique({ where: { id: input.orgId }, select: { name: true } });

    const wb = new ExcelJS.Workbook();
    wb.creator = org ? org.name : 'Contributions';
    wb.created = new Date();
    const ws = wb.addWorksheet(`${grid.contributionType.name} ${grid.year}`.slice(0, 31), {
      views: [{ state: 'frozen', xSplit: 2, ySplit: 4 }],
      pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });
    ws.addRow([org ? org.name : '']).font = { bold: true, size: 14, color: { argb: INK } };
    ws.addRow([`${grid.contributionType.name}, ${grid.year}: amount paid by each member, month by month (TZS)`]).font = { size: 12 };
    ws.addRow([`Prepared ${tanzaniaTime(new Date())} (Tanzania time)`]).font = { italic: true, color: { argb: 'FF666666' } };
    const header = ws.addRow(['No.', 'Member', ...grid.months.map((m) => monthName(m).slice(0, 3)), 'Total']);
    styleHeader(header);
    ws.getColumn(1).width = 5;
    ws.getColumn(2).width = 28;
    for (let c = 3; c <= 14; c += 1) ws.getColumn(c).width = 10;
    ws.getColumn(15).width = 13;

    const GREEN = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD7F0E1' } };
    grid.members.forEach((m, i) => {
      const row = ws.addRow([m.memberNumber || i + 1, m.name, ...m.amounts.map((a) => (a > 0 ? a : null)), m.total || null]);
      m.amounts.forEach((a, j) => {
        const cell = row.getCell(3 + j);
        cell.numFmt = TZS_FORMAT;
        cell.alignment = { horizontal: 'center' };
        if (a > 0) cell.fill = GREEN;
        cell.border = { top: { style: 'thin', color: { argb: 'FFC9D2E0' } }, bottom: { style: 'thin', color: { argb: 'FFC9D2E0' } } };
      });
      row.getCell(15).numFmt = TZS_FORMAT;
      row.getCell(15).font = { bold: true };
    });
    const totals = ws.addRow(['', 'Total', ...grid.monthTotals, grid.total]);
    totals.font = { bold: true };
    for (let c = 3; c <= 15; c += 1) totals.getCell(c).numFmt = TZS_FORMAT;
    ws.addRow(['', 'Members who paid', ...grid.monthPayers]).font = { italic: true };

    await logAudit(prisma, req, 'REPORT_EXPORTED', 'Report', `grid-${grid.year}`, {
      contributionTypeId: grid.contributionType.id,
      year: grid.year,
    });

    const buffer = await wb.xlsx.writeBuffer();
    const safe = grid.contributionType.name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'contribution';
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${safe}-${grid.year}.xlsx"`,
      'Cache-Control': 'no-store',
    });
    res.send(Buffer.from(buffer));
  } catch (err) {
    next(err);
  }
});

// ADA is the monthly contribution shown month by month. Every other contribution is shown as one
// amount per member. A name starting with ADA counts, for example "ADA 2026".
const isMonthlyGrid = (type) => /^ADA\b/i.test(type.name.trim()) && !type.startMonth;

// GET /api/reports/members-workbook?year=2026
// One Excel file to share with members: a sheet per contribution with payments that year, ADA first.
// ADA: members down the side, months across. Others: members down the side, one amount each.
router.get('/members-workbook', requirePage('whoPaid'), requirePage('downloads'), async (req, res, next) => {
  try {
    const orgId = req.user.organisationId;
    const year = clean(req.query.year) || todayInZone(config.timezone).slice(0, 4);
    if (!/^\d{4}$/.test(year) || Number(year) < 2000 || Number(year) > 2100) {
      return res.status(400).json({ error: 'year must be four digits, for example 2026' });
    }
    const org = await prisma.organisation.findUnique({ where: { id: orgId }, select: { name: true } });
    const types = await prisma.contributionType.findMany({ where: { organisationId: orgId }, orderBy: { name: 'asc' } });

    const grids = [];
    for (const type of types) {
      const grid = await memberGrid(orgId, type, year);
      if (grid.total > 0 || (isMonthlyGrid(type) && type.active)) grids.push({ type, grid });
    }
    grids.sort((a, b) => isMonthlyGrid(b.type) - isMonthlyGrid(a.type) || a.type.name.localeCompare(b.type.name));
    if (grids.length === 0) return res.status(400).json({ error: `No payments were recorded for ${year}` });

    const wb = new ExcelJS.Workbook();
    wb.creator = org ? org.name : 'Contributions';
    wb.created = new Date();
    const GREEN = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD7F0E1' } };
    const used = new Set();

    grids.forEach(({ type, grid }) => {
      let sheetName = type.name.replace(/[\\/?*:[\]]/g, ' ').slice(0, 31) || 'Contribution';
      while (used.has(sheetName.toLowerCase())) sheetName = `${sheetName.slice(0, 28)} ${used.size}`;
      used.add(sheetName.toLowerCase());
      const monthly = isMonthlyGrid(type);
      const ws = wb.addWorksheet(sheetName, {
        views: [{ state: 'frozen', xSplit: 2, ySplit: 4 }],
        pageSetup: { orientation: monthly ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
      });
      ws.addRow([org ? org.name : '']).font = { bold: true, size: 14, color: { argb: INK } };
      ws.addRow([
        monthly
          ? `${type.name}, ${year}: amount paid by each member, month by month (TZS)`
          : `${type.name}, ${year}: amount given by each member (TZS)`,
      ]).font = { size: 12 };
      ws.addRow([`Prepared ${tanzaniaTime(new Date())} (Tanzania time)`]).font = { italic: true, color: { argb: 'FF666666' } };
      ws.getColumn(1).width = 5;
      ws.getColumn(2).width = 28;

      if (monthly) {
        styleHeader(ws.addRow(['No.', 'Member', ...grid.months.map((m) => monthName(m).slice(0, 3)), 'Total']));
        for (let c = 3; c <= 14; c += 1) ws.getColumn(c).width = 10;
        ws.getColumn(15).width = 13;
        grid.members.forEach((m, i) => {
          const row = ws.addRow([m.memberNumber || i + 1, m.name, ...m.amounts.map((a) => (a > 0 ? a : null)), m.total || null]);
          m.amounts.forEach((a, j) => {
            const cell = row.getCell(3 + j);
            cell.numFmt = TZS_FORMAT;
            cell.alignment = { horizontal: 'center' };
            if (a > 0) cell.fill = GREEN;
          });
          row.getCell(15).numFmt = TZS_FORMAT;
          row.getCell(15).font = { bold: true };
        });
        const totals = ws.addRow(['', 'Total', ...grid.monthTotals, grid.total]);
        totals.font = { bold: true };
        for (let c = 3; c <= 15; c += 1) totals.getCell(c).numFmt = TZS_FORMAT;
        ws.addRow(['', 'Members who paid', ...grid.monthPayers]).font = { italic: true };
      } else {
        styleHeader(ws.addRow(['No.', 'Member', 'Amount (TZS)']));
        ws.getColumn(3).width = 16;
        grid.members.forEach((m, i) => {
          const row = ws.addRow([m.memberNumber || i + 1, m.name, m.total || null]);
          row.getCell(3).numFmt = TZS_FORMAT;
          if (m.total > 0) row.getCell(3).fill = GREEN;
        });
        const totals = ws.addRow(['', 'Total', grid.total]);
        totals.font = { bold: true };
        totals.getCell(3).numFmt = TZS_FORMAT;
        ws.addRow(['', 'Members who gave', grid.members.filter((m) => m.total > 0).length]).font = { italic: true };
      }
    });

    await logAudit(prisma, req, 'REPORT_EXPORTED', 'Report', `members-${year}`, { year, sheets: grids.length });
    const buffer = await wb.xlsx.writeBuffer();
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="member-contributions-${year}.xlsx"`,
      'Cache-Control': 'no-store',
    });
    res.send(Buffer.from(buffer));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
