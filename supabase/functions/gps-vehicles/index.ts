// BCG GIS — Supabase Edge Function: gps-vehicles (v2)
// GPS.AZ (GLONASSSoft API v3 — https://baku.gps.az) canlı maşın mövqeləri
// Login və parol YALNIZ Supabase Secrets-də saxlanılır (frontend-ə heç vaxt düşmür!).

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};

const BASE_URL = (Deno.env.get("GPS_AZ_BASE_URL") || "https://baku.gps.az").replace(/\/+$/, "");
const CACHE_TTL_MS = 15_000;
const AUTH_TTL_MS = 20 * 60_000;

let cachedAuthId = "";
let cachedAuthAt = 0;
let cachedResponse: { ts: number; payload: Record<string, unknown> } | null = null;
const lastKnownPos = new Map<string, { lat: number; lng: number; speed: number; deviceTime: string | null }>();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const toIsoSec = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

function pickCI(obj: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && obj[k] !== "") return obj[k];
  }
  const lowerMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(obj)) lowerMap.set(k.toLowerCase(), v);
  for (const k of keys) {
    const v = lowerMap.get(k.toLowerCase());
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return undefined;
}

function isValidCoord(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    !(lat === 0 && lng === 0) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  );
}

function extractArray(raw: unknown): Record<string, unknown>[] {
  if (Array.isArray(raw)) return raw as Record<string, unknown>[];
  if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    for (const k of ["vehicles", "Vehicles", "messages", "Messages", "items", "Items", "data", "Data", "list", "List", "result", "Result", "rows", "objects"]) {
      if (Array.isArray(o[k])) return o[k] as Record<string, unknown>[];
    }
    // İstənilən ilk massiv sahəsini götür
    for (const v of Object.values(o)) {
      if (Array.isArray(v)) return v as Record<string, unknown>[];
    }
  }
  return [];
}

async function gpsLogin(force = false): Promise<string> {
  if (!force && cachedAuthId && Date.now() - cachedAuthAt < AUTH_TTL_MS) {
    return cachedAuthId;
  }
  const login = Deno.env.get("GPS_AZ_LOGIN") || "";
  const password = Deno.env.get("GPS_AZ_PASSWORD") || "";
  if (!login || !password) {
    throw new Error("Supabase Secrets-də GPS_AZ_LOGIN və GPS_AZ_PASSWORD təyin olunmayıb");
  }

  const res = await fetch(`${BASE_URL}/api/v3/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ login, password }),
  });

  const txt = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(txt);
  } catch {
    json = null;
  }
  if (!res.ok) {
    throw new Error(`GPS.az login xətası (HTTP ${res.status}): ${txt.slice(0, 140)}`);
  }

  const token = String(
    (json && pickCI(json, ["AuthId", "authId", "token", "sessionId", "id"])) || ""
  ).trim();
  if (!token) {
    throw new Error(`GPS.az AuthId qaytarmadı: ${txt.slice(0, 140)}`);
  }
  cachedAuthId = token;
  cachedAuthAt = Date.now();
  return token;
}

async function gpsPost(path: string, body: unknown, retryOn401 = true): Promise<unknown> {
  const authId = await gpsLogin(false);
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Auth": authId,
    },
    body: JSON.stringify(body),
  });

  if (res.status === 401 && retryOn401) {
    cachedAuthId = "";
    const freshAuth = await gpsLogin(true);
    const retry = await fetch(`${BASE_URL}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Auth": freshAuth,
      },
      body: JSON.stringify(body),
    });
    const rTxt = await retry.text();
    if (!retry.ok) {
      throw new Error(`GPS.az ${path} xətası (HTTP ${retry.status}): ${rTxt.slice(0, 140)}`);
    }
    return rTxt ? JSON.parse(rTxt) : null;
  }

  const txt = await res.text();
  if (!res.ok) {
    throw new Error(`GPS.az ${path} xətası (HTTP ${res.status}): ${txt.slice(0, 140)}`);
  }
  return txt ? JSON.parse(txt) : null;
}

function pickLatestValidMessage(messages: unknown[]): {
  lat: number;
  lng: number;
  speed: number;
  deviceTime: string | null;
} | null {
  let best: { lat: number; lng: number; speed: number; deviceTime: string | null; ts: number } | null = null;
  for (const raw of messages) {
    if (!raw || typeof raw !== "object") continue;
    const m = raw as Record<string, unknown>;
    const lat = Number(pickCI(m, ["latitude", "lat", "y"]));
    const lng = Number(pickCI(m, ["longitude", "lng", "lon", "x"]));
    if (!isValidCoord(lat, lng)) continue;
    const dtVal = pickCI(m, ["deviceTime", "recordTime", "serverTime", "time", "date"]);
    const dtStr = dtVal ? String(dtVal) : "";
    const ts = dtStr ? new Date(dtStr).getTime() : 0;
    const speed = Number(pickCI(m, ["speed", "spd"]) ?? 0) || 0;
    if (!best || (Number.isFinite(ts) && ts >= best.ts)) {
      best = { lat, lng, speed, deviceTime: dtStr || null, ts: Number.isFinite(ts) ? ts : 0 };
    }
  }
  return best ? { lat: best.lat, lng: best.lng, speed: best.speed, deviceTime: best.deviceTime } : null;
}

async function fetchVehiclesPayload(): Promise<Record<string, unknown>> {
  if (cachedResponse && Date.now() - cachedResponse.ts < CACHE_TTL_MS) {
    return cachedResponse.payload;
  }

  const debug: Record<string, unknown> = {};

  // 1) Avtomobillərin siyahısını al
  const rawVehs = await gpsPost("/api/v3/vehicles/find", {});
  const vehList = extractArray(rawVehs);
  debug.vehListLen = vehList.length;
  if (vehList.length === 0 && rawVehs && typeof rawVehs === "object") {
    debug.rawVehKeys = Object.keys(rawVehs as Record<string, unknown>).slice(0, 10);
  }

  const vehIds: number[] = [];
  const vehMap = new Map<string, { vehicleId: string | number; name: string }>();

  for (const v of vehList) {
    const vid = pickCI(v, ["vehicleId", "id", "vehicle_id", "objectId"]);
    if (vid === undefined || vid === null || vid === "") continue;
    const key = String(vid);
    const name = String(pickCI(v, ["name", "gosNumber", "number", "plate", "title"]) ?? `Maşın #${key}`).trim();
    vehMap.set(key, { vehicleId: vid as string | number, name });
    if (Number.isFinite(Number(vid))) vehIds.push(Number(vid));

    const lat = Number(pickCI(v, ["latitude", "lat"]));
    const lng = Number(pickCI(v, ["longitude", "lng", "lon"]));
    if (isValidCoord(lat, lng)) {
      lastKnownPos.set(key, {
        lat,
        lng,
        speed: Number(pickCI(v, ["speed"]) ?? 0) || 0,
        deviceTime: String(pickCI(v, ["deviceTime", "recordTime", "serverTime"]) ?? "") || null,
      });
    }
  }

  // 2) Toplu son koordinat sorğusu (getlastdata)
  const posByVehId = new Map<string, { lat: number; lng: number; speed: number; deviceTime: string | null }>();
  if (vehIds.length > 0) {
    try {
      const batchRaw = await gpsPost("/api/v3/vehicles/getlastdata", vehIds);
      const batchArr = extractArray(batchRaw);
      debug.batchLen = batchArr.length;
      for (const item of batchArr) {
        const key = String(pickCI(item, ["vehicleId", "id"]) ?? "");
        if (!key) continue;
        const lat = Number(pickCI(item, ["latitude", "lat"]));
        const lng = Number(pickCI(item, ["longitude", "lng", "lon"]));
        if (!isValidCoord(lat, lng)) continue;
        const pos = {
          lat,
          lng,
          speed: Number(pickCI(item, ["speed"]) ?? 0) || 0,
          deviceTime: String(pickCI(item, ["deviceTime", "recordTime", "serverTime"]) ?? "") || null,
        };
        posByVehId.set(key, pos);
        lastKnownPos.set(key, pos);
      }
    } catch (e) {
      debug.batchErr = e instanceof Error ? e.message : String(e);
    }
  }

  // 3) Sənədləşdirilmiş /api/v3/terminalMessages (son 24 saat, millisaniyəsiz UTC!)
  const missingEntries = Array.from(vehMap.entries()).filter(([k]) => !posByVehId.has(k));
  if (missingEntries.length > 0) {
    const toIso = toIsoSec(new Date());
    const fromIso = toIsoSec(new Date(Date.now() - 24 * 3600_000));
    // Paralel 4-lü paketlərlə sorğu (timeout olmasın, həm də sürətli gəlsin)
    for (let i = 0; i < missingEntries.length; i += 4) {
      if (i > 0) await sleep(250);
      const chunk = missingEntries.slice(i, i + 4);
      await Promise.all(
        chunk.map(async ([key, info]) => {
          try {
            const msgRaw = await gpsPost("/api/v3/terminalMessages", {
              vehicleId: Number.isFinite(Number(info.vehicleId)) ? Number(info.vehicleId) : info.vehicleId,
              from: fromIso,
              to: toIso,
            });
            const msgs = extractArray(msgRaw);
            const best = pickLatestValidMessage(msgs);
            if (best) {
              posByVehId.set(key, best);
              lastKnownPos.set(key, best);
            } else if (!debug.emptyMsgSample) {
              debug.emptyMsgSample = { vid: info.vehicleId, msgCount: msgs.length };
            }
          } catch (e) {
            if (!debug.msgErr) debug.msgErr = e instanceof Error ? e.message : String(e);
          }
        })
      );
    }
  }

  const nowMs = Date.now();
  const vehicles = [];
  for (const [key, info] of vehMap.entries()) {
    const pos = posByVehId.get(key) || lastKnownPos.get(key);
    if (!pos) continue;
    const dtMs = pos.deviceTime ? new Date(pos.deviceTime).getTime() : 0;
    const isFresh = !dtMs || !Number.isFinite(dtMs) || nowMs - dtMs < 15 * 60_000;
    const moving = isFresh && pos.speed > 2;
    vehicles.push({
      vehicleId: info.vehicleId,
      name: info.name,
      lat: pos.lat,
      lng: pos.lng,
      speed: Math.round(pos.speed),
      moving,
      deviceTime: pos.deviceTime,
    });
  }

  const payload: Record<string, unknown> = {
    ok: true,
    updatedAt: new Date().toISOString(),
    totalFound: vehMap.size,
    vehicles,
  };
  if (vehicles.length === 0) payload.debug = debug;
  if (vehicles.length > 0) {
    cachedResponse = { ts: Date.now(), payload };
  }
  return payload;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  try {
    const payload = await fetchVehiclesPayload();
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: CORS_HEADERS,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return new Response(
      JSON.stringify({ ok: false, error: message, vehicles: [] }),
      { status: 500, headers: CORS_HEADERS }
    );
  }
});
