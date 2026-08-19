/**
 * North American Numbering Plan phone handling.
 *
 * Telephony EVV matches an inbound caller ID against the patient's home
 * number, so normalisation has to be exact and consistent on both sides.
 */

export function normalizePhone(input: string | null | undefined): string | null {
  if (!input) return null;
  const digits = input.replace(/\D/g, '');
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  // Already E.164 with a non-NANP country code.
  if (input.trim().startsWith('+') && digits.length >= 8 && digits.length <= 15) {
    return `+${digits}`;
  }
  return null;
}

export function isValidPhone(input: string | null | undefined): boolean {
  return normalizePhone(input) !== null;
}

/** NANP rules: area code and exchange both start 2-9, and N11 codes are reserved. */
export function isValidNanpPhone(input: string | null | undefined): boolean {
  const e164 = normalizePhone(input);
  if (!e164 || !e164.startsWith('+1') || e164.length !== 12) return false;
  const nsn = e164.slice(2);
  const areaCode = nsn.slice(0, 3);
  const exchange = nsn.slice(3, 6);
  if (!/^[2-9]/.test(areaCode) || !/^[2-9]/.test(exchange)) return false;
  if (/^\d11$/.test(areaCode)) return false;
  return true;
}

/** Display format: `(555) 123-4567`. */
export function formatPhoneDisplay(input: string | null | undefined): string {
  const e164 = normalizePhone(input);
  if (!e164) return input ?? '';
  if (e164.startsWith('+1') && e164.length === 12) {
    const n = e164.slice(2);
    return `(${n.slice(0, 3)}) ${n.slice(3, 6)}-${n.slice(6)}`;
  }
  return e164;
}

/** Compare two numbers by normalised form, tolerating formatting differences. */
export function phonesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = normalizePhone(a);
  const nb = normalizePhone(b);
  return na !== null && na === nb;
}
