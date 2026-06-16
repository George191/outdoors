function getCapacitorRuntime() {
  return window.Capacitor || null;
}

function getCapacitorPlugin(name) {
  return getCapacitorRuntime()?.Plugins?.[name] || null;
}

const OFFLINE_MAP_KEY = "xiangye.offlineMap";
const TERRAIN_KEY = "xiangye.terrain";
const TEAM_SHARE_KEY = "xiangye.teamShare.enabled";
const TEAM_LAST_SYNC_KEY = "xiangye.teamShare.lastSync";
const OFFLINE_PACK_PATH = "xiangye/offline-pack.json";
const OFFLINE_PACK_INDEX_KEY = "xiangye.offlinePack.index";
const OFFLINE_PACK_INDEX_PATH = "xiangye/offline-pack-index.json";
const WEATHER_CACHE_KEY = "xiangye.weatherCache.meta";
const WEATHER_CACHE_PATH = "xiangye/weather-cache.json";

function readStorage(key) {
  try {
    return window.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    window.localStorage?.setItem(key, value);
  } catch {
    // Ignore storage write failures in restricted contexts.
  }
}

function parseJsonValue(value) {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

async function writeOfflinePackMarker(metadata) {
  const filesystemPlugin = getCapacitorPlugin("Filesystem");
  if (!filesystemPlugin?.writeFile) return false;

  try {
    await filesystemPlugin.writeFile({
      path: OFFLINE_PACK_PATH,
      data: JSON.stringify(metadata),
      directory: "CACHE",
      recursive: true,
      encoding: "utf8"
    });
    return true;
  } catch {
    return false;
  }
}

async function hasOfflinePackMarker() {
  const filesystemPlugin = getCapacitorPlugin("Filesystem");
  if (!filesystemPlugin?.stat) return false;

  try {
    await filesystemPlugin.stat({
      path: OFFLINE_PACK_PATH,
      directory: "CACHE"
    });
    return true;
  } catch {
    return false;
  }
}

async function readJsonFile(path) {
  const filesystemPlugin = getCapacitorPlugin("Filesystem");
  if (!filesystemPlugin?.readFile) return null;

  try {
    const result = await filesystemPlugin.readFile({
      path,
      directory: "CACHE",
      encoding: "utf8"
    });
    return parseJsonValue(result?.data || null);
  } catch {
    return null;
  }
}

async function writeJsonFile(path, payload) {
  const filesystemPlugin = getCapacitorPlugin("Filesystem");
  if (!filesystemPlugin?.writeFile) return false;

  try {
    await filesystemPlugin.writeFile({
      path,
      data: JSON.stringify(payload),
      directory: "CACHE",
      recursive: true,
      encoding: "utf8"
    });
    return true;
  } catch {
    return false;
  }
}

async function readPersistedJson(storageKey, filePath) {
  const nativeValue = await readJsonFile(filePath);
  if (nativeValue) return nativeValue;
  return parseJsonValue(readStorage(storageKey));
}

async function writePersistedJson(storageKey, filePath, payload) {
  writeStorage(storageKey, JSON.stringify(payload));
  return writeJsonFile(filePath, payload);
}

function normalizeBrowserPosition(position) {
  return {
    coords: {
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
      altitude: position.coords.altitude,
      accuracy: position.coords.accuracy,
      speed: position.coords.speed,
      heading: position.coords.heading
    },
    timestamp: position.timestamp || Date.now()
  };
}

function normalizeCapacitorPosition(position) {
  return {
    coords: {
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
      altitude: position.coords.altitude ?? null,
      accuracy: position.coords.accuracy ?? null,
      speed: position.coords.speed ?? null,
      heading: position.coords.heading ?? null
    },
    timestamp: position.timestamp || Date.now()
  };
}

export function getRuntimeProfile() {
  const runtime = getCapacitorRuntime();
  const isNative = Boolean(runtime?.isNativePlatform?.());
  const platform = runtime?.getPlatform?.() || "web";
  return {
    isNative,
    platform,
    locationSourceLabel: isNative ? `${platform === "ios" ? "iOS" : platform === "android" ? "Android" : "原生"}定位` : "浏览器定位",
    teamSyncLabel: isNative ? "原生低功耗共享" : "Web 模拟共享",
    mapEngineLabel: isNative ? "MapLibre Native 预留" : "Canvas 3D 原型"
  };
}

export async function requestCurrentPosition(options = {}) {
  const geolocationPlugin = getCapacitorPlugin("Geolocation");
  if (geolocationPlugin?.getCurrentPosition) {
    const nativePosition = await geolocationPlugin.getCurrentPosition({
      enableHighAccuracy: options.enableHighAccuracy ?? true,
      timeout: options.timeout ?? 12000,
      maximumAge: options.maximumAge ?? 0
    });
    return normalizeCapacitorPosition(nativePosition);
  }

  if (!navigator.geolocation) throw new Error("当前设备不支持定位");
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (position) => resolve(normalizeBrowserPosition(position)),
      reject,
      {
        enableHighAccuracy: options.enableHighAccuracy ?? true,
        timeout: options.timeout ?? 12000,
        maximumAge: options.maximumAge ?? 0
      }
    );
  });
}

export async function startPositionWatch(onPosition, onError, options = {}) {
  const geolocationPlugin = getCapacitorPlugin("Geolocation");
  if (geolocationPlugin?.watchPosition) {
    const callbackId = await geolocationPlugin.watchPosition(
      {
        enableHighAccuracy: options.enableHighAccuracy ?? true,
        timeout: options.timeout ?? 10000,
        maximumAge: options.maximumAge ?? 1000
      },
      (position, error) => {
        if (error) {
          onError?.(error);
          return;
        }
        if (position) onPosition(normalizeCapacitorPosition(position));
      }
    );
    return { provider: "capacitor", id: callbackId };
  }

  if (!navigator.geolocation) throw new Error("当前设备不支持定位");
  const callbackId = navigator.geolocation.watchPosition(
    (position) => onPosition(normalizeBrowserPosition(position)),
    (error) => onError?.(error),
    {
      enableHighAccuracy: options.enableHighAccuracy ?? true,
      timeout: options.timeout ?? 10000,
      maximumAge: options.maximumAge ?? 1000
    }
  );
  return { provider: "browser", id: callbackId };
}

export async function stopPositionWatch(watchHandle) {
  if (!watchHandle) return;

  if (watchHandle.provider === "capacitor") {
    const geolocationPlugin = getCapacitorPlugin("Geolocation");
    if (geolocationPlugin?.clearWatch) {
      await geolocationPlugin.clearWatch({ id: watchHandle.id });
    }
    return;
  }

  if (navigator.geolocation?.clearWatch) {
    navigator.geolocation.clearWatch(watchHandle.id);
  }
}

export function getOfflineEngineProfile() {
  const runtime = getRuntimeProfile();
  return {
    ...runtime,
    terrainCacheLabel: runtime.isNative ? "Filesystem 离线包预留" : "PWA 缓存模拟",
    routeShareLabel: runtime.isNative ? "原生后台定位预留" : "前台页面共享"
  };
}

export async function getOfflineMapStatus() {
  const [nativePackReady, packIndex, weatherCacheMetadata] = await Promise.all([
    hasOfflinePackMarker(),
    readPersistedJson(OFFLINE_PACK_INDEX_KEY, OFFLINE_PACK_INDEX_PATH),
    readPersistedJson(WEATHER_CACHE_KEY, WEATHER_CACHE_PATH)
  ]);
  const mapDownloaded = nativePackReady || readStorage(OFFLINE_MAP_KEY) === "ready" || Boolean(packIndex);
  const terrainDownloaded = nativePackReady || readStorage(TERRAIN_KEY) === "ready" || Boolean(packIndex?.terrain);

  return {
    mapDownloaded,
    terrainDownloaded,
    source: nativePackReady ? "capacitor-filesystem" : packIndex ? "indexed-storage" : "local-storage",
    packIndex,
    weatherCacheMetadata
  };
}

export async function downloadOfflineMapPack(options = {}) {
  const metadata = {
    routeName: options.routeName || "当前路线",
    downloadedAt: new Date().toISOString(),
    weather: options.weather ?? "cached",
    terrain: true
  };
  const packIndex = {
    version: 1,
    routeName: metadata.routeName,
    downloadedAt: metadata.downloadedAt,
    terrain: true,
    weather: metadata.weather,
    weatherUpdatedAt: options.weatherUpdatedAt ?? null,
    distanceMeters: options.distanceMeters ?? null,
    estimatedTileCount: options.estimatedTileCount ?? null,
    segmentCount: options.segmentCount ?? 0,
    bounds: options.bounds ?? null
  };

  const wroteNativeMarker = await writeOfflinePackMarker(metadata);
  await writePersistedJson(OFFLINE_PACK_INDEX_KEY, OFFLINE_PACK_INDEX_PATH, packIndex);
  if (options.weatherCacheMetadata) {
    await writePersistedJson(WEATHER_CACHE_KEY, WEATHER_CACHE_PATH, options.weatherCacheMetadata);
  }
  writeStorage(OFFLINE_MAP_KEY, "ready");
  writeStorage(TERRAIN_KEY, "ready");
  const resolvedStatus = await getOfflineMapStatus();

  return {
    ...resolvedStatus,
    source: wroteNativeMarker ? "capacitor-filesystem" : resolvedStatus.source
  };
}

export async function updateWeatherCacheMetadata(payload = {}) {
  const weatherCacheMetadata = {
    version: 1,
    routeName: payload.routeName || "当前路线",
    source: payload.source || "local",
    updatedAt: payload.updatedAt || new Date().toISOString(),
    expiresAt: payload.expiresAt || null,
    leadHours: payload.leadHours ?? null,
    segmentCount: payload.segmentCount ?? 0,
    hazardCount: payload.hazardCount ?? 0,
    summary: payload.summary || "",
    bounds: payload.bounds ?? null
  };

  await writePersistedJson(WEATHER_CACHE_KEY, WEATHER_CACHE_PATH, weatherCacheMetadata);

  return {
    ...weatherCacheMetadata,
    mode: getRuntimeProfile().isNative ? "native-cache-ready" : "web-cache"
  };
}

export async function getTeamSharingState() {
  const stored = readStorage(TEAM_SHARE_KEY);
  const lastSyncPayload = parseJsonValue(readStorage(TEAM_LAST_SYNC_KEY));
  return {
    enabled: stored !== "off",
    lastSyncAt: lastSyncPayload?.syncedAt || null
  };
}

export async function setTeamLocationSharing(enabled) {
  writeStorage(TEAM_SHARE_KEY, enabled ? "on" : "off");
  return {
    enabled
  };
}

export async function syncTeamLocation(payload = {}) {
  const sharingState = await getTeamSharingState();
  if (!sharingState.enabled) {
    return {
      ok: false,
      skipped: true,
      reason: "sharing-disabled"
    };
  }

  const syncedAt = new Date().toISOString();
  writeStorage(
    TEAM_LAST_SYNC_KEY,
    JSON.stringify({
      syncedAt,
      payload
    })
  );

  return {
    ok: true,
    skipped: false,
    syncedAt,
    mode: getRuntimeProfile().isNative ? "native-bridge-ready" : "web-simulated"
  };
}
