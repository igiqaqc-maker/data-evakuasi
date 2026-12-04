import {
  AppSettings,
  AssemblyPointSummary,
  CheckinRecord,
  EmployeeRecord,
  EvacuationSnapshot,
  MergedEmployeeStatus,
} from '../types/evacuation';

export function parseGeoCode(geoCode?: string): {lat: number; lng: number} | null {
  if (!geoCode) return null;
  const cleaned = geoCode.trim();
  if (!cleaned) return null;

  // Match labeled lat/lng formats (e.g. "lat: -6.914744, lng: 107.609810" or "Latitude: ... Longitude: ...")
  const labeledMatch = cleaned.match(
    /lat(?:itude)?\s*[:=]\s*(-?\d+(?:[.,]\d+)?)[^\d-]+(?:lng|lon|long(?:itude)?)\s*[:=]\s*(-?\d+(?:[.,]\d+)?)/i,
  );
  if (labeledMatch) {
    const lat = Number(labeledMatch[1].replace(',', '.'));
    const lng = Number(labeledMatch[2].replace(',', '.'));
    if (!Number.isNaN(lat) && !Number.isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return {lat, lng};
    }
  }

  // Match standard coordinate pairs (e.g. "-6.914744, 107.609810", "geo:-6.9147,107.6098", "(-6.9147, 107.6098)")
  const pairMatch = cleaned.match(/(-?\d{1,2}\.\d{3,})\s*[,;/\s]\s*(-?\d{1,3}\.\d{3,})/);
  if (pairMatch) {
    const lat = Number(pairMatch[1]);
    const lng = Number(pairMatch[2]);
    if (!Number.isNaN(lat) && !Number.isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return {lat, lng};
    }
  }

  // Fallback for shorter decimal coordinates
  const shortMatch = cleaned.match(/(-?\d+(?:\.\d+)?)\s*[,;]\s*(-?\d+(?:\.\d+)?)/);
  if (shortMatch) {
    const lat = Number(shortMatch[1]);
    const lng = Number(shortMatch[2]);
    if (
      !Number.isNaN(lat) &&
      !Number.isNaN(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180 &&
      !(lat === 0 && lng === 0)
    ) {
      return {lat, lng};
    }
  }

  return null;
}

export function extractCheckinCoordinates(record: CheckinRecord): {lat: number; lng: number} | null {
  return (
    parseGeoCode(record.geoCode) ||
    parseGeoCode(record.geoStamp) ||
    parseGeoCode(record.geoAddress)
  );
}

/**
 * Deduplicates check-ins across Google Form and Offline Field sources:
 * strictly retains only the most recent timestamp per normalized employee name.
 */
export function deduplicateCheckins(
  formResponses: CheckinRecord[],
  offlineCheckins: CheckinRecord[],
): CheckinRecord[] {
  const latestByEmployee = new Map<string, CheckinRecord>();
  const combined = [...formResponses, ...offlineCheckins];

  for (const rec of combined) {
    const existing = latestByEmployee.get(rec.normalizedName);
    if (!existing || rec.timestampMs >= existing.timestampMs) {
      latestByEmployee.set(rec.normalizedName, rec);
    }
  }

  return Array.from(latestByEmployee.values()).sort((a, b) => b.timestampMs - a.timestampMs);
}

function hasValidManualCoords(lat: number | null | undefined, lng: number | null | undefined): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

export function computeEvacuationSnapshot(
  employees: EmployeeRecord[],
  formResponses: CheckinRecord[],
  offlineCheckins: CheckinRecord[],
  settings: AppSettings,
): EvacuationSnapshot {
  const uniqueCheckins = deduplicateCheckins(formResponses, offlineCheckins);
  const checkinByNorm = new Map<string, CheckinRecord>();
  for (const c of uniqueCheckins) {
    checkinByNorm.set(c.normalizedName, c);
  }

  const masterNorms = new Set(employees.map((e) => e.normalizedName));
  const mergedEmployees: MergedEmployeeStatus[] = employees.map((emp) => {
    const latest = checkinByNorm.get(emp.normalizedName) ?? null;
    return {
      employee: emp,
      isPresent: Boolean(latest),
      latestCheckin: latest,
      activeAssemblyPoint: latest
        ? latest.assemblyPoint === 'Others' && latest.customLocation
          ? latest.customLocation
          : latest.assemblyPoint
        : emp.defaultAssemblyPoint || 'Belum Terdata',
    };
  });

  const presentEmployees = mergedEmployees.filter((m) => m.isPresent);
  const absentEmployees = mergedEmployees.filter((m) => !m.isPresent);
  const extraCheckins = uniqueCheckins.filter((c) => !masterNorms.has(c.normalizedName));

  // Build assembly points STRICTLY from recorded check-ins or manually configured points with real coordinates.
  // If there is no recorded data and no manual coordinates in Settings, the list stays completely empty [].
  const attendeesByLocation = new Map<string, CheckinRecord[]>();
  const locationNamesSet = new Set<string>();

  for (const ap of settings.assemblyPoints) {
    const trimmed = ap.name.trim();
    if (trimmed && hasValidManualCoords(ap.lat, ap.lng)) {
      locationNamesSet.add(trimmed);
    }
  }

  for (const c of uniqueCheckins) {
    const loc =
      c.assemblyPoint === 'Others' && c.customLocation
        ? c.customLocation.trim()
        : c.assemblyPoint.trim();
    if (!loc) continue;
    locationNamesSet.add(loc);
    const list = attendeesByLocation.get(loc) ?? [];
    list.push(c);
    attendeesByLocation.set(loc, list);
  }

  const settingsMap = new Map(
    settings.assemblyPoints.map((ap) => [ap.name.trim().toLowerCase(), ap]),
  );

  const assemblyPoints: AssemblyPointSummary[] = [];

  for (const locName of locationNamesSet) {
    const attendees = attendeesByLocation.get(locName) ?? [];
    const configured = settingsMap.get(locName.toLowerCase());
    const configuredValid = Boolean(configured && hasValidManualCoords(configured.lat, configured.lng));

    const validSenderCoords = attendees
      .map((a) => extractCheckinCoordinates(a))
      .filter((pt): pt is {lat: number; lng: number} => pt !== null);

    let lat: number | null = null;
    let lng: number | null = null;
    let isAutoCalibrated = false;

    const allowAutoFromSender = configured ? configured.isAutoCalibrated !== false : true;

    if (validSenderCoords.length > 0 && allowAutoFromSender) {
      lat = validSenderCoords[0].lat;
      lng = validSenderCoords[0].lng;
      isAutoCalibrated = true;
    } else if (configuredValid && configured) {
      lat = configured.lat;
      lng = configured.lng;
      isAutoCalibrated = Boolean(configured.isAutoCalibrated);
    } else if (validSenderCoords.length > 0) {
      lat = validSenderCoords[0].lat;
      lng = validSenderCoords[0].lng;
      isAutoCalibrated = true;
    }

    // Only show assembly points that have recorded check-ins OR valid recorded coordinates
    if (attendees.length === 0 && (lat === null || lng === null)) {
      continue;
    }

    assemblyPoints.push({
      name: locName,
      lat,
      lng,
      isAutoCalibrated,
      presentCount: attendees.length,
      attendees,
    });
  }

  const activeAssemblyPointsCount = assemblyPoints.filter((ap) => ap.presentCount > 0).length;
  const totalMaster = employees.length;
  const presentCount = presentEmployees.length;
  const absentCount = absentEmployees.length;
  const attendanceRate = totalMaster > 0 ? Math.round((presentCount / totalMaster) * 100) : 0;

  const availableLocationNames = Array.from(locationNamesSet).filter(
    (name) => name.toLowerCase() !== 'others',
  );

  return {
    totalMaster,
    presentCount,
    absentCount,
    uniqueEvacuationCount: uniqueCheckins.length,
    activeAssemblyPointsCount,
    attendanceRate,
    mergedEmployees,
    absentEmployees,
    presentEmployees,
    uniqueCheckins,
    extraCheckins,
    assemblyPoints,
    availableLocationNames,
  };
}
