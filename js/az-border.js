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
            let name = String(f?.properties?.Name || f?.properties?.name || "RM").trim();
            if (/^aran\b/i.test(name)) name = "Cənub RM";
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
            rmCache.clear();
            try { window.dispatchEvent(new CustomEvent("bcg-az-border-loaded")); } catch (_) {}
        } catch (err) {
            console.warn("Azərbaycan sərhəd faylı (rm_F.json) yüklənmədi:", err);
        }
    }

    const rmCache = new Map();
    function findRm(lng, lat) {
        const x = Number(lng), y = Number(lat);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
        if (x < AZ_OUTER_BBOX.minLng || x > AZ_OUTER_BBOX.maxLng || y < AZ_OUTER_BBOX.minLat || y > AZ_OUTER_BBOX.maxLat) {
            return null;
        }
        if (!loaded) return "Azərbaycan";
        const cKey = `${x.toFixed(4)},${y.toFixed(4)}`;
        if (rmCache.has(cKey)) return rmCache.get(cKey);
        let found = null;
        for (let i = 0; i < rings.length; i++) {
            const r = rings[i];
            if (x < r.bbox.minLng - BORDER_TOL_DEG || x > r.bbox.maxLng + BORDER_TOL_DEG || y < r.bbox.minLat - BORDER_TOL_DEG || y > r.bbox.maxLat + BORDER_TOL_DEG) continue;
            if (pointInRing(x, y, r.ring)) { found = r.name; break; }
        }
        // Sərhəd xəttinin və ya Xəzər sahilinin tam üzərində olan nöqtələr üçün ~350m tolerans
        if (!found) {
            for (let i = 0; i < rings.length; i++) {
                const r = rings[i];
                if (x < r.bbox.minLng - BORDER_TOL_DEG || x > r.bbox.maxLng + BORDER_TOL_DEG || y < r.bbox.minLat - BORDER_TOL_DEG || y > r.bbox.maxLat + BORDER_TOL_DEG) continue;
                if (pointNearRingEdge(x, y, r.ring, BORDER_TOL_DEG)) { found = r.name; break; }
            }
        }
        if (rmCache.size > 4000) rmCache.clear();
        rmCache.set(cKey, found);
        return found;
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

    /* ========================================================================
       OPTİKÇİ RM MARŞRUTU (Turan bəyin rəsmi bölgüsü)
       ======================================================================== */
    function normAz(s) {
        return String(s || "")
            .toLowerCase()
            .replace(/ə/g, "e").replace(/ğ/g, "g").replace(/ş/g, "s")
            .replace(/ç/g, "c").replace(/ö/g, "o").replace(/ü/g, "u")
            .replace(/ı/g, "i").replace(/İ/g, "i")
            .replace(/[^a-z0-9]+/g, " ").trim();
    }

    const OPTIC_ROSTER = [
        { name: "Rəhim Ağamirzəyev",  tokens: ["rehim", "rahim", "agamirzeyev"],        rms: null }, // Ümumi
        { name: "Elizamin Həbillahov", tokens: ["elizamin", "alizamin", "hebillahov", "habillahov"], rms: null }, // Ümumi
        { name: "Elmir Bayramov",     tokens: ["elmir", "bayramov"],                    rms: ["Bakı RM1", "Bakı RM2"] },
        { name: "Teymur Hüseynov",    tokens: ["teymur", "huseynov"],                   rms: ["Bakı RM1", "Bakı RM2"] },
        { name: "Şakir Muxtarov",     tokens: ["sakir", "shakir", "muxtarov", "mukhtarov"], rms: ["Qərb RM"] },
        { name: "Turan Məmmədov",     tokens: ["turan memmedov", "turan mammadov", "memmedov"], rms: ["Şimal Qərb RM"] },
        { name: "Emil Bağırov",       tokens: ["emil", "bagirov"],                      rms: ["Şimal RM"] },
        { name: "İsmayıl Ağamalıyev", tokens: ["ismayil", "ismail", "agamaliyev"],      rms: ["Cənub RM"] },
        { name: "Nicat",              tokens: ["nicat", "nijat"],                       rms: ["Qarabağ RM"] },
        { name: "Xəyyam",             tokens: ["xeyyam", "xayyam", "khayyam"],          rms: ["Qarabağ RM"] }
    ];

    function matchOpticProfile(userName, userEmail) {
        const hay = `${normAz(userName)} ${normAz(String(userEmail || "").split("@")[0])}`.trim();
        if (!hay) return null;
        for (const p of OPTIC_ROSTER) {
            if (p.tokens.some(tk => hay.includes(tk))) return p;
        }
        return null;
    }

    function getUserAllowedRms(userName, userEmail) {
        const prof = matchOpticProfile(userName, userEmail);
        if (!prof) return null; // Tanınmayan və ya Ümumi optikçi — hamısını görsün
        return prof.rms; // null = Ümumi (bütün RM-lər), array = yalnız öz RM-ləri
    }

    function getUserRmLabel(userName, userEmail) {
        const rms = getUserAllowedRms(userName, userEmail);
        if (!rms) return "🌐 Ümumi (Bütün RM-lər)";
        return `📍 ${rms.join(", ")}`;
    }

    function canUserSeeCoord(lng, lat, userName, userEmail) {
        if (!loaded) return false;
        const rm = findRm(lng, lat);
        if (!rm) return false; // Azərbaycan sərhədindən kənarda olan nöqtə HEÇ VAXT göstərilməsin!
        const allowed = getUserAllowedRms(userName, userEmail);
        if (!allowed) return true; // Ümumi (Rəhim, Elizamin) — bütün Azərbaycan RM-ləri
        const normAllowed = allowed.map(normAz);
        return normAllowed.includes(normAz(rm));
    }

    function getOpticsForRm(rmName) {
        if (!rmName) return [];
        const target = normAz(rmName);
        return OPTIC_ROSTER.filter(p => !p.rms || p.rms.some(r => normAz(r) === target)).map(p => p.name);
    }

    window.BCG_AZ_BORDER = {
        isLoaded: () => loaded,
        isPointInside,
        findRm,
        validateGeom,
        reload: loadBorders
    };

    window.BCG_OPTIC_RM = {
        ROSTER: OPTIC_ROSTER,
        getUserAllowedRms,
        getUserRmLabel,
        canUserSeeCoord,
        getOpticsForRm
    };
})();
