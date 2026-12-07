// BCG GIS — Supabase Edge Function: send-push (100% Native Web Crypto RFC 8291 + RFC 8292)
// Heç bir xarici npm:web-push paketi tələb etmir — Deno / Supabase Edge-də 100% stabil işləyir!

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS"
};

const te = new TextEncoder();

function b64uToBytes(s: string): Uint8Array {
    const pad = "=".repeat((4 - (s.length % 4)) % 4);
    const bin = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

function bytesToB64u(bytes: Uint8Array): string {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
    const total = arrays.reduce((s, a) => s + a.length, 0);
    const out = new Uint8Array(total);
    let off = 0;
    for (const a of arrays) { out.set(a, off); off += a.length; }
    return out;
}

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
    const k = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
}

async function createVapidJwt(aud: string, sub: string, pubB64u: string, privB64u: string): Promise<string> {
    const pubRaw = b64uToBytes(pubB64u);
    const x = bytesToB64u(pubRaw.slice(1, 33));
    const y = bytesToB64u(pubRaw.slice(33, 65));
    const jwk = { kty: "EC", crv: "P-256", x, y, d: privB64u };
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);

    const header = bytesToB64u(te.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
    const payload = bytesToB64u(te.encode(JSON.stringify({
        aud,
        exp: Math.floor(Date.now() / 1000) + 43200,
        sub
    })));
    const unsigned = `${header}.${payload}`;
    const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, te.encode(unsigned)));
    return `${unsigned}.${bytesToB64u(sig)}`;
}

async function encryptWebPushPayload(plaintext: string, p256dhB64u: string, authB64u: string): Promise<Uint8Array> {
    const uaPubBytes = b64uToBytes(p256dhB64u);
    const authSecret = b64uToBytes(authB64u);
    const salt = crypto.getRandomValues(new Uint8Array(16));

    const localKp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const asPubBytes = new Uint8Array(await crypto.subtle.exportKey("raw", localKp.publicKey));
    const uaPubKey = await crypto.subtle.importKey("raw", uaPubBytes, { name: "ECDH", namedCurve: "P-256" }, false, []);
    const sharedSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaPubKey }, localKp.privateKey, 256));

    // RFC 8291 Section 3.3
    const prkKey = await hmacSha256(authSecret, sharedSecret);
    const keyInfo = concatBytes(te.encode("WebPush: info\0"), uaPubBytes, asPubBytes, new Uint8Array([1]));
    const ikm = await hmacSha256(prkKey, keyInfo);

    const prk = await hmacSha256(salt, ikm);
    const cek = (await hmacSha256(prk, concatBytes(te.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])))).slice(0, 16);
    const nonce = (await hmacSha256(prk, concatBytes(te.encode("Content-Encoding: nonce\0"), new Uint8Array([1])))).slice(0, 12);

    const aesKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
    const padded = concatBytes(te.encode(plaintext), new Uint8Array([2])); // final record delimiter 0x02
    const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, padded));

    const header = new Uint8Array(21 + asPubBytes.length);
    header.set(salt, 0);
    new DataView(header.buffer).setUint32(16, 4096, false);
    header[20] = asPubBytes.length;
    header.set(asPubBytes, 21);

    return concatBytes(header, ciphertext);
}

async function sendOnePush(
    sub: { endpoint: string; p256dh: string; auth: string },
    payloadStr: string,
    vapidPub: string,
    vapidPriv: string,
    vapidSub: string
): Promise<{ status: number; err?: string }> {
    const origin = new URL(sub.endpoint).origin;
    const jwt = await createVapidJwt(origin, vapidSub, vapidPub, vapidPriv);
    const body = await encryptWebPushPayload(payloadStr, sub.p256dh, sub.auth);

    const res = await fetch(sub.endpoint, {
        method: "POST",
        headers: {
            "Authorization": `vapid t=${jwt}, k=${vapidPub}`,
            "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream",
            "TTL": "86400",
            "Urgency": "high"
        },
        body
    });
    if (!res.ok) {
        return { status: res.status, err: await res.text().catch(() => "") };
    }
    return { status: res.status };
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

// Bildirişdəki link YALNIZ öz saytımıza aparsın (fişinq qadağası)
const SITE_ORIGIN = "https://bcg-gis.github.io";
function safeUrl(u: unknown): string {
    const s = String(u || "").trim();
    if (!s) return "./?homeTab=daily";
    if (/^\.?\/?\?/.test(s) || /^\.\//.test(s) || (/^\/[^/\\]/.test(s))) return s; // nisbi link
    try { const x = new URL(s); if (x.origin === SITE_ORIGIN) return x.href; } catch (_) {}
    return "./?homeTab=daily";
}
const clip = (v: unknown, n: number) => String(v ?? "").slice(0, n);

Deno.serve(async (req: Request) => {
    if (req.method === "OPTIONS") {
        return new Response("ok", { headers: corsHeaders });
    }
    try {
        const who = await requireStaff(req);
        if (!who) {
            return new Response(JSON.stringify({ ok: false, error: "Giriş tələb olunur (yalnız BCG işçiləri)" }), {
                status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" }
            });
        }
        const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
        const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
        const vapidPub = Deno.env.get("VAPID_PUBLIC_KEY") || "";
        const vapidPriv = Deno.env.get("VAPID_PRIVATE_KEY") || "";
        const vapidSub = Deno.env.get("VAPID_SUBJECT") || "mailto:admin@bcg.az";

        if (!vapidPub || !vapidPriv) {
            return new Response(JSON.stringify({ ok: false, error: "VAPID_PUBLIC_KEY və ya VAPID_PRIVATE_KEY Secrets-də yoxdur" }), {
                status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" }
            });
        }

        const body = await req.json();
        const ALLOWED_ROLES = ["admin", "pmo", "view", "field", "optic"];
        const roles: string[] = (Array.isArray(body?.roles) && body.roles.length ? body.roles : ["admin", "pmo", "view"])
            .map((r: unknown) => String(r)).filter((r: string) => ALLOWED_ROLES.includes(r));

        const payloadStr = JSON.stringify({
            kind: clip(body?.kind || "fault", 24),
            title: clip(body?.title || "🚨 BCG GIS Bildirişi", 120),
            body: clip(body?.body || "Yeni məlumat daxil oldu.", 400),
            url: safeUrl(body?.url),
            tag: clip(body?.tag || `bcg_${body?.kind || "fault"}_${Date.now()}`, 80)
        });

        const sb = createClient(supabaseUrl, serviceKey);
        const { data: subs, error } = await sb
            .from("push_subscriptions")
            .select("endpoint, p256dh, auth")
            .in("user_role", roles);

        if (error) throw error;

        let sent = 0, failed = 0;
        let lastErr = "";
        const expired: string[] = [];

        await Promise.all((subs || []).map(async (s: { endpoint: string; p256dh: string; auth: string }) => {
            try {
                const r = await sendOnePush(s, payloadStr, vapidPub, vapidPriv, vapidSub);
                if (r.status >= 200 && r.status < 300) {
                    sent++;
                } else {
                    failed++;
                    lastErr = `HTTP ${r.status}: ${r.err || ""}`.slice(0, 120);
                    if (r.status === 404 || r.status === 410) expired.push(s.endpoint);
                }
            } catch (err: unknown) {
                failed++;
                lastErr = err instanceof Error ? err.message : String(err);
            }
        }));

        if (expired.length) {
            await sb.from("push_subscriptions").delete().in("endpoint", expired);
        }

        return new Response(JSON.stringify({ ok: true, sent, failed, total: (subs || []).length, lastErr }), {
            status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" }
        });
    } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return new Response(JSON.stringify({ ok: false, error: msg }), {
            status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" }
        });
    }
});
