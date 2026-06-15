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
  mapDownloaded: localStorage.getItem("xiangye.offlineMap") === "ready",
  terrainDownloaded: localStorage.getItem("xiangye.terrain") === "ready",
  activeView: "feed",
  selectedSport: "hike",
  recording: false,
  recordStartedAt: 0,
  recordElapsed: 0,
  recordDistance: 0,
  recordTimer: null,
  currentProgress: 0.42,
  alertLeadHours: 3,
  weatherRequestId: 0,
  animationFrame: 0,
  weatherMotion: 0
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

const mapCanvas = $("#mapCanvas");
const teamCanvas = $("#teamCanvas");
const elevationCanvas = $("#elevationCanvas");
const mapContext = mapCanvas.getContext("2d");
const teamContext = teamCanvas.getContext("2d");
const elevationContext = elevationCanvas.getContext("2d");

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

function formatClock(totalSeconds) {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = Math.floor(totalSeconds % 60);
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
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

function drawLocationMarker(context, x, y, color) {
  context.fillStyle = color;
  context.beginPath();
  context.arc(x, y, 10, 0, Math.PI * 2);
  context.fill();
  context.lineWidth = 4;
  context.strokeStyle = "#ffffff";
  context.stroke();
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
  return { hike: 4.4, run: 8.8, ride: 18, ski: 12 }[state.selectedSport] || 4.4;
}

function buildWeatherSamples() {
  const averageKmh = { hike: 4.4, run: 8.8, ride: 18, ski: 12 }[state.selectedSport] || 4.4;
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

async function fetchOpenEpiWeather(samples) {
  const response = await fetch("/api/weather/route", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ samples })
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || "OpenEPI weather request failed");
  }

  return response.json();
}

async function calculateWeatherSegments(options = {}) {
  const requestId = state.weatherRequestId + 1;
  state.weatherRequestId = requestId;
  const samples = buildWeatherSamples();
  const shouldShowLoading = options.showLoading !== false;

  if (shouldShowLoading) {
    $("#topWeatherAlert").textContent = "正在通过 OpenEPI 同步路线天气";
    $("#heroWeather").textContent = "OpenEPI 同步中";
  }

  try {
    const payload = await fetchOpenEpiWeather(samples);
    if (requestId !== state.weatherRequestId) return;
    state.weatherSegments = payload.segments;
    state.weatherSource = payload.source || "openepi";
    state.weatherUpdatedAt = payload.updatedAt || new Date().toISOString();
  } catch (error) {
    if (requestId !== state.weatherRequestId) return;
    state.weatherSegments = calculateLocalWeatherSegments(samples);
    state.weatherSource = "local";
    state.weatherUpdatedAt = new Date().toISOString();
    if (options.toastOnFallback) {
      showToast("OpenEPI 暂不可用，已使用本地天气估算");
    }
  }

  renderWeather();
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
      const source = segment.source === "openepi" ? "OpenEPI" : "本地估算";
      const rain = Number(segment.rain || 0) > 0 ? ` · 降水 ${segment.rain}mm` : "";
      const fog = Number(segment.fog || 0) > 0 ? ` · 雾 ${segment.fog}%` : "";
      return `
        <div class="segment-row">
          <div>
            <strong>${fromKm}-${toKm} km</strong>
            <span>${arrival} 到达 · ${source} · ${segment.temperature}°C · 风 ${segment.wind} km/h${rain}${fog}</span>
          </div>
          <span class="risk-badge ${segment.type}">${segmentLabel(segment.type)}</span>
        </div>
      `;
    })
    .join("");

  const updatedAt = state.weatherUpdatedAt ? new Date(state.weatherUpdatedAt) : new Date();
  const sourceText = state.weatherSource === "openepi" ? "OpenEPI" : "本地";
  $("#weatherUpdated").textContent = `${sourceText} ${updatedAt.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit"
  })}`;
}

function renderStats() {
  const slopeStats = getSlopeStats(state.route);
  $("#heroDistance").textContent = `${formatKm(state.route.distance, 1)} km`;
  $("#heroGain").textContent = `+${Math.round(state.route.gain)} m`;
  $("#routeDistance").textContent = formatKm(state.route.distance, 1);
  $("#routeGain").textContent = Math.round(state.route.gain);
  $("#routeHigh").textContent = Math.round(state.route.high);
  $("#routeLow").textContent = Math.round(state.route.low);
  $("#routeSteepest").textContent = Math.round(slopeStats.steepestGrade);
  $("#routeDescent").textContent = Math.round(slopeStats.descent);
  $("#offlineStatus").textContent = state.mapDownloaded ? "已下载" : "未下载";
  $("#mapPackLabel").textContent = state.mapDownloaded ? "地图+高程" : "未缓存";
  $("#terrainStatus").textContent = state.terrainDownloaded ? "离线高程" : "轨迹高程";
  renderSlopeList(slopeStats.segments);
  drawElevationProfile();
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
  $("#teamCount").textContent = `${members.length - 1} 在线`;
  $("#teamPreview").innerHTML = members
    .slice(1)
    .map((member) => `<span class="team-pill">${member.name} · ${Math.round(member.progress * 100)}%</span>`)
    .join("");

  $("#memberList").innerHTML = members
    .map((member) => {
      const km = formatKm(member.progress * state.route.distance, 1);
      return `
        <div class="member-row">
          <div>
            <strong>${member.name}</strong>
            <span>${km} km · ${member.freshness} · 电量 ${member.battery}%</span>
          </div>
          <span class="risk-badge" style="background:${member.color}">${Math.round(member.progress * 100)}%</span>
        </div>
      `;
    })
    .join("");

  drawTeamMap();
}

function switchView(viewName) {
  state.activeView = viewName;
  $$(".view").forEach((view) => view.classList.toggle("active", view.dataset.view === viewName));
  $$(".tab").forEach((tab) => tab.classList.toggle("active", tab.dataset.tabTarget === viewName));

  requestAnimationFrame(() => {
    if (viewName === "route") {
      drawRouteMap();
      drawElevationProfile();
    }
    if (viewName === "team") drawTeamMap();
  });
}

function animateWeather() {
  state.weatherMotion += 1;
  if (state.activeView === "route") {
    drawRouteMap();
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
  reader.onload = () => {
    try {
      const points = parseGpx(String(reader.result));
      state.route = buildRoute(points);
      state.routeName = file.name.replace(/\.gpx$/i, "");
      state.currentProgress = 0.05;
      renderStats();
      calculateWeatherSegments({ toastOnFallback: true });
      renderTeam();
      showToast("轨迹已加载");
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

function toggleRecording() {
  state.recording = !state.recording;
  const button = $("#recordButton");
  button.classList.toggle("active", state.recording);
  button.textContent = state.recording ? "结束记录" : "开始记录";

  if (state.recording) {
    state.recordStartedAt = Date.now() - state.recordElapsed * 1000;
    state.recordTimer = setInterval(updateRecording, 1000);
    showToast("已开始低耗电记录");
  } else {
    clearInterval(state.recordTimer);
    showToast("活动已保存");
  }
}

function updateRecording() {
  const sportSpeed = { hike: 4.6, run: 9.2, ride: 19, ski: 14 }[state.selectedSport];
  state.recordElapsed = Math.floor((Date.now() - state.recordStartedAt) / 1000);
  state.recordDistance = (sportSpeed * 1000 * state.recordElapsed) / 3600;
  state.currentProgress = Math.min(0.98, state.recordDistance / state.route.distance);

  const speedPulse = sportSpeed + Math.sin(state.recordElapsed / 17) * 0.8;
  const routePoint = pointAtProgress(state.route, state.currentProgress);
  const paceSeconds = state.recordDistance > 0 ? state.recordElapsed / (state.recordDistance / 1000) : 0;
  const pace = paceSeconds
    ? `${Math.floor(paceSeconds / 60)}'${String(Math.floor(paceSeconds % 60)).padStart(2, "0")}"`
    : "--";

  $("#recordTime").textContent = formatClock(state.recordElapsed);
  $("#recordDistance").textContent = `${formatKm(state.recordDistance, 2)} km`;
  $("#recordSpeed").textContent = speedPulse.toFixed(1);
  $("#recordElevation").textContent = Math.round(routePoint.ele);
  $("#recordPace").textContent = `${pace} /km`;
  $(".record-dial").style.setProperty("--progress", `${Math.min(360, state.currentProgress * 360)}deg`);
  $("#offRouteLabel").textContent = `${Math.round(Math.abs(Math.sin(state.recordElapsed / 45)) * 23)} m`;

  members[0].progress = state.currentProgress;
  members[0].freshness = "现在";
  drawRouteMap();
  drawElevationProfile();
  renderTeam();
}

function exportGpx() {
  const startedAt = new Date(Date.now() - Math.max(1, state.recordElapsed) * 1000).toISOString();
  const points = state.route.points
    .map((point, index) => {
      const time = new Date(Date.parse(startedAt) + index * 30000).toISOString();
      return `      <trkpt lat="${point.lat.toFixed(6)}" lon="${point.lon.toFixed(6)}"><ele>${Math.round(point.ele)}</ele><time>${time}</time></trkpt>`;
    })
    .join("\n");

  const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Xiangye" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <name>向野活动</name>
    <trkseg>
${points}
    </trkseg>
  </trk>
</gpx>`;

  const blob = new Blob([gpx], { type: "application/gpx+xml" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `xiangye-${Date.now()}.gpx`;
  anchor.click();
  URL.revokeObjectURL(url);
  showToast("GPX 已导出");
}

function bindEvents() {
  $$("[data-tab-target]").forEach((element) => {
    element.addEventListener("click", () => switchView(element.dataset.tabTarget));
  });

  $("#downloadMapButton").addEventListener("click", () => {
    state.mapDownloaded = true;
    state.terrainDownloaded = true;
    localStorage.setItem("xiangye.offlineMap", "ready");
    localStorage.setItem("xiangye.terrain", "ready");
    renderStats();
    showToast("离线地图和高程数据已缓存");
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
      state.selectedSport = button.dataset.sport;
      $$("#sportPicker .sport").forEach((item) => item.classList.toggle("active", item === button));
      calculateWeatherSegments({ toastOnFallback: true });
    });
  });

  $("#recordButton").addEventListener("click", toggleRecording);
  $("#exportGpxButton").addEventListener("click", exportGpx);

  $("#createTeamButton").addEventListener("click", () => {
    $("#teamCodeInput").value = `XY-${Math.floor(1000 + Math.random() * 9000)}`;
    showToast("队伍已创建");
  });

  $("#joinTeamButton").addEventListener("click", () => {
    showToast(`已加入 ${$("#teamCodeInput").value || "队伍"}`);
  });

  window.addEventListener("resize", () => {
    drawRouteMap();
    drawElevationProfile();
    drawTeamMap();
  });
}

function tickTeam() {
  members.slice(1).forEach((member, index) => {
    const delta = 0.001 + index * 0.0003;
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
  renderStats();
  calculateWeatherSegments({ toastOnFallback: true });
  renderTeam();
  drawRouteMap();
  drawElevationProfile();
  setInterval(tickTeam, 10000);
  animateWeather();
  registerServiceWorker();
}

init();
