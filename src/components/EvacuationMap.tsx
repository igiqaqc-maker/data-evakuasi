import React, {useEffect, useRef, useState} from 'react';
import L from 'leaflet';
import {Compass, Crosshair, Layers, MapPin, Navigation, Users, X} from 'lucide-react';
import {AssemblyPointSummary, CheckinRecord} from '../types/evacuation';
import {extractCheckinCoordinates} from '../lib/evacuationEngine';
import {
  computeBearingDegrees,
  computeDistanceMeters,
  degreesToCardinalID,
  formatDistanceID,
} from '../lib/gps';

export interface LiveDeviceLocation {
  lat: number;
  lng: number;
  accuracy: number;
  heading: number | null;
}

interface EvacuationMapProps {
  assemblyPoints: AssemblyPointSummary[];
  uniqueCheckins: CheckinRecord[];
  focusedPointName: string | null;
  onSelectPoint: (point: AssemblyPointSummary) => void;
  onDeviceLocationChange?: (loc: LiveDeviceLocation | null) => void;
}

type MapTileMode = 'osmdroid_street' | 'satellite';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const EvacuationMap: React.FC<EvacuationMapProps> = ({
  assemblyPoints,
  uniqueCheckins,
  focusedPointName,
  onSelectPoint,
  onDeviceLocationChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const senderPinsLayerRef = useRef<L.LayerGroup | null>(null);
  const userLayerRef = useRef<L.LayerGroup | null>(null);
  const gpsWatchIdRef = useRef<number | null>(null);

  const [tileMode, setTileMode] = useState<MapTileMode>('osmdroid_street');
  const [userPos, setUserPos] = useState<LiveDeviceLocation | null>(null);
  const [trackingGps, setTrackingGps] = useState(false);
  const [gpsStatus, setGpsStatus] = useState<string | null>(null);

  // Live Compass State (DeviceOrientation / GPS heading)
  const [compassHeading, setCompassHeading] = useState<number | null>(null);
  const [compassActive, setCompassActive] = useState(false);
  const [compassNote, setCompassNote] = useState<string | null>(null);

  // Initialize Leaflet map with OSMDroid Street (TileSourceFactory.MAPNIK)
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const firstValidPoint = assemblyPoints.find(
      (ap): ap is AssemblyPointSummary & {lat: number; lng: number} =>
        ap.lat !== null && ap.lng !== null,
    );

    const initialCenter: [number, number] = firstValidPoint
      ? [firstValidPoint.lat, firstValidPoint.lng]
      : [-2.548926, 118.014863];
    const initialZoom = firstValidPoint ? 18 : 5;

    const map = L.map(containerRef.current, {
      center: initialCenter,
      zoom: initialZoom,
      maxZoom: 21,
      zoomControl: true,
    });

    tileLayerRef.current = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors (OSMDroid Street)',
      maxNativeZoom: 19,
      maxZoom: 21,
    }).addTo(map);

    senderPinsLayerRef.current = L.layerGroup().addTo(map);
    markersLayerRef.current = L.layerGroup().addTo(map);
    userLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 250);

    return () => {
      window.clearTimeout(timer);
      if (gpsWatchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(gpsWatchIdRef.current);
      }
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      markersLayerRef.current = null;
      senderPinsLayerRef.current = null;
      userLayerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Switch between OSMDroid Street & Satellite imagery
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }

    if (tileMode === 'osmdroid_street') {
      tileLayerRef.current = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors (OSMDroid Street)',
        maxNativeZoom: 19,
        maxZoom: 21,
      }).addTo(map);
    } else {
      tileLayerRef.current = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          attribution: 'Tiles &copy; Esri &mdash; Imagery',
          maxNativeZoom: 19,
          maxZoom: 21,
        },
      ).addTo(map);
    }
  }, [tileMode]);

  // Render exact sender phone GPS pins + assembly point markers (ONLY recorded valid coordinates)
  useEffect(() => {
    const map = mapRef.current;
    const apLayer = markersLayerRef.current;
    const senderLayer = senderPinsLayerRef.current;
    if (!map || !apLayer || !senderLayer) return;

    apLayer.clearLayers();
    senderLayer.clearLayers();

    const boundsPoints: [number, number][] = [];

    // 1) Plot exact individual sender phone GPS points (from GeoCode / GeoStamp)
    uniqueCheckins.forEach((rec) => {
      const pt = extractCheckinCoordinates(rec);
      if (!pt) return;
      boundsPoints.push([pt.lat, pt.lng]);

      const safeName = escapeHtml(rec.employeeName);
      const resolvedLoc = escapeHtml(
        rec.assemblyPoint === 'Others' && rec.customLocation
          ? rec.customLocation
          : rec.assemblyPoint,
      );
      const timeLabel = escapeHtml(
        new Intl.DateTimeFormat('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }).format(new Date(rec.timestampMs)),
      );

      const pinMarker = L.circleMarker([pt.lat, pt.lng], {
        radius: 6,
        color: '#FFFFFF',
        weight: 2,
        fillColor: rec.source === 'GOOGLE FORM' ? '#1D4ED8' : '#D97706',
        fillOpacity: 0.95,
      });

      pinMarker.bindPopup(
        `<div style="font-family:'Public Sans',sans-serif;font-size:12px;line-height:1.4;min-width:170px;">
          <div style="font-weight:700;color:#0F172A;">${safeName}</div>
          <div style="color:#475569;">${resolvedLoc} · <strong>${escapeHtml(rec.source)}</strong></div>
          <div style="font-family:'JetBrains Mono',monospace;font-size:11px;color:#15803D;margin-top:4px;">
            GPS: ${pt.lat.toFixed(6)}, ${pt.lng.toFixed(6)}
          </div>
          <div style="font-family:'JetBrains Mono',monospace;font-size:10px;color:#64748B;margin-top:2px;">
            Waktu: ${timeLabel}
          </div>
        </div>`,
      );
      pinMarker.addTo(senderLayer);
    });

    // 2) Plot Assembly Point summary markers ONLY when real coordinates exist
    assemblyPoints.forEach((ap) => {
      if (ap.lat === null || ap.lng === null) return;
      boundsPoints.push([ap.lat, ap.lng]);
      const isActive = ap.presentCount > 0;
      const bg = isActive ? '#15803D' : '#1D4ED8';
      const safeName = escapeHtml(ap.name);
      const gpsBadge = ap.isAutoCalibrated ? '●' : '';

      const icon = L.divIcon({
        className: 'evac-marker-wrapper',
        html: `
          <div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);pointer-events:auto;">
            <div style="background:${bg};color:#fff;border:2px solid #FFFFFF;border-radius:10px;padding:4px 8px;font-family:'Plus Jakarta Sans',sans-serif;font-size:11px;font-weight:700;white-space:nowrap;box-shadow:0 3px 10px rgba(15,23,42,0.28);display:flex;align-items:center;gap:6px;">
              <span>${gpsBadge ? `${gpsBadge} ` : ''}${safeName}</span>
              <span style="background:rgba(255,255,255,0.22);padding:1px 5px;border-radius:6px;font-family:'JetBrains Mono',monospace;">${ap.presentCount}</span>
            </div>
            <div style="width:0;height:0;border-left:6px solid transparent;border-right:6px solid transparent;border-top:7px solid ${bg};margin-top:-1px;"></div>
          </div>
        `,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });

      const marker = L.marker([ap.lat, ap.lng], {icon});
      marker.on('click', () => {
        onSelectPoint(ap);
      });
      marker.addTo(apLayer);
    });

    if (boundsPoints.length > 1 && !focusedPointName && !trackingGps) {
      map.fitBounds(boundsPoints, {padding: [48, 48], maxZoom: 19});
    } else if (boundsPoints.length === 1 && !focusedPointName && !trackingGps) {
      map.setView(boundsPoints[0], 18);
    }
  }, [assemblyPoints, uniqueCheckins, onSelectPoint, focusedPointName, trackingGps]);

  // Pan to focused assembly point when selected from list (only if it has coordinates)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusedPointName) return;
    const found = assemblyPoints.find((ap) => ap.name === focusedPointName);
    if (found && found.lat !== null && found.lng !== null) {
      map.setView([found.lat, found.lng], 19, {animate: true});
    }
  }, [focusedPointName, assemblyPoints]);

  // Live Compass DeviceOrientation listener
  useEffect(() => {
    if (!compassActive) return;

    const handleOrientation = (event: DeviceOrientationEvent) => {
      const iosHeading = (event as DeviceOrientationEvent & {webkitCompassHeading?: number})
        .webkitCompassHeading;
      if (typeof iosHeading === 'number' && !Number.isNaN(iosHeading)) {
        setCompassHeading(Math.round(iosHeading));
        return;
      }
      if (typeof event.alpha === 'number' && !Number.isNaN(event.alpha)) {
        const heading = Math.round((360 - event.alpha) % 360);
        setCompassHeading(heading);
      }
    };

    window.addEventListener('deviceorientationabsolute', handleOrientation as EventListener, true);
    window.addEventListener('deviceorientation', handleOrientation, true);

    return () => {
      window.removeEventListener(
        'deviceorientationabsolute',
        handleOrientation as EventListener,
        true,
      );
      window.removeEventListener('deviceorientation', handleOrientation, true);
    };
  }, [compassActive]);

  const effectiveHeading =
    compassHeading !== null
      ? compassHeading
      : userPos?.heading !== null && userPos?.heading !== undefined
        ? Math.round(userPos.heading)
        : null;

  // Render live device GPS marker + accuracy circle + compass cone
  useEffect(() => {
    const layer = userLayerRef.current;
    if (!layer) return;

    layer.clearLayers();
    if (!userPos) return;

    L.circle([userPos.lat, userPos.lng], {
      radius: Math.min(Math.max(userPos.accuracy, 4), 120),
      color: '#DC2626',
      fillColor: '#DC2626',
      fillOpacity: 0.12,
      weight: 1.5,
    }).addTo(layer);

    const coneHtml =
      effectiveHeading !== null
        ? `<div style="position:absolute;top:50%;left:50%;width:0;height:0;transform:translate(-50%,-100%) rotate(${effectiveHeading}deg);transform-origin:50% 100%;border-left:10px solid transparent;border-right:10px solid transparent;border-bottom:26px solid rgba(220,38,38,0.38);pointer-events:none;"></div>`
        : '';

    const userIcon = L.divIcon({
      className: 'user-gps-marker',
      html: `
        <div style="position:relative;width:18px;height:18px;transform:translate(-50%,-50%);">
          ${coneHtml}
          <div style="position:relative;width:18px;height:18px;background:#DC2626;border:3px solid #FFFFFF;border-radius:9999px;box-shadow:0 2px 8px rgba(220,38,38,0.6);"></div>
        </div>
      `,
      iconSize: [0, 0],
      iconAnchor: [0, 0],
    });

    L.marker([userPos.lat, userPos.lng], {icon: userIcon})
      .bindTooltip(
        `GPS Anda: ${userPos.lat.toFixed(6)}, ${userPos.lng.toFixed(6)} (±${Math.round(
          userPos.accuracy,
        )}m)`,
        {direction: 'top'},
      )
      .addTo(layer);
  }, [userPos, effectiveHeading]);

  const handleToggleHighAccuracyGps = () => {
    if (!navigator.geolocation) {
      setGpsStatus('Perangkat ini tidak mendukung Geolocation API.');
      return;
    }

    if (trackingGps && gpsWatchIdRef.current !== null) {
      navigator.geolocation.clearWatch(gpsWatchIdRef.current);
      gpsWatchIdRef.current = null;
      setTrackingGps(false);
      setGpsStatus('Pelacakan GPS presisi dihentikan.');
      return;
    }

    setTrackingGps(true);
    setGpsStatus('Mengunci sinyal GPS satelit presisi tinggi...');
    let centeredOnce = false;

    gpsWatchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const next: LiveDeviceLocation = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracy: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : 50,
          heading:
            typeof pos.coords.heading === 'number' && !Number.isNaN(pos.coords.heading)
              ? pos.coords.heading
              : null,
        };
        setUserPos(next);
        onDeviceLocationChange?.(next);
        setGpsStatus(
          `GPS Presisi: ${next.lat.toFixed(6)}, ${next.lng.toFixed(6)} (±${Math.round(
            next.accuracy,
          )} m)`,
        );
        if (!centeredOnce) {
          centeredOnce = true;
          mapRef.current?.setView([next.lat, next.lng], 19, {animate: true});
        }
      },
      (err) => {
        setTrackingGps(false);
        setGpsStatus(`Gagal mengunci GPS: ${err.message}`);
      },
      {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: 15000,
      },
    );
  };

  const handleToggleCompass = async () => {
    if (compassActive) {
      setCompassActive(false);
      setCompassHeading(null);
      setCompassNote(null);
      return;
    }

    setCompassNote(null);
    const DeviceOrientationWithPerm = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };

    if (typeof DeviceOrientationWithPerm?.requestPermission === 'function') {
      try {
        const res = await DeviceOrientationWithPerm.requestPermission();
        if (res !== 'granted') {
          setCompassNote('Izin sensor kompas ditolak oleh browser.');
          return;
        }
      } catch {
        setCompassNote('Sensor kompas memerlukan koneksi HTTPS di perangkat seluler.');
        return;
      }
    }

    setCompassActive(true);
    if (!trackingGps) {
      handleToggleHighAccuracyGps();
    }
  };

  const senderCoordsCount = uniqueCheckins.filter((c) => Boolean(extractCheckinCoordinates(c))).length;
  const plottedPoints = assemblyPoints.filter(
    (ap): ap is AssemblyPointSummary & {lat: number; lng: number} =>
      ap.lat !== null && ap.lng !== null,
  );

  // Compute nearest assembly point bearing when user GPS is locked
  const nearestTarget = (() => {
    if (!userPos || plottedPoints.length === 0) return null;
    let best = plottedPoints[0];
    let bestDist = computeDistanceMeters(userPos.lat, userPos.lng, best.lat, best.lng);
    for (let i = 1; i < plottedPoints.length; i++) {
      const d = computeDistanceMeters(
        userPos.lat,
        userPos.lng,
        plottedPoints[i].lat,
        plottedPoints[i].lng,
      );
      if (d < bestDist) {
        best = plottedPoints[i];
        bestDist = d;
      }
    }
    const bearing = Math.round(computeBearingDegrees(userPos.lat, userPos.lng, best.lat, best.lng));
    return {
      name: best.name,
      distance: formatDistanceID(bestDist),
      bearing,
      cardinal: degreesToCardinalID(bearing),
    };
  })();

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col h-full">
      <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <MapPin className="w-4 h-4 text-red-600 shrink-0" />
          <h3 className="font-display text-sm font-bold text-slate-900 truncate">
            Peta OSMDroid Street & Kompas Lapangan
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              setTileMode((m) => (m === 'osmdroid_street' ? 'satellite' : 'osmdroid_street'))
            }
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] text-xs font-semibold text-slate-800 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <Layers className="w-3.5 h-3.5 text-slate-700" />
            {tileMode === 'osmdroid_street' ? 'OSMDroid Street' : 'Satelit'}
          </button>

          <button
            type="button"
            onClick={() => void handleToggleCompass()}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] text-xs font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
              compassActive
                ? 'bg-blue-700 text-white border-blue-700 hover:bg-blue-800'
                : 'bg-slate-50 text-slate-800 border-slate-300 hover:bg-slate-100'
            }`}
          >
            <Compass className="w-3.5 h-3.5" />
            {compassActive ? 'Kompas Aktif' : 'Kompas'}
          </button>

          <button
            type="button"
            onClick={handleToggleHighAccuracyGps}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] text-xs font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
              trackingGps
                ? 'bg-red-600 text-white border-red-600 hover:bg-red-700'
                : 'bg-slate-50 text-slate-800 border-slate-300 hover:bg-slate-100'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" />
            {trackingGps ? 'GPS Live Aktif' : 'GPS Presisi'}
          </button>
        </div>
      </div>

      {(gpsStatus || compassNote || nearestTarget) && (
        <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 text-xs font-mono text-slate-700 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
            {gpsStatus && <span className="truncate">{gpsStatus}</span>}
            {nearestTarget && (
              <>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span className="text-blue-800 font-semibold inline-flex items-center gap-1">
                  <Navigation className="w-3 h-3" />
                  Terdekat: {nearestTarget.name} ({nearestTarget.distance} · {nearestTarget.bearing}°{' '}
                  {nearestTarget.cardinal})
                </span>
              </>
            )}
            {compassNote && <span className="text-amber-800">{compassNote}</span>}
          </div>
          {gpsStatus && !trackingGps && (
            <button
              type="button"
              onClick={() => setGpsStatus(null)}
              aria-label="Tutup status GPS"
              className="text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Map Viewport with Live Compass Rose Overlay */}
      <div className="relative w-full h-[380px] lg:h-[440px]">
        <div ref={containerRef} className="w-full h-full" />

        {/* Compass Rose HUD (Top-Right over map) */}
        <div
          aria-label="Indikator Kompas Digital"
          className="absolute top-3 right-3 z-[400] bg-white/95 backdrop-blur-xs border border-slate-300 rounded-xl shadow-md px-2.5 py-2 flex flex-col items-center gap-1 select-none"
        >
          <div className="relative w-12 h-12 flex items-center justify-center">
            <svg viewBox="0 0 64 64" className="w-12 h-12">
              <circle cx="32" cy="32" r="29" fill="#F8FAFC" stroke="#CBD5E1" strokeWidth="2" />
              <text
                x="32"
                y="12"
                textAnchor="middle"
                fontSize="8"
                fontWeight="800"
                fill="#DC2626"
                fontFamily="Plus Jakarta Sans, sans-serif"
              >
                U
              </text>
              <text
                x="32"
                y="58"
                textAnchor="middle"
                fontSize="7"
                fontWeight="700"
                fill="#64748B"
                fontFamily="Plus Jakarta Sans, sans-serif"
              >
                S
              </text>
              <text
                x="55"
                y="34.5"
                textAnchor="middle"
                fontSize="7"
                fontWeight="700"
                fill="#64748B"
                fontFamily="Plus Jakarta Sans, sans-serif"
              >
                T
              </text>
              <text
                x="9"
                y="34.5"
                textAnchor="middle"
                fontSize="7"
                fontWeight="700"
                fill="#64748B"
                fontFamily="Plus Jakarta Sans, sans-serif"
              >
                B
              </text>
              {/* Rotating needle */}
              <g
                transform={`rotate(${effectiveHeading ?? 0} 32 32)`}
                style={{transition: 'transform 160ms linear'}}
              >
                <polygon points="32,14 27.5,32 36.5,32" fill="#DC2626" />
                <polygon points="32,50 27.5,32 36.5,32" fill="#334155" />
                <circle cx="32" cy="32" r="3" fill="#FFFFFF" stroke="#0F172A" strokeWidth="1.5" />
              </g>
            </svg>
          </div>
          <div className="font-mono text-[11px] font-bold text-slate-900 tabular-nums leading-none">
            {effectiveHeading !== null
              ? `${String(effectiveHeading).padStart(3, '0')}° ${degreesToCardinalID(
                  effectiveHeading,
                )}`
              : '000° U'}
          </div>
          <div className="text-[9px] text-slate-500 leading-none">
            {compassActive && effectiveHeading !== null ? 'Sensor Aktif' : 'Utara Peta'}
          </div>
        </div>
      </div>

      <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <span>
          {plottedPoints.length === 0 && senderCoordsCount === 0
            ? 'Belum ada koordinat titik kumpul yang terdata. Marker akan tampil otomatis saat data GPS masuk.'
            : 'Menampilkan hanya posisi & koordinat yang terdata; ketuk pin untuk melihat detail personel.'}
        </span>
        <span className="font-mono tabular-nums text-slate-500">
          {plottedPoints.length} titik terpetakan · {senderCoordsCount} GPS pengirim
        </span>
      </div>
    </div>
  );
};

interface AssemblyPointModalProps {
  point: AssemblyPointSummary | null;
  onClose: () => void;
}

export const AssemblyPointModal: React.FC<AssemblyPointModalProps> = ({point, onClose}) => {
  if (!point) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden max-h-[85vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-emerald-700 shrink-0" />
              <h3 className="font-display text-base font-bold text-slate-900 truncate">
                {point.name}
              </h3>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
              <span>
                {point.lat !== null && point.lng !== null
                  ? `${point.lat.toFixed(6)}, ${point.lng.toFixed(6)}`
                  : 'Koordinat belum terdata'}
              </span>
              {point.lat !== null && point.lng !== null && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {point.isAutoCalibrated
                      ? 'Koordinat GPS HP Pengirim'
                      : 'Koordinat Manual Pengaturan'}
                  </span>
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup daftar titik kumpul"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-700 inline-flex items-center gap-1.5">
            <Users className="w-4 h-4 text-emerald-700" />
            Karyawan Hadir di Titik Kumpul Ini
          </span>
          <span className="font-mono font-bold text-emerald-700 tabular-nums">
            {point.presentCount} orang
          </span>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {point.attendees.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Belum ada karyawan yang tercatat hadir di {point.name}.
            </div>
          ) : (
            point.attendees.map((att) => {
              const exactPt = extractCheckinCoordinates(att);
              return (
                <div key={att.id} className="px-5 py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900">{att.employeeName}</span>
                    <span
                      className={`text-[11px] font-mono font-semibold ${
                        att.source === 'GOOGLE FORM' ? 'text-blue-700' : 'text-amber-800'
                      }`}
                    >
                      {att.source}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 font-mono tabular-nums">
                    <span>
                      {new Intl.DateTimeFormat('id-ID', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      }).format(new Date(att.timestampMs))}
                    </span>
                    {exactPt && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-emerald-700">
                          GPS {exactPt.lat.toFixed(6)}, {exactPt.lng.toFixed(6)}
                        </span>
                      </>
                    )}
                  </div>
                  {att.geoAddress && (
                    <p className="text-xs text-slate-500">{att.geoAddress}</p>
                  )}
                  {att.notes && (
                    <p className="text-xs text-slate-600 pt-0.5">Catatan: {att.notes}</p>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 min-h-[40px] bg-slate-900 text-white text-xs font-semibold rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
