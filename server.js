const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { WeatherClient } = require("openepi-client");

const root = __dirname;
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || "127.0.0.1";
const dataDir = path.join(root, "data");
const usersPath = path.join(dataDir, "users.json");
const authSecret =
  process.env.AUTH_SECRET ||
  crypto.createHash("sha256").update(`${root}:xiangye-dev-secret`).digest("hex");
const weatherClient = new WeatherClient();
const geocodeBaseUrl = process.env.GEOCODE_BASE_URL || "https://photon.komoot.io";
const geocodeTimeoutMs = Number(process.env.GEOCODE_TIMEOUT_MS || 3000);

const securityHeaders = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Permissions-Policy": "geolocation=(self), camera=(self), microphone=(self)",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY"
};

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8"
};

const localGeocodeLocations = [
  { name: "灵山", city: "北京门头沟", country: "中国", lat: 40.0608, lon: 115.6628 },
  { name: "东灵山", city: "北京门头沟", country: "中国", lat: 40.0339, lon: 115.6019 },
  { name: "北京", city: "北京", country: "中国", lat: 39.9042, lon: 116.4074 },
  { name: "上海", city: "上海", country: "中国", lat: 31.2304, lon: 121.4737 },
  { name: "广州", city: "广州", country: "中国", lat: 23.1291, lon: 113.2644 },
  { name: "深圳", city: "深圳", country: "中国", lat: 22.5431, lon: 114.0579 },
  { name: "杭州", city: "杭州", country: "中国", lat: 30.2741, lon: 120.1551 },
  { name: "成都", city: "成都", country: "中国", lat: 30.5728, lon: 104.0668 },
  { name: "贡嘎", city: "甘孜", country: "中国", lat: 29.5953, lon: 101.8784 },
  { name: "四姑娘山", city: "阿坝", country: "中国", lat: 31.1016, lon: 102.9039 },
  { name: "武功山", city: "萍乡", country: "中国", lat: 27.4667, lon: 114.1833 },
  { name: "黄山", city: "黄山", country: "中国", lat: 30.1326, lon: 118.1662 },
  { name: "泰山", city: "泰安", country: "中国", lat: 36.2555, lon: 117.1013 },
  { name: "华山", city: "渭南", country: "中国", lat: 34.4881, lon: 110.0846 }
];

function safePath(urlPath) {
  const decoded = decodeURIComponent(urlPath.split("?")[0]);
  const requested = decoded === "/" ? "/index.html" : decoded;
  const resolved = path.resolve(root, `.${requested}`);
  return resolved.startsWith(root) ? resolved : path.join(root, "index.html");
}

function sendJson(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, {
    ...securityHeaders,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-cache",
    ...extraHeaders
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1024 * 1024) {
        reject(new Error("Request body too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

async function readUsers() {
  try {
    const text = await fs.promises.readFile(usersPath, "utf8");
    return JSON.parse(text);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function writeUsers(users) {
  await fs.promises.mkdir(dataDir, { recursive: true });
  await fs.promises.writeFile(usersPath, `${JSON.stringify(users, null, 2)}\n`, "utf8");
}

function normalizePhone(value) {
  return String(value || "").replace(/[^\d+]/g, "");
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}

function verifyPassword(password, stored) {
  if (!stored?.salt || !stored?.hash) return false;
  const actual = Buffer.from(hashPassword(password, stored.salt).hash, "hex");
  const expected = Buffer.from(stored.hash, "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function publicUser(user) {
  return {
    id: user.id,
    phone: user.phone,
    createdAt: user.createdAt
  };
}

function signSession(user) {
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      phone: user.phone,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000
    })
  ).toString("base64url");
  const signature = crypto.createHmac("sha256", authSecret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

function sessionHeaders(token) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return {
    "Set-Cookie": `xy_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800${secure}`
  };
}

async function handleAuthRegister(req, res) {
  const body = await readJsonBody(req);
  const phone = normalizePhone(body.phone);
  const password = String(body.password || "");
  if (phone.length < 6 || password.length < 6) {
    sendJson(res, 400, { error: "手机号或密码不符合要求" });
    return;
  }

  const users = await readUsers();
  if (users.some((user) => user.phone === phone)) {
    sendJson(res, 409, { error: "手机号已注册" });
    return;
  }

  const user = {
    id: crypto.randomUUID(),
    phone,
    password: hashPassword(password),
    createdAt: new Date().toISOString()
  };
  users.push(user);
  await writeUsers(users);

  const safeUser = publicUser(user);
  const token = signSession(safeUser);
  sendJson(res, 201, { user: safeUser, token }, sessionHeaders(token));
}

async function handleAuthLogin(req, res) {
  const body = await readJsonBody(req);
  const phone = normalizePhone(body.phone);
  const password = String(body.password || "");
  const users = await readUsers();
  const user = users.find((item) => item.phone === phone);
  if (!user || !verifyPassword(password, user.password)) {
    sendJson(res, 401, { error: "手机号或密码错误" });
    return;
  }

  const safeUser = publicUser(user);
  const token = signSession(safeUser);
  sendJson(res, 200, { user: safeUser, token }, sessionHeaders(token));
}

function handleWechatLoginUrl(res) {
  const appId = process.env.WECHAT_APP_ID;
  const redirectUri = process.env.WECHAT_REDIRECT_URI;
  if (!appId || !redirectUri) {
    sendJson(res, 501, { error: "微信登录未配置 WECHAT_APP_ID/WECHAT_REDIRECT_URI" });
    return;
  }

  const url = new URL("https://open.weixin.qq.com/connect/oauth2/authorize");
  url.searchParams.set("appid", appId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "snsapi_userinfo");
  url.searchParams.set("state", crypto.randomBytes(12).toString("hex"));
  sendJson(res, 200, { url: `${url.toString()}#wechat_redirect` });
}

function normalizeSearchText(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "");
}

function parseCoordinateQuery(query) {
  const match = String(query)
    .trim()
    .match(/^(-?\d+(?:\.\d+)?)\s*[,， ]\s*(-?\d+(?:\.\d+)?)$/);
  if (!match) return null;

  const first = Number(match[1]);
  const second = Number(match[2]);
  const candidates = [
    { lat: first, lon: second },
    { lat: second, lon: first }
  ];

  return candidates.find((point) => Math.abs(point.lat) <= 90 && Math.abs(point.lon) <= 180) || null;
}

function localGeocode(query, limit = 5) {
  const coordinate = parseCoordinateQuery(query);
  if (coordinate) {
    return [
      {
        name: "坐标定位",
        city: "",
        country: "",
        lat: coordinate.lat,
        lon: coordinate.lon,
        source: "coordinate"
      }
    ];
  }

  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) return [];

  return localGeocodeLocations
    .map((location) => {
      const haystack = normalizeSearchText(`${location.name}${location.city}${location.country}`);
      let score = 0;
      if (normalizeSearchText(location.name) === normalizedQuery) score += 100;
      if (haystack.includes(normalizedQuery)) score += 60;
      if (normalizedQuery.includes(normalizeSearchText(location.name))) score += 40;
      return { ...location, source: "local", score };
    })
    .filter((location) => location.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ score, ...location }) => location);
}

function normalizeGeocodeFeature(feature, fallbackName) {
  if (feature.geometry?.type !== "Point" || !Array.isArray(feature.geometry.coordinates)) return null;
  const [lon, lat] = feature.geometry.coordinates;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const props = feature.properties || {};
  return {
    name: props.name || props.city || fallbackName,
    city: props.city || props.county || props.state || "",
    country: props.country || "",
    lat,
    lon,
    source: "photon"
  };
}

async function fetchPhotonGeocode(query) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), geocodeTimeoutMs);
  const url = new URL("/api", geocodeBaseUrl);
  url.searchParams.set("q", query);
  url.searchParams.set("limit", "5");

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "xiangye-outdoors/0.1 geocoding"
      }
    });
    if (!response.ok) throw new Error(`Photon geocoding returned ${response.status}`);
    return response.json();
  } finally {
    clearTimeout(timeout);
  }
}

function pickNearestForecast(timeseries, arrivalIso) {
  const target = Date.parse(arrivalIso);
  return timeseries.reduce((best, item) => {
    if (!best) return item;
    const bestDelta = Math.abs(Date.parse(best.time) - target);
    const itemDelta = Math.abs(Date.parse(item.time) - target);
    return itemDelta < bestDelta ? item : best;
  }, null);
}

function classifyForecast(step) {
  const instant = step?.data?.instant?.details || {};
  const period = step?.data?.next_1_hours || step?.data?.next_6_hours || step?.data?.next_12_hours || {};
  const details = period.details || {};
  const symbol = (period.summary?.symbol_code || "").toLowerCase();
  const precipitation = Number(details.precipitation_amount || 0);
  const precipitationProbability = Number(details.probability_of_precipitation || 0);
  const thunderProbability = Number(details.probability_of_thunder || 0);
  const fogFraction = Number(instant.fog_area_fraction || 0);
  const windKmh = Number(instant.wind_speed || 0) * 3.6;
  const gustKmh = Number(instant.wind_speed_of_gust || 0) * 3.6;
  const isStorm = thunderProbability >= 30 || symbol.includes("thunder");
  const isSnow = /snow|sleet/.test(symbol);
  const isFog = fogFraction >= 45 || symbol.includes("fog");
  const isRain =
    precipitation >= 0.2 ||
    precipitationProbability >= 50 ||
    symbol.includes("rain");
  const isWindy = windKmh >= 35 || gustKmh >= 45;
  let type = "clear";

  if (isStorm) {
    type = "storm";
  } else if (isSnow) {
    type = "snow";
  } else if (isFog) {
    type = "fog";
  } else if (isRain) {
    if (precipitation >= 7 || symbol.includes("heavyrain")) {
      type = "heavyRain";
    } else if (precipitation >= 2 || symbol.includes("rain")) {
      type = "moderateRain";
    } else {
      type = "lightRain";
    }
  } else if (isWindy) {
    type = "wind";
  }

  return {
    type,
    temperature: Math.round(Number(instant.air_temperature ?? 0)),
    wind: Math.round(windKmh),
    gust: Math.round(gustKmh),
    windDirection: Math.round(Number(instant.wind_from_direction || 0)),
    rain: Number(precipitation.toFixed(1)),
    rainMax: Number(details.precipitation_amount_max || 0),
    rainMin: Number(details.precipitation_amount_min || 0),
    precipitationProbability: Math.round(precipitationProbability),
    thunderProbability: Math.round(thunderProbability),
    cloud: Math.round(Number(instant.cloud_area_fraction || 0)),
    cloudHigh: Math.round(Number(instant.cloud_area_fraction_high || 0)),
    cloudMedium: Math.round(Number(instant.cloud_area_fraction_medium || 0)),
    cloudLow: Math.round(Number(instant.cloud_area_fraction_low || 0)),
    fog: Math.round(fogFraction),
    humidity: Math.round(Number(instant.relative_humidity || 0)),
    pressure: Math.round(Number(instant.air_pressure_at_sea_level || 0)),
    dewPoint: Math.round(Number(instant.dew_point_temperature || 0)),
    uvIndex: Number(details.ultraviolet_index_clear_sky_max || 0),
    temperatureMax: Number(details.air_temperature_max || 0),
    temperatureMin: Number(details.air_temperature_min || 0),
    symbol,
    forecastTime: step?.time || null
  };
}

function getTimezoneOffsetString(date = new Date()) {
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMinutes);
  const hours = String(Math.floor(abs / 60)).padStart(2, "0");
  const minutes = String(abs % 60).padStart(2, "0");
  return `${sign}${hours}:${minutes}`;
}

function parseSunEvent(raw, eventName) {
  if (!raw) return null;
  const direct = String(raw).match(new RegExp(`<${eventName}[^>]*time="([^"]+)"`, "i"));
  if (direct) return direct[1];
  const nested = String(raw).match(new RegExp(`<${eventName}[^>]*>\\s*<time>([^<]+)</time>`, "i"));
  return nested?.[1] || null;
}

async function fetchSunInfo(sample) {
  if (!sample) return null;
  const date = new Date().toISOString().slice(0, 10);
  const result = await weatherClient.getSunrise({
    lat: Number(sample.lat),
    lon: Number(sample.lon),
    date,
    offset: getTimezoneOffsetString()
  });

  if (result.error || !result.data) {
    throw new Error("Sun data request failed");
  }

  return {
    date,
    lat: Number(sample.lat),
    lon: Number(sample.lon),
    sunrise: parseSunEvent(result.data, "sunrise"),
    sunset: parseSunEvent(result.data, "sunset"),
    solarNoon: parseSunEvent(result.data, "solarnoon") || parseSunEvent(result.data, "solar_noon")
  };
}

async function handleGeocode(req, res, url) {
  const q = url.searchParams.get("q")?.trim();
  if (!q) {
    sendJson(res, 400, { error: "Missing query parameter q" });
    return;
  }

  const localLocations = localGeocode(q);
  if (parseCoordinateQuery(q)) {
    sendJson(res, 200, {
      locations: localLocations,
      source: "coordinate"
    });
    return;
  }

  try {
    const result = await fetchPhotonGeocode(q);

    const locations = (result.features || [])
      .map((feature) => normalizeGeocodeFeature(feature, q))
      .filter(Boolean);

    if (locations.length > 0 || localLocations.length > 0) {
      const merged = [
        ...localLocations,
        ...locations.filter((location) => {
          return !localLocations.some((localLocation) => {
            return Math.abs(localLocation.lat - location.lat) < 0.0001 && Math.abs(localLocation.lon - location.lon) < 0.0001;
          });
        })
      ].slice(0, 5);

      sendJson(res, 200, {
        locations: merged,
        source: localLocations.length > 0 && locations.length > 0 ? "mixed" : locations.length > 0 ? "photon" : "local"
      });
      return;
    }
  } catch (error) {
    if (localLocations.length > 0) {
      sendJson(res, 200, {
        locations: localLocations,
        source: "local",
        warning: "Photon geocoding unavailable",
        detail: error instanceof Error ? error.message : String(error)
      });
      return;
    }

    sendJson(res, 200, {
      locations: [],
      source: "none",
      warning: "Photon geocoding unavailable",
      detail: error instanceof Error ? error.message : String(error)
    });
    return;
  }

  sendJson(res, 200, {
    locations: localLocations,
    source: localLocations.length > 0 ? "local" : "none"
  });
}

async function handleRouteWeather(req, res) {
  const body = await readJsonBody(req);
  const samples = Array.isArray(body.samples) ? body.samples.slice(0, 8) : [];
  if (samples.length === 0) {
    sendJson(res, 400, { error: "Missing route samples" });
    return;
  }

  const sunSample = samples[Math.floor(samples.length / 2)] || samples[0];
  const [segments, sun] = await Promise.all([
    Promise.all(
      samples.map(async (sample) => {
        const result = await weatherClient.getLocationForecast({
          lat: Number(sample.lat),
          lon: Number(sample.lon),
          altitude: Math.round(Number(sample.ele || 0))
        });

        if (result.error || !result.data?.properties?.timeseries?.length) {
          throw new Error("Weather forecast failed");
        }

        const step = pickNearestForecast(result.data.properties.timeseries, sample.arrivalIso);
        return {
          index: sample.index,
          startMeters: sample.startMeters,
          endMeters: sample.endMeters,
          arrivalHours: sample.arrivalHours,
          alertAt: sample.alertAt,
          source: "remote",
          ...classifyForecast(step)
        };
      })
    ),
    fetchSunInfo(sunSample).catch(() => null)
  ]);

  sendJson(res, 200, {
    source: "remote",
    updatedAt: new Date().toISOString(),
    segments,
    sun
  });
}

async function handleApi(req, res, url) {
  try {
    if (req.method === "POST" && url.pathname === "/api/auth/register") {
      await handleAuthRegister(req, res);
      return true;
    }

    if (req.method === "POST" && url.pathname === "/api/auth/login") {
      await handleAuthLogin(req, res);
      return true;
    }

    if (req.method === "GET" && url.pathname === "/api/auth/wechat/url") {
      handleWechatLoginUrl(res);
      return true;
    }

    if (req.method === "GET" && url.pathname === "/api/geocode") {
      await handleGeocode(req, res, url);
      return true;
    }

    if (req.method === "POST" && url.pathname === "/api/weather/route") {
      await handleRouteWeather(req, res);
      return true;
    }

    if (url.pathname.startsWith("/api/")) {
      sendJson(res, 404, { error: "API route not found" });
      return true;
    }
  } catch (error) {
    sendJson(res, 502, {
      error: "API request failed",
      detail: error instanceof Error ? error.message : String(error)
    });
    return true;
  }

  return false;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
  if (await handleApi(req, res, url)) return;

  const filePath = safePath(req.url || "/");
  fs.readFile(filePath, (error, data) => {
    if (error) {
      fs.readFile(path.join(root, "index.html"), (fallbackError, fallback) => {
        if (fallbackError) {
          res.writeHead(404, securityHeaders);
          res.end("Not found");
          return;
        }
        res.writeHead(200, { ...securityHeaders, "Content-Type": mimeTypes[".html"] });
        res.end(fallback);
      });
      return;
    }

    const ext = path.extname(filePath);
    res.writeHead(200, {
      ...securityHeaders,
      "Content-Type": mimeTypes[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=3600"
    });
    res.end(data);
  });
});

server.listen(port, host, () => {
  const displayHost = host === "0.0.0.0" ? "127.0.0.1" : host;
  console.log(`Xiangye app running at http://${displayHost}:${port}`);
  if (host === "0.0.0.0") {
    console.log("Open http://<your-computer-lan-ip>:" + port + " on a phone in the same network.");
  }
});
