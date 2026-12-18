// BCG GIS — Supabase Edge Function: gps-vehicles (Final)
// GPS.AZ (GLONASSSoft API v3 — https://baku.gps.az) canlı maşın mövqeləri
// v217: 2 park — body { fleet: "avicom" } → Avicom hesabı (Secrets: GPS_AZ_AVICOM_LOGIN / GPS_AZ_AVICOM_PASSWORD).
//       Boş body / fleet:"bcg" → BCG hesabı (GPS_AZ_LOGIN / GPS_AZ_PASSWORD). İcazə: bcg_staff.fleets.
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

type Fleet = "bcg" | "avicom";
type FleetCache = {
  authId: string;
  authAt: number;
  response: { ts: number; payload: Record<string, unknown> } | null;
  lastKnownPos: Map<string, { lat: number; lng: number; speed: number; deviceTime: string | null }>;
};
const CACHES: Record<Fleet, FleetCache> = {
  bcg: { authId: "", authAt: 0, response: null, lastKnownPos: new Map() },
  avicom: { authId: "", authAt: 0, response: null, lastKnownPos: new Map() },
};
const CREDS: Record<Fleet, { login: string; password: string; base: string }> = {
  bcg: { login: "GPS_AZ_LOGIN", password: "GPS_AZ_PASSWORD", base: "GPS_AZ_BASE_URL" },
  avicom: { login: "GPS_AZ_AVICOM_LOGIN", password: "GPS_AZ_AVICOM_PASSWORD", base: "GPS_AZ_AVICOM_BASE_URL" },
};
const baseUrl = (fleet: Fleet) => (Deno.env.get(CREDS[fleet].base) || BASE_URL).replace(/\/+$/, "");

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

async function gpsLogin(fleet: Fleet, force = false): Promise<string> {
  const C = CACHES[fleet];
  if (!force && C.authId && Date.now() - C.authAt < AUTH_TTL_MS) {
    return C.authId;
  }
  const login = Deno.env.get(CREDS[fleet].login) || "";
  const password = Deno.env.get(CREDS[fleet].password) || "";
  if (!login || !password) {
    throw new Error(`Supabase Secrets-də ${CREDS[fleet].login} və ${CREDS[fleet].password} təyin olunmayıb`);
  }

  const res = await fetch(`${baseUrl(fleet)}/api/v3/auth/login`, {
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
  C.authId = token;
  C.authAt = Date.now();
  return token;
}

async function gpsPost(fleet: Fleet, path: string, body: unknown, retryOn401 = true): Promise<unknown> {
  const authId = await gpsLogin(fleet, false);
  const res = await fetch(`${baseUrl(fleet)}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Auth": authId },
    body: JSON.stringify(body),
  });
  if (res.status === 401 && retryOn401) {
    CACHES[fleet].authId = "";
    const freshAuth = await gpsLogin(fleet, true);
    const retry = await fetch(`${baseUrl(fleet)}${path}`, {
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

async function fetchVehiclesPayload(fleet: Fleet): Promise<Record<string, unknown>> {
  const C = CACHES[fleet];
  const lastKnownPos = C.lastKnownPos;
  if (C.response && Date.now() - C.response.ts < CACHE_TTL_MS) {
    return C.response.payload;
  }

  const debug: Record<string, unknown> = {};
  const rawVehs = await gpsPost(fleet, "/api/v3/vehicles/find", {});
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
      const batchRaw = await gpsPost(fleet, "/api/v3/vehicles/getlastdata", { vehiclesIds: vehIdsNum });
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
        const msgRaw = await gpsPost(fleet, "/api/v3/terminalMessages", {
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
    fleet,
    updatedAt: new Date().toISOString(),
    totalFound: vehByKey.size,
    vehicles,
  };
  if (vehicles.length === 0) payload.debug = debug;
  if (vehicles.length > 0) C.response = { ts: Date.now(), payload };
  return payload;
}


// ---------------------------------------------------------------- GİRİŞ YOXLAMASI (v184)
// Yalnız sayta Supabase hesabı ilə girmiş AKTİV işçi (public.bcg_staff) çağıra bilər.
// bcg_staff hələ yaradılmayıbsa (SQL işə salınmayıb) — istənilən girişli istifadəçiyə icazə verilir.
async function requireStaff(req: Request): Promise<{ email: string; role: string; fleets: string } | null> {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token || token.split(".").length !== 3) return null; // anon / publishable açar istifadəçi tokeni deyil
  const sb = createClient(Deno.env.get("SUPABASE_URL") || "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "", { auth: { persistSession: false } });
  const { data, error } = await sb.auth.getUser(token);
  const email = String(data?.user?.email || "").trim().toLowerCase();
  if (error || !email) return null;
  let { data: st, error: stErr } = await sb.from("bcg_staff").select("role, active, fleets").eq("email", email).maybeSingle();
  if (stErr) { // v217: fleets sütunu hələ yoxdur (02_masin_parklari.sql işə salınmayıb)
    const r2 = await sb.from("bcg_staff").select("role, active").eq("email", email).maybeSingle();
    if (r2.error) return { email, role: "staff", fleets: "bcg" }; // cədvəl yoxdur → keçid dövrü (yalnız BCG)
    st = r2.data as typeof st;
  }
  if (!st || st.active === false) return null;
  const role = String(st.role || "staff");
  const fl = String((st as Record<string, unknown>).fleets || "").toLowerCase();
  return { email, role, fleets: ["bcg", "avicom", "both"].includes(fl) ? fl : (role === "admin" ? "both" : "bcg") };
}

const GUEST_ORIGINS = ["https://bcg-gis.github.io"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }
  try {
    let who = await requireStaff(req);
    // v243: Status qonağı (pmdesk / sitesurvey-dən parolsuz baxış) — girişsiz sorğu YALNIZ saytımızın brauzerindən (Origin) qəbul olunur.
    // QEYD (Turan bəyin qərarı, risk qəbul edilib): Origin başlığını brauzer xaricində saxtalaşdırmaq mümkündür — maşınların yeri faktiki açıqdır.
    if (!who) {
      const origin = (req.headers.get("Origin") || "").toLowerCase();
      if (GUEST_ORIGINS.includes(origin)) who = { email: "status-guest", role: "guest", fleets: "both" };
    }
    if (!who) {
      return new Response(JSON.stringify({ ok: false, error: "Giriş tələb olunur (yalnız BCG işçiləri)", vehicles: [] }), { status: 401, headers: CORS_HEADERS });
    }
    let fleet: Fleet = "bcg";
    try {
      const qf = new URL(req.url).searchParams.get("fleet");
      const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
      if (String((body as Record<string, unknown>)?.fleet || qf || "").toLowerCase() === "avicom") fleet = "avicom";
    } catch { /* boş body */ }
    const allowed = who.fleets === "both" ? ["bcg", "avicom"] : [who.fleets];
    if (!allowed.includes(fleet)) {
      return new Response(JSON.stringify({ ok: false, error: `Bu maşın parkına icazəniz yoxdur (${fleet})`, vehicles: [] }), { status: 403, headers: CORS_HEADERS });
    }
    const payload = await fetchVehiclesPayload(fleet);
    return new Response(JSON.stringify(payload), { status: 200, headers: CORS_HEADERS });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return new Response(
      JSON.stringify({ ok: false, error: message, vehicles: [] }),
      { status: 500, headers: CORS_HEADERS }
    );
  }
});
