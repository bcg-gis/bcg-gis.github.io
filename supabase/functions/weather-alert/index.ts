// BCG GIS — Supabase Edge Function: weather-alert
// Gündə 2 dəfə (pg_cron: 10:00 və 13:00 Bakı) Sahə mühəndisləri və Optikçilərə OLDUQLARI YERİN
// (telefonun son yeri) hava proqnozuna görə təhlükəsizlik bildirişi göndərir.
// 10:00 — günün qalanı üçün xəbərdarlıq. 13:00 — yalnız hava DƏYİŞİBSƏ (yeni risk yaranıbsa) yenidən.
// Hava sabitdirsə, heç nə göndərilmir.
// Hava mənbəyi: Open-Meteo (pulsuz, açar tələb etmir).
// Secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, (VAPID_SUBJECT), WEATHER_CRON_SECRET
// Verify JWT = OFF; çağırış "x-cron-secret" başlığı ilə qorunur.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { sendOnePush } from "../_shared/webpush.ts";

const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
    "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, "Content-Type": "application/json" } });

// Yeri məlum olmayan istifadəçi üçün: Bakı
const DEFAULT_LOC = { lat: 40.4093, lng: 49.8671, name: "Bakı" };

type Sub = { endpoint: string; p256dh: string; auth: string; user_role: string; user_name?: string; lat?: number | null; lng?: number | null; wx_sig?: string | null; wx_date?: string | null };
type Risk = { code: string; title: string; dont: string[]; detail: string };

// İş saatlarının QALAN hissəsi (indiki saatdan 19:00-a qədər, Bakı vaxtı) üçün proqnozu qiymətləndir
function evaluate(h: Record<string, number[]>, times: string[], fromHr: number): Risk[] {
    const idx = times.map((t, i) => ({ i, hr: Number(t.slice(11, 13)) })).filter(x => x.hr >= Math.max(8, fromHr) && x.hr <= 19).map(x => x.i);
    const pick = (k: string) => idx.map(i => Number(h[k]?.[i] ?? NaN)).filter(Number.isFinite);
    const max = (a: number[]) => a.length ? Math.max(...a) : NaN;
    const min = (a: number[]) => a.length ? Math.min(...a) : NaN;
    const sum = (a: number[]) => a.reduce((s, v) => s + v, 0);
    const gust = max(pick("wind_gusts_10m")) / 3.6;   // km/s → m/s
    const wind = max(pick("wind_speed_10m")) / 3.6;
    const rain = sum(pick("precipitation"));
    const tMax = max(pick("temperature_2m")), tMin = min(pick("temperature_2m"));
    const codes = pick("weather_code");
    const vis = min(pick("visibility"));
    const out: Risk[] = [];
    if (codes.some(c => c >= 95)) out.push({ code: "storm", title: "⛈️ İldırım / tufan", detail: "gün ərzində ildırım gözlənilir",
        dont: ["Dirəyə, metal konstruksiyaya çıxmaq", "Açıq sahədə kabel çəkmək və svarka etmək", "Ağac və dirək altında sığınmaq"] });
    if (gust >= 15 || wind >= 11) out.push({ code: "wind", title: "💨 Güclü külək", detail: `küləyin sürəti ${Math.round(gust || wind)} m/s-ə qədər`,
        dont: ["Hündürlükdə işləmək (dirək, səbət, nərdivan)", "Havada kabel çəkmək / gərmək", "Yük qaldırmaq (kran, manipulyator)"] });
    if (rain >= 5) out.push({ code: "rain", title: "🌧️ Güclü yağış", detail: `${rain.toFixed(1)} mm yağıntı`,
        dont: ["Qazıntı xəndəyinə və quyuya enmək (uçqun riski)", "Muftanı açıq havada açmaq (nəmlik)", "Elektrik alətləri ilə yaş yerdə işləmək"] });
    if (codes.some(c => (c >= 71 && c <= 77) || c === 85 || c === 86) || tMin <= -3) out.push({ code: "ice", title: "❄️ Qar / buz", detail: `minimum ${Math.round(tMin)}°C`,
        dont: ["Buzlu dirəyə və nərdivana çıxmaq", "Sürüşkən yolda sürətli sürmək", "Uzun müddət isti geyimsiz çöldə qalmaq"] });
    if (tMax >= 38) out.push({ code: "heat", title: "🌡️ Həddindən artıq isti", detail: `maksimum ${Math.round(tMax)}°C`,
        dont: ["12:00–16:00 arası günəş altında ağır iş", "Susuz və papaqsız işləmək", "Maşında uzun müddət mühərriksiz qalmaq"] });
    if (codes.some(c => c === 45 || c === 48) || (Number.isFinite(vis) && vis < 500)) out.push({ code: "fog", title: "🌫️ Duman", detail: "görmə məsafəsi aşağıdır",
        dont: ["Yol kənarında işarəsiz / jiletsiz işləmək", "Dumanda sürətlə sürmək"] });
    return out;
}

async function forecast(lat: number, lng: number, fromHr: number) {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lng.toFixed(3)}`
        + `&hourly=temperature_2m,precipitation,wind_speed_10m,wind_gusts_10m,weather_code,visibility&forecast_days=1&timezone=Asia%2FBaku`;
    const r = await fetch(url);
    if (!r.ok) throw new Error(`Open-Meteo HTTP ${r.status}`);
    const j = await r.json();
    return evaluate(j.hourly || {}, j.hourly?.time || [], fromHr);
}

Deno.serve(async (req: Request) => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
    try {
        const secret = Deno.env.get("WEATHER_CRON_SECRET") || "";
        if (!secret || req.headers.get("x-cron-secret") !== secret) return json({ ok: false, error: "icazə yoxdur" }, 401);
        const body = await req.json().catch(() => ({}));
        const dry = Boolean(body?.dry); // dry=true → göndərmədən nəticəni qaytar (yoxlama üçün)
        const roles: string[] = Array.isArray(body?.roles) && body.roles.length ? body.roles : ["field", "optic"];

        const sb = createClient(Deno.env.get("SUPABASE_URL") || "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "");
        // Bakı vaxtı: bugünkü tarix və saat
        const baku = new Date(Date.now() + 4 * 3600 * 1000);
        const today = baku.toISOString().slice(0, 10);
        const hourNow = Number(body?.hour ?? baku.getUTCHours());
        const { data: subs, error } = await sb.from("push_subscriptions").select("endpoint, p256dh, auth, user_role, user_name, lat, lng, wx_sig, wx_date").in("user_role", roles);
        if (error) throw error;

        // Yaxın yerləri qruplaşdır (~25 km) — hava API-yə az sorğu
        const groups = new Map<string, { lat: number; lng: number; subs: Sub[] }>();
        (subs || []).forEach((s: Sub) => {
            const lat = Number.isFinite(Number(s.lat)) && s.lat ? Number(s.lat) : DEFAULT_LOC.lat;
            const lng = Number.isFinite(Number(s.lng)) && s.lng ? Number(s.lng) : DEFAULT_LOC.lng;
            const k = `${(Math.round(lat * 4) / 4).toFixed(2)},${(Math.round(lng * 4) / 4).toFixed(2)}`;
            if (!groups.has(k)) groups.set(k, { lat, lng, subs: [] });
            groups.get(k)!.subs.push(s);
        });

        const vPub = Deno.env.get("VAPID_PUBLIC_KEY") || "", vPriv = Deno.env.get("VAPID_PRIVATE_KEY") || "", vSub = Deno.env.get("VAPID_SUBJECT") || "mailto:admin@bcg.az";
        let sent = 0, failed = 0, skipped = 0;
        const report: unknown[] = [];
        const expired: string[] = [];
        for (const g of groups.values()) {
            let risks: Risk[] = [];
            try { risks = await forecast(g.lat, g.lng, hourNow); } catch (e) { report.push({ at: [g.lat, g.lng], error: String(e) }); continue; }
            report.push({ at: [g.lat, g.lng], users: g.subs.length, risks: risks.map(r => r.code) });
            if (!risks.length) { skipped += g.subs.length; continue; }
            const sig = risks.map(r => r.code).sort().join(",");
            // Bu gün eyni xəbərdarlıq artıq göndərilibsə (məs. 10:00-da) — 13:00-da təkrar göndərmə; yalnız YENİ risk varsa göndər
            const targets = g.subs.filter(s => {
                if (s.wx_date !== today || !s.wx_sig) return true;
                const had = new Set(String(s.wx_sig).split(","));
                return sig.split(",").some(c => !had.has(c));
            });
            skipped += g.subs.length - targets.length;
            if (!targets.length) continue;
            const main = risks[0];
            const dont = [...new Set(risks.flatMap(r => r.dont))].slice(0, 4);
            const payload = JSON.stringify({
                kind: "weather",
                title: `⚠️ ${hourNow >= 12 ? "Hava dəyişir" : "Hava qeyri-sabitdir"}: ${risks.map(r => r.title.split(" ").slice(1).join(" ")).join(", ")}`,
                body: `Bu gün ${main.detail}. Təhlükəsizlik qaydalarına əməl edin! QADAĞANDIR: ${dont.join("; ")}.`,
                url: "./",
                tag: `bcg_weather_${new Date().toISOString().slice(0, 10)}`
            });
            if (dry) continue;
            await Promise.all(targets.map(async s => {
                try {
                    const r = await sendOnePush(s, payload, vPub, vPriv, vSub);
                    if (r.status >= 200 && r.status < 300) {
                        sent++;
                        const merged = s.wx_date === today && s.wx_sig ? [...new Set([...String(s.wx_sig).split(","), ...sig.split(",")])].join(",") : sig;
                        await sb.from("push_subscriptions").update({ wx_sig: merged, wx_date: today }).eq("endpoint", s.endpoint);
                    }
                    else { failed++; if (r.status === 404 || r.status === 410) expired.push(s.endpoint); }
                } catch (_) { failed++; }
            }));
        }
        if (expired.length) await sb.from("push_subscriptions").delete().in("endpoint", expired);
        return json({ ok: true, dry, hour: hourNow, sent, failed, skipped, groups: groups.size, report });
    } catch (err: unknown) {
        return json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
});
