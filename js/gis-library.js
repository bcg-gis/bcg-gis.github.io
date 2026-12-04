/* ============================================================================
   🌍 MƏNİM XƏRİTƏM — HOME → Baza (Google Earth "Mənim Yerlərim" tipli kitabxana)
   - Qovluq ağacı (istənilən dərinlik), ☑ xəritədə göstər/gizlət, dartıb at (drag & drop)
   - Sağ klik / uzun basma menyusu: Kəs · Kopyala · Yapışdır · Ad dəyiş · Sil · Xəritədə bax · KMZ ixrac · Xüsusiyyətlər
   - Klaviatura: Ctrl+C / Ctrl+X / Ctrl+V / Delete / F2
   - KMZ/KML import (qovluq quruluşu + ad + rəng/ikon/xətt üslubu) və KMZ ixrac
   - Saxlanma: Supabase `gis_library` (oxu: hamı · yazı: admin) + lokal keş (offline / SQL hələ yoxdursa)
   - QIZIL QAYDA 3: Azərbaycan sərhədindən kənar obyekt nə xəritəyə, nə bazaya düşür
   - Yalnız HOME rejimində Baza tabı aktiv olanda xəritədə görünür (4 rejim izolyasiyası)
   ============================================================================ */
(function () {
    "use strict";

    const CACHE_KEY = "bcg.gislib.cache.v1";
    const DIRTY_KEY = "bcg.gislib.dirty.v1";
    const TEMP_KEY = "bcg.gislib.temp.v1";     // 🕒 Müvəqqəti Yerlər — yalnız bu brauzerdə (Google Earth "Temporary Places")
    const SRC = { pts: "gl-pts-src", lines: "gl-lines-src", polys: "gl-polys-src" };
    const LYR = { fill: "gl-poly-fill", outline: "gl-poly-line", line: "gl-line", pts: "gl-pts", lbl: "gl-lbl" };

    const ICONS = [
        { id: "pin", label: "Sancaq" }, { id: "circle", label: "Dairə" }, { id: "square", label: "Kvadrat" },
        { id: "triangle", label: "Üçbucaq" }, { id: "star", label: "Ulduz" }, { id: "diamond", label: "Romb" }, { id: "flag", label: "Bayraq" }
    ];
    const COLORS = ["#facc15", "#ef4444", "#22c55e", "#3b82f6", "#f97316", "#a855f7", "#ec4899", "#06b6d4", "#ffffff", "#0f172a"];

    let items = [];              // { id, parent_id, kind, name, description, style, coords, visible, open, sort_order }
    let byId = new Map();
    let selected = new Set();
    let clipboard = null;        // { mode: "copy" | "cut", ids: [] }
    let hostEl = null;
    let mapActive = false;
    let dbState = "unknown";     // unknown | ok | missing | offline
    let filterText = "";
    let realtimeOn = false;
    let popup = null;
    const regImages = new Set();

    /* ---------------------------------------------------------------- helpers */
    const $ = (sel, root = document) => root.querySelector(sel);
    const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const uid = p => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    const api = () => (window.bcgApi && window.bcgApi.configured ? window.bcgApi : null);
    const role = () => window.BCG_RBAC?.getRole?.() || "view";
    const canEdit = () => role() === "admin";
    const me = () => window.BCG_RBAC?.getUserEmail?.() || "";
    function toast(msg, type = "info") {
        let box = $("#glToast");
        if (!box) {
            box = document.createElement("div");
            box.id = "glToast";
            box.className = "gl-toast";
            document.body.appendChild(box);
        }
        box.textContent = msg;
        box.dataset.type = type;
        box.classList.add("show");
        clearTimeout(box._t);
        box._t = setTimeout(() => box.classList.remove("show"), 3200);
    }
    function rebuildIndex() { byId = new Map(items.map(it => [it.id, it])); }
    const scopeOf = it => (it && it.scope === "temp" ? "temp" : "mine");
    const isLink = it => Boolean(it && it.kind === "folder" && it.style && it.style.link);
    const bridge = () => window.BCG_SAHA_BRIDGE || null;
    const childrenOf = (pid, scope = "mine") => items
        .filter(it => (it.parent_id || null) === (pid || null) && (pid ? true : scopeOf(it) === scope))
        .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || String(a.name).localeCompare(String(b.name), "az"));
    function descendants(id) {
        const out = [];
        const walk = pid => childrenOf(pid).forEach(c => { out.push(c); if (c.kind === "folder") walk(c.id); });
        walk(id);
        return out;
    }
    function isAncestor(ancId, id) {
        let cur = byId.get(id);
        while (cur && cur.parent_id) { if (cur.parent_id === ancId) return true; cur = byId.get(cur.parent_id); }
        return false;
    }
    function effectiveVisible(it) {
        let cur = it;
        while (cur) { if (cur.visible === false) return false; cur = cur.parent_id ? byId.get(cur.parent_id) : null; }
        return true;
    }
    function lineMeters(coords) {
        let m = 0;
        for (let i = 1; i < coords.length; i++) {
            const [a, b] = [coords[i - 1], coords[i]];
            const R = 6371000, toR = Math.PI / 180;
            const dLat = (b[1] - a[1]) * toR, dLng = (b[0] - a[0]) * toR;
            const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * toR) * Math.cos(b[1] * toR) * Math.sin(dLng / 2) ** 2;
            m += 2 * R * Math.asin(Math.sqrt(h));
        }
        return m;
    }
    function insideAz(kind, coords) {
        const B = window.BCG_AZ_BORDER;
        if (!B?.validateGeom) return true;
        if (!B.isLoaded?.()) return true;
        return B.validateGeom(kind === "point" ? "point" : "line", coords).ok;
    }

    async function getZip() {
        if (window.JSZip) return window.JSZip;
        try { if (typeof ensureJSZip === "function") return await ensureJSZip(); } catch (_) {}
        return null;
    }

    /* ---------------------------------------------------------------- persistence */
    function saveCache() {
        try {
            localStorage.setItem(CACHE_KEY, JSON.stringify(items.filter(it => scopeOf(it) === "mine")));
            localStorage.setItem(TEMP_KEY, JSON.stringify(items.filter(it => scopeOf(it) === "temp")));
        } catch (_) {}
    }
    const readTemp = () => { try { const v = JSON.parse(localStorage.getItem(TEMP_KEY) || "[]"); return Array.isArray(v) ? v.map(t => ({ ...t, scope: "temp" })) : []; } catch (_) { return []; } };
    function loadCache() {
        let mine = [];
        try { const v = JSON.parse(localStorage.getItem(CACHE_KEY) || "[]"); if (Array.isArray(v)) mine = v.filter(x => x.scope !== "temp"); } catch (_) {}
        items = [...mine, ...readTemp()];
        rebuildIndex();
    }
    function getDirty() {
        try { const d = JSON.parse(localStorage.getItem(DIRTY_KEY) || "null"); return d && typeof d === "object" ? { up: d.up || [], del: d.del || [] } : { up: [], del: [] }; } catch (_) { return { up: [], del: [] }; }
    }
    function setDirty(d) { try { localStorage.setItem(DIRTY_KEY, JSON.stringify(d)); } catch (_) {} }
    const toRow = it => ({ // scope bazaya yazılmır (Müvəqqəti Yerlər heç vaxt bazaya getmir)
        id: it.id, parent_id: it.parent_id || null, kind: it.kind, name: it.name || "", description: it.description || "",
        style: it.style || {}, coords: it.coords ?? null, visible: it.visible !== false, open: Boolean(it.open),
        sort_order: Number(it.sort_order) || 0, created_by: it.created_by || me(), updated_by: me(), updated_at: new Date().toISOString()
    });

    async function persist(upIds = [], delIds = []) {
        saveCache();
        if (!canEdit() || window.BCG_RBAC?.isPreview?.()) return;
        upIds = upIds.filter(id => byId.has(id) && scopeOf(byId.get(id)) === "mine"); // Müvəqqəti Yerlər bazaya getmir
        const d = getDirty();
        const upSet = new Set([...d.up, ...upIds]);
        const delSet = new Set([...d.del, ...delIds]);
        delIds.forEach(id => upSet.delete(id));
        setDirty({ up: [...upSet], del: [...delSet] });
        await flushDirty();
    }
    async function flushDirty() {
        const db = api();
        if (!db || !navigator.onLine) { dbState = "offline"; renderTree(); return; }
        const d = getDirty();
        if (!d.up.length && !d.del.length) return;
        try {
            const rows = d.up.map(id => byId.get(id)).filter(Boolean).map(toRow);
            if (rows.length) await db.upsertGisLibrary(rows);
            if (d.del.length) await db.deleteGisLibrary(d.del);
            setDirty({ up: [], del: [] });
            dbState = "ok";
        } catch (err) {
            dbState = /relation .*gis_library|does not exist|42P01|schema cache/i.test(String(err?.message || err?.code || "")) ? "missing" : "offline";
            console.warn("gis_library sync:", err);
        }
        renderTree();
    }
    async function pull() {
        const db = api();
        if (!db?.fetchGisLibrary) { loadCache(); return; }
        try {
            const rows = await db.fetchGisLibrary();
            const d = getDirty();
            const pendingUp = new Set(d.up), pendingDel = new Set(d.del);
            const local = new Map(items.map(it => [it.id, it]));
            const merged = rows.filter(r => !pendingDel.has(r.id)).map(r => (pendingUp.has(r.id) && local.get(r.id)) ? local.get(r.id) : r);
            pendingUp.forEach(id => { if (!merged.some(r => r.id === id) && local.get(id)) merged.push(local.get(id)); });
            items = [...merged.filter(r => r.scope !== "temp"), ...items.filter(it => scopeOf(it) === "temp")];
            rebuildIndex();
            saveCache();
            dbState = "ok";
            if (d.up.length || d.del.length) flushDirty();
        } catch (err) {
            dbState = /relation .*gis_library|does not exist|42P01|schema cache/i.test(String(err?.message || err?.code || "")) ? "missing" : "offline";
            loadCache();
        }
        linksReady = true;
        ensureLinks();
        renderTree();
        refreshMapData();
        syncLinkVis();
    }

    /* ---------------------------------------------------------------- CANLI SAHƏ QOVLUQLARI (link)
       Ərazidən gələn təsdiqli layihələr, muftalar və FO xətlər Mənim Xəritəmdə qovluq kimi görünür;
       obyektlər sahə bazasından canlı oxunur (field_inventory) — burada yalnız qovluğun YERİ/ADI saxlanır. */
    function linkItems(node) {
        const B = bridge(), L = node?.style?.link;
        if (!B || !L) return [];
        if (L.type === "project") return B.projectItems(L.id);
        if (L.type === "muftas") return B.muftaItems(L.status);
        if (L.type === "folines") return B.foLineItems();
        return [];
    }
    function linkMissing(node) {
        const L = node?.style?.link, B = bridge();
        return Boolean(L && B && L.type === "project" && !B.fieldProjects().some(p => p.id === L.id));
    }
    let linksReady = false; // yalnız bazadan ilk oxumadan SONRA (başqa cihazın yaratdığı qovluqları təkrarlamamaq üçün)
    function ensureLinks() {
        const B = bridge();
        if (!B || !linksReady) return;
        const created = [];
        let sys = items.find(it => scopeOf(it) === "mine" && it.kind === "folder" && it.style?.sys === "field");
        const mk = (name, parent, extra) => {
            const n = { id: uid("gll"), parent_id: parent, kind: "folder", name, description: "", style: extra, coords: null, visible: true, open: false, sort_order: nextSort(parent), created_by: me(), scope: "mine" };
            items.push(n); rebuildIndex(); created.push(n.id); return n;
        };
        if (!sys) { sys = mk("Ərazidən gələnlər", null, { sys: "field" }); sys.open = true; sys.sort_order = 0; }
        const has = fn => items.some(it => isLink(it) && fn(it.style.link));
        if (!has(l => l.type === "muftas" && l.status === "waiting")) mk("İcrada olan muftalar", sys.id, { link: { type: "muftas", status: "waiting" } });
        if (!has(l => l.type === "muftas" && l.status === "done")) mk("İcra olunan muftalar", sys.id, { link: { type: "muftas", status: "done" } });
        // "FO xətlər" canlı qovluğu artıq yoxdur (istifadəçi istəyi) — köhnəsi varsa silinir
        const foOld = items.filter(it => isLink(it) && it.style.link.type === "folines").map(it => it.id);
        if (foOld.length) {
            items = items.filter(it => !foOld.includes(it.id)); rebuildIndex();
            if (canEdit()) persist([], foOld); else saveCache();
        }
        B.fieldProjects().forEach(p => { if (!has(l => l.type === "project" && l.id === p.id)) mk(p.name, sys.id, { link: { type: "project", id: p.id } }); });
        if (created.length && canEdit()) persist(created); else if (created.length) saveCache();
    }
    function syncLinkVis() {
        const B = bridge();
        if (!B) return;
        items.filter(isLink).forEach(n => {
            const v = effectiveVisible(n), L = n.style.link;
            if (L.type === "project") B.setProjectVisible(L.id, v);
            else if (L.type === "muftas") B.setMuftasVisible(L.status, v);
            else if (L.type === "folines") B.setFoLinesVisible(v);
        });
    }
    function startRealtime() {
        if (realtimeOn) return;
        try {
            const c = api()?.getClient?.();
            if (!c?.channel) return;
            let t = null;
            c.channel("bcg-gis-library")
                .on("postgres_changes", { event: "*", schema: "public", table: "gis_library" }, () => { clearTimeout(t); t = setTimeout(pull, 700); })
                .subscribe();
            realtimeOn = true;
        } catch (_) {}
    }

    /* ---------------------------------------------------------------- map icons */
    function drawIcon(shape, color) {
        const S = 64, c = document.createElement("canvas");
        c.width = c.height = S;
        const g = c.getContext("2d");
        g.lineWidth = 5; g.strokeStyle = color === "#ffffff" ? "#0f172a" : "#ffffff"; g.fillStyle = color;
        g.shadowColor = "rgba(0,0,0,0.45)"; g.shadowBlur = 4;
        const star = (cx, cy, r1, r2, n) => { g.beginPath(); for (let i = 0; i < n * 2; i++) { const r = i % 2 ? r2 : r1; const a = Math.PI / n * i - Math.PI / 2; g.lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a)); } g.closePath(); };
        g.beginPath();
        if (shape === "pin") {
            g.moveTo(32, 60); g.bezierCurveTo(14, 38, 10, 30, 10, 22); g.arc(32, 22, 22, Math.PI, 0); g.bezierCurveTo(54, 30, 50, 38, 32, 60); g.closePath();
        } else if (shape === "circle") g.arc(32, 32, 20, 0, Math.PI * 2);
        else if (shape === "square") g.rect(13, 13, 38, 38);
        else if (shape === "triangle") { g.moveTo(32, 9); g.lineTo(56, 52); g.lineTo(8, 52); g.closePath(); }
        else if (shape === "star") star(32, 33, 25, 11, 5);
        else if (shape === "diamond") { g.moveTo(32, 7); g.lineTo(56, 32); g.lineTo(32, 57); g.lineTo(8, 32); g.closePath(); }
        else if (shape === "flag") { g.moveTo(16, 58); g.lineTo(16, 8); g.lineTo(52, 18); g.lineTo(18, 30); }
        g.fill(); g.shadowBlur = 0; g.stroke();
        if (shape === "pin") { g.beginPath(); g.fillStyle = "rgba(255,255,255,0.9)"; g.arc(32, 22, 7, 0, Math.PI * 2); g.fill(); }
        return g.getImageData(0, 0, S, S);
    }
    function ensureIcon(m, shape, color) {
        const key = `gl-ic-${shape}-${String(color).replace("#", "")}`;
        if (!regImages.has(key) && !m.hasImage?.(key)) { try { m.addImage(key, drawIcon(shape, color), { pixelRatio: 2 }); } catch (_) {} }
        regImages.add(key);
        return key;
    }
    function ensureLabel(m, text) {
        const clean = String(text || "").slice(0, 48);
        if (!clean) return "";
        let h = 0; for (let i = 0; i < clean.length; i++) h = (h * 31 + clean.charCodeAt(i)) | 0;
        const key = `gl-lb-${h}`;
        if (regImages.has(key) || m.hasImage?.(key)) { regImages.add(key); return key; }
        const pr = 2, c = document.createElement("canvas"), g = c.getContext("2d");
        g.font = `600 ${12 * pr}px Inter, system-ui, sans-serif`;
        const w = Math.ceil(g.measureText(clean).width) + 10 * pr, hgt = 20 * pr;
        c.width = w; c.height = hgt;
        g.font = `600 ${12 * pr}px Inter, system-ui, sans-serif`;
        g.textBaseline = "middle"; g.lineJoin = "round"; g.lineWidth = 4 * pr; g.strokeStyle = "rgba(2,6,23,0.92)"; g.fillStyle = "#ffffff";
        g.strokeText(clean, 5 * pr, hgt / 2); g.fillText(clean, 5 * pr, hgt / 2);
        try { m.addImage(key, g.getImageData(0, 0, w, hgt), { pixelRatio: pr }); } catch (_) {}
        regImages.add(key);
        return key;
    }

    function ensureLayers(m) {
        if (!m?.getStyle?.()) return false;
        const empty = { type: "FeatureCollection", features: [] };
        Object.values(SRC).forEach(id => { if (!m.getSource(id)) m.addSource(id, { type: "geojson", data: empty }); });
        const add = l => { if (!m.getLayer(l.id)) m.addLayer(l); };
        add({ id: LYR.fill, type: "fill", source: SRC.polys, paint: { "fill-color": ["get", "color"], "fill-opacity": ["get", "fop"] } });
        add({ id: LYR.outline, type: "line", source: SRC.polys, paint: { "line-color": ["get", "color"], "line-width": ["get", "width"] } });
        add({ id: LYR.line, type: "line", source: SRC.lines, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": ["get", "width"] } });
        add({ id: LYR.pts, type: "symbol", source: SRC.pts, layout: { "icon-image": ["get", "icon"], "icon-size": ["get", "scale"], "icon-allow-overlap": true, "icon-anchor": ["get", "anchor"] } });
        add({ id: LYR.lbl, type: "symbol", source: SRC.pts, minzoom: 9, layout: { "icon-image": ["get", "lbl"], "icon-anchor": "left", "icon-offset": [14, -6], "icon-allow-overlap": false, "icon-optional": true } });
        if (!m.__glBound) {
            m.__glBound = true;
            [LYR.pts, LYR.line, LYR.fill].forEach(l => {
                m.on("click", l, e => { const id = e.features?.[0]?.properties?.id; if (id) showPopup(id, e.lngLat); });
                m.on("mouseenter", l, () => { m.getCanvas().style.cursor = "pointer"; });
                m.on("mouseleave", l, () => { m.getCanvas().style.cursor = ""; });
            });
            m.on("styledata", () => { if (mapActive) setTimeout(refreshMapData, 0); });
        }
        return true;
    }

    function refreshMapData() {
        const m = window.map;
        if (!m || !ensureLayers(m)) return;
        const pts = [], lines = [], polys = [];
        if (mapActive) {
            items.forEach(it => {
                if (it.kind === "folder" || !Array.isArray(it.coords) || !effectiveVisible(it)) return;
                const st = it.style || {};
                const color = st.color || (it.kind === "point" ? "#facc15" : "#38bdf8");
                if (!insideAz(it.kind, it.coords)) return;
                if (it.kind === "point") {
                    const shape = st.icon || "pin";
                    pts.push({ type: "Feature", geometry: { type: "Point", coordinates: it.coords }, properties: {
                        id: it.id, icon: ensureIcon(m, shape, color), lbl: ensureLabel(m, it.name), scale: Number(st.scale) || 1, anchor: shape === "pin" || shape === "flag" ? "bottom" : "center"
                    } });
                } else if (it.kind === "line" && it.coords.length >= 2) {
                    lines.push({ type: "Feature", geometry: { type: "LineString", coordinates: it.coords }, properties: { id: it.id, color, width: Number(st.width) || 3 } });
                } else if (it.kind === "polygon" && it.coords.length >= 3) {
                    const ring = [...it.coords];
                    const [f, l] = [ring[0], ring[ring.length - 1]];
                    if (f[0] !== l[0] || f[1] !== l[1]) ring.push(f);
                    polys.push({ type: "Feature", geometry: { type: "Polygon", coordinates: [ring] }, properties: { id: it.id, color, width: Number(st.width) || 2, fop: st.fillOpacity ?? 0.25 } });
                }
            });
        }
        m.getSource(SRC.pts)?.setData({ type: "FeatureCollection", features: pts });
        m.getSource(SRC.lines)?.setData({ type: "FeatureCollection", features: lines });
        m.getSource(SRC.polys)?.setData({ type: "FeatureCollection", features: polys });
        Object.values(LYR).forEach(l => { if (m.getLayer(l)) m.setLayoutProperty(l, "visibility", mapActive ? "visible" : "none"); });
        if (!mapActive) { try { popup?.remove(); } catch (_) {} }
    }

    function flyTo(id) {
        const it = byId.get(id), m = window.map;
        if (!it || !m) return;
        const ptsOf = x => (x.type === "point" || x.kind === "point") ? [x.coords] : x.coords;
        let pts;
        if (isLink(it)) pts = linkItems(it).filter(o => Array.isArray(o.coords)).flatMap(ptsOf);
        else if (it.kind === "folder") pts = descendants(id).flatMap(x => isLink(x) ? linkItems(x).filter(o => Array.isArray(o.coords)).flatMap(ptsOf) : (x.kind !== "folder" && Array.isArray(x.coords) ? ptsOf(x) : []));
        else pts = ptsOf(it);
        if (!pts || !pts.length) return toast("Bu qovluqda xəritə obyekti yoxdur", "warning");
        if (pts.length === 1) { m.flyTo({ center: pts[0], zoom: Math.max(m.getZoom(), 16.5), duration: 650 }); return; }
        const b = new maplibregl.LngLatBounds();
        pts.forEach(p => b.extend(p));
        m.fitBounds(b, { padding: 80, maxZoom: 17, duration: 650 });
    }

    function showPopup(id, lngLat) {
        const it = byId.get(id), m = window.map;
        if (!it || !m) return;
        const st = it.style || {};
        let meas = "";
        if (it.kind === "point") meas = `${it.coords[1].toFixed(6)}, ${it.coords[0].toFixed(6)}`;
        else if (it.kind === "line") meas = `Uzunluq: ${Math.round(lineMeters(it.coords)).toLocaleString("az")} m`;
        else meas = `Perimetr: ${Math.round(lineMeters([...it.coords, it.coords[0]])).toLocaleString("az")} m`;
        const path = []; let cur = it.parent_id ? byId.get(it.parent_id) : null;
        while (cur) { path.unshift(cur.name); cur = cur.parent_id ? byId.get(cur.parent_id) : null; }
        try { popup?.remove(); } catch (_) {}
        popup = new maplibregl.Popup({ closeButton: true, maxWidth: "300px", offset: 12, className: "mft-pop gl-pop" })
            .setLngLat(lngLat || (it.kind === "point" ? it.coords : it.coords[0]))
            .setHTML(`<div class="mft-pop-body">
                <div class="mft-pop-head"><i class="fdot big" style="background:${esc(st.color || "#facc15")}"></i><b>${esc(it.name || "Adsız")}</b></div>
                ${path.length ? `<div class="mft-pop-row muted">📁 ${esc(path.join(" › "))}</div>` : ""}
                <div class="mft-pop-row" style="font-variant-numeric:tabular-nums">${esc(meas)}</div>
                ${it.description ? `<div class="mft-pop-row muted">${esc(String(it.description).replace(/<[^>]+>/g, " ")).slice(0, 220)}</div>` : ""}
                <button type="button" class="mft-pop-btn" data-gl-pop-sel="${esc(it.id)}"><i class="fa-solid fa-sitemap"></i> Ağacda göstər${canEdit() ? " / Xüsusiyyətlər" : ""}</button>
            </div>`).addTo(m);
        popup.getElement()?.querySelector("[data-gl-pop-sel]")?.addEventListener("click", () => {
            try { popup.remove(); } catch (_) {}
            revealInTree(it.id);
            if (canEdit()) openProperties(it.id);
        });
    }

    /* ---------------------------------------------------------------- tree UI */
    function revealInTree(id) {
        let cur = byId.get(id);
        while (cur && cur.parent_id) { const p = byId.get(cur.parent_id); if (p) p.open = true; cur = p; }
        selected = new Set([id]);
        document.getElementById("adminHomeDrawer")?.classList.remove("collapsed");
        renderTree();
        setTimeout(() => hostEl?.querySelector(`[data-gl-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 60);
    }

    function nodeIcon(it) {
        const st = it.style || {};
        if (isLink(it)) {
            const L = st.link;
            return `<i class="fa-regular ${it.open ? "fa-folder-open" : "fa-folder"} gl-ic-folder"></i>`;
        }
        if (it.kind === "folder") return `<i class="fa-regular ${it.open ? "fa-folder-open" : "fa-folder"} gl-ic-folder"></i>`;
        if (it.kind === "point") { const u = ownPointIcon(st); return u ? `<img class="gl-pt-img" src="${u}" alt="">` : `<i class="fdot big" style="background:${esc(st.color || "#facc15")}"></i>`; }
        if (it.kind === "line") return `<i class="gl-ln-ic" style="--lc:${esc(st.color || "#38bdf8")}"></i>`;
        return `<i class="gl-pg-ic" style="border-color:${esc(st.color || "#38bdf8")};background:${esc(st.color || "#38bdf8")}40"></i>`;
    }
    function matchesFilter(it) {
        if (!filterText) return true;
        const q = filterText.toLowerCase();
        if (String(it.name || "").toLowerCase().includes(q)) return true;
        if (isLink(it)) return linkItems(it).some(x => String(x.name || "").toLowerCase().includes(q));
        return it.kind === "folder" && descendants(it.id).some(d => String(d.name || "").toLowerCase().includes(q) || (isLink(d) && linkItems(d).some(x => String(x.name || "").toLowerCase().includes(q))));
    }
    const vOpen = new Set(); // canlı qovluq daxilindəki qrup (nöqtə) açıq/bağlı
    const fieldKindIcon = o => o.type === "line" ? `<i class="gl-ln-ic ${o.dash ? "dash" : ""}" style="--lc:${esc(o.color || "#3b82f6")}"></i>`
        : o.type === "polygon" ? `<i class="gl-pg-ic" style="border-color:${esc(o.color || "#38bdf8")};background:${esc(o.color || "#38bdf8")}40"></i>`
        : o.icon ? `<img class="gl-pt-img" src="${o.icon}" alt="">`
        : `<i class="fdot big" style="background:${o.waiting === true ? "#f59e0b" : "#16a34a"}"></i>`;
    const ownIconCache = new Map();
    function ownPointIcon(st) {
        const shape = st.icon || "pin", color = st.color || "#facc15", key = shape + color;
        if (!ownIconCache.has(key)) {
            try { const c = document.createElement("canvas"); c.width = c.height = 64; c.getContext("2d").putImageData(drawIcon(shape, color), 0, 0); ownIconCache.set(key, c.toDataURL("image/png")); } catch (_) { ownIconCache.set(key, ""); }
        }
        return ownIconCache.get(key);
    }
    const IND = 18; // ağac pilləsi (px)
    const CARET = op => `<span class="gl-caret">${op ? "▼" : "▶"}</span>`;
    // Canlı qovluq: obyektlər alt qovluqlara bölünür → (TŞ/nöqtə) → növ (məs. "6 m Dirək") → obyektlər
    function renderLinkKids(node, depth) {
        const list = linkItems(node).filter(o => !filterText || String(o.name || "").toLowerCase().includes(filterText.toLowerCase()) || String(o.typeLabel || "").toLowerCase().includes(filterText.toLowerCase()));
        if (!list.length) return `<div class="gl-vempty" style="padding-left:${26 + depth * IND}px">${linkMissing(node) ? "Bu layihə bazada artıq yoxdur" : "Boşdur"}</div>`;
        const row = (o, d) => `<div class="gl-node"><div class="gl-row gl-vrow" data-gl-v="${esc(o.id)}" style="padding-left:${6 + d * IND}px"><span class="gl-caret"></span>${fieldKindIcon(o)}<span class="gl-name">${esc(o.name || "Obyekt")}</span>${o.type === "line" && o.meters ? `<span class="gl-cnt">${o.meters} m</span>` : ""}</div></div>`;
        const groupBlock = (key, label, arr, d, inner) => {
            const op = vOpen.has(key) || Boolean(filterText);
            const icon = `<i class="fa-regular ${op ? "fa-folder-open" : "fa-folder"} gl-ic-folder"></i>`;
            return `<div class="gl-node"><div class="gl-row gl-vgrp" data-gl-vg="${esc(key)}" style="padding-left:${6 + d * IND}px">${CARET(op)}${icon}<span class="gl-name">${esc(label)}</span><span class="gl-cnt">${arr.length}</span></div>`
                + (op ? `<div class="gl-kids" style="--pd:${d}">${inner()}</div>` : "") + `</div>`;
        };
        const byType = (arr, d, keyBase) => {
            const types = new Map();
            arr.forEach(o => { const t = o.typeLabel || (o.type === "line" ? "Xətlər" : o.type === "polygon" ? "Poliqonlar" : "Nöqtələr"); if (!types.has(t)) types.set(t, []); types.get(t).push(o); });
            return [...types.entries()].sort((x, y) => x[0].localeCompare(y[0], "az")).map(([t, tArr]) =>
                groupBlock(`${keyBase}|t:${t}`, t, tArr, d, () => tArr.slice(0, 500).map(o => row(o, d + 1)).join(""))).join("");
        };
        const groups = new Map();
        list.forEach(o => { const g = o.group || ""; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(o); });
        if (groups.size <= 1) return byType(list, depth, node.id);
        return [...groups.entries()].map(([g, arr]) => groupBlock(`${node.id}|${g}`, g || "Ümumi nöqtə", arr, depth, () => byType(arr, depth + 1, `${node.id}|${g}`))).join("");
    }
    function renderNodes(pid, depth, scope = "mine") {
        return childrenOf(pid, scope).filter(matchesFilter).map(it => {
            const isF = it.kind === "folder";
            const link = isLink(it);
            const kids = link ? linkItems(it).length : (isF ? descendants(it.id).reduce((n, d) => n + (d.kind !== "folder" ? 1 : isLink(d) ? linkItems(d).length : 0), 0) : 0);
            const open = isF && (it.open || Boolean(filterText));
            const missing = link && linkMissing(it);
            return `<div class="gl-node" data-gl-wrap="${esc(it.id)}">
                <div class="gl-row ${selected.has(it.id) ? "sel" : ""} ${clipboard?.mode === "cut" && clipboard.ids.includes(it.id) ? "cut" : ""} ${missing ? "missing" : ""}" data-gl-id="${esc(it.id)}" draggable="${canEdit()}" style="padding-left:${6 + depth * IND}px" tabindex="-1" ${link ? 'title="Canlı qovluq — sahə bazasından avtomatik gəlir"' : ""}>
                    ${isF ? `<span class="gl-caret" data-gl-toggle="${esc(it.id)}">${open ? "▼" : "▶"}</span>` : `<span class="gl-caret"></span>`}
                    <input type="checkbox" data-gl-vis="${esc(it.id)}" ${it.visible !== false ? "checked" : ""} title="Xəritədə göstər / gizlət">
                    ${nodeIcon(it)}
                    <span class="gl-name">${esc(it.name || "Adsız")}</span>
                    ${link ? `<span class="gl-live" title="Canlı (sahə bazası)">●</span>` : ""}
                    ${isF ? `<span class="gl-cnt">${kids}</span>` : ""}
                </div>
                ${open ? `<div class="gl-kids" style="--pd:${depth}">${link ? renderLinkKids(it, depth + 1) : renderNodes(it.id, depth + 1, scope)}</div>` : ""}
            </div>`;
        }).join("");
    }
    function renderTree() {
        if (!hostEl || !hostEl.isConnected) return;
        const edit = canEdit();
        const mineCount = items.filter(i => scopeOf(i) === "mine" && i.kind !== "folder").length + items.filter(isLink).reduce((n, l) => n + linkItems(l).length, 0);
        const tempCount = items.filter(i => scopeOf(i) === "temp" && i.kind !== "folder").length;
        const warn = dbState === "missing"
            ? `<div class="gl-warn">Bazada <b>gis_library</b> cədvəli hələ yoxdur — Mənim Xəritəm yalnız bu brauzerdə saxlanır. <code>docs/gis-library.sql</code>-i işə salın.</div>`
            : (dbState === "offline" && getDirty().up.length + getDirty().del.length ? `<div class="gl-warn">Bazaya yazıla bilmədi — internet gələndə avtomatik göndəriləcək.</div>` : "");
        const hasTemp = items.some(i => scopeOf(i) === "temp");
        hostEl.innerHTML = `
            <div class="gl-search"><i class="fa-solid fa-magnifying-glass"></i><input id="glFilter" placeholder="Qovluq və obyekt axtar…" value="${esc(filterText)}" autocomplete="off"></div>
            <div class="gl-toolbar">
                ${edit ? `<button type="button" class="gl-tb" data-gl-act="import" title="KMZ / KML idxal et (Müvəqqəti Yerlərə düşür)"><i class="fa-solid fa-file-import"></i> İdxal</button>
                <button type="button" class="gl-tb" data-gl-act="newfolder" title="Yeni qovluq"><i class="fa-solid fa-folder-plus"></i></button>` : ""}
                <button type="button" class="gl-tb" data-gl-act="exportall" title="Mənim Xəritəmi KMZ ixrac et"><i class="fa-solid fa-file-export"></i> İxrac</button>
                ${edit && clipboard ? `<button type="button" class="gl-tb" data-gl-act="paste" title="Yapışdır (Ctrl+V)"><i class="fa-solid fa-paste"></i> Yapışdır</button>` : ""}
                <input type="file" id="glImportFile" accept=".kmz,.kml" multiple hidden>
            </div>
            ${warn}
            <div class="gl-sec">
                <div class="gl-sec-h"><i class="fa-solid fa-earth-americas"></i><span>Mənim Xəritəm</span><small>${mineCount}</small></div>
                <div class="gl-tree" data-gl-root="mine" tabindex="0">${renderNodes(null, 0, "mine") || `<div class="gl-empty">Boşdur</div>`}</div>
            </div>
            <div class="gl-sec">
                <div class="gl-sec-h"><i class="fa-solid fa-clock-rotate-left"></i><span>Müvəqqəti Yerlər</span><small>${tempCount}</small></div>
                <div class="gl-tree temp" data-gl-root="temp" tabindex="0">${hasTemp ? renderNodes(null, 0, "temp") : `<div class="gl-empty">${edit ? "KMZ idxal edin — fayl bura düşür. Lazım olanı <b>Mənim Xəritəm</b>ə sürüşdürün." : "Boşdur"}</div>`}</div>
            </div>
            <div class="gl-hint">${edit ? "Sağ klik / uzun bas → menyu · Dartıb at · Ctrl+C / X / V · Del · F2" : "Sağ klik → Xəritədə bax / KMZ ixrac"}</div>`;
        bindTree();
    }

    let lastFocusScope = "mine";
    function bindTree() {
        $("#glFilter", hostEl)?.addEventListener("input", e => {
            filterText = e.target.value.trim();
            const pos = e.target.selectionStart;
            renderTree();
            const f = $("#glFilter", hostEl); f?.focus(); try { f?.setSelectionRange(pos, pos); } catch (_) {}
        });
        hostEl.querySelectorAll("[data-gl-act]").forEach(b => b.onclick = () => {
            const a = b.dataset.glAct;
            if (a === "import") $("#glImportFile", hostEl)?.click();
            if (a === "newfolder") newFolder(firstSelectedFolder(), selScope());
            if (a === "exportall") exportKmz(null);
            if (a === "paste") paste(firstSelectedFolder(), selScope());
        });
        $("#glImportFile", hostEl)?.addEventListener("change", async e => {
            const files = [...(e.target.files || [])];
            e.target.value = "";
            for (const f of files) await importFile(f, null, "temp"); // Google Earth kimi: idxal → Müvəqqəti Yerlər
        });
        hostEl.querySelectorAll("[data-gl-root]").forEach(tree => bindOneTree(tree));
    }
    function selScope() {
        for (const id of selected) { const it = byId.get(id); if (it) return scopeOf(it); }
        return lastFocusScope;
    }
    function bindOneTree(tree) {
        const rootScope = tree.dataset.glRoot;
        tree.addEventListener("focusin", () => { lastFocusScope = rootScope; });
        tree.addEventListener("click", e => {
            lastFocusScope = rootScope;
            const vg = e.target.closest("[data-gl-vg]");
            if (vg) { const k = vg.dataset.glVg; vOpen.has(k) ? vOpen.delete(k) : vOpen.add(k); renderTree(); return; }
            const vr = e.target.closest("[data-gl-v]");
            if (vr) { bridge()?.openItem(vr.dataset.glV); return; }
            const tg = e.target.closest("[data-gl-toggle]");
            if (tg) { toggleOpen(tg.dataset.glToggle); return; }
            if (e.target.matches("input[data-gl-vis]")) return;
            const row = e.target.closest("[data-gl-id]");
            if (!row) { selected.clear(); renderTree(); return; }
            const id = row.dataset.glId;
            if (e.ctrlKey || e.metaKey) { selected.has(id) ? selected.delete(id) : selected.add(id); }
            else selected = new Set([id]);
            renderTree();
            hostEl.querySelector(`[data-gl-root="${rootScope}"]`)?.focus({ preventScroll: true });
        });
        tree.addEventListener("dblclick", e => {
            const vr = e.target.closest("[data-gl-v]");
            if (vr) { openFieldProps(vr.dataset.glV); return; }
            const row = e.target.closest("[data-gl-id]");
            if (!row) return;
            const it = byId.get(row.dataset.glId);
            if (isLink(it)) flyTo(it.id);
            else if (it?.kind === "folder") toggleOpen(it.id); else flyTo(row.dataset.glId);
        });
        tree.addEventListener("change", e => {
            const cb = e.target.closest("input[data-gl-vis]");
            if (!cb) return;
            const it = byId.get(cb.dataset.glVis);
            if (!it) return;
            it.visible = cb.checked;
            refreshMapData();
            syncLinkVis();
            if (canEdit()) persist([it.id]); else saveCache();
        });
        tree.addEventListener("contextmenu", e => {
            e.preventDefault();
            lastFocusScope = rootScope;
            const vr = e.target.closest("[data-gl-v]");
            if (vr) {
                const vid = vr.dataset.glV;
                openFieldMenu(e.clientX, e.clientY, vid);
                return;
            }
            const row = e.target.closest("[data-gl-id]");
            if (row && !selected.has(row.dataset.glId)) { selected = new Set([row.dataset.glId]); renderTree(); }
            openMenu(e.clientX, e.clientY, row ? row.dataset.glId : null, rootScope);
        });
        // Planşet: uzun basma = sağ klik
        let lpTimer = null, lpXY = null;
        tree.addEventListener("touchstart", e => {
            const row = e.target.closest("[data-gl-id]");
            const t = e.touches[0];
            lpXY = [t.clientX, t.clientY];
            const vrow = e.target.closest("[data-gl-v]");
            lpTimer = setTimeout(() => {
                if (vrow) { openFieldMenu(lpXY[0], lpXY[1], vrow.dataset.glV); return; }
                if (row) { selected = new Set([row.dataset.glId]); renderTree(); }
                openMenu(lpXY[0], lpXY[1], row ? row.dataset.glId : null, rootScope);
            }, 550);
        }, { passive: true });
        const cancelLp = () => clearTimeout(lpTimer);
        tree.addEventListener("touchend", cancelLp);
        tree.addEventListener("touchmove", e => { const t = e.touches[0]; if (lpXY && Math.hypot(t.clientX - lpXY[0], t.clientY - lpXY[1]) > 10) cancelLp(); }, { passive: true });
        tree.addEventListener("keydown", onKey);
        // Drag & drop (kompüter)
        if (canEdit()) {
            tree.addEventListener("dragstart", e => {
                const row = e.target.closest("[data-gl-id]");
                if (!row) return;
                if (!selected.has(row.dataset.glId)) selected = new Set([row.dataset.glId]);
                e.dataTransfer.setData("text/gl-ids", JSON.stringify([...selected]));
                e.dataTransfer.effectAllowed = "move";
            });
            tree.addEventListener("dragover", e => {
                if (![...e.dataTransfer.types].includes("text/gl-ids")) return;
                e.preventDefault();
                tree.querySelectorAll(".drop-in,.drop-before").forEach(x => x.classList.remove("drop-in", "drop-before"));
                const row = e.target.closest("[data-gl-id]");
                if (!row) { tree.classList.add("drop-root"); return; }
                tree.classList.remove("drop-root");
                const it = byId.get(row.dataset.glId);
                const r = row.getBoundingClientRect();
                row.classList.add(it?.kind === "folder" && e.clientY > r.top + r.height * 0.3 ? "drop-in" : "drop-before");
            });
            tree.addEventListener("dragleave", e => { if (e.target === tree) tree.classList.remove("drop-root"); });
            tree.addEventListener("drop", e => {
                e.preventDefault();
                tree.classList.remove("drop-root");
                let ids = [];
                try { ids = JSON.parse(e.dataTransfer.getData("text/gl-ids") || "[]"); } catch (_) {}
                const row = e.target.closest("[data-gl-id]");
                if (!row) { moveItems(ids, null, null, rootScope); return; }
                const tgt = byId.get(row.dataset.glId);
                if (row.classList.contains("drop-in") && tgt?.kind === "folder") moveItems(ids, tgt.id, null);
                else moveItems(ids, tgt?.parent_id || null, tgt?.id || null);
            });
        }
    }

    function firstSelectedFolder() {
        for (const id of selected) {
            const it = byId.get(id);
            if (isLink(it)) return it.parent_id || null; // canlı qovluğun içinə əlavə edilmir
            if (it?.kind === "folder") return it.id;
            if (it) return it.parent_id || null;
        }
        return null;
    }
    function toggleOpen(id) {
        const it = byId.get(id);
        if (!it) return;
        it.open = !it.open;
        renderTree();
        if (canEdit()) persist([id]); else saveCache();
    }
    function nextSort(pid, scope = "mine") {
        const sib = childrenOf(pid, scope);
        return sib.length ? Math.max(...sib.map(x => Number(x.sort_order) || 0)) + 1 : 1;
    }
    const scopeForParent = (pid, rootScope) => (pid && byId.get(pid) ? scopeOf(byId.get(pid)) : (rootScope || "mine"));

    /* ---------------------------------------------------------------- operations */
    function newFolder(pid, rootScope = "mine") {
        if (!canEdit()) return;
        if (pid && isLink(byId.get(pid))) pid = byId.get(pid).parent_id || null;
        const scope = scopeForParent(pid, rootScope);
        askText("Yeni qovluq", "Qovluq adı", "Yeni qovluq", name => {
            const f = { id: uid("glf"), parent_id: pid || null, kind: "folder", name, description: "", style: {}, coords: null, visible: true, open: true, sort_order: nextSort(pid, scope), created_by: me(), scope };
            items.push(f); rebuildIndex();
            if (pid && byId.get(pid)) byId.get(pid).open = true;
            selected = new Set([f.id]);
            renderTree();
            persist([f.id, ...(pid ? [pid] : [])]);
        });
    }
    function rename(id) {
        const it = byId.get(id);
        if (!it || !canEdit()) return;
        askText("Adını dəyiş", "Yeni ad", it.name, name => {
            it.name = name;
            const L = it.style?.link;
            if (L?.type === "project") bridge()?.renameProject(L.id, name); // sahə layihəsinin adı da dəyişir
            renderTree(); refreshMapData(); persist([id]);
        });
    }
    function removeSelected() {
        if (!canEdit() || !selected.size) return;
        const sel = [...selected].map(id => byId.get(id)).filter(Boolean);
        if (sel.some(it => isLink(it) && it.style.link.type !== "project")) return toast("Muftalar və FO xətlər canlı sistem qovluğudur — silinmir (gizlətmək üçün ☑-i söndürün)", "warning");
        const ids = new Set();
        sel.forEach(it => { ids.add(it.id); descendants(it.id).forEach(d => ids.add(d.id)); });
        if ([...ids].some(id => { const x = byId.get(id); return isLink(x) && x.style.link.type !== "project"; })) return toast("Bu qovluğun içində canlı sistem qovluğu var (muftalar / FO) — əvvəl onu başqa yerə köçürün", "warning");
        const linkProjects = [...ids].map(id => byId.get(id)).filter(x => isLink(x) && x.style.link.type === "project");
        const fieldCount = linkProjects.reduce((n, l) => n + linkItems(l).length, 0);
        const n = [...ids].filter(id => byId.get(id)?.kind !== "folder").length + fieldCount;
        const isTemp = sel.every(it => scopeOf(it) === "temp");
        confirmBox("Silinsin?", `${sel.length} seçilmiş element (içindəki ${n} obyekt ilə) ${isTemp ? "Müvəqqəti Yerlərdən" : "<b>həmişəlik</b>"} silinəcək.${linkProjects.length ? `<br><br>⚠️ ${linkProjects.length} sahə layihəsi (${fieldCount} obyekt) <b>sahə bazasından da</b> silinəcək.` : ""} Bu əməliyyat geri qaytarılmır.`, "Sil", async () => {
            for (const l of linkProjects) { try { await bridge()?.deleteProject(l.style.link.id); } catch (_) {} }
            items = items.filter(it => !ids.has(it.id)); rebuildIndex();
            selected.clear();
            if (clipboard) clipboard.ids = clipboard.ids.filter(i => !ids.has(i));
            renderTree(); refreshMapData();
            persist([], [...ids]);
            toast(`${ids.size} element silindi`, "success");
        });
    }
    function copySel(mode) {
        if (!selected.size) return;
        if (mode === "cut" && !canEdit()) return;
        const top = [...selected].filter(id => ![...selected].some(o => o !== id && isAncestor(o, id)));
        clipboard = { mode, ids: top };
        renderTree();
        toast(mode === "cut" ? `✂️ ${top.length} element kəsildi — qovluğu seçib Yapışdır` : `📋 ${top.length} element kopyalandı`, "info");
    }
    // Canlı qovluğun surəti = redaktə oluna bilən ADİ qovluq (obyektlərin anlıq surəti)
    function snapshotLink(node, newParent, sortBase, scope) {
        const fid = uid("glf");
        const out = [{ id: fid, parent_id: newParent, kind: "folder", name: node.name, description: "", style: {}, coords: null, visible: true, open: false, sort_order: sortBase, created_by: me(), scope }];
        const subs = new Map();
        linkItems(node).forEach((o, i) => {
            const kind = o.type === "line" ? "line" : o.type === "polygon" ? "polygon" : "point";
            if (!Array.isArray(o.coords) || !insideAz(kind, o.coords)) return;
            let pid = fid;
            if (o.group) {
                if (!subs.has(o.group)) { const sf = { id: uid("glf"), parent_id: fid, kind: "folder", name: o.group, description: "", style: {}, coords: null, visible: true, open: false, sort_order: subs.size + 1, created_by: me(), scope }; subs.set(o.group, sf); out.push(sf); }
                pid = subs.get(o.group).id;
            }
            const [icon, color] = OBJ_ICON(o.objType);
            const style = kind === "point" ? { icon, color: o.waiting === true ? "#f59e0b" : color, scale: 1 } : { color: o.color || "#0284c7", width: kind === "line" ? 3 : 2, ...(kind === "polygon" ? { fillOpacity: 0.25 } : {}) };
            out.push({ id: uid("glo"), parent_id: pid, kind, name: o.name || `Obyekt ${i + 1}`, description: "", style, coords: JSON.parse(JSON.stringify(o.coords)), visible: true, open: false, sort_order: i + 1, created_by: me(), scope });
        });
        return out;
    }
    function cloneTree(id, newParent, sortBase, scope) {
        const src = byId.get(id);
        if (!src) return [];
        if (isLink(src)) return snapshotLink(src, newParent, sortBase, scope);
        const nid = uid(src.kind === "folder" ? "glf" : "glo");
        const copy = { ...JSON.parse(JSON.stringify(src)), id: nid, parent_id: newParent, sort_order: sortBase, created_by: me(), scope };
        const out = [copy];
        childrenOf(id).forEach((c, i) => out.push(...cloneTree(c.id, nid, i + 1, scope)));
        return out;
    }
    function paste(pid, rootScope = "mine") {
        if (!canEdit() || !clipboard || !clipboard.ids.length) return;
        if (pid && (byId.get(pid)?.kind !== "folder" || isLink(byId.get(pid)))) pid = byId.get(pid)?.parent_id || null;
        if (clipboard.mode === "cut") {
            moveItems(clipboard.ids, pid, null, rootScope);
            clipboard = null;
            renderTree();
            return;
        }
        const scope = scopeForParent(pid, rootScope);
        let so = nextSort(pid, scope);
        const added = [];
        clipboard.ids.forEach(id => {
            const copies = cloneTree(id, pid || null, so++, scope);
            if (copies[0] && childrenOf(pid, scope).some(x => x.name === copies[0].name)) copies[0].name += " (surət)";
            added.push(...copies);
        });
        items.push(...added); rebuildIndex();
        if (pid && byId.get(pid)) byId.get(pid).open = true;
        selected = new Set(added.filter(a => (a.parent_id || null) === (pid || null)).map(a => a.id));
        renderTree(); refreshMapData();
        persist(added.map(a => a.id));
        toast(`📋 ${added.filter(a => a.kind !== "folder").length} obyekt yapışdırıldı${scope === "temp" ? " (Müvəqqəti Yerlər)" : ""}`, "success");
    }
    function moveItems(ids, newParent, beforeId, rootScope = "mine") {
        if (!canEdit() || !ids?.length) return;
        newParent = newParent || null;
        if (newParent && isLink(byId.get(newParent))) { beforeId = newParent; newParent = byId.get(newParent).parent_id || null; }
        const targetScope = scopeForParent(newParent, rootScope);
        const moving = ids.filter(id => byId.has(id) && id !== newParent && !(newParent && isAncestor(id, newParent)));
        if (!moving.length) return toast("Qovluğu öz içinə köçürmək olmaz", "warning");
        const movingAll = new Set(); moving.forEach(id => { movingAll.add(id); descendants(id).forEach(d => movingAll.add(d.id)); });
        if (targetScope === "temp" && [...movingAll].some(id => isLink(byId.get(id)))) return toast("Canlı sahə qovluqları Müvəqqəti Yerlərə köçürülmür (surəti üçün Kopyala → Yapışdır)", "warning");
        const scopeChange = [...movingAll].filter(id => scopeOf(byId.get(id)) !== targetScope);
        scopeChange.forEach(id => { byId.get(id).scope = targetScope; });
        const sibs = childrenOf(newParent, targetScope).filter(x => !moving.includes(x.id));
        const idx = beforeId ? sibs.findIndex(x => x.id === beforeId) : sibs.length;
        const cut = idx < 0 ? sibs.length : idx;
        const ordered = [...sibs.slice(0, cut), ...moving.map(id => byId.get(id)), ...sibs.slice(cut)];
        const changed = new Set();
        ordered.forEach((it, i) => {
            if ((it.parent_id || null) !== newParent || it.sort_order !== i + 1) changed.add(it.id);
            if (moving.includes(it.id)) it.parent_id = newParent;
            it.sort_order = i + 1;
        });
        if (newParent && byId.get(newParent)) { byId.get(newParent).open = true; changed.add(newParent); }
        renderTree(); refreshMapData(); syncLinkVis();
        if (targetScope === "mine") {
            persist([...changed, ...scopeChange]);
            if (scopeChange.length) toast(`💾 ${scopeChange.filter(id => byId.get(id)?.kind !== "folder").length} obyekt Mənim Xəritəmə köçürüldü (bazada saxlanıldı)`, "success");
        } else {
            persist([], scopeChange); // Mənim Xəritəmdən Müvəqqəti Yerlərə: bazadan silinir, yalnız bu brauzerdə qalır
            saveCache();
        }
    }

    /* ---------------------------------------------------------------- context menu */
    function openMenu(x, y, id, rootScope = "mine") {
        closeMenu();
        const it = id ? byId.get(id) : null;
        const edit = canEdit();
        const multi = selected.size > 1;
        const link = isLink(it);
        const L = link ? it.style.link : null;
        const scope = it ? scopeOf(it) : rootScope;
        const entries = [];
        if (it) entries.push(["fly", "fa-location-crosshairs", "Xəritədə bax"]);
        if (edit && (!it || (it.kind === "folder" && !link))) entries.push(["newfolder", "fa-folder-plus", it ? "Yeni alt-qovluq" : "Yeni qovluq"]);
        if (edit && (!it || (it.kind === "folder" && !link))) entries.push(["import", "fa-file-import", it ? "Bu qovluğa KMZ idxal" : "KMZ idxal"]);
        if (link && L.type === "project" && edit) entries.push(["fieldedit", "fa-pen-to-square", "Xəritədə redaktə et (sahə obyektləri)"]);
        if (entries.length) entries.push(["-"]);
        if (it) entries.push(["copy", "fa-copy", `Kopyala${multi ? ` (${selected.size})` : ""}${link ? " — redaktə oluna bilən surət" : ""}`, "Ctrl+C"]);
        if (it && edit) entries.push(["cut", "fa-scissors", `Kəs${multi ? ` (${selected.size})` : ""}`, "Ctrl+X"]);
        if (edit) entries.push(["paste", "fa-paste", "Yapışdır", "Ctrl+V", !clipboard]);
        if (it && edit && !multi) entries.push(["rename", "fa-i-cursor", "Adını dəyiş", "F2"]);
        if (it && edit && scope === "temp" && !link) entries.push(["tomine", "fa-floppy-disk", "Mənim Xəritəmə köçür (yadda saxla)"]);
        if (it && edit && !(link && L.type !== "project")) entries.push(["delete", "fa-trash", link ? "Sil (sahə bazasından da)" : "Sil", "Del"]);
        entries.push(["-"]);
        entries.push(["export", "fa-file-export", it ? (multi ? `Seçilənləri KMZ ixrac (${selected.size})` : "KMZ ixrac") : (scope === "temp" ? "Müvəqqəti Yerləri KMZ ixrac" : "Hamısını KMZ ixrac")]);
        if (it && it.kind === "point") entries.push(["coord", "fa-crosshairs", "Koordinatı kopyala"]);
        if (it && edit && !multi && it.kind !== "folder") entries.push(["props", "fa-sliders", "Xüsusiyyətlər (rəng, ikon)"]);
        if (!it && scope === "temp" && edit && items.some(x => scopeOf(x) === "temp")) entries.push(["cleartemp", "fa-broom", "Müvəqqəti Yerləri təmizlə"]);
        const menu = document.createElement("div");
        menu.className = "gl-menu";
        menu.id = "glMenu";
        menu.innerHTML = entries.map(e => e[0] === "-" ? `<div class="gl-menu-sep"></div>`
            : `<button type="button" data-gl-m="${e[0]}" ${e[4] ? "disabled" : ""}><i class="fa-solid ${e[1]}"></i><span>${esc(e[2])}</span>${e[3] ? `<kbd>${e[3]}</kbd>` : ""}</button>`).join("");
        document.body.appendChild(menu);
        const r = menu.getBoundingClientRect();
        menu.style.left = `${Math.max(6, Math.min(x, innerWidth - r.width - 6))}px`;
        menu.style.top = `${Math.max(6, Math.min(y, innerHeight - r.height - 6))}px`;
        menu.addEventListener("click", e => {
            const b = e.target.closest("[data-gl-m]");
            if (!b || b.disabled) return;
            closeMenu();
            const a = b.dataset.glM;
            const folderCtx = it ? (it.kind === "folder" && !link ? it.id : it.parent_id || null) : null;
            if (a === "fly") flyTo(id);
            if (a === "newfolder") newFolder(it?.kind === "folder" ? it.id : null, scope);
            if (a === "import") triggerImport(it?.kind === "folder" ? it.id : null, scope);
            if (a === "fieldedit") bridge()?.editProject(L.id);
            if (a === "copy") copySel("copy");
            if (a === "cut") copySel("cut");
            if (a === "paste") paste(folderCtx, scope);
            if (a === "rename") rename(id);
            if (a === "tomine") moveItems([...selected].filter(sid => scopeOf(byId.get(sid)) === "temp"), null, null, "mine");
            if (a === "delete") removeSelected();
            if (a === "export") exportKmz(it ? [...selected] : (scope === "temp" ? childrenOf(null, "temp").map(t => t.id) : null));
            if (a === "coord" && it) { navigator.clipboard?.writeText(`${it.coords[1].toFixed(6)}, ${it.coords[0].toFixed(6)}`); toast("📋 Koordinat kopyalandı", "success"); }
            if (a === "props") openProperties(id);
            if (a === "cleartemp") confirmBox("Müvəqqəti Yerlər təmizlənsin?", "Bütün müvəqqəti qovluq və obyektlər silinəcək (Mənim Xəritəmə toxunulmur).", "Təmizlə", () => {
                items = items.filter(x => scopeOf(x) !== "temp"); rebuildIndex(); selected.clear(); saveCache(); renderTree(); refreshMapData();
            });
        });
        setTimeout(() => {
            document.addEventListener("mousedown", outsideClose, true);
            document.addEventListener("touchstart", outsideClose, true);
        }, 0);
    }
    let pendingImportParent = null;
    let pendingImportScope = "temp";
    function triggerImport(pid, scope = "temp") {
        let inp = $("#glImportFile2");
        if (!inp) {
            inp = document.createElement("input");
            inp.type = "file"; inp.accept = ".kmz,.kml"; inp.multiple = true; inp.hidden = true; inp.id = "glImportFile2";
            document.body.appendChild(inp);
            inp.addEventListener("change", async () => {
                const files = [...(inp.files || [])];
                inp.value = "";
                for (const f of files) await importFile(f, pendingImportParent, pendingImportScope);
            });
        }
        pendingImportParent = pid;
        pendingImportScope = scope;
        inp.click();
    }
    function outsideClose(e) { if (!e.target.closest("#glMenu")) closeMenu(); }
    function closeMenu() {
        $("#glMenu")?.remove();
        document.removeEventListener("mousedown", outsideClose, true);
        document.removeEventListener("touchstart", outsideClose, true);
    }
    function onKey(e) {
        if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
        const k = e.key.toLowerCase();
        if ((e.ctrlKey || e.metaKey) && k === "c") { e.preventDefault(); copySel("copy"); }
        else if ((e.ctrlKey || e.metaKey) && k === "x") { e.preventDefault(); copySel("cut"); }
        else if ((e.ctrlKey || e.metaKey) && k === "v") { e.preventDefault(); paste(firstSelectedFolder(), selScope()); }
        else if (k === "delete") { e.preventDefault(); removeSelected(); }
        else if (k === "f2" && selected.size === 1) { e.preventDefault(); rename([...selected][0]); }
        else if (k === "escape") { closeMenu(); if (clipboard) { clipboard = null; renderTree(); } }
    }

    /* ---------------------------------------------------------------- small dialogs */
    function dialog(title, bodyHtml, okLabel, onOk, danger = false) {
        $("#glDlg")?.remove();
        const bg = document.createElement("div");
        bg.id = "glDlg";
        bg.className = "gl-dlg-bg";
        bg.innerHTML = `<div class="gl-dlg" role="dialog" aria-modal="true">
            <div class="gl-dlg-h"><b>${title}</b><button type="button" data-gl-x>✕</button></div>
            <div class="gl-dlg-b">${bodyHtml}</div>
            <div class="gl-dlg-f"><button type="button" class="saha-foot-btn" data-gl-x>Ləğv et</button><button type="button" class="saha-foot-btn ${danger ? "danger" : "primary"}" data-gl-ok>${okLabel}</button></div>
        </div>`;
        document.body.appendChild(bg);
        const close = () => bg.remove();
        bg.querySelectorAll("[data-gl-x]").forEach(b => b.onclick = close);
        bg.addEventListener("mousedown", e => { if (e.target === bg) close(); });
        bg.querySelector("[data-gl-ok]").onclick = () => { if (onOk(bg) !== false) close(); };
        bg.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.tagName !== "TEXTAREA") bg.querySelector("[data-gl-ok]").click(); if (e.key === "Escape") close(); });
        setTimeout(() => bg.querySelector("input,textarea")?.focus(), 30);
        return bg;
    }
    function askText(title, label, def, cb) {
        dialog(title, `<label class="gl-fld"><span>${label}</span><input class="saha-sel" id="glAskInp" value="${esc(def)}"></label>`, "Yadda saxla", bg => {
            const v = bg.querySelector("#glAskInp").value.trim();
            if (!v) return false;
            cb(v);
        });
        setTimeout(() => $("#glAskInp")?.select(), 40);
    }
    function confirmBox(title, html, okLabel, cb) { dialog(title, `<div style="font-size:12.5px;line-height:1.5">${html}</div>`, okLabel, () => cb(), true); }

    /* ---------------------------------------------------------------- ölçülər (Google Earth "Measurements") */
    function hav(a, b) {
        const R = 6371008.8, r = x => x * Math.PI / 180;
        const dLat = r(b[1] - a[1]), dLng = r(b[0] - a[0]);
        const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a[1])) * Math.cos(r(b[1])) * Math.sin(dLng / 2) ** 2;
        return 2 * R * Math.asin(Math.sqrt(h));
    }
    const lineLen = c => (Array.isArray(c) ? c : []).reduce((s, p, i, arr) => i ? s + hav(arr[i - 1], p) : 0, 0);
    function ringArea(c) {
        if (!Array.isArray(c) || c.length < 3) return 0;
        const R = 6378137, r = x => x * Math.PI / 180;
        let t = 0;
        for (let i = 0; i < c.length; i++) { const p = c[i], q = c[(i + 1) % c.length]; t += r(q[0] - p[0]) * (2 + Math.sin(r(p[1])) + Math.sin(r(q[1]))); }
        return Math.abs(t * R * R / 2);
    }
    const fmtM = m => m >= 1000 ? `${(m / 1000).toLocaleString("az", { maximumFractionDigits: 2 })} km <small>(${Math.round(m).toLocaleString("az")} m)</small>` : `${Math.round(m).toLocaleString("az")} m`;
    const fmtA = a => a >= 1e6 ? `${(a / 1e6).toLocaleString("az", { maximumFractionDigits: 3 })} km²` : a >= 1e4 ? `${(a / 1e4).toLocaleString("az", { maximumFractionDigits: 2 })} ha <small>(${Math.round(a).toLocaleString("az")} m²)</small>` : `${Math.round(a).toLocaleString("az")} m²`;
    function measureHtml(kind, coords) {
        const rows = [];
        if (kind === "point" && Array.isArray(coords)) rows.push(["Koordinat", `<span class="tnum">${coords[1].toFixed(6)}, ${coords[0].toFixed(6)}</span> <button type="button" class="gl-mini" data-gl-copyc="${coords[1].toFixed(6)}, ${coords[0].toFixed(6)}" title="Kopyala"><i class="fa-regular fa-copy"></i></button>`]);
        if (kind === "line") { rows.push(["Uzunluq", `<b class="tnum">${fmtM(lineLen(coords))}</b>`]); rows.push(["Təpə sayı", `<span class="tnum">${(coords || []).length}</span>`]); }
        if (kind === "polygon") { const ring = [...(coords || []), (coords || [])[0]].filter(Boolean); rows.push(["Perimetr", `<b class="tnum">${fmtM(lineLen(ring))}</b>`]); rows.push(["Sahə", `<b class="tnum">${fmtA(ringArea(coords))}</b>`]); }
        return rows.length ? `<div class="gl-meas">${rows.map(([k, v]) => `<div><span>${k}</span><div>${v}</div></div>`).join("")}</div>` : "";
    }
    function bindCopy(bg) {
        bg.querySelectorAll("[data-gl-copyc]").forEach(b => b.onclick = () => { navigator.clipboard?.writeText(b.dataset.glCopyc); toast("📋 Koordinat kopyalandı", "success"); });
    }
    function colorPickerHtml(cur, withReset) {
        return `<div class="gl-swatches">${COLORS.map(c => `<button type="button" class="gl-sw ${cur === c ? "on" : ""}" data-gl-col="${c}" style="background:${c}" title="${c}"></button>`).join("")}<input type="color" id="glPColor" value="${esc(cur || "#38bdf8")}">${withReset ? `<button type="button" class="gl-mini" id="glPColReset" title="Növün standart rənginə qaytar">Standart</button>` : ""}</div>`;
    }

    /* ---------------------------------------------------------------- sahə obyektləri (canlı qovluq): sağ klik + Xüsusiyyətlər */
    function openFieldMenu(x, y, vid) {
        const B = bridge(), info = B?.itemInfo?.(vid);
        if (!info) { openCustomMenu(x, y, [{ icon: "fa-location-crosshairs", label: "Xəritədə bax", fn: () => B?.openItem(vid) }]); return; }
        const ed = info.canEdit;
        const list = [
            { icon: "fa-location-crosshairs", label: "Xəritədə bax", fn: () => B.openItem(vid) },
            { icon: "fa-sliders", label: "Xüsusiyyətlər…", fn: () => openFieldProps(vid) },
            "-",
            { icon: "fa-i-cursor", label: "Adını dəyiş", disabled: !ed, fn: () => askText("Adını dəyiş", "Ad", info.name, v => { B.updateItem(vid, { name: v }); renderTree(); }) },
            { icon: "fa-palette", label: "Rəngi dəyiş…", disabled: !ed, fn: () => openFieldProps(vid) },
            { icon: "fa-draw-polygon", label: "Xəritədə redaktə et", disabled: !ed, fn: () => B.editItemOnMap(vid) },
            ...(info.isMufta ? [{ icon: "fa-diagram-project", label: "Svarka sxemi…", fn: () => B.openSplice(vid) }] : []),
            ...(info.type === "point" && Array.isArray(info.coords) ? [{ icon: "fa-crosshairs", label: "Koordinatı kopyala", fn: () => { navigator.clipboard?.writeText(`${info.coords[1].toFixed(6)}, ${info.coords[0].toFixed(6)}`); toast("📋 Koordinat kopyalandı", "success"); } }] : []),
            ...(info.type === "line" ? [{ icon: "fa-ruler", label: `Uzunluq: ${Math.round(lineLen(info.coords)).toLocaleString("az")} m`, disabled: true }] : []),
            "-",
            { icon: "fa-trash", label: "Sil", danger: true, disabled: !ed, fn: () => confirmBox("Silinsin?", `<b>${esc(info.name)}</b> sahə bazasından silinəcək. Bu geri qaytarılmır.`, "Sil", () => { B.deleteItem(vid); renderTree(); toast("Silindi", "success"); }) }
        ];
        openCustomMenu(x, y, list);
    }
    function openFieldProps(vid) {
        const B = bridge(), info = B?.itemInfo?.(vid);
        if (!info) return;
        const ed = info.canEdit;
        const kindLbl = info.type === "line" ? "Xətt" : info.type === "polygon" ? "Poliqon" : "Nöqtə";
        const meta = [
            ["Növ", `${info.icon ? `<img class="gl-pt-img" src="${info.icon}" alt=""> ` : info.type === "line" ? `<i class="gl-ln-ic" style="--lc:${esc(info.color)}"></i> ` : ""}${esc(info.typeLabel || kindLbl)}`],
            ["Layihə", esc(info.projectName || "—")],
            ["Nöqtə (TŞ)", esc(info.pointLabel || "—")],
            ...(info.isMufta ? [["Status", info.waiting ? "⏳ İcrada" : "✅ Vurulub"]] : []),
            ["Müəllif", esc(info.author || "—")],
            ...(info.createdAt ? [["Tarix", esc(String(info.createdAt).slice(0, 16).replace("T", " "))]] : [])
        ];
        const bg = dialog(`Xüsusiyyətlər · ${esc(kindLbl)}`, `
            <label class="gl-fld"><span>Ad</span><input class="saha-sel" id="glPName" value="${esc(info.name)}" ${ed ? "" : "disabled"}></label>
            <div class="gl-meas">${meta.map(([k, v]) => `<div><span>${k}</span><div>${v}</div></div>`).join("")}</div>
            ${measureHtml(info.type, info.coords)}
            ${ed ? `<div class="gl-fld"><span>Rəng ${info.customColor ? "" : "<small>(növün standart rəngi)</small>"}</span>${colorPickerHtml(info.customColor || info.color, true)}</div>` : ""}
            <label class="gl-fld"><span>Qeyd</span><textarea class="saha-sel" id="glPDesc" rows="3" style="height:auto;padding:8px" ${ed ? "" : "disabled"}>${esc(info.note)}</textarea></label>
            ${info.isMufta ? `<button type="button" class="gl-tb" id="glPSplice" style="width:100%;justify-content:center"><i class="fa-solid fa-diagram-project"></i> Svarka sxemi</button>` : ""}`,
            ed ? "Yadda saxla" : "Bağla", b => {
                if (!ed) return;
                const patch = { name: b.querySelector("#glPName").value, note: b.querySelector("#glPDesc").value };
                if (colorTouched) patch.color = colorReset ? "" : b.querySelector("#glPColor").value;
                B.updateItem(vid, patch);
                renderTree();
                toast("Yadda saxlanıldı", "success");
            });
        let colorTouched = false, colorReset = false;
        bindCopy(bg);
        bg.querySelectorAll("[data-gl-col]").forEach(b => b.onclick = () => {
            bg.querySelector("#glPColor").value = b.dataset.glCol; colorTouched = true; colorReset = false;
            bg.querySelectorAll("[data-gl-col]").forEach(x => x.classList.toggle("on", x === b));
        });
        bg.querySelector("#glPColor")?.addEventListener("input", () => { colorTouched = true; colorReset = false; });
        bg.querySelector("#glPColReset")?.addEventListener("click", () => { colorTouched = true; colorReset = true; bg.querySelectorAll("[data-gl-col]").forEach(x => x.classList.remove("on")); toast("Yadda saxlayanda standart rəngə qayıdacaq", "info"); });
        bg.querySelector("#glPSplice")?.addEventListener("click", () => { bg.remove(); B.openSplice(vid); });
    }

    function openProperties(id) {
        const it = byId.get(id);
        if (!it || !canEdit() || it.kind === "folder") return;
        const st = { ...(it.style || {}) };
        const isPt = it.kind === "point";
        const bg = dialog(`⚙️ Xüsusiyyətlər · ${esc(it.name || "")}`, `
            <label class="gl-fld"><span>Ad</span><input class="saha-sel" id="glPName" value="${esc(it.name)}"></label>
            ${measureHtml(it.kind, it.coords)}
            <label class="gl-fld"><span>Təsvir</span><textarea class="saha-sel" id="glPDesc" rows="3" style="height:auto;padding:8px">${esc(String(it.description || "").replace(/<[^>]+>/g, " "))}</textarea></label>
            <div class="gl-fld"><span>Rəng</span><div class="gl-swatches">${COLORS.map(c => `<button type="button" class="gl-sw ${st.color === c ? "on" : ""}" data-gl-col="${c}" style="background:${c}" title="${c}"></button>`).join("")}<input type="color" id="glPColor" value="${esc(st.color || (isPt ? "#facc15" : "#38bdf8"))}"></div></div>
            ${isPt ? `<div class="gl-fld"><span>İkon</span><div class="gl-icons">${ICONS.map(ic => `<button type="button" class="gl-ic ${(st.icon || "pin") === ic.id ? "on" : ""}" data-gl-ic="${ic.id}" title="${ic.label}"><canvas width="64" height="64" data-gl-icprev="${ic.id}"></canvas></button>`).join("")}</div></div>
                <label class="gl-fld"><span>Ölçü</span><input type="range" id="glPScale" min="0.6" max="2" step="0.1" value="${st.scale || 1}"></label>`
            : `<label class="gl-fld"><span>Xətt qalınlığı</span><input type="range" id="glPWidth" min="1" max="10" step="1" value="${st.width || 3}"></label>
               ${it.kind === "polygon" ? `<label class="gl-fld"><span>Dolğu şəffaflığı</span><input type="range" id="glPFill" min="0" max="0.8" step="0.05" value="${st.fillOpacity ?? 0.25}"></label>` : ""}`}`,
            "Yadda saxla", b => {
                it.name = b.querySelector("#glPName").value.trim() || it.name;
                it.description = b.querySelector("#glPDesc").value.trim();
                st.color = b.querySelector("#glPColor").value;
                if (isPt) st.scale = Number(b.querySelector("#glPScale").value);
                else {
                    st.width = Number(b.querySelector("#glPWidth").value);
                    if (it.kind === "polygon") st.fillOpacity = Number(b.querySelector("#glPFill").value);
                }
                it.style = st;
                renderTree(); refreshMapData(); persist([id]);
            });
        bindCopy(bg);
        const paintIcons = () => bg.querySelectorAll("[data-gl-icprev]").forEach(cv => {
            cv.getContext("2d").putImageData(drawIcon(cv.dataset.glIcprev, bg.querySelector("#glPColor").value), 0, 0);
        });
        if (isPt) paintIcons();
        bg.querySelectorAll("[data-gl-col]").forEach(b => b.onclick = () => {
            bg.querySelector("#glPColor").value = b.dataset.glCol;
            bg.querySelectorAll("[data-gl-col]").forEach(x => x.classList.toggle("on", x === b));
            if (isPt) paintIcons();
        });
        bg.querySelector("#glPColor").addEventListener("input", () => { if (isPt) paintIcons(); });
        bg.querySelectorAll("[data-gl-ic]").forEach(b => b.onclick = () => {
            st.icon = b.dataset.glIc;
            bg.querySelectorAll("[data-gl-ic]").forEach(x => x.classList.toggle("on", x === b));
        });
    }

    /* ---------------------------------------------------------------- KMZ / KML import */
    const kmlColor = abgr => {
        const s = String(abgr || "").trim().replace("#", "");
        if (s.length !== 8) return null;
        const a = parseInt(s.slice(0, 2), 16) / 255;
        return { hex: `#${s.slice(6, 8)}${s.slice(4, 6)}${s.slice(2, 4)}`, alpha: a };
    };
    function iconFromHref(href) {
        const h = String(href || "").toLowerCase();
        if (/star/.test(h)) return "star";
        if (/square|rect/.test(h)) return "square";
        if (/triangle/.test(h)) return "triangle";
        if (/diamond/.test(h)) return "diamond";
        if (/flag/.test(h)) return "flag";
        if (/circle|dot|shapes\/placemark/.test(h)) return "circle";
        return "pin";
    }
    function pinColorFromHref(href) {
        const h = String(href || "").toLowerCase();
        const map = { ylw: "#facc15", yellow: "#facc15", red: "#ef4444", grn: "#22c55e", green: "#22c55e", blu: "#3b82f6", blue: "#3b82f6", ltblu: "#06b6d4", pink: "#ec4899", purple: "#a855f7", wht: "#ffffff", white: "#ffffff", orange: "#f97316" };
        for (const k of Object.keys(map)) if (h.includes(`/${k}`) || h.includes(`${k}-`) || h.includes(`_${k}`)) return map[k];
        return null;
    }
    const parseCoords = txt => String(txt || "").trim().split(/\s+/).map(t => t.split(",").map(Number)).filter(p => p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])).map(p => [Number(p[0].toFixed(7)), Number(p[1].toFixed(7))]);
    const kids = (el, tag) => [...el.children].filter(c => c.localName === tag);
    const kid = (el, tag) => kids(el, tag)[0] || null;
    const txt = (el, tag) => (kid(el, tag)?.textContent || "").trim();

    async function importFile(file, parentId, rootScope = "temp") {
        if (!canEdit()) return;
        let kmlText = "";
        try {
            if (/\.kmz$/i.test(file.name)) {
                const JSZipLib = await getZip();
                if (!JSZipLib) return toast("JSZip yüklənməyib — KMZ açıla bilmir", "error");
                const zip = await JSZipLib.loadAsync(file);
                const kmlEntry = Object.values(zip.files).find(f => /\.kml$/i.test(f.name) && /(^|\/)doc\.kml$/i.test(f.name)) || Object.values(zip.files).find(f => /\.kml$/i.test(f.name));
                if (!kmlEntry) return toast("KMZ daxilində KML tapılmadı", "error");
                kmlText = await kmlEntry.async("string");
            } else kmlText = await file.text();
        } catch (err) { return toast(`Fayl oxunmadı: ${err.message || err}`, "error"); }

        const doc = new DOMParser().parseFromString(kmlText, "application/xml");
        if (doc.getElementsByTagName("parsererror").length) return toast("KML faylı oxunmadı (format xətası)", "error");

        // Üslublar (Style + StyleMap normal)
        const styles = {};
        [...doc.getElementsByTagNameNS("*", "Style")].forEach(s => {
            const id = s.getAttribute("id");
            const st = {};
            const ic = kid(s, "IconStyle"), ls = kid(s, "LineStyle"), ps = kid(s, "PolyStyle");
            if (ic) {
                const c = kmlColor(txt(ic, "color")); const href = kid(ic, "Icon") ? txt(kid(ic, "Icon"), "href") : "";
                st.icon = iconFromHref(href); st.color = c?.hex || pinColorFromHref(href) || undefined;
                const sc = Number(txt(ic, "scale")); if (sc) st.scale = Math.min(2, Math.max(0.6, sc));
            }
            if (ls) { const c = kmlColor(txt(ls, "color")); if (c) st.lineColor = c.hex; const w = Number(txt(ls, "width")); if (w) st.width = Math.min(10, Math.max(1, w)); }
            if (ps) { const c = kmlColor(txt(ps, "color")); if (c) { st.fillColor = c.hex; st.fillOpacity = Math.round(c.alpha * 100) / 100; } if (txt(ps, "fill") === "0") st.fillOpacity = 0; }
            if (id) styles[`#${id}`] = st;
            s.__inline = st;
        });
        [...doc.getElementsByTagNameNS("*", "StyleMap")].forEach(sm => {
            const id = sm.getAttribute("id");
            const pair = kids(sm, "Pair").find(p => txt(p, "key") === "normal");
            const url = pair ? txt(pair, "styleUrl") : "";
            if (id && styles[url]) styles[`#${id}`] = styles[url];
        });

        const added = [];
        if (parentId && isLink(byId.get(parentId))) parentId = byId.get(parentId).parent_id || null;
        const scope = scopeForParent(parentId, rootScope);
        let skippedOut = 0, base = nextSort(parentId, scope);
        const rootFolder = { id: uid("glf"), parent_id: parentId || null, kind: "folder", name: file.name.replace(/\.(kmz|kml)$/i, ""), description: "", style: {}, coords: null, visible: true, open: true, sort_order: base, created_by: me(), scope };
        added.push(rootFolder);

        const walk = (el, pid) => {
            let order = 1;
            [...el.children].forEach(ch => {
                const tag = ch.localName;
                if (tag === "Folder" || tag === "Document") {
                    const f = { id: uid("glf"), parent_id: pid, kind: "folder", name: txt(ch, "name") || (tag === "Document" ? "Sənəd" : "Qovluq"), description: "", style: {}, coords: null, visible: txt(ch, "visibility") !== "0", open: false, sort_order: order++, created_by: me(), scope };
                    added.push(f);
                    walk(ch, f.id);
                } else if (tag === "Placemark") {
                    const name = txt(ch, "name");
                    const desc = txt(ch, "description");
                    const su = txt(ch, "styleUrl");
                    const inl = kid(ch, "Style")?.__inline;
                    const st0 = { ...(styles[su] || {}), ...(inl || {}) };
                    const geoms = [];
                    const collect = g => {
                        if (!g) return;
                        if (g.localName === "MultiGeometry") [...g.children].forEach(collect);
                        else if (g.localName === "Point") { const c = parseCoords(txt(g, "coordinates")); if (c[0]) geoms.push(["point", c[0]]); }
                        else if (g.localName === "LineString") { const c = parseCoords(txt(g, "coordinates")); if (c.length >= 2) geoms.push(["line", c]); }
                        else if (g.localName === "Polygon") {
                            const ob = kid(g, "outerBoundaryIs"); const lr = ob ? kid(ob, "LinearRing") : null;
                            const c = lr ? parseCoords(txt(lr, "coordinates")) : [];
                            if (c.length >= 3) {
                                const [f, l] = [c[0], c[c.length - 1]];
                                if (f[0] === l[0] && f[1] === l[1]) c.pop();
                                geoms.push(["polygon", c]);
                            }
                        }
                    };
                    [...ch.children].forEach(collect);
                    geoms.forEach(([kind, coords], gi) => {
                        if (!insideAz(kind, coords)) { skippedOut++; return; }
                        const style = kind === "point"
                            ? { icon: st0.icon || "pin", color: st0.color || "#facc15", scale: st0.scale || 1 }
                            : { color: (kind === "polygon" ? (st0.lineColor || st0.fillColor) : st0.lineColor) || "#38bdf8", width: st0.width || (kind === "line" ? 3 : 2), ...(kind === "polygon" ? { fillOpacity: st0.fillOpacity ?? 0.25 } : {}) };
                        added.push({ id: uid("glo"), parent_id: pid, kind, name: (name || (kind === "point" ? "Nöqtə" : kind === "line" ? "Xətt" : "Poliqon")) + (geoms.length > 1 ? ` (${gi + 1})` : ""), description: desc, style, coords, visible: txt(ch, "visibility") !== "0", open: false, sort_order: order++, created_by: me(), scope });
                    });
                }
            });
        };
        const kmlRoot = doc.getElementsByTagNameNS("*", "kml")[0] || doc.documentElement;
        const docEl = kid(kmlRoot, "Document");
        walk(docEl ? (kids(docEl, "Folder").length || kids(docEl, "Placemark").length ? docEl : kmlRoot) : kmlRoot, rootFolder.id);
        // Tək "Sənəd" qovluğu varsa onu aradan götür (Google Earth kimi səliqəli ağac)
        const objs = added.filter(a => a.kind !== "folder");
        if (!objs.length) {
            return toast(skippedOut ? `⛔ ${skippedOut} obyektin hamısı Azərbaycan sərhədindən kənardadır — idxal edilmədi` : "Faylda nöqtə/xətt/poliqon tapılmadı", "warning");
        }
        // Boş qovluqları təmizlə
        const nonEmpty = new Set();
        objs.forEach(o => { let p = o.parent_id; while (p) { nonEmpty.add(p); p = added.find(a => a.id === p)?.parent_id; } });
        const final = added.filter(a => a.kind !== "folder" || nonEmpty.has(a.id));
        items.push(...final); rebuildIndex();
        if (parentId && byId.get(parentId)) byId.get(parentId).open = true;
        selected = new Set([rootFolder.id]);
        renderTree(); refreshMapData();
        persist(final.map(a => a.id));
        flyTo(rootFolder.id);
        toast(`✅ ${file.name}: ${objs.length} obyekt idxal edildi${skippedOut ? ` · ⛔ ${skippedOut} sərhəddən kənar obyekt atıldı` : ""}`, "success");
    }

    /* ---------------------------------------------------------------- KMZ export */
    const kmlHex = (hex, alpha = 1) => {
        const h = String(hex || "#ffffff").replace("#", "").padEnd(6, "f");
        const a = Math.round(Math.max(0, Math.min(1, alpha)) * 255).toString(16).padStart(2, "0");
        return `${a}${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`;
    };
    const ICON_HREF = {
        pin: "http://maps.google.com/mapfiles/kml/pushpin/wht-pushpin.png", circle: "http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png",
        square: "http://maps.google.com/mapfiles/kml/shapes/square.png", triangle: "http://maps.google.com/mapfiles/kml/shapes/triangle.png",
        star: "http://maps.google.com/mapfiles/kml/shapes/star.png", diamond: "http://maps.google.com/mapfiles/kml/shapes/open-diamond.png",
        flag: "http://maps.google.com/mapfiles/kml/shapes/flag.png"
    };
    const x = s => String(s ?? "").replace(/[<>&'"]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" }[c]));
    function kmlFor(it, ind = "  ") {
        if (isLink(it)) {
            const pm = linkItems(it).filter(o => Array.isArray(o.coords)).map(o => kmlFor({ kind: o.type === "line" ? "line" : o.type === "polygon" ? "polygon" : "point", name: o.name, coords: o.coords, style: o.type === "point" || !o.type ? { icon: OBJ_ICON(o.objType)[0], color: o.waiting === true ? "#f59e0b" : OBJ_ICON(o.objType)[1] } : { color: o.color || "#0284c7", width: 3 } }, ind + "  ")).join("");
            return `${ind}<Folder><name>${x(it.name)}</name>\n${pm}${ind}</Folder>\n`;
        }
        if (it.kind === "folder") {
            return `${ind}<Folder><name>${x(it.name)}</name><visibility>${it.visible === false ? 0 : 1}</visibility>\n${childrenOf(it.id).map(c => kmlFor(c, ind + "  ")).join("")}${ind}</Folder>\n`;
        }
        const st = it.style || {};
        const c = (it.coords || []);
        let style = "", geom = "";
        if (it.kind === "point") {
            style = `<Style><IconStyle><color>${kmlHex(st.color || "#facc15")}</color><scale>${Number(st.scale) || 1}</scale><Icon><href>${ICON_HREF[st.icon || "pin"] || ICON_HREF.pin}</href></Icon></IconStyle></Style>`;
            geom = `<Point><coordinates>${c[0]},${c[1]},0</coordinates></Point>`;
        } else if (it.kind === "line") {
            style = `<Style><LineStyle><color>${kmlHex(st.color || "#38bdf8")}</color><width>${Number(st.width) || 3}</width></LineStyle></Style>`;
            geom = `<LineString><tessellate>1</tessellate><coordinates>${c.map(p => `${p[0]},${p[1]},0`).join(" ")}</coordinates></LineString>`;
        } else {
            const ring = [...c, c[0]];
            style = `<Style><LineStyle><color>${kmlHex(st.color || "#38bdf8")}</color><width>${Number(st.width) || 2}</width></LineStyle><PolyStyle><color>${kmlHex(st.color || "#38bdf8", st.fillOpacity ?? 0.25)}</color></PolyStyle></Style>`;
            geom = `<Polygon><outerBoundaryIs><LinearRing><coordinates>${ring.map(p => `${p[0]},${p[1]},0`).join(" ")}</coordinates></LinearRing></outerBoundaryIs></Polygon>`;
        }
        return `${ind}<Placemark><name>${x(it.name)}</name>${it.description ? `<description>${x(it.description)}</description>` : ""}<visibility>${it.visible === false ? 0 : 1}</visibility>${style}${geom}</Placemark>\n`;
    }
    async function exportKmz(ids) {
        let roots;
        if (ids && ids.length) roots = ids.filter(id => !ids.some(o => o !== id && isAncestor(o, id))).map(id => byId.get(id)).filter(Boolean);
        else roots = childrenOf(null, "mine");
        if (!roots.length) return toast("İxrac etmək üçün obyekt yoxdur", "warning");
        const title = roots.length === 1 ? roots[0].name : "BCG Mənim Xəritəm";
        const kml = `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2">\n<Document><name>${x(title)}</name>\n${roots.map(r => kmlFor(r)).join("")}</Document>\n</kml>`;
        const safe = String(title).replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 60) || "BCG";
        let blob, fname;
        const JSZipLib = await getZip();
        if (JSZipLib) {
            const zip = new JSZipLib();
            zip.file("doc.kml", kml);
            blob = await zip.generateAsync({ type: "blob", mimeType: "application/vnd.google-earth.kmz" });
            fname = `${safe}.kmz`;
        } else { blob = new Blob([kml], { type: "application/vnd.google-earth.kml+xml" }); fname = `${safe}.kml`; }
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = fname;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        toast(`📦 ${fname} hazırlandı`, "success");
    }

    /* Başqa bölmələr üçün (köhnə Baza qovluqları) eyni üslubda sağ klik menyusu */
    function openCustomMenu(x0, y0, entries) {
        closeMenu();
        const menu = document.createElement("div");
        menu.className = "gl-menu";
        menu.id = "glMenu";
        menu.innerHTML = entries.map((e, i) => e === "-" ? `<div class="gl-menu-sep"></div>`
            : `<button type="button" data-gl-cm="${i}" ${e.disabled ? "disabled" : ""} ${e.danger ? 'class="danger"' : ""}><i class="fa-solid ${e.icon || "fa-circle"}"></i><span>${esc(e.label)}</span></button>`).join("");
        document.body.appendChild(menu);
        const r = menu.getBoundingClientRect();
        menu.style.left = `${Math.max(6, Math.min(x0, innerWidth - r.width - 6))}px`;
        menu.style.top = `${Math.max(6, Math.min(y0, innerHeight - r.height - 6))}px`;
        menu.addEventListener("click", ev => {
            const b = ev.target.closest("[data-gl-cm]");
            if (!b || b.disabled) return;
            closeMenu();
            try { entries[Number(b.dataset.glCm)].fn?.(); } catch (err) { console.warn(err); }
        });
        setTimeout(() => {
            document.addEventListener("mousedown", outsideClose, true);
            document.addEventListener("touchstart", outsideClose, true);
        }, 0);
    }
    // Sahə layihəsini (nöqtə/xətt/poliqon) "Mənim Xəritəm"ə surət kimi köçür
    const OBJ_ICON = obj => {
        const t = String(obj || "").toLowerCase();
        if (/mufta/.test(t)) return ["circle", "#22c55e"];
        if (/direk|dirək|dir[eə]k/.test(t)) return ["square", "#facc15"];
        if (/quyu|kks|mq/.test(t)) return ["diamond", "#3b82f6"];
        if (/antena|radar/.test(t)) return ["triangle", "#a855f7"];
        if (/kamera/.test(t)) return ["star", "#ec4899"];
        return ["pin", "#facc15"];
    };
    function importObjects(folderName, objs) {
        if (!canEdit()) return toast("Yalnız admin Mənim Xəritəmə əlavə edə bilər", "warning");
        const list = (objs || []).filter(o => o && Array.isArray(o.coords));
        if (!list.length) return toast("Bu qovluqda köçürüləcək obyekt yoxdur", "warning");
        const root = { id: uid("glf"), parent_id: null, kind: "folder", name: folderName || "Sahə layihəsi", description: "", style: {}, coords: null, visible: true, open: true, sort_order: nextSort(null), created_by: me() };
        const subs = new Map();
        const added = [root];
        let skipped = 0;
        list.forEach((o, i) => {
            const kind = o.type === "line" ? "line" : o.type === "polygon" ? "polygon" : "point";
            if (!insideAz(kind, o.coords)) { skipped++; return; }
            let pid = root.id;
            const grp = String(o.group || "").trim();
            if (grp) {
                if (!subs.has(grp)) { const f = { id: uid("glf"), parent_id: root.id, kind: "folder", name: grp, description: "", style: {}, coords: null, visible: true, open: false, sort_order: subs.size + 1, created_by: me() }; subs.set(grp, f); added.push(f); }
                pid = subs.get(grp).id;
            }
            const [icon, color] = OBJ_ICON(o.objType);
            const style = kind === "point" ? { icon, color: o.owner === "other" ? "#0f172a" : color, scale: 1 } : { color: o.color || "#38bdf8", width: kind === "line" ? 3 : 2, ...(kind === "polygon" ? { fillOpacity: 0.25 } : {}) };
            added.push({ id: uid("glo"), parent_id: pid, kind, name: o.name || `Obyekt ${i + 1}`, description: o.description || "", style, coords: o.coords, visible: true, open: false, sort_order: i + 1, created_by: me() });
        });
        items.push(...added); rebuildIndex();
        selected = new Set([root.id]);
        renderTree(); refreshMapData();
        persist(added.map(a => a.id));
        toast(`📋 "${root.name}" Mənim Xəritəmə köçürüldü: ${added.filter(a => a.kind !== "folder").length} obyekt${skipped ? ` · ⛔ ${skipped} sərhəddən kənar atıldı` : ""}`, "success");
    }

    /* ---------------------------------------------------------------- public API */
    let pulled = false;
    window.BCG_GIS_LIB = {
        mount(el) {
            hostEl = el;
            if (!pulled) { pulled = true; loadCache(); pull(); startRealtime(); }
            ensureLinks();   // yeni təsdiqlənən sahə layihələri avtomatik Mənim Xəritəmə düşür
            renderTree();
            syncLinkVis();
        },
        setMapActive(on) {
            on = Boolean(on);
            if (on === mapActive) return;
            mapActive = on;
            refreshMapData();
        },
        refresh: refreshMapData,
        importFile, exportKmz, flyTo, openCustomMenu, importObjects,
        _items: () => items
    };
    window.addEventListener("online", () => flushDirty());
})();
