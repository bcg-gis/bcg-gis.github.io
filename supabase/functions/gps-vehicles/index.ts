// BCG GIS — Supabase Edge Function: gps-vehicles
// GPS.AZ (GLONASSSoft API v3 — https://baku.gps.az) canlı maşın mövqeləri
// Login və parol YALNIZ Supabase Secrets-də saxlanılır (frontend-ə heç vaxt düşmür!).
//
// Lazımi Supabase Secrets (Project Settings → Edge Functions → Secrets):
//   GPS_AZ_LOGIN     = BuildingsAPİ
//   GPS_AZ_PASSWORD  = <şifrəniz>
//   GPS_AZ_BASE_URL  = https://baku.gps.az   (istəyə bağlı, default budur)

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

function isValidCoord(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    !(lat === 0 && lng === 0) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  );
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
    json?.AuthId ?? json?.authId ?? json?.token ?? json?.Token ?? ""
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
    const lat = Number(m.latitude ?? m.lat);
    const lng = Number(m.longitude ?? m.lng ?? m.lon);
    if (!isValidCoord(lat, lng)) continue;
    const dtStr = String(m.deviceTime ?? m.recordTime ?? m.serverTime ?? "");
    const ts = dtStr ? new Date(dtStr).getTime() : 0;
    const speed = Number(m.speed ?? 0) || 0;
    if (!best || (Number.isFinite(ts) && ts >= best.ts)) {
      best = { lat, lng, speed, deviceTime: dtStr || null, ts: Number.isFinite(ts) ? ts : 0 };
    }
  }
  return best ? { lat: best.lat, lng: best.lng, speed: best.speed, deviceTime: best.deviceTime } : null;
}

function extractArray(raw: unknown): Record<string, unknown>[] {
  if (Array.isArray(raw)) return raw as Record<string, unknown>[];
  if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    for (const k of ["vehicles", "items", "data", "messages", "result"]) {
      if (Array.isArray(o[k])) return o[k] as Record<string, unknown>[];
    }
  }
  return [];
}

async function fetchVehiclesPayload(): Promise<Record<string, unknown>> {
  if (cachedResponse && Date.now() - cachedResponse.ts < CACHE_TTL_MS) {
    return cachedResponse.payload;
  }

  // 1) Avtomobillərin siyahısını al
  const rawVehs = await gpsPost("/api/v3/vehicles/find", {});
  const vehList = extractArray(rawVehs);
  const vehIds: number[] = [];
  const vehMap = new Map<string, { vehicleId: string | number; name: string }>();

  for (const v of vehList) {
    const vid = v.vehicleId ?? v.id ?? v.Id;
    if (vid === undefined || vid === null || vid === "") continue;
    const key = String(vid);
    const name = String(v.name ?? v.Name ?? v.number ?? v.plate ?? `Maşın #${key}`).trim();
    vehMap.set(key, { vehicleId: vid as string | number, name });
    if (Number.isFinite(Number(vid))) vehIds.push(Number(vid));

    // Əgər vehicles/find cavabında koordinat artıq gəlibsə ehtiyat kimi saxla
    const lat = Number(v.latitude ?? v.lat);
    const lng = Number(v.longitude ?? v.lng ?? v.lon);
    if (isValidCoord(lat, lng)) {
      lastKnownPos.set(key, {
        lat,
        lng,
        speed: Number(v.speed ?? 0) || 0,
        deviceTime: String(v.deviceTime ?? v.recordTime ?? v.serverTime ?? "") || null,
      });
    }
  }

  // 2) Sürətli toplu metod: /api/v3/vehicles/getlastdata (1 sorğuda bütün maşınlar!)
  const posByVehId = new Map<string, { lat: number; lng: number; speed: number; deviceTime: string | null }>();
  if (vehIds.length > 0) {
    try {
      const batchRaw = await gpsPost("/api/v3/vehicles/getlastdata", vehIds);
      const batchArr = extractArray(batchRaw);
      for (const item of batchArr) {
        const key = String(item.vehicleId ?? item.id ?? "");
        if (!key) continue;
        const lat = Number(item.latitude ?? item.lat);
        const lng = Number(item.longitude ?? item.lng ?? item.lon);
        if (!isValidCoord(lat, lng)) continue;
        const pos = {
          lat,
          lng,
          speed: Number(item.speed ?? 0) || 0,
          deviceTime: String(item.recordTime ?? item.deviceTime ?? item.serverTime ?? "") || null,
        };
        posByVehId.set(key, pos);
        lastKnownPos.set(key, pos);
      }
    } catch {
      // getlastdata icazəsi yoxdursa aşağıdakı terminalMessages fallback işləyəcək
    }
  }

  // 3) Fallback: sənədləşdirilmiş /api/v3/terminalMessages (yalnız koordinatı çatmayan maşınlar üçün)
  const missingEntries = Array.from(vehMap.entries()).filter(([k]) => !posByVehId.has(k));
  if (missingEntries.length > 0) {
    const toIso = new Date().toISOString();
    const fromIso = new Date(Date.now() - 6 * 3600_000).toISOString(); // son 6 saat (UTC)
    for (let i = 0; i < missingEntries.length; i++) {
      const [key, info] = missingEntries[i];
      if (i > 0) await sleep(350); // rate-limit qoruması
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
        }
      } catch {
        // Tək maşın xətası digərlərini dayandırmasın
      }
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

  const payload = {
    ok: true,
    updatedAt: new Date().toISOString(),
    totalFound: vehMap.size,
    vehicles,
  };
  cachedResponse = { ts: Date.now(), payload };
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
