/**
 * Flighty-quality Canvas2D vector vehicle markers and inline SVG icons
 * for all 9 supported transport modes.
 * Canvas icons face North (-Y) at headingDeg = 0 and rotate clockwise.
 */

export const DEFAULT_VEHICLE_COLORS = {
  plane: '#38BDF8',
  train: '#34D399',
  subway: '#A78BFA',
  bus: '#FBBF24',
  car: '#60A5FA',
  motorcycle: '#FB923C',
  ferry: '#2DD4BF',
  bicycle: '#A3E635',
  walk: '#F472B6',
};

function hexToRgba(hex, alpha) {
  if (!hex || typeof hex !== 'string') return `rgba(56, 189, 248, ${alpha})`;
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  return `rgba(56, 189, 248, ${alpha})`;
}

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawPlane(ctx, accent) {
  // Subtle wing-engine pods
  ctx.fillStyle = '#CBD5E1';
  drawRoundedRectPath(ctx, -6.4, -3.5, 2.0, 4.0, 0.9);
  ctx.fill();
  drawRoundedRectPath(ctx, 4.4, -3.5, 2.0, 4.0, 0.9);
  ctx.fill();

  // Main swept-wing jetliner silhouette pointing -Y
  ctx.beginPath();
  ctx.moveTo(0, -14.5); // Nose tip
  ctx.quadraticCurveTo(2.1, -11.5, 2.2, -5.0);
  ctx.lineTo(14.0, 2.2); // Starboard wingtip leading edge
  ctx.lineTo(14.0, 4.6); // Starboard wingtip trailing edge
  ctx.lineTo(2.1, 1.4);
  ctx.lineTo(1.6, 8.2);
  ctx.lineTo(6.0, 11.4); // Starboard horizontal stabilizer
  ctx.lineTo(6.0, 13.1);
  ctx.lineTo(1.2, 11.6);
  ctx.lineTo(0, 13.8); // Tail cone
  ctx.lineTo(-1.2, 11.6);
  ctx.lineTo(-6.0, 13.1); // Port horizontal stabilizer
  ctx.lineTo(-6.0, 11.4);
  ctx.lineTo(-1.6, 8.2);
  ctx.lineTo(-2.1, 1.4);
  ctx.lineTo(-14.0, 4.6); // Port wingtip trailing edge
  ctx.lineTo(-14.0, 2.2); // Port wingtip leading edge
  ctx.lineTo(-2.2, -5.0);
  ctx.quadraticCurveTo(-2.1, -11.5, 0, -14.5);
  ctx.closePath();

  const grad = ctx.createLinearGradient(0, -14, 0, 14);
  grad.addColorStop(0, '#FFFFFF');
  grad.addColorStop(0.55, '#E2E8F0');
  grad.addColorStop(1, '#94A3B8');
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.lineWidth = 0.85;
  ctx.strokeStyle = accent;
  ctx.stroke();

  // Cockpit visor
  ctx.beginPath();
  ctx.moveTo(0, -11.8);
  ctx.quadraticCurveTo(1.3, -10.5, 1.2, -9.2);
  ctx.lineTo(-1.2, -9.2);
  ctx.quadraticCurveTo(-1.3, -10.5, 0, -11.8);
  ctx.closePath();
  ctx.fillStyle = '#0F172A';
  ctx.fill();

  // Vertical tail fin highlight
  ctx.beginPath();
  ctx.moveTo(0, 6.5);
  ctx.lineTo(0.7, 13.2);
  ctx.lineTo(-0.7, 13.2);
  ctx.closePath();
  ctx.fillStyle = accent;
  ctx.fill();
}

function drawTrain(ctx, accent) {
  // Aerodynamic Shinkansen-style nose & body
  ctx.beginPath();
  ctx.moveTo(0, -13.5);
  ctx.bezierCurveTo(3.8, -12.0, 4.4, -7.0, 4.4, -2.5);
  ctx.lineTo(4.4, 11.5);
  ctx.quadraticCurveTo(4.4, 13.0, 2.8, 13.0);
  ctx.lineTo(-2.8, 13.0);
  ctx.quadraticCurveTo(-4.4, 13.0, -4.4, 11.5);
  ctx.lineTo(-4.4, -2.5);
  ctx.bezierCurveTo(-4.4, -7.0, -3.8, -12.0, 0, -13.5);
  ctx.closePath();

  ctx.fillStyle = '#F8FAFC';
  ctx.fill();
  ctx.lineWidth = 1.1;
  ctx.strokeStyle = accent;
  ctx.stroke();

  // Accent racing stripe along flanks
  ctx.fillStyle = accent;
  ctx.fillRect(-3.6, -4.5, 1.1, 15.8);
  ctx.fillRect(2.5, -4.5, 1.1, 15.8);

  // Tinted panoramic cab windshield
  ctx.beginPath();
  ctx.moveTo(0, -10.3);
  ctx.quadraticCurveTo(2.7, -9.2, 2.8, -6.2);
  ctx.lineTo(-2.8, -6.2);
  ctx.quadraticCurveTo(-2.7, -9.2, 0, -10.3);
  ctx.closePath();
  ctx.fillStyle = '#0F172A';
  ctx.fill();

  // Roof HVAC/pantograph pod
  drawRoundedRectPath(ctx, -1.7, -1.5, 3.4, 9.5, 1.0);
  ctx.fillStyle = '#CBD5E1';
  ctx.fill();

  // Twin nose headlights
  ctx.fillStyle = '#FEF08A';
  ctx.beginPath();
  ctx.arc(-1.8, -11.1, 0.75, 0, Math.PI * 2);
  ctx.arc(1.8, -11.1, 0.75, 0, Math.PI * 2);
  ctx.fill();
}

function drawSubway(ctx, accent) {
  drawRoundedRectPath(ctx, -4.8, -12.0, 9.6, 24.0, 3.4);
  ctx.fillStyle = '#F1F5F9';
  ctx.fill();
  ctx.lineWidth = 1.25;
  ctx.strokeStyle = accent;
  ctx.stroke();

  // Colored transit band
  ctx.fillStyle = accent;
  ctx.fillRect(-4.6, -5.5, 9.2, 3.0);

  // Front windshield
  drawRoundedRectPath(ctx, -3.3, -10.5, 6.6, 3.8, 1.3);
  ctx.fillStyle = '#0F172A';
  ctx.fill();

  // Roof stripe & twin headlights
  drawRoundedRectPath(ctx, -2.0, -0.5, 4.0, 9.5, 1.2);
  ctx.fillStyle = '#CBD5E1';
  ctx.fill();

  ctx.fillStyle = '#FDE047';
  ctx.beginPath();
  ctx.arc(-2.5, -11.2, 0.8, 0, Math.PI * 2);
  ctx.arc(2.5, -11.2, 0.8, 0, Math.PI * 2);
  ctx.fill();
}

function drawBus(ctx, accent) {
  // Side mirrors
  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(-4.8, -9.2);
  ctx.lineTo(-6.3, -10.0);
  ctx.moveTo(4.8, -9.2);
  ctx.lineTo(6.3, -10.0);
  ctx.stroke();

  // Coach body
  drawRoundedRectPath(ctx, -4.8, -12.2, 9.6, 24.4, 2.8);
  ctx.fillStyle = '#F8FAFC';
  ctx.fill();
  ctx.lineWidth = 1.15;
  ctx.strokeStyle = accent;
  ctx.stroke();

  // Panoramic windshield
  drawRoundedRectPath(ctx, -3.7, -11.2, 7.4, 3.4, 1.2);
  ctx.fillStyle = '#0F172A';
  ctx.fill();

  // Roof AC pods
  drawRoundedRectPath(ctx, -2.5, -5.0, 5.0, 5.4, 1.1);
  ctx.fillStyle = '#CBD5E1';
  ctx.fill();
  drawRoundedRectPath(ctx, -2.5, 2.2, 5.0, 5.4, 1.1);
  ctx.fillStyle = accent;
  ctx.fill();

  // Headlights
  ctx.fillStyle = '#FEF08A';
  ctx.fillRect(-3.6, -12.2, 1.8, 0.9);
  ctx.fillRect(1.8, -12.2, 1.8, 0.9);
}

function drawCar(ctx, accent) {
  // Side mirrors
  ctx.fillStyle = accent;
  ctx.fillRect(-6.0, -4.2, 1.5, 2.0);
  ctx.fillRect(4.5, -4.2, 1.5, 2.0);

  // Sculpted car body
  ctx.beginPath();
  ctx.moveTo(0, -12.0);
  ctx.bezierCurveTo(4.0, -11.8, 4.9, -9.0, 4.9, -4.0);
  ctx.lineTo(4.9, 8.2);
  ctx.quadraticCurveTo(4.9, 11.6, 2.5, 11.8);
  ctx.lineTo(-2.5, 11.8);
  ctx.quadraticCurveTo(-4.9, 11.6, -4.9, 8.2);
  ctx.lineTo(-4.9, -4.0);
  ctx.bezierCurveTo(-4.9, -9.0, -4.0, -11.8, 0, -12.0);
  ctx.closePath();

  ctx.fillStyle = '#F8FAFC';
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = accent;
  ctx.stroke();

  // Front windshield
  ctx.beginPath();
  ctx.moveTo(-3.4, -5.2);
  ctx.quadraticCurveTo(0, -6.5, 3.4, -5.2);
  ctx.lineTo(2.9, -1.6);
  ctx.lineTo(-2.9, -1.6);
  ctx.closePath();
  ctx.fillStyle = '#0F172A';
  ctx.fill();

  // Cabin roof
  drawRoundedRectPath(ctx, -2.8, -1.0, 5.6, 6.2, 1.2);
  ctx.fillStyle = accent;
  ctx.fill();

  // Rear glass
  ctx.beginPath();
  ctx.moveTo(-2.9, 5.8);
  ctx.lineTo(2.9, 5.8);
  ctx.lineTo(3.3, 8.6);
  ctx.quadraticCurveTo(0, 9.4, -3.3, 8.6);
  ctx.closePath();
  ctx.fillStyle = '#0F172A';
  ctx.fill();

  // Headlights
  ctx.fillStyle = '#FEF08A';
  ctx.beginPath();
  ctx.arc(-3.1, -10.5, 0.9, 0, Math.PI * 2);
  ctx.arc(3.1, -10.5, 0.9, 0, Math.PI * 2);
  ctx.fill();
}

function drawMotorcycle(ctx, accent) {
  // Front & rear tires
  ctx.fillStyle = '#0F172A';
  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 0.8;
  drawRoundedRectPath(ctx, -1.4, -12.5, 2.8, 5.5, 1.2);
  ctx.fill();
  ctx.stroke();
  drawRoundedRectPath(ctx, -1.6, 6.8, 3.2, 5.6, 1.3);
  ctx.fill();
  ctx.stroke();

  // Handlebars
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2.0;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-6.2, -5.5);
  ctx.quadraticCurveTo(0, -7.2, 6.2, -5.5);
  ctx.stroke();

  // Fairing & tank body
  ctx.beginPath();
  ctx.moveTo(0, -8.8);
  ctx.quadraticCurveTo(3.4, -6.5, 2.6, 0.0);
  ctx.lineTo(1.8, 7.6);
  ctx.lineTo(-1.8, 7.6);
  ctx.lineTo(-2.6, 0.0);
  ctx.quadraticCurveTo(-3.4, -6.5, 0, -8.8);
  ctx.closePath();
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 0.9;
  ctx.stroke();

  // Rider helmet / headlight
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(0, -1.2, 2.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#FEF08A';
  ctx.beginPath();
  ctx.arc(0, -9.2, 1.0, 0, Math.PI * 2);
  ctx.fill();
}

function drawFerry(ctx, accent) {
  // Subtle stern wake lines
  ctx.strokeStyle = hexToRgba(accent, 0.55);
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(-3.2, 11.2);
  ctx.lineTo(-4.8, 14.5);
  ctx.moveTo(3.2, 11.2);
  ctx.lineTo(4.8, 14.5);
  ctx.stroke();

  // Hull
  ctx.beginPath();
  ctx.moveTo(0, -13.5);
  ctx.quadraticCurveTo(5.2, -7.5, 5.2, 0.5);
  ctx.lineTo(4.6, 10.8);
  ctx.lineTo(1.8, 10.8);
  ctx.lineTo(1.2, 9.2);
  ctx.lineTo(-1.2, 9.2);
  ctx.lineTo(-1.8, 10.8);
  ctx.lineTo(-4.6, 10.8);
  ctx.lineTo(-5.2, 0.5);
  ctx.quadraticCurveTo(-5.2, -7.5, 0, -13.5);
  ctx.closePath();

  ctx.fillStyle = '#F8FAFC';
  ctx.fill();
  ctx.lineWidth = 1.15;
  ctx.strokeStyle = accent;
  ctx.stroke();

  // Upper deck & bridge
  drawRoundedRectPath(ctx, -3.2, -5.5, 6.4, 12.2, 1.8);
  ctx.fillStyle = accent;
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(-2.7, -5.0);
  ctx.quadraticCurveTo(0, -7.2, 2.7, -5.0);
  ctx.lineTo(2.7, -3.2);
  ctx.lineTo(-2.7, -3.2);
  ctx.closePath();
  ctx.fillStyle = '#0F172A';
  ctx.fill();
}

function drawBicycle(ctx, accent) {
  // Slender front and rear wheels
  ctx.fillStyle = '#0F172A';
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.2;
  drawRoundedRectPath(ctx, -1.0, -12.0, 2.0, 5.8, 0.9);
  ctx.fill();
  ctx.stroke();
  drawRoundedRectPath(ctx, -1.0, 6.2, 2.0, 5.8, 0.9);
  ctx.fill();
  ctx.stroke();

  // Frame spine
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, -8.5);
  ctx.lineTo(0, 8.5);
  ctx.stroke();

  // Handlebars
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(-5.8, -5.4);
  ctx.quadraticCurveTo(0, -7.0, 5.8, -5.4);
  ctx.stroke();

  // Saddle
  drawRoundedRectPath(ctx, -1.6, 1.5, 3.2, 4.0, 1.2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
}

function drawWalk(ctx, accent) {
  // Directional navigation arrow badge with walker silhouette
  ctx.beginPath();
  ctx.moveTo(0, -12.5);
  ctx.lineTo(8.5, 7.5);
  ctx.lineTo(0, 4.0);
  ctx.lineTo(-8.5, 7.5);
  ctx.closePath();

  ctx.fillStyle = accent;
  ctx.fill();
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = '#FFFFFF';
  ctx.stroke();

  // Inner bright core dot
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(0, -1.0, 2.3, 0, Math.PI * 2);
  ctx.fill();
}

const CANVAS_DRAWERS = {
  plane: drawPlane,
  train: drawTrain,
  subway: drawSubway,
  bus: drawBus,
  car: drawCar,
  motorcycle: drawMotorcycle,
  ferry: drawFerry,
  bicycle: drawBicycle,
  walk: drawWalk,
};

/**
 * Renders a crisp, rotated Flighty-quality vehicle icon on Canvas2D at (x, y).
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} vehicle - One of VehicleType
 * @param {number} x
 * @param {number} y
 * @param {number} headingDeg - Clockwise from North (0 = up)
 * @param {object} options
 */
export function drawVehicleMarker(
  ctx,
  vehicle = 'plane',
  x = 0,
  y = 0,
  headingDeg = 0,
  options = {}
) {
  if (!ctx) return;

  const {
    scale = 1,
    color = DEFAULT_VEHICLE_COLORS[vehicle] || DEFAULT_VEHICLE_COLORS.plane,
    isHovered = false,
    isPlaying = false,
    pulsePhase,
  } = options || {};

  const effectiveScale = Math.max(0.5, scale) * (isHovered ? 1.14 : 1);
  const headingRad = ((Number.isFinite(headingDeg) ? headingDeg : 0) * Math.PI) / 180;

  ctx.save();
  ctx.translate(x, y);

  // Subtle radar halo + pulse ring (unrotated)
  const haloRadius = 19 * effectiveScale;
  const haloGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, haloRadius);
  haloGrad.addColorStop(0, hexToRgba(color, isHovered ? 0.38 : 0.25));
  haloGrad.addColorStop(0.65, hexToRgba(color, 0.08));
  haloGrad.addColorStop(1, hexToRgba(color, 0));
  ctx.fillStyle = haloGrad;
  ctx.beginPath();
  ctx.arc(0, 0, haloRadius, 0, Math.PI * 2);
  ctx.fill();

  if (isPlaying || isHovered) {
    const phase =
      typeof pulsePhase === 'number' && Number.isFinite(pulsePhase)
        ? ((pulsePhase % 1) + 1) % 1
        : (Date.now() % 1800) / 1800;
    const pulseR = (13 + phase * 14) * effectiveScale;
    const pulseAlpha = (1 - phase) * (isHovered ? 0.65 : 0.45);
    ctx.strokeStyle = hexToRgba(color, pulseAlpha);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, pulseR, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Subtle dark cockpit disc for contrast over busy routes/tiles
  ctx.fillStyle = 'rgba(7, 11, 20, 0.72)';
  ctx.strokeStyle = hexToRgba(color, isHovered ? 0.9 : 0.55);
  ctx.lineWidth = isHovered ? 1.6 : 1.1;
  ctx.beginPath();
  ctx.arc(0, 0, 14.5 * effectiveScale, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Rotated vehicle vector
  ctx.rotate(headingRad);
  ctx.scale(effectiveScale, effectiveScale);

  ctx.shadowColor = 'rgba(0, 0, 0, 0.78)';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 2;

  const drawer = CANVAS_DRAWERS[vehicle] || CANVAS_DRAWERS.plane;
  drawer(ctx, color);

  ctx.restore();
}

const SVG_PATHS = {
  plane: `<path fill="currentColor" d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5Z"/>`,
  train: `<path fill="currentColor" d="M12 2c-4.4 0-7 1.4-7 5.5V16a3 3 0 0 0 3 3l-1.8 2h2.4l1.4-1.5h4l1.4 1.5h2.4L16 19a3 3 0 0 0 3-3V7.5C19 3.4 16.4 2 12 2Zm-4.5 6h9v4h-9V8Zm1.2 8.5a1.2 1.2 0 1 1 0-2.4 1.2 1.2 0 0 1 0 2.4Zm6.6 0a1.2 1.2 0 1 1 0-2.4 1.2 1.2 0 0 1 0 2.4Z"/>`,
  subway: `<path fill="currentColor" d="M7 3h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3l1.5 2H16l-1.2-1.5H9.2L8 21H5.5L7 19a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Zm-.5 4v5h11V7h-11Zm2 9.5a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4Zm7 0a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4Z"/>`,
  bus: `<path fill="currentColor" d="M6 3h12a3 3 0 0 1 3 3v10a2 2 0 0 1-2 2v2a1 1 0 0 1-2 0v-2H7v2a1 1 0 0 1-2 0v-2a2 2 0 0 1-2-2V6a3 3 0 0 1 3-3Zm-.5 4v5h13V7h-13Zm2 8.5a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4Zm9 0a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4Z"/>`,
  car: `<path fill="currentColor" d="M5.5 11 7.2 6.2A2 2 0 0 1 9.1 5h5.8a2 2 0 0 1 1.9 1.2L18.5 11H20a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-1v1.5a1 1 0 0 1-2 0V18H7v1.5a1 1 0 0 1-2 0V18H4a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1h1.5ZM7.6 11h8.8l-1.1-3.5H8.7L7.6 11ZM7 15.5a1.3 1.3 0 1 0 0-2.6 1.3 1.3 0 0 0 0 2.6Zm10 0a1.3 1.3 0 1 0 0-2.6 1.3 1.3 0 0 0 0 2.6Z"/>`,
  motorcycle: `<path fill="currentColor" d="M17.5 10a4 4 0 0 0-1.4.26L14.2 6.5H16a1 1 0 1 0 0-2h-3.2l1.6 3.2-3.8 1.5L9 7H6.5a1 1 0 1 0 0 2h1.4l1.2 2.2A4 4 0 1 0 10.5 15h3a4 4 0 1 0 4-5ZM6.5 16.5a2.2 2.2 0 1 1 0-4.4 2.2 2.2 0 0 1 0 4.4Zm11 0a2.2 2.2 0 1 1 0-4.4 2.2 2.2 0 0 1 0 4.4Z"/>`,
  ferry: `<path fill="currentColor" d="M12 2 7.5 4.2V7H5a1 1 0 0 0-1 1v4.4l-1.6.9 1.4 3.7c.9.5 2 .7 3 .2.9-.5 1.9-.5 2.8 0 .9.5 2 .5 2.9 0 .9-.5 1.9-.5 2.8 0 1 .5 2.1.3 3-.2l1.4-3.7-1.7-.9V8a1 1 0 0 0-1-1h-2.5V4.2L12 2Zm-6 9V9h12v2l-6-2.4L6 11Zm-2 7.8c1.4.8 3 .8 4.4 0 .8-.4 1.6-.4 2.4 0 1.4.8 3 .8 4.4 0 .8-.4 1.6-.4 2.4 0 .7.4 1.5.6 2.4.6v1.8c-1.1 0-2.2-.3-3.2-.8-.5-.3-1.1-.3-1.6 0-1.7 1-3.9 1-5.6 0-.5-.3-1.1-.3-1.6 0-1.7 1-3.9 1-5.6 0-.5-.3-1.1-.3-1.6 0-1 .5-2.1.8-3.2.8v-1.8c.9 0 1.7-.2 2.4-.6Z"/>`,
  bicycle: `<path fill="currentColor" d="M15.5 5.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3ZM5 12a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9Zm0 7a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5Zm14-7a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9Zm0 7a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5Zm-8.2-3 2.7-4.7 1.7 2.2H18v2h-3.6l-1-1.3L11.2 17H5v-2h4.2l1.6-2.8-2.3-2.2 2.6-2.2A2 2 0 0 1 13.7 8l2 2h2.3v2h-3.1l-1.5-1.5-2.6 4.5Z"/>`,
  walk: `<path fill="currentColor" d="M13.5 5.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM9.8 8.9 7 21h2.1l1.8-7 2.1 2v5h2v-6.5l-2.1-2 .6-3A7.3 7.3 0 0 0 19 12v-2a5 5 0 0 1-4.3-2.4l-1-1.6a2 2 0 0 0-1.7-1c-.3 0-.5 0-.8.1L6 7.3V12h2V8.6l1.8-.7Z"/>`,
};

/**
 * Returns an inline SVG string for UI badges, vehicle pills, and telemetry cards.
 */
export function getVehicleSvg(vehicle = 'plane', size = 20, color = 'currentColor') {
  const safeSize = Number.isFinite(Number(size)) ? Number(size) : 20;
  const safeColor = color || 'currentColor';
  const body = SVG_PATHS[vehicle] || SVG_PATHS.plane;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${safeSize}" height="${safeSize}" viewBox="0 0 24 24" style="color:${safeColor};display:inline-block;vertical-align:middle;flex-shrink:0;" aria-hidden="true">${body}</svg>`;
}
