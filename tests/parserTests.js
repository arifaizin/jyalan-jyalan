import {
  VEHICLE_TYPES,
  VEHICLE_META,
  classifyGoogleActivity,
  inferVehicleFromKinematics,
} from '../src/parsers/vehicleClassifier.js';
import {
  detectExportFormat,
  parseLocationExport,
} from '../src/parsers/googleLocationParser.js';
import {
  SAMPLE_TRIPS,
  SAMPLE_GOOGLE_TAKEOUT_JSON,
} from '../src/data/sampleTrips.js';

function assert(condition, message) {
  if (!condition) {
    throw new Error(message || 'Assertion failed');
  }
}

function assertLegValid(leg, context) {
  assert(leg && typeof leg === 'object', `${context}: leg must be an object`);
  assert(typeof leg.id === 'string' && leg.id.length > 0, `${context}: leg.id missing`);
  assert(typeof leg.title === 'string' && leg.title.length > 0, `${context}: leg.title missing`);
  assert(typeof leg.fromName === 'string' && leg.fromName.length > 0, `${context}: leg.fromName missing`);
  assert(typeof leg.toName === 'string' && leg.toName.length > 0, `${context}: leg.toName missing`);
  assert(VEHICLE_TYPES.includes(leg.vehicle), `${context}: invalid vehicle "${leg.vehicle}"`);
  assert(
    VEHICLE_TYPES.includes(leg.autoDetectedVehicle),
    `${context}: invalid autoDetectedVehicle "${leg.autoDetectedVehicle}"`
  );
  assert(Number.isFinite(leg.confidence) && leg.confidence >= 0 && leg.confidence <= 1, `${context}: invalid confidence`);
  assert(Number.isFinite(leg.durationMs) && leg.durationMs >= 0, `${context}: invalid durationMs`);
  assert(Number.isFinite(leg.distanceMeters) && leg.distanceMeters >= 0, `${context}: invalid distanceMeters`);
  assert(Number.isFinite(leg.avgSpeedKmh) && leg.avgSpeedKmh >= 0, `${context}: invalid avgSpeedKmh`);
  assert(Array.isArray(leg.waypoints) && leg.waypoints.length >= 2, `${context}: leg must have >= 2 waypoints`);
  for (const wp of leg.waypoints) {
    assert(Number.isFinite(wp.lat) && wp.lat >= -90 && wp.lat <= 90, `${context}: invalid wp.lat`);
    assert(Number.isFinite(wp.lng) && wp.lng >= -180 && wp.lng <= 180, `${context}: invalid wp.lng`);
  }
}

/**
 * Run all parser, classifier, and sample data tests.
 * Browser- and Node-compatible ES module.
 * @returns {Promise<{ passed: number, failed: number, results: Array<{ name: string, passed: boolean, error?: string }> }>}
 */
export async function runParserTests() {
  const cases = [
    {
      name: 'VEHICLE_META covers all 9 VehicleType enum entries with valid metadata',
      fn: async () => {
        assert(VEHICLE_TYPES.length === 9, 'Expected 9 vehicle types');
        for (const vt of VEHICLE_TYPES) {
          const meta = VEHICLE_META[vt];
          assert(meta, `Missing VEHICLE_META for ${vt}`);
          assert(meta.id === vt, `Mismatch id for ${vt}`);
          assert(typeof meta.label === 'string' && meta.label.length > 0, `Missing label for ${vt}`);
          assert(typeof meta.color === 'string' && meta.color.startsWith('#'), `Invalid color for ${vt}`);
          assert(typeof meta.glowColor === 'string' && meta.glowColor.length > 0, `Missing glowColor for ${vt}`);
          assert(Array.isArray(meta.speedRangeKmh) && meta.speedRangeKmh.length === 2, `Invalid speedRangeKmh for ${vt}`);
          assert(meta.arcMode === 'geodesic' || meta.arcMode === 'path', `Invalid arcMode for ${vt}`);
          assert(Array.isArray(meta.lineDash), `Invalid lineDash for ${vt}`);
        }
        assert(VEHICLE_META.plane.arcMode === 'geodesic', 'Plane must use geodesic arcMode');
      },
    },
    {
      name: 'classifyGoogleActivity maps all explicit Google semantic types accurately',
      fn: async () => {
        assert(classifyGoogleActivity('FLYING', 820, 950000).vehicle === 'plane', 'FLYING -> plane');
        assert(classifyGoogleActivity('IN_TRAIN', 240, 300000).vehicle === 'train', 'IN_TRAIN -> train');
        assert(classifyGoogleActivity('IN_SUBWAY', 35, 6000).vehicle === 'subway', 'IN_SUBWAY -> subway');
        assert(classifyGoogleActivity('IN_TRAM', 25, 4000).vehicle === 'subway', 'IN_TRAM -> subway');
        assert(classifyGoogleActivity('IN_BUS', 30, 8000).vehicle === 'bus', 'IN_BUS -> bus');
        assert(classifyGoogleActivity('IN_PASSENGER_VEHICLE', 55, 18000).vehicle === 'car', 'IN_PASSENGER_VEHICLE -> car');
        assert(classifyGoogleActivity('IN_CAR', 60, 20000).vehicle === 'car', 'IN_CAR -> car');
        assert(classifyGoogleActivity('IN_TAXI', 40, 10000).vehicle === 'car', 'IN_TAXI -> car');
        assert(classifyGoogleActivity('IN_FERRY', 32, 22000).vehicle === 'ferry', 'IN_FERRY -> ferry');
        assert(classifyGoogleActivity('MOTORCYCLING', 45, 15000).vehicle === 'motorcycle', 'MOTORCYCLING -> motorcycle');
        assert(classifyGoogleActivity('ON_BICYCLE', 18, 7000).vehicle === 'bicycle', 'ON_BICYCLE -> bicycle');
        assert(classifyGoogleActivity('WALKING', 4.5, 1500).vehicle === 'walk', 'WALKING -> walk');
        assert(classifyGoogleActivity('RUNNING', 10, 5000).vehicle === 'walk', 'RUNNING -> walk');
        assert(classifyGoogleActivity('ON_FOOT', 5, 1000).vehicle === 'walk', 'ON_FOOT -> walk');
      },
    },
    {
      name: 'classifyGoogleActivity falls back to kinematics for generic/unknown types',
      fn: async () => {
        assert(classifyGoogleActivity('IN_VEHICLE', 720, 600000).vehicle === 'plane', 'Fast IN_VEHICLE -> plane');
        assert(classifyGoogleActivity('IN_VEHICLE', 230, 250000).vehicle === 'train', 'Rail-speed IN_VEHICLE -> train');
        assert(classifyGoogleActivity('IN_VEHICLE', 65, 25000).vehicle === 'car', 'Road-speed IN_VEHICLE -> car');
        assert(classifyGoogleActivity('UNKNOWN_ACTIVITY_TYPE', 4.2, 1200).vehicle === 'walk', 'Slow UNKNOWN -> walk');
        assert(classifyGoogleActivity('STILL', 16, 4000).vehicle === 'bicycle', 'Bike-speed STILL -> bicycle');
        assert(inferVehicleFromKinematics(820, 880, 1200000).vehicle === 'plane', 'Kinematics plane');
        assert(inferVehicleFromKinematics(260, 300, 450000).vehicle === 'train', 'Kinematics train');
        assert(inferVehicleFromKinematics(4.5, 6, 1200).vehicle === 'walk', 'Kinematics walk');
      },
    },
    {
      name: 'Format A: Google Takeout Semantic Location History parses SAMPLE_GOOGLE_TAKEOUT_JSON cleanly',
      fn: async () => {
        assert(detectExportFormat(SAMPLE_GOOGLE_TAKEOUT_JSON) === 'semantic', 'Expected semantic format');
        const res = parseLocationExport(SAMPLE_GOOGLE_TAKEOUT_JSON, '2026_JULY.json');
        assert(res.stats.format === 'semantic', 'Stats format should be semantic');
        assert(res.trips.length === 1, `Expected 1 trip, got ${res.trips.length}`);
        const trip = res.trips[0];
        assert(trip.legs.length === 6, `Expected 6 legs, got ${trip.legs.length}`);
        assert(trip.legs[0].vehicle === 'train', 'Leg 0 should be train (Eurostar)');
        assert(trip.legs[0].fromName.includes('London St Pancras'), 'Leg 0 fromName from placeVisit');
        assert(trip.legs[0].toName.includes('Paris Gare du Nord'), 'Leg 0 toName from placeVisit');
        assert(trip.legs[1].vehicle === 'subway', 'Leg 1 should be subway');
        assert(trip.legs[2].vehicle === 'car', 'Leg 2 should be car');
        assert(trip.legs[3].vehicle === 'plane', 'Leg 3 should be plane');
        assert(trip.legs[4].vehicle === 'train', 'Leg 4 should be train');
        assert(trip.legs[5].vehicle === 'walk', 'Leg 5 should be walk');
        for (const leg of trip.legs) {
          assertLegValid(leg, `Semantic leg ${leg.id}`);
        }
      },
    },
    {
      name: 'Format B: activity crossing UTC midnight collects standalone paths from both days in order',
      fn: async () => {
        const path = (startTime, endTime, points) => ({
          startTime,
          endTime,
          timelinePath: points.map(([time, point]) => ({ time, point })),
        });
        const res = parseLocationExport({
          semanticSegments: [
            path('2026-08-09T22:00:00.000Z', '2026-08-10T00:00:00.000Z', [['2026-08-09T23:50:00.000Z', '-6.20°, 106.82°']]),
            path('2026-08-10T00:00:00.000Z', '2026-08-10T02:00:00.000Z', [['2026-08-10T00:10:00.000Z', '-6.20°, 106.84°']]),
            path('2026-08-12T00:00:00.000Z', '2026-08-12T02:00:00.000Z', [['2026-08-12T00:10:00.000Z', '-6.20°, 107.50°']]),
            {
              startTime: '2026-08-09T23:40:00.000Z',
              endTime: '2026-08-10T00:20:00.000Z',
              activity: {
                start: { latLng: '-6.20°, 106.80°' },
                end: { latLng: '-6.20°, 106.86°' },
                topCandidate: { type: 'IN_PASSENGER_VEHICLE' },
              },
            },
          ],
        });
        const lngs = res.trips[0].legs[0].waypoints.map((w) => w.lng);
        assert(lngs.join() === '106.8,106.82,106.84,106.86', `Unexpected waypoints: ${lngs.join()}`);
      },
    },
    {
      name: 'Format B: Google Maps On-Device Timeline JSON (semanticSegments[]) parses degree strings & timelinePath',
      fn: async () => {
        const timelineData = {
          semanticSegments: [
            {
              startTime: '2026-08-10T01:00:00.000Z',
              endTime: '2026-08-10T01:20:00.000Z',
              visit: {
                topCandidate: {
                  semanticType: 'HOME',
                  placeLocation: { latLng: '35.6762°, 139.6503°' },
                },
              },
            },
            {
              startTime: '2026-08-10T01:20:00.000Z',
              endTime: '2026-08-10T01:45:00.000Z',
              activity: {
                start: { latLng: '35.6762°, 139.6503°' },
                end: { latLng: '35.6812°, 139.7671°' },
                distanceMeters: 11200,
                topCandidate: { type: 'IN_SUBWAY', probability: 0.92 },
              },
            },
            {
              startTime: '2026-08-10T01:20:00.000Z',
              endTime: '2026-08-10T01:45:00.000Z',
              timelinePath: [
                { point: '35.6780°, 139.7010°', time: '2026-08-10T01:30:00.000Z' },
                { point: '35.6795°, 139.7360°', time: '2026-08-10T01:38:00.000Z' },
              ],
            },
            {
              startTime: '2026-08-10T02:00:00.000Z',
              endTime: '2026-08-10T04:15:00.000Z',
              timelinePath: [
                { point: '35.6812°, 139.7671°', time: '2026-08-10T02:00:00.000Z' },
                { point: '35.1709°, 136.8815°', time: '2026-08-10T03:35:00.000Z' },
                { point: '34.9858°, 135.7588°', time: '2026-08-10T04:15:00.000Z' },
              ],
              activity: {
                start: '35.6812°, 139.7671°',
                end: '34.9858°, 135.7588°',
                distanceMeters: 455000,
                topCandidate: { type: 'IN_TRAIN', probability: 0.96 },
              },
            },
          ],
        };

        assert(detectExportFormat(timelineData) === 'timeline', 'Expected timeline format');
        const res = parseLocationExport(JSON.stringify(timelineData), 'Timeline.json');
        assert(res.stats.format === 'timeline', 'Stats format should be timeline');
        assert(res.trips.length === 1, 'Expected 1 trip');
        assert(res.trips[0].legs.length === 2, `Expected 2 legs, got ${res.trips[0].legs.length}`);
        const [leg0, leg1] = res.trips[0].legs;
        assert(leg0.vehicle === 'subway', 'Leg 0 should be subway');
        assert(leg0.waypoints.length >= 4, 'Leg 0 should attach overlapping timelinePath points');
        assert(leg1.vehicle === 'train', 'Leg 1 should be train');
        assertLegValid(leg0, 'Timeline leg0');
        assertLegValid(leg1, 'Timeline leg1');
      },
    },
    {
      name: 'Format C: Google Takeout Records.json segments by 20-min gap, filters <15m noise, detects regime changes',
      fn: async () => {
        const t0 = Date.parse('2026-05-01T08:00:00.000Z');
        const records = {
          locations: [
            // Leg 1: Walk (with noisy <15m duplicate point)
            {
              latitudeE7: -61944000,
              longitudeE7: 1068294000,
              timestampMs: String(t0),
              activity: [{ activity: [{ type: 'WALKING', confidence: 90 }] }],
            },
            {
              // 3m jitter duplicate -> should be filtered out
              latitudeE7: -61944200,
              longitudeE7: 1068294100,
              timestampMs: String(t0 + 60000),
              activity: [{ activity: [{ type: 'WALKING', confidence: 90 }] }],
            },
            {
              latitudeE7: -61910000,
              longitudeE7: 1068320000,
              timestampMs: String(t0 + 6 * 60000),
              activity: [{ activity: [{ type: 'WALKING', confidence: 88 }] }],
            },
            // Activity change right after walk -> Car drive
            {
              latitudeE7: -61750000,
              longitudeE7: 1067900000,
              timestampMs: String(t0 + 12 * 60000),
              velocity: 18,
              activity: [{ activity: [{ type: 'IN_PASSENGER_VEHICLE', confidence: 92 }] }],
            },
            {
              latitudeE7: -61256000,
              longitudeE7: 1066559000,
              timestampMs: String(t0 + 25 * 60000),
              velocity: 22,
              activity: [{ activity: [{ type: 'IN_PASSENGER_VEHICLE', confidence: 94 }] }],
            },
            // 45 minute gap (> 20 min) -> Flight leg with no activity labels (kinematics)
            {
              latitudeE7: -61256000,
              longitudeE7: 1066559000,
              timestampMs: String(t0 + 70 * 60000),
              velocity: 220,
            },
            {
              latitudeE7: -87482000,
              longitudeE7: 1151672000,
              timestampMs: String(t0 + 170 * 60000),
              velocity: 230,
            },
          ],
        };

        assert(detectExportFormat(records) === 'records', 'Expected records format');
        const res = parseLocationExport(records, 'Records.json');
        assert(res.stats.format === 'records', 'Stats format should be records');
        assert(res.trips.length === 1, 'Expected 1 trip');
        assert(
          res.trips[0].legs.length === 3,
          `Expected 3 segmented legs (walk, car, plane), got ${res.trips[0].legs.length}`
        );
        const [walkLeg, carLeg, planeLeg] = res.trips[0].legs;
        assert(walkLeg.vehicle === 'walk', `Expected walk, got ${walkLeg.vehicle}`);
        assert(carLeg.vehicle === 'car', `Expected car, got ${carLeg.vehicle}`);
        assert(planeLeg.vehicle === 'plane', `Expected plane, got ${planeLeg.vehicle}`);
        assert(
          res.stats.warnings.some((w) => w.includes('Filtered 1')),
          'Expected warning reporting 1 filtered noisy point'
        );
        for (const l of res.trips[0].legs) assertLegValid(l, `Records leg ${l.id}`);
      },
    },
    {
      name: 'Format D: Flighty-PWA re-import, GeoJSON, GPX & SAMPLE_TRIPS integrity',
      fn: async () => {
        assert(SAMPLE_TRIPS.length >= 2, 'Expected at least 2 sample trips');
        for (const trip of SAMPLE_TRIPS) {
          assert(trip.legs.length >= 4, `Sample trip ${trip.name} should have >=4 legs`);
          for (const leg of trip.legs) assertLegValid(leg, `Sample ${trip.id}/${leg.id}`);
        }

        const reimportJson = JSON.stringify({ format: 'flighty-pwa', trips: SAMPLE_TRIPS });
        assert(detectExportFormat(reimportJson) === 'flighty-pwa', 'Detect flighty-pwa');
        const reimported = parseLocationExport(reimportJson);
        assert(reimported.trips.length === SAMPLE_TRIPS.length, 'Re-imported trip count matches');

        const geojson = {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: { name: 'Ferry Hop', vehicle: 'ferry', startTime: '2026-01-01T10:00:00Z', endTime: '2026-01-01T10:45:00Z' },
              geometry: {
                type: 'LineString',
                coordinates: [
                  [115.2634, -8.6746],
                  [115.4879, -8.6845],
                ],
              },
            },
          ],
        };
        assert(detectExportFormat(geojson) === 'geojson', 'Detect geojson');
        const geoRes = parseLocationExport(geojson, 'ferry.geojson');
        assert(geoRes.trips[0].legs[0].vehicle === 'ferry', 'GeoJSON ferry vehicle preserved');
        assertLegValid(geoRes.trips[0].legs[0], 'GeoJSON leg');

        const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1">
  <trk><name>Morning Cycle</name><trkseg>
    <trkpt lat="35.0037" lon="135.7751"><time>2026-09-18T04:15:00Z</time></trkpt>
    <trkpt lat="35.0130" lon="135.6777"><time>2026-09-18T04:48:00Z</time></trkpt>
  </trkseg></trk>
</gpx>`;
        assert(detectExportFormat(gpx) === 'gpx', 'Detect gpx');
        const gpxRes = parseLocationExport(gpx, 'ride.gpx');
        assert(gpxRes.trips.length === 1 && gpxRes.trips[0].legs.length === 1, 'GPX parsed 1 leg');
        assertLegValid(gpxRes.trips[0].legs[0], 'GPX leg');
      },
    },
    {
      name: 'Edge cases: empty, malformed JSON, unknown schema, and single-point exports fail gracefully',
      fn: async () => {
        assert(detectExportFormat('') === 'unknown', 'Empty string -> unknown');
        assert(detectExportFormat('{bad json') === 'unknown', 'Malformed JSON -> unknown');
        assert(detectExportFormat(null) === 'unknown', 'Null -> unknown');

        const emptyRes = parseLocationExport('');
        assert(emptyRes.trips.length === 0 && emptyRes.stats.warnings.length > 0, 'Empty input returns warning');

        const malformedRes = parseLocationExport('{not valid json');
        assert(malformedRes.trips.length === 0 && malformedRes.stats.format === 'unknown', 'Malformed returns unknown');

        const singlePointRecords = parseLocationExport({
          locations: [{ latitudeE7: 356812000, longitudeE7: 1397671000, timestampMs: '1700000000000' }],
        });
        assert(singlePointRecords.trips.length === 0, 'Single-point Records produces 0 legs');
        assert(singlePointRecords.stats.warnings.length > 0, 'Single-point Records adds warning');

        const singlePointSemantic = parseLocationExport({
          timelineObjects: [
            {
              activitySegment: {
                startLocation: { latitudeE7: 356812000, longitudeE7: 1397671000 },
                duration: { startTimestamp: '2026-01-01T00:00:00Z', endTimestamp: '2026-01-01T00:10:00Z' },
                activityType: 'WALKING',
              },
            },
          ],
        });
        assert(singlePointSemantic.trips.length === 0, 'Single-point Semantic segment skipped');
      },
    },
  ];

  const results = [];
  let passed = 0;
  let failed = 0;

  for (const tc of cases) {
    try {
      await tc.fn();
      passed += 1;
      results.push({ name: tc.name, passed: true });
    } catch (err) {
      failed += 1;
      results.push({
        name: tc.name,
        passed: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { passed, failed, results };
}
