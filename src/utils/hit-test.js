import { Commands } from './path-commands.js';
import { Curve, getComponentOnCubicBezier } from './curves.js';
import { Constants } from '../constants.js';
import { mod, TWO_PI } from './math.js';

const TRANSPARENT_REGEX = /^(?:none|transparent)$/i;
const DEFAULT_PRECISION = 8;
const EPSILON = Number.EPSILON;

function createPoint(x, y) {
  return { x, y };
}

function pointsEqual(a, b, epsilon = EPSILON) {
  return Math.abs(a.x - b.x) <= epsilon && Math.abs(a.y - b.y) <= epsilon;
}

function svgAngle(ux, uy, vx, vy) {
  const dot = ux * vx + uy * vy;
  const len =
    Math.sqrt(ux * ux + uy * uy) * Math.sqrt(vx * vx + vy * vy) || 1e-12;
  let ang = Math.acos(Math.max(-1, Math.min(1, dot / len)));
  if (ux * vy - uy * vx < 0) {
    ang = -ang;
  }
  return ang;
}

function appendArcPoints(prev, anchor, precision, appendPoint) {
  if (!prev) {
    appendPoint(createPoint(anchor.x, anchor.y));
    return;
  }

  let rx = anchor.rx;
  let ry = anchor.ry;

  if (!(rx && ry)) {
    appendPoint(createPoint(anchor.x, anchor.y));
    return;
  }

  const xAxisRotation = ((anchor.xAxisRotation || 0) * Math.PI) / 180;
  const largeArcFlag = anchor.largeArcFlag ? 1 : 0;
  const sweepFlag = anchor.sweepFlag ? 1 : 0;

  rx = Math.abs(rx);
  ry = Math.abs(ry);

  const ax = prev.x;
  const ay = prev.y;
  const x = anchor.x;
  const y = anchor.y;

  const dx2 = (ax - x) / 2;
  const dy2 = (ay - y) / 2;

  const cosRot = Math.cos(xAxisRotation);
  const sinRot = Math.sin(xAxisRotation);

  let x1p = cosRot * dx2 + sinRot * dy2;
  let y1p = -sinRot * dx2 + cosRot * dy2;

  let rxs = rx * rx;
  let rys = ry * ry;

  const cr = (x1p * x1p) / rxs + (y1p * y1p) / rys;

  if (cr > 1) {
    const s = Math.sqrt(cr);
    rx *= s;
    ry *= s;
    rxs = rx * rx;
    rys = ry * ry;
  }

  const dq = rxs * y1p * y1p + rys * x1p * x1p;
  const pq = dq === 0 ? 0 : (rxs * rys - dq) / dq;
  let q = Math.sqrt(Math.max(0, pq));

  if (largeArcFlag === sweepFlag) {
    q = -q;
  }

  const cxp = (q * rx * y1p) / ry;
  const cyp = (-q * ry * x1p) / rx;

  const cx = cosRot * cxp - sinRot * cyp + (ax + x) / 2;
  const cy = sinRot * cxp + cosRot * cyp + (ay + y) / 2;

  const startAngle = svgAngle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  const delta =
    svgAngle(
      (x1p - cxp) / rx,
      (y1p - cyp) / ry,
      (-x1p - cxp) / rx,
      (-y1p - cyp) / ry
    ) % TWO_PI;

  const endAngle = startAngle + delta;
  const clockwise = sweepFlag === 0;

  const raw = endAngle - startAngle;
  const samePoints = Math.abs(raw) < Number.EPSILON;

  let angleDelta = mod(raw, TWO_PI);

  if (angleDelta < Number.EPSILON) {
    angleDelta = samePoints ? 0 : TWO_PI;
  }

  if (clockwise && !samePoints) {
    angleDelta = angleDelta === TWO_PI ? -TWO_PI : angleDelta - TWO_PI;
  }

  const steps = Math.max(Constants.Resolution, Math.max(precision * 2, 1));

  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const angle = startAngle + t * angleDelta;

    let px = cx + rx * Math.cos(angle);
    let py = cy + ry * Math.sin(angle);

    if (xAxisRotation !== 0) {
      const tx = px - cx;
      const ty = py - cy;
      const cosR = Math.cos(xAxisRotation);
      const sinR = Math.sin(xAxisRotation);
      px = tx * cosR - ty * sinR + cx;
      py = tx * sinR + ty * cosR + cy;
    }

    appendPoint(createPoint(px, py));
  }
}

function buildPathHitParts(path, precision = DEFAULT_PRECISION) {
  const polygons = [];
  const segments = [];

  const vertices =
    path._renderer &&
    path._renderer.vertices &&
    path._renderer.vertices.length > 0
      ? path._renderer.vertices
      : path.vertices;

  if (!vertices || vertices.length === 0) {
    return { polygons, segments };
  }

  const limit = Math.max(1, Math.floor(precision));

  let currentPolygon = null;
  let firstPoint = null;
  let lastPoint = null;
  let prevVertex = null;

  const closePolygon = (forceClose = false) => {
    if (!currentPolygon) {
      return;
    }

    if (
      forceClose &&
      firstPoint &&
      lastPoint &&
      !pointsEqual(firstPoint, lastPoint)
    ) {
      const closingPoint = createPoint(firstPoint.x, firstPoint.y);
      segments.push({ a: lastPoint, b: closingPoint });
      currentPolygon.push(closingPoint);
      lastPoint = closingPoint;
    }

    if (
      currentPolygon.length >= 3 &&
      firstPoint &&
      lastPoint &&
      pointsEqual(firstPoint, lastPoint)
    ) {
      polygons.push(currentPolygon);
    }

    currentPolygon = null;
    firstPoint = null;
    lastPoint = null;
  };

  const appendPoint = (pt) => {
    if (!lastPoint) {
      lastPoint = pt;
      if (currentPolygon) {
        currentPolygon.push(pt);
      }
      return;
    }

    if (pointsEqual(lastPoint, pt)) {
      return;
    }

    segments.push({ a: lastPoint, b: pt });
    if (currentPolygon) {
      currentPolygon.push(pt);
    }
    lastPoint = pt;
  };

  for (let i = 0; i < vertices.length; i++) {
    const vertex = vertices[i];
    const command = vertex.command || (i === 0 ? Commands.move : Commands.line);

    if (command === Commands.move) {
      closePolygon(false);
      const pt = createPoint(vertex.x, vertex.y);
      currentPolygon = [pt];
      firstPoint = pt;
      lastPoint = pt;
      prevVertex = vertex;
      continue;
    }

    if (!prevVertex) {
      prevVertex = vertices[Math.max(i - 1, 0)];
    }

    if (command === Commands.line) {
      appendPoint(createPoint(vertex.x, vertex.y));
    } else if (command === Commands.curve) {
      // Match getSubdivisions' sampling without constructing Anchors (and
      // their control vectors) that are immediately copied into plain points.
      const right = prevVertex.controls && prevVertex.controls.right;
      const left = vertex.controls && vertex.controls.left;
      let x2 = (right || prevVertex).x;
      let y2 = (right || prevVertex).y;
      let x3 = (left || vertex).x;
      let y3 = (left || vertex).y;
      if (right && prevVertex._relative) {
        x2 += prevVertex.x;
        y2 += prevVertex.y;
      }
      if (left && vertex._relative) {
        x3 += vertex.x;
        y3 += vertex.y;
      }
      if (
        !(Math.abs(prevVertex.x - vertex.x) < 0.001 &&
          Math.abs(prevVertex.y - vertex.y) < 0.001)
      ) {
        const amount = (limit || Curve.RecursionLimit) + 1;
        for (let j = 1; j < amount; j++) {
          const t = j / amount;
          appendPoint(createPoint(
            getComponentOnCubicBezier(t, prevVertex.x, x2, x3, vertex.x),
            getComponentOnCubicBezier(t, prevVertex.y, y2, y3, vertex.y)
          ));
        }
      }
      appendPoint(createPoint(vertex.x, vertex.y));
    } else if (command === Commands.arc) {
      appendArcPoints(prevVertex, vertex, limit, appendPoint);
    } else if (command === Commands.close) {
      closePolygon(true);
      prevVertex = vertex;
      continue;
    } else {
      appendPoint(createPoint(vertex.x, vertex.y));
    }

    prevVertex = vertex;
  }

  if (currentPolygon) {
    const shouldForceClose =
      !!path._closed ||
      !!path.closed ||
      (firstPoint && lastPoint && !pointsEqual(firstPoint, lastPoint));
    closePolygon(shouldForceClose);
  }

  return { polygons, segments };
}

function pointInPolygons(polygons, x, y) {
  let inside = false;

  for (let i = 0; i < polygons.length; i++) {
    const polygon = polygons[i];
    if (!polygon || polygon.length < 3) {
      continue;
    }

    let lastIndex = polygon.length - 1;

    for (let j = 0; j < polygon.length; j++) {
      const v0 = polygon[lastIndex];
      const v1 = polygon[j];

      const intersects =
        v1.y > y !== v0.y > y &&
        x < ((v0.x - v1.x) * (y - v1.y)) / (v0.y - v1.y || 1e-12) + v1.x;

      if (intersects) {
        inside = !inside;
      }

      lastIndex = j;
    }
  }

  return inside;
}

function distanceToSegmentSquared(x, y, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;

  if (Math.abs(dx) < EPSILON && Math.abs(dy) < EPSILON) {
    const ddx = x - a.x;
    const ddy = y - a.y;
    return ddx * ddx + ddy * ddy;
  }

  const t = ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy);
  const clamped = Math.max(0, Math.min(1, t));

  const cx = a.x + clamped * dx;
  const cy = a.y + clamped * dy;

  const ddx = x - cx;
  const ddy = y - cy;
  return ddx * ddx + ddy * ddy;
}

function distanceToSegments(segments, x, y) {
  if (!segments || segments.length === 0) {
    return Infinity;
  }

  let minDistance = Infinity;

  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    const distance = distanceToSegmentSquared(x, y, segment.a, segment.b);
    if (distance < minDistance) {
      minDistance = distance;
    }
  }

  return Math.sqrt(minDistance);
}

/**
 * Tests whether a point falls within the mitered stroke band of closed
 * polygons in the polygons' own coordinate space. A point is inside the band
 * when it is within the polygon expanded by `outerX/outerY` but not within
 * the polygon eroded by `innerX/innerY`. Convex polygons use exact per-edge
 * half-plane tests (sharp mitered joins); concave polygons fall back to a
 * per-segment box band, which is robust around re-entrant corners. The
 * per-axis radii keep the result exact under non-uniform transforms or a
 * stroke resolved apart from them.
 */
function pointInPolygonBand(polygons, x, y, outerX, outerY, innerX, innerY) {
  for (let i = 0; i < polygons.length; i++) {
    const polygon = polygons[i];
    if (!polygon || polygon.length < 3) {
      continue;
    }

    if (isConvexPolygon(polygon)) {
      if (!pointInsideOffsetPolygon(polygon, x, y, outerX, outerY)) {
        continue;
      }
      // The eroded region is excluded strictly: points on its boundary still
      // belong to the stroke band.
      if (
        innerX > 0 &&
        innerY > 0 &&
        pointInsideOffsetPolygon(polygon, x, y, -innerX, -innerY, true)
      ) {
        continue;
      }
      return true;
    }

    // Concave fallback: the outer reach is a per-segment box band, while the
    // interior is the polygon itself, so re-entrant corners cannot erase a
    // stroke that merely passes near another edge.
    if (pointWithinSegmentBox(polygon, x, y, outerX, outerY)) {
      if (
        innerX <= 0 ||
        innerY <= 0 ||
        !pointInPolygons([polygon], x, y)
      ) {
        return true;
      }
    }
  }

  return false;
}

// True when every turn of the polygon has the same winding sign.
function isConvexPolygon(polygon) {
  let sign = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const c = polygon[(i + 2) % polygon.length];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cross > Number.EPSILON) {
      if (sign < 0) return false;
      sign = 1;
    } else if (cross < -Number.EPSILON) {
      if (sign > 0) return false;
      sign = -1;
    }
  }
  return true;
}

// True when the point is within the per-axis (L-infinity / box) band of any
// polygon edge, measured against the supplied per-axis half widths. When
// `strict` is true a point sitting exactly on the band boundary is excluded.
function pointWithinSegmentBox(
  polygon,
  x,
  y,
  radiusX,
  radiusY,
  strict = false
) {
  const last = polygon.length - 1;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length] || polygon[last];

    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    if (lengthSq <= Number.EPSILON) {
      continue;
    }

    let t = ((x - a.x) * dx + (y - a.y) * dy) / lengthSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;

    const closestX = a.x + t * dx;
    const closestY = a.y + t * dy;
    const withinX = strict
      ? Math.abs(x - closestX) < radiusX
      : Math.abs(x - closestX) <= radiusX;
    const withinY = strict
      ? Math.abs(y - closestY) < radiusY
      : Math.abs(y - closestY) <= radiusY;
    if (withinX && withinY) {
      return true;
    }
  }

  return false;
}

// Point-in-polygon against a convex polygon expanded (positive radii) or
// eroded (negative radii) by the given per-axis amounts. Each directed edge
// gives an inward half-plane; the plane boundary is shifted by the edge
// normal's share of the per-axis offset. The interior orientation is learned
// from the polygon's centroid, so winding order does not matter and corners
// stay mitered rather than rounded. Only valid for convex polygons. When
// `strict` is true, points exactly on the shifted boundary are excluded.
function pointInsideOffsetPolygon(
  polygon,
  x,
  y,
  radiusX,
  radiusY,
  strict = false
) {
  let centroidX = 0;
  let centroidY = 0;
  for (let j = 0; j < polygon.length; j++) {
    centroidX += polygon[j].x;
    centroidY += polygon[j].y;
  }
  centroidX /= polygon.length;
  centroidY /= polygon.length;

  // An expanded boundary includes points sitting exactly on it; an eroded
  // boundary excludes them, so strict mode treats zero as outside.
  const threshold = strict ? Number.EPSILON : -Number.EPSILON;

  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];

    const edgeX = b.x - a.x;
    const edgeY = b.y - a.y;
    // A normal to the directed edge.
    const normalX = -edgeY;
    const normalY = edgeX;
    const normalLength = Math.sqrt(normalX * normalX + normalY * normalY);
    if (normalLength <= Number.EPSILON) {
      continue;
    }
    const unitX = normalX / normalLength;
    const unitY = normalY / normalLength;

    // Signed projection along the (un-normalized) normal.
    const pointProjection = (x - a.x) * normalX + (y - a.y) * normalY;
    const centroidProjection =
      (centroidX - a.x) * normalX + (centroidY - a.y) * normalY;

    // Shift the boundary by how much of each per-axis offset this normal
    // picks up. The normal points toward the interior (verified below from the
    // centroid), so a positive radius expands the polygon outward and a
    // negative radius erodes it inward.
    const normalOffset =
      (radiusX * Math.abs(unitX) + radiusY * Math.abs(unitY)) * normalLength;
    const interiorSign = centroidProjection >= 0 ? 1 : -1;

    // Signed distance from the shifted boundary, measured toward the interior.
    if (pointProjection * interiorSign + normalOffset <= threshold) {
      return false;
    }
  }

  return true;
}

function hasVisibleFill(shape, override) {
  if (typeof override === 'boolean') {
    return override;
  }

  const fill = shape.fill;

  if (!fill && fill !== 0) {
    return false;
  }

  if (typeof fill === 'string') {
    return !TRANSPARENT_REGEX.test(fill);
  }

  return true;
}

function hasVisibleStroke(shape, override) {
  const linewidth =
    typeof shape.linewidth === 'number'
      ? shape.linewidth
      : shape._linewidth || 0;

  if (typeof override === 'boolean') {
    return override && linewidth > 0;
  }

  if (!(linewidth > 0)) {
    return false;
  }

  const stroke = shape.stroke;

  if (!stroke && stroke !== 0) {
    return false;
  }

  if (typeof stroke === 'string') {
    return !TRANSPARENT_REGEX.test(stroke);
  }

  return true;
}

function boundsContains(rect, x, y, tolerance = 0) {
  if (!rect) {
    return false;
  }

  const left = rect.left - tolerance;
  const right = rect.right + tolerance;
  const top = rect.top - tolerance;
  const bottom = rect.bottom + tolerance;

  return x >= left && x <= right && y >= top && y <= bottom;
}

export {
  buildPathHitParts,
  pointInPolygons,
  pointInPolygonBand,
  distanceToSegments,
  hasVisibleFill,
  hasVisibleStroke,
  boundsContains,
};
