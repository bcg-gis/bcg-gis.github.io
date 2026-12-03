/* ============================================================================
   BCG GIS — 🚗 MAŞINLAR (CANLI GPS) QATI
   Yalnız "admin" və "pmo" rolları üçün üst paneldə yandırıb-söndürülən canlı qat.
   - Frontend-də heç bir GPS.az login/parol saxlanmır.
   - Məlumat Supabase Edge Function ("gps-vehicles") üzərindən çəkilir.
   - Bağlı olanda 0 sorğu (0 yük). Açılanda dərhal + hər 20 saniyədə yenilənir.
   ============================================================================ */
(() => {
    "use strict";

    const POLL_MS = 8000;
    const ALLOWED_ROLES = new Set(["admin", "pmo"]);

    const state = {
        active: false,
        timer: null,
        inFlight: false,
        markers: new Map(), // vehicleId -> { marker, popup, el, data }
        lastUpdatedAt: null
    };

    const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));

    function toast(msg, kind = "info") {
        try {
            if (typeof window.showToast === "function") return window.showToast(msg, kind);
            const host = document.getElementById("toasts");
            if (!host) return;
            const el = document.createElement("div");
            el.className = `toast ${kind}`;
            el.textContent = msg;
            host.appendChild(el);
            setTimeout(() => el.remove(), kind === "warning" || kind === "error" ? 7500 : 3800);
        } catch (_) {}
    }

    function getCurrentRole() {
        try {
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

    function canSeeVehicles() {
        return ALLOWED_ROLES.has(getCurrentRole()) && isHomeMode();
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

    function updateButtonUI(count = null, loading = false) {
        const btn = document.getElementById("ahGpsVehiclesBtn");
        const cntEl = document.getElementById("gpsVehiclesCount");
        if (!btn) return;
        const allowed = canSeeVehicles();
        btn.hidden = !allowed;
        if (!allowed && state.active) {
            stopTracking(true);
            return;
        }
        btn.classList.toggle("active", state.active);
        btn.setAttribute("aria-pressed", state.active ? "true" : "false");
        const ico = btn.querySelector("i");
        if (ico) {
            ico.className = loading ? "fa-solid fa-spinner fa-spin" : "fa-solid fa-car-side";
        }
        if (cntEl) {
            if (state.active && Number.isFinite(count)) {
                cntEl.hidden = false;
                cntEl.textContent = String(count);
            } else if (!state.active) {
                cntEl.hidden = true;
            }
        }
    }

    function clearAllMarkers() {
        state.markers.forEach(entry => {
            try { entry.popup?.remove?.(); } catch (_) {}
            try { entry.marker?.remove?.(); } catch (_) {}
        });
        state.markers.clear();
    }

    function buildMarkerHtml(v) {
        const speedNum = Number(v.speed) || 0;
        const isMoving = Boolean(v.moving) && speedNum > 2;
        const speedText = isMoving ? `${Math.round(speedNum)} km/s` : "Dayanıb";
        const cls = isMoving ? "moving" : "stopped";
        return `
            <div class="gps-veh-pin ${cls}" title="${esc(v.name || v.vehicleId)} · ${esc(speedText)}">
                <div class="gps-veh-icon">
                    <i class="fa-solid fa-car-side"></i>
                </div>
                <div class="gps-veh-tag">
                    <span class="gps-veh-name">${esc(v.name || v.vehicleId || "Maşın")}</span>
                    <span class="gps-veh-spd">${esc(speedText)}</span>
                </div>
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
                    <strong><i class="fa-solid fa-car-side"></i> ${esc(v.name || v.vehicleId || "Maşın")}</strong>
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

    function animateMarkerTo(entry, targetLng, targetLat, durationMs = 1200) {
        if (entry.animRaf) cancelAnimationFrame(entry.animRaf);
        const cur = entry.marker.getLngLat();
        const startLng = cur.lng, startLat = cur.lat;
        if (Math.abs(targetLng - startLng) < 1e-7 && Math.abs(targetLat - startLat) < 1e-7) return;
        const t0 = performance.now();
        const step = now => {
            const p = Math.min(1, (now - t0) / durationMs);
            const ease = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
            entry.marker.setLngLat([startLng + (targetLng - startLng) * ease, startLat + (targetLat - startLat) * ease]);
            if (p < 1) entry.animRaf = requestAnimationFrame(step);
            else entry.animRaf = null;
        };
        entry.animRaf = requestAnimationFrame(step);
    }

    function renderVehiclesOnMap(vehicles, shouldFit = false) {
        const m = window.map;
        if (!m || typeof maplibregl === "undefined") return 0;
        const seenIds = new Set();
        const bounds = new maplibregl.LngLatBounds();

        (Array.isArray(vehicles) ? vehicles : []).forEach((raw, idx) => {
            if (!raw) return;
            const id = String(raw.vehicleId ?? raw.id ?? raw.plate ?? raw.name ?? `veh_${idx}`).trim();
            const lat = Number(String(raw.lat ?? raw.latitude ?? "").replace(",", "."));
            const lng = Number(String(raw.lng ?? raw.lon ?? raw.longitude ?? "").replace(",", "."));
            if (!id || !Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return;
            const v = {
                ...raw,
                vehicleId: id,
                name: raw.name || raw.plate || id,
                lat,
                lng,
                speed: Number(raw.speed) || 0,
                moving: raw.moving !== undefined ? Boolean(raw.moving) : (Number(raw.speed) > 2)
            };
            seenIds.add(id);
            bounds.extend([lng, lat]);

            const existing = state.markers.get(id);
            if (existing) {
                animateMarkerTo(existing, lng, lat, 1200);
                existing.el.innerHTML = buildMarkerHtml(v);
                existing.popup.setHTML(buildPopupHtml(v));
                existing.data = v;
            } else {
                const el = document.createElement("div");
                el.className = "gps-veh-marker-wrap";
                el.innerHTML = buildMarkerHtml(v);
                const popup = new maplibregl.Popup({
                    offset: 22,
                    closeButton: true,
                    closeOnClick: true,
                    className: "gps-veh-ml-popup"
                }).setHTML(buildPopupHtml(v));
                const marker = new maplibregl.Marker({ element: el, anchor: "bottom" })
                    .setLngLat([lng, lat])
                    .setPopup(popup)
                    .addTo(m);
                state.markers.set(id, { marker, popup, el, data: v });
            }
        });

        // Cavabda olmayan köhnə markerləri sil
        for (const [id, entry] of state.markers.entries()) {
            if (!seenIds.has(id)) {
                try { entry.popup?.remove?.(); } catch (_) {}
                try { entry.marker?.remove?.(); } catch (_) {}
                state.markers.delete(id);
            }
        }
        updateButtonUI(seenIds.size);
        if (shouldFit && seenIds.size > 0 && !bounds.isEmpty()) {
            try { m.fitBounds(bounds, { padding: 70, maxZoom: 13.5, duration: 750 }); } catch (_) {}
        }
        return seenIds.size;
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
                const { data, error } = await client.functions.invoke("gps-vehicles", { body: {} });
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

            let res = await fetch(`${SUPABASE_URL}/functions/v1/gps-vehicles`, { method: "POST", headers, body: "{}" });
            if (res.status === 405) {
                res = await fetch(`${SUPABASE_URL}/functions/v1/gps-vehicles`, { method: "GET", headers });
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
        if (!state.active || state.inFlight || !canSeeVehicles()) return;
        if (!navigator.onLine) {
            if (isManualFirst) toast("İnternet bağlantısı yoxdur — maşınlar yüklənmədi", "warning");
            return;
        }
        state.inFlight = true;
        if (isManualFirst) updateButtonUI(null, true);
        try {
            const resp = await invokeGpsVehiclesFunction();
            if (!state.active) return; // İstifadəçi sorğu gedərkən bağlayıbsa göstərmə
            if (!resp || resp.ok === false) {
                throw new Error(resp?.error || "gps-vehicles cavab vermədi");
            }
            const list = Array.isArray(resp) ? resp : (Array.isArray(resp.vehicles) ? resp.vehicles : (Array.isArray(resp.data) ? resp.data : []));
            state.lastUpdatedAt = resp.updatedAt || new Date().toISOString();
            const renderedCnt = renderVehiclesOnMap(list, isManualFirst);
            if (isManualFirst) {
                const tf = resp.totalFound !== undefined ? ` (tapılan: ${resp.totalFound})` : "";
                const dbg = (!renderedCnt && resp.debug) ? ` · ${JSON.stringify(resp.debug).slice(0, 140)}` : "";
                toast(renderedCnt ? `🚗 ${renderedCnt} maşın xəritədə canlı göstərilir` : `🚗 Koordinatlı maşın tapılmadı${tf}${dbg}`, renderedCnt ? "info" : "warning");
            }
        } catch (err) {
            console.warn("gps-vehicles xətası:", err);
            if (isManualFirst) {
                toast(`🚗 Maşın GPS xətası: ${err?.message || "Məlumat alınmadı"}`, "warning");
            }
        } finally {
            state.inFlight = false;
            updateButtonUI(state.active ? state.markers.size : null, false);
        }
    }

    function startTracking() {
        if (!canSeeVehicles()) return;
        state.active = true;
        updateButtonUI(state.markers.size || null);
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
        if (state.timer) {
            clearInterval(state.timer);
            state.timer = null;
        }
        clearAllMarkers();
        updateButtonUI(null);
        if (!silent) toast("🚗 Canlı maşın qatı söndürüldü", "info");
    }

    function toggleTracking() {
        if (!canSeeVehicles()) return;
        if (state.active) stopTracking(false);
        else startTracking();
    }

    function init() {
        document.addEventListener("click", e => {
            if (e.target && e.target.closest && e.target.closest("#ahGpsVehiclesBtn")) {
                toggleTracking();
            }
        });
        updateButtonUI(null);

        // Rol və ya iş rejimi (HOME / Status / Sahə) dəyişəndə düyməni avtomatik göstər/gizlət
        const obs = new MutationObserver(() => updateButtonUI(state.active ? state.markers.size : null));
        obs.observe(document.body, { attributes: true, attributeFilter: ["data-user-role", "data-workspace-mode"] });
        setTimeout(() => updateButtonUI(null), 600);

        // Tab arxa plandan qayıdanda açıqdırsa dərhal yenilə
        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible" && state.active) {
                fetchAndUpdate(false);
            }
        });
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
    else init();

    window.BCG_GPS_VEHICLES = {
        toggle: toggleTracking,
        start: startTracking,
        stop: () => stopTracking(true),
        refreshRoleVisibility: () => updateButtonUI(state.active ? state.markers.size : null),
        isActive: () => state.active
    };
})();
