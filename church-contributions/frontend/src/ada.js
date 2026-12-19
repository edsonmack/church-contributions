import { formatNumber } from './format.js';
import { niceName } from './names.js';

// Months as the group says them: "mwezi wa kumi" is October.
const MIEZI = ['KWANZA', 'PILI', 'TATU', 'NNE', 'TANO', 'SITA', 'SABA', 'NANE', 'TISA', 'KUMI', 'KUMI NA MOJA', 'KUMI NA MBILI'];

// Leader positions, in the order they head the ADA list.
export const LEADER_POSITIONS = [
  'Chairperson (Mwenyekiti)',
  'Assistant chairperson (Makamu Mwenyekiti)',
  'Secretary (Katibu)',
  'Assistant secretary (Katibu Msaidizi)',
  'Treasurer (Mweka Hazina)',
  'Assistant treasurer (Mweka Hazina Msaidizi)',
];

// ADA is the monthly contribution, found by its name.
export function isAda(type) {
  return Boolean(type && /^ADA\b/i.test(type.name || '') && !type.startMonth);
}

// The collector and M-PESA line is kept on this phone, one per group.
const key = (orgId) => `ada-collector-line:${orgId || 'default'}`;
export function loadCollectorLine(orgId) {
  try {
    return window.localStorage.getItem(key(orgId)) || '';
  } catch {
    return '';
  }
}
export function saveCollectorLine(orgId, line) {
  try {
    window.localStorage.setItem(key(orgId), line);
  } catch {
    /* no storage */
  }
}

// The month's message for the WhatsApp group, in the treasurer's usual format.
// report is the monthly report for ADA; everyone with money counted for that month is listed,
// including those who paid ahead in an earlier month.
export function adaMessage(report, collectorLine) {
  const [year, mm] = report.month.split('-');
  const month = MIEZI[Number(mm) - 1];
  const rate = formatNumber(report.contributionType.defaultAmount || 0);
  const paid = report.members
    .filter((m) => m.paid > 0)
    // The leaders first, in their order; then everyone else by name.
    .sort(
      (a, b) =>
        (a.leaderRank || 99) - (b.leaderRank || 99) || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })
    );
  const lines = [
    `ADA YA MWEZI WA ${month} MWAKA ${year}.`,
    '@all',
    '',
    collectorLine.trim(),
    '',
    `Kiwango ni Tzs ${rate} kila mwezi. Unaruhusiwa kutoa zaidi. Ahsante na karibuni!`,
    '',
    ...paid.map((m, i) => `${i + 1}. ${niceName(m.name)} - ${formatNumber(m.paid)}✅`),
  ];
  return lines.join('\n');
}
