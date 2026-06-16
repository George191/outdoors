import * as THREE from "/vendor/three.module.js";
import {
  downloadOfflineMapPack,
  getOfflineMapStatus,
  getOfflineEngineProfile,
  getRuntimeProfile,
  getTeamSharingState,
  requestCurrentPosition,
  setTeamLocationSharing,
  startPositionWatch,
  stopPositionWatch,
  syncTeamLocation,
  updateWeatherCacheMetadata
} from "/src/native-bridge.js";

const routeSeed = [
  { lat: 40.0341, lon: 115.604, ele: 1150 },
  { lat: 40.0415, lon: 115.613, ele: 1270 },
  { lat: 40.047, lon: 115.626, ele: 1424 },
  { lat: 40.054, lon: 115.639, ele: 1518 },
  { lat: 40.062, lon: 115.648, ele: 1686 },
  { lat: 40.068, lon: 115.659, ele: 1818 },
  { lat: 40.073, lon: 115.671, ele: 1932 },
  { lat: 40.079, lon: 115.684, ele: 2126 },
  { lat: 40.086, lon: 115.695, ele: 2212 },
  { lat: 40.094, lon: 115.706, ele: 2148 },
  { lat: 40.101, lon: 115.716, ele: 2024 },
  { lat: 40.108, lon: 115.728, ele: 1888 }
];

const members = [
  { name: "你", color: "#fc4c02", progress: 0.42, freshness: "现在", battery: 82 },
  { name: "林澈", color: "#2563eb", progress: 0.38, freshness: "1 分钟", battery: 76 },
  { name: "阿宁", color: "#0f9f6e", progress: 0.48, freshness: "2 分钟", battery: 68 },
  { name: "周野", color: "#f5a524", progress: 0.31, freshness: "5 分钟", battery: 54 }
];

const state = {
  route: buildRoute(routeSeed),
  routeName: "灵山北线",
  weatherSegments: [],
  weatherSource: "local",
  weatherUpdatedAt: null,
  offlinePackIndex: null,
  weatherCacheMetadata: null,
  mapDownloaded: localStorage.getItem("xiangye.offlineMap") === "ready",
  terrainDownloaded: localStorage.getItem("xiangye.terrain") === "ready",
  teamShareEnabled: true,
  lastTeamSyncAt: null,
  lastTeamSyncAttemptAt: 0,
  activeView: "feed",
  selectedSport: "hike",
  lockedSport: null,
  selectedPhotoFile: null,
  checkins: [],
  tracks: [],
  activeTrackTab: "imported",
  posterTemplate: "classic",
  authUser: null,
  recording: false,
  recordPaused: false,
  recordPausedAt: 0,
  recordPausedMs: 0,
  recordStartedAt: 0,
  recordElapsed: 0,
  recordDistance: 0,
  recordTimer: null,
  recordCountdownActive: false,
  cancelHoldTimer: null,
  cancelHoldStartedAt: 0,
  cancelHoldFrame: 0,
  gpsWatchId: null,
  gpsTrail: [],
  gpsLastFix: null,
  gpsSpeedKmh: 0,
  gpsAltitude: null,
  gpsAccuracy: null,
  gpsHeading: null,
  maxAltitude: null,
  gpsRemaining: 0,
  sensorHeartRate: null,
  sensorCadence: null,
  pendingCheckinFix: null,
  sunInfo: null,
  lastActivity: null,
  currentProgress: 0.42,
  alertLeadHours: 3,
  weatherRequestId: 0,
  navMode: "2d",
  navMapPan: { x: 0, y: 0 },
  navMapDrag: null,
  route3dScenes: {},
  videoExporting: false,
  animationFrame: 0,
  weatherMotion: 0
};

const sportProfiles = {
  hike: { label: "徒步", speed: 4.6, averageSpeed: 4.4, teamMode: "稳健穿越" },
  mountaineer: { label: "登山", speed: 3.4, averageSpeed: 3.1, teamMode: "高海拔协同" },
  ride: { label: "骑行", speed: 19, averageSpeed: 18, teamMode: "编队巡航" },
  trailrun: { label: "越野跑", speed: 8.2, averageSpeed: 7.6, teamMode: "快节奏补给" },
  ski: { label: "滑雪", speed: 14, averageSpeed: 12, teamMode: "雪线联动" }
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

const mapCanvas = $("#mapCanvas");
const teamCanvas = $("#teamCanvas");
const elevationCanvas = $("#elevationCanvas");
const navCanvas2d = $("#navCanvas2d");
const navCanvas3d = $("#navCanvas3d");
const summaryCanvas = $("#summaryCanvas");
const route3dCanvas = $("#route3dCanvas");
const mapContext = mapCanvas.getContext("2d");
const teamContext = teamCanvas.getContext("2d");
const elevationContext = elevationCanvas.getContext("2d");
const navContext2d = navCanvas2d.getContext("2d");
const summaryContext = summaryCanvas.getContext("2d");

function toRadians(value) {
  return (value * Math.PI) / 180;
}

function haversine(a, b) {
  const earthRadius = 6371000;
  const dLat = toRadians(b.lat - a.lat);
  const dLon = toRadians(b.lon - a.lon);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * earthRadius * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

function buildRoute(points) {
  let distance = 0;
  let gain = 0;
  const enriched = points.map((point, index) => {
    if (index > 0) {
      const previous = points[index - 1];
      distance += haversine(previous, point);
      gain += Math.max(0, point.ele - previous.ele);
    }
    return { ...point, distance };
  });

  return {
    points: enriched,
    distance,
    gain,
    high: Math.max(...points.map((point) => point.ele)),
    low: Math.min(...points.map((point) => point.ele))
  };
}

function getRouteCenter(route) {
  const sums = route.points.reduce(
    (acc, point) => {
      acc.lat += point.lat;
      acc.lon += point.lon;
      return acc;
    },
    { lat: 0, lon: 0 }
  );

  return {
    lat: sums.lat / route.points.length,
    lon: sums.lon / route.points.length
  };
}

function getRouteBounds(route = state.route) {
  const lats = route.points.map((point) => point.lat);
  const lons = route.points.map((point) => point.lon);
  return {
    minLat: Math.min(...lats),
    maxLat: Math.max(...lats),
    minLon: Math.min(...lons),
    maxLon: Math.max(...lons)
  };
}

function estimateOfflineTileCount(route = state.route) {
  const bounds = getRouteBounds(route);
  const latSpan = Math.max(0.001, bounds.maxLat - bounds.minLat);
  const lonSpan = Math.max(0.001, bounds.maxLon - bounds.minLon);
  const densityFactor = latSpan * 900 + lonSpan * 700;
  return Math.max(48, Math.round(route.distance / 180 + densityFactor * 42));
}

function moveRouteTo(lat, lon) {
  const center = getRouteCenter(state.route);
  const latDelta = lat - center.lat;
  const lonDelta = lon - center.lon;
  const moved = state.route.points.map((point) => ({
    lat: point.lat + latDelta,
    lon: point.lon + lonDelta,
    ele: point.ele
  }));

  state.route = buildRoute(moved);
  state.currentProgress = 0.08;
}

function normalizeRoute(points) {
  const lats = points.map((point) => point.lat);
  const lons = points.map((point) => point.lon);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const latRange = Math.max(0.0001, maxLat - minLat);
  const lonRange = Math.max(0.0001, maxLon - minLon);
  const padding = 78;

  return points.map((point) => ({
    ...point,
    x: padding + ((point.lon - minLon) / lonRange) * (720 - padding * 2),
    y: 900 - padding - ((point.lat - minLat) / latRange) * (900 - padding * 2)
  }));
}

function pointAtProgress(route, progress) {
  const target = route.distance * Math.max(0, Math.min(1, progress));
  const points = route.points;

  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    if (current.distance >= target) {
      const span = current.distance - previous.distance || 1;
      const ratio = (target - previous.distance) / span;
      return {
        lat: previous.lat + (current.lat - previous.lat) * ratio,
        lon: previous.lon + (current.lon - previous.lon) * ratio,
        ele: previous.ele + (current.ele - previous.ele) * ratio,
        distance: target
      };
    }
  }

  return points[points.length - 1];
}

function calculateSlopeSegments(route) {
  return route.points.slice(1).map((point, index) => {
    const previous = route.points[index];
    const distance = Math.max(1, point.distance - previous.distance);
    const elevationDelta = point.ele - previous.ele;
    const grade = (elevationDelta / distance) * 100;
    const absGrade = Math.abs(grade);
    const type = absGrade >= 25 ? "extreme" : absGrade >= 15 ? "hard" : absGrade >= 8 ? "moderate" : "easy";

    return {
      index,
      startMeters: previous.distance,
      endMeters: point.distance,
      distance,
      elevationDelta,
      grade,
      type
    };
  });
}

function getSlopeStats(route) {
  const segments = calculateSlopeSegments(route);
  const steepest = segments.reduce((best, segment) => {
    return Math.abs(segment.grade) > Math.abs(best.grade) ? segment : best;
  }, segments[0] || { grade: 0 });
  const descent = segments.reduce((sum, segment) => sum + Math.min(0, segment.elevationDelta), 0);

  return {
    segments,
    steepestGrade: steepest.grade,
    descent: Math.abs(descent)
  };
}

function formatKm(meters, digits = 1) {
  return (meters / 1000).toFixed(digits);
}

function formatRelativeTime(value) {
  if (!value) return "未同步";
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return "未同步";
  const diffMinutes = Math.max(0, Math.round((Date.now() - timestamp) / 60000));
  if (diffMinutes < 1) return "刚刚";
  if (diffMinutes < 60) return `${diffMinutes} 分钟前`;
  const diffHours = Math.round(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours} 小时前`;
  return `${Math.round(diffHours / 24)} 天前`;
}

function formatClock(totalSeconds) {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = Math.floor(totalSeconds % 60);
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
}

function sportProfile(sport = state.selectedSport) {
  return sportProfiles[sport] || sportProfiles.hike;
}

function sportLabel(sport = state.selectedSport) {
  return sportProfile(sport).label;
}

function sportSpeed(sport = state.selectedSport) {
  return sportProfile(sport).speed;
}

function sportAverageSpeed(sport = state.selectedSport) {
  return sportProfile(sport).averageSpeed;
}

function calculateTrailSpeedKmh(currentFix) {
  if (!currentFix || state.gpsTrail.length === 0) return 0;
  const previous = state.gpsTrail[state.gpsTrail.length - 1];
  const elapsedSeconds = Math.max(0.001, (currentFix.time - previous.time) / 1000);
  const distanceMeters = haversine(previous, currentFix);
  const speedKmh = (distanceMeters / elapsedSeconds) * 3.6;
  if (!Number.isFinite(speedKmh)) return 0;
  return Math.min(60, Math.max(0, speedKmh));
}

function calculateBearing(a, b) {
  if (!a || !b) return null;
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const deltaLon = toRadians(b.lon - a.lon);
  const y = Math.sin(deltaLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLon);
  const bearing = (Math.atan2(y, x) * 180) / Math.PI;
  return (bearing + 360) % 360;
}

function getCurrentHeading() {
  if (Number.isFinite(state.gpsHeading)) return state.gpsHeading;
  if (state.gpsTrail.length >= 2) {
    const previous = state.gpsTrail[state.gpsTrail.length - 2];
    const current = state.gpsTrail[state.gpsTrail.length - 1];
    const bearing = calculateBearing(previous, current);
    if (Number.isFinite(bearing)) return bearing;
  }
  const routeIndex = Math.min(state.route.points.length - 2, Math.max(0, Math.floor(state.currentProgress * (state.route.points.length - 1))));
  return calculateBearing(state.route.points[routeIndex], state.route.points[routeIndex + 1]);
}

function setText(selector, value) {
  const element = $(selector);
  if (element) element.textContent = value;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 800);
}

function safeFilename(value) {
  return String(value || "activity").replace(/[\\/:*?"<>|]+/g, "-").slice(0, 48);
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function createId(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

const dbState = {
  promise: null
};

function openDatabase() {
  if (dbState.promise) return dbState.promise;
  dbState.promise = new Promise((resolve, reject) => {
    const request = indexedDB.open("xiangye-local-data", 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("tracks")) db.createObjectStore("tracks", { keyPath: "id" });
      if (!db.objectStoreNames.contains("checkins")) db.createObjectStore("checkins", { keyPath: "id" });
      if (!db.objectStoreNames.contains("auth")) db.createObjectStore("auth", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbState.promise;
}

async function idbPut(storeName, value) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve(value);
    tx.onerror = () => reject(tx.error);
  });
}

async function idbGetAll(storeName) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const request = tx.objectStore(storeName).getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

function downloadCanvasPng(canvas, filename) {
  canvas.toBlob((blob) => {
    if (!blob) {
      showToast("导出图片失败");
      return;
    }
    downloadBlob(blob, filename);
    showToast("海报已导出");
  }, "image/png");
}

function isFiniteNumber(value) {
  return Number.isFinite(Number(value));
}

function pointFromPosition(position) {
  const coords = position.coords;
  const hasAltitude = isFiniteNumber(coords.altitude);
  return {
    lat: coords.latitude,
    lon: coords.longitude,
    ele: hasAltitude ? Number(coords.altitude) : 0,
    hasAltitude,
    accuracy: isFiniteNumber(coords.accuracy) ? Number(coords.accuracy) : null,
    speed: isFiniteNumber(coords.speed) ? Math.max(0, Number(coords.speed) * 3.6) : null,
    heading: isFiniteNumber(coords.heading) ? Number(coords.heading) : null,
    time: position.timestamp || Date.now()
  };
}

function pointFromFix(fix) {
  if (!fix) return null;
  return {
    lat: fix.lat,
    lon: fix.lon,
    ele: fix.hasAltitude ? fix.ele : state.route.low,
    distance: 0
  };
}

function buildGpsRoute() {
  if (state.gpsTrail.length < 2) return null;
  return buildRoute(
    state.gpsTrail.map((point) => ({
      lat: point.lat,
      lon: point.lon,
      ele: point.hasAltitude ? point.ele : 0,
      hasAltitude: point.hasAltitude,
      time: point.time,
      accuracy: point.accuracy,
      speed: point.speed
    }))
  );
}

function getRouteActivity() {
  return {
    routeName: state.routeName,
    sport: state.lockedSport || state.selectedSport,
    elapsed: Math.max(1, state.recordElapsed),
    distance: state.route.distance,
    progress: state.currentProgress,
    gain: state.route.gain,
    high: state.route.high,
    low: state.route.low,
    startedAt: state.recordStartedAt || Date.now(),
    endedAt: Date.now(),
    points: state.route.points
  };
}

function nearestRoutePosition(point) {
  if (!point) return { point: state.route.points[0], progress: 0, remaining: state.route.distance, offRouteMeters: 0 };
  let best = state.route.points[0];
  let bestDistance = Infinity;

  state.route.points.forEach((routePoint) => {
    const distance = haversine(point, routePoint);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = routePoint;
    }
  });

  return {
    point: best,
    progress: state.route.distance ? best.distance / state.route.distance : 0,
    remaining: Math.max(0, state.route.distance - best.distance),
    offRouteMeters: bestDistance
  };
}

function getActivitySnapshot() {
  const gpsRoute = buildGpsRoute();
  if (gpsRoute) {
    return {
      routeName: state.routeName,
      sport: state.lockedSport || state.selectedSport,
      elapsed: Math.max(1, state.recordElapsed),
      distance: gpsRoute.distance,
      progress: state.currentProgress,
      gain: gpsRoute.gain,
      high: gpsRoute.high,
      low: gpsRoute.low,
      startedAt: state.recordStartedAt || Date.now(),
      endedAt: Date.now(),
      points: gpsRoute.points,
      source: "gps"
    };
  }

  const elapsed = Math.max(1, state.recordElapsed);
  const distance = Math.max(1, state.recordDistance || state.currentProgress * state.route.distance);
  const progress = Math.max(0.02, Math.min(1, distance / state.route.distance));
  const routePoint = pointAtProgress(state.route, progress);
  const points = [
    state.route.points[0],
    ...state.route.points.slice(1).filter((point) => point.distance < distance)
  ];
  if (points[points.length - 1]?.distance < routePoint.distance) points.push(routePoint);
  const gain = points.slice(1).reduce((sum, point, index) => {
    const previous = points[index];
    return sum + Math.max(0, point.ele - previous.ele);
  }, 0);
  const high = Math.max(...points.map((point) => point.ele));
  const low = Math.min(...points.map((point) => point.ele));

  return {
    routeName: state.routeName,
    sport: state.lockedSport || state.selectedSport,
    elapsed,
    distance,
    progress,
    gain,
    high,
    low,
    startedAt: state.recordStartedAt || Date.now() - elapsed * 1000,
    endedAt: Date.now(),
    points
  };
}

function getCurrentActivity() {
  if (!state.lastActivity) state.lastActivity = getActivitySnapshot();
  return state.lastActivity;
}

function resizeCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(rect.width * ratio));
  canvas.height = Math.max(1, Math.round(rect.height * ratio));
  const context = canvas.getContext("2d");
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
}

function drawTerrain(context, width, height) {
  const gradient = context.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, "#dfeee3");
  gradient.addColorStop(0.45, "#edf1dd");
  gradient.addColorStop(1, "#f1e6d5");
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, height);

  context.lineWidth = 1;
  for (let i = 0; i < 13; i += 1) {
    context.beginPath();
    const y = 40 + i * (height / 12);
    for (let x = -20; x <= width + 20; x += 24) {
      const wave = Math.sin(x / 38 + i * 0.7) * 16 + Math.cos(x / 74 + i) * 9;
      if (x === -20) {
        context.moveTo(x, y + wave);
      } else {
        context.lineTo(x, y + wave);
      }
    }
    context.strokeStyle = i % 3 === 0 ? "rgba(47, 95, 79, 0.18)" : "rgba(47, 95, 79, 0.1)";
    context.stroke();
  }

  context.lineWidth = 12;
  context.strokeStyle = "rgba(37, 99, 235, 0.16)";
  context.beginPath();
  context.moveTo(width * 0.05, height * 0.74);
  context.bezierCurveTo(width * 0.28, height * 0.62, width * 0.38, height * 0.78, width * 0.58, height * 0.58);
  context.bezierCurveTo(width * 0.75, height * 0.4, width * 0.82, height * 0.52, width * 0.96, height * 0.35);
  context.stroke();
}

function drawWeatherLayer(context, width, height, segments, normalizedRoute) {
  segments.forEach((segment) => {
    if (segment.type === "clear") return;
    const progress = (segment.startMeters + segment.endMeters) / 2 / state.route.distance;
    const point = normalizedPointAt(normalizedRoute, progress);
    const radius = segment.type === "storm" || segment.type === "heavyRain" ? 108 : 86;
    const color = segmentColor(segment.type);
    const pulse = (Math.sin(state.weatherMotion / 16 + segment.index) + 1) / 2;

    const gradient = context.createRadialGradient(point.x, point.y, 10, point.x, point.y, radius);
    gradient.addColorStop(0, weatherGlow(segment.type, 0.26 + pulse * 0.06));
    gradient.addColorStop(0.7, weatherGlow(segment.type, 0.12));
    gradient.addColorStop(1, weatherGlow(segment.type, 0));
    context.fillStyle = gradient;
    context.beginPath();
    context.arc(point.x, point.y, radius, 0, Math.PI * 2);
    context.fill();

    if (["lightRain", "moderateRain", "heavyRain", "storm"].includes(segment.type)) {
      drawRainParticles(context, point.x, point.y, radius, segment.type);
    }

    if (segment.type === "storm") {
      drawLightning(context, point.x, point.y, radius);
    }

    if (segment.type === "snow") {
      drawSnowParticles(context, point.x, point.y, radius);
    }

    if (segment.type === "wind") {
      drawWindStreaks(context, point.x, point.y, radius);
    }

    if (segment.type === "fog") {
      drawFogBands(context, point.x, point.y, radius);
    }

    context.fillStyle = color;
    context.beginPath();
    context.arc(point.x, point.y, 7, 0, Math.PI * 2);
    context.fill();
    context.lineWidth = 3;
    context.strokeStyle = "#ffffff";
    context.stroke();
  });
}

function weatherGlow(type, alpha) {
  const values = {
    lightRain: `rgba(37, 99, 235, ${alpha})`,
    moderateRain: `rgba(29, 78, 216, ${alpha})`,
    heavyRain: `rgba(30, 64, 175, ${alpha})`,
    storm: `rgba(217, 45, 32, ${alpha})`,
    snow: `rgba(125, 211, 252, ${alpha})`,
    wind: `rgba(245, 165, 36, ${alpha})`,
    fog: `rgba(100, 116, 139, ${alpha})`,
    rain: `rgba(37, 99, 235, ${alpha})`
  };
  return values[type] || `rgba(31, 41, 51, ${alpha})`;
}

function drawRainParticles(context, cx, cy, radius, type) {
  const count = type === "heavyRain" || type === "storm" ? 26 : type === "moderateRain" ? 18 : 10;
  context.lineWidth = type === "heavyRain" ? 2 : 1.4;
  context.strokeStyle = type === "storm" ? "rgba(255, 255, 255, 0.72)" : "rgba(37, 99, 235, 0.7)";

  for (let i = 0; i < count; i += 1) {
    const seed = i * 37 + state.weatherMotion * (type === "heavyRain" ? 1.8 : 1.2);
    const x = cx - radius * 0.75 + ((seed * 9) % (radius * 1.5));
    const y = cy - radius * 0.55 + ((seed * 5) % (radius * 1.1));
    context.beginPath();
    context.moveTo(x, y);
    context.lineTo(x - 7, y + 16);
    context.stroke();
  }
}

function drawLightning(context, cx, cy, radius) {
  if (Math.sin(state.weatherMotion / 9) < 0.35) return;
  context.strokeStyle = "rgba(255, 232, 122, 0.95)";
  context.lineWidth = 3;
  context.beginPath();
  context.moveTo(cx + radius * 0.16, cy - radius * 0.36);
  context.lineTo(cx - radius * 0.02, cy - radius * 0.06);
  context.lineTo(cx + radius * 0.12, cy - radius * 0.06);
  context.lineTo(cx - radius * 0.12, cy + radius * 0.34);
  context.stroke();
}

function drawSnowParticles(context, cx, cy, radius) {
  context.fillStyle = "rgba(255, 255, 255, 0.9)";
  for (let i = 0; i < 18; i += 1) {
    const seed = i * 41 + state.weatherMotion * 0.7;
    const x = cx - radius * 0.72 + ((seed * 7) % (radius * 1.44));
    const y = cy - radius * 0.55 + ((seed * 4) % (radius * 1.1));
    context.beginPath();
    context.arc(x, y, 2 + (i % 3), 0, Math.PI * 2);
    context.fill();
  }
}

function drawWindStreaks(context, cx, cy, radius) {
  context.strokeStyle = "rgba(245, 165, 36, 0.78)";
  context.lineWidth = 2;
  for (let i = 0; i < 7; i += 1) {
    const y = cy - radius * 0.4 + i * (radius * 0.14);
    const offset = (state.weatherMotion * 2 + i * 24) % 46;
    context.beginPath();
    context.moveTo(cx - radius * 0.56 + offset, y);
    context.bezierCurveTo(cx - radius * 0.2 + offset, y - 18, cx + radius * 0.14 + offset, y + 18, cx + radius * 0.48 + offset, y);
    context.stroke();
  }
}

function drawFogBands(context, cx, cy, radius) {
  context.strokeStyle = "rgba(100, 116, 139, 0.42)";
  context.lineWidth = 10;
  context.lineCap = "round";
  for (let i = 0; i < 5; i += 1) {
    const y = cy - radius * 0.32 + i * (radius * 0.16);
    const offset = Math.sin(state.weatherMotion / 22 + i) * 14;
    context.beginPath();
    context.moveTo(cx - radius * 0.62 + offset, y);
    context.lineTo(cx + radius * 0.62 + offset, y);
    context.stroke();
  }
  context.lineCap = "butt";
}

function drawRouteMap() {
  resizeCanvas(mapCanvas);
  const rect = mapCanvas.getBoundingClientRect();
  const width = rect.width;
  const height = rect.height;
  mapContext.clearRect(0, 0, width, height);
  drawTerrain(mapContext, width, height);

  const normalized = normalizeRoute(state.route.points).map((point) => ({
    ...point,
    x: (point.x / 720) * width,
    y: (point.y / 900) * height
  }));

  drawWeatherLayer(mapContext, width, height, state.weatherSegments, normalized);

  mapContext.lineCap = "round";
  mapContext.lineJoin = "round";
  mapContext.lineWidth = 9;
  mapContext.strokeStyle = "rgba(255, 255, 255, 0.92)";
  tracePath(mapContext, normalized);
  mapContext.stroke();

  mapContext.lineWidth = 5;
  mapContext.strokeStyle = "#fc4c02";
  tracePath(mapContext, normalized);
  mapContext.stroke();

  const current = normalizedPointAt(normalized, state.currentProgress);
  drawLocationMarker(mapContext, current.x, current.y, "#1f2933");
}

function slopeColor(type) {
  return {
    easy: "#0f9f6e",
    moderate: "#f5a524",
    hard: "#fc4c02",
    extreme: "#d92d20"
  }[type] || "#0f9f6e";
}

function slopeLabel(type) {
  return {
    easy: "平缓",
    moderate: "缓陡",
    hard: "陡坡",
    extreme: "极陡"
  }[type] || "坡度";
}

function drawElevationProfile() {
  if (!elevationCanvas) return;
  resizeCanvas(elevationCanvas);
  const rect = elevationCanvas.getBoundingClientRect();
  const width = rect.width;
  const height = rect.height;
  const padding = { top: 18, right: 18, bottom: 34, left: 42 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const points = state.route.points;
  const slopeStats = getSlopeStats(state.route);
  const elevationRange = Math.max(1, state.route.high - state.route.low);

  elevationContext.clearRect(0, 0, width, height);
  elevationContext.fillStyle = "#ffffff";
  elevationContext.fillRect(0, 0, width, height);

  elevationContext.strokeStyle = "rgba(102, 112, 133, 0.16)";
  elevationContext.lineWidth = 1;
  for (let i = 0; i <= 3; i += 1) {
    const y = padding.top + (plotHeight / 3) * i;
    elevationContext.beginPath();
    elevationContext.moveTo(padding.left, y);
    elevationContext.lineTo(width - padding.right, y);
    elevationContext.stroke();
  }

  const profile = points.map((point) => ({
    x: padding.left + (point.distance / state.route.distance) * plotWidth,
    y: padding.top + (1 - (point.ele - state.route.low) / elevationRange) * plotHeight,
    ele: point.ele
  }));

  const fillGradient = elevationContext.createLinearGradient(0, padding.top, 0, height - padding.bottom);
  fillGradient.addColorStop(0, "rgba(252, 76, 2, 0.42)");
  fillGradient.addColorStop(1, "rgba(252, 76, 2, 0.06)");

  elevationContext.beginPath();
  profile.forEach((point, index) => {
    if (index === 0) {
      elevationContext.moveTo(point.x, point.y);
    } else {
      elevationContext.lineTo(point.x, point.y);
    }
  });
  elevationContext.lineTo(width - padding.right, height - padding.bottom);
  elevationContext.lineTo(padding.left, height - padding.bottom);
  elevationContext.closePath();
  elevationContext.fillStyle = fillGradient;
  elevationContext.fill();

  elevationContext.beginPath();
  profile.forEach((point, index) => {
    if (index === 0) {
      elevationContext.moveTo(point.x, point.y);
    } else {
      elevationContext.lineTo(point.x, point.y);
    }
  });
  elevationContext.strokeStyle = "#fc4c02";
  elevationContext.lineWidth = 3;
  elevationContext.stroke();

  slopeStats.segments.forEach((segment) => {
    const x = padding.left + (segment.startMeters / state.route.distance) * plotWidth;
    const w = Math.max(2, (segment.distance / state.route.distance) * plotWidth);
    elevationContext.fillStyle = slopeColor(segment.type);
    elevationContext.fillRect(x, height - padding.bottom + 14, w, 7);
  });

  const currentX = padding.left + state.currentProgress * plotWidth;
  elevationContext.strokeStyle = "rgba(31, 41, 51, 0.42)";
  elevationContext.lineWidth = 2;
  elevationContext.beginPath();
  elevationContext.moveTo(currentX, padding.top);
  elevationContext.lineTo(currentX, height - padding.bottom + 26);
  elevationContext.stroke();

  elevationContext.fillStyle = "#667085";
  elevationContext.font = "700 11px sans-serif";
  elevationContext.textAlign = "left";
  elevationContext.fillText(`${Math.round(state.route.high)} m`, 2, padding.top + 5);
  elevationContext.fillText(`${Math.round(state.route.low)} m`, 2, height - padding.bottom);
  elevationContext.textAlign = "right";
  elevationContext.fillText(`${formatKm(state.route.distance, 1)} km`, width - padding.right, height - 7);
}

function renderNavigationFrame() {
  const speed = state.gpsSpeedKmh || 0;
  const altitude = state.gpsAltitude ?? state.route.low;
  const maxAltitude = state.maxAltitude ?? state.route.high;
  const remaining = state.gpsRemaining || state.route.distance * Math.max(0, 1 - state.currentProgress);
  const heading = getCurrentHeading();
  const averageSpeed = state.recordElapsed > 0 ? (state.recordDistance / 1000) / (state.recordElapsed / 3600) : 0;
  $("#navSpeed").textContent = speed.toFixed(1);
  setText("#navAvgSpeed", averageSpeed.toFixed(1));
  $("#navElevation").textContent = `${Math.round(altitude)}/${Math.round(maxAltitude)}`;
  $("#navRemaining").textContent = formatKm(remaining, 1);
  $("#navDistance").textContent = formatKm(state.recordDistance || state.currentProgress * state.route.distance, 1);
  setText("#navCompass", Number.isFinite(heading) ? String(Math.round(heading)) : "--");
  setText("#compassHeading", Number.isFinite(heading) ? String(Math.round(heading)) : "--");
  $("#compassWidget")?.style.setProperty("--heading", `${Number.isFinite(heading) ? heading : 0}deg`);
  setText("#navHeartRate", state.sensorHeartRate ? String(Math.round(state.sensorHeartRate)) : "--");
  setText("#navCadence", state.sensorCadence ? String(Math.round(state.sensorCadence)) : "--");
  setText("#recordRouteName", state.routeName);
  $("#recordSpeed").textContent = speed.toFixed(1);
  $("#recordElevation").textContent = Math.round(altitude);
  $("#recordRemaining").textContent = formatKm(remaining, 1);
  $("#navStatus").textContent = state.recording
    ? state.navMode === "3d"
      ? "3D 记录中"
      : "2D 记录中"
    : "等待开始";
  $("#offRouteLabel").textContent = `${Math.round(state.gpsAccuracy ?? Math.abs(Math.sin(state.recordElapsed / 45)) * 23)} m`;
}

function drawRoundedRect(context, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + r, y);
  context.lineTo(x + width - r, y);
  context.quadraticCurveTo(x + width, y, x + width, y + r);
  context.lineTo(x + width, y + height - r);
  context.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  context.lineTo(x + r, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - r);
  context.lineTo(x, y + r);
  context.quadraticCurveTo(x, y, x + r, y);
  context.closePath();
}

function normalizePointsForBox(points, width, height, padding) {
  const lats = points.map((point) => point.lat);
  const lons = points.map((point) => point.lon);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const latRange = Math.max(0.0001, maxLat - minLat);
  const lonRange = Math.max(0.0001, maxLon - minLon);

  return points.map((point) => ({
    ...point,
    x: padding + ((point.lon - minLon) / lonRange) * (width - padding * 2),
    y: height - padding - ((point.lat - minLat) / latRange) * (height - padding * 2)
  }));
}

function drawSummaryPoster(activity = getCurrentActivity()) {
  const width = summaryCanvas.width;
  const height = summaryCanvas.height;
  const points = normalizePointsForBox(activity.points, width, 570, 82);
  const averageSpeed = (activity.distance / 1000) / (activity.elapsed / 3600);
  const dateText = new Date(activity.endedAt).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  });
  const title = $("#posterTitleInput")?.value.trim() || activity.routeName;
  const subtitle = $("#posterSubtitleInput")?.value.trim() || `${sportLabel(activity.sport)} · ${dateText}`;
  const showMap = $("#posterShowMapToggle")?.checked ?? true;
  const showStats = $("#posterShowStatsToggle")?.checked ?? true;
  const template = state.posterTemplate;

  summaryContext.clearRect(0, 0, width, height);
  if (template === "split") {
    summaryContext.fillStyle = "#f8fafb";
    summaryContext.fillRect(0, 0, width, height);
    summaryContext.fillStyle = "#1f2933";
    summaryContext.fillRect(0, 612, width, height - 612);
  } else {
    const gradient = summaryContext.createLinearGradient(0, 0, width, height);
    if (template === "night") {
      gradient.addColorStop(0, "#101828");
      gradient.addColorStop(0.52, "#344054");
      gradient.addColorStop(1, "#0b1220");
    } else {
      gradient.addColorStop(0, "#25362f");
      gradient.addColorStop(0.44, "#516b4d");
      gradient.addColorStop(1, "#f7f2ea");
    }
    summaryContext.fillStyle = gradient;
    summaryContext.fillRect(0, 0, width, height);

    summaryContext.fillStyle = "rgba(255, 255, 255, 0.10)";
    for (let i = 0; i < 8; i += 1) {
      summaryContext.beginPath();
      summaryContext.ellipse(80 + i * 128, 430 + Math.sin(i) * 28, 170, 24, -0.12, 0, Math.PI * 2);
      summaryContext.fill();
    }
  }

  const headingColor = template === "split" ? "#1f2933" : "#ffffff";
  const subheadingColor = template === "split" ? "#667085" : "rgba(255, 255, 255, 0.78)";
  const footerColor = template === "classic" ? "#1f2933" : "#ffffff";
  const footerMuted = template === "classic" ? "#667085" : "rgba(255, 255, 255, 0.72)";

  summaryContext.fillStyle = headingColor;
  summaryContext.font = "900 64px sans-serif";
  summaryContext.fillText(title, 70, 115, width - 140);
  summaryContext.font = "800 28px sans-serif";
  summaryContext.fillStyle = subheadingColor;
  summaryContext.fillText(subtitle, 72, 162, width - 144);

  if (showMap) {
    summaryContext.lineCap = "round";
    summaryContext.lineJoin = "round";
    summaryContext.strokeStyle = template === "split" ? "rgba(31, 41, 51, 0.18)" : "rgba(255, 255, 255, 0.72)";
    summaryContext.lineWidth = 22;
    tracePath(summaryContext, points);
    summaryContext.stroke();
    summaryContext.strokeStyle = "#fc4c02";
    summaryContext.lineWidth = 11;
    tracePath(summaryContext, points);
    summaryContext.stroke();

    const current = points[points.length - 1];
    drawLocationMarker(summaryContext, current.x, current.y, template === "split" ? "#1f2933" : "#ffffff");
  }

  const metrics = [
    ["距离", formatKm(activity.distance, 2), "km"],
    ["用时", formatClock(activity.elapsed), ""],
    ["爬升", `${Math.round(activity.gain)}`, "m"],
    ["均速", averageSpeed.toFixed(1), "km/h"]
  ];

  if (showStats) {
    summaryContext.fillStyle = template === "night" ? "rgba(255, 255, 255, 0.92)" : "rgba(255, 255, 255, 0.94)";
    drawRoundedRect(summaryContext, 54, 655, width - 108, 392, 8);
    summaryContext.fill();

    metrics.forEach((metric, index) => {
      const col = index % 2;
      const row = Math.floor(index / 2);
      const x = 92 + col * 370;
      const y = 735 + row * 142;
      summaryContext.fillStyle = "#667085";
      summaryContext.font = "800 24px sans-serif";
      summaryContext.fillText(metric[0], x, y);
      summaryContext.fillStyle = "#1f2933";
      summaryContext.font = "900 54px sans-serif";
      summaryContext.fillText(metric[1], x, y + 58);
      if (metric[2]) {
        summaryContext.font = "800 24px sans-serif";
        summaryContext.fillStyle = "#667085";
        summaryContext.fillText(metric[2], x + summaryContext.measureText(metric[1]).width + 12, y + 56);
      }
    });
  }

  summaryContext.fillStyle = footerColor;
  summaryContext.font = "900 28px sans-serif";
  summaryContext.fillText("向野", 70, 1126);
  summaryContext.fillStyle = footerMuted;
  summaryContext.font = "800 22px sans-serif";
  summaryContext.fillText(`最高 ${Math.round(activity.high)} m · 最低 ${Math.round(activity.low)} m`, 70, 1162);
}

function getRoute3dVectors(activity = getCurrentActivity()) {
  const points = activity.points;
  const lats = points.map((point) => point.lat);
  const lons = points.map((point) => point.lon);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const latRange = Math.max(0.0001, maxLat - minLat);
  const lonRange = Math.max(0.0001, maxLon - minLon);
  const eleRange = Math.max(1, activity.high - activity.low);

  return points.map((point) => {
    const x = ((point.lon - minLon) / lonRange - 0.5) * 6;
    const z = -((point.lat - minLat) / latRange - 0.5) * 6;
    const y = ((point.ele - activity.low) / eleRange) * 1.8 + 0.08;
    return new THREE.Vector3(x, y, z);
  });
}

function getPartialRouteVectors(activity, routeVectors, progress) {
  const target = activity.distance * Math.max(0, Math.min(1, progress));
  const partial = [routeVectors[0].clone()];

  for (let index = 1; index < activity.points.length; index += 1) {
    const point = activity.points[index];
    const previous = activity.points[index - 1];
    if (point.distance <= target) {
      partial.push(routeVectors[index].clone());
      continue;
    }
    if (previous.distance < target) {
      const span = point.distance - previous.distance || 1;
      const ratio = (target - previous.distance) / span;
      partial.push(routeVectors[index - 1].clone().lerp(routeVectors[index], ratio));
    }
    break;
  }

  if (partial.length === 1) partial.push(partial[0].clone().add(new THREE.Vector3(0.001, 0, 0)));
  return partial;
}

function makeRouteTube(points, radius) {
  const curve = new THREE.CatmullRomCurve3(points);
  const segments = Math.max(18, points.length * 12);
  return new THREE.TubeGeometry(curve, segments, radius, 10, false);
}

function disposeMaterial(material) {
  if (Array.isArray(material)) {
    material.forEach(disposeMaterial);
    return;
  }
  if (material?.map) material.map.dispose();
  material?.dispose?.();
}

function disposeObject3d(object) {
  object.traverse((child) => {
    child.geometry?.dispose?.();
    if (child.material) disposeMaterial(child.material);
  });
}

function createRouteLabelSprite(activity) {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 256;
  const context = canvas.getContext("2d");
  context.fillStyle = "rgba(255, 255, 255, 0.92)";
  drawRoundedRect(context, 0, 0, canvas.width, canvas.height, 28);
  context.fill();
  context.fillStyle = "#1f2933";
  context.font = "900 62px sans-serif";
  context.fillText(activity.routeName, 54, 94);
  context.fillStyle = "#667085";
  context.font = "800 35px sans-serif";
  context.fillText(`${sportLabel(activity.sport)} · ${formatKm(activity.distance, 2)} km · +${Math.round(activity.gain)} m`, 56, 164);
  context.fillStyle = "#fc4c02";
  context.fillRect(56, 196, 180, 12);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true });
  const sprite = new THREE.Sprite(material);
  sprite.position.set(0, 3.4, -2.85);
  sprite.scale.set(4.8, 1.2, 1);
  return sprite;
}

function ensureRoute3dScene(activity = getCurrentActivity(), canvas = route3dCanvas, sceneId = "summary") {
  const key = `${sceneId}-${activity.routeName}-${Math.round(activity.distance)}-${activity.points.length}-${canvas.width}x${canvas.height}`;
  const currentScene = state.route3dScenes[sceneId];
  if (currentScene?.key === key) return currentScene;

  const previousRenderer = currentScene?.renderer;
  if (currentScene?.scene) disposeObject3d(currentScene.scene);

  let renderer = previousRenderer;
  if (!renderer) {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      preserveDrawingBuffer: true
    });
    renderer.setPixelRatio(1);
    renderer.setSize(canvas.width, canvas.height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
  }

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf4f7f1);

  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
  const group = new THREE.Group();
  const routeVectors = getRoute3dVectors(activity);
  const baseMaterial = new THREE.MeshStandardMaterial({ color: 0x3f4a42, roughness: 0.68, metalness: 0.04 });
  const progressMaterial = new THREE.MeshStandardMaterial({ color: 0xfc4c02, roughness: 0.42, metalness: 0.1 });
  const markerMaterial = new THREE.MeshStandardMaterial({ color: 0xfc4c02, emissive: 0x9a2c00, emissiveIntensity: 0.26 });
  const glowMaterial = new THREE.MeshBasicMaterial({ color: 0xfc4c02, transparent: true, opacity: 0.16 });
  const groundMaterial = new THREE.MeshStandardMaterial({ color: 0xf1eadf, roughness: 0.86 });
  const baseRoute = new THREE.Mesh(makeRouteTube(routeVectors, 0.035), baseMaterial);
  const progressRoute = new THREE.Mesh(makeRouteTube(getPartialRouteVectors(activity, routeVectors, 1), 0.06), progressMaterial);
  const marker = new THREE.Mesh(new THREE.SphereGeometry(0.15, 28, 18), markerMaterial);
  const glow = new THREE.Mesh(new THREE.SphereGeometry(0.36, 28, 18), glowMaterial);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(8.2, 8.2), groundMaterial);
  const grid = new THREE.GridHelper(8.2, 12, 0x8da08e, 0xd5ded4);
  const label = createRouteLabelSprite(activity);

  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.05;
  grid.position.y = -0.045;

  scene.add(new THREE.HemisphereLight(0xffffff, 0xcfd6c7, 2.4));
  const keyLight = new THREE.DirectionalLight(0xffffff, 2.1);
  keyLight.position.set(3.5, 5.5, 4);
  scene.add(keyLight);

  group.add(ground);
  group.add(grid);
  group.add(baseRoute);
  group.add(progressRoute);
  group.add(marker);
  group.add(glow);
  group.add(label);
  scene.add(group);

  state.route3dScenes[sceneId] = {
    key,
    renderer,
    scene,
    camera,
    group,
    routeVectors,
    progressRoute,
    marker,
    glow,
    activity
  };
  return state.route3dScenes[sceneId];
}

function drawRoute3dFrame(progress = 1, angle = -0.72, activity = getCurrentActivity(), canvas = route3dCanvas, sceneId = "summary") {
  let route3d;
  try {
    route3d = ensureRoute3dScene(activity, canvas, sceneId);
  } catch (error) {
    const status = sceneId === "summary" ? $("#summaryVideoStatus") : $("#navStatus");
    if (status) status.textContent = "WebGL 不可用";
    return;
  }

  const partial = getPartialRouteVectors(activity, route3d.routeVectors, progress);
  route3d.progressRoute.geometry.dispose();
  route3d.progressRoute.geometry = makeRouteTube(partial, 0.06);
  route3d.marker.position.copy(partial[partial.length - 1]);
  route3d.glow.position.copy(partial[partial.length - 1]);

  const cameraRadius = 8.2;
  route3d.camera.position.set(Math.sin(angle) * cameraRadius, 4.7, Math.cos(angle) * cameraRadius);
  route3d.camera.lookAt(0, 0.9, 0);
  route3d.group.rotation.y = Math.sin(angle * 0.7) * 0.12;
  route3d.renderer.render(route3d.scene, route3d.camera);
}

function tracePath(context, points) {
  context.beginPath();
  points.forEach((point, index) => {
    if (index === 0) {
      context.moveTo(point.x, point.y);
    } else {
      context.lineTo(point.x, point.y);
    }
  });
}

function normalizedPointAt(points, progress) {
  const target = state.route.distance * Math.max(0, Math.min(1, progress));
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    if (current.distance >= target) {
      const span = current.distance - previous.distance || 1;
      const ratio = (target - previous.distance) / span;
      return {
        x: previous.x + (current.x - previous.x) * ratio,
        y: previous.y + (current.y - previous.y) * ratio
      };
    }
  }
  return points[points.length - 1];
}

function clampNavMapPan(width, height, pan = state.navMapPan) {
  const limitX = Math.max(48, width * 0.38);
  const limitY = Math.max(48, height * 0.38);
  pan.x = Math.max(-limitX, Math.min(limitX, pan.x));
  pan.y = Math.max(-limitY, Math.min(limitY, pan.y));
  return pan;
}

function applyNavMapPan(point) {
  return {
    ...point,
    x: point.x + state.navMapPan.x,
    y: point.y + state.navMapPan.y
  };
}

function drawLocationMarker(context, x, y, color) {
  context.fillStyle = color;
  context.beginPath();
  context.arc(x, y, 10, 0, Math.PI * 2);
  context.fill();
  context.lineWidth = 4;
  context.strokeStyle = "#ffffff";
  context.stroke();
}

function drawNavMap() {
  resizeCanvas(navCanvas2d);
  const rect = navCanvas2d.getBoundingClientRect();
  const width = rect.width;
  const height = rect.height;
  clampNavMapPan(width, height);
  navContext2d.clearRect(0, 0, width, height);
  drawTerrain(navContext2d, width, height);

  const normalized = normalizeRoute(state.route.points).map((point) => ({
    ...point,
    x: (point.x / 720) * width,
    y: (point.y / 900) * height
  })).map(applyNavMapPan);

  drawWeatherLayer(navContext2d, width, height, state.weatherSegments, normalized);

  navContext2d.lineCap = "round";
  navContext2d.lineJoin = "round";
  navContext2d.lineWidth = 8;
  navContext2d.strokeStyle = "rgba(255, 255, 255, 0.9)";
  tracePath(navContext2d, normalized);
  navContext2d.stroke();
  navContext2d.lineWidth = 4;
  navContext2d.strokeStyle = "#1f2933";
  tracePath(navContext2d, normalized);
  navContext2d.stroke();

  state.checkins
    .filter((checkin) => checkin.routeName === state.routeName)
    .forEach((checkin) => {
      const match = nearestRoutePosition(checkin);
      const checkpoint = normalizedPointAt(normalized, match.progress);
      navContext2d.fillStyle = "#2563eb";
      navContext2d.beginPath();
      navContext2d.arc(checkpoint.x, checkpoint.y, 7, 0, Math.PI * 2);
      navContext2d.fill();
      navContext2d.lineWidth = 3;
      navContext2d.strokeStyle = "#ffffff";
      navContext2d.stroke();
    });

  const gpsPoint = state.gpsLastFix ? pointFromFix(state.gpsLastFix) : null;
  const current = gpsPoint ? nearestRoutePosition(gpsPoint) : { point: normalizedPointAt(normalized, state.currentProgress), progress: state.currentProgress, remaining: state.route.distance * (1 - state.currentProgress), offRouteMeters: 0 };
  const marker = normalizedPointAt(normalized, current.progress);
  drawLocationMarker(navContext2d, marker.x, marker.y, "#fc4c02");

  navContext2d.fillStyle = "rgba(252, 76, 2, 0.12)";
  navContext2d.beginPath();
  navContext2d.arc(marker.x, marker.y, 26, 0, Math.PI * 2);
  navContext2d.fill();

  $("#navStatus").textContent = state.recording ? (state.navMode === "3d" ? "3D 记录中" : "2D 记录中") : "等待开始";
}

function drawNav3d() {
  const activity = state.recording ? getRouteActivity() : getActivitySnapshot();
  const angle = -0.82 + Math.sin(state.recordElapsed / 45) * 0.24;
  drawRoute3dFrame(state.currentProgress, angle, activity, navCanvas3d, "nav");
  $("#navStatus").textContent = state.recording ? "3D 记录中" : "等待开始";
}

function renderNavMode() {
  setText("#mapModeToggle", state.navMode === "2d" ? "3D" : "2D");
  navCanvas2d.hidden = state.navMode !== "2d";
  navCanvas3d.hidden = state.navMode !== "3d";
  if (state.navMode === "2d") {
    drawNavMap();
  } else {
    drawNav3d();
  }
}

function resetNavMapPan() {
  state.navMapPan = { x: 0, y: 0 };
  drawNavMap();
}

function bindNavMapDrag() {
  navCanvas2d.addEventListener("pointerdown", (event) => {
    if (state.navMode !== "2d") return;
    state.navMapDrag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: state.navMapPan.x,
      originY: state.navMapPan.y
    };
    navCanvas2d.setPointerCapture?.(event.pointerId);
  });

  navCanvas2d.addEventListener("pointermove", (event) => {
    const drag = state.navMapDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const rect = navCanvas2d.getBoundingClientRect();
    state.navMapPan.x = drag.originX + event.clientX - drag.startX;
    state.navMapPan.y = drag.originY + event.clientY - drag.startY;
    clampNavMapPan(rect.width, rect.height);
    drawNavMap();
  });

  ["pointerup", "pointercancel", "lostpointercapture"].forEach((eventName) => {
    navCanvas2d.addEventListener(eventName, (event) => {
      if (eventName === "lostpointercapture" || state.navMapDrag?.pointerId === event.pointerId) {
        state.navMapDrag = null;
      }
    });
  });

  navCanvas2d.addEventListener("dblclick", resetNavMapPan);
}

function segmentColor(type) {
  return {
    clear: "#0f9f6e",
    lightRain: "#60a5fa",
    moderateRain: "#2563eb",
    heavyRain: "#1e40af",
    rain: "#2563eb",
    wind: "#f5a524",
    storm: "#d92d20",
    snow: "#7dd3fc",
    fog: "#64748b"
  }[type] || "#0f9f6e";
}

function segmentLabel(type) {
  return {
    clear: "良好",
    lightRain: "小雨",
    moderateRain: "中雨",
    heavyRain: "大雨",
    rain: "降雨",
    wind: "大风",
    storm: "雷阵雨",
    snow: "下雪",
    fog: "大雾"
  }[type] || "天气";
}

function getAverageSpeedKmh() {
  return sportAverageSpeed();
}

function buildWeatherSamples() {
  const averageKmh = sportAverageSpeed();
  const segmentCount = Math.min(8, Math.max(4, Math.ceil(state.route.distance / 2400)));
  const now = Date.now();

  return Array.from({ length: segmentCount }, (_, index) => {
    const startMeters = (state.route.distance / segmentCount) * index;
    const endMeters = (state.route.distance / segmentCount) * (index + 1);
    const midMeters = (startMeters + endMeters) / 2;
    const arrivalHours = midMeters / 1000 / averageKmh;
    const routePoint = pointAtProgress(state.route, midMeters / state.route.distance);

    return {
      index,
      startMeters,
      endMeters,
      arrivalHours,
      alertAt: new Date(now + Math.max(0, arrivalHours - state.alertLeadHours) * 3600000).toISOString(),
      arrivalIso: new Date(now + arrivalHours * 3600000).toISOString(),
      lat: routePoint.lat,
      lon: routePoint.lon,
      ele: routePoint.ele
    };
  });
}

function calculateLocalWeatherSegments(samples = buildWeatherSamples()) {
  return samples.map((sample) => {
    const weatherSeed =
      Math.sin(sample.lat * 11 + sample.lon * 7 + sample.arrivalHours * 0.9) +
      Math.cos(sample.ele / 380 + sample.index);
    let type = "clear";
    if (weatherSeed > 1.35) {
      type = "storm";
    } else if (weatherSeed > 0.85) {
      type = "heavyRain";
    } else if (weatherSeed > 0.45) {
      type = "moderateRain";
    } else if (weatherSeed > 0.18) {
      type = "lightRain";
    } else if (weatherSeed < -1.35) {
      type = "snow";
    } else if (weatherSeed < -0.9) {
      type = "wind";
    } else if (weatherSeed < -0.55) {
      type = "fog";
    }
    const temperature = Math.round(18 - sample.ele / 420 + Math.sin(sample.arrivalHours) * 3);
    const wind = Math.max(4, Math.round(10 + Math.cos(sample.index * 1.7) * 9 + (type === "wind" ? 16 : 0)));
    const rain = type === "storm" ? 9.8 : type === "heavyRain" ? 7.4 : type === "moderateRain" ? 3.2 : type === "lightRain" ? 0.8 : 0;

    return {
      ...sample,
      type,
      temperature,
      wind,
      gust: wind + 8,
      rain,
      precipitationProbability: rain > 0 || type === "snow" ? 68 : 12,
      thunderProbability: type === "storm" ? 42 : 0,
      cloud: type === "clear" ? 24 : 82,
      fog: type === "fog" ? 72 : 0,
      symbol: type,
      source: "local"
    };
  });
}

async function fetchRouteWeather(samples) {
  const response = await fetch("/api/weather/route", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ samples })
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || "Route weather request failed");
  }

  return response.json();
}

async function calculateWeatherSegments(options = {}) {
  const requestId = state.weatherRequestId + 1;
  state.weatherRequestId = requestId;
  const samples = buildWeatherSamples();
  const shouldShowLoading = options.showLoading !== false;

  if (shouldShowLoading) {
    $("#topWeatherAlert").textContent = "正在同步路线天气";
    $("#heroWeather").textContent = "天气同步中";
    setText("#weatherUpdated", "天气同步中");
    setText("#navWeatherSummary", "天气同步中");
  }

  try {
    const payload = await fetchRouteWeather(samples);
    if (requestId !== state.weatherRequestId) return;
    state.weatherSegments = payload.segments;
    state.weatherSource = payload.source || "remote";
    state.weatherUpdatedAt = payload.updatedAt || new Date().toISOString();
    state.sunInfo = payload.sun || null;
  } catch (error) {
    if (requestId !== state.weatherRequestId) return;
    state.weatherSegments = calculateLocalWeatherSegments(samples);
    state.weatherSource = "local";
    state.weatherUpdatedAt = new Date().toISOString();
    state.sunInfo = null;
    if (options.toastOnFallback) {
      showToast("天气服务暂不可用，已使用本地估算");
    }
  }

  try {
    state.weatherCacheMetadata = await updateWeatherCacheMetadata({
      routeName: state.routeName,
      source: state.weatherSource,
      updatedAt: state.weatherUpdatedAt,
      expiresAt: new Date(Date.parse(state.weatherUpdatedAt || new Date().toISOString()) + (state.weatherSource === "local" ? 60 : 180) * 60000).toISOString(),
      leadHours: state.alertLeadHours,
      segmentCount: state.weatherSegments.length,
      hazardCount: state.weatherSegments.filter((segment) => segment.type !== "clear").length,
      summary: state.weatherSegments.find((segment) => segment.type !== "clear")
        ? state.weatherSegments
            .filter((segment) => segment.type !== "clear")
            .slice(0, 2)
            .map((segment) => segmentLabel(segment.type))
            .join(" / ")
        : "天气稳定",
      bounds: getRouteBounds()
    });
  } catch {
    state.weatherCacheMetadata = {
      routeName: state.routeName,
      source: state.weatherSource,
      updatedAt: state.weatherUpdatedAt,
      leadHours: state.alertLeadHours,
      segmentCount: state.weatherSegments.length,
      hazardCount: state.weatherSegments.filter((segment) => segment.type !== "clear").length,
      summary: state.weatherSegments.find((segment) => segment.type !== "clear") ? "存在风险段" : "天气稳定",
      bounds: getRouteBounds()
    };
  }

  renderWeather();
  renderStats();
  drawRouteMap();
}

function renderWeather() {
  const risky = state.weatherSegments.find((segment) => segment.type !== "clear");
  const topAlert = $("#topWeatherAlert");
  const heroWeather = $("#heroWeather");
  const timeline = $("#riskTimeline");
  const list = $("#segmentList");

  if (risky) {
    const km = formatKm((risky.startMeters + risky.endMeters) / 2, 1);
    topAlert.textContent = `预计 ${risky.arrivalHours.toFixed(1)} 小时后，${km} km 附近有${segmentLabel(risky.type)}风险`;
    heroWeather.textContent = `${km} km ${segmentLabel(risky.type)}`;
  } else {
    topAlert.textContent = "预计全程天气稳定";
    heroWeather.textContent = "天气稳定";
  }

  timeline.innerHTML = state.weatherSegments
    .map((segment) => `<span class="risk-dot ${segment.type}" title="${segmentLabel(segment.type)}"></span>`)
    .join("");

  list.innerHTML = state.weatherSegments
    .map((segment) => {
      const fromKm = formatKm(segment.startMeters, 1);
      const toKm = formatKm(segment.endMeters, 1);
      const arrival = `${segment.arrivalHours.toFixed(1)} h`;
      const rain = Number(segment.rain || 0) > 0 ? ` · 降水 ${segment.rain}mm` : "";
      const fog = Number(segment.fog || 0) > 0 ? ` · 雾 ${segment.fog}%` : "";
      const humidity = Number(segment.humidity || 0) > 0 ? ` · 湿度 ${segment.humidity}%` : "";
      const pressure = Number(segment.pressure || 0) > 0 ? ` · 气压 ${segment.pressure}hPa` : "";
      const uv = Number(segment.uvIndex || 0) > 0 ? ` · UV ${segment.uvIndex}` : "";
      return `
        <div class="segment-row">
          <div>
            <strong>${fromKm}-${toKm} km</strong>
            <span>${arrival} 到达 · ${segment.temperature}°C · 风 ${segment.wind} km/h${rain}${fog}${humidity}${pressure}${uv}</span>
          </div>
          <span class="risk-badge ${segment.type}">${segmentLabel(segment.type)}</span>
        </div>
      `;
    })
    .join("");

  const updatedAt = state.weatherUpdatedAt ? new Date(state.weatherUpdatedAt) : new Date();
  $("#weatherUpdated").textContent = `天气 ${updatedAt.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit"
  })} · ${state.weatherSource === "local" ? "本地" : "云端"}`;
  const summary = risky ? `${segmentLabel(risky.type)} · ${Math.round(risky.temperature)}°C · 风 ${risky.wind}` : "天气稳定";
  setText("#navWeatherSummary", summary);
  const sunrise = state.sunInfo?.sunrise ? new Date(state.sunInfo.sunrise).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) : "--";
  const sunset = state.sunInfo?.sunset ? new Date(state.sunInfo.sunset).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) : "--";
  setText("#navSunSummary", `日出 ${sunrise} · 日落 ${sunset}`);
}

function renderStats() {
  const slopeStats = getSlopeStats(state.route);
  const offlineProfile = getOfflineEngineProfile();
  const packIndex = state.offlinePackIndex;
  const weatherCache = state.weatherCacheMetadata;
  const distanceLabel = `${formatKm(packIndex?.distanceMeters || state.route.distance, 1)} km`;
  const tileLabel = packIndex?.estimatedTileCount ? `${packIndex.estimatedTileCount} 瓦片` : "瓦片未索引";
  const weatherLabel = weatherCache?.segmentCount
    ? `${weatherCache.segmentCount} 段天气 · ${weatherCache.summary || "天气稳定"} · ${formatRelativeTime(weatherCache.updatedAt)}`
    : "天气缓存未就绪";
  $("#heroDistance").textContent = `${formatKm(state.route.distance, 1)} km`;
  $("#heroGain").textContent = `+${Math.round(state.route.gain)} m`;
  $("#routeDistance").textContent = formatKm(state.route.distance, 1);
  $("#routeGain").textContent = Math.round(state.route.gain);
  $("#routeHigh").textContent = Math.round(state.route.high);
  $("#routeLow").textContent = Math.round(state.route.low);
  $("#routeSteepest").textContent = Math.round(slopeStats.steepestGrade);
  $("#routeDescent").textContent = Math.round(slopeStats.descent);
  $("#offlineStatus").textContent = state.mapDownloaded ? "已缓存" : "未下载";
  $("#mapPackLabel").textContent = state.mapDownloaded ? tileLabel : "未缓存";
  $("#terrainStatus").textContent = state.terrainDownloaded ? (weatherCache?.segmentCount ? `高程+${weatherCache.leadHours || state.alertLeadHours}h 天气` : "离线高程") : "轨迹高程";
  setText("#feedMapPackLabel", state.mapDownloaded ? `${distanceLabel} · ${tileLabel}` : "地图、高程未缓存");
  setText("#offlineEngineStatus", state.terrainDownloaded ? `${offlineProfile.terrainCacheLabel} · ${offlineProfile.mapEngineLabel}` : offlineProfile.mapEngineLabel);
  setText("#offlinePackSummary", state.mapDownloaded ? `${distanceLabel} · ${tileLabel} · ${weatherLabel}` : "地图、高程与天气缓存未就绪");
  setText("#weatherCacheStatus", weatherLabel);
  renderSlopeList(slopeStats.segments);
  drawElevationProfile();
}

function applyOfflineMapStatus(status) {
  if (!status) return;
  state.mapDownloaded = Boolean(status.mapDownloaded);
  state.terrainDownloaded = Boolean(status.terrainDownloaded);
  state.offlinePackIndex = status.packIndex || null;
  state.weatherCacheMetadata = status.weatherCacheMetadata || state.weatherCacheMetadata;
}

async function hydrateBridgeState() {
  try {
    const [offlineStatus, teamState] = await Promise.all([
      getOfflineMapStatus(),
      getTeamSharingState()
    ]);
    applyOfflineMapStatus(offlineStatus);
    state.teamShareEnabled = Boolean(teamState.enabled);
    state.lastTeamSyncAt = teamState.lastSyncAt;
    const shareToggle = $("#shareLocationToggle");
    if (shareToggle) shareToggle.checked = state.teamShareEnabled;
    renderStats();
    renderTeam();
  } catch {
    // Keep the web defaults when bridge hydration is unavailable.
  }
}

function scheduleTeamLocationSync(fix) {
  if (!state.teamShareEnabled || !fix) return;
  const now = Date.now();
  if (now - state.lastTeamSyncAttemptAt < 15000) return;
  state.lastTeamSyncAttemptAt = now;

  syncTeamLocation({
    sport: state.selectedSport,
    routeName: state.routeName,
    latitude: fix.lat,
    longitude: fix.lon,
    altitude: fix.hasAltitude ? fix.ele : null,
    speedKmh: state.gpsSpeedKmh,
    heading: state.gpsHeading,
    accuracy: state.gpsAccuracy,
    timestamp: fix.time || new Date().toISOString()
  })
    .then((result) => {
      if (result?.ok) state.lastTeamSyncAt = result.syncedAt;
    })
    .catch(() => {});
}

function renderSlopeList(segments) {
  const topSegments = segments
    .slice()
    .sort((a, b) => Math.abs(b.grade) - Math.abs(a.grade))
    .slice(0, 4);

  $("#slopeList").innerHTML = topSegments
    .map((segment) => {
      const fromKm = formatKm(segment.startMeters, 1);
      const toKm = formatKm(segment.endMeters, 1);
      const grade = segment.grade > 0 ? `+${segment.grade.toFixed(1)}` : segment.grade.toFixed(1);
      const elev = segment.elevationDelta > 0 ? `+${Math.round(segment.elevationDelta)} m` : `${Math.round(segment.elevationDelta)} m`;
      return `
        <div class="slope-row">
          <div>
            <strong>${fromKm}-${toKm} km</strong>
            <span>${elev} · 坡度 ${grade}%</span>
          </div>
          <span class="slope-badge ${segment.type}">${slopeLabel(segment.type)}</span>
        </div>
      `;
    })
    .join("");
}

function drawTeamMap() {
  resizeCanvas(teamCanvas);
  const rect = teamCanvas.getBoundingClientRect();
  const width = rect.width;
  const height = rect.height;
  teamContext.clearRect(0, 0, width, height);
  drawTerrain(teamContext, width, height);

  const normalized = normalizeRoute(state.route.points).map((point) => ({
    ...point,
    x: (point.x / 720) * width,
    y: (point.y / 900) * height
  }));

  teamContext.lineCap = "round";
  teamContext.lineJoin = "round";
  teamContext.lineWidth = 8;
  teamContext.strokeStyle = "rgba(255, 255, 255, 0.86)";
  tracePath(teamContext, normalized);
  teamContext.stroke();
  teamContext.lineWidth = 4;
  teamContext.strokeStyle = "#1f2933";
  tracePath(teamContext, normalized);
  teamContext.stroke();

  members.forEach((member) => {
    const point = normalizedPointAt(normalized, member.progress);
    drawLocationMarker(teamContext, point.x, point.y, member.color);
    teamContext.fillStyle = "#ffffff";
    teamContext.font = "700 11px sans-serif";
    teamContext.textAlign = "center";
    teamContext.fillText(member.name.slice(0, 1), point.x, point.y + 4);
  });
}

function renderTeam() {
  const shareEnabled = state.teamShareEnabled;
  const onlineCount = shareEnabled ? members.length - 1 : 0;
  $("#teamCount").textContent = shareEnabled ? `${onlineCount} 在线` : "共享关闭";
  setText(
    "#teamShareStatus",
    shareEnabled
      ? `${sportProfile().teamMode} · ${state.lastTeamSyncAt ? formatRelativeTime(state.lastTeamSyncAt) : "等待首个位置包"}`
      : "共享位置已暂停"
  );

  const previewHtml = members
    .slice(1)
    .map((member) => `<span class="team-pill">${member.name} · ${Math.round(member.progress * 100)}% · ${member.freshness}</span>`)
    .join("");
  const feedPreview = $("#feedTeamPreview");
  const teamPreview = $("#teamPreview");
  if (feedPreview) feedPreview.innerHTML = previewHtml;
  if (teamPreview) teamPreview.innerHTML = previewHtml;

  $("#memberList").innerHTML = members
    .map((member) => {
      const km = formatKm(member.progress * state.route.distance, 1);
      const shareText = shareEnabled ? member.freshness : "暂停共享";
      return `
        <div class="member-row">
          <div>
            <strong>${member.name}</strong>
            <span>${km} km · ${sportLabel()} · ${shareText} · 电量 ${member.battery}%</span>
          </div>
          <span class="risk-badge" style="background:${member.color}">${Math.round(member.progress * 100)}%</span>
        </div>
      `;
    })
    .join("");

  drawTeamMap();
}

function renderSportPicker() {
  const isLocked = state.recording;
  $$("#sportPicker .sport").forEach((button) => {
    const isActive = button.dataset.sport === state.selectedSport;
    button.classList.toggle("active", isActive);
    button.disabled = isLocked;
    button.setAttribute("aria-disabled", String(isLocked));
    button.title = isLocked ? "活动开始后不可切换运动" : "";
  });
  $("#sportPicker").classList.toggle("locked", isLocked);
}

function renderSummary(activity = getCurrentActivity()) {
  const averageSpeed = (activity.distance / 1000) / (activity.elapsed / 3600);
  $("#summary-title").textContent = "活动完成";
  $("#summarySubtitle").textContent = `${activity.routeName} · ${new Date(activity.endedAt).toLocaleDateString("zh-CN")}`;
  $("#summarySport").textContent = sportLabel(activity.sport);
  $("#summaryDistance").textContent = formatKm(activity.distance, 2);
  $("#summaryTime").textContent = formatClock(activity.elapsed);
  $("#summaryGain").textContent = Math.round(activity.gain);
  $("#summarySpeed").textContent = averageSpeed.toFixed(1);
  $("#summaryPosterStatus").textContent = "可导出 PNG";
  $("#summaryVideoStatus").textContent = "可导出 WebM";
  drawSummaryPoster(activity);
  drawRoute3dFrame(1, -0.72, activity);
}

function renderNavSourceLabel() {
  const runtime = getRuntimeProfile();
  $("#navSourceLabel").textContent = runtime.locationSourceLabel;
}

function serializeRoutePoints(points) {
  return points.map((point) => ({
    lat: point.lat,
    lon: point.lon,
    ele: point.ele,
    time: point.time || null
  }));
}

function routeToTrack(type, name, route, meta = {}) {
  return {
    id: createId(type),
    type,
    name,
    createdAt: new Date().toISOString(),
    distance: route.distance,
    gain: route.gain,
    high: route.high,
    low: route.low,
    sport: meta.sport || state.selectedSport,
    elapsed: meta.elapsed || 0,
    points: serializeRoutePoints(route.points)
  };
}

function activityToTrack(activity) {
  return {
    id: createId("activity"),
    type: "activity",
    name: activity.routeName,
    createdAt: new Date(activity.endedAt).toISOString(),
    distance: activity.distance,
    gain: activity.gain,
    high: activity.high,
    low: activity.low,
    sport: activity.sport,
    elapsed: activity.elapsed,
    points: serializeRoutePoints(activity.points)
  };
}

async function saveTrack(track) {
  state.tracks = [track, ...state.tracks.filter((item) => item.id !== track.id)];
  renderTrackList();
  await idbPut("tracks", track);
  return track;
}

function loadTrack(track) {
  state.route = buildRoute(track.points);
  state.routeName = track.name;
  state.currentProgress = 0.05;
  $("#feed-title").textContent = state.routeName;
  $("#route-title").textContent = `${state.routeName}路线`;
  renderStats();
  renderTeam();
  calculateWeatherSegments({ toastOnFallback: true });
  state.navMode = "2d";
  state.navMapPan = { x: 0, y: 0 };
  renderNavMode();
  switchView("record");
  showToast("轨迹已载入，已进入地图");
}

function renderTrackList() {
  const list = $("#trackList");
  if (!list) return;

  $$("#trackTabs .mode").forEach((button) => {
    button.classList.toggle("active", button.dataset.trackTab === state.activeTrackTab);
  });

  const tracks = state.tracks
    .filter((track) => track.type === state.activeTrackTab)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  if (tracks.length === 0) {
    list.innerHTML = `<div class="empty-row">${state.activeTrackTab === "imported" ? "暂无导入轨迹" : "暂无运动轨迹"}</div>`;
    return;
  }

  list.innerHTML = tracks
    .map((track) => `
      <div class="track-row">
        <div>
          <strong>${escapeHtml(track.name)}</strong>
          <span>${formatKm(track.distance, 2)} km · +${Math.round(track.gain)} m · ${new Date(track.createdAt).toLocaleDateString("zh-CN")}</span>
        </div>
        <button type="button" data-load-track="${escapeHtml(track.id)}">载入</button>
      </div>
    `)
    .join("");

  $$("[data-load-track]").forEach((button) => {
    button.addEventListener("click", () => {
      const track = state.tracks.find((item) => item.id === button.dataset.loadTrack);
      if (track) loadTrack(track);
    });
  });
}

function renderCheckpoints() {
  const list = $("#checkpointList");
  if (!list) return;

  const routeCheckins = state.checkins
    .filter((checkin) => checkin.routeName === state.routeName)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, 6);

  if (routeCheckins.length === 0) {
    list.innerHTML = '<div class="empty-row">暂无打卡</div>';
    return;
  }

  list.innerHTML = routeCheckins
    .map((checkin) => {
      const photoUrl = checkin.photo ? URL.createObjectURL(checkin.photo) : "";
      return `
        <div class="checkpoint-row">
          <div>
            <strong>${formatKm(checkin.distance || 0, 2)} km</strong>
            <span>${new Date(checkin.createdAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })} · ${Math.round(checkin.ele || state.route.low)} m${checkin.note ? ` · ${escapeHtml(checkin.note)}` : ""}</span>
          </div>
          ${photoUrl ? `<img class="checkpoint-thumb" src="${photoUrl}" alt="打卡照片">` : '<span class="risk-badge">位置</span>'}
        </div>
      `;
    })
    .join("");
}

async function handleCheckin() {
  if (!state.recording || !state.gpsLastFix) {
    showToast("开始记录后才能打卡");
    return;
  }

  state.pendingCheckinFix = { ...state.gpsLastFix };
  $("#checkinComposer").hidden = false;
  $("#checkinTextInput").focus();
}

function cancelCheckin() {
  state.pendingCheckinFix = null;
  $("#checkinComposer").hidden = true;
  $("#checkinPhotoInput").value = "";
  $("#checkinTextInput").value = "";
}

async function saveCheckinFromComposer() {
  const fix = state.pendingCheckinFix || state.gpsLastFix;
  if (!state.recording || !fix) {
    showToast("开始记录后才能打卡");
    return;
  }

  const photo = $("#checkinPhotoInput").files?.[0] || null;
  const checkin = {
    id: createId("checkin"),
    routeName: state.routeName,
    createdAt: new Date().toISOString(),
    lat: fix.lat,
    lon: fix.lon,
    ele: state.gpsAltitude ?? fix.ele,
    distance: state.recordDistance,
    remaining: state.gpsRemaining,
    note: $("#checkinTextInput").value.trim(),
    photo,
    photoName: photo?.name || ""
  };

  state.checkins = [checkin, ...state.checkins];
  renderCheckpoints();
  drawNavMap();
  await idbPut("checkins", checkin);
  cancelCheckin();
  showToast("打卡已保存");
}

function renderAuthStatus() {
  const status = $("#authStatus");
  if (!status) return;
  status.textContent = state.authUser?.phone ? `已登录 ${state.authUser.phone}` : "未登录";
}

async function authRequest(path, body) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    credentials: "same-origin"
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "认证失败");
  return payload;
}

async function handlePasswordAuth(mode) {
  const phone = $("#authPhoneInput").value.trim();
  const password = $("#authPasswordInput").value;
  if (!phone || password.length < 6) {
    showToast("请输入手机号和至少 6 位密码");
    return;
  }

  try {
    const payload = await authRequest(mode === "register" ? "/api/auth/register" : "/api/auth/login", {
      phone,
      password
    });
    state.authUser = payload.user;
    await idbPut("auth", {
      id: "session",
      user: payload.user,
      token: payload.token,
      updatedAt: new Date().toISOString()
    });
    renderAuthStatus();
    showToast(mode === "register" ? "注册成功" : "登录成功");
  } catch (error) {
    showToast(error.message || "认证失败");
  }
}

async function handleWechatLogin() {
  try {
    const response = await fetch("/api/auth/wechat/url", { credentials: "same-origin" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "微信登录未配置");
    window.location.href = payload.url;
  } catch (error) {
    showToast(error.message || "微信登录未配置");
  }
}

async function loadLocalData() {
  try {
    const [tracks, checkins, authItems] = await Promise.all([
      idbGetAll("tracks"),
      idbGetAll("checkins"),
      idbGetAll("auth")
    ]);
    state.tracks = tracks || [];
    state.checkins = checkins || [];
    state.authUser = authItems.find((item) => item.id === "session")?.user || null;
    renderTrackList();
    renderCheckpoints();
    renderAuthStatus();
  } catch (error) {
    showToast("本地数据读取失败");
  }
}

function switchView(viewName) {
  state.activeView = viewName;
  $$(".view").forEach((view) => view.classList.toggle("active", view.dataset.view === viewName));
  $$(".tab").forEach((tab) => {
    const isActive = tab.dataset.tabTarget === viewName || (viewName === "summary" && tab.dataset.tabTarget === "record");
    tab.classList.toggle("active", isActive);
  });

  requestAnimationFrame(() => {
    if (viewName === "route") {
      drawRouteMap();
      drawElevationProfile();
    }
    if (viewName === "team") drawTeamMap();
    if (viewName === "record") {
      renderNavMode();
      renderNavigationFrame();
    }
    if (viewName === "summary") renderSummary();
  });
}

function animateWeather() {
  state.weatherMotion += 1;
  if (state.activeView === "route") {
    drawRouteMap();
  }
  if (state.activeView === "record" && state.navMode === "3d" && !state.videoExporting) {
    drawNav3d();
  }
  if (state.activeView === "summary" && state.lastActivity && !state.videoExporting) {
    const loopProgress = (state.weatherMotion % 180) / 179;
    const orbit = -0.82 + Math.sin(state.weatherMotion / 70) * 0.34;
    drawRoute3dFrame(loopProgress, orbit, state.lastActivity);
  }
  state.animationFrame = requestAnimationFrame(animateWeather);
}

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 2400);
}

function parseGpx(text) {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  const parseError = doc.querySelector("parsererror");
  if (parseError) throw new Error("GPX 解析失败");

  const nodes = Array.from(doc.querySelectorAll("trkpt, rtept"));
  const points = nodes
    .map((node, index) => ({
      lat: Number(node.getAttribute("lat")),
      lon: Number(node.getAttribute("lon")),
      ele: Number(node.querySelector("ele")?.textContent || 1000 + index * 8)
    }))
    .filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lon));

  if (points.length < 2) throw new Error("轨迹点不足");
  return simplifyPoints(points, 520);
}

function simplifyPoints(points, maxPoints) {
  if (points.length <= maxPoints) return points;
  const step = Math.ceil(points.length / maxPoints);
  const simplified = points.filter((_, index) => index % step === 0);
  const last = points[points.length - 1];
  if (simplified[simplified.length - 1] !== last) simplified.push(last);
  return simplified;
}

function handleGpxUpload(file) {
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const points = parseGpx(String(reader.result));
      state.route = buildRoute(points);
      state.routeName = file.name.replace(/\.gpx$/i, "");
      state.currentProgress = 0.05;
      $("#feed-title").textContent = state.routeName;
      $("#route-title").textContent = `${state.routeName}路线`;
      renderStats();
      calculateWeatherSegments({ toastOnFallback: true });
      renderTeam();
      await saveTrack(routeToTrack("imported", state.routeName, state.route));
      state.navMode = "2d";
      state.navMapPan = { x: 0, y: 0 };
      renderNavMode();
      switchView("record");
      showToast("轨迹已加载，已进入地图");
    } catch (error) {
      showToast(error.message || "轨迹加载失败");
    }
  };
  reader.readAsText(file);
}

async function searchLocation() {
  const input = $("#locationSearchInput");
  const query = input.value.trim();
  if (!query) {
    showToast("请输入地点");
    return;
  }

  try {
    showToast("正在获取经纬度");
    const response = await fetch(`/api/geocode?q=${encodeURIComponent(query)}`);
    if (!response.ok) throw new Error("地点查询失败");
    const payload = await response.json();
    const location = payload.locations?.[0];
    if (!location) throw new Error("没有找到地点");

    moveRouteTo(location.lat, location.lon);
    state.routeName = location.name || query;
    $("#feed-title").textContent = state.routeName;
    $("#route-title").textContent = `${state.routeName}路线`;
    renderStats();
    renderTeam();
    await calculateWeatherSegments({ toastOnFallback: true });
    showToast(`${state.routeName} · ${location.lat.toFixed(4)}, ${location.lon.toFixed(4)}`);
  } catch (error) {
    showToast(error.message || "地点查询失败");
  }
}

async function requestInitialGpsFix() {
  return requestCurrentPosition({
    enableHighAccuracy: true,
    maximumAge: 0,
    timeout: 12000
  });
}

function gpsErrorMessage(error) {
  const messages = {
    1: "需要定位权限才能开始记录",
    2: "定位失败",
    3: "定位超时"
  };
  return messages[error?.code] || error?.message || "定位无法使用";
}

function renderRecordControls() {
  const goButton = $("#recordButton");
  const pauseButton = $("#pauseRecordButton");
  const finishButton = $("#finishRecordButton");
  const checkinButton = $("#checkinButton");
  const dock = $("#recordBottomDock");
  const mask = $("#recordStartMask");

  goButton.classList.toggle("active", state.recording && !state.recordPaused);
  goButton.textContent = !state.recording ? "Go!" : state.recordPaused ? "继续" : "记录中";
  pauseButton.disabled = !state.recording;
  pauseButton.textContent = state.recordPaused ? "继续" : "暂停";
  finishButton.disabled = !state.recording;
  checkinButton.disabled = !state.recording || state.recordPaused;
  dock.hidden = !state.recording;
  mask.classList.toggle("hidden", state.recording);
  goButton.hidden = state.recording;
  finishButton.textContent = state.recording ? "长按取消" : "取消";
}

async function startRecording() {
  if (state.recordCountdownActive || state.recording) return;
  state.recordCountdownActive = true;
  const mask = $("#recordStartMask");
  const countdown = $("#recordCountdown");
  const goButton = $("#recordButton");
  let firstPosition;
  try {
    $("#navStatus").textContent = "正在获取定位";
    firstPosition = await requestInitialGpsFix();
  } catch (error) {
    $("#navStatus").textContent = "定位未授权";
    state.recordCountdownActive = false;
    goButton.textContent = "Go!";
    goButton.hidden = false;
    countdown.hidden = true;
    mask.classList.remove("hidden");
    $("#recordBottomDock").hidden = true;
    showToast(gpsErrorMessage(error));
    return;
  }

  goButton.hidden = true;
  countdown.hidden = false;
  for (const step of ["3", "2", "1"]) {
    countdown.textContent = step;
    await new Promise((resolve) => setTimeout(resolve, 700));
  }

  countdown.textContent = "GO!";
  await new Promise((resolve) => setTimeout(resolve, 420));
  countdown.hidden = true;

  const firstFix = pointFromPosition(firstPosition);
  state.lockedSport = state.selectedSport;
  state.lastActivity = null;
  state.recording = true;
  state.recordPaused = false;
  state.recordPausedAt = 0;
  state.recordPausedMs = 0;
  state.recordElapsed = 0;
  state.recordDistance = 0;
  state.recordStartedAt = Date.now();
  state.currentProgress = 0;
  state.gpsTrail = [firstFix];
  state.gpsLastFix = firstFix;
  state.gpsSpeedKmh = firstFix.speed ?? 0;
  state.gpsHeading = firstFix.heading;
  state.gpsAltitude = firstFix.hasAltitude ? firstFix.ele : null;
  state.maxAltitude = firstFix.hasAltitude ? firstFix.ele : state.route.high;
  state.gpsAccuracy = firstFix.accuracy;
  const firstRouteMatch = nearestRoutePosition(firstFix);
  state.gpsRemaining = firstRouteMatch.remaining;
  state.currentProgress = firstRouteMatch.progress;
  renderSportPicker();
  renderNavMode();
  renderRecordControls();
  startGpsTracking();
  updateRecording();
  state.recordTimer = setInterval(updateRecording, 1000);
  state.recordCountdownActive = false;
  showToast("已开始记录");
}

function pauseRecording() {
  if (!state.recording || state.recordPaused) return;
  clearInterval(state.recordTimer);
  stopGpsTracking();
  state.recordPaused = true;
  state.recordPausedAt = Date.now();
  renderRecordControls();
  $("#navStatus").textContent = "已暂停";
}

function resumeRecording() {
  if (!state.recording || !state.recordPaused) return;
  state.recordPausedMs += Date.now() - state.recordPausedAt;
  state.recordPausedAt = 0;
  state.recordPaused = false;
  startGpsTracking();
  updateRecording();
  state.recordTimer = setInterval(updateRecording, 1000);
  renderRecordControls();
  showToast("继续记录");
}

function togglePauseRecording() {
  if (state.recordPaused) {
    resumeRecording();
  } else {
    pauseRecording();
  }
}

async function finishRecording() {
  if (!state.recording) return;
  clearInterval(state.recordTimer);
  stopGpsTracking();
  state.recording = false;
  state.recordPaused = false;
  state.lastActivity = getActivitySnapshot();
  try {
    await saveTrack(activityToTrack(state.lastActivity));
  } catch (error) {
    showToast("运动轨迹保存失败");
  }
  state.lockedSport = null;
  renderSportPicker();
  renderNavMode();
  renderRecordControls();
  renderSummary(state.lastActivity);
  switchView("summary");
  showToast("活动已保存，可导出结算");
}

function startCancelHold() {
  if (!state.recording || state.cancelHoldTimer) return;
  const button = $("#finishRecordButton");
  state.cancelHoldStartedAt = performance.now();
  button.classList.add("holding");
  button.style.setProperty("--hold-progress", "0%");

  const tick = (now) => {
    const progress = Math.min(1, (now - state.cancelHoldStartedAt) / 3000);
    button.style.setProperty("--hold-progress", `${Math.round(progress * 100)}%`);
    if (progress >= 1) {
      clearCancelHold();
      finishRecording();
      return;
    }
    state.cancelHoldFrame = requestAnimationFrame(tick);
  };

  state.cancelHoldFrame = requestAnimationFrame(tick);
  state.cancelHoldTimer = setTimeout(() => {
    clearCancelHold();
    finishRecording();
  }, 3100);
}

function clearCancelHold() {
  clearTimeout(state.cancelHoldTimer);
  cancelAnimationFrame(state.cancelHoldFrame);
  state.cancelHoldTimer = null;
  state.cancelHoldFrame = 0;
  const button = $("#finishRecordButton");
  button.classList.remove("holding");
  button.style.removeProperty("--hold-progress");
}

async function toggleRecording() {
  if (!state.recording) {
    await startRecording();
  } else if (state.recordPaused) {
    resumeRecording();
  }
}

function startGpsTracking() {
  if (state.gpsWatchId != null) stopGpsTracking();

  startPositionWatch(
    (position) => {
      if (!state.recording || state.recordPaused) return;
      const fix = pointFromPosition(position);
      const derivedSpeed = fix.speed != null ? fix.speed : calculateTrailSpeedKmh(fix);
      state.gpsLastFix = fix;
      state.gpsTrail.push(fix);
      if (state.gpsTrail.length > 2000) state.gpsTrail.shift();
      state.gpsSpeedKmh = derivedSpeed;
      if (Number.isFinite(fix.heading)) state.gpsHeading = fix.heading;
      if (fix.hasAltitude) {
        state.gpsAltitude = fix.ele;
        state.maxAltitude = Math.max(state.maxAltitude ?? fix.ele, fix.ele);
      }
      state.gpsAccuracy = fix.accuracy;
      const routeMatch = nearestRoutePosition(fix);
      state.gpsRemaining = routeMatch.remaining;
      state.currentProgress = routeMatch.progress;
      scheduleTeamLocationSync(fix);
      renderNavigationFrame();
      if (state.navMode === "3d") drawNav3d();
    },
    (error) => {
      showToast(gpsErrorMessage(error));
    },
    {
      enableHighAccuracy: true,
      maximumAge: 1000,
      timeout: 10000
    }
  )
    .then((watchHandle) => {
      state.gpsWatchId = watchHandle;
      renderNavSourceLabel();
    })
    .catch((error) => {
      state.gpsWatchId = null;
      showToast(gpsErrorMessage(error));
    });
}

function stopGpsTracking() {
  stopPositionWatch(state.gpsWatchId).catch(() => {});
  state.gpsWatchId = null;
}

function updateRecording() {
  if (!state.recording || state.recordPaused) return;
  state.recordElapsed = Math.floor((Date.now() - state.recordStartedAt - state.recordPausedMs) / 1000);
  const gpsRoute = buildGpsRoute();
  const activityDistance = gpsRoute?.distance || state.recordDistance;
  state.recordDistance = activityDistance || state.recordDistance;
  const routePoint = state.gpsLastFix ? pointFromFix(state.gpsLastFix) : pointAtProgress(state.route, state.currentProgress);
  const speedPulse = state.gpsSpeedKmh || 0;
  const paceSeconds = state.recordDistance > 0 ? state.recordElapsed / (state.recordDistance / 1000) : 0;
  const pace = paceSeconds
    ? `${Math.floor(paceSeconds / 60)}'${String(Math.floor(paceSeconds % 60)).padStart(2, "0")}"`
    : "--";

  $("#recordTime").textContent = formatClock(state.recordElapsed);
  $("#recordDistance").textContent = `${formatKm(state.recordDistance, 2)} km`;
  $("#recordSpeed").textContent = speedPulse.toFixed(1);
  $("#recordElevation").textContent = Math.round(state.gpsAltitude ?? routePoint.ele);
  $("#recordPace").textContent = `${pace} /km`;
  $("#navDistance").textContent = formatKm(state.recordDistance, 1);
  $("#navRemaining").textContent = formatKm(state.gpsRemaining || Math.max(0, state.route.distance - state.recordDistance), 1);
  $("#navSpeed").textContent = speedPulse.toFixed(1);
  setText("#navAvgSpeed", state.recordElapsed > 0 ? ((state.recordDistance / 1000) / (state.recordElapsed / 3600)).toFixed(1) : "0.0");
  $("#navElevation").textContent = `${Math.round(state.gpsAltitude ?? routePoint.ele)}/${Math.round(state.maxAltitude ?? state.route.high)}`;
  $("#offRouteLabel").textContent = `${Math.round(state.gpsAccuracy ?? Math.abs(Math.sin(state.recordElapsed / 45)) * 23)} m`;

  if (!state.gpsLastFix) {
    state.gpsRemaining = Math.max(0, state.route.distance - state.recordDistance);
    state.currentProgress = state.route.distance ? Math.min(0.98, state.recordDistance / state.route.distance) : 0;
  }
  members[0].progress = state.currentProgress;
  members[0].freshness = "现在";
  drawRouteMap();
  drawElevationProfile();
  drawNavMap();
  if (state.navMode === "3d") drawNav3d();
  renderTeam();
  renderNavigationFrame();
}

function buildGpx(activity = getCurrentActivity()) {
  const startedAt = new Date(activity.startedAt).toISOString();
  const points = activity.points
    .map((point, index) => {
      const time = point.time
        ? new Date(point.time).toISOString()
        : new Date(Date.parse(startedAt) + (activity.points.length > 1 ? index / (activity.points.length - 1) : 0) * activity.elapsed * 1000).toISOString();
      return `      <trkpt lat="${point.lat.toFixed(6)}" lon="${point.lon.toFixed(6)}"><ele>${Math.round(point.ele)}</ele><time>${time}</time></trkpt>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Xiangye" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <name>${escapeXml(`${activity.routeName} ${sportLabel(activity.sport)}`)}</name>
    <trkseg>
${points}
    </trkseg>
  </trk>
</gpx>`;
}

function exportGpx() {
  const activity = state.recording ? getActivitySnapshot() : getCurrentActivity();
  const gpx = buildGpx(activity);
  const blob = new Blob([gpx], { type: "application/gpx+xml" });
  downloadBlob(blob, `xiangye-${safeFilename(activity.routeName)}-${Date.now()}.gpx`);
  showToast("GPX 已导出");
}

async function exportSummaryVideo() {
  if (!("MediaRecorder" in window) || !route3dCanvas.captureStream) {
    showToast("当前浏览器不支持视频导出");
    return;
  }

  const button = $("#exportVideoButton");
  const activity = getCurrentActivity();
  const mimeType = [
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm"
  ].find((type) => MediaRecorder.isTypeSupported(type));
  if (!mimeType) {
    showToast("当前浏览器不支持 WebM 导出");
    return;
  }

  const stream = route3dCanvas.captureStream(30);
  const recorder = new MediaRecorder(stream, { mimeType });
  const chunks = [];
  const durationMs = 6200;
  const startedAt = performance.now();

  state.videoExporting = true;
  button.disabled = true;
  button.textContent = "正在生成";
  $("#summaryVideoStatus").textContent = "录制中";

  try {
    drawRoute3dFrame(0, -0.86, activity);
    recorder.ondataavailable = (event) => {
      if (event.data?.size) chunks.push(event.data);
    };

    const done = new Promise((resolve) => {
      recorder.onstop = resolve;
    });

    recorder.start();

    await new Promise((resolve) => {
      function frame(now) {
        const t = Math.min(1, (now - startedAt) / durationMs);
        const eased = 1 - (1 - t) ** 3;
        drawRoute3dFrame(eased, -0.86 + Math.sin(t * Math.PI * 2) * 0.38, activity);
        if (t < 1) {
          requestAnimationFrame(frame);
        } else {
          resolve();
        }
      }
      requestAnimationFrame(frame);
    });

    recorder.stop();
    await done;

    const blob = new Blob(chunks, { type: recorder.mimeType || mimeType });
    downloadBlob(blob, `xiangye-3d-${safeFilename(activity.routeName)}-${Date.now()}.webm`);
    showToast("3D 视频已导出");
  } catch (error) {
    showToast("3D 视频导出失败");
  } finally {
    stream.getTracks().forEach((track) => track.stop());
    state.videoExporting = false;
    drawRoute3dFrame(1, -0.72, activity);
    $("#summaryVideoStatus").textContent = "可导出 WebM";
    button.disabled = false;
    button.textContent = "导出 3D 视频";
  }
}

function bindEvents() {
  bindNavMapDrag();

  $$("[data-tab-target]").forEach((element) => {
    element.addEventListener("click", () => switchView(element.dataset.tabTarget));
  });

  $("#downloadMapButton").addEventListener("click", async () => {
    try {
      const status = await downloadOfflineMapPack({
        routeName: state.routeName,
        weather: state.weatherSource,
        weatherUpdatedAt: state.weatherUpdatedAt,
        segmentCount: state.weatherSegments.length,
        distanceMeters: state.route.distance,
        estimatedTileCount: estimateOfflineTileCount(),
        bounds: getRouteBounds(),
        weatherCacheMetadata: state.weatherCacheMetadata
      });
      applyOfflineMapStatus(status);
      renderStats();
      showToast(status.source === "capacitor-filesystem" ? "离线地图包与天气索引已写入原生缓存" : "离线地图包索引已缓存到本地");
    } catch {
      showToast("离线地图缓存失败，请稍后重试");
    }
  });

  $("#syncWeatherButton").addEventListener("click", () => {
    calculateWeatherSegments({ toastOnFallback: true });
    showToast("天气已同步");
  });

  $("#alertLeadInput").addEventListener("input", (event) => {
    state.alertLeadHours = Number(event.target.value || 3);
    calculateWeatherSegments({ showLoading: false, toastOnFallback: true });
  });

  $("#gpxInput").addEventListener("change", (event) => {
    const file = event.target.files?.[0];
    if (file) handleGpxUpload(file);
  });

  $("#locationSearchButton").addEventListener("click", searchLocation);
  $("#locationSearchInput").addEventListener("keydown", (event) => {
    if (event.key === "Enter") searchLocation();
  });

  $$("#sportPicker .sport").forEach((button) => {
    button.addEventListener("click", () => {
      if (state.recording) {
        showToast("运动开始后不可切换运动");
        return;
      }
      state.selectedSport = button.dataset.sport;
      renderSportPicker();
      renderTeam();
      calculateWeatherSegments({ toastOnFallback: true });
      showToast(`已切换到${sportLabel()}模式`);
    });
  });

  $("#checkinButton").addEventListener("click", handleCheckin);
  $("#recordTrackInput").addEventListener("change", (event) => {
    const file = event.target.files?.[0];
    if (file) handleGpxUpload(file);
  });
  $("#mapModeToggle").addEventListener("click", () => {
    state.navMode = state.navMode === "2d" ? "3d" : "2d";
    renderNavMode();
  });
  $("#pauseRecordButton").addEventListener("click", togglePauseRecording);
  $("#finishRecordButton").addEventListener("pointerdown", startCancelHold);
  ["pointerup", "pointerleave", "pointercancel"].forEach((eventName) => {
    $("#finishRecordButton").addEventListener(eventName, clearCancelHold);
  });
  $("#teamActionButton").addEventListener("click", () => {
    switchView("team");
    showToast(`${sportLabel()}组队地图已打开`);
  });
  $("#saveCheckinButton").addEventListener("click", saveCheckinFromComposer);
  $("#cancelCheckinButton").addEventListener("click", cancelCheckin);
  $("#checkinPhotoInput").addEventListener("change", (event) => {
    state.selectedPhotoFile = event.target.files?.[0] || null;
    if (state.selectedPhotoFile) showToast("打卡图片已选择");
  });

  $$("#posterTemplatePicker .mode").forEach((button) => {
    button.addEventListener("click", () => {
      state.posterTemplate = button.dataset.posterTemplate;
      $$("#posterTemplatePicker .mode").forEach((item) => item.classList.toggle("active", item === button));
      drawSummaryPoster(getCurrentActivity());
    });
  });

  ["posterTitleInput", "posterSubtitleInput"].forEach((id) => {
    $(`#${id}`).addEventListener("input", () => drawSummaryPoster(getCurrentActivity()));
  });
  ["posterShowMapToggle", "posterShowStatsToggle"].forEach((id) => {
    $(`#${id}`).addEventListener("change", () => drawSummaryPoster(getCurrentActivity()));
  });

  $("#myTrackImportInput")?.addEventListener("change", (event) => {
    const file = event.target.files?.[0];
    if (file) handleGpxUpload(file);
  });

  $$("#trackTabs .mode").forEach((button) => {
    button.addEventListener("click", () => {
      state.activeTrackTab = button.dataset.trackTab;
      renderTrackList();
    });
  });

  $("#authLoginButton")?.addEventListener("click", () => handlePasswordAuth("login"));
  $("#authRegisterButton")?.addEventListener("click", () => handlePasswordAuth("register"));
  $("#wechatLoginButton")?.addEventListener("click", handleWechatLogin);

  $("#recordButton").addEventListener("click", toggleRecording);
  $("#exportGpxButton").addEventListener("click", exportGpx);
  $("#exportSummaryGpxButton").addEventListener("click", exportGpx);
  $("#exportPosterButton").addEventListener("click", () => {
    const activity = getCurrentActivity();
    drawSummaryPoster(activity);
    downloadCanvasPng(summaryCanvas, `xiangye-poster-${safeFilename(activity.routeName)}-${Date.now()}.png`);
  });
  $("#exportVideoButton").addEventListener("click", exportSummaryVideo);

  $("#createTeamButton").addEventListener("click", () => {
    $("#teamCodeInput").value = `XY-${Math.floor(1000 + Math.random() * 9000)}`;
    showToast(`${sportLabel()}队伍已创建`);
  });

  $("#joinTeamButton").addEventListener("click", () => {
    showToast(`已加入 ${$("#teamCodeInput").value || "队伍"} · ${sportLabel()}`);
  });

  $("#shareLocationToggle")?.addEventListener("change", async (event) => {
    const enabled = Boolean(event.target.checked);
    state.teamShareEnabled = enabled;
    renderTeam();
    try {
      await setTeamLocationSharing(enabled);
      showToast(enabled ? "已开启队伍位置共享" : "已关闭队伍位置共享");
    } catch {
      state.teamShareEnabled = !enabled;
      event.target.checked = state.teamShareEnabled;
      renderTeam();
      showToast("位置共享状态更新失败");
    }
  });

  window.addEventListener("resize", () => {
    drawRouteMap();
    drawElevationProfile();
    drawTeamMap();
    if (state.activeView === "record") renderNavMode();
  });
}

function tickTeam() {
  members.slice(1).forEach((member, index) => {
    const delta = (sportSpeed() / 9000) * (1 + index * 0.18);
    member.progress = Math.min(0.98, member.progress + delta);
  });
  renderTeam();
  if (state.activeView === "route") drawRouteMap();
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}

function init() {
  bindEvents();
  renderNavSourceLabel();
  renderSportPicker();
  renderStats();
  calculateWeatherSegments({ toastOnFallback: true });
  renderTeam();
  renderNavMode();
  renderNavigationFrame();
  renderRecordControls();
  loadLocalData();
  drawRouteMap();
  drawElevationProfile();
  hydrateBridgeState();
  setInterval(tickTeam, 10000);
  animateWeather();
  registerServiceWorker();
}

init();
