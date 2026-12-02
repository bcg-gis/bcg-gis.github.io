// BCG GIS — Supabase Edge Function: send-push
// Sayt bağlı və telefon kilidli olanda belə PWA Web Push bildirişi göndərir.
// Tələb olunan Secrets (Supabase → Edge Functions → Secrets):
//   VAPID_PUBLIC_KEY  = BMsXG_8Yn7JhnJ2CaxrbKWkK1yiPlWKibq4KmiWqb2LJ6SpeJy5X0RKaiIc7pDKw_s40OKz4zQnRB7zhK3AZzyE
//   VAPID_PRIVATE_KEY = (sizin gizli açarınız)
//   VAPID_SUBJECT     = mailto:admin@bcg.az

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";

const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS"
};

Deno.serve(async (req: Request) => {
    if (req.method === "OPTIONS") {
        return new Response("ok", { headers: corsHeaders });
    }
    try {
        const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
        const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
        const vapidPub = Deno.env.get("VAPID_PUBLIC_KEY") || "";
        const vapidPriv = Deno.env.get("VAPID_PRIVATE_KEY") || "";
        const vapidSub = Deno.env.get("VAPID_SUBJECT") || "mailto:admin@bcg.az";

        if (!vapidPub || !vapidPriv) {
            return new Response(JSON.stringify({ error: "VAPID keys not configured" }), {
                status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" }
            });
        }

        webpush.setVapidDetails(vapidSub, vapidPub, vapidPriv);

        const body = await req.json();
        const roles: string[] = Array.isArray(body?.roles) && body.roles.length
            ? body.roles
            : ["admin", "pmo", "view"];

        const payload = JSON.stringify({
            kind: body?.kind || "fault",
            title: body?.title || "🚨 BCG GIS Bildirişi",
            body: body?.body || "Yeni məlumat daxil oldu.",
            url: body?.url || "./?homeTab=daily",
            tag: body?.tag || `bcg_${body?.kind || "fault"}_${Date.now()}`
        });

        const sb = createClient(supabaseUrl, serviceKey);
        const { data: subs, error } = await sb
            .from("push_subscriptions")
            .select("endpoint, p256dh, auth")
            .in("user_role", roles);

        if (error) throw error;

        let sent = 0, failed = 0;
        const expired: string[] = [];

        await Promise.all((subs || []).map(async (s: { endpoint: string; p256dh: string; auth: string }) => {
            try {
                await webpush.sendNotification(
                    { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
                    payload
                );
                sent++;
            } catch (err: unknown) {
                failed++;
                const code = (err as { statusCode?: number })?.statusCode;
                if (code === 404 || code === 410) expired.push(s.endpoint);
            }
        }));

        if (expired.length) {
            await sb.from("push_subscriptions").delete().in("endpoint", expired);
        }

        return new Response(JSON.stringify({ ok: true, sent, failed, cleaned: expired.length }), {
            status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" }
        });
    } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return new Response(JSON.stringify({ ok: false, error: msg }), {
            status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" }
        });
    }
});
