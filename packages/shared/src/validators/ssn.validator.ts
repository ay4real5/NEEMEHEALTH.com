/**
 * SSN validation and masking.
 *
 * A full SSN is never returned by the API or written to a log. It lives
 * encrypted at rest (see utils/encryption.utils.ts) and surfaces only as a
 * masked last-four for identity confirmation.
 */

export function normalizeSsn(input: string | null | undefined): string | null {
  if (!input) return null;
  const digits = input.replace(/\D/g, '');
  return digits.length === 9 ? digits : null;
}

export function isValidSsn(input: string | null | undefined): boolean {
  const ssn = normalizeSsn(input);
  if (!ssn) return false;

  const area = ssn.slice(0, 3);
  const group = ssn.slice(3, 5);
  const serial = ssn.slice(5);

  // Structurally impossible groups per SSA.
  if (area === '000' || area === '666' || area.startsWith('9')) return false;
  if (group === '00') return false;
  if (serial === '0000') return false;

  // Placeholders that appear constantly in test data and public examples.
  const known = ['078051120', '219099999', '123456789', '111111111', '333333333'];
  if (known.includes(ssn)) return false;

  return true;
}

/** `***-**-6789` - the only form allowed in an API response or a UI. */
export function maskSsn(input: string | null | undefined): string {
  const ssn = normalizeSsn(input);
  if (!ssn) return '';
  return `***-**-${ssn.slice(5)}`;
}

export function ssnLastFour(input: string | null | undefined): string | null {
  const ssn = normalizeSsn(input);
  return ssn ? ssn.slice(5) : null;
}

export function formatSsnDisplay(input: string | null | undefined): string {
  const ssn = normalizeSsn(input);
  if (!ssn) return '';
  return `${ssn.slice(0, 3)}-${ssn.slice(3, 5)}-${ssn.slice(5)}`;
}
