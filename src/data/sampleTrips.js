/**
 * Built-in rich multi-modal trips and a realistic Google Takeout Semantic Location
 * History JSON string for instant offline demo & testing.
 */

const EARTH_RADIUS_M = 6371000;

function haversineMeters(a, b) {
  const toRad = (d) => (d * Math.PI) / 180;
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const dLat = lat2 - lat1;
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return EARTH_RADIUS_M * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

function makeSampleLeg({
  id,
  title,
  fromName,
  toName,
  vehicle,
  autoDetectedVehicle,
  confidence,
  googleActivityType,
  startTime,
  endTime,
  waypoints,
  notes,
}) {
  const startMs = Date.parse(startTime);
  const endMs = Date.parse(endTime);
  const durationMs = Math.max(0, endMs - startMs);
  const n = waypoints.length;

  const normalizedWps = waypoints.map((wp, idx) => {
    const t = n > 1 ? idx / (n - 1) : 0;
    const ts = wp.timestamp || new Date(Math.round(startMs + durationMs * t)).toISOString();
    return {
      lat: wp.lat,
      lng: wp.lng,
      timestamp: ts,
      label: wp.label || (idx === 0 ? fromName : idx === n - 1 ? toName : ''),
    };
  });

  let distanceMeters = 0;
  for (let i = 1; i < normalizedWps.length; i++) {
    distanceMeters += haversineMeters(normalizedWps[i - 1], normalizedWps[i]);
  }
  distanceMeters = Math.round(distanceMeters);
  const avgSpeedKmh =
    durationMs > 0 ? Number(((distanceMeters / 1000) / (durationMs / 3600000)).toFixed(1)) : 0;

  return {
    id,
    title,
    fromName,
    toName,
    vehicle,
    autoDetectedVehicle: autoDetectedVehicle || vehicle,
    confidence,
    googleActivityType,
    startTime,
    endTime,
    durationMs,
    distanceMeters,
    avgSpeedKmh,
    waypoints: normalizedWps,
    notes,
  };
}

function makeSampleTrip({ id, name, legs }) {
  const totalDistanceMeters = legs.reduce((s, l) => s + l.distanceMeters, 0);
  const totalDurationMs = legs.reduce((s, l) => s + l.durationMs, 0);
  return {
    id,
    name,
    startTime: legs[0].startTime,
    endTime: legs[legs.length - 1].endTime,
    totalDistanceMeters,
    totalDurationMs,
    sourceFormat: 'flighty-pwa',
    legs,
  };
}

export const SAMPLE_TRIPS = [
  makeSampleTrip({
    id: 'sample-jkt-dps',
    name: 'Jakarta → Bali Escape (2025–2026)',
    legs: [
      makeSampleLeg({
        id: 'jkt-bdg-2025',
        title: 'Train: Bandung → Jakarta (Whoosh)',
        fromName: 'Padalarang, Bandung',
        toName: 'Halim, Jakarta',
        vehicle: 'train',
        autoDetectedVehicle: 'train',
        confidence: 0.96,
        googleActivityType: 'IN_TRAIN',
        startTime: '2025-12-20T09:00:00.000Z',
        endTime: '2025-12-20T09:45:00.000Z',
        waypoints: [
          { lat: -6.8427, lng: 107.4974, label: 'Padalarang' },
          { lat: -6.5831, lng: 107.3728 },
          { lat: -6.3422, lng: 107.1102 },
          { lat: -6.2468, lng: 106.8891, label: 'Halim, Jakarta' },
        ],
        notes: 'Year-end 2025 high-speed rail return to Jakarta.',
      }),
      makeSampleLeg({
        id: 'jkt-dps-1',
        title: 'Car: Menteng → Soekarno-Hatta (CGK)',
        fromName: 'Menteng, Jakarta',
        toName: 'CGK Terminal 3',
        vehicle: 'car',
        autoDetectedVehicle: 'car',
        confidence: 0.92,
        googleActivityType: 'IN_PASSENGER_VEHICLE',
        startTime: '2026-06-12T06:15:00.000Z',
        endTime: '2026-06-12T07:05:00.000Z',
        waypoints: [
          { lat: -6.1944, lng: 106.8294, label: 'Menteng, Jakarta' },
          { lat: -6.1754, lng: 106.7905 },
          { lat: -6.1432, lng: 106.7311 },
          { lat: -6.1189, lng: 106.6852 },
          { lat: -6.1256, lng: 106.6559, label: 'CGK Terminal 3' },
        ],
        notes: 'Early morning airport toll road transfer.',
      }),
      makeSampleLeg({
        id: 'jkt-dps-2',
        title: 'Flight: CGK → DPS (Ngurah Rai)',
        fromName: 'Jakarta (CGK)',
        toName: 'Denpasar (DPS)',
        vehicle: 'plane',
        autoDetectedVehicle: 'plane',
        confidence: 0.98,
        googleActivityType: 'FLYING',
        startTime: '2026-06-12T08:30:00.000Z',
        endTime: '2026-06-12T10:20:00.000Z',
        waypoints: [
          { lat: -6.1256, lng: 106.6559, label: 'Jakarta (CGK)' },
          { lat: -8.7482, lng: 115.1672, label: 'Denpasar (DPS)' },
        ],
        notes: 'GA 404 cruise across Java Sea & East Java.',
      }),
      makeSampleLeg({
        id: 'jkt-dps-3',
        title: 'Car: Ngurah Rai → Sanur Harbour',
        fromName: 'Denpasar (DPS)',
        toName: 'Sanur Harbour',
        vehicle: 'car',
        autoDetectedVehicle: 'car',
        confidence: 0.9,
        googleActivityType: 'IN_TAXI',
        startTime: '2026-06-12T10:50:00.000Z',
        endTime: '2026-06-12T11:25:00.000Z',
        waypoints: [
          { lat: -8.7482, lng: 115.1672, label: 'Denpasar (DPS)' },
          { lat: -8.7245, lng: 115.2215 },
          { lat: -8.6746, lng: 115.2634, label: 'Sanur Harbour' },
        ],
        notes: 'Bali Mandara toll bridge to Sanur pier.',
      }),
      makeSampleLeg({
        id: 'jkt-dps-4',
        title: 'Ferry: Sanur → Nusa Penida',
        fromName: 'Sanur Harbour',
        toName: 'Banjar Nyuh Pier',
        vehicle: 'ferry',
        autoDetectedVehicle: 'ferry',
        confidence: 0.95,
        googleActivityType: 'IN_FERRY',
        startTime: '2026-06-12T11:45:00.000Z',
        endTime: '2026-06-12T12:30:00.000Z',
        waypoints: [
          { lat: -8.6746, lng: 115.2634, label: 'Sanur Harbour' },
          { lat: -8.685, lng: 115.362 },
          { lat: -8.6845, lng: 115.4879, label: 'Banjar Nyuh Pier' },
        ],
        notes: 'Fast boat crossing Badung Strait.',
      }),
      makeSampleLeg({
        id: 'jkt-dps-5',
        title: 'Motorcycle: Banjar Nyuh → Kelingking',
        fromName: 'Banjar Nyuh Pier',
        toName: 'Kelingking Cliff',
        vehicle: 'motorcycle',
        autoDetectedVehicle: 'motorcycle',
        confidence: 0.93,
        googleActivityType: 'MOTORCYCLING',
        startTime: '2026-06-12T13:00:00.000Z',
        endTime: '2026-06-12T13:50:00.000Z',
        waypoints: [
          { lat: -8.6845, lng: 115.4879, label: 'Banjar Nyuh Pier' },
          { lat: -8.7112, lng: 115.4754 },
          { lat: -8.7361, lng: 115.4728 },
          { lat: -8.7513, lng: 115.4736, label: 'Kelingking Cliff' },
        ],
        notes: 'Scooter ride along coastal ridge roads.',
      }),
      makeSampleLeg({
        id: 'jkt-dps-6',
        title: 'Walk: Kelingking Ridge Trail',
        fromName: 'Kelingking Cliff',
        toName: 'Kelingking Beach',
        vehicle: 'walk',
        autoDetectedVehicle: 'walk',
        confidence: 0.95,
        googleActivityType: 'WALKING',
        startTime: '2026-06-12T14:00:00.000Z',
        endTime: '2026-06-12T14:35:00.000Z',
        waypoints: [
          { lat: -8.7513, lng: 115.4736, label: 'Kelingking Cliff' },
          { lat: -8.7508, lng: 115.4729 },
          { lat: -8.7501, lng: 115.4722, label: 'Kelingking Beach' },
        ],
        notes: 'Steep coastal viewpoint descent.',
      }),
    ],
  }),

  makeSampleTrip({
    id: 'sample-tyo-kyo',
    name: 'Tokyo → Kyoto Bullet Run',
    legs: [
      makeSampleLeg({
        id: 'tyo-kyo-1',
        title: 'Subway: Shibuya → Tokyo Station',
        fromName: 'Shibuya Station',
        toName: 'Tokyo Station',
        vehicle: 'subway',
        autoDetectedVehicle: 'subway',
        confidence: 0.94,
        googleActivityType: 'IN_SUBWAY',
        startTime: '2026-09-18T00:10:00.000Z',
        endTime: '2026-09-18T00:32:00.000Z',
        waypoints: [
          { lat: 35.658, lng: 139.7016, label: 'Shibuya Station' },
          { lat: 35.6652, lng: 139.7125 },
          { lat: 35.6728, lng: 139.7366 },
          { lat: 35.6812, lng: 139.7671, label: 'Tokyo Station' },
        ],
        notes: 'Ginza / Marunouchi transfer to Shinkansen concourse.',
      }),
      makeSampleLeg({
        id: 'tyo-kyo-2',
        title: 'Train: Nozomi Shinkansen Tokyo → Kyoto',
        fromName: 'Tokyo Station',
        toName: 'Kyoto Station',
        vehicle: 'train',
        autoDetectedVehicle: 'train',
        confidence: 0.96,
        googleActivityType: 'IN_TRAIN',
        startTime: '2026-09-18T01:00:00.000Z',
        endTime: '2026-09-18T03:15:00.000Z',
        waypoints: [
          { lat: 35.6812, lng: 139.7671, label: 'Tokyo Station' },
          { lat: 35.5075, lng: 139.6176, label: 'Shin-Yokohama' },
          { lat: 35.158, lng: 138.685, label: 'Mt. Fuji Pass' },
          { lat: 34.9717, lng: 138.3891, label: 'Shizuoka' },
          { lat: 35.1709, lng: 136.8815, label: 'Nagoya' },
          { lat: 34.9858, lng: 135.7588, label: 'Kyoto Station' },
        ],
        notes: 'Tokaido Shinkansen Nozomi cruising at ~285 km/h.',
      }),
      makeSampleLeg({
        id: 'tyo-kyo-3',
        title: 'Bus: Kyoto Station → Gion',
        fromName: 'Kyoto Station',
        toName: 'Gion Shijo',
        vehicle: 'bus',
        autoDetectedVehicle: 'bus',
        confidence: 0.93,
        googleActivityType: 'IN_BUS',
        startTime: '2026-09-18T03:30:00.000Z',
        endTime: '2026-09-18T03:52:00.000Z',
        waypoints: [
          { lat: 34.9858, lng: 135.7588, label: 'Kyoto Station' },
          { lat: 34.9965, lng: 135.7702 },
          { lat: 35.0037, lng: 135.7751, label: 'Gion Shijo' },
        ],
        notes: 'Kyoto City Bus Loop 206.',
      }),
      makeSampleLeg({
        id: 'tyo-kyo-4',
        title: 'Bicycle: Gion → Arashiyama',
        fromName: 'Gion Shijo',
        toName: 'Togetsukyo Bridge',
        vehicle: 'bicycle',
        autoDetectedVehicle: 'bicycle',
        confidence: 0.94,
        googleActivityType: 'ON_BICYCLE',
        startTime: '2026-09-18T04:15:00.000Z',
        endTime: '2026-09-18T05:05:00.000Z',
        waypoints: [
          { lat: 35.0037, lng: 135.7751, label: 'Gion Shijo' },
          { lat: 35.0081, lng: 135.744 },
          { lat: 35.0115, lng: 135.7102 },
          { lat: 35.013, lng: 135.6777, label: 'Togetsukyo Bridge' },
        ],
        notes: 'Crosstown e-bike ride along Katsura riverfront.',
      }),
      makeSampleLeg({
        id: 'tyo-kyo-5',
        title: 'Walk: Arashiyama Bamboo Grove Loop',
        fromName: 'Togetsukyo Bridge',
        toName: 'Bamboo Grove North',
        vehicle: 'walk',
        autoDetectedVehicle: 'walk',
        confidence: 0.95,
        googleActivityType: 'WALKING',
        startTime: '2026-09-18T05:10:00.000Z',
        endTime: '2026-09-18T05:45:00.000Z',
        waypoints: [
          { lat: 35.013, lng: 135.6777, label: 'Togetsukyo Bridge' },
          { lat: 35.0168, lng: 135.6713 },
          { lat: 35.0186, lng: 135.6691, label: 'Bamboo Grove North' },
        ],
        notes: 'Afternoon stroll through Sagano bamboo grove.',
      }),
    ],
  }),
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
