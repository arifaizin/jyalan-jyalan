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
import { buildJourney, defaultJourneyTitle, findOutings, hideFrequentPlaces } from '../src/export/journey.js';
import { computeLegMetrics, haversineMeters } from '../src/map/geoMath.js';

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
      name: 'iPhone location-history.json: minute offsets keep each leg on its own part of the path',
      fn: async () => {
        const day = '2026-07-01T';
        const pt = (lat, min) => ({ point: `geo:${lat},106.8`, durationMinutesOffsetFromStartTime: String(min) });
        const act = (from, to, a, b) => ({
          startTime: `${day}${from}:00+07:00`,
          endTime: `${day}${to}:00+07:00`,
          activity: { start: `geo:${a},106.8`, end: `geo:${b},106.8`, topCandidate: { type: 'walking' } },
        });
        const data = [
          {
            startTime: `${day}08:00:00+07:00`,
            endTime: `${day}10:00:00+07:00`,
            timelinePath: [pt(-6.2, 5), pt(-6.21, 15), pt(-6.3, 80), pt(-6.31, 95)],
          },
          act('08:00', '08:20', -6.199, -6.211),
          act('09:15', '09:40', -6.299, -6.311),
        ];
        const res = parseLocationExport(JSON.stringify(data), 'location-history.json');
        assert(res.stats.format === 'timeline', 'Expected timeline format');
        const lats = res.trips.flatMap((t) => t.legs).map((l) => l.waypoints.map((w) => w.lat).join());
        assert(lats[0] === '-6.199,-6.2,-6.21,-6.211', `Leg 0 path: ${lats[0]}`);
        assert(lats[1] === '-6.299,-6.3,-6.31,-6.311', `Leg 1 path: ${lats[1]}`);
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
      name: 'buildJourney keeps the dot in frame, counts up to the full distance and returns to the overview',
      fn: async () => {
        const size = { durationSec: 30, width: 400, height: 711 };
        const trip = SAMPLE_TRIPS[0];
        const journey = buildJourney(trip, size);
        const total = trip.legs.reduce((sum, l) => sum + l.distanceMeters, 0);
        assert(Math.abs(journey.totalMeters - total) < 1, 'Total distance must match the legs');
        let prev = journey.frameAt(0);
        const opening = prev.camera;
        for (let f = 1; f <= 900; f += 1) {
          const frame = journey.frameAt(f / 30);
          const world = 512 * 2 ** frame.camera.zoom;
          const x = 200 + (frame.dot.x - frame.camera.x) * world;
          const y = 355.5 + (frame.dot.y - frame.camera.y) * world;
          assert(x > 0 && x < 400 && y > 100 && y < 640, `Dot off frame at ${f}: ${x}, ${y}`);
          assert(frame.dot.m >= prev.dot.m && frame.dot.ms >= prev.dot.ms, `Time ran backwards at ${f}`);
          prev = frame;
        }
        assert(Math.abs(prev.dot.m - total) < 1, 'Journey must end at the full distance');
        assert(Math.abs(prev.camera.zoom - opening.zoom) < 1e-6, 'Journey must end on the overview');
      },
    },
    {
      name: 'buildJourney speeds up repeated routes, and slows down and zooms in at new destinations',
      fn: async () => {
        const [home, office, resort, beach] = [[-6.9, 107.6], [-6.2, 106.8], [-8.7, 115.2], [-8.75, 115.17]];
        let clock = Date.parse('2026-03-01T00:00:00Z');
        const go = (a, b, vehicle, distanceMeters, restHours) => {
          const startTime = new Date(clock).toISOString();
          clock += 2 * 3600000;
          const endTime = new Date(clock).toISOString();
          clock += restHours * 3600000;
          return { vehicle, distanceMeters, startTime, endTime, waypoints: [a, b].map(([lat, lng]) => ({ lat, lng })) };
        };
        const commute = () => [go(home, office, 'car', 120000, 8), go(office, home, 'car', 120000, 12)];
        const legs = [
          ...commute(), ...commute(), ...commute(), ...commute(),
          go(home, resort, 'plane', 860000, 20), go(resort, beach, 'car', 7000, 3), go(beach, resort, 'car', 7000, 30),
          go(resort, home, 'plane', 860000, 5),
        ];
        const journey = buildJourney({ legs }, { durationSec: 30, width: 400, height: 711 });
        const timeAt = (meters) => {
          let t = journey.tStart;
          while (journey.frameAt(t).dot.m < meters - 1) t += 0.01;
          return t;
        };
        // Legs 3 and 8 cover the same road.
        const third = timeAt(360000) - timeAt(240000);
        const eighth = timeAt(960000) - timeAt(840000);
        assert(eighth < third * 0.75, `Repeated route must speed up: ${third} vs ${eighth}`);
        assert(journey.stays.length === 2, `Expected office and resort as new, got ${journey.stays.length}`);
        const stay = journey.stays[1];
        assert(stay.to - stay.from >= 1.6, 'A new destination needs time on screen');
        assert(stay.from - journey.stays[0].to >= 1 - 1e-6, 'Travel between stays needs at least a second');
        assert(Math.abs(journey.nodes[journey.nodes.length - 1].t - journey.tEnd) < 1e-6, 'Track must fill the video');
        const zoomIn = journey.frameAt((stay.from + stay.to) / 2).camera.zoom;
        const zoomTravel = journey.frameAt(stay.from - 1).camera.zoom;
        assert(zoomIn > zoomTravel + 2, `Camera must move in: ${zoomTravel} to ${zoomIn}`);
        assert(journey.newPlaces === 2, `Expected 2 new places, got ${journey.newPlaces}`);
        assert(journey.longestMeters === 860000, 'Longest trip is the flight');
        assert(Math.abs(journey.farthestMeters - 862000) < 30000, `Farthest from home: ${journey.farthestMeters}`);
        const oneWay = buildJourney({ legs: [legs[8]] }, { durationSec: 15, width: 400, height: 711 });
        assert(oneWay.stays.length === 1, 'A one-way trip must stay at its destination');
        const flying = journey.frameAt(journey.stays[1].from - 0.5);
        assert(flying.marker.vehicle === 'plane', `Expected a plane marker, got ${flying.marker.vehicle}`);
        assert(flying.marker.heading > Math.PI / 2 && flying.marker.heading < Math.PI, 'Plane must point south-east');
        const groups = journey.stays.map((s) => journey.frameAt((s.from + s.to) / 2).dot.group);
        assert(groups[0] !== groups[1], 'Each destination needs its own colour group');
      },
    },
    {
      name: 'hideFrequentPlaces never shows a point near home, using the whole import to find it',
      fn: async () => {
        const home = { lat: -6.8915, lng: 107.6107 };
        const leg = (day, a, b) => ({
          vehicle: 'car',
          distanceMeters: 5000,
          startTime: new Date(Date.UTC(2026, 0, day, 1)).toISOString(),
          endTime: new Date(Date.UTC(2026, 0, day, 2)).toISOString(),
          waypoints: [a, { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 }, b],
        });
        const legs = [];
        for (let day = 1; day <= 60; day += 1) {
          const jitter = { lat: home.lat + (day % 5) * 0.0004, lng: home.lng - (day % 3) * 0.0004 };
          const away = { lat: -6.5 + (day % 20) * 0.05, lng: 107.9 + (day % 7) * 0.05 };
          legs.push(leg(day, jitter, away), leg(day, away, jitter));
        }
        const metersFromHome = (p) => Math.hypot(p.lat - home.lat, (p.lng - home.lng) * 0.993) * 111195;
        // Export only the last three days: home must still be recognised from the full history.
        const trip = { name: 'x', legs: legs.slice(-6) };
        const points = hideFrequentPlaces(trip, { legs }).legs.flatMap((l) => l.waypoints);
        const near = points.filter((p) => metersFromHome(p) < 2000);
        assert(near.length === 6, `Expected 6 home endpoints, got ${near.length}`);
        assert(new Set(near.map((p) => `${p.lat},${p.lng}`)).size === 1, 'All must share one stand-in point');
        assert(metersFromHome(near[0]) > 300, 'The stand-in must not be the home itself');
        assert(points.length === 18 && trip.legs[0].waypoints[0].lat !== near[0].lat, 'Input must stay untouched');
        assert(defaultJourneyTitle({ name: '-6.891, 107.610 → Bali', legs: [] }) === 'Jalan-Jalanku', 'Title must not leak coordinates');
      },
    },
    {
      name: 'buildJourney spends more time around a destination than on the flights there',
      fn: async () => {
        const [home, city, beach] = [[-6.9, 107.6], [-5.1, 119.5], [-4.9, 119.6]];
        let clock = Date.parse('2026-07-01T00:00:00Z');
        const go = (a, b, vehicle, distanceMeters) => {
          const startTime = new Date(clock).toISOString();
          clock += 2 * 3600000;
          const endTime = new Date(clock).toISOString();
          clock += 10 * 3600000;
          return { vehicle, distanceMeters, startTime, endTime, waypoints: [a, b].map(([lat, lng]) => ({ lat, lng })) };
        };
        const legs = [
          go(home, city, 'plane', 1400000),
          go(city, beach, 'car', 30000), go(beach, city, 'car', 30000),
          go(city, beach, 'car', 30000), go(beach, city, 'car', 30000),
          go(city, home, 'plane', 1400000),
        ];
        const { nodes } = buildJourney({ legs }, { durationSec: 30, width: 400, height: 711 });
        const seconds = { plane: 0, car: 0 };
        nodes.slice(1).forEach((n, i) => {
          if (n.m - nodes[i].m > 1) seconds[n.vehicle] += n.t - nodes[i].t;
        });
        assert(seconds.car > seconds.plane, `Drives ${seconds.car} s, flights ${seconds.plane} s`);
      },
    },
    {
      name: 'findOutings lists round trips away from home and skips errands',
      fn: async () => {
        const [home, shop, bangkok, kl] = [[-6.9, 107.6], [-7.0, 107.7], [13.7, 100.7], [3.1, 101.7]];
        let clock = Date.parse('2026-03-01T00:00:00Z');
        const go = (a, b, restHours) => {
          const startTime = new Date(clock).toISOString();
          const endTime = new Date(clock + 3600000).toISOString();
          clock += (1 + restHours) * 3600000;
          return { vehicle: 'car', distanceMeters: 5000, startTime, endTime, waypoints: [a, b].map(([lat, lng]) => ({ lat, lng })) };
        };
        const legs = [
          go(home, shop, 1), go(shop, home, 40),
          go(home, bangkok, 1), go(bangkok, kl, 60), go(kl, home, 90),
          go(home, shop, 1), go(shop, home, 40),
        ];
        const outings = findOutings(legs);
        assert(outings.length === 1, `Expected 1 outing, got ${outings.length}`);
        assert(outings[0].stops.length === 1 && outings[0].stops[0].lat === 3.1, 'A one-hour stopover is not a destination');
        assert(outings[0].meters === 15000 && outings[0].endMs === Date.parse(legs[4].endTime), 'It covers the way there and back');
        assert(findOutings(legs.slice(2, 4)).length === 0, 'A one-way trip has no home to count from');
      },
    },
    {
      name: 'buildJourney colours an outing the same there and back',
      fn: async () => {
        const [home, bangkok, kl, penang] = [[-6.9, 107.6], [13.7, 100.7], [3.1, 101.7], [5.4, 100.3]];
        let clock = Date.parse('2026-03-01T00:00:00Z');
        const go = (a, b, restDays) => {
          const startTime = new Date(clock).toISOString();
          const endTime = new Date(clock + 3 * 3600000).toISOString();
          clock += 3 * 3600000 + restDays * 86400000;
          return { vehicle: 'plane', distanceMeters: 1e6, startTime, endTime, waypoints: [a, b].map(([lat, lng]) => ({ lat, lng })) };
        };
        const size = { durationSec: 30, width: 400, height: 711 };
        const malaysia = () => [go(home, kl, 3), go(kl, penang, 3), go(penang, home, 20)];
        const groupsOf = (legs) => {
          const { nodes } = buildJourney({ legs }, size);
          return legs.map((leg) => {
            const end = Date.parse(leg.endTime);
            return nodes.find((n) => n.ms === end).group;
          });
        };
        const year = groupsOf([go(home, bangkok, 4), go(bangkok, home, 20), ...malaysia()]);
        assert(year.join() === '0,0,1,1,1', `One colour per outing, got ${year}`);
        const oneWay = groupsOf([go(home, kl, 3), go(kl, penang, 3), go(penang, bangkok, 3)]);
        assert(oneWay.join() === '0,1,2', `One-way trip by destination, got ${oneWay}`);
        const single = groupsOf(malaysia());
        assert(single[0] !== single[1] && single[1] === single[2], `Single outing by destination, got ${single}`);
      },
    },
    {
      name: 'Flights bow upwards both ways without changing the distance',
      fn: async () => {
        const [jakarta, makassar] = [{ lat: -6.13, lng: 106.66 }, { lat: -5.06, lng: 119.55 }];
        const direct = haversineMeters(jakarta, makassar);
        for (const ends of [[jakarta, makassar], [makassar, jakarta]]) {
          const { renderedPath, cumulativeDistances, distanceMeters } = computeLegMetrics(ends, 'plane');
          assert(Math.max(...renderedPath.map((p) => p.lat)) > -4, 'The arc must rise above both cities');
          assert(Math.abs(distanceMeters - direct) < 1, `Expected ${direct} m, got ${distanceMeters}`);
          assert(cumulativeDistances.length === renderedPath.length, 'One distance per point');
          assert(cumulativeDistances.every((d, i) => !i || d > cumulativeDistances[i - 1]), 'Distances must rise');
        }
      },
    },
    {
      name: 'buildJourney unwraps the antimeridian and survives a trip without movement',
      fn: async () => {
        const size = { durationSec: 15, width: 400, height: 400 };
        const leg = (a, b) => ({
          vehicle: 'plane',
          distanceMeters: 500000,
          startTime: '2026-01-01T00:00:00Z',
          endTime: '2026-01-01T02:00:00Z',
          waypoints: [a, b].map(([lat, lng]) => ({ lat, lng })),
        });
        const xs = buildJourney({ legs: [leg([-17, 178], [-17, -178])] }, size).nodes.map((n) => n.x);
        assert(Math.max(...xs) - Math.min(...xs) < 0.02, 'Path must cross the antimeridian the short way');
        const still = buildJourney({ legs: [leg([1, 1], [1, 1])] }, size).frameAt(7);
        assert(Object.values(still.camera).every(Number.isFinite), 'Camera must stay finite');
        assert(defaultJourneyTitle({ name: 'Bali', legs: [leg([1, 1], [1, 1])] }) === 'Bali', 'Short trip keeps its name');
        const upload = { name: 'Timeline', licenseKey: 'x', legs: [leg([1, 1], [1, 1])] };
        assert(defaultJourneyTitle(upload) === 'Jalan-Jalan 2026', 'An upload is not called after its file');
        assert(defaultJourneyTitle({ ...upload, storyTitle: 'Hari Terjauh 2026' }) === 'Hari Terjauh 2026', 'The picked story names it');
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
