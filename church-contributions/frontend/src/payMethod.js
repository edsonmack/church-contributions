const WORDS = { CASH: 'cash', MOBILE_MONEY: 'mobile money', BANK: 'bank' };

// How a payment was paid, in words, for lists: "cash", "mobile money QK81X2", "bank".
// Older payments entered as cash count as mobile money, so they say so.
export function methodText(p) {
  const name = WORDS[p.method] || 'mobile money';
  let text = p.mobileRef ? `${name} ${p.mobileRef}` : name;
  if (p.account && p.account !== p.method) text += ` (counted in ${WORDS[p.account]})`;
  return text;
}

// Where the money sits now: the account, or the method for payments from before accounts existed.
export const currentAccount = (p) => p.account || p.method;
