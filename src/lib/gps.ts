export interface HighAccuracyGpsResult {
  lat: number;
  lng: number;
  accuracy: number;
  heading: number | null;
  timestamp: number;
  geoCode: string;
  geoStamp: string;
}

/**
 * Samples high-accuracy GPS using watchPosition with maximumAge: 0,
 * keeping the single most accurate reading (lowest accuracy radius in meters).
 * Resolves early once accuracy <= targetAccuracyMeters, or after maxDurationMs.
 */
export function getHighAccuracyGps(options?: {
  targetAccuracyMeters?: number;
  maxDurationMs?: number;
  onProgress?: (reading: HighAccuracyGpsResult) => void;
}): Promise<HighAccuracyGpsResult> {
  const targetAccuracy = options?.targetAccuracyMeters ?? 10;
  const maxDuration = options?.maxDurationMs ?? 5500;

  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('Perangkat ini tidak mendukung Geolocation API.'));
      return;
    }

    let best: HighAccuracyGpsResult | null = null;
    let settled = false;
    let watchId: number | null = null;
    let timerId: number | null = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      if (timerId !== null) window.clearTimeout(timerId);
      if (best) {
        resolve(best);
      } else {
        reject(new Error('Timeout mendapatkan sinyal GPS presisi tinggi. Pastikan GPS aktif.'));
      }
    };

    timerId = window.setTimeout(finish, maxDuration);

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const accuracy = Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : 999;
        const heading =
          typeof pos.coords.heading === 'number' && !Number.isNaN(pos.coords.heading)
            ? pos.coords.heading
            : null;

        const reading: HighAccuracyGpsResult = {
          lat,
          lng,
          accuracy,
          heading,
          timestamp: pos.timestamp || Date.now(),
          geoCode: `${lat.toFixed(6)}, ${lng.toFixed(6)}`,
          geoStamp: new Date(pos.timestamp || Date.now()).toISOString(),
        };

        if (!best || reading.accuracy < best.accuracy) {
          best = reading;
          options?.onProgress?.(reading);
        }

        if (reading.accuracy <= targetAccuracy) {
          finish();
        }
      },
      (err) => {
        if (best) {
          finish();
        } else if (!settled) {
          settled = true;
          if (watchId !== null) navigator.geolocation.clearWatch(watchId);
          if (timerId !== null) window.clearTimeout(timerId);
          reject(new Error(`Gagal mengambil GPS (${err.code}): ${err.message}`));
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: maxDuration + 2000,
      },
    );
  });
}

/**
 * Computes Haversine distance in meters between two WGS84 coordinates.
 */
export function computeDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Computes initial compass bearing (0-359 degrees from True North) from point 1 to point 2.
 */
export function computeBearingDegrees(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLambda = toRad(lng2 - lng1);
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/**
 * Converts heading degrees (0-359) into Indonesian cardinal direction label.
 */
export function degreesToCardinalID(deg: number): string {
  const dirs = ['U', 'TL', 'T', 'TG', 'S', 'BD', 'B', 'BL'];
  const normalized = ((deg % 360) + 360) % 360;
  const idx = Math.round(normalized / 45) % 8;
  return dirs[idx];
}

export function formatDistanceID(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(2)} km`;
}
