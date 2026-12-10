// BCG GIS — Supabase Edge Function: avicom-sso (v207: Firebase + Supabase)
// Avicom proqramına (onların Supabase-i) giriş etmiş BCG əməkdaşını BCG-yə PAROLSUZ buraxır.
//
// Axın:
//   1) Avicom səhifəsi BCG pəncərəsinə istifadəçinin Avicom access_token-ini göndərir (postMessage).
//   2) BCG saytı tokeni bura POST edir: { token }.
//   3) Token yoxlanılır — saxta token keçmir:
//      • Avicom FIREBASE işlədirsə: Google-un açıq açarları ilə imza + layihə ID-si (aud/iss) + müddət yoxlanılır.
//      • Avicom SUPABASE işlədirsə: onların /auth/v1/user ünvanında yoxlanılır.
//   4) Email AVICOM_ALLOW qaydasına uyğundursa: BCG-də hesab (yoxdursa) yaradılır, bcg_staff-a
//      "survey" (📍 Nöqtə Təyini) rolu ilə yazılır və BCG sessiyası qaytarılır.
//   Admin bcg_staff-da active=false etsə həmin adam girə bilməz.
//
// Secrets (Supabase → Edge Functions → Secrets):
//   AVICOM_FIREBASE_PROJECT_ID — Avicom Firebase layihəsinin ID-si (firebaseConfig.projectId, saytlarında açıqdır)
//   — və ya Supabase üçün —
//   AVICOM_SUPABASE_URL  — Avicom Supabase layihəsinin URL-i (https://xxxx.supabase.co)
//   AVICOM_ANON_KEY      — Avicom-un publishable/anon açarı (onların saytında da açıqdır)
//   AVICOM_ALLOW         — kimlər buraxılsın (email regex). Məs: @bcg\.az$   ya da   ^(ali|veli)@avicom\.az$
//                          Boşdursa HEÇ KİM buraxılmır.
//   (SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY avtomatik mövcuddur)
// Verify JWT = OFF

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { createRemoteJWKSet, jwtVerify } from "https://esm.sh/jose@5.9.6";

// Firebase ID token imza açarları (Google, açıq)
const FIREBASE_JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"));

type AvUser = { email: string; name: string };
async function verifyFirebase(token: string, projectId: string): Promise<AvUser | null> {
  try {
    const { payload } = await jwtVerify(token, FIREBASE_JWKS, {
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId,
      algorithms: ["RS256"],
    });
    if (!payload.sub) return null;
    const email = String(payload.email || "").trim().toLowerCase();
    return { email, name: String(payload.name || "") };
  } catch (_) { return null; }
}
async function verifySupabase(token: string, avUrl: string, avKey: string): Promise<AvUser | null> {
  const r = await fetch(`${avUrl}/auth/v1/user`, { headers: { apikey: avKey, Authorization: `Bearer ${token}` } });
  if (!r.ok) return null;
  const av = await r.json();
  const meta = av?.user_metadata || {};
  return { email: String(av?.email || "").trim().toLowerCase(), name: String(meta.full_name || meta.name || meta.display_name || "") };
}

const SITE_ORIGIN = "https://bcg-gis.github.io";
const cors = (_origin: string | null) => ({
  "Access-Control-Allow-Origin": SITE_ORIGIN, // yalnız BCG saytı çağıra bilər
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
});
const json = (origin: string | null, status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(origin), "Content-Type": "application/json; charset=utf-8" } });

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(origin) });
  if (req.method !== "POST") return json(origin, 405, { ok: false, error: "POST lazımdır" });

  try {
    const fbProject = (Deno.env.get("AVICOM_FIREBASE_PROJECT_ID") || "").trim();
    const avUrl = (Deno.env.get("AVICOM_SUPABASE_URL") || "").replace(/\/+$/, "");
    const avKey = Deno.env.get("AVICOM_ANON_KEY") || "";
    const allowSrc = (Deno.env.get("AVICOM_ALLOW") || "").trim();
    if (!allowSrc || (!fbProject && !(avUrl && avKey))) return json(origin, 500, { ok: false, error: "Avicom girişi hələ qurulmayıb (Secrets)" });

    const { token } = await req.json().catch(() => ({ token: "" }));
    if (!token || typeof token !== "string" || token.split(".").length !== 3 || token.length > 8000) {
      return json(origin, 400, { ok: false, error: "Token yoxdur" });
    }

    // 1) Token Avicom serverində yoxlanılır
    const av = fbProject ? await verifyFirebase(token, fbProject) : await verifySupabase(token, avUrl, avKey);
    if (!av) return json(origin, 401, { ok: false, error: "Avicom girişi təsdiqlənmədi — Avicom-a yenidən girin" });
    const email = av.email;
    if (!email) return json(origin, 401, { ok: false, error: "Avicom hesabında email yoxdur" });

    // 2) Kimlər buraxılır
    let allowed = false;
    try { allowed = new RegExp(allowSrc, "i").test(email); } catch (_) { allowed = false; }
    if (!allowed) return json(origin, 403, { ok: false, error: "Bu Avicom hesabına BCG girişi verilməyib" });

    const name = String(av.name || email.split("@")[0]).slice(0, 80);

    const sbUrl = Deno.env.get("SUPABASE_URL") || "";
    const admin = createClient(sbUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "", { auth: { persistSession: false, autoRefreshToken: false } });
    const pub = createClient(sbUrl, Deno.env.get("SUPABASE_ANON_KEY") || "", { auth: { persistSession: false, autoRefreshToken: false } });

    // 3) bcg_staff: admin bağlayıbsa (active=false) girişi yoxdur; yoxdursa "survey" rolu ilə əlavə olunur
    const { data: st } = await admin.from("bcg_staff").select("role, active").eq("email", email).maybeSingle();
    if (st && st.active === false) return json(origin, 403, { ok: false, error: "BCG admini bu hesabı bağlayıb" });
    const role = st?.role ? String(st.role) : "survey";
    if (!st) await admin.from("bcg_staff").insert({ email, role: "survey", name, active: true });

    // 4) BCG Auth hesabı (yoxdursa yaradılır — parolsuz, təsdiqli)
    const created = await admin.auth.admin.createUser({ email, email_confirm: true, user_metadata: { name, via: "avicom" } });
    if (created.error && !/already|registered|exists/i.test(created.error.message || "")) {
      return json(origin, 500, { ok: false, error: "BCG hesabı yaradılmadı" });
    }

    // 5) Sessiya: bir dəfəlik giriş linkinin hash-i ilə dərhal təsdiq
    const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
    const hashed = link.data?.properties?.hashed_token;
    if (link.error || !hashed) return json(origin, 500, { ok: false, error: "Sessiya yaradılmadı" });
    const ver = await pub.auth.verifyOtp({ type: "magiclink", token_hash: hashed });
    const s = ver.data?.session;
    if (ver.error || !s) return json(origin, 500, { ok: false, error: "Sessiya təsdiqlənmədi" });

    // Rol tətbiqdə "profiles.role"-dan da oxunur — yalnız yeni (survey) hesablar üçün yazılır
    if (role === "survey" && s.user?.id) {
      try { await admin.from("profiles").upsert({ id: s.user.id, email, role: "survey" }, { onConflict: "id" }); } catch (_) {}
    }

    try {
      await admin.from("audit_logs").insert({ action: "Avicom girişi", category: "🔗 Avicom", item_name: email, details: `${name} Avicom hesabı ilə BCG Nöqtə Təyininə girdi` });
    } catch (_) {}

    return json(origin, 200, {
      ok: true,
      access_token: s.access_token,
      refresh_token: s.refresh_token,
      user: { id: s.user?.id, email, name, role },
    });
  } catch (e) {
    console.error("avicom-sso:", e);
    return json(origin, 500, { ok: false, error: "Server xətası" });
  }
});
