// How a payment was paid, in words, for lists: "cash", "mobile money QK81X2", "bank".
export function methodText(p) {
  const name = p.method === 'CASH' ? 'cash' : p.method === 'BANK' ? 'bank' : 'mobile money';
  return p.mobileRef ? `${name} ${p.mobileRef}` : name;
}
