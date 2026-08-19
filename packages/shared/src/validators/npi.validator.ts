/**
 * National Provider Identifier validation.
 *
 * An NPI is 10 digits whose last digit is a Luhn check digit computed over the
 * first 9 prefixed with the constant `80840` (the ISO 7812 issuer prefix CMS
 * assigns to health-care providers).
 */

const NPI_PREFIX = '80840';

export function isValidNpi(npi: string | null | undefined): boolean {
  if (!npi) return false;
  const digits = npi.replace(/\D/g, '');
  if (digits.length !== 10) return false;
  // NPIs are issued starting at 1 or 2; 0-prefixed values are not assignable.
  if (!/^[12]/.test(digits)) return false;
  return luhnCheck(NPI_PREFIX + digits);
}

export function npiCheckDigit(nineDigits: string): number | null {
  const digits = nineDigits.replace(/\D/g, '');
  if (digits.length !== 9) return null;
  const base = NPI_PREFIX + digits;
  let sum = 0;
  let double = true; // rightmost of `base` is doubled, since a check digit follows
  for (let i = base.length - 1; i >= 0; i--) {
    let d = Number(base[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return (10 - (sum % 10)) % 10;
}

function luhnCheck(value: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = value.length - 1; i >= 0; i--) {
    let d = Number(value[i]);
    if (Number.isNaN(d)) return false;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

export function formatNpi(npi: string): string {
  return npi.replace(/\D/g, '').slice(0, 10);
}

/** Employer Identification Number: 9 digits, conventionally `NN-NNNNNNN`. */
export function isValidEin(ein: string | null | undefined): boolean {
  if (!ein) return false;
  return /^\d{9}$/.test(ein.replace(/\D/g, ''));
}

/**
 * Medicare Beneficiary Identifier (the post-2018 replacement for the SSN-based
 * HICN). 11 characters: C A AN N A AN N A A N N, where the letter positions
 * exclude S, L, O, I, B, and Z to avoid digit confusion.
 */
export function isValidMbi(mbi: string | null | undefined): boolean {
  if (!mbi) return false;
  const v = mbi.replace(/[\s-]/g, '').toUpperCase();
  const C = '[1-9]';
  const N = '[0-9]';
  const A = '[ACDEFGHJKMNPQRTUVWXY]';
  const AN = '[0-9ACDEFGHJKMNPQRTUVWXY]';
  return new RegExp(`^${C}${A}${AN}${N}${A}${AN}${N}${A}${A}${N}${N}$`).test(v);
}
