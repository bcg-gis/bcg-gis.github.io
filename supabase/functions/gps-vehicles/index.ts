// BCG GIS — Supabase Edge Function: gps-vehicles (Final)
// GPS.AZ (GLONASSSoft API v3 — https://baku.gps.az) canlı maşın mövqeləri
// 1) POST /api/v3/auth/login
// 2) POST /api/v3/vehicles/find
// 3) POST /api/v3/vehicles/getlastdata  ({ vehiclesIds: [...] }) — 1 sorğuda bütün maşınlar!
//    Fallback: POST /api/v3/terminalMessages

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};

const BASE_URL = (Deno.env.get("GPS_AZ_BASE_URL") || "https://baku.gps.az").replace(/\/+$/, "");
const CACHE_TTL_MS = 5_000;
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

function extractPosFromObject(raw: Record<string, unknown>): {
  lat: number;
  lng: number;
  speed: number;
  deviceTime: string | null;
} | null {
  const candidates: Record<string, unknown>[] = [raw];
  for (const nestKey of ["lastData", "lastPosition", "lastMessage", "position", "location", "gps", "state", "telemetry", "navigation"]) {
    const sub = pickCI(raw, [nestKey]);
    if (sub && typeof sub === "object" && !Array.isArray(sub)) {
      candidates.push(sub as Record<string, unknown>);
    }
  }
  for (const obj of candidates) {
    const lat = Number(pickCI(obj, ["latitude", "lat", "y"]));
    const lng = Number(pickCI(obj, ["longitude", "lng", "lon", "x"]));
    if (isValidCoord(lat, lng)) {
      const dtVal = pickCI(obj, ["deviceTime", "recordTime", "serverTime", "lastTime", "time", "date", "fixTime"]);
      const spdVal = pickCI(obj, ["speed", "spd"]);
      return {
        lat,
        lng,
        speed: Number(spdVal ?? 0) || 0,
        deviceTime: dtVal ? String(dtVal) : null,
      };
    }
  }
  return null;
}

function extractArray(raw: unknown): Record<string, unknown>[] {
  if (Array.isArray(raw)) return raw as Record<string, unknown>[];
  if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    for (const k of ["vehicles", "Vehicles", "messages", "Messages", "items", "Items", "data", "Data", "list", "List", "result", "Result", "rows", "objects"]) {
      if (Array.isArray(o[k])) return o[k] as Record<string, unknown>[];
    }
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
  try { json = JSON.parse(txt); } catch { json = null; }
  if (!res.ok) throw new Error(`GPS.az login xətası (HTTP ${res.status}): ${txt.slice(0, 220)}`);
  const token = String((json && pickCI(json, ["AuthId", "authId", "token", "sessionId", "id"])) || "").trim();
  if (!token) throw new Error(`GPS.az AuthId qaytarmadı: ${txt.slice(0, 220)}`);
  cachedAuthId = token;
  cachedAuthAt = Date.now();
  return token;
}

async function gpsPost(path: string, body: unknown, retryOn401 = true): Promise<unknown> {
  const authId = await gpsLogin(false);
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Auth": authId },
    body: JSON.stringify(body),
  });
  if (res.status === 401 && retryOn401) {
    cachedAuthId = "";
    const freshAuth = await gpsLogin(true);
    const retry = await fetch(`${BASE_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Auth": freshAuth },
      body: JSON.stringify(body),
    });
    const rTxt = await retry.text();
    if (!retry.ok) throw new Error(`HTTP ${retry.status}: ${rTxt.slice(0, 260)}`);
    return rTxt ? JSON.parse(rTxt) : null;
  }
  const txt = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${txt.slice(0, 260)}`);
  return txt ? JSON.parse(txt) : null;
}

function pickLatestValidMessage(messages: unknown[]) {
  let best: { lat: number; lng: number; speed: number; deviceTime: string | null; ts: number } | null = null;
  for (const raw of messages) {
    if (!raw || typeof raw !== "object") continue;
    const pos = extractPosFromObject(raw as Record<string, unknown>);
    if (!pos) continue;
    const ts = pos.deviceTime ? new Date(pos.deviceTime).getTime() : 0;
    if (!best || (Number.isFinite(ts) && ts >= best.ts)) {
      best = { ...pos, ts: Number.isFinite(ts) ? ts : 0 };
    }
  }
  return best ? { lat: best.lat, lng: best.lng, speed: best.speed, deviceTime: best.deviceTime } : null;
}

async function fetchVehiclesPayload(): Promise<Record<string, unknown>> {
  if (cachedResponse && Date.now() - cachedResponse.ts < CACHE_TTL_MS) {
    return cachedResponse.payload;
  }

  const debug: Record<string, unknown> = {};
  const rawVehs = await gpsPost("/api/v3/vehicles/find", {});
  const vehList = extractArray(rawVehs);

  const vehIdsNum: number[] = [];
  const vehByKey = new Map<string, { vehicleId: string | number; name: string }>();
  const guidToKey = new Map<string, string>();
  const posByKey = new Map<string, { lat: number; lng: number; speed: number; deviceTime: string | null }>();

  for (const v of vehList) {
    const vid = pickCI(v, ["vehicleId", "id"]);
    const vguid = String(pickCI(v, ["vehicleGuid", "guid"]) ?? "").trim();
    if ((vid === undefined || vid === null || vid === "") && !vguid) continue;
    const key = String(vid ?? vguid);
    const name = String(pickCI(v, ["name", "gosNumber", "number", "plate"]) ?? `Maşın #${key}`).trim();
    vehByKey.set(key, { vehicleId: (vid ?? vguid) as string | number, name });
    if (vguid) guidToKey.set(vguid.toLowerCase(), key);
    if (vid !== undefined && Number.isFinite(Number(vid))) vehIdsNum.push(Number(vid));
  }

  // 1) Ən sürətli toplu metod: /api/v3/vehicles/getlastdata ({ vehiclesIds })
  if (vehIdsNum.length > 0) {
    try {
      const batchRaw = await gpsPost("/api/v3/vehicles/getlastdata", { vehiclesIds: vehIdsNum });
      const batchArr = extractArray(batchRaw);
      for (const item of batchArr) {
        const g = String(pickCI(item, ["vehicleGuid", "guid"]) ?? "").trim().toLowerCase();
        const idStr = String(pickCI(item, ["vehicleId", "id"]) ?? "").trim();
        const key = (idStr && vehByKey.has(idStr) ? idStr : "") || (g && guidToKey.get(g)) || "";
        if (!key) continue;
        const pos = extractPosFromObject(item);
        if (!pos) continue;
        posByKey.set(key, pos);
        lastKnownPos.set(key, pos);
      }
    } catch (e) {
      debug.getlastdataErr = e instanceof Error ? e.message : String(e);
    }
  }

  // 2) Fallback: /api/v3/terminalMessages (əgər getlastdata 403 veribsə)
  const missingEntries = Array.from(vehByKey.entries()).filter(([k]) => !posByKey.has(k));
  if (missingEntries.length > 0) {
    const toIso = toIsoSec(new Date());
    const fromIso = toIsoSec(new Date(Date.now() - 24 * 3600_000));
    let forbidden = false;
    for (let i = 0; i < missingEntries.length && !forbidden; i++) {
      const [key, info] = missingEntries[i];
      if (i > 0) await sleep(200);
      try {
        const msgRaw = await gpsPost("/api/v3/terminalMessages", {
          vehicleId: Number.isFinite(Number(info.vehicleId)) ? Number(info.vehicleId) : info.vehicleId,
          from: fromIso,
          to: toIso,
        });
        const best = pickLatestValidMessage(extractArray(msgRaw));
        if (best) {
          posByKey.set(key, best);
          lastKnownPos.set(key, best);
        }
      } catch (e) {
        const em = e instanceof Error ? e.message : String(e);
        if (!debug.terminalMessagesErr) debug.terminalMessagesErr = em;
        if (em.includes("HTTP 403")) forbidden = true;
      }
    }
  }

  const nowMs = Date.now();
  const vehicles = [];
  for (const [key, info] of vehByKey.entries()) {
    const pos = posByKey.get(key) || lastKnownPos.get(key);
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
    totalFound: vehByKey.size,
    vehicles,
  };
  if (vehicles.length === 0) payload.debug = debug;
  if (vehicles.length > 0) cachedResponse = { ts: Date.now(), payload };
  return payload;
}


// ---------------------------------------------------------------- GİRİŞ YOXLAMASI (v184)
// Yalnız sayta Supabase hesabı ilə girmiş AKTİV işçi (public.bcg_staff) çağıra bilər.
// bcg_staff hələ yaradılmayıbsa (SQL işə salınmayıb) — istənilən girişli istifadəçiyə icazə verilir.
async function requireStaff(req: Request): Promise<{ email: string; role: string } | null> {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token || token.split(".").length !== 3) return null; // anon / publishable açar istifadəçi tokeni deyil
  const sb = createClient(Deno.env.get("SUPABASE_URL") || "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "", { auth: { persistSession: false } });
  const { data, error } = await sb.auth.getUser(token);
  const email = String(data?.user?.email || "").trim().toLowerCase();
  if (error || !email) return null;
  const { data: st, error: stErr } = await sb.from("bcg_staff").select("role, active").eq("email", email).maybeSingle();
  if (stErr) return { email, role: "staff" }; // cədvəl yoxdur → keçid dövrü
  if (!st || st.active === false) return null;
  return { email, role: String(st.role || "staff") };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }
  try {
    const who = await requireStaff(req);
    if (!who) {
      return new Response(JSON.stringify({ ok: false, error: "Giriş tələb olunur (yalnız BCG işçiləri)", vehicles: [] }), { status: 401, headers: CORS_HEADERS });
    }
    const payload = await fetchVehiclesPayload();
    return new Response(JSON.stringify(payload), { status: 200, headers: CORS_HEADERS });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return new Response(
      JSON.stringify({ ok: false, error: message, vehicles: [] }),
      { status: 500, headers: CORS_HEADERS }
    );
  }
});
