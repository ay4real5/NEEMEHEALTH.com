import * as Location from 'expo-location';
import type { GeoPoint } from '@alora/shared';

/**
 * Location capture for EVV.
 *
 * The ethic here matters as much as the mechanics: this app records a
 * caregiver's location at exactly two moments - clock-in and clock-out - and
 * at no other time. There is no background tracking, no periodic ping, no
 * "where are they now" for supervisors. State EVV rules require proof that a
 * visit happened at the patient's home; they do not license following a
 * worker through their day, and building that would be a surveillance product
 * wearing a compliance badge.
 *
 * That is why permission is requested as "when in use" rather than "always",
 * and why the only entry point is a one-shot read.
 */

export interface LocationResult {
  point: GeoPoint | null;
  accuracyMeters: number | null;
  /** Why no fix was obtained, if that is the case. */
  unavailableReason?: 'permission_denied' | 'services_disabled' | 'timeout' | 'error';
}

/** Seconds to wait for a fix before giving up and clocking in without one. */
const FIX_TIMEOUT_MS = 12_000;

export async function requestLocationPermission(): Promise<boolean> {
  const { status } = await Location.requestForegroundPermissionsAsync();
  return status === Location.PermissionStatus.GRANTED;
}

/**
 * One-shot position read for a clock event.
 *
 * Never throws. A caregiver standing at a patient's door with no GPS fix must
 * still be able to start work - the clock event proceeds, the missing location
 * becomes an EVV exception, and a supervisor resolves it. Blocking the
 * clock-in would only push people to record times from memory later, which is
 * worse evidence and worse care.
 */
export async function captureLocation(): Promise<LocationResult> {
  try {
    const { status } = await Location.getForegroundPermissionsAsync();
    if (status !== Location.PermissionStatus.GRANTED) {
      const granted = await requestLocationPermission();
      if (!granted) {
        return { point: null, accuracyMeters: null, unavailableReason: 'permission_denied' };
      }
    }

    const enabled = await Location.hasServicesEnabledAsync();
    if (!enabled) {
      return { point: null, accuracyMeters: null, unavailableReason: 'services_disabled' };
    }

    const position = await withTimeout(
      Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
        // Accept a fix up to 30s old rather than waiting for a fresh one; the
        // caregiver has not moved meaningfully in that window.
        mayShowUserSettingsDialog: false,
      }),
      FIX_TIMEOUT_MS,
    );

    if (!position) {
      return { point: null, accuracyMeters: null, unavailableReason: 'timeout' };
    }

    return {
      point: {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      },
      // Passed to the server so a poor fix is credited against the geo-fence
      // radius rather than flagged as being in the wrong place.
      accuracyMeters: position.coords.accuracy ?? null,
    };
  } catch {
    return { point: null, accuracyMeters: null, unavailableReason: 'error' };
  }
}

/** Plain-language explanation shown when no fix could be obtained. */
export function explainUnavailable(reason: LocationResult['unavailableReason']): string {
  switch (reason) {
    case 'permission_denied':
      return 'Location permission is off. Your visit will be recorded and flagged for your supervisor to confirm.';
    case 'services_disabled':
      return 'Location services are turned off on this device. Your visit will be flagged for review.';
    case 'timeout':
      return 'No GPS signal here. Your visit will be recorded and flagged for review.';
    default:
      return 'Location could not be captured. Your visit will be recorded and flagged for review.';
  }
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([
    promise,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), ms)),
  ]);
}
