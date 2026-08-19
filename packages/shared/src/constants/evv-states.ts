import type { EvvStateConfig } from '../types/evv.types';

/**
 * State EVV mandate configuration.
 *
 * The 21st Century Cures Act made EVV mandatory for Medicaid personal care
 * (1 Jan 2020) and home health (1 Jan 2023), but left each state to pick its
 * model and vendor. This table drives which aggregator a record is sent to and
 * which fields must be present before it can be transmitted.
 *
 * NOTE: aggregator assignments change as states re-procure. Treat this as a
 * seed default that an agency admin can override per-agency in
 * `agencies.evv_state_config`. Verify against the state Medicaid agency before
 * going live in a new state.
 */

const DEFAULT_REQUIRED_FIELDS = [
  'serviceType',
  'patientId',
  'staffId',
  'serviceDate',
  'clockInTime',
  'clockOutTime',
  'clockInLocation',
];

function config(
  state: string,
  aggregator: EvvStateConfig['aggregator'],
  model: EvvStateConfig['model'],
  overrides: Partial<EvvStateConfig> = {},
): EvvStateConfig {
  return {
    state,
    aggregator,
    model,
    requiresPatientSignature: false,
    allowsManualEntry: true,
    submissionWindowHours: 24,
    requiredFields: DEFAULT_REQUIRED_FIELDS,
    ...overrides,
  };
}

export const EVV_STATE_CONFIGS: Record<string, EvvStateConfig> = {
  AL: config('AL', 'sandata', 'state_mandated'),
  AK: config('AK', 'sandata', 'state_mandated'),
  AZ: config('AZ', 'sandata', 'state_choice'),
  AR: config('AR', 'sandata', 'state_mandated'),
  CA: config('CA', 'sandata', 'state_choice', { allowsManualEntry: true }),
  CO: config('CO', 'sandata', 'state_choice'),
  CT: config('CT', 'sandata', 'state_mandated', { requiresPatientSignature: true }),
  DE: config('DE', 'sandata', 'state_mandated'),
  DC: config('DC', 'sandata', 'state_mandated'),
  FL: config('FL', 'tellus', 'state_mandated'),
  GA: config('GA', 'netsmart', 'state_mandated'),
  HI: config('HI', 'sandata', 'state_choice'),
  ID: config('ID', 'sandata', 'state_mandated'),
  IL: config('IL', 'sandata', 'state_mandated'),
  IN: config('IN', 'sandata', 'state_mandated'),
  IA: config('IA', 'open_model', 'open_vendor'),
  KS: config('KS', 'sandata', 'state_mandated'),
  KY: config('KY', 'netsmart', 'state_mandated'),
  LA: config('LA', 'sandata', 'state_mandated'),
  ME: config('ME', 'sandata', 'state_mandated'),
  MD: config('MD', 'sandata', 'state_mandated'),
  MA: config('MA', 'sandata', 'state_choice'),
  MI: config('MI', 'hhaexchange', 'state_mandated'),
  MN: config('MN', 'hhaexchange', 'state_choice'),
  MS: config('MS', 'sandata', 'state_mandated'),
  MO: config('MO', 'open_model', 'open_vendor'),
  MT: config('MT', 'sandata', 'state_mandated'),
  NE: config('NE', 'netsmart', 'state_mandated'),
  NV: config('NV', 'sandata', 'state_mandated'),
  NH: config('NH', 'sandata', 'state_mandated'),
  NJ: config('NJ', 'hhaexchange', 'state_mandated'),
  NM: config('NM', 'sandata', 'state_mandated'),
  NY: config('NY', 'hhaexchange', 'state_choice'),
  NC: config('NC', 'sandata', 'state_mandated'),
  ND: config('ND', 'sandata', 'state_mandated'),
  OH: config('OH', 'sandata', 'state_mandated'),
  OK: config('OK', 'sandata', 'state_mandated'),
  OR: config('OR', 'open_model', 'open_vendor'),
  PA: config('PA', 'sandata', 'state_choice'),
  RI: config('RI', 'sandata', 'state_mandated'),
  SC: config('SC', 'sandata', 'state_mandated'),
  SD: config('SD', 'sandata', 'state_mandated'),
  TN: config('TN', 'hhaexchange', 'state_mandated'),
  TX: config('TX', 'hhaexchange', 'state_mandated', {
    requiresPatientSignature: true,
    submissionWindowHours: 95,
  }),
  UT: config('UT', 'sandata', 'state_mandated'),
  VT: config('VT', 'sandata', 'state_mandated'),
  VA: config('VA', 'sandata', 'state_mandated'),
  WA: config('WA', 'carebridge', 'state_choice'),
  WV: config('WV', 'sandata', 'state_mandated'),
  WI: config('WI', 'sandata', 'state_mandated'),
  WY: config('WY', 'sandata', 'state_mandated'),
};

export function getEvvStateConfig(state: string): EvvStateConfig | undefined {
  return EVV_STATE_CONFIGS[state.toUpperCase()];
}

/** Codes an agency must resolve before an EVV record can be transmitted. */
export const BLOCKING_EVV_EXCEPTIONS = [
  'missing_clock_in',
  'missing_clock_out',
  'gps_unavailable',
] as const;
