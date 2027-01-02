// Finds members whose name looks like a name someone is about to add.
// Used to warn about a possible duplicate. It never blocks on its own: two people can share a name.

// "  Anna   LAUWO " and "anna lauwo" are the same; accents and punctuation are ignored.
function normaliseName(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Number of single-letter edits needed to turn a into b.
function editDistance(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

// How alike two names are: 'same', 'similar' or null.
function compareNames(a, b) {
  const na = normaliseName(a);
  const nb = normaliseName(b);
  if (!na || !nb) return null;
  if (na === nb) return 'same';

  const ta = na.split(' ').sort();
  const tb = nb.split(' ').sort();
  const sa = ta.join(' ');
  const sb = tb.join(' ');
  if (sa === sb) return 'same'; // same words in another order: "Lauwo Anna"

  // A little spelling slip: Mushi / Mushy. Short names must match exactly, so Ana and Anna are not confused with others.
  const longest = Math.max(sa.length, sb.length);
  const allowed = longest >= 12 ? 2 : longest >= 5 ? 1 : 0;
  if (allowed && editDistance(sa, sb) <= allowed) return 'similar';

  // One name is the other plus extra words: "John Mushi" and "John Mushi Jr".
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  if (short.length >= 2 && short.length < long.length && short.every((t) => long.includes(t))) return 'similar';

  return null;
}

// members: [{ id, name, phone, active }]. Returns the closest matches first, at most `limit`.
function findSimilarMembers(name, members, limit = 5) {
  const found = [];
  members.forEach((m) => {
    const how = compareNames(name, m.name);
    if (how) {
      found.push({
        id: m.id,
        memberNumber: m.memberNumber ?? null,
        name: m.name,
        phone: m.phone || null,
        active: m.active,
        isYouth: m.isYouth ?? true,
        match: how,
      });
    }
  });
  found.sort((x, y) => (x.match === y.match ? x.name.localeCompare(y.name) : x.match === 'same' ? -1 : 1));
  return found.slice(0, limit);
}

module.exports = { normaliseName, compareNames, findSimilarMembers };
