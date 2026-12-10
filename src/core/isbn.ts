/** Validate ISBN-10 and ISBN-13 and canonicalize the former to ISBN-13.
 * A valid checksum is not proof that an ISBN was assigned to a particular work.
 */
export function canonicalIsbn(raw: string): string | undefined {
  const value = raw.replace(/[\s-]/g, '').toUpperCase();
  const check13 = (digits: string) =>
    (10 -
      (Array.from(digits).reduce((sum, digit, i) => sum + Number(digit) * (i % 2 ? 3 : 1), 0) %
        10)) %
    10;
  if (/^\d{9}[\dX]$/.test(value)) {
    const sum = Array.from(value).reduce(
      (total, digit, i) => total + (digit === 'X' ? 10 : Number(digit)) * (10 - i),
      0,
    );
    if (sum % 11 !== 0) return undefined;
    const prefix = '978' + value.slice(0, 9);
    return prefix + check13(prefix);
  }
  if (!/^97[89]\d{10}$/.test(value)) return undefined;
  return check13(value.slice(0, 12)) === Number(value[12]) ? value : undefined;
}
