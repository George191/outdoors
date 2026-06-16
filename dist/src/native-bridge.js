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
  const nativePackReady = await hasOfflinePackMarker();
  const mapDownloaded = nativePackReady || readStorage(OFFLINE_MAP_KEY) === "ready";
  const terrainDownloaded = nativePackReady || readStorage(TERRAIN_KEY) === "ready";

  return {
    mapDownloaded,
    terrainDownloaded,
    source: nativePackReady ? "capacitor-filesystem" : "local-storage"
  };
}

export async function downloadOfflineMapPack(options = {}) {
  const metadata = {
    routeName: options.routeName || "当前路线",
    downloadedAt: new Date().toISOString(),
    weather: options.weather ?? "cached",
    terrain: true
  };

  const wroteNativeMarker = await writeOfflinePackMarker(metadata);
  writeStorage(OFFLINE_MAP_KEY, "ready");
  writeStorage(TERRAIN_KEY, "ready");

  return {
    ...(await getOfflineMapStatus()),
    source: wroteNativeMarker ? "capacitor-filesystem" : "local-storage"
  };
}

export async function getTeamSharingState() {
  const stored = readStorage(TEAM_SHARE_KEY);
  return {
    enabled: stored !== "off",
    lastSyncAt: readStorage(TEAM_LAST_SYNC_KEY)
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
