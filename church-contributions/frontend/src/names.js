// Names typed in capitals read better in title case. Display only; nothing stored changes.
// Short all-capital names such as ADA stay as they are.
export function niceName(name) {
  if (!name || /[a-z]/.test(name)) return name;
  if (/^[A-Z]{2,4}$/.test(name.trim())) return name;
  return name.toLowerCase().replace(/(^|[\s\-(/.])(\p{L})/gu, (m, sep, ch) => sep + ch.toUpperCase());
}
