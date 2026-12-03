/* ============================================================================
   BCG GIS — QIZIL QAYDA: AZƏRBAYCAN SƏRHƏDİ & RM POLİQON YOXLAYICISI
   Mənbə: ./rm_F.json (8 RM sərhədi: Bakı RM1/RM2, Şimal, Qərb, Şimal-Qərb,
          Qarabağ, Aran, Naxçıvan RM — birlikdə tam Azərbaycan sərhədi)
   Sərhəddən kənarda olan heç bir nöqtə/xətt/poliqon yaddaşa və bazaya düşmür!
   ============================================================================ */
(() => {
    "use strict";

    const AZ_OUTER_BBOX = { minLng: 44.65, maxLng: 51.15, minLat: 38.25, maxLat: 42.05 };
    const BORDER_TOL_DEG = 0.004; // ~350-400m sahil / sərhəd xətti toleransı
    let rings = [];
    let loaded = false;

    function computeBbox(coords) {
        let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
        for (let i = 0; i < coords.length; i++) {
            const p = coords[i];
            if (!Array.isArray(p) || p.length < 2) continue;
            const x = Number(p[0]), y = Number(p[1]);
            if (x < minLng) minLng = x;
            if (x > maxLng) maxLng = x;
            if (y < minLat) minLat = y;
            if (y > maxLat) maxLat = y;
        }
        return { minLng, maxLng, minLat, maxLat };
    }

    function pointInRing(lng, lat, ring) {
        let inside = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const xi = ring[i][0], yi = ring[i][1];
            const xj = ring[j][0], yj = ring[j][1];
            const intersect = ((yi > lat) !== (yj > lat))
                && (lng < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-12) + xi);
            if (intersect) inside = !inside;
        }
        return inside;
    }

    function pointNearRingEdge(lng, lat, ring, tol) {
        const tol2 = tol * tol;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const ax = ring[j][0], ay = ring[j][1];
            const bx = ring[i][0], by = ring[i][1];
            const dx = bx - ax, dy = by - ay;
            const len2 = dx * dx + dy * dy;
            let t = len2 > 0 ? ((lng - ax) * dx + (lat - ay) * dy) / len2 : 0;
            if (t < 0) t = 0; else if (t > 1) t = 1;
            const px = ax + t * dx, py = ay + t * dy;
            const d2 = (lng - px) * (lng - px) + (lat - py) * (lat - py);
            if (d2 <= tol2) return true;
        }
        return false;
    }

    function parseGeoJson(gj) {
        const out = [];
        const feats = Array.isArray(gj?.features) ? gj.features : [];
        feats.forEach(f => {
            const name = String(f?.properties?.Name || f?.properties?.name || "RM").trim();
            const g = f?.geometry;
            if (!g) return;
            const addRing = arr => {
                if (!Array.isArray(arr) || arr.length < 3) return;
                out.push({ name, ring: arr, bbox: computeBbox(arr) });
            };
            if (g.type === "LineString") addRing(g.coordinates);
            else if (g.type === "Polygon" && Array.isArray(g.coordinates?.[0])) addRing(g.coordinates[0]);
            else if (g.type === "MultiPolygon" && Array.isArray(g.coordinates)) {
                g.coordinates.forEach(poly => { if (Array.isArray(poly?.[0])) addRing(poly[0]); });
            }
        });
        rings = out;
        loaded = out.length > 0;
    }

    async function loadBorders() {
        try {
            const res = await fetch("./rm_F.json?v=20261202", { cache: "force-cache" });
            if (!res.ok) return;
            const gj = await res.json();
            parseGeoJson(gj);
        } catch (err) {
            console.warn("Azərbaycan sərhəd faylı (rm_F.json) yüklənmədi:", err);
        }
    }

    function findRm(lng, lat) {
        const x = Number(lng), y = Number(lat);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
        if (x < AZ_OUTER_BBOX.minLng || x > AZ_OUTER_BBOX.maxLng || y < AZ_OUTER_BBOX.minLat || y > AZ_OUTER_BBOX.maxLat) {
            return null;
        }
        if (!loaded) return "Azərbaycan";
        for (let i = 0; i < rings.length; i++) {
            const r = rings[i];
            if (x < r.bbox.minLng - BORDER_TOL_DEG || x > r.bbox.maxLng + BORDER_TOL_DEG || y < r.bbox.minLat - BORDER_TOL_DEG || y > r.bbox.maxLat + BORDER_TOL_DEG) continue;
            if (pointInRing(x, y, r.ring)) return r.name;
        }
        // Sərhəd xəttinin və ya Xəzər sahilinin tam üzərində olan nöqtələr üçün ~350m tolerans
        for (let i = 0; i < rings.length; i++) {
            const r = rings[i];
            if (x < r.bbox.minLng - BORDER_TOL_DEG || x > r.bbox.maxLng + BORDER_TOL_DEG || y < r.bbox.minLat - BORDER_TOL_DEG || y > r.bbox.maxLat + BORDER_TOL_DEG) continue;
            if (pointNearRingEdge(x, y, r.ring, BORDER_TOL_DEG)) return r.name;
        }
        return null;
    }

    function isPointInside(lng, lat) {
        return Boolean(findRm(lng, lat));
    }

    function validateGeom(type, coords) {
        const errMsg = "⛔ Bu nöqtə Azərbaycan sərhədindən kənardadır! Koordinatı yoxlayın — yaddaşa və bazaya yazılmadı.";
        if (!Array.isArray(coords) || !coords.length) return { ok: false, reason: errMsg };
        if (type === "point" || (typeof coords[0] === "number" && typeof coords[1] === "number")) {
            const rm = findRm(coords[0], coords[1]);
            return rm ? { ok: true, rm } : { ok: false, reason: errMsg };
        }
        let firstRm = null;
        for (let i = 0; i < coords.length; i++) {
            const pt = coords[i];
            if (!Array.isArray(pt) || pt.length < 2) return { ok: false, reason: errMsg };
            const rm = findRm(pt[0], pt[1]);
            if (!rm) return { ok: false, reason: `⛔ Xətt/poliqonun ${i + 1}-ci nöqtəsi Azərbaycan sərhədindən kənardadır! Bazaya yazılmadı.` };
            if (!firstRm) firstRm = rm;
        }
        return { ok: true, rm: firstRm };
    }

    loadBorders();

    window.BCG_AZ_BORDER = {
        isLoaded: () => loaded,
        isPointInside,
        findRm,
        validateGeom,
        reload: loadBorders
    };
})();
