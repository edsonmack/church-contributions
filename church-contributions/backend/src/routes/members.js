const express = require('express');
const prisma = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { clean, normalisePhone } = require('../validate');
const { logAudit } = require('../audit');
const { findSimilarMembers } = require('../similar');

const router = express.Router();

// Both the treasurer and the assistant can manage members.
router.use(requireAuth, requireRole('OWNER', 'ASSISTANT'));

const FIELDS = { id: true, memberNumber: true, leaderRank: true, isYouth: true, name: true, phone: true, active: true, createdAt: true };
const MAX_NUMBER = 999999;

// The next free member number in this group: one more than the highest so far.
async function nextNumber(db, orgId) {
  const top = await db.member.aggregate({ where: { organisationId: orgId }, _max: { memberNumber: true } });
  return (top._max.memberNumber || 0) + 1;
}

// A member number written by the treasurer: a whole number from 1 up. Returns { ok, value }.
function parseNumber(v) {
  const n = typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v.trim()) : v;
  if (!Number.isInteger(n) || n < 1 || n > MAX_NUMBER) return { ok: false };
  return { ok: true, value: n };
}

// Checks name and phone. With partial = true, fields that were not sent are skipped.
function validateMember(input, { partial = false } = {}) {
  const errors = [];
  const data = {};

  if (!partial || input.name !== undefined) {
    const name = clean(input.name);
    if (!name || name.length > 100) errors.push('Name is required (up to 100 characters)');
    else data.name = name;
  }

  if (input.phone !== undefined) {
    if (input.phone === null || clean(input.phone) === '') {
      data.phone = null;
    } else {
      const phone = normalisePhone(input.phone);
      if (!phone) errors.push('Phone number is not valid');
      else data.phone = phone;
    }
  }

  if (input.isYouth !== undefined) {
    if (typeof input.isYouth !== 'boolean') errors.push('Youth must be true or false');
    else data.isYouth = input.isYouth;
  }

  return { errors, data };
}

// List members. Optional: ?search=jo  and  ?active=true|false
router.get('/', async (req, res, next) => {
  try {
    const where = { organisationId: req.user.organisationId };
    if (req.query.active === 'true') where.active = true;
    if (req.query.active === 'false') where.active = false;
    const search = clean(req.query.search);
    if (search) {
      // A number finds that member number; anything else searches names.
      if (/^\d+$/.test(search)) where.memberNumber = Number(search);
      else where.name = { contains: search, mode: 'insensitive' };
    }

    const members = await prisma.member.findMany({
      where,
      select: FIELDS,
      orderBy: { name: 'asc' },
      take: 1000,
    });
    res.json({ members });
  } catch (err) {
    next(err);
  }
});

// Members whose name looks like the one typed, including deactivated ones.
// GET /api/members/similar?name=Anna%20Lauwo   (used by the Add member form while you type)
router.get('/similar', async (req, res, next) => {
  try {
    const name = clean(req.query.name);
    if (name.length < 2) return res.json({ matches: [] });
    const all = await prisma.member.findMany({
      where: { organisationId: req.user.organisationId },
      select: { id: true, memberNumber: true, name: true, phone: true, active: true, isYouth: true },
    });
    res.json({ matches: findSimilarMembers(name, all) });
  } catch (err) {
    next(err);
  }
});

// Add one member. If the name looks like an existing member's, the answer is 409 with the matches,
// and the same request sent again with allowDuplicate: true adds the member anyway.
router.post('/', async (req, res, next) => {
  try {
    const { errors, data } = validateMember(req.body || {});
    let chosenNumber = null;
    if (req.body && req.body.memberNumber !== undefined && req.body.memberNumber !== null && req.body.memberNumber !== '') {
      const parsed = parseNumber(req.body.memberNumber);
      if (!parsed.ok) errors.push('Member number must be a whole number, 1 or more');
      else chosenNumber = parsed.value;
    }
    if (errors.length) return res.status(400).json({ error: errors.join('. ') });

    if (chosenNumber) {
      const taken = await prisma.member.findFirst({
        where: { organisationId: req.user.organisationId, memberNumber: chosenNumber },
        select: { name: true },
      });
      if (taken) return res.status(409).json({ error: `Number ${chosenNumber} already belongs to ${taken.name}` });
    }

    if (req.body.allowDuplicate !== true) {
      const all = await prisma.member.findMany({
        where: { organisationId: req.user.organisationId },
        select: { id: true, memberNumber: true, name: true, phone: true, active: true, isYouth: true },
      });
      const matches = findSimilarMembers(data.name, all);
      if (matches.length) {
        return res.status(409).json({
          error: 'A member with a similar name already exists. Check the list, or add anyway if this is a different person.',
          code: 'SIMILAR_NAME',
          matches,
        });
      }
    }

    if (data.phone) {
      const clash = await prisma.member.findFirst({
        where: { organisationId: req.user.organisationId, phone: data.phone },
      });
      if (clash) {
        return res.status(409).json({ error: 'A member with this phone number already exists' });
      }
    }

    const member = await prisma.$transaction(async (tx) => {
      const memberNumber = chosenNumber || (await nextNumber(tx, req.user.organisationId));
      const created = await tx.member.create({
        data: {
          organisationId: req.user.organisationId,
          memberNumber,
          name: data.name,
          phone: data.phone ?? null,
          isYouth: data.isYouth ?? true,
        },
        select: FIELDS,
      });
      await logAudit(tx, req, 'MEMBER_CREATED', 'Member', created.id, {
        memberNumber: created.memberNumber,
        name: created.name,
        phone: created.phone,
        isYouth: created.isYouth,
        ...(req.body.allowDuplicate === true ? { addedDespiteSimilarName: true } : {}),
      });
      return created;
    });

    res.status(201).json({ member });
  } catch (err) {
    next(err);
  }
});

// Add many members at once (for loading the first list). All or nothing.
router.post('/bulk', async (req, res, next) => {
  try {
    const rows = req.body && Array.isArray(req.body.members) ? req.body.members : null;
    if (!rows || rows.length === 0 || rows.length > 500) {
      return res.status(400).json({ error: 'Send a list of 1 to 500 members' });
    }

    const problems = [];
    const valid = [];
    const phonesInList = new Set();

    rows.forEach((row, i) => {
      const { errors, data } = validateMember(row && typeof row === 'object' ? row : {});
      if (errors.length) {
        problems.push(`Row ${i + 1}: ${errors.join(', ')}`);
        return;
      }
      if (data.phone) {
        if (phonesInList.has(data.phone)) {
          problems.push(`Row ${i + 1}: phone number ${data.phone} is repeated in this list`);
          return;
        }
        phonesInList.add(data.phone);
      }
      valid.push({ rowNumber: i + 1, name: data.name, phone: data.phone ?? null, isYouth: data.isYouth ?? true });
    });

    if (phonesInList.size) {
      const existing = await prisma.member.findMany({
        where: { organisationId: req.user.organisationId, phone: { in: [...phonesInList] } },
        select: { phone: true },
      });
      const taken = new Set(existing.map((m) => m.phone));
      valid.forEach((v) => {
        if (v.phone && taken.has(v.phone)) {
          problems.push(`Row ${v.rowNumber}: phone number ${v.phone} already belongs to a member`);
        }
      });
    }

    if (problems.length) {
      return res.status(400).json({
        error: 'Nothing was imported. Fix these rows and try again.',
        rows: problems.slice(0, 50),
      });
    }

    await prisma.$transaction(async (tx) => {
      const first = await nextNumber(tx, req.user.organisationId);
      await tx.member.createMany({
        data: valid.map((v, i) => ({
          organisationId: req.user.organisationId,
          memberNumber: first + i,
          name: v.name,
          phone: v.phone,
          isYouth: v.isYouth,
        })),
      });
      await logAudit(tx, req, 'MEMBERS_IMPORTED', 'Member', 'bulk', { count: valid.length });
    });

    res.status(201).json({ imported: valid.length });
  } catch (err) {
    next(err);
  }
});

// Change a member's name, phone or youth group, or deactivate / reactivate them. Nothing is deleted.
router.patch('/:id', async (req, res, next) => {
  try {
    const body = req.body || {};
    const { errors, data } = validateMember(body, { partial: true });
    if (body.active !== undefined) {
      if (typeof body.active !== 'boolean') errors.push('active must be true or false');
      else data.active = body.active;
    }
    if (body.memberNumber !== undefined) {
      const parsed = parseNumber(body.memberNumber);
      if (!parsed.ok) errors.push('Member number must be a whole number, 1 or more');
      else data.memberNumber = parsed.value;
    }
    if (body.leaderRank !== undefined) {
      if (body.leaderRank === null || body.leaderRank === '') data.leaderRank = null;
      else if (Number.isInteger(Number(body.leaderRank)) && Number(body.leaderRank) >= 1 && Number(body.leaderRank) <= 6) {
        data.leaderRank = Number(body.leaderRank);
      } else errors.push('Leader position must be 1 to 6, or empty');
    }
    if (errors.length) return res.status(400).json({ error: errors.join('. ') });
    if (Object.keys(data).length === 0) {
      return res.status(400).json({ error: 'Nothing to change' });
    }

    // Filtering by organisationId means you can never touch another organisation's member.
    const target = await prisma.member.findFirst({
      where: { id: req.params.id, organisationId: req.user.organisationId },
    });
    if (!target) return res.status(404).json({ error: 'Member not found' });

    if (data.phone) {
      const clash = await prisma.member.findFirst({
        where: { organisationId: req.user.organisationId, phone: data.phone },
      });
      if (clash && clash.id !== target.id) {
        return res.status(409).json({ error: 'Another member already has this phone number' });
      }
    }
    if (data.memberNumber) {
      const clash = await prisma.member.findFirst({
        where: { organisationId: req.user.organisationId, memberNumber: data.memberNumber },
        select: { id: true, name: true },
      });
      if (clash && clash.id !== target.id) {
        return res.status(409).json({ error: `Number ${data.memberNumber} already belongs to ${clash.name}` });
      }
    }

    const changes = {};
    Object.keys(data).forEach((key) => {
      if (data[key] !== target[key]) changes[key] = { from: target[key], to: data[key] };
    });
    if (Object.keys(changes).length === 0) {
      return res.json({ member: pickFields(target) });
    }

    const member = await prisma.$transaction(async (tx) => {
      // Each leader position belongs to one member: giving it to this member takes it from anyone else.
      if (data.leaderRank) {
        await tx.member.updateMany({
          where: { organisationId: req.user.organisationId, leaderRank: data.leaderRank, id: { not: target.id } },
          data: { leaderRank: null },
        });
      }
      const updated = await tx.member.update({
        where: { id: target.id },
        data,
        select: FIELDS,
      });
      await logAudit(tx, req, 'MEMBER_UPDATED', 'Member', target.id, changes);
      return updated;
    });

    res.json({ member });
  } catch (err) {
    next(err);
  }
});

function pickFields(m) {
  return { id: m.id, memberNumber: m.memberNumber, leaderRank: m.leaderRank, isYouth: m.isYouth, name: m.name, phone: m.phone, active: m.active, createdAt: m.createdAt };
}

module.exports = router;
