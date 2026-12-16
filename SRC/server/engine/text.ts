// 26.11.25.3 10:40PM
/** Small text helpers shared by the engine, matching the original's formatting. */

/** Original int_to_cash (shared/mfc_all.cpp): thousands separators, no cents. 5300 → "5,300". */
export function cash(n: number): string {
  const sign = n < 0 ? '-' : '';
  const digits = String(Math.trunc(Math.abs(n)));
  return sign + digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Upper-case the first character (original CString::SetAt(0, toupper(...))). */
export function capitalize(s: string): string {
  return s.length === 0 ? s : s[0]!.toUpperCase() + s.slice(1);
}

/** Keep a float in single precision, like the original's `float` variables. */
export const f32 = Math.fround;
