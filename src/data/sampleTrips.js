/**
 * Built-in demo trips, plus a small Google Takeout JSON string for the import demo and tests.
 */
import { VEHICLE_META } from '../parsers/vehicleClassifier.js';
import { haversineMeters } from '../map/geoMath.js';

/** Each row: [vehicle, from, to, start (UTC), hours, [[lat, lng], ...]] */
function makeSampleTrip(id, name, rows) {
  const legs = rows.map(([vehicle, fromName, toName, start, hours, path], i) => {
    const startMs = Date.parse(`${start}Z`);
    const durationMs = Math.round(hours * 3600000);
    const waypoints = path.map(([lat, lng], k) => ({
      lat,
      lng,
      timestamp: new Date(Math.round(startMs + (durationMs * k) / (path.length - 1))).toISOString(),
      label: k === 0 ? fromName : k === path.length - 1 ? toName : '',
    }));
    const distanceMeters = Math.round(
      waypoints.slice(1).reduce((sum, wp, k) => sum + haversineMeters(waypoints[k], wp), 0)
    );
    return {
      id: `${id}-${i + 1}`,
      title: `${VEHICLE_META[vehicle].label}: ${fromName} → ${toName}`,
      fromName,
      toName,
      vehicle,
      autoDetectedVehicle: vehicle,
      confidence: 0.95,
      startTime: waypoints[0].timestamp,
      endTime: waypoints[waypoints.length - 1].timestamp,
      durationMs,
      distanceMeters,
      avgSpeedKmh: Number((distanceMeters / 1000 / hours).toFixed(1)),
      waypoints,
      notes: '',
    };
  });
  return {
    id,
    name,
    startTime: legs[0].startTime,
    endTime: legs[legs.length - 1].endTime,
    totalDistanceMeters: legs.reduce((s, l) => s + l.distanceMeters, 0),
    totalDurationMs: legs.reduce((s, l) => s + l.durationMs, 0),
    sourceFormat: 'flighty-pwa',
    legs,
  };
}

const BANDUNG = [-6.92, 107.61];
const CGK = [-6.12, 106.66];
const BANDUNG_CGK = [
  BANDUNG, [-6.86, 107.51], [-6.8, 107.45], [-6.63, 107.42], [-6.47, 107.44], [-6.4, 107.41],
  [-6.25, 106.99], [-6.24, 106.85], [-6.13, 106.78], CGK,
];
const CGK_BANDUNG = [...BANDUNG_CGK].reverse();
const BANDUNG_SEMARANG = [
  BANDUNG, [-6.63, 107.42], [-6.41, 107.46], [-6.46, 108.3], [-6.7, 108.55], [-6.88, 109.11],
  [-6.89, 109.67], [-6.93, 110], [-6.96, 110.43],
];

export const SAMPLE_TRIPS = [
  // Modelled on a real year. Ends are public places, points are rounded to about 1 km and dates are shifted.
  makeSampleTrip('sample-2026', 'Setahun Jalan-Jalan 2026', [
    ['car', 'Bandung', 'Yogyakarta', '2026-05-14T01:00', 7, [
      BANDUNG, [-6.88, 107.82], [-6.73, 108.02], [-6.7, 108.45], [-6.94, 109.17], [-6.92, 109.91],
      [-7, 110.37], [-7.16, 110.42], [-7.49, 110.59], [-7.64, 110.66], [-7.8, 110.36],
    ]],
    ['motorcycle', 'Yogyakarta', 'Candi Prambanan', '2026-05-14T22:00', 0.7, [[-7.8, 110.36], [-7.78, 110.43], [-7.75, 110.49]]],
    ['car', 'Candi Prambanan', 'Bandung', '2026-05-16T01:00', 7.5, [
      [-7.75, 110.49], [-7.64, 110.66], [-7.49, 110.59], [-7.13, 110.42], [-6.98, 110.3],
      [-6.94, 109.73], [-6.94, 109.18], [-6.88, 108.71], [-6.7, 108.1], [-6.84, 107.84], BANDUNG,
    ]],
    ['bus', 'Bandung', 'Bandara Soekarno-Hatta', '2026-07-08T15:00', 3.2, BANDUNG_CGK],
    ['plane', 'Jakarta', 'Makassar', '2026-07-08T22:30', 2.3, [CGK, [-5.06, 119.55]]],
    ['car', 'Makassar', 'Rammang-Rammang', '2026-07-09T02:00', 1.2, [[-5.06, 119.55], [-5.0, 119.57], [-4.92, 119.6]]],
    ['ferry', 'Dermaga Rammang-Rammang', 'Kampung Berua', '2026-07-09T03:30', 0.4, [[-4.92, 119.6], [-4.917, 119.606], [-4.912, 119.613]]],
    ['car', 'Rammang-Rammang', 'Pantai Losari', '2026-07-09T08:00', 1.6, [[-4.92, 119.6], [-5.0, 119.57], [-5.08, 119.5], [-5.14, 119.41]]],
    ['car', 'Pantai Losari', 'Bandara Sultan Hasanuddin', '2026-07-11T09:00', 0.8, [[-5.14, 119.41], [-5.1, 119.48], [-5.06, 119.55]]],
    ['plane', 'Makassar', 'Jakarta', '2026-07-11T11:30', 2.3, [[-5.06, 119.55], CGK]],
    ['car', 'Bandara Soekarno-Hatta', 'Bandung', '2026-07-11T15:00', 3, CGK_BANDUNG],
    ['car', 'Bandung', 'Bandara Soekarno-Hatta', '2026-08-15T14:00', 3, BANDUNG_CGK],
    ['plane', 'Jakarta', 'Balikpapan', '2026-08-15T21:30', 2.2, [CGK, [-1.27, 116.89]]],
    ['car', 'Balikpapan', 'Ibu Kota Nusantara', '2026-08-16T02:00', 2, [[-1.27, 116.89], [-1.18, 116.9], [-1, 116.99], [-0.99, 116.92], [-0.91, 116.88], [-0.97, 116.7]]],
    ['car', 'Ibu Kota Nusantara', 'Samarinda', '2026-08-16T07:00', 2.2, [[-0.97, 116.7], [-0.91, 116.89], [-0.98, 116.92], [-0.89, 117.07], [-0.72, 117.17], [-0.5, 117.15]]],
    ['car', 'Samarinda', 'Bontang', '2026-08-16T11:00', 3, [[-0.5, 117.15], [-0.38, 117.26], [-0.2, 117.32], [-0.04, 117.36], [0.09, 117.39], [0.13, 117.48]]],
    ['car', 'Bontang', 'Sangatta', '2026-08-18T01:00', 1.8, [[0.13, 117.48], [0.25, 117.49], [0.46, 117.48], [0.5, 117.55]]],
    ['car', 'Sangatta', 'Balikpapan', '2026-08-21T20:00', 7, [[0.5, 117.55], [0.25, 117.49], [0.1, 117.39], [-0.28, 117.25], [-0.46, 117.19], [-0.75, 117.16], [-1.17, 116.89], [-1.27, 116.89]]],
    ['plane', 'Balikpapan', 'Bandung', '2026-08-22T05:00', 2, [[-1.27, 116.89], [-6.9, 107.58]]],
    ['train', 'Bandung', 'Semarang', '2026-10-16T01:00', 6.5, BANDUNG_SEMARANG],
    ['train', 'Semarang', 'Bandung', '2026-10-19T02:00', 6.5, [...BANDUNG_SEMARANG].reverse()],
    ['car', 'Bandung', 'Bandara Soekarno-Hatta', '2026-11-04T01:00', 3, BANDUNG_CGK],
    ['plane', 'Jakarta', 'Bangkok', '2026-11-04T09:00', 3.5, [CGK, [13.69, 100.75]]],
    ['train', 'Bandara Suvarnabhumi', 'Phaya Thai', '2026-11-04T14:00', 0.5, [[13.69, 100.75], [13.73, 100.65], [13.74, 100.6], [13.757, 100.535]]],
    ['ferry', 'Dermaga Sathorn', 'Wat Arun', '2026-11-05T03:00', 0.5, [[13.719, 100.514], [13.731, 100.512], [13.739, 100.497], [13.744, 100.489]]],
    ['subway', 'Sanam Chai', 'Sukhumvit', '2026-11-05T11:00', 0.5, [[13.744, 100.494], [13.738, 100.517], [13.729, 100.535], [13.738, 100.561]]],
    ['car', 'Sukhumvit', 'Bandara Suvarnabhumi', '2026-11-08T10:00', 0.8, [[13.738, 100.561], [13.73, 100.65], [13.69, 100.75]]],
    ['plane', 'Bangkok', 'Jakarta', '2026-11-08T13:30', 3.5, [[13.69, 100.75], CGK]],
    ['car', 'Bandara Soekarno-Hatta', 'Bandung', '2026-11-08T18:00', 3, CGK_BANDUNG],
    ['car', 'Bandung', 'Bandara Soekarno-Hatta', '2026-11-24T14:00', 3, BANDUNG_CGK],
    ['plane', 'Jakarta', 'Kuala Lumpur', '2026-11-24T22:00', 2, [CGK, [2.75, 101.71]]],
    ['train', 'KLIA', 'KL Sentral', '2026-11-25T02:00', 0.6, [[2.75, 101.71], [2.92, 101.66], [3.13, 101.69]]],
    ['train', 'Kuala Lumpur', 'Ipoh', '2026-11-27T01:00', 2.6, [[3.13, 101.69], [3.21, 101.58], [3.56, 101.63], [3.76, 101.44], [4.46, 101.05], [4.6, 101.07]]],
    ['train', 'Ipoh', 'Butterworth', '2026-11-27T08:00', 1.8, [[4.6, 101.07], [4.75, 101.12], [4.77, 100.83], [5, 100.74], [5.02, 100.53], [5.37, 100.44], [5.39, 100.37]]],
    ['ferry', 'Butterworth', 'George Town', '2026-11-27T10:30', 0.3, [[5.394, 100.366], [5.405, 100.354], [5.414, 100.342]]],
    ['bus', 'George Town', 'Batu Ferringhi', '2026-11-28T09:00', 0.9, [[5.414, 100.342], [5.44, 100.31], [5.463, 100.28], [5.473, 100.247]]],
    ['car', 'George Town', 'Bandara Penang', '2026-11-30T09:00', 0.7, [[5.414, 100.342], [5.35, 100.31], [5.3, 100.28]]],
    ['plane', 'Penang', 'Jakarta', '2026-11-30T13:00', 2.7, [[5.3, 100.28], CGK]],
    ['car', 'Bandara Soekarno-Hatta', 'Bandung', '2026-11-30T17:00', 3, CGK_BANDUNG],
  ]),

  makeSampleTrip('sample-jakarta-bali', 'Jakarta → Bali Jalur Darat', [
    ['train', 'Gambir, Jakarta', 'Yogyakarta', '2026-06-06T01:00', 6.5, [[-6.177, 106.831], [-6.41, 107.46], [-6.705, 108.555], [-7.419, 109.222], [-7.63, 109.25], [-7.726, 109.907], [-7.789, 110.363]]],
    ['motorcycle', 'Yogyakarta', 'Candi Borobudur', '2026-06-06T21:00', 1.2, [[-7.789, 110.363], [-7.7, 110.34], [-7.6, 110.28], [-7.608, 110.204]]],
    ['motorcycle', 'Candi Borobudur', 'Pantai Parangtritis', '2026-06-07T07:30', 2, [[-7.608, 110.204], [-7.7, 110.34], [-7.83, 110.35], [-8.025, 110.329]]],
    ['car', 'Pantai Parangtritis', 'Yogyakarta', '2026-06-07T11:30', 1, [[-8.025, 110.329], [-7.83, 110.35], [-7.789, 110.363]]],
    ['train', 'Yogyakarta', 'Malang', '2026-06-08T01:00', 6.5, [[-7.789, 110.363], [-7.557, 110.821], [-7.619, 111.524], [-7.59, 112.1], [-7.817, 112.015], [-8.1, 112.163], [-7.977, 112.637]]],
    ['car', 'Malang', 'Gunung Bromo', '2026-06-08T18:00', 3, [[-7.977, 112.637], [-8.005, 112.75], [-7.99, 112.88], [-7.942, 112.953]]],
    ['walk', 'Lautan Pasir', 'Kawah Bromo', '2026-06-08T22:30', 0.8, [[-7.93, 112.96], [-7.936, 112.956], [-7.942, 112.951]]],
    ['car', 'Gunung Bromo', 'Probolinggo', '2026-06-09T03:00', 1.5, [[-7.942, 112.953], [-7.9, 113.04], [-7.743, 113.216]]],
    ['train', 'Probolinggo', 'Banyuwangi', '2026-06-09T07:00', 5, [[-7.743, 113.216], [-8.13, 113.22], [-8.165, 113.703], [-8.29, 113.99], [-8.305, 114.29], [-8.142, 114.397]]],
    ['ferry', 'Ketapang', 'Gilimanuk', '2026-06-10T00:00', 0.8, [[-8.142, 114.397], [-8.15, 114.42], [-8.162, 114.436]]],
    ['car', 'Gilimanuk', 'Pantai Lovina', '2026-06-10T01:30', 2.2, [[-8.162, 114.436], [-8.145, 114.65], [-8.19, 114.85], [-8.161, 115.026]]],
    ['motorcycle', 'Pantai Lovina', 'Ubud', '2026-06-11T01:00', 3, [[-8.161, 115.026], [-8.265, 115.07], [-8.275, 115.167], [-8.4, 115.19], [-8.507, 115.262]]],
    ['bicycle', 'Ubud', 'Sawah Tegallalang', '2026-06-12T00:00', 0.9, [[-8.507, 115.262], [-8.47, 115.27], [-8.432, 115.279]]],
    ['car', 'Ubud', 'Sanur', '2026-06-13T00:00', 1, [[-8.507, 115.262], [-8.6, 115.27], [-8.676, 115.263]]],
    ['ferry', 'Sanur', 'Nusa Penida', '2026-06-13T01:30', 0.7, [[-8.676, 115.263], [-8.69, 115.38], [-8.675, 115.487]]],
    ['motorcycle', 'Toyapakeh', 'Kelingking Beach', '2026-06-13T03:00', 0.8, [[-8.681, 115.487], [-8.71, 115.48], [-8.75, 115.474]]],
  ]),

  makeSampleTrip('sample-tokyo-kyoto', 'Tokyo → Kyoto Lewat Alpen Jepang', [
    ['subway', 'Shibuya', 'Asakusa', '2026-04-03T00:00', 0.6, [[35.658, 139.702], [35.671, 139.736], [35.671, 139.765], [35.698, 139.772], [35.711, 139.797]]],
    ['ferry', 'Asakusa', 'Odaiba', '2026-04-03T04:00', 1, [[35.711, 139.797], [35.69, 139.79], [35.655, 139.77], [35.63, 139.777]]],
    ['train', 'Shinjuku', 'Kawaguchiko', '2026-04-04T00:00', 2, [[35.69, 139.7], [35.656, 139.339], [35.613, 138.942], [35.498, 138.769]]],
    ['bicycle', 'Kawaguchiko', 'Taman Oishi, Gunung Fuji', '2026-04-04T04:00', 0.8, [[35.498, 138.769], [35.507, 138.755], [35.523, 138.745]]],
    ['bus', 'Kawaguchiko', 'Matsumoto', '2026-04-05T00:00', 3, [[35.498, 138.769], [35.667, 138.569], [36.04, 138.11], [36.231, 137.964]]],
    ['bus', 'Matsumoto', 'Takayama', '2026-04-06T00:00', 2.4, [[36.231, 137.964], [36.17, 137.75], [36.2, 137.6], [36.141, 137.251]]],
    ['bus', 'Takayama', 'Shirakawa-go', '2026-04-07T00:00', 0.9, [[36.141, 137.251], [36.17, 137.04], [36.258, 136.906]]],
    ['bus', 'Shirakawa-go', 'Kanazawa', '2026-04-07T06:00', 1.3, [[36.258, 136.906], [36.4, 136.88], [36.55, 136.87], [36.578, 136.648]]],
    ['train', 'Kanazawa', 'Kyoto', '2026-04-08T01:00', 2.3, [[36.578, 136.648], [36.062, 136.224], [35.645, 136.076], [35.3, 136.02], [35.01, 135.86], [34.986, 135.759]]],
    ['bicycle', 'Kyoto', 'Arashiyama', '2026-04-08T23:00', 1, [[34.986, 135.759], [35.0, 135.72], [35.013, 135.678]]],
    ['train', 'Arashiyama', 'Fushimi Inari', '2026-04-09T05:00', 0.7, [[35.013, 135.678], [34.986, 135.759], [34.967, 135.772]]],
    ['walk', 'Fushimi Inari', 'Puncak Gunung Inari', '2026-04-09T06:00', 1.2, [[34.967, 135.773], [34.969, 135.779], [34.967, 135.787]]],
  ]),

  makeSampleTrip('sample-london-amsterdam', 'London → Amsterdam Lewat Alpen', [
    ['subway', 'Westminster', "King's Cross", '2026-07-03T06:00', 0.4, [[51.501, -0.125], [51.507, -0.134], [51.52, -0.134], [51.531, -0.126]]],
    ['train', 'London', 'Paris', '2026-07-03T08:00', 2.4, [[51.531, -0.126], [51.143, 0.876], [51.09, 1.13], [50.9, 1.81], [50.639, 3.076], [48.88, 2.355]]],
    ['ferry', 'Menara Eiffel', 'Notre-Dame', '2026-07-03T18:00', 1, [[48.86, 2.293], [48.864, 2.313], [48.859, 2.335], [48.853, 2.349]]],
    ['train', 'Paris', 'Interlaken', '2026-07-05T06:00', 5.2, [[48.844, 2.373], [47.323, 5.027], [47.547, 7.59], [46.949, 7.439], [46.69, 7.87]]],
    ['train', 'Interlaken', 'Jungfraujoch', '2026-07-06T06:00', 2, [[46.69, 7.87], [46.598, 7.908], [46.585, 7.961], [46.548, 7.98]]],
    ['car', 'Interlaken', 'Lucerne', '2026-07-07T07:00', 1.3, [[46.69, 7.87], [46.757, 8.04], [46.757, 8.137], [46.9, 8.25], [47.05, 8.31]]],
    ['train', 'Lucerne', 'Cologne', '2026-07-08T07:00', 5.3, [[47.05, 8.31], [47.547, 7.59], [47.998, 7.842], [49.479, 8.469], [50.001, 8.259], [50.351, 7.589], [50.943, 6.959]]],
    ['bus', 'Cologne', 'Brussels', '2026-07-09T08:00', 3, [[50.943, 6.959], [50.776, 6.084], [50.633, 5.567], [50.846, 4.352]]],
    ['train', 'Brussels', 'Bruges', '2026-07-10T07:00', 1, [[50.846, 4.352], [51.036, 3.711], [51.197, 3.217]]],
    ['train', 'Bruges', 'Amsterdam', '2026-07-11T08:00', 3.4, [[51.197, 3.217], [51.036, 3.711], [51.217, 4.421], [51.925, 4.469], [52.379, 4.9]]],
    ['bicycle', 'Amsterdam', 'Kincir Zaanse Schans', '2026-07-12T08:00', 1.2, [[52.379, 4.9], [52.42, 4.87], [52.474, 4.816]]],
  ]),
];

/**
 * Realistic Google Takeout Semantic Location History JSON string
 * (London St Pancras → Paris Gare du Nord → CDG → Amsterdam Schiphol)
 * for instant one-click demo import.
 */
export const SAMPLE_GOOGLE_TAKEOUT_JSON = JSON.stringify(
  {
    timelineObjects: [
      {
        placeVisit: {
          location: {
            latitudeE7: 515314270,
            longitudeE7: -1261330,
            name: 'London St Pancras International',
            address: 'Euston Rd, London N1C 4QP, UK',
          },
          duration: {
            startTimestamp: '2026-07-04T07:30:00.000Z',
            endTimestamp: '2026-07-04T08:31:00.000Z',
          },
        },
      },
      {
        activitySegment: {
          startLocation: { latitudeE7: 515314270, longitudeE7: -1261330 },
          endLocation: { latitudeE7: 488809480, longitudeE7: 23553140 },
          duration: {
            startTimestamp: '2026-07-04T08:31:00.000Z',
            endTimestamp: '2026-07-04T10:47:00.000Z',
          },
          distance: 455000,
          activityType: 'IN_TRAIN',
          confidence: 'HIGH',
          waypointPath: {
            waypoints: [
              { latE7: 515314270, lngE7: -1261330 },
              { latE7: 511050000, lngE7: 11850000 },
              { latE7: 509200000, lngE7: 18100000 },
              { latE7: 498940000, lngE7: 22950000 },
              { latE7: 488809480, lngE7: 23553140 },
            ],
          },
        },
      },
      {
        placeVisit: {
          location: {
            latitudeE7: 488809480,
            longitudeE7: 23553140,
            name: 'Paris Gare du Nord',
          },
          duration: {
            startTimestamp: '2026-07-04T10:47:00.000Z',
            endTimestamp: '2026-07-04T11:10:00.000Z',
          },
        },
      },
      {
        activitySegment: {
          startLocation: { latitudeE7: 488809480, longitudeE7: 23553140 },
          endLocation: { latitudeE7: 488606110, longitudeE7: 23376440 },
          duration: {
            startTimestamp: '2026-07-04T11:10:00.000Z',
            endTimestamp: '2026-07-04T11:28:00.000Z',
          },
          distance: 3200,
          activityType: 'IN_SUBWAY',
          waypointPath: {
            waypoints: [
              { latE7: 488809480, lngE7: 23553140 },
              { latE7: 488705000, lngE7: 23480000 },
              { latE7: 488606110, lngE7: 23376440 },
            ],
          },
        },
      },
      {
        placeVisit: {
          location: {
            latitudeE7: 488606110,
            longitudeE7: 23376440,
            name: 'Louvre Museum Courtyard',
          },
          duration: {
            startTimestamp: '2026-07-04T11:28:00.000Z',
            endTimestamp: '2026-07-04T13:30:00.000Z',
          },
        },
      },
      {
        activitySegment: {
          startLocation: { latitudeE7: 488606110, longitudeE7: 23376440 },
          endLocation: { latitudeE7: 490096910, longitudeE7: 25479250 },
          duration: {
            startTimestamp: '2026-07-04T13:30:00.000Z',
            endTimestamp: '2026-07-04T14:18:00.000Z',
          },
          distance: 28500,
          activityType: 'IN_PASSENGER_VEHICLE',
          simplifiedRawPath: {
            points: [
              {
                latE7: 488606110,
                lngE7: 23376440,
                timestamp: '2026-07-04T13:30:00.000Z',
              },
              {
                latE7: 489250000,
                lngE7: 24250000,
                timestamp: '2026-07-04T13:52:00.000Z',
              },
              {
                latE7: 490096910,
                lngE7: 25479250,
                timestamp: '2026-07-04T14:18:00.000Z',
              },
            ],
          },
        },
      },
      {
        placeVisit: {
          location: {
            latitudeE7: 490096910,
            longitudeE7: 25479250,
            name: 'Paris Charles de Gaulle (CDG)',
          },
          duration: {
            startTimestamp: '2026-07-04T14:18:00.000Z',
            endTimestamp: '2026-07-04T16:00:00.000Z',
          },
        },
      },
      {
        activitySegment: {
          startLocation: { latitudeE7: 490096910, longitudeE7: 25479250 },
          endLocation: { latitudeE7: 523105390, longitudeE7: 47682740 },
          duration: {
            startTimestamp: '2026-07-04T16:00:00.000Z',
            endTimestamp: '2026-07-04T17:15:00.000Z',
          },
          distance: 398000,
          activityType: 'FLYING',
        },
      },
      {
        placeVisit: {
          location: {
            latitudeE7: 523105390,
            longitudeE7: 47682740,
            name: 'Amsterdam Schiphol (AMS)',
          },
          duration: {
            startTimestamp: '2026-07-04T17:15:00.000Z',
            endTimestamp: '2026-07-04T18:00:00.000Z',
          },
        },
      },
      {
        activitySegment: {
          startLocation: { latitudeE7: 523105390, longitudeE7: 47682740 },
          endLocation: { latitudeE7: 523791280, longitudeE7: 49002720 },
          duration: {
            startTimestamp: '2026-07-04T18:05:00.000Z',
            endTimestamp: '2026-07-04T18:24:00.000Z',
          },
          distance: 14500,
          activityType: 'IN_TRAIN',
        },
      },
      {
        activitySegment: {
          startLocation: { latitudeE7: 523791280, longitudeE7: 49002720 },
          endLocation: { latitudeE7: 523702160, longitudeE7: 48951680 },
          duration: {
            startTimestamp: '2026-07-04T18:26:00.000Z',
            endTimestamp: '2026-07-04T18:40:00.000Z',
          },
          distance: 1100,
          activityType: 'WALKING',
        },
      },
    ],
  },
  null,
  2
);
