/**
 * Reads a dollar amount typed into a form box: "$1,234.56", "-1234", and the
 * accountant's way of writing a minus, "(1,234.56)". Bracketed amounts used
 * to come out as $0 with no warning, because Number("(1234.56)") is not a
 * number. Blank or unreadable is still 0, as before.
 */
export function formAmount(raw: FormDataEntryValue | null): number {
  if (raw === null) return 0;
  let s = String(raw).replace(/[$,\s]/g, "");
  let sign = 1;
  const bracketed = s.match(/^\((.*)\)$/);
  if (bracketed) {
    s = bracketed[1];
    sign = -1;
  }
  const n = Number(s);
  return isNaN(n) ? 0 : sign * n;
}
