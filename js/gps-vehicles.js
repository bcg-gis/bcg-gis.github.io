/* ============================================================================
   BCG GIS — 🚗 MAŞINLAR (CANLI GPS) QATI (v2 — GPS.az Klaster + Maşın İkonları)
   Yalnız HOME bölməsində "admin" və "pmo" rolları üçün.
   v217: 2 park — 🚗 BCG və 🚚 Avicom (ayrı düymə + ayrı qat). Kim hansını görür: Admin Panel → "Maşınlar".
   - Ekran pikseli üzrə ağıllı klasterləşdirmə (GPS.az kimi: ağ dairə + say nişanı)
   - Maşın adına görə xüsusi SVG ikonlar: Səbət/Atego, Qazel, Pikap/Navara,
     Doblo/Furqon, Niva/SUV, Cobalt/Sedan
   - Bağlı olanda 0 sorğu (0 yük). Açılanda hər 8 saniyədə axıcı yenilənir.
   ============================================================================ */
(() => {
    "use strict";

    const POLL_MS = 15000;          // v226: 8 → 15 san (Supabase egress / funksiya çağırışı qənaəti)
    const IDLE_STOP_MS = 30 * 60 * 1000; // v226: 30 dəq toxunulmasa maşın qatı özü sönür
    // v224: GPS.az kimi — bütün parklar BİRGƏ qruplaşır, yaxınlaşdıqca açılır; adlar yalnız yaxında və üst-üstə düşmürsə
    const CLUSTER_PX = 62;
    const UNCLUSTER_ZOOM = 14.6;
    const LABEL_ZOOM = 12.5;
    const ALLOWED_ROLES = new Set(["admin", "pmo", "view"]); // v227: kim görür → Admin Panel "Maşınlar" seçimi həll edir

    const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));

    /* --- Maşın adına görə xüsusi SVG ikon seçimi --- */
    function detectVehicleKind(name) {
        const s = String(name || "").toLowerCase();
        if (/s[əe]b[əe]t|atego|kran|v[ıi][şs]ka|lift|man\b|kamaz|howo|shacman/.test(s)) return "bucket";
        if (/qazel|gazel|sprinter|transit|iveco|isuzu|fuso|yuk|yük/.test(s)) return "gazel";
        if (/pikap|pickup|navara|hilux|l200|ranger|amarok|d-max|dmax/.test(s)) return "pickup";
        if (/doblo|caddy|kangoo|berlingo|partner|dokker|furqon|fiorino|combo/.test(s)) return "van";
        if (/niva|prado|land|pajero|patrol|suv|cip|jeep|tucson|sportage|duster|rav4|x-trail/.test(s)) return "suv";
        return "sedan";
    }

    function getVehicleSvg(kind) {
        switch (kind) {
            case "bucket": // Səbət / Atego / Kranlı yük maşını
                return `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
                    <path d="M2 13h11v4H2v-4zm12 0h4.2l2.3 2.5V17h-6.5v-4zm1.5 1.3v1.4h3.2l-1.3-1.4h-1.9zM3 11.5L10.5 6l1.3 1.5L6 11.5H3zm8-6.5h4.2v2.4H11V5z"/>
                    <circle cx="6.2" cy="18.2" r="2"/><circle cx="17.5" cy="18.2" r="2"/>
                </svg>`;
            case "gazel": // Qazel / Bortlu yük maşını
                return `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
                    <path d="M2 7h12v9H2V7zm13 3h4l3 3.2V16h-7v-6zm1.5 1.5v2h3.4l-1.6-2h-1.8z"/>
                    <circle cx="6.5" cy="17.8" r="2.1"/><circle cx="18" cy="17.8" r="2.1"/>
                </svg>`;
            case "pickup": // Pikap / Navara / Hilux
                return `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
                    <path d="M2 12h7V8.5h5.8l2.6 3.5H22v4.2h-2.1a2.3 2.3 0 0 0-4.4 0H8.5a2.3 2.3 0 0 0-4.4 0H2V12zm8.5-2.2V12h4.9l-1.6-2.2h-3.3z"/>
                    <circle cx="6.3" cy="16.8" r="2"/><circle cx="17.7" cy="16.8" r="2"/>
                </svg>`;
            case "van": // Doblo / Furqon
                return `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
                    <path d="M3 8.5A2.5 2.5 0 0 1 5.5 6h9.8l4.2 4.5L21 12v4.5h-1.8a2.3 2.3 0 0 0-4.4 0H9.2a2.3 2.3 0 0 0-4.4 0H3v-8zm11.2-1v3.3h3.6L15 7.5h-.8z"/>
                    <circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/>
                </svg>`;
            case "suv": // Niva / Cip / Off-road
                return `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
                    <path d="M3.2 11.5L5 7.2h10.8l2.7 4.3H21v4.8h-2a2.3 2.3 0 0 0-4.4 0H9.4a2.3 2.3 0 0 0-4.4 0H3v-4.8h.2zm3-2.8l-1 2.5h4.2V8.7H6.2zm4.8 0v2.5h5l-1.5-2.5H11z"/>
                    <circle cx="7.2" cy="16.8" r="2.1"/><circle cx="16.8" cy="16.8" r="2.1"/>
                </svg>`;
            default: // Cobalt / Sedan
                return `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
                    <path d="M3 12l2.6-4.2A2 2 0 0 1 7.3 7h9.4a2 2 0 0 1 1.7.8L21 12v4.5h-2a2.2 2.2 0 0 0-4.2 0H9.2a2.2 2.2 0 0 0-4.2 0H3V12zm3.8-3.5L5.2 11h13.6l-1.6-2.5H6.8z"/>
                    <circle cx="7.1" cy="16.8" r="2"/><circle cx="16.9" cy="16.8" r="2"/>
                </svg>`;
        }
    }

    function getClusterCarSvg() {
        return `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
            <path d="M5 11l1.5-4.5A1.5 1.5 0 0 1 7.9 5.5h8.2a1.5 1.5 0 0 1 1.4 1L19 11v6.5a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1V16H8v1.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V11zm2.5 2.5a1.25 1.25 0 1 0 0-2.5 1.25 1.25 0 0 0 0 2.5zm9 0a1.25 1.25 0 1 0 0-2.5 1.25 1.25 0 0 0 0 2.5zM7.6 7l-.9 2.7h10.6L16.4 7H7.6z"/>
        </svg>`;
    }

    function toast(msg, kind = "info") {
        try {
            if (typeof window.showToast === "function") return window.showToast(msg, kind);
            const host = document.getElementById("toasts");
            if (!host) return;
            const el = document.createElement("div");
            el.className = `toast ${kind}`;
            el.textContent = msg;
            host.appendChild(el);
            setTimeout(() => el.remove(), kind === "warning" || kind === "error" ? 7500 : 3500);
        } catch (_) {}
    }

    function getCurrentRole() {
        try {
            if (window.BCG_RBAC && typeof window.BCG_RBAC.getRole === "function") {
                return String(window.BCG_RBAC.getRole() || "").toLowerCase();
            }
            if (window.bcgRbac && typeof window.bcgRbac.getRole === "function") {
                return String(window.bcgRbac.getRole() || "").toLowerCase();
            }
            return String(document.body.dataset.userRole || "").toLowerCase();
        } catch (_) {
            return "";
        }
    }

    function isHomeMode() {
        return String(document.body.dataset.workspaceMode || "") === "admin_home";
    }

    // v210: HOME (admin + pmo) və Status (hələlik yalnız admin) — qızıl qaydaya istisna, CLAUDE.md-də qeyd olunub
    const STATUS_ROLES = new Set(["admin", "pmo", "view"]); // v227: Status-da da "Maşınlar" seçiminə görə
    function isStatusMode() {
        return String(document.body.dataset.workspaceMode || "") === "status";
    }
    function canSeeVehicles() {
        const r = getCurrentRole();
        return (isHomeMode() && ALLOWED_ROLES.has(r)) || (isStatusMode() && STATUS_ROLES.has(r));
    }
    // v217: istifadəçinin görə biləcəyi maşın parkları (Admin Panel → "Maşınlar": BCG / Avicom / hər ikisi)
    function userFleets() {
        try { const f = window.BCG_RBAC?.getFleets?.(); if (Array.isArray(f)) return f; } catch (_) {}
        return [];
    }

    function formatBakuTime(raw) {
        if (!raw) return "—";
        try {
            const d = new Date(raw);
            if (!Number.isFinite(d.getTime())) return String(raw);
            return new Intl.DateTimeFormat("az-AZ", {
                timeZone: "Asia/Baku",
                day: "2-digit",
                month: "2-digit",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
                hour12: false
            }).format(d);
        } catch (_) {
            return String(raw);
        }
    }

    /* v217: hər maşın parkı (BCG, Avicom) üçün ayrıca qat: öz düymələri, sorğusu, markerləri */
    function makeFleet(cfg) {
        const state = {
            active: false,
            timer: null,
            inFlight: false,
            vehicles: [],       // Normalized latest vehicle array
            markers: [],        // Currently rendered MapLibre markers (clusters + singles)
            openPopupVehId: null,
            prevPos: new Map(),   // v221: əvvəlki mövqe → yeni mövqeyə hamar keçid
            anims: [],
            lastUpdatedAt: null,
            mapBound: false
        };

        // HOME düyməsi (#ahGpsVehiclesBtn) və Status zolağındakı düymə (#stGpsVehiclesBtn) birlikdə idarə olunur
        const BTN_SETS = cfg.buttons;
        const canSee = () => canSeeVehicles() && userFleets().includes(cfg.id);
        function updateButtonUI(count = null, loading = false) {
            const allowed = canSee();
            if (!allowed && state.active) {
                stopTracking(true);
                return;
            }
            BTN_SETS.forEach(set => {
                const btn = document.getElementById(set.btn);
                if (!btn) return;
                btn.hidden = !(allowed && set.mode());
                btn.classList.toggle("active", state.active);
                btn.setAttribute("aria-pressed", state.active ? "true" : "false");
                const ico = btn.querySelector("i");
                if (ico) ico.className = loading ? "fa-solid fa-spinner fa-spin" : cfg.icon;
                const cntEl = document.getElementById(set.cnt);
                if (cntEl) {
                    if (state.active && Number.isFinite(count)) {
                        cntEl.hidden = false;
                        cntEl.textContent = String(count);
                    } else if (!state.active) {
                        cntEl.hidden = true;
                    }
                }
            });
        }

        function buildSingleHtml(v, showLabel = true) {
            const speedNum = Number(v.speed) || 0;
            const isMoving = Boolean(v.moving) && speedNum > 2;
            const kind = detectVehicleKind(v.name);
            const cls = isMoving ? "moving" : "stopped";
            const spdBadge = isMoving ? `<span class="gps-veh-spd-chip">${Math.round(speedNum)} km/s</span>` : "";
            return `
                <div class="gps-veh-pin ${cls} fleet-${cfg.id}" title="${esc(cfg.label)} · ${esc(v.name)}${isMoving ? ` · ${Math.round(speedNum)} km/s` : ""}">
                    ${showLabel ? `<div class="gps-veh-label"><b class="gps-veh-tag">${esc(cfg.tag)}</b>${esc(v.name)}${spdBadge}</div>` : (isMoving ? `<div class="gps-veh-label gps-veh-label-mini">${Math.round(speedNum)} km/s</div>` : "")}
                    <div class="gps-veh-circle">${getVehicleSvg(kind)}</div>
                </div>`;
        }

        function buildPopupHtml(v) {
            const lat = Number(v.lat);
            const lng = Number(v.lng);
            const speedNum = Number(v.speed) || 0;
            const isMoving = Boolean(v.moving) && speedNum > 2;
            const gmaps = `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
            return `
                <div class="gps-veh-popup">
                    <div class="gps-veh-pop-head">
                        <strong>${esc(v.name)} <small class="gps-veh-fleet fleet-${cfg.id}">${esc(cfg.label)}</small></strong>
                        <span class="gps-veh-pop-badge ${isMoving ? "moving" : "stopped"}">${isMoving ? "Hərəkətdədir" : "Dayanıb"}</span>
                    </div>
                    <div class="gps-veh-pop-rows">
                        <div><span>Sürət:</span> <b>${Math.round(speedNum)} km/s</b></div>
                        <div><span>Son yenilənmə:</span> <b>${esc(formatBakuTime(v.deviceTime || state.lastUpdatedAt))}</b></div>
                        <div><span>Koordinat:</span> <code>${lat.toFixed(6)}, ${lng.toFixed(6)}</code></div>
                    </div>
                    <a class="gps-veh-pop-link" href="${gmaps}" target="_blank" rel="noopener">
                        <i class="fa-solid fa-diamond-turn-right"></i> Google Maps-də aç
                    </a>
                </div>`;
        }

        function normalizeVehicles(list) {
            const out = [];
            (Array.isArray(list) ? list : []).forEach((raw, idx) => {
                if (!raw) return;
                const id = String(raw.vehicleId ?? raw.id ?? raw.plate ?? raw.name ?? `veh_${idx}`).trim();
                const lat = Number(String(raw.lat ?? raw.latitude ?? "").replace(",", "."));
                const lng = Number(String(raw.lng ?? raw.lon ?? raw.longitude ?? "").replace(",", "."));
                if (!id || !Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return;
                const speed = Number(raw.speed) || 0;
                out.push({
                    ...raw,
                    vehicleId: id,
                    name: String(raw.name || raw.plate || id).trim(),
                    lat,
                    lng,
                    speed,
                    moving: raw.moving !== undefined ? Boolean(raw.moving) : speed > 2
                });
            });
            return out;
        }

        async function invokeGpsVehiclesFunction() {
            const parseMaybeJson = v => {
                if (typeof v === "string") {
                    try { return JSON.parse(v); } catch (_) { return null; }
                }
                return v;
            };
            const client = window.bcgApi?.getClient?.();
            let invokeErr = "";
            if (client && client.functions && typeof client.functions.invoke === "function") {
                try {
                    const { data, error } = await client.functions.invoke("gps-vehicles", { body: cfg.body });
                    const parsed = parseMaybeJson(data);
                    if (!error && parsed) return parsed;
                    invokeErr = error?.message || "";
                } catch (e) {
                    invokeErr = e?.message || "";
                }
            }
            if (typeof SUPABASE_URL !== "undefined" && typeof SUPABASE_ANON_KEY !== "undefined" && SUPABASE_URL) {
                const headers = {
                    "Content-Type": "application/json",
                    "apikey": SUPABASE_ANON_KEY
                };
                try {
                    const sess = await client?.auth?.getSession?.();
                    const tok = sess?.data?.session?.access_token;
                    if (tok) headers["Authorization"] = `Bearer ${tok}`;
                } catch (_) {}

                let res = await fetch(`${SUPABASE_URL}/functions/v1/gps-vehicles`, { method: "POST", headers, body: JSON.stringify(cfg.body) });
                if (res.status === 405) {
                    res = await fetch(`${SUPABASE_URL}/functions/v1/gps-vehicles${cfg.id === "bcg" ? "" : `?fleet=${cfg.id}`}`, { method: "GET", headers });
                }
                const txt = await res.text();
                const json = parseMaybeJson(txt);
                if (!res.ok) {
                    const hint = res.status === 401 ? " (Supabase gps-vehicles → Verify JWT söndürün)" : "";
                    throw new Error(`${json?.error || json?.message || `HTTP ${res.status}`}${hint}`);
                }
                return json;
            }
            throw new Error(invokeErr || "Supabase konfiqurasiya olunmayıb");
        }

        async function fetchAndUpdate(isManualFirst = false) {
            if (!state.active || state.inFlight || !canSee()) return;
            if (!navigator.onLine) {
                if (isManualFirst) toast("İnternet bağlantısı yoxdur — maşınlar yüklənmədi", "warning");
                return;
            }
            state.inFlight = true;
            if (isManualFirst) updateButtonUI(null, true);
            try {
                const resp = await invokeGpsVehiclesFunction();
                if (!state.active) return;
                if (!resp || resp.ok === false) {
                    throw new Error(resp?.error || "gps-vehicles cavab vermədi");
                }
                const rawList = Array.isArray(resp) ? resp : (Array.isArray(resp.vehicles) ? resp.vehicles : (Array.isArray(resp.data) ? resp.data : []));
                state.lastUpdatedAt = resp.updatedAt || new Date().toISOString();
                state.vehicles = normalizeVehicles(rawList);
                ensureMapListeners();
                scheduleRender(!isManualFirst);
                updateButtonUI(state.vehicles.length, false);
                if (isManualFirst) {
                    if (state.vehicles.length > 0 && window.map) {
                        const b = new maplibregl.LngLatBounds();
                        state.vehicles.forEach(v => b.extend([v.lng, v.lat]));
                        if (!b.isEmpty()) {
                            try { window.map.fitBounds(b, { padding: 70, maxZoom: 12.5, duration: 700 }); } catch (_) {}
                        }
                        const mv = state.vehicles.filter(v => v.moving && v.speed > 2).length;
                        toast(`${cfg.emoji} ${cfg.label}: ${state.vehicles.length} maşın canlı göstərilir (${mv} hərəkətdə)`, "info");
                    } else {
                        const tf = resp.totalFound !== undefined ? ` (tapılan: ${resp.totalFound})` : "";
                        toast(`${cfg.emoji} ${cfg.label}: koordinatlı maşın tapılmadı${tf}`, "warning");
                    }
                }
            } catch (err) {
                console.warn(`gps-vehicles (${cfg.id}) xətası:`, err);
                if (isManualFirst) {
                    toast(`${cfg.emoji} ${cfg.label} GPS xətası: ${err?.message || "Məlumat alınmadı"}`, "warning");
                }
            } finally {
                state.inFlight = false;
                updateButtonUI(state.active ? state.vehicles.length : null, false);
            }
        }

        function startTracking() {
            if (!canSee()) return;
            state.active = true;
            updateButtonUI(state.vehicles.length || null, true);
            fetchAndUpdate(true);
            clearInterval(state.timer);
            state.timer = setInterval(() => {
                if (state.active && document.visibilityState !== "hidden") {
                    fetchAndUpdate(false);
                }
            }, POLL_MS);
        }

        function stopTracking(silent = false) {
            state.active = false;
            state.openPopupVehId = null;
            if (state.timer) {
                clearInterval(state.timer);
                state.timer = null;
            }
            state.vehicles = [];
            scheduleRender(false);
            updateButtonUI(null, false);
            if (!silent) toast(`${cfg.emoji} ${cfg.label} maşın qatı söndürüldü`, "info");
        }

        function toggleTracking() {
            if (!canSee()) return;
            if (state.active) stopTracking(false);
            else startTracking();
        }

        return {
            cfg,
            toggle: toggleTracking,
            start: startTracking,
            stop: silent => stopTracking(silent),
            refresh: () => updateButtonUI(state.active ? state.vehicles.length : null),
            refetchIfActive: () => { if (state.active) fetchAndUpdate(false); },
            isActive: () => state.active,
            vehicles: () => (state.active ? state.vehicles : []),
            pinHtml: buildSingleHtml,
            popupHtml: buildPopupHtml,
            lastUpdatedAt: () => state.lastUpdatedAt
        };
    }

    /* ===================== v224: ORTAQ RENDER (BCG + Avicom birgə) ===================== */
    const R = { markers: [], anims: [], prevPos: new Map(), openKey: null, mapBound: false, raf: 0, pendingAnimate: false };
    const FLEET_RING = { bcg: "#2b3035", avicom: "#0a5cff" };

    function clearAllMarkers() {
        R.anims.forEach(id => cancelAnimationFrame(id));
        R.anims = [];
        R.clearing = true; // yenidən çəkiləndə açıq pəncərə "bağlandı" sayılmasın
        R.markers.forEach(x => {
            try { x.popup?.remove?.(); } catch (_) {}
            try { x.marker?.remove?.(); } catch (_) {}
        });
        R.markers = [];
        R.clearing = false;
    }

    function ensureMapListeners() {
        const m = window.map;
        if (!m || R.mapBound) return;
        R.mapBound = true;
        m.on("zoomend", () => scheduleRender(false));
        m.on("moveend", () => scheduleRender(false));
    }

    function scheduleRender(animate) {
        try { refreshFindBtns(); } catch (_) {}
        if (document.getElementById("gpsFindPop")) setTimeout(() => document.getElementById("gpsFindInput")?.dispatchEvent(new Event("input")), 0);
        R.pendingAnimate = R.pendingAnimate || Boolean(animate);
        if (R.raf) cancelAnimationFrame(R.raf);
        R.raf = requestAnimationFrame(() => {
            R.raf = 0;
            const a = R.pendingAnimate;
            R.pendingAnimate = false;
            renderNow(a);
        });
    }

    const vKey = it => `${it.f.cfg.id}:${it.v.vehicleId}`;
    const isMovingV = v => Boolean(v.moving) && (Number(v.speed) || 0) > 2;

    function buildScreenClusters(m, items) {
        const zoom = m.getZoom();
        if (zoom >= UNCLUSTER_ZOOM || items.length <= 1) return items.map(it => ({ items: [it], lng: it.v.lng, lat: it.v.lat }));
        const clusters = [];
        const r2 = CLUSTER_PX * CLUSTER_PX;
        for (const it of items) {
            const pt = m.project([it.v.lng, it.v.lat]);
            let best = null, bestD2 = r2;
            for (const cl of clusters) {
                if (cl.fleet !== it.f.cfg.id) continue; // v225: hər şirkət ÖZ qrupunda
                const dx = pt.x - cl.px, dy = pt.y - cl.py, d2 = dx * dx + dy * dy;
                if (d2 <= bestD2) { bestD2 = d2; best = cl; }
            }
            if (best) {
                best.items.push(it);
                const n = best.items.length;
                best.lng += (it.v.lng - best.lng) / n;
                best.lat += (it.v.lat - best.lat) / n;
                const np = m.project([best.lng, best.lat]);
                best.px = np.x; best.py = np.y;
            } else {
                clusters.push({ items: [it], lng: it.v.lng, lat: it.v.lat, px: pt.x, py: pt.y, fleet: it.f.cfg.id });
            }
        }
        // v225: BCG və Avicom qrupları eyni yerə düşürsə, yan-yana aralanır (biri digərini örtməsin)
        const multi = clusters; // qruplar və tək maşınlar
        for (let i = 0; i < multi.length; i++) for (let j = i + 1; j < multi.length; j++) {
            const a = multi[i], b = multi[j];
            if (a.fleet === b.fleet) continue;
            const need = (a.items.length > 1 && b.items.length > 1) ? 46 : 38;
            const dx = b.px - a.px, dy = b.py - a.py, d = Math.hypot(dx, dy);
            if (d >= need) continue;
            const ux = d > 0.5 ? dx / d : 1, uy = d > 0.5 ? dy / d : 0, push = (need - d) / 2;
            a.px -= ux * push; a.py -= uy * push; b.px += ux * push; b.py += uy * push;
            const la = m.unproject([a.px, a.py]), lb = m.unproject([b.px, b.py]);
            a.lng = la.lng; a.lat = la.lat; b.lng = lb.lng; b.lat = lb.lat;
        }
        return clusters;
    }

    function buildClusterHtml(items) {
        const cnt = items.length;
        const byFleet = {};
        items.forEach(it => { byFleet[it.f.cfg.id] = (byFleet[it.f.cfg.id] || 0) + 1; });
        const moving = items.filter(it => isMovingV(it.v)).length;
        // Halqa: hər park öz payı qədər (BCG qrafit, Avicom göy)
        let acc = 0;
        const stops = Object.entries(byFleet).map(([id, n]) => {
            const from = acc / cnt * 360; acc += n; const to = acc / cnt * 360;
            return `${FLEET_RING[id] || "#64748b"} ${from}deg ${to}deg`;
        }).join(", ");
        const size = cnt >= 50 ? 46 : cnt >= 10 ? 40 : 34;
        const fid = items[0]?.f?.cfg?.id || "bcg";
        const tip = Object.entries(byFleet).map(([id, n]) => `${FLEETS.find(f => f.cfg.id === id)?.cfg.label || id}: ${n}`).join(" · ");
        return `
            <div class="gpsx-cl fleet-${fid}" style="--sz:${size}px;--ring:conic-gradient(${stops})" title="${esc(tip)}${moving ? ` · ${moving} hərəkətdə` : ""} — açmaq üçün klikləyin">
                <span class="gpsx-cl-n">${cnt}</span>
                ${moving ? `<span class="gpsx-cl-mv" title="${moving} hərəkətdə"></span>` : ""}
                <span class="gpsx-cl-tag">${esc(items[0]?.f?.cfg?.tag || "")}</span>
            </div>`;
    }

    function renderNow(animate) {
        const m = window.map;
        if (!m || typeof maplibregl === "undefined") return;
        clearAllMarkers();
        const items = [];
        FLEETS.forEach(f => f.vehicles().forEach(v => items.push({ v, f })));
        if (!items.length) return;

        const clusters = buildScreenClusters(m, items);
        const zoom = m.getZoom();
        // Adlar: yalnız yaxın miqyasda və bir-birinin üstünə düşmürsə (hərəkətdə olanlar üstünlüklü)
        const placed = [];
        const hit = b => placed.some(p => b.x1 < p.x2 && b.x2 > p.x1 && b.y1 < p.y2 && b.y2 > p.y1);
        const singles = clusters.filter(c => c.items.length === 1).map(c => c.items[0]);
        clusters.filter(c => c.items.length > 1).forEach(c => {
            const p = m.project([c.lng, c.lat]);
            placed.push({ x1: p.x - 24, x2: p.x + 24, y1: p.y - 24, y2: p.y + 24 });
        });
        singles.forEach(it => {
            const p = m.project([it.v.lng, it.v.lat]);
            placed.push({ x1: p.x - 16, x2: p.x + 16, y1: p.y - 32, y2: p.y });
        });
        const labelOn = new Set();
        if (zoom >= LABEL_ZOOM) {
            [...singles].sort((a, b) => isMovingV(b.v) - isMovingV(a.v)).forEach(it => {
                const p = m.project([it.v.lng, it.v.lat]);
                const w = Math.min(260, 46 + String(it.v.name || "").length * 6.6 + (isMovingV(it.v) ? 52 : 0));
                const box = { x1: p.x - w / 2, x2: p.x + w / 2, y1: p.y - 56, y2: p.y - 34 };
                if (!hit(box)) { placed.push(box); labelOn.add(vKey(it)); }
            });
        }

        for (const cl of clusters) {
            if (cl.items.length === 1) {
                const it = cl.items[0], v = it.v, key = vKey(it);
                const el = document.createElement("div");
                el.className = "gps-veh-marker-wrap";
                el.style.zIndex = isMovingV(v) ? "432" : "421";
                el.innerHTML = it.f.pinHtml(v, labelOn.has(key));
                const popup = new maplibregl.Popup({ offset: 22, closeButton: true, closeOnClick: true, className: "gps-veh-ml-popup" }).setHTML(it.f.popupHtml(v));
                popup.on("open", () => { R.openKey = key; });
                popup.on("close", () => { if (!R.clearing && R.openKey === key) R.openKey = null; });
                const prev = R.prevPos.get(key);
                const startAt = (animate && prev && (prev[0] !== v.lng || prev[1] !== v.lat) && Math.abs(prev[0] - v.lng) < 0.2 && Math.abs(prev[1] - v.lat) < 0.2) ? prev : null;
                const tgt = [cl.lng, cl.lat]; // v225: başqa şirkətin maşını ilə üst-üstə düşürsə bir az aralanmış mövqe
                const marker = new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat(startAt || tgt).setPopup(popup).addTo(m);
                if (startAt) {
                    const t0 = performance.now(), DUR = 1500;
                    const step = now => {
                        const k = Math.min(1, (now - t0) / DUR), e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
                        try { marker.setLngLat([startAt[0] + (tgt[0] - startAt[0]) * e, startAt[1] + (tgt[1] - startAt[1]) * e]); m.triggerRepaint(); } catch (_) { return; }
                        if (k < 1) R.anims.push(requestAnimationFrame(step));
                    };
                    R.anims.push(requestAnimationFrame(step));
                }
                if (R.openKey === key) { try { marker.togglePopup(); } catch (_) {} }
                R.markers.push({ marker, popup });
            } else {
                const el = document.createElement("div");
                el.className = "gps-veh-marker-wrap gps-veh-cluster-wrap";
                el.style.zIndex = "440";
                el.innerHTML = buildClusterHtml(cl.items);
                el.addEventListener("click", e => {
                    e.stopPropagation();
                    const b = new maplibregl.LngLatBounds();
                    cl.items.forEach(it => b.extend([it.v.lng, it.v.lat]));
                    const curZ = m.getZoom();
                    if (b.getNorthEast().lng - b.getSouthWest().lng < 0.0005 && b.getNorthEast().lat - b.getSouthWest().lat < 0.0005) {
                        m.flyTo({ center: [cl.lng, cl.lat], zoom: Math.max(curZ + 2.5, UNCLUSTER_ZOOM + 0.5), duration: 550 });
                    } else {
                        m.fitBounds(b, { padding: 90, maxZoom: Math.max(curZ + 2.8, 15.5), duration: 600 });
                    }
                });
                const marker = new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([cl.lng, cl.lat]).addTo(m);
                R.markers.push({ marker, popup: null });
            }
        }
        items.forEach(it => R.prevPos.set(vKey(it), [it.v.lng, it.v.lat]));
        try { m.triggerRepaint(); } catch (_) {}
    }

    const FLEETS = [
        makeFleet({
            id: "bcg", label: "BCG", tag: "BCG", emoji: "🚗", icon: "fa-solid fa-car-side", body: {},
            buttons: [
                { btn: "ahGpsVehiclesBtn", cnt: "gpsVehiclesCount", mode: isHomeMode },
                { btn: "stGpsVehiclesBtn", cnt: "stGpsVehiclesCount", mode: isStatusMode }
            ]
        }),
        makeFleet({
            id: "avicom", label: "Avicom", tag: "AVICOM", emoji: "🚚", icon: "fa-solid fa-truck", body: { fleet: "avicom" },
            buttons: [
                { btn: "ahGpsAvicomBtn", cnt: "gpsAvicomCount", mode: isHomeMode },
                { btn: "stGpsAvicomBtn", cnt: "stGpsAvicomCount", mode: isStatusMode }
            ]
        })
    ];
    const fleetByBtn = id => FLEETS.find(f => f.cfg.buttons.some(b => b.btn === id));
    const refreshAll = () => { FLEETS.forEach(f => f.refresh()); refreshFindBtns(); };

    /* ===================== v225: 🔍 MAŞIN AXTARIŞI (nömrə / ad) ===================== */
    const FIND_BTNS = [{ id: "ahGpsFindBtn", mode: isHomeMode }, { id: "stGpsFindBtn", mode: isStatusMode }];
    function refreshFindBtns() {
        const anyActive = FLEETS.some(f => f.isActive());
        FIND_BTNS.forEach(x => {
            const b = document.getElementById(x.id);
            if (b) b.hidden = !(anyActive && x.mode());
        });
        if (!anyActive) closeFind();
    }
    const normQ = s => String(s || "").toLowerCase().replace(/[\s\-_.]/g, "").replace(/ı/g, "i").replace(/ə/g, "e").replace(/ş/g, "s").replace(/ç/g, "c").replace(/ö/g, "o").replace(/ü/g, "u").replace(/ğ/g, "g");
    function closeFind() { document.getElementById("gpsFindPop")?.remove(); }
    function openFind(anchor) {
        if (document.getElementById("gpsFindPop")) { closeFind(); return; }
        const pop = document.createElement("div");
        pop.id = "gpsFindPop";
        pop.className = "gps-find-pop";
        pop.innerHTML = `
            <div class="gps-find-head"><i class="fa-solid fa-magnifying-glass"></i><input type="search" id="gpsFindInput" placeholder="Nömrə və ya ad: 77-JF, Niva, Elvin…" autocomplete="off"><button type="button" class="gps-find-x" title="Bağla">✕</button></div>
            <div class="gps-find-list" id="gpsFindList"></div>`;
        document.body.appendChild(pop);
        const r = anchor.getBoundingClientRect();
        pop.style.top = `${Math.round(r.bottom + 6)}px`;
        pop.style.left = `${Math.round(Math.max(8, Math.min(window.innerWidth - 328, r.right - 320)))}px`;
        const inp = pop.querySelector("#gpsFindInput");
        const render = () => {
            const q = normQ(inp.value);
            const all = [];
            FLEETS.forEach(f => f.vehicles().forEach(v => all.push({ v, f })));
            const hits = (q ? all.filter(it => normQ(it.v.name).includes(q)) : all)
                .sort((a, b) => (isMovingV(b.v) - isMovingV(a.v)) || String(a.v.name).localeCompare(String(b.v.name), "az"))
                .slice(0, 60);
            pop.querySelector("#gpsFindList").innerHTML = hits.length ? hits.map(it => `
                <button type="button" class="gps-find-row" data-k="${esc(vKey(it))}">
                    <b class="gps-find-tag fleet-${it.f.cfg.id}">${esc(it.f.cfg.tag)}</b>
                    <span class="gps-find-name">${esc(it.v.name)}</span>
                    ${isMovingV(it.v) ? `<span class="gps-find-spd">${Math.round(Number(it.v.speed) || 0)} km/s</span>` : `<span class="gps-find-stop">dayanıb</span>`}
                </button>`).join("") : `<div class="gps-find-empty">${all.length ? "Tapılmadı" : "Əvvəlcə BCG və ya Avicom düyməsini yandırın"}</div>`;
        };
        render();
        inp.addEventListener("input", render);
        inp.addEventListener("keydown", e => {
            if (e.key === "Escape") closeFind();
            if (e.key === "Enter") pop.querySelector(".gps-find-row")?.click();
        });
        pop.querySelector(".gps-find-x").onclick = closeFind;
        pop.addEventListener("click", e => {
            const row = e.target.closest(".gps-find-row");
            if (!row) return;
            flyToVehicle(row.dataset.k);
        });
        setTimeout(() => inp.focus(), 30);
        setTimeout(() => document.addEventListener("mousedown", function off(ev) {
            if (!document.getElementById("gpsFindPop")) { document.removeEventListener("mousedown", off); return; }
            if (!ev.target.closest("#gpsFindPop, #ahGpsFindBtn, #stGpsFindBtn")) { closeFind(); document.removeEventListener("mousedown", off); }
        }), 0);
    }
    function flyToVehicle(key) {
        const m = window.map;
        let found = null;
        FLEETS.forEach(f => f.vehicles().forEach(v => { if (`${f.cfg.id}:${v.vehicleId}` === key) found = { v, f }; }));
        if (!m || !found) return;
        R.openKey = key; // yerinə çatanda pəncərəsi açılsın
        if (window.innerWidth <= 760) closeFind();
        m.flyTo({ center: [found.v.lng, found.v.lat], zoom: Math.max(m.getZoom(), 16), duration: 900 });
        try { window.bcgShowSearchFocus?.({ type: "point", coords: [found.v.lng, found.v.lat] }, "", found.f.cfg.id === "avicom" ? "#0a5cff" : "#facc15"); } catch (_) {}
    }

    /* v226: 30 dəqiqə siçan/klaviatura/toxunuş olmasa, maşın qatı avtomatik sönür (ekranda unudulan tab bazanı yükləməsin) */
    let lastActivity = Date.now();
    ["pointerdown", "keydown", "wheel", "touchstart"].forEach(ev => document.addEventListener(ev, () => { lastActivity = Date.now(); }, { passive: true, capture: true }));
    let lastMove = 0;
    document.addEventListener("mousemove", () => { const n = Date.now(); if (n - lastMove > 5000) { lastMove = n; lastActivity = n; } }, { passive: true });
    setInterval(() => {
        if (!FLEETS.some(f => f.isActive())) return;
        if (Date.now() - lastActivity < IDLE_STOP_MS) return;
        FLEETS.forEach(f => { if (f.isActive()) f.stop(true); });
        refreshFindBtns();
        toast("🚗 30 dəqiqə fəaliyyət olmadı — maşın qatı söndürüldü (yenidən açmaq üçün düyməyə basın)", "info");
    }, 60000);

    function init() {
        document.addEventListener("click", e => {
            const fb = e.target && e.target.closest && e.target.closest("#ahGpsFindBtn, #stGpsFindBtn");
            if (fb) { openFind(fb); return; }
            const b = e.target && e.target.closest && e.target.closest("#ahGpsVehiclesBtn, #stGpsVehiclesBtn, #ahGpsAvicomBtn, #stGpsAvicomBtn");
            if (b) { fleetByBtn(b.id)?.toggle(); setTimeout(refreshFindBtns, 0); }
        });
        refreshAll();

        const obs = new MutationObserver(refreshAll);
        obs.observe(document.body, { attributes: true, attributeFilter: ["data-user-role", "data-workspace-mode"] });
        setTimeout(refreshAll, 600);

        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible") FLEETS.forEach(f => f.refetchIfActive());
        });
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
    else init();

    window.BCG_GPS_VEHICLES = {
        toggle: () => FLEETS[0].toggle(),
        start: () => FLEETS[0].start(),
        stop: () => FLEETS.forEach(f => f.stop(true)),
        refreshRoleVisibility: refreshAll,
        isActive: () => FLEETS.some(f => f.isActive()),
        fleets: FLEETS
    };
})();
