const http = require("http");
const fs = require("fs");
const path = require("path");
const { GeocoderClient, WeatherClient } = require("openepi-client");

const root = __dirname;
const port = Number(process.env.PORT || 4173);
const geocoderClient = new GeocoderClient();
const weatherClient = new WeatherClient();

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8"
};

function safePath(urlPath) {
  const decoded = decodeURIComponent(urlPath.split("?")[0]);
  const requested = decoded === "/" ? "/index.html" : decoded;
  const resolved = path.resolve(root, `.${requested}`);
  return resolved.startsWith(root) ? resolved : path.join(root, "index.html");
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-cache"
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
    rain: Number(precipitation.toFixed(1)),
    precipitationProbability: Math.round(precipitationProbability),
    thunderProbability: Math.round(thunderProbability),
    cloud: Math.round(Number(instant.cloud_area_fraction || 0)),
    fog: Math.round(fogFraction),
    symbol,
    forecastTime: step?.time || null
  };
}

async function handleGeocode(req, res, url) {
  const q = url.searchParams.get("q")?.trim();
  if (!q) {
    sendJson(res, 400, { error: "Missing query parameter q" });
    return;
  }

  const result = await geocoderClient.getGeocoding({
    q,
    limit: 5,
    lang: "zh"
  });

  if (result.error) {
    sendJson(res, 502, { error: "OpenEPI geocoding failed", detail: result.error });
    return;
  }

  const locations = (result.data?.features || [])
    .filter((feature) => feature.geometry?.type === "Point")
    .map((feature) => {
      const [lon, lat] = feature.geometry.coordinates;
      const props = feature.properties || {};
      return {
        name: props.name || props.city || q,
        city: props.city || props.county || "",
        country: props.country || "",
        lat,
        lon
      };
    });

  sendJson(res, 200, { locations });
}

async function handleRouteWeather(req, res) {
  const body = await readJsonBody(req);
  const samples = Array.isArray(body.samples) ? body.samples.slice(0, 8) : [];
  if (samples.length === 0) {
    sendJson(res, 400, { error: "Missing route samples" });
    return;
  }

  const segments = await Promise.all(
    samples.map(async (sample) => {
      const result = await weatherClient.getLocationForecast({
        lat: Number(sample.lat),
        lon: Number(sample.lon),
        altitude: Math.round(Number(sample.ele || 0))
      });

      if (result.error || !result.data?.properties?.timeseries?.length) {
        throw new Error("OpenEPI weather forecast failed");
      }

      const step = pickNearestForecast(result.data.properties.timeseries, sample.arrivalIso);
      return {
        index: sample.index,
        startMeters: sample.startMeters,
        endMeters: sample.endMeters,
        arrivalHours: sample.arrivalHours,
        alertAt: sample.alertAt,
        source: "openepi",
        ...classifyForecast(step)
      };
    })
  );

  sendJson(res, 200, {
    source: "openepi",
    updatedAt: new Date().toISOString(),
    segments
  });
}

async function handleApi(req, res, url) {
  try {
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
      error: "OpenEPI request failed",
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
          res.writeHead(404);
          res.end("Not found");
          return;
        }
        res.writeHead(200, { "Content-Type": mimeTypes[".html"] });
        res.end(fallback);
      });
      return;
    }

    const ext = path.extname(filePath);
    res.writeHead(200, {
      "Content-Type": mimeTypes[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=3600"
    });
    res.end(data);
  });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Xiangye app running at http://127.0.0.1:${port}`);
});
