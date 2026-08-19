import type { GeoPoint } from '../types/common.types';
import type { GeofenceResult } from '../types/evv.types';

const EARTH_RADIUS_METERS = 6_371_008.8;

/**
 * Great-circle distance via the haversine formula.
 *
 * Accurate to well under a metre at geo-fence scale (tens to hundreds of
 * metres), which is all EVV needs - the dominant error is the phone's GPS
 * fix, not the earth model.
 */
export function distanceMeters(a: GeoPoint, b: GeoPoint): number {
  const lat1 = toRadians(a.latitude);
  const lat2 = toRadians(b.latitude);
  const dLat = toRadians(b.latitude - a.latitude);
  const dLon = toRadians(b.longitude - a.longitude);

  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;

  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Geo-fence check for an EVV clock event.
 *
 * `accuracyMeters` is the device's own uncertainty. We subtract it from the
 * measured distance before comparing, so a caregiver genuinely standing at
 * the door is not flagged because the phone reported a 60m error radius.
 * The raw distance is still returned for the audit trail.
 */
export function checkGeofence(
  actual: GeoPoint,
  target: GeoPoint,
  radiusMeters: number,
  accuracyMeters = 0,
): GeofenceResult {
  const distance = distanceMeters(actual, target);
  const effectiveDistance = Math.max(0, distance - Math.max(0, accuracyMeters));
  return {
    withinGeofence: effectiveDistance <= radiusMeters,
    distanceMeters: Math.round(distance),
    radiusMeters,
  };
}

export function isValidCoordinate(point: Partial<GeoPoint> | null | undefined): point is GeoPoint {
  if (!point) return false;
  const { latitude, longitude } = point;
  if (typeof latitude !== 'number' || typeof longitude !== 'number') return false;
  if (Number.isNaN(latitude) || Number.isNaN(longitude)) return false;
  if (latitude < -90 || latitude > 90) return false;
  if (longitude < -180 || longitude > 180) return false;
  // (0, 0) is Null Island - almost always a failed geocode, not a real home.
  if (latitude === 0 && longitude === 0) return false;
  return true;
}

/**
 * Straight-line travel time estimate, used by the conflict detector to catch
 * back-to-back visits nobody could physically make. Real routing comes from
 * the Distance Matrix API; this is the cheap pre-filter.
 */
export function estimateTravelMinutes(
  from: GeoPoint,
  to: GeoPoint,
  averageSpeedKph = 40,
): number {
  const km = distanceMeters(from, to) / 1000;
  // Road distance runs ~1.3x the straight line in typical suburban service areas.
  const roadKm = km * 1.3;
  return Math.ceil((roadKm / averageSpeedKph) * 60);
}

/** Bounding box for a radius search - lets Postgres use a b-tree index first. */
export function boundingBox(
  center: GeoPoint,
  radiusMeters: number,
): { minLat: number; maxLat: number; minLon: number; maxLon: number } {
  const latDelta = (radiusMeters / EARTH_RADIUS_METERS) * (180 / Math.PI);
  const lonDelta = latDelta / Math.cos(toRadians(center.latitude));
  return {
    minLat: center.latitude - latDelta,
    maxLat: center.latitude + latDelta,
    minLon: center.longitude - lonDelta,
    maxLon: center.longitude + lonDelta,
  };
}

export function formatCoordinate(point: GeoPoint, precision = 6): string {
  return `${point.latitude.toFixed(precision)}, ${point.longitude.toFixed(precision)}`;
}
