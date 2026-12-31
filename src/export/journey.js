import { computeLegMetrics, haversineMeters } from '../map/geoMath.js';

const EARTH_CIRCUMFERENCE_M = 40075016;
const TILE = 512; // MapLibre zoom convention: the world is 512 px wide at zoom 0
const GRID_FPS = 30;
const PACING_EXPONENT = 0.7;
const FLIGHT_PACE = 0.3; // flights are long but there is little to see
const FLIGHT_MAX_SEC = 2.5;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const HIDE_CELL_DEG = 0.02;
const HIDE_RADIUS_M = 2500; // reaches past the corner of a cell, 1.6 km from its middle
const STAY_SHARE = 0.65; // most of the travel time that new destinations may take together
const STAY_MIN_SEC = 1.3; // shorter than this and the zoom-in has no time to land
const STAY_AVERAGE_SEC = 2; // sets how many destinations fit, and leaves time to move around in them
const STAY_LEG_MAX_SEC = 4; // most a stay may grow for each trip around the destination
const STAY_STEP_M = 25; // detail kept around a destination
const STAY_CLOSER = 1.4; // zoom levels past the view that fits a whole stay, following the marker
const DOT_REACH = 0.9; // how far from the middle of the safe area the marker may drift, 1 is its edge
const ARRIVAL_SEC = 0.25; // rest on arrival while the camera moves in
const CURVE_MIN_M = 300; // points closer than this already show the shape of the road
const CURVE_STEPS = 8;
const HOP_ENOUGH_SEC = 3; // with few destinations, travel beyond this is better spent there
const HOP_MIN_SEC = 1; // travel between two stays, so the camera can pull back and move in again

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function project(lat, lng) {
  const rad = (clamp(lat, -85.05, 85.05) * Math.PI) / 180;
  return {
    x: (lng + 180) / 360,
    y: 0.5 - Math.log(Math.tan(Math.PI / 4 + rad / 2)) / (2 * Math.PI),
  };
}

/** Index of the last node whose `t` is <= the given time. */
function lastIndexAt(nodes, t) {
  let lo = 0;
  let hi = nodes.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (nodes[mid].t <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function bounds(points) {
  const b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  for (const p of points) {
    if (p.x < b.minX) b.minX = p.x;
    if (p.x > b.maxX) b.maxX = p.x;
    if (p.y < b.minY) b.minY = p.y;
    if (p.y > b.maxY) b.maxY = p.y;
  }
  return b;
}

/** Two passes of a moving average. */
function smooth(values, radius) {
  let out = values;
  for (let pass = 0; pass < 2; pass += 1) {
    const sums = [0];
    for (const v of out) sums.push(sums[sums.length - 1] + v);
    out = out.map((_, i) => {
      const a = Math.max(0, i - radius);
      const b = Math.min(values.length, i + radius + 1);
      return (sums[b] - sums[a]) / (b - a);
    });
  }
  return out;
}

/**
 * Moves every point near home, work and other frequent places to the middle of a ~2 km grid cell, so
 * a shared video shows the neighbourhood and never the address. The grid is fixed: random offsets
 * would average out to the real spot over several videos.
 * `history` is the whole import, because a filtered holiday does not reveal where home is.
 */
export function hideFrequentPlaces(trip, history = trip) {
  const yearOf = (leg) => new Date(leg.startTime || 0).getFullYear();
  const cellOf = (p) => ({
    lat: Math.round(p.lat / HIDE_CELL_DEG) * HIDE_CELL_DEG,
    lng: Math.round(p.lng / HIDE_CELL_DEG) * HIDE_CELL_DEG,
  });

  // Counted per year, so a former home is hidden too.
  const years = new Map(trip.legs.map((leg) => [yearOf(leg), { total: 0, cells: new Map() }]));
  for (const leg of history.legs) {
    const year = years.get(yearOf(leg));
    if (!year || !leg.waypoints?.length) continue;
    for (const p of [leg.waypoints[0], leg.waypoints[leg.waypoints.length - 1]]) {
      const cell = cellOf(p);
      const key = `${cell.lat},${cell.lng}`;
      const entry = year.cells.get(key) || { ...cell, count: 0 };
      entry.count += 1;
      year.cells.set(key, entry);
      year.total += 1;
    }
  }
  const hidden = [...years.values()].flatMap(({ total, cells }) => {
    const all = [...cells.values()]; // in order of first appearance
    const frequent = all.filter((c) => c.count >= Math.max(6, total * 0.08));
    return frequent.length ? frequent : all.slice(0, 1);
  });
  // A home on the edge of a cell counts in two of them. Two stand-ins would give the edge away, so
  // neighbours share the busiest one.
  const standIns = [];
  for (const cell of hidden.sort((a, b) => b.count - a.count)) {
    cell.standIn = standIns.find((c) => haversineMeters(c, cell) < 3300);
    if (!cell.standIn) standIns.push((cell.standIn = cell));
  }

  const move = (p) => {
    let nearest = null;
    let distance = HIDE_RADIUS_M;
    for (const cell of hidden) {
      if (Math.abs(cell.lat - p.lat) > 0.03) continue;
      const d = haversineMeters(cell, p);
      if (d < distance) [nearest, distance] = [cell, d];
    }
    return nearest ? { ...p, lat: nearest.standIn.lat, lng: nearest.standIn.lng } : p;
  };
  return {
    ...trip,
    legs: trip.legs.map((leg) => ({ ...leg, waypoints: (leg.waypoints || []).map(move) })),
  };
}

/**
 * Google often leaves kilometres between two points, which looks like a ruler line up close. This
 * bends the way between them (a centripetal Catmull-Rom spline) and still passes through every one.
 */
function curveThrough(path, fractions) {
  const out = { path: [path[0]], fractions: [fractions[0]] };
  for (let i = 1; i < path.length; i += 1) {
    const [a, b] = [path[i - 1], path[i]];
    const meters = haversineMeters(a, b);
    if (meters > CURVE_MIN_M && Math.abs(a.lng - b.lng) < 180) {
      const span = Math.sqrt(meters);
      // Speed at a point, from the points on both sides of it.
      const tangent = (before, at, after, key) => {
        const s0 = before ? Math.sqrt(haversineMeters(before, at)) : 0;
        const s1 = after ? Math.sqrt(haversineMeters(at, after)) : 0;
        if (!s0 || !s1 || Math.abs(before.lng - after.lng) > 180) return (b[key] - a[key]) / span;
        return (at[key] - before[key]) / s0 - (after[key] - before[key]) / (s0 + s1) + (after[key] - at[key]) / s1;
      };
      const [lat, lng] = ['lat', 'lng'].map((key) => {
        const from = tangent(path[i - 2], a, b, key) * span;
        const to = tangent(a, b, path[i + 1], key) * span;
        return (t) =>
          (2 * t ** 3 - 3 * t ** 2 + 1) * a[key] + (t ** 3 - 2 * t ** 2 + t) * from +
          (3 * t ** 2 - 2 * t ** 3) * b[key] + (t ** 3 - t ** 2) * to;
      });
      const bend = haversineMeters({ lat: lat(0.5), lng: lng(0.5) }, { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 });
      const steps = bend > meters * 0.01 ? CURVE_STEPS : 1;
      for (let k = 1; k < steps; k += 1) {
        const t = k / steps;
        out.path.push({ lat: lat(t), lng: lng(t) });
        out.fractions.push(lerp(fractions[i - 1], fractions[i], t));
      }
    }
    out.path.push(b);
    out.fractions.push(fractions[i]);
  }
  return out;
}

/** Measures each leg and lowers its pacing weight every time the same two places are linked again. */
function planLegs(trip) {
  const legs = [...(trip?.legs || [])]
    .sort((a, b) => (Date.parse(a.startTime) || 0) - (Date.parse(b.startTime) || 0))
    .map((leg) => {
      const { renderedPath: path, cumulativeDistances, distanceMeters } = computeLegMetrics(
        leg.waypoints,
        leg.vehicle
      );
      const startMs = Date.parse(leg.startTime);
      const fractions = cumulativeDistances.map((d) => (distanceMeters > 0 ? d / distanceMeters : 1));
      return {
        ...(leg.vehicle === 'plane' || !path.length ? { path, fractions } : curveThrough(path, fractions)),
        waypoints: leg.waypoints,
        vehicle: leg.vehicle,
        meters: Number.isFinite(leg.distanceMeters) ? leg.distanceMeters : distanceMeters,
        startMs,
        endMs: Date.parse(leg.endTime) || startMs,
      };
    })
    .filter((leg) => leg.path.length);
  if (!legs.length) return { legs, visits: [], home: -1, places: [] };

  // Endpoints closer than this count as the same place (500 m in a city, 40 km across a country).
  const box = bounds(
    legs.flatMap(({ path }) => [path[0], path[path.length - 1]]).map((p) => ({ x: p.lng, y: p.lat }))
  );
  const extent = haversineMeters({ lat: box.minY, lng: box.minX }, { lat: box.maxY, lng: box.maxX });
  const radius = clamp(extent * 0.012, 500, 40000);
  const places = [];
  const placeOf = (p) => {
    const known = places.findIndex((q) => haversineMeters(p, q) < radius);
    return known >= 0 ? known : places.push(p) - 1;
  };

  const timesLinked = new Map();
  const visits = [];
  // The starting place is home: familiar from the first frame.
  let here = placeOf(legs[0].path[0]);
  const seen = new Set([here]);
  legs.forEach((leg, i) => {
    const from = placeOf(leg.path[0]);
    const to = placeOf(leg.path[leg.path.length - 1]);
    leg.to = to;
    const link = from < to ? `${from}-${to}` : `${to}-${from}`;
    const repeats = timesLinked.get(link) || 0;
    timesLinked.set(link, repeats + 1);
    const pace = Math.max(0.2, 1 / (1 + 0.35 * repeats));

    const prev = legs[i - 1];
    // Missing data between legs: give the jump screen time, but do not count it as distance.
    const gap = prev ? haversineMeters(prev.path[prev.path.length - 1], leg.path[0]) : 0;
    leg.gapWeight = gap > 1000 ? pace * Math.pow(gap, PACING_EXPONENT) : 0;
    leg.weight = pace * Math.pow(Math.max(1, leg.meters), PACING_EXPONENT) * (leg.vehicle === 'plane' ? FLIGHT_PACE : 1);

    const visit = visits[visits.length - 1];
    if (to !== here) {
      if (visit) visit.leftMs = leg.startMs;
      visits.push({ arrival: i, last: i, isNew: !seen.has(to), arrivedMs: leg.endMs, leftMs: leg.endMs });
      here = to;
      seen.add(to);
    } else if (visit) {
      visit.last = i;
      visit.leftMs = leg.endMs;
    }
  });
  return { legs, visits, home: findHome(legs, placeOf(legs[0].path[0])), places };
}

/**
 * Round trips of at least 60 km from home, oldest first. `stops` are the points where most time was
 * spent, in travel order.
 */
export function findOutings(tripLegs) {
  const { legs, home, places } = planLegs({ legs: tripLegs });
  if (home < 0) return [];
  const outings = [];
  let outing = null;
  legs.forEach((leg, i) => {
    outing ??= { startMs: leg.startMs, meters: 0, away: 0, stops: new Map() };
    outing.meters += leg.meters;
    outing.endMs = leg.endMs;
    if (leg.to !== home) {
      const at = leg.path[leg.path.length - 1];
      const stop = outing.stops.get(leg.to) || { lat: at.lat, lng: at.lng, ms: 0, away: haversineMeters(places[home], at) };
      stop.ms += Math.max(0, (legs[i + 1]?.startMs ?? leg.endMs) - leg.endMs) || 0;
      outing.stops.set(leg.to, stop);
      outing.away = Math.max(outing.away, stop.away);
    }
    if (leg.to === home || i === legs.length - 1) {
      outings.push(outing);
      outing = null;
    }
  });
  return outings
    .filter((o) => o.away >= 60000)
    .map(({ stops, ...o }) => {
      const all = [...stops.values()].filter((s) => s.away > o.away * 0.4); // not the airport near home
      const longest = [...all].sort((a, b) => b.ms - a.ms).filter((s, i) => i === 0 || s.ms >= 3 * HOUR_MS);
      return { ...o, stops: all.filter((s) => longest.slice(0, 4).includes(s)) };
    });
}

/**
 * Where a round trip starts and ends, or else the place that holds most of the time between legs.
 * A one-way trip has no home (-1), and a place reached only once is not one.
 */
function findHome(legs, start) {
  if (legs[legs.length - 1].to === start) return start;
  const timeAt = new Map();
  let total = 0;
  for (let i = 0; i < legs.length - 1; i += 1) {
    const time = Math.max(0, legs[i + 1].startMs - legs[i].endMs) || 0;
    timeAt.set(legs[i].to, (timeAt.get(legs[i].to) || 0) + time);
    total += time;
  }
  return [...timeAt.keys()].find(
    (place) => timeAt.get(place) > total / 2 && legs.filter((l) => l.to === place).length > 1
  ) ?? -1;
}

/** Numbers the outings: from leaving home, past at least one stay, until back home. Returns how many. */
function numberOutings(legs, home, stayArrivals) {
  let outing = 0;
  let hasStay = false;
  legs.forEach((leg, i) => {
    leg.outing = outing;
    if (stayArrivals.has(i)) hasStay = true;
    if (hasStay && leg.to === home) {
      outing += 1;
      hasStay = false;
    }
  });
  const count = hasStay ? outing + 1 : outing;
  // Moving about after the last return does not start a new outing.
  legs.forEach((leg) => (leg.outing = Math.min(leg.outing, Math.max(0, count - 1))));
  return count;
}

/**
 * Lays legs out as one continuous track on the video's clock. Familiar routes go by quickly; each
 * new destination gets a fixed stay of its own. Longitudes are unwrapped across the antimeridian.
 */
function layOutTrack(trip, tStart, tEnd) {
  const { legs, visits, home } = planLegs(trip);
  const nodes = [];
  const moves = [];
  const stays = [];
  if (!legs.length) return { nodes, moves, stays, meters: 0, newPlaces: 0, farthestMeters: 0 };

  const span = legs[legs.length - 1].endMs - legs[0].startMs || 0;
  const minStay = clamp(span * 0.002, HOUR_MS / 3, 6 * HOUR_MS); // skips rest stops and transfers
  const playTime = tEnd - tStart;
  // The final destination has no departure to measure its length by.
  const newPlaces = visits.filter(
    (v) => v.isNew && (v.leftMs - v.arrivedMs >= minStay || v.last === legs.length - 1)
  );
  const chosen = [...newPlaces]
    .sort((a, b) => b.leftMs - b.arrivedMs - (a.leftMs - a.arrivedMs))
    .slice(0, Math.max(1, Math.floor((playTime * STAY_SHARE) / STAY_AVERAGE_SEC)))
    .sort((a, b) => a.arrival - b.arrival);

  const sumWeights = (list) => list.reduce((sum, l) => sum + l.gapWeight + l.weight, 0);
  // Every destination gets the minimum; the more there is to retrace, the more of the rest it gets.
  const aroundOf = (v) => legs.slice(v.arrival + 1, v.last + 1);
  const stayTime = Math.max(playTime * STAY_SHARE, playTime - HOP_ENOUGH_SEC * (chosen.length + 1));
  const spare = Math.max(0, stayTime - STAY_MIN_SEC * chosen.length);
  const allAround = sumWeights(chosen.flatMap(aroundOf)) || 1;
  for (const v of chosen) {
    const around = aroundOf(v);
    v.sec = STAY_MIN_SEC + Math.min(STAY_LEG_MAX_SEC * around.length, (spare * sumWeights(around)) / allAround);
  }
  const travelTime = playTime - chosen.reduce((sum, v) => sum + v.sec, 0);
  // Travel before, between and after the stays.
  const hops = [...chosen, null]
    .map((v, i) => legs.slice(i ? chosen[i - 1].last + 1 : 0, v ? v.arrival + 1 : legs.length))
    .filter((hop) => hop.length);
  const evenRate = travelTime / sumWeights(hops.flat());
  const short = hops.filter((hop) => sumWeights(hop) * evenRate < HOP_MIN_SEC);
  const longWeight = sumWeights(hops.filter((hop) => !short.includes(hop)).flat());
  const longTime = travelTime - short.length * HOP_MIN_SEC;
  const canStretch = longWeight > 0 && longTime > 0;
  const rates = new Map();
  for (const hop of hops) {
    const stretch = canStretch && short.includes(hop);
    const rate = stretch ? HOP_MIN_SEC / sumWeights(hop) : canStretch ? longTime / longWeight : evenRate;
    hop.forEach((leg) => rates.set(leg, rate));
  }
  // Time beyond the limit for flights goes to the travel on the ground, or else to the stays. With only
  // flights to show, they keep it: the marker would stand still for most of the video.
  const secondsOf = (list) => list.reduce((sum, l) => sum + (l.gapWeight + l.weight) * rates.get(l), 0);
  const travelled = [...rates.keys()];
  const ground = travelled.filter((l) => l.vehicle !== 'plane');
  if (ground.length || chosen.some((v) => aroundOf(v).length)) {
    let freed = 0;
    for (const leg of travelled) {
      const excess = leg.vehicle === 'plane' ? leg.weight * rates.get(leg) - FLIGHT_MAX_SEC : 0;
      if (excess <= 0) continue;
      freed += excess + (leg.gapWeight * rates.get(leg) * excess) / (excess + FLIGHT_MAX_SEC);
      rates.set(leg, FLIGHT_MAX_SEC / leg.weight);
    }
    const onGround = secondsOf(ground);
    if (onGround > 0) ground.forEach((leg) => rates.set(leg, rates.get(leg) * (1 + freed / onGround)));
    else chosen.forEach((v) => (v.sec += freed / chosen.length));
  }

  let t = tStart;
  let meters = 0;
  let ms = null;
  let vehicle = legs[0].vehicle;
  // Colour group: a whole outing, there and back. A single outing is split by destination instead,
  // and without stays every leg is its own.
  const byOuting = numberOutings(legs, home, new Set(chosen.map((v) => v.arrival))) > 1;
  let group = 0;
  function addNode(p, time, m, stay) {
    const pos = project(p.lat, p.lng);
    const last = nodes[nodes.length - 1];
    if (last) pos.x += Math.round(last.x - pos.x);
    if (Number.isFinite(time)) ms = ms === null ? time : Math.max(ms, time);
    nodes.push({ ...pos, ms, m, t, stay, vehicle, group });
  }
  function addLeg(leg, rate, stay) {
    vehicle = leg.vehicle;
    if (byOuting) group = leg.outing;
    t += leg.gapWeight * rate;
    const from = t;
    leg.path.forEach((p, i) => {
      const f = leg.fractions[i];
      t = from + leg.weight * rate * f;
      addNode(p, lerp(leg.startMs, leg.endMs, f), meters + leg.meters * f, stay);
    });
    meters += leg.meters;
    moves.push({ meters: leg.meters, from, to: t });
  }

  for (let i = 0; i < legs.length; i += 1) {
    addLeg(legs[i], rates.get(legs[i]));
    const visit = chosen.find((v) => v.arrival === i);
    if (!visit) {
      if (!chosen.length) group += 1;
      continue;
    }
    // Rest on arrival while the camera moves in, then replay the movement around the destination.
    const stay = { from: t, to: t + visit.sec };
    const arrivedAt = legs[i].path[legs[i].path.length - 1];
    const around = aroundOf(visit);
    addNode(arrivedAt, visit.arrivedMs, meters, stay);
    if (around.length) {
      t += ARRIVAL_SEC;
      addNode(arrivedAt, visit.arrivedMs, meters, stay);
      const rate = (visit.sec - ARRIVAL_SEC) / sumWeights(around);
      around.forEach((leg) => addLeg(leg, rate, stay));
    }
    t = stay.to;
    const { path } = legs[visit.last];
    addNode(path[path.length - 1], visit.leftMs, meters, stay);
    stays.push(stay);
    // The way back keeps the colour of the last destination.
    if (stays.length < chosen.length) group += 1;
    i = visit.last;
  }
  const start = legs[0].path[0];
  const farthestMeters = legs.reduce(
    (max, { waypoints }) => waypoints.reduce((m, p) => Math.max(m, haversineMeters(start, p)), max),
    0
  );
  return { nodes, moves, stays, meters, newPlaces: newPlaces.length, farthestMeters };
}

/** Seconds a video of this trip takes: the more there is to see, the longer. `pace` 1 is normal, 2 twice as fast. */
export function journeyDuration(trip, pace = 1) {
  const { newPlaces } = layOutTrack(trip, 0, 30);
  return Math.round(clamp(8 + 2.5 * newPlaces + 0.1 * trip.legs.length, 10, 45) / pace);
}

/**
 * Turns a trip into a pure, time-addressable animation: `frameAt(seconds)` returns everything the
 * renderer needs, so the preview and the exported file match at any frame rate.
 * `width` and `height` are logical pixels. `overviewArea` overrides where the whole route must fit.
 */
export function buildJourney(trip, { durationSec, width, height, overviewArea }) {
  const introHold = Math.min(1.2, durationSec * 0.06);
  const zoomSec = Math.min(1, durationSec * 0.06);
  const outroHold = Math.min(2, durationSec * 0.08);
  const tStart = introHold + zoomSec;
  const tEnd = durationSec - outroHold - zoomSec;
  const trailSec = clamp(durationSec * 0.06, 1.2, 3.2);
  const { nodes: raw, moves, stays, meters, newPlaces, farthestMeters } = layOutTrack(trip, tStart, tEnd);
  if (!raw.length) throw new Error('Tidak ada data perjalanan untuk di-export.');

  // Drop movement too small to see at this trip's scale (5 m for a stroll, 2 km for a year).
  const box = bounds(raw);
  const minStep = clamp(
    Math.hypot(box.maxX - box.minX, box.maxY - box.minY) * 0.0007,
    5 / EARTH_CIRCUMFERENCE_M,
    2000 / EARTH_CIRCUMFERENCE_M
  );
  const nodes = [];
  raw.forEach((n, i) => {
    const last = nodes[nodes.length - 1];
    // Stays are seen from closer by, and their edges must not drift.
    const isEdge = n.stay !== last?.stay || n.stay !== raw[i + 1]?.stay;
    const step = n.stay ? Math.min(minStep, STAY_STEP_M / EARTH_CIRCUMFERENCE_M) : minStep;
    if (!last || isEdge || i === raw.length - 1 || Math.hypot(n.x - last.x, n.y - last.y) >= step) {
      nodes.push(n);
    }
  });

  const positionAt = (t) => {
    const i = lastIndexAt(nodes, t);
    const a = nodes[i];
    const b = nodes[i + 1];
    if (!b || t <= a.t) return a;
    const f = (t - a.t) / (b.t - a.t);
    return {
      x: lerp(a.x, b.x, f),
      y: lerp(a.y, b.y, f),
      ms: a.ms === null ? b.ms : lerp(a.ms, b.ms, f),
      m: lerp(a.m, b.m, f),
      t,
      vehicle: b.vehicle,
      group: b.group,
    };
  };

  // Areas of the frame that stay clear of the text, which sits at the bottom.
  const tall = height > width * 1.2;
  const safeOverview = overviewArea || (tall
    ? { top: 50, bottom: height - 200, side: 30 }
    : { top: 40, bottom: height - 145, side: 36 });
  const safeJourney = tall
    ? { top: 110, bottom: height - 200, side: 56 }
    : { top: 95, bottom: height - 160, side: 60 };

  const fit = (b, safe, maxZoom) => {
    const spanX = Math.max(1e-9, b.maxX - b.minX);
    const spanY = Math.max(1e-9, b.maxY - b.minY);
    const zoom = Math.log2(
      Math.min((width - safe.side * 2) / spanX, (safe.bottom - safe.top) / spanY) / TILE
    );
    // The map cannot be shorter than the frame, otherwise the poles would show.
    return clamp(zoom, Math.log2(height / TILE) + 0.05, maxZoom);
  };
  // The focus point sits in the middle of the safe area; the camera needs the screen centre.
  const toCamera = (x, y, zoom, safe) => ({
    x,
    y: y + (height / 2 - (safe.top + safe.bottom) / 2) / (TILE * 2 ** zoom),
    zoom,
  });

  const overviewBox = bounds(nodes);
  const overviewZoom = fit(overviewBox, safeOverview, 14);
  const overview = toCamera(
    (overviewBox.minX + overviewBox.maxX) / 2,
    (overviewBox.minY + overviewBox.maxY) / 2,
    overviewZoom,
    safeOverview
  );

  // Camera path, computed ahead so it can look forward and never jitters between short legs.
  const count = Math.max(2, Math.ceil((tEnd - tStart) * GRID_FPS) + 1);
  const grid = Array.from({ length: count }, (_, i) =>
    positionAt(tStart + ((tEnd - tStart) * i) / (count - 1))
  );
  const around = (list, i, radius) => list.slice(Math.max(0, i - radius), i + radius + 1);
  // During a stay the camera ignores the trips before and after it, so it can move right in.
  for (const stay of stays) stay.box = bounds(nodes.filter((n) => n.stay === stay));
  const stayAt = grid.map((_, i) => {
    const time = tStart + ((tEnd - tStart) * i) / (count - 1);
    return stays.find((stay) => time >= stay.from && time < stay.to);
  });
  const boxes = grid.map((_, i) => {
    const radius = Math.round(GRID_FPS * 1.2);
    if (!stayAt[i]) return bounds(around(grid, i, radius));
    return bounds(around(grid, i, radius).filter((_p, k) => stayAt[Math.max(0, i - radius) + k] === stayAt[i]));
  });
  const rawZoom = boxes.map((b, i) => {
    const stay = stayAt[i];
    if (!stay) return fit(b, safeJourney, Math.min(14.5, overviewZoom + 4.5));
    const whole = fit(stay.box, safeJourney, Math.min(14.5, overviewZoom + 8));
    return fit(b, safeJourney, Math.min(14.5, overviewZoom + 8, whole + STAY_CLOSER));
  });
  // Hold the widest zoom needed within 1.2 s, then ease between holds.
  const held = rawZoom.map((zoom, i) =>
    stayAt[i] ? zoom : Math.min(...around(rawZoom, i, Math.round(GRID_FPS * 1.2)))
  );
  const smoothRadius = Math.round(GRID_FPS * 0.35);
  const xs = smooth(boxes.map((b) => (b.minX + b.maxX) / 2), smoothRadius);
  const ys = smooth(boxes.map((b) => (b.minY + b.maxY) / 2), smoothRadius);
  // The camera glides and the zoom keeps the marker in view. Following a marker that darts back and
  // forth would shake the picture.
  const inView = held.map((zoom, i) => {
    const [dx, dy] = [xs[i] - grid[i].x, ys[i] - grid[i].y].map((d) => (2 * Math.abs(d)) / DOT_REACH);
    return fit({ minX: 0, maxX: dx, minY: 0, maxY: dy }, safeJourney, zoom);
  });
  const zooms = smooth(
    inView.map((_, i) => Math.min(...around(inView, i, Math.round(GRID_FPS * 0.2)))),
    smoothRadius
  );
  const path = grid.map((dot, i) => {
    const world = TILE * 2 ** zooms[i];
    const halfX = (width / 2 - safeJourney.side) / world;
    const halfY = (safeJourney.bottom - safeJourney.top) / 2 / world;
    // Smoothing the zoom can still let the marker slip out for a moment.
    return toCamera(
      clamp(xs[i], dot.x - halfX, dot.x + halfX),
      clamp(ys[i], dot.y - halfY, dot.y + halfY),
      zooms[i],
      safeJourney
    );
  });

  // Icon per grid frame. Hundreds of short legs would make it flicker, so it changes at most twice a
  // second, to whatever is used most in the moments that follow.
  const markers = [];
  grid.forEach((_, i) => {
    const prev = markers[i - 1];
    const [from, to] = [grid[Math.max(0, i - 4)], grid[Math.min(count - 1, i + 4)]];
    const moving = Math.hypot(to.x - from.x, to.y - from.y) > 1e-7;
    const heading = moving ? Math.atan2(to.x - from.x, from.y - to.y) : prev?.heading ?? 0;
    if (prev && i - prev.since < GRID_FPS / 2) {
      markers.push({ ...prev, heading });
      return;
    }
    const uses = {};
    for (const p of grid.slice(Math.max(0, i - 4), i + 12)) uses[p.vehicle] = (uses[p.vehicle] || 0) + 1;
    const vehicle = Object.keys(uses).sort((a, b) => uses[b] - uses[a])[0];
    markers.push({ vehicle, heading, since: vehicle === prev?.vehicle ? prev.since : i });
  });

  const mix = (a, b, u) => {
    const zoom = lerp(a.zoom, b.zoom, u);
    const sa = 2 ** -a.zoom;
    const sb = 2 ** -b.zoom;
    // Pan in proportion to scale so the zoom heads straight for its target.
    const f = Math.abs(sb - sa) > 1e-12 ? (2 ** -zoom - sa) / (sb - sa) : u;
    return { x: lerp(a.x, b.x, f), y: lerp(a.y, b.y, f), zoom };
  };

  const cameraAt = (t) => {
    if (t <= tStart) {
      return mix(overview, path[0], easeInOut(clamp((t - introHold) / zoomSec, 0, 1)));
    }
    if (t >= tEnd) {
      return mix(path[count - 1], overview, easeInOut(clamp((t - tEnd) / zoomSec, 0, 1)));
    }
    const g = ((t - tStart) / (tEnd - tStart)) * (count - 1);
    const i = Math.min(count - 2, Math.floor(g));
    const [a, b] = [path[i], path[i + 1]];
    return {
      x: lerp(a.x, b.x, g - i),
      y: lerp(a.y, b.y, g - i),
      zoom: lerp(a.zoom, b.zoom, g - i),
    };
  };

  return {
    durationSec,
    introHold,
    zoomSec,
    tStart,
    tEnd,
    trailSec,
    totalMeters: meters,
    newPlaces,
    farthestMeters,
    longestMeters: Math.max(...moves.map((mv) => mv.meters)),
    startMs: raw[0].ms,
    endMs: raw[raw.length - 1].ms,
    nodes,
    // Longest moves, used to place sound effects.
    longMoves: moves
      .filter((mv) => mv.meters > 150000)
      .sort((a, b) => b.meters - a.meters)
      .slice(0, 12),
    stays,
    /** Where each stay is, for looking up its name. */
    destinations: stays.map((stay) => {
      const { x, y, group } = positionAt(stay.from);
      return { lng: x * 360 - 180, lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI, group };
    }),
    frameAt(t) {
      const travelT = clamp(t, tStart, tEnd);
      const dot = positionAt(travelT);
      const trailFrom = Math.max(tStart, travelT - trailSec);
      const trail = [];
      if (t > tStart) {
        trail.push({ ...positionAt(trailFrom), t: trailFrom });
        for (let i = lastIndexAt(nodes, trailFrom) + 1; i < nodes.length && nodes[i].t < travelT; i += 1) {
          trail.push(nodes[i]);
        }
        trail.push({ ...dot, t: travelT });
      }
      return {
        camera: cameraAt(t),
        dot,
        marker: markers[Math.round(((travelT - tStart) / (tEnd - tStart)) * (count - 1))],
        trail,
        // 1 on the opening and closing frames, 0 while travelling.
        overviewAlpha:
          t < tStart
            ? 1 - clamp((t - introHold) / zoomSec, 0, 1)
            : clamp((t - tEnd) / zoomSec, 0, 1),
        progress: (travelT - tStart) / (tEnd - tStart),
      };
    },
  };
}

/** The story that was picked, "Jalan-Jalan 2026" for recaps and imported files, or the trip's own name. */
export function defaultJourneyTitle(trip) {
  if (trip?.storyTitle) return trip.storyTitle;
  let first = Infinity;
  let last = -Infinity;
  for (const leg of trip?.legs || []) {
    for (const time of [Date.parse(leg.startTime), Date.parse(leg.endTime)]) {
      if (time < first) first = time;
      if (time > last) last = time;
    }
  }
  // An imported trip is named after its file, usually just "Timeline".
  if (last - first > 60 * DAY_MS || (trip?.licenseKey && last > first)) {
    const [y0, y1] = [new Date(first).getFullYear(), new Date(last).getFullYear()];
    return `Jalan-Jalan ${y0 === y1 ? y0 : `${y0}–${y1}`}`;
  }
  const name = trip?.name || trip?.title || '';
  // Unnamed trips are called after their coordinates, which may be somebody's home.
  return name && !/-?\d+\.\d{3}/.test(name) ? name : 'Jalan-Jalanku';
}
