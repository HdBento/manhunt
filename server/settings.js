import { clamp, isFiniteNumber, round7, cleanText } from './utils.js';

export const DEFAULT_CENTER = { lat: 48.8566, lng: 2.3522 };

export const DEFAULT_SETTINGS = Object.freeze({
  pingMode: 'imprecise',
  pingIntervalSec: 45,
  pingRadiusMeters: 80,
  hideDurationSec: 120,
  playArea: { centerLat: DEFAULT_CENTER.lat, centerLng: DEFAULT_CENTER.lng, radiusMeters: 750 },
  hub: { lat: DEFAULT_CENTER.lat, lng: DEFAULT_CENTER.lng, label: 'Hub de départ' },
  meetingPoint: { lat: DEFAULT_CENTER.lat, lng: DEFAULT_CENTER.lng, label: 'Point de rassemblement' },
  allowHiderGm: true,
  noCamping: true,
  campingRadiusMeters: 15,
  campingSeconds: 180,
  loopShrink: true,
  loopWindowSec: 60,
  loopRadiusMeters: 25,
  heightLimitEnabled: true,
  maxHeightMeters: 6,
  referenceAltitudeMeters: 0,
  tagRadiusMeters: 12,
  contestWindowSec: 20,
  heartbeatMeters: 35,
  boostsEnabled: true,
  boostIntervalSec: 45,
  boostTtlSec: 180,
  maxBoosts: 6,
  timeLimitMin: 0,
  emergencyVideo: true,
  seekerTaggingEnabled: true,
});

const NUM_BOUNDS = {
  pingIntervalSec: [3, 600, true],
  pingRadiusMeters: [10, 1000, true],
  hideDurationSec: [0, 1800, true],
  campingRadiusMeters: [5, 100, true],
  campingSeconds: [10, 1800, true],
  loopWindowSec: [10, 600, true],
  loopRadiusMeters: [10, 150, true],
  maxHeightMeters: [0, 100, false],
  referenceAltitudeMeters: [-500, 9000, false],
  tagRadiusMeters: [3, 50, false],
  contestWindowSec: [3, 300, true],
  heartbeatMeters: [10, 200, true],
  boostIntervalSec: [3, 300, true],
  boostTtlSec: [6, 900, true],
  maxBoosts: [1, 20, true],
  timeLimitMin: [0, 600, true],
};

const BOOLEANS = [
  'allowHiderGm', 'noCamping', 'loopShrink', 'heightLimitEnabled', 'boostsEnabled', 'emergencyVideo', 'seekerTaggingEnabled',
];

function normPoint(input, base) {
  if (!input || typeof input !== 'object') return { ...base };
  const lat = isFiniteNumber(input.lat) && input.lat >= -90 && input.lat <= 90 ? round7(input.lat) : base.lat;
  const lng = isFiniteNumber(input.lng) && input.lng >= -180 && input.lng <= 180 ? round7(input.lng) : base.lng;
  const label = typeof input.label === 'string' ? cleanText(input.label, 50) || base.label : base.label;
  return { lat, lng, label };
}

export function normalizeSettings(input = {}, base = DEFAULT_SETTINGS) {
  const out = structuredClone(base);
  if (!input || typeof input !== 'object') return out;

  if (input.pingMode === 'precise' || input.pingMode === 'imprecise') out.pingMode = input.pingMode;

  for (const [key, [min, max, isInt]] of Object.entries(NUM_BOUNDS)) {
    if (key in input && isFiniteNumber(input[key])) {
      let v = clamp(input[key], min, max);
      if (isInt) v = Math.round(v);
      out[key] = v;
    }
  }

  for (const key of BOOLEANS) {
    if (key in input && typeof input[key] === 'boolean') out[key] = input[key];
  }

  if (input.playArea && typeof input.playArea === 'object') {
    const pa = input.playArea;
    const centerLat = isFiniteNumber(pa.centerLat) && pa.centerLat >= -90 && pa.centerLat <= 90
      ? round7(pa.centerLat) : out.playArea.centerLat;
    const centerLng = isFiniteNumber(pa.centerLng) && pa.centerLng >= -180 && pa.centerLng <= 180
      ? round7(pa.centerLng) : out.playArea.centerLng;
    const radiusMeters = isFiniteNumber(pa.radiusMeters)
      ? Math.round(clamp(pa.radiusMeters, 50, 50000)) : out.playArea.radiusMeters;
    out.playArea = { centerLat, centerLng, radiusMeters };
  }

  if (input.hub && typeof input.hub === 'object') {
    // Allow hub without label to inherit the play area center label.
    out.hub = normPoint({ ...input.hub, label: input.hub.label ?? 'Hub de départ' }, out.hub);
  }

  if (input.meetingPoint !== undefined) {
    if (input.meetingPoint === null) {
      out.meetingPoint = null;
    } else if (typeof input.meetingPoint === 'object') {
      out.meetingPoint = normPoint(input.meetingPoint, out.meetingPoint || out.hub);
    }
  }

  return out;
}

export function settingsSummary(settings) {
  return {
    pingMode: settings.pingMode,
    pingIntervalSec: settings.pingIntervalSec,
    pingRadiusMeters: settings.pingRadiusMeters,
    playAreaRadiusMeters: settings.playArea.radiusMeters,
    hideDurationSec: settings.hideDurationSec,
    tagRadiusMeters: settings.tagRadiusMeters,
    noCamping: settings.noCamping,
    loopShrink: settings.loopShrink,
    heightLimitEnabled: settings.heightLimitEnabled,
    maxHeightMeters: settings.maxHeightMeters,
    boostsEnabled: settings.boostsEnabled,
    timeLimitMin: settings.timeLimitMin,
  };
}
