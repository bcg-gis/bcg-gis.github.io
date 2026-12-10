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
    const SRC = { pts: "gl-pts-src", lines: "gl-lines-src", polys: "gl-polys-src", llbl: "gl-llbl-src", selv: "gl-selv-src" };
    const LYR = { fill: "gl-poly-fill", outline: "gl-poly-line", line: "gl-line", pts: "gl-pts", lbl: "gl-lbl", llbl: "gl-llbl", selv: "gl-selv" };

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

    /* ---------------------------------------------------------------- ÜMUMİ GERİ ALMA (Ctrl+Z — HOME)
       Mənim Xəritəmdəki hər dəyişiklik (persist) əvvəlki halı ilə yadda saxlanır; Ctrl+Z son dəyişikliyi bərpa edir.
       window.BCG_UNDO — saytın ümumi geri alma növbəsi (Sahə körpüsü də bura yazır). */
    window.BCG_UNDO = window.BCG_UNDO || (() => {
        const st = [];
        return {
            push(fn, src) { st.push({ fn, src }); if (st.length > 40) st.shift(); },
            undo() { const x = st.pop(); if (!x) return false; try { x.fn(); } catch (err) { console.warn("BCG_UNDO:", err); } return true; },
            size: () => st.length
        };
    })();
    let snap = new Map(); // id → son yadda saxlanmış JSON
    const snapSig = j => (j ? j.replace(/"(open|visible)":(true|false),?/g, "") : null); // qovluğu açıb-bağlamaq / ☑ geri alma sayılmır
    function resetSnap() { snap = new Map(items.map(it => [it.id, JSON.stringify(it)])); }
    function recordUndo(upIds, delIds) {
        const delSet = new Set(delIds), rec = [];
        [...new Set([...upIds, ...delIds])].forEach(id => {
            const prev = snap.has(id) ? snap.get(id) : null;
            const cur = !delSet.has(id) && byId.get(id) ? JSON.stringify(byId.get(id)) : null;
            if (snapSig(prev) !== snapSig(cur)) rec.push([id, prev]);
            if (cur) snap.set(id, cur); else snap.delete(id);
        });
        if (rec.length) window.BCG_UNDO.push(() => libUndo(rec), "gis-library");
    }
    function libUndo(rec) {
        if (draw) drawStop(true);
        const up = [], del = [];
        rec.forEach(([id, prevJ]) => {
            const i = items.findIndex(x => x.id === id);
            if (prevJ == null) { if (i >= 0) { items.splice(i, 1); del.push(id); } }
            else { const o = JSON.parse(prevJ); if (i >= 0) items[i] = o; else items.push(o); up.push(id); }
        });
        rebuildIndex();
        renderTree(); refreshMapData();
        persist(up, del, { noUndo: true });
        toast("↩ Son dəyişiklik geri qaytarıldı", "success");
    }
    const scopeOf = it => (it && it.scope === "temp" ? "temp" : "mine");
    const isLink = it => Boolean(it && it.kind === "folder" && it.style && it.style.link);
    const bridge = () => window.BCG_SAHA_BRIDGE || null;
    const childrenOf = (pid, scope = "mine") => items
        .filter(it => (it.parent_id || null) === (pid || null) && (pid ? true : scopeOf(it) === scope))
        .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || String(a.name).localeCompare(String(b.name), "az"));
    function descendants(id) {
        const out = [];
        const sc = byId.get(id) ? scopeOf(byId.get(id)) : "mine"; // Müvəqqəti Yerlərdə də işləsin
        const walk = pid => childrenOf(pid, sc).forEach(c => { out.push(c); if (c.kind === "folder") walk(c.id); });
        walk(id);
        return out;
    }
    function isAncestor(ancId, id) {
        let cur = byId.get(id);
        while (cur && cur.parent_id) { if (cur.parent_id === ancId) return true; cur = byId.get(cur.parent_id); }
        return false;
    }
    // RM sərhəd poliqonları ölkə sərhədinin ÖZÜDÜR — təpələri sərhəd xəttinin üstündədir, ona görə
    // tam-sərhəd yoxlaması əvəzinə MƏRKƏZİ Azərbaycan daxilində olmalıdır (Qızıl Qayda 3 qorunur)
    function rmCentroidInside(it) {
        const c = it.coords.reduce((a, p) => [a[0] + p[0] / it.coords.length, a[1] + p[1] / it.coords.length], [0, 0]);
        const B = window.BCG_AZ_BORDER;
        if (!B?.isLoaded?.()) return true;
        try { return B.validateGeom("point", c).ok; } catch (_) { return false; }
    }
    function inRmSys(it) {
        let cur = it;
        while (cur) { if (cur.kind === "folder" && cur.style?.sys === "rm") return true; cur = cur.parent_id ? byId.get(cur.parent_id) : null; }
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
    // v208: BCG_KV (IndexedDB + localStorage) — böyük kitabxana 5 MB limitinə ilişmir
    const kvGet = k => { try { return window.BCG_KV ? window.BCG_KV.getItem(k) : localStorage.getItem(k); } catch (_) { return null; } };
    const kvSet = (k, v) => { try { if (window.BCG_KV) window.BCG_KV.setItem(k, v); else localStorage.setItem(k, v); } catch (_) {} };
    function saveCache() {
        kvSet(CACHE_KEY, JSON.stringify(items.filter(it => scopeOf(it) === "mine")));
        kvSet(TEMP_KEY, JSON.stringify(items.filter(it => scopeOf(it) === "temp")));
    }
    const readTemp = () => { try { const v = JSON.parse(kvGet(TEMP_KEY) || "[]"); return Array.isArray(v) ? v.map(t => ({ ...t, scope: "temp" })) : []; } catch (_) { return []; } };
    function loadCache() {
        let mine = [];
        try { const v = JSON.parse(kvGet(CACHE_KEY) || "[]"); if (Array.isArray(v)) mine = v.filter(x => x.scope !== "temp"); } catch (_) {}
        items = [...mine, ...readTemp()];
        rebuildIndex();
        resetSnap();
    }
    function getDirty() {
        try { const d = JSON.parse(kvGet(DIRTY_KEY) || "null"); return d && typeof d === "object" ? { up: d.up || [], del: d.del || [] } : { up: [], del: [] }; } catch (_) { return { up: [], del: [] }; }
    }
    function setDirty(d) { kvSet(DIRTY_KEY, JSON.stringify(d)); }
    const toRow = it => ({ // scope bazaya yazılmır (Müvəqqəti Yerlər heç vaxt bazaya getmir)
        id: it.id, parent_id: it.parent_id || null, kind: it.kind, name: it.name || "", description: it.description || "",
        style: it.style || {}, coords: it.coords ?? null, visible: it.visible !== false, open: Boolean(it.open),
        sort_order: Number(it.sort_order) || 0, created_by: it.created_by || me(), updated_by: me(), updated_at: new Date().toISOString()
    });

    async function persist(upIds = [], delIds = [], opts = {}) {
        if (opts.noUndo) { const ds = new Set(delIds); upIds.forEach(id => { if (byId.get(id)) snap.set(id, JSON.stringify(byId.get(id))); }); ds.forEach(id => snap.delete(id)); }
        else recordUndo(upIds, delIds);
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
            resetSnap();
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
        if (L.type === "muftas") {
            if (L.status === "all") return [
                ...B.muftaItems("waiting").map(o => ({ ...o, group: "İcrada olan muftalar" })),
                ...B.muftaItems("done").map(o => ({ ...o, group: "İcra olunan muftalar" }))
            ];
            return B.muftaItems(L.status);
        }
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
        // Bütün muftalar BİR yerdə: "Muftalar" qovluğu → 2 ayrı CANLI qovluq: "İcrada olan muftalar" və "Bitmiş muftalar"
        const allLink = items.find(it => isLink(it) && it.style.link.type === "muftas" && it.style.link.status === "all");
        let mf = items.find(it => scopeOf(it) === "mine" && it.kind === "folder" && it.style?.sys === "muftas");
        if (!mf) {
            mf = mk("Muftalar", allLink?.parent_id || sys.id, { sys: "muftas" });
            mf.sort_order = allLink ? Number(allLink.sort_order) || 0 : 0;
            mf.open = true;
        }
        if (!has(l => l.type === "muftas" && l.status === "waiting")) { const n = mk("İcrada olan muftalar", mf.id, { link: { type: "muftas", status: "waiting" } }); n.sort_order = 1; }
        if (!has(l => l.type === "muftas" && l.status === "done")) { const n = mk("Bitmiş muftalar", mf.id, { link: { type: "muftas", status: "done" } }); n.sort_order = 2; }
        // "FO xətlər" və köhnə "hamısı bir yerdə" mufta qovluğu silinir
        const foOld = items.filter(it => isLink(it) && (it.style.link.type === "folines" || (it.style.link.type === "muftas" && it.style.link.status === "all"))).map(it => it.id);
        if (foOld.length) {
            items = items.filter(it => !foOld.includes(it.id)); rebuildIndex();
            if (canEdit()) persist([], foOld, { noUndo: true }); else saveCache();
        }
        B.fieldProjects().forEach(p => { if (!has(l => l.type === "project" && l.id === p.id)) mk(p.name, sys.id, { link: { type: "project", id: p.id } }); });
        // "RM sərhədləri" — Status → 🗂️ Digər → "RM-lər" poliqonları Mənim Xəritəmdə AYRI qovluq kimi (bir dəfə köçürülür)
        if (canEdit() && !items.some(it => it.kind === "folder" && it.style?.sys === "rm")) {
            const sp = (window.state?.projects || []).find(p => p.category === "other" && /^RM/i.test(String(p.name || "").trim()) && (p.items || []).some(i => i.isPolygon));
            if (sp) {
                const rf = mk("RM sərhədləri", null, { sys: "rm" });
                rf.sort_order = 1; rf.open = false;
                (sp.items || []).filter(i => i.isPolygon && Array.isArray(i.coords) && i.coords.length >= 4).forEach((i, k) => {
                    const ring = i.coords.map(c => [Number(c[1]), Number(c[0])]); // Status koordinatları [lat, lng] — MapLibre üçün [lng, lat]
                    const [f, l] = [ring[0], ring[ring.length - 1]];
                    if (f && l && f[0] === l[0] && f[1] === l[1]) ring.pop();
                    const col = i.customColor || i.fillColor || "#38bdf8";
                    const n = { id: uid("glo"), parent_id: rf.id, kind: "polygon", name: i.name || `RM ${k + 1}`, description: "", style: { color: col, width: 1.5, fillColor: col, fillOpacity: 0.18 }, coords: ring, visible: true, open: false, sort_order: k + 1, created_by: me(), scope: "mine" };
                    items.push(n); created.push(n.id);
                });
                rebuildIndex();
            }
        }
        // Köhnə (v165) səhv köçürmə düzəlişi: [lat, lng] qalıbsa (ilk ədəd < ikinci) → [lng, lat]
        const rmRoot = items.find(it => it.kind === "folder" && it.style?.sys === "rm");
        if (rmRoot) {
            const fixed = [];
            items.forEach(it => {
                if (it.parent_id !== rmRoot.id || !Array.isArray(it.coords) || !Array.isArray(it.coords[0])) return;
                if (Number(it.coords[0][0]) < Number(it.coords[0][1])) { it.coords = it.coords.map(c => [Number(c[1]), Number(c[0])]); fixed.push(it.id); }
            });
            if (fixed.length) { rebuildIndex(); if (canEdit()) created.push(...fixed); else saveCache(); }
        }
        if (created.length && canEdit()) persist(created, [], { noUndo: true }); else if (created.length) saveCache();
    }
    function syncLinkVis() {
        const B = bridge();
        if (!B) return;
        items.filter(isLink).forEach(n => {
            const v = effectiveVisible(n), L = n.style.link;
            if (L.type === "project") B.setProjectVisible(L.id, v);
            else if (L.type === "muftas" && L.status === "all") { B.setMuftasVisible("waiting", v); B.setMuftasVisible("done", v); }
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
    // Google Earth tipli ikon kataloqu: sancaqlar, hərfli/rəqəmli "paddle"lar, fiqurlar və simvollar (Font Awesome)
    const PIN_COLORS = ["#facc15", "#3b82f6", "#22c55e", "#06b6d4", "#ec4899", "#a855f7", "#ef4444", "#ffffff"];
    const FA_SYMBOLS = [
        ["f1b9", "Maşın"], ["f207", "Avtobus"], ["f0d1", "Yük maşını"], ["f238", "Qatar"], ["f072", "Təyyarə"], ["f21a", "Gəmi"], ["f52f", "Yanacaq"], ["f018", "Yol"],
        ["f015", "Ev"], ["f1ad", "Bina"], ["f275", "Zavod"], ["f494", "Anbar"], ["f0f8", "Xəstəxana"], ["f19c", "İdarə"], ["f540", "Parkinq"], ["f2e7", "Restoran"],
        ["f519", "Antena"], ["f7c0", "Peyk"], ["f1eb", "Wi-Fi"], ["f6ff", "Şəbəkə"], ["f233", "Server"], ["f0e7", "Enerji"], ["f1e6", "Elektrik"], ["f0eb", "İşıq"],
        ["f0ad", "Təmir"], ["f7d9", "Alətlər"], ["f807", "Kaska"], ["f552", "Alət qutusu"], ["f466", "Qutu"], ["f071", "Diqqət"], ["f06a", "Xəbərdarlıq"], ["f06d", "Yanğın"],
        ["f095", "Telefon"], ["f0e0", "Poçt"], ["f030", "Kamera"], ["f03d", "Video"], ["f024", "Bayraq"], ["f005", "Ulduz"], ["f004", "Ürək"], ["f129", "Məlumat"],
        ["f1bb", "Ağac"], ["f6fc", "Dağ"], ["f773", "Su"], ["f183", "Adam"], ["e533", "Qrup"], ["f023", "Kilid"], ["f05e", "Qadağa"], ["f00c", "Hazır"]
    ];
    const ICON_CATALOG = [
        ...PIN_COLORS.map(c => ({ id: "pin", color: c, label: "Nişan" })),
        ...["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"].map(l => ({ id: `paddle:${l}`, color: "#ef4444", label: `Nişan ${l}` })),
        // Google Earth kimi: hər fiqurlu nişan bir neçə rəngdə
        ...["#3b82f6", "#22c55e", "#06b6d4", "#ec4899", "#facc15", "#ffffff", "#ef4444", "#a855f7"].flatMap(c => ["blank", "dot", "sq", "star", "dia"].map(k => ({ id: `paddle-${k}`, color: c, label: "Nişan" }))),
        ...ICONS.map(ic => ({ id: ic.id, label: ic.label })),
        ...FA_SYMBOLS.map(([cp, l]) => ({ id: `fa:${cp}`, label: l }))
    ];
    const lighten = (hex, k) => { const n = parseInt(String(hex).replace("#", ""), 16); if (!Number.isFinite(n)) return hex; const f = v => Math.round(v + (255 - v) * k); return `rgb(${f(n >> 16 & 255)},${f(n >> 8 & 255)},${f(n & 255)})`; };
    function drawIconExt(g, shape, color) {
        const stroke = color === "#ffffff" ? "#334155" : "#ffffff";
        if (shape.startsWith("paddle")) {
            g.save(); g.shadowColor = "rgba(0,0,0,0.4)"; g.shadowBlur = 3;
            g.beginPath(); g.moveTo(32, 62); g.bezierCurveTo(22, 46, 13, 36, 13, 24); g.arc(32, 24, 19, Math.PI, 0); g.bezierCurveTo(51, 36, 42, 46, 32, 62); g.closePath();
            g.fillStyle = color; g.fill(); g.shadowBlur = 0; g.lineWidth = 2.5; g.strokeStyle = color === "#ffffff" ? "#64748b" : "rgba(0,0,0,0.35)"; g.stroke();
            const ink = color === "#ffffff" || color === "#facc15" ? "#1f2933" : "#ffffff";
            const lab = shape.startsWith("paddle:") ? shape.slice(7) : "";
            g.fillStyle = ink; g.textAlign = "center"; g.textBaseline = "middle";
            if (lab) { g.font = `800 ${lab.length > 1 ? 18 : 22}px Inter, Arial, sans-serif`; g.fillText(lab, 32, 25); }
            else if (shape === "paddle-dot") { g.beginPath(); g.arc(32, 24, 7, 0, Math.PI * 2); g.fill(); }
            else if (shape === "paddle-sq") g.fillRect(25, 17, 14, 14);
            else if (shape === "paddle-dia") { g.beginPath(); g.moveTo(32, 15); g.lineTo(41, 24); g.lineTo(32, 33); g.lineTo(23, 24); g.closePath(); g.fill(); }
            else if (shape === "paddle-star") { g.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 4.5 : 10, a = Math.PI / 5 * i - Math.PI / 2; g.lineTo(32 + r * Math.cos(a), 25 + r * Math.sin(a)); } g.closePath(); g.fill(); }
            g.restore(); return true;
        }
        if (shape.startsWith("fa:")) { // simvol: rəngli dairə + ağ Font Awesome işarəsi
            g.save(); g.shadowColor = "rgba(0,0,0,0.4)"; g.shadowBlur = 3;
            g.beginPath(); g.arc(32, 32, 24, 0, Math.PI * 2); g.fillStyle = color; g.fill();
            g.shadowBlur = 0; g.lineWidth = 3; g.strokeStyle = stroke; g.stroke();
            g.fillStyle = color === "#ffffff" || color === "#facc15" ? "#1f2933" : "#ffffff";
            g.font = '900 24px "Font Awesome 6 Free"'; g.textAlign = "center"; g.textBaseline = "middle";
            g.fillText(String.fromCodePoint(parseInt(shape.slice(3), 16)), 32, 33);
            g.restore(); return true;
        }
        return false;
    }
    // İkonlar 2× (128 px) çəkilir → böyüdəndə də kəskin qalır (64 px koordinat sistemi saxlanır)
    const darken = (hex, k) => { const n = parseInt(String(hex).replace("#", ""), 16); if (!Number.isFinite(n)) return hex; const f = v => Math.round(v * (1 - k)); return `rgb(${f(n >> 16 & 255)},${f(n >> 8 & 255)},${f(n & 255)})`; };
    function drawIcon(shape, color) {
        if (shape === "pushpin") shape = "pin"; // köhnə "sancaq" → standart nişan
        if (shape === "pin" && String(color).toLowerCase() === "#ffffff") color = "#ea4335"; // standart (ağ) = Google qırmızısı
        const S = 64, R = 2, c = document.createElement("canvas");
        c.width = c.height = S * R;
        const g = c.getContext("2d");
        g.scale(R, R);
        g.imageSmoothingQuality = "high";
        if (drawIconExt(g, String(shape || "pin"), color)) return g.getImageData(0, 0, S * R, S * R);
        g.lineWidth = 5; g.strokeStyle = color === "#ffffff" ? "#0f172a" : "#ffffff"; g.fillStyle = color;
        g.shadowColor = "rgba(0,0,0,0.45)"; g.shadowBlur = 4;
        const star = (cx, cy, r1, r2, n) => { g.beginPath(); for (let i = 0; i < n * 2; i++) { const r = i % 2 ? r2 : r1; const a = Math.PI / n * i - Math.PI / 2; g.lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a)); } g.closePath(); };
        g.beginPath();
        if (shape === "pin") { // standart nişan (Google Maps üslubu): dolu damcı, tünd kontur, tünd mərkəz nöqtə
            g.shadowColor = "rgba(0,0,0,0.35)"; g.shadowBlur = 3; g.shadowOffsetY = 1.5;
            g.moveTo(32, 62); g.bezierCurveTo(27, 52, 12, 40, 12, 24); g.arc(32, 24, 20, Math.PI, 0); g.bezierCurveTo(52, 40, 37, 52, 32, 62); g.closePath();
            g.fillStyle = color; g.fill(); g.shadowColor = "transparent";
            g.lineWidth = 2.2; g.strokeStyle = darken(color, 0.32); g.stroke();
            g.beginPath(); g.arc(32, 24, 7.5, 0, Math.PI * 2); g.fillStyle = darken(color, 0.45); g.fill();
            return g.getImageData(0, 0, S * R, S * R);
        } else if (shape === "circle") g.arc(32, 32, 20, 0, Math.PI * 2);
        else if (shape === "square") g.rect(13, 13, 38, 38);
        else if (shape === "triangle") { g.moveTo(32, 9); g.lineTo(56, 52); g.lineTo(8, 52); g.closePath(); }
        else if (shape === "star") star(32, 33, 25, 11, 5);
        else if (shape === "diamond") { g.moveTo(32, 7); g.lineTo(56, 32); g.lineTo(32, 57); g.lineTo(8, 32); g.closePath(); }
        else if (shape === "flag") { g.moveTo(16, 58); g.lineTo(16, 8); g.lineTo(52, 18); g.lineTo(18, 30); }
        g.fill(); g.shadowBlur = 0; g.stroke();
        if (shape === "pin") { g.beginPath(); g.fillStyle = "rgba(255,255,255,0.9)"; g.arc(32, 22, 7, 0, Math.PI * 2); g.fill(); }
        return g.getImageData(0, 0, S * R, S * R);
    }
    function ensureIcon(m, shape, color) {
        const key = `gl-ic3-${shape}-${String(color).replace("#", "")}`;
        if (!regImages.has(key) && !m.hasImage?.(key)) { try { m.addImage(key, drawIcon(shape, color), { pixelRatio: 4 }); } catch (_) {} }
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
        add({ id: LYR.fill, type: "fill", source: SRC.polys, paint: { "fill-color": ["get", "fcolor"], "fill-opacity": ["get", "fop"] } });
        add({ id: LYR.outline, type: "line", source: SRC.polys, paint: { "line-color": ["get", "color"], "line-width": ["get", "width"], "line-opacity": ["get", "op"] } });
        add({ id: LYR.line, type: "line", source: SRC.lines, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": ["get", "width"], "line-opacity": ["get", "op"] } });
        add({ id: LYR.pts, type: "symbol", source: SRC.pts, layout: { "icon-image": ["get", "icon"], "icon-size": ["get", "scale"], "icon-allow-overlap": true, "icon-anchor": ["get", "anchor"] }, paint: { "icon-opacity": ["get", "op"] } });
        add({ id: LYR.selv, type: "circle", source: SRC.selv, paint: { "circle-radius": 3.5, "circle-color": "#ef4444", "circle-stroke-color": "#ffffff", "circle-stroke-width": 1.2 } });
        // Xətt / poliqon adı — xəttin ortasında görünür
        add({ id: LYR.llbl, type: "symbol", source: SRC.llbl, minzoom: 8, layout: { "icon-image": ["get", "lbl"], "icon-anchor": "center", "icon-allow-overlap": false, "icon-optional": true } });
        add({ id: LYR.lbl, type: "symbol", source: SRC.pts, minzoom: 9, layout: { "icon-image": ["get", "lbl"], "icon-anchor": "left", "icon-offset": [14, -6], "icon-allow-overlap": false, "icon-optional": true } });
        if (!m.__glBound) {
            m.__glBound = true;
            [LYR.pts, LYR.line, LYR.fill].forEach(l => {
                m.on("click", l, e => { const id = e.features?.[0]?.properties?.id; if (id && !isBusy() && !(typeof tools !== "undefined" && tools.isActive?.())) { showPopup(id, e.lngLat); revealOwn(id); } });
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
        const pts = [], lines = [], polys = [], llbls = [], selv = [];
        const midOf = c => {
            const total = lineMeters(c); let acc = 0;
            for (let i = 1; i < c.length; i++) {
                const seg = lineMeters([c[i - 1], c[i]]);
                if (acc + seg >= total / 2 && seg > 0) { const k = (total / 2 - acc) / seg; return [c[i - 1][0] + (c[i][0] - c[i - 1][0]) * k, c[i - 1][1] + (c[i][1] - c[i - 1][1]) * k]; }
                acc += seg;
            }
            return c[0];
        };
        if (mapActive) {
            items.forEach(it => {
                if (it.kind === "folder" || !Array.isArray(it.coords) || !effectiveVisible(it)) return;
                if (draw && draw.editId === it.id) return; // redaktə olunan obyekt yalnız redaktə təbəqəsində görünür
                const st = it.style || {};
                const color = st.color || (it.kind === "point" ? "#facc15" : "#38bdf8");
                if (!insideAz(it.kind, it.coords) && !(inRmSys(it) && rmCentroidInside(it))) return;
                if (it.kind === "point") {
                    const shape = st.icon || "pin";
                    pts.push({ type: "Feature", geometry: { type: "Point", coordinates: it.coords }, properties: {
                        id: it.id, icon: ensureIcon(m, shape === "pushpin" ? "pin" : shape, color), lbl: ensureLabel(m, it.name), scale: Number(st.scale) || 1, op: st.opacity ?? 1, anchor: shape === "pin" || shape === "flag" || String(shape).startsWith("paddle") || shape === "pushpin" ? "bottom" : "center"
                    } });
                } else if (it.kind === "line" && it.coords.length >= 2) {
                    lines.push({ type: "Feature", geometry: { type: "LineString", coordinates: it.coords }, properties: { id: it.id, color, width: Number(st.width) || 2, op: st.opacity ?? 1 } });
                    if (it.name) llbls.push({ type: "Feature", geometry: { type: "Point", coordinates: midOf(it.coords) }, properties: { id: it.id, lbl: ensureLabel(m, it.name) } });
                } else if (it.kind === "polygon" && it.coords.length >= 3) {
                    const ring = [...it.coords];
                    const [f, l] = [ring[0], ring[ring.length - 1]];
                    if (f[0] !== l[0] || f[1] !== l[1]) ring.push(f);
                    polys.push({ type: "Feature", geometry: { type: "Polygon", coordinates: [ring] }, properties: { id: it.id, color, fcolor: st.fillColor || color, width: Number(st.width) || 2, op: st.opacity ?? 1, fop: st.fillOpacity ?? 0.25 } });
                    if (it.name) { const c = it.coords.reduce((a, p) => [a[0] + p[0] / it.coords.length, a[1] + p[1] / it.coords.length], [0, 0]); llbls.push({ type: "Feature", geometry: { type: "Point", coordinates: c }, properties: { id: it.id, lbl: ensureLabel(m, it.name) } }); }
                }
            });
        }
        m.getSource(SRC.pts)?.setData({ type: "FeatureCollection", features: pts });
        m.getSource(SRC.lines)?.setData({ type: "FeatureCollection", features: lines });
        m.getSource(SRC.polys)?.setData({ type: "FeatureCollection", features: polys });
        m.getSource(SRC.llbl)?.setData({ type: "FeatureCollection", features: llbls });
        m.getSource(SRC.selv)?.setData({ type: "FeatureCollection", features: selv });
        Object.values(LYR).forEach(l => { if (m.getLayer(l)) m.setLayoutProperty(l, "visibility", mapActive ? "visible" : "none"); });
        if (!mapActive) { try { popup?.remove(); } catch (_) {} }
    }

    // Seçilmiş xətt/poliqonun təpələri (yalnız bu kiçik mənbə yenilənir)
    function refreshSelv() {
        const m = window.map;
        if (!m?.getSource?.(SRC.selv)) return;
        const f = [];
        // QEYD: təpələr yalnız REDAKTƏ zamanı göstərilir (istifadəçi istəyi) — burada heç nə çəkilmir
        m.getSource(SRC.selv).setData({ type: "FeatureCollection", features: f });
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
        if (!it || !m || isBusy()) return;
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
                ${canEdit() ? `<button type="button" class="mft-pop-btn gl-pop-edit" data-gl-pop-edit><i class="fa-solid fa-pen-to-square"></i> Düzəliş et <small>(xüsusiyyətlər + ${it.kind === "point" ? "yeri" : "təpələr"})</small></button>`
                    : `<button type="button" class="mft-pop-btn" data-gl-pop-sel><i class="fa-solid fa-sitemap"></i> Ağacda göstər</button>`}
            </div>`).addTo(m);
        popup.getElement()?.querySelector("[data-gl-pop-edit]")?.addEventListener("click", () => editOwnCombined(it.id));
        popup.getElement()?.querySelector("[data-gl-pop-sel]")?.addEventListener("click", () => { try { popup.remove(); } catch (_) {} revealInTree(it.id); });
    }

    /* ---------------------------------------------------------------- tree UI */
    function blinkRows(sel) {
        sel.forEach(q => hostEl?.querySelectorAll(q).forEach(el => { el.classList.remove("gl-blink"); void el.offsetWidth; el.classList.add("gl-blink"); setTimeout(() => el.classList.remove("gl-blink"), 2700); }));
    }
    function revealInTree(id, blink = false) {
        let cur = byId.get(id);
        const parents = [];
        while (cur && cur.parent_id) { const p = byId.get(cur.parent_id); if (p) { p.open = true; parents.push(p.id); } cur = p; }
        selected = new Set([id]);
        document.getElementById("adminHomeDrawer")?.classList.remove("collapsed");
        renderTree();
        setTimeout(() => {
            hostEl?.querySelector(`[data-gl-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
            if (blink && parents[0]) blinkRows([`[data-gl-id="${CSS.escape(parents[0])}"]`]);
        }, 60);
    }
    // Xəritədə sahə obyektinə klik → onun daxil olduğu canlı qovluq və alt qovluq açılır və YANIB-SÖNÜR
    // Xəritədə obyektə klik → HEÇ NƏYİ AÇMADAN ağacda görünən ən dərin yeri göstər:
    // açıq olan sonuncu alt qovluq (və ya obyektin özü); alt qovluq bağlıdırsa — o bağlı qovluğun özü yanıb-sönür.
    function ancestorsTopDown(it) {
        const out = []; let cur = it;
        while (cur && cur.parent_id) { const p = byId.get(cur.parent_id); if (!p) break; out.unshift(p); cur = p; }
        return out;
    }
    function showDeepest(chain) { // chain: [{sel, open}] yuxarıdan aşağı; sonuncu = obyektin öz sətri
        let target = chain[chain.length - 1].sel;
        for (const c of chain.slice(0, -1)) { if (!c.open) { target = c.sel; break; } }
        document.getElementById("adminHomeDrawer")?.classList.remove("collapsed");
        renderTree();
        setTimeout(() => {
            hostEl.querySelectorAll(".gl-vrow.hit, .gl-row.hit").forEach(r => r.classList.remove("hit"));
            const el = hostEl.querySelector(target);
            if (!el) return;
            el.scrollIntoView({ block: "center", behavior: "smooth" });
            if (target === chain[chain.length - 1].sel) el.classList.add("hit");
            blinkRows([target]);
        }, 60);
    }
    function revealOwn(id) {
        const it = byId.get(id);
        if (!it || !hostEl?.isConnected) return;
        const chain = ancestorsTopDown(it).map(p => ({ sel: `[data-gl-id="${CSS.escape(p.id)}"]`, open: Boolean(p.open) }));
        chain.push({ sel: `[data-gl-id="${CSS.escape(id)}"]`, open: true });
        selected = new Set([id]);
        showDeepest(chain);
    }
    function revealField(fid) {
        if (!hostEl || !hostEl.isConnected) return false;
        for (const l of items.filter(isLink)) {
            const list = linkItems(l);
            const o = list.find(x => x.id === fid);
            if (!o) continue;
            const t = o.typeLabel || (o.type === "line" ? "Xətlər" : o.type === "polygon" ? "Poliqonlar" : "Nöqtələr");
            const multi = new Set(list.map(x => x.group || "")).size > 1 || l.style.link.status === "all";
            const gKey = `${l.id}|${o.group || ""}`;
            const tKey = multi ? `${gKey}|t:${t}` : `${l.id}|t:${t}`;
            const chain = ancestorsTopDown(l).map(p => ({ sel: `[data-gl-id="${CSS.escape(p.id)}"]`, open: Boolean(p.open) }));
            chain.push({ sel: `[data-gl-id="${CSS.escape(l.id)}"]`, open: Boolean(l.open) });
            if (multi) chain.push({ sel: `[data-gl-vg="${CSS.escape(gKey)}"]`, open: vOpen.has(gKey) });
            chain.push({ sel: `[data-gl-vg="${CSS.escape(tKey)}"]`, open: vOpen.has(tKey) });
            chain.push({ sel: `[data-gl-v="${CSS.escape(fid)}"]`, open: true });
            showDeepest(chain);
            return true;
        }
        return false;
    }

    // Google Earth / klassik Windows tipli qovluq ikonu (açıq / bağlı)
    const FOLDER_SVG = open => open
        ? `<svg class="gl-fsvg" viewBox="0 0 18 16" aria-hidden="true"><path d="M1.5 13.5V3.2h4.6l1.3 1.5h7v2.4" fill="#9fb0c2" stroke="#3f4f61" stroke-linejoin="round"/><path d="M1.5 13.5l2.6-6.4h12.4l-2.6 6.4z" fill="#c9d4df" stroke="#3f4f61" stroke-linejoin="round"/></svg>`
        : `<svg class="gl-fsvg" viewBox="0 0 18 16" aria-hidden="true"><path d="M1.5 3.2h4.6l1.3 1.5h8.9v8.8H1.5z" fill="#a9b8c8" stroke="#3f4f61" stroke-linejoin="round"/><path d="M1.5 6.2h14.8" stroke="#3f4f61" stroke-opacity=".55"/></svg>`;
    function nodeIcon(it) {
        const st = it.style || {};
        if (isLink(it)) {
            const L = st.link;
            return FOLDER_SVG(it.open || Boolean(filterText));
        }
        if (it.kind === "folder") return FOLDER_SVG(it.open || Boolean(filterText));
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
        const faWait = String(shape).startsWith("fa:") && !(document.fonts?.check?.('900 24px "Font Awesome 6 Free"'));
        if (faWait) { try { const c = document.createElement("canvas"); c.width = c.height = 128; c.getContext("2d").putImageData(drawIcon(shape, color), 0, 0); return c.toDataURL("image/png"); } catch (_) { return ""; } }
        if (!ownIconCache.has(key)) {
            try { const c = document.createElement("canvas"); c.width = c.height = 128; c.getContext("2d").putImageData(drawIcon(shape, color), 0, 0); ownIconCache.set(key, c.toDataURL("image/png")); } catch (_) { ownIconCache.set(key, ""); }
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
        const groupBlock = (key, label0, arr, d, inner) => {
            const op = vOpen.has(key) || Boolean(filterText);
            const label = node.style?.alias?.[key.slice(node.id.length + 1)] || label0; // sağ klik → "Adını dəyiş" (yalnız görünən ad)
            const icon = FOLDER_SVG(op);
            return `<div class="gl-node"><div class="gl-row gl-vgrp" data-gl-vg="${esc(key)}" data-gl-vgl="${esc(label0)}" style="padding-left:${6 + d * IND}px">${CARET(op)}${icon}<span class="gl-name">${esc(label)}</span><span class="gl-cnt">${arr.length}</span></div>`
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
        if (groups.size <= 1 && node.style.link.status !== "all") return byType(list, depth, node.id);
        return [...groups.entries()].map(([g, arr]) => groupBlock(`${node.id}|${g}`, g || "Ümumi nöqtə", arr, depth, () => byType(arr, depth + 1, `${node.id}|${g}`))).join("");
    }
    function renderNodes(pid, depth, scope = "mine") {
        const hasField = (bridge()?.fieldProjects?.() || []).length > 0;
        return childrenOf(pid, scope).filter(it => matchesFilter(it) && !(hasField && isLink(it) && linkMissing(it))).map(it => {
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
                    ${link ? `<span class="gl-live-dot" title="Canlı qovluq — sahə bazasından avtomatik gəlir"></span>` : ""}
                    <span class="gl-name">${esc(it.name || "Adsız")}</span>
                    ${it.style?.sys === "muftas" ? (() => { const n = bridge()?.recentMuftaUnseen?.() || 0; return `<button type="button" class="gl-mft-recent ${document.getElementById("mftRecentWin") ? "on" : ""}" data-gl-recent title="${n ? `${n} yeni vurulan mufta — son vurulanlara bax` : "Son vurulan muftalar"}"><i class="fa-regular fa-clock"></i><span class="gl-mft-recent-n" ${n ? "" : "hidden"}>${n}</span></button>`; })() : ""}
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
        if (!hostEl.querySelector("#glHead")) {
            hostEl.innerHTML = `<div id="glHead">
                <button type="button" class="gl-ge-sec ${secClosed.search ? "closed" : ""}" data-gl-sec="search"><span class="gl-ge-tri">▼</span>Axtarış</button>
                <div class="gl-ge-secb" data-gl-secb="search" ${secClosed.search ? "hidden" : ""}>
                <div class="gl-search"><i class="fa-solid fa-magnifying-glass"></i><input id="glFilter" placeholder="Yer, koordinat və ya obyekt axtar…" value="${esc(filterText)}" autocomplete="off" enterkeyhint="search"><button type="button" class="gl-search-x" id="glSearchX" title="Təmizlə" ${filterText ? "" : "hidden"}><i class="fa-solid fa-xmark"></i></button></div>
                <div class="gl-sres" id="glSearchRes" hidden></div>
                </div>
                <button type="button" class="gl-ge-sec ${secClosed.places ? "closed" : ""}" data-gl-sec="places"><span class="gl-ge-tri">▼</span>Yerlər</button>
            </div><div id="glBody" ${secClosed.places ? "hidden" : ""}></div>
            <input type="file" id="glImportFile" accept=".kmz,.kml,.geojson,.json" multiple hidden>`;
            bindHead();
        }
        const tb = (act, icon, title) => `<button type="button" class="gl-hb" data-gl-act="${act}" title="${title}"><i class="fa-solid ${icon}"></i></button>`;
        $("#glBody", hostEl).innerHTML = `
            ${warn}
            <div class="gl-sec">
                <div class="gl-sec-h"><i class="fa-solid fa-earth-americas"></i><span>Mənim Xəritəm</span><small>${mineCount}</small>
                    <span class="gl-sec-act">${edit ? tb("newfolder", "fa-folder-plus", "Yeni qovluq") : ""}${edit && clipboard ? tb("paste", "fa-paste", "Yapışdır (Ctrl+V)") : ""}${tb("exportall", "fa-file-export", "Mənim Xəritəmi KMZ ixrac et")}</span></div>
                <div class="gl-tree" data-gl-root="mine" tabindex="0">${renderNodes(null, 0, "mine") || `<div class="gl-empty">Boşdur</div>`}</div>
            </div>
            <div class="gl-sec">
                <div class="gl-sec-h"><i class="fa-solid fa-clock-rotate-left"></i><span>Müvəqqəti Yerlər</span><small>${tempCount}</small>
                    <span class="gl-sec-act">${edit ? tb("import", "fa-file-import", "KMZ / KML idxal et (bura düşür)") : ""}${hasTemp ? tb("exporttemp", "fa-file-export", "Müvəqqəti Yerləri KMZ ixrac et") : ""}</span></div>
                <div class="gl-tree temp" data-gl-root="temp" tabindex="0">${hasTemp ? renderNodes(null, 0, "temp") : `<div class="gl-empty">${edit ? "KMZ idxal edin (yuxarıdakı <i class='fa-solid fa-file-import'></i>) — fayl bura düşür. Lazım olanı <b>Mənim Xəritəm</b>ə sürüşdürün." : "Boşdur"}</div>`}</div>
            </div>
            <div class="gl-hint">${edit ? "Qovluğa klik — aç/bağla · Sağ klik / uzun bas → menyu · Dartıb at · Ctrl+C / X / V · Del · F2" : "Sağ klik → Xəritədə bax / KMZ ixrac"}</div>`;
        bindTree();
        renderMapTools();
        refreshSelv();
        renderSearch();
    }

    let lastFocusScope = "mine";
    // Google Earth kimi bölmə başlıqları: ▼ Axtarış / ▼ Yerlər (açılıb-bağlanır)
    const secClosed = (() => { try { return JSON.parse(localStorage.getItem("bcg.gislib.secs.v1") || "{}") || {}; } catch (_) { return {}; } })();
    function bindHead() {
        hostEl.querySelectorAll("[data-gl-sec]").forEach(b => b.onclick = () => {
            const k = b.dataset.glSec;
            secClosed[k] = !secClosed[k];
            try { localStorage.setItem("bcg.gislib.secs.v1", JSON.stringify(secClosed)); } catch (_) {}
            b.classList.toggle("closed", secClosed[k]);
            const body = k === "places" ? $("#glBody", hostEl) : hostEl.querySelector(`[data-gl-secb="${k}"]`);
            if (body) body.hidden = secClosed[k];
        });
        const inp = $("#glFilter", hostEl), x = $("#glSearchX", hostEl);
        // QEYD: axtarış qutusu yenidən yaradılmır (planşet klaviaturası / Azərbaycan hərfləri qırılmasın)
        inp?.addEventListener("input", e => {
            filterText = e.target.value.trim();
            if (x) x.hidden = !filterText;
            runSearch(filterText);
            renderTree();
        });
        inp?.addEventListener("keydown", e => {
            if (e.key === "Enter") { e.preventDefault(); runSearch(e.target.value, true); const first = $("#glSearchRes .gl-sr", hostEl); if (first && search.coord) first.click(); }
            if (e.key === "Escape") { e.target.value = ""; filterText = ""; if (x) x.hidden = true; runSearch(""); renderTree(); }
        });
        x?.addEventListener("click", () => { if (inp) inp.value = ""; filterText = ""; x.hidden = true; runSearch(""); try { searchMarker?.remove(); } catch (_) {} renderTree(); inp?.focus(); });
        $("#glSearchRes", hostEl)?.addEventListener("click", e => {
            const b = e.target.closest("[data-gl-sr]");
            if (b) goSearchResult(b.dataset.glSr, Number(b.dataset.i));
        });
        $("#glImportFile", hostEl)?.addEventListener("change", async e => {
            const files = [...(e.target.files || [])];
            e.target.value = "";
            for (const f of files) await importFile(f, null, "temp"); // Google Earth kimi: idxal → Müvəqqəti Yerlər
        });
    }
    function bindTree() {
        hostEl.querySelectorAll("#glBody [data-gl-act]").forEach(b => b.onclick = () => {
            const a = b.dataset.glAct;
            if (a === "import") $("#glImportFile", hostEl)?.click();
            if (a === "newfolder") newFolder(firstSelectedFolder(), "mine");
            if (a === "exportall") exportKmz(null);
            if (a === "exporttemp") exportKmz(childrenOf(null, "temp").map(t => t.id));
            if (a === "paste") paste(firstSelectedFolder(), selScope());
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
            if (e.target.closest("[data-gl-recent]")) { e.stopPropagation(); bridge()?.openRecentMuftas?.(); return; } // 🕒 son vurulan muftalar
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
            else {
                selected = new Set([id]);
                const it = byId.get(id);
                if (it?.kind === "folder") { toggleOpen(id); return; } // Google Earth kimi: qovluğa klik → alt qovluqlar açılır / bağlanır
            }
            renderTree();
            hostEl.querySelector(`[data-gl-root="${rootScope}"]`)?.focus({ preventScroll: true });
        });
        tree.addEventListener("dblclick", e => {
            const vr = e.target.closest("[data-gl-v]");
            if (vr) { openFieldProps(vr.dataset.glV); return; }
            const row = e.target.closest("[data-gl-id]");
            if (!row) return;
            const it = byId.get(row.dataset.glId);
            if (it?.kind === "folder") flyTo(it.id); else flyTo(row.dataset.glId);
        });
        tree.addEventListener("change", e => {
            const cb = e.target.closest("input[data-gl-vis]");
            if (!cb) return;
            const it = byId.get(cb.dataset.glVis);
            if (!it) return;
            // Google Earth kimi: qovluğu yandırıb-söndürəndə bütün alt qovluq/obyektlər də; alt elementi yandıranda üst qovluqlar da yanır
            const changed = [it];
            if (it.kind === "folder") descendants(it.id).forEach(d => changed.push(d));
            if (cb.checked) ancestorsTopDown(it).forEach(a => { if (a.visible === false) changed.push(a); });
            changed.forEach(x => { x.visible = cb.checked; });
            if (changed.length > 1) renderTree();
            refreshMapData();
            syncLinkVis();
            if (canEdit()) persist(changed.map(x => x.id)); else saveCache();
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
            const vgr = e.target.closest("[data-gl-vg]");
            if (vgr) { openVGroupMenu(e.clientX, e.clientY, vgr.dataset.glVg, vgr.dataset.glVgl || ""); return; }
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
        if (sel.some(it => (isLink(it) && it.style.link.type !== "project") || it.style?.sys)) return toast("Bu canlı sistem qovluğudur — silinmir (gizlətmək üçün ☑-i söndürün)", "warning");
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
            persist([], scopeChange, { noUndo: true }); // Mənim Xəritəmdən Müvəqqəti Yerlərə: bazadan silinir, yalnız bu brauzerdə qalır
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
        if (it && edit && !multi && it.kind !== "folder") entries.push(["geo", "fa-bezier-curve", it.kind === "point" ? "Yerini dəyiş (xəritədə sürüşdür)" : "Təpələri redaktə et"]);
        if (edit && (!it || (it.kind === "folder" && !link))) {
            entries.push(["dpoint", "fa-location-dot", "Burada yer nişanı əlavə et"]);
            entries.push(["dline", "fa-route", "Burada xətt çək"]);
            entries.push(["dpoly", "fa-draw-polygon", "Burada poliqon çək"]);
        }
        if (edit && it && it.kind === "folder" && !link) entries.push(["sort", "fa-arrow-down-a-z", "A–Z sırala"]);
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
            if (a === "geo") startEditGeometry(id);
            if (a === "sort") sortFolder(id);
            if (a === "dpoint" || a === "dline" || a === "dpoly") drawStart(a === "dpoint" ? "point" : a === "dline" ? "line" : "polygon", { parentId: it?.kind === "folder" ? it.id : null, scope });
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
    // Canlı qovluğun alt qovluqları (TŞ / "Bitmiş muftalar" / "Mufta 24" …): sağ klik → Adını dəyiş (görünən ad link qovluğunda saxlanır)
    function openVGroupMenu(x, y, key, orig) {
        const node = byId.get(String(key).split("|")[0]);
        const sub = node ? key.slice(node.id.length + 1) : "";
        const cur = node?.style?.alias?.[sub] || orig;
        const ed = Boolean(node) && canEdit();
        const save = v => {
            node.style = { ...(node.style || {}), alias: { ...(node.style?.alias || {}) } };
            if (v && v !== orig) node.style.alias[sub] = v; else delete node.style.alias[sub];
            if (!Object.keys(node.style.alias).length) delete node.style.alias;
            renderTree(); persist([node.id]);
        };
        const list = [
            { icon: "fa-folder-open", label: vOpen.has(key) ? "Bağla" : "Aç", fn: () => { vOpen.has(key) ? vOpen.delete(key) : vOpen.add(key); renderTree(); } },
            "-",
            { icon: "fa-i-cursor", label: "Adını dəyiş", disabled: !ed, fn: () => askText("Adını dəyiş", "Yeni ad", cur, v => save(String(v || "").trim())) },
            ...(node?.style?.alias?.[sub] ? [{ icon: "fa-rotate-left", label: `Standart ada qaytar (${orig})`, disabled: !ed, fn: () => save("") }] : [])
        ];
        openCustomMenu(x, y, list);
    }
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
            { icon: "fa-bezier-curve", label: info.type === "point" ? "Yerini dəyiş (xəritədə sürüşdür)" : "Təpələri redaktə et", disabled: !ed, fn: () => startEditField(vid) },
            ...(info.isMufta ? [{ icon: "fa-diagram-project", label: "Svarka sxemi…", fn: () => B.openSplice(vid) }] : []),
            ...(info.type === "point" && Array.isArray(info.coords) ? [{ icon: "fa-crosshairs", label: "Koordinatı kopyala", fn: () => { navigator.clipboard?.writeText(`${info.coords[1].toFixed(6)}, ${info.coords[0].toFixed(6)}`); toast("📋 Koordinat kopyalandı", "success"); } }] : []),
            ...(info.type === "line" ? [{ icon: "fa-ruler", label: `Uzunluq: ${Math.round(lineLen(info.coords)).toLocaleString("az")} m`, disabled: true }] : []),
            "-",
            { icon: "fa-trash", label: "Sil", danger: true, disabled: !ed, fn: () => confirmBox("Silinsin?", `<b>${esc(info.name)}</b> sahə bazasından silinəcək. Bu geri qaytarılmır.`, "Sil", () => { B.deleteItem(vid); renderTree(); toast("Silindi", "success"); }) }
        ];
        openCustomMenu(x, y, list);
    }
    function openFieldProps(vid, opts = {}) {
        const B = bridge(), info = B?.itemInfo?.(vid);
        if (!info) return;
        const geo = Boolean(opts.geo) && info.canEdit;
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
        const bg = dialog(`${geo ? "Düzəliş et" : "Xüsusiyyətlər"} · ${esc(kindLbl)}`, `
            ${geo ? geoNoteHtml(info.type === "point") : ""}
            <label class="gl-fld"><span>Ad</span><input class="saha-sel" id="glPName" value="${esc(info.name)}" ${ed ? "" : "disabled"}></label>
            <div class="gl-meas">${meta.map(([k, v]) => `<div><span>${k}</span><div>${v}</div></div>`).join("")}</div>
            <div id="glMeasLive">${measureHtml(info.type, info.coords)}</div>
            ${ed ? `<div class="gl-fld"><span>Rəng ${info.customColor ? "" : "<small>(növün standart rəngi)</small>"}</span>${colorPickerHtml(info.customColor || info.color, true)}</div>` : ""}
            <label class="gl-fld"><span>Qeyd</span><textarea class="saha-sel" id="glPDesc" rows="3" style="height:auto;padding:8px" ${ed ? "" : "disabled"}>${esc(info.note)}</textarea></label>
            ${info.isMufta ? `<button type="button" class="gl-tb" id="glPSplice" style="width:100%;justify-content:center"><i class="fa-solid fa-diagram-project"></i> Svarka sxemi</button>` : ""}`,
            ed ? "Yadda saxla" : "Bağla", b => {
                if (!ed) return;
                const patch = { name: b.querySelector("#glPName").value, note: b.querySelector("#glPDesc").value };
                if (colorTouched) patch.color = colorReset ? "" : b.querySelector("#glPColor").value;
                B.updateItem(vid, patch);
                renderTree();
                if (geo && draw && draw.mode === "edit" && draw.fieldId === vid) { drawFinish(); if (draw) return false; return; }
                toast("Yadda saxlanıldı", "success");
            });
        if (geo) { floatDialog(bg); bindGeoCancel(bg, d => d.fieldId === vid); }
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

    // Google Earth tipli rəng qutusu: ağ kvadrat → klik → rəng cədvəli açılır
    const PALETTE = ["#ffffff", "#e5e7eb", "#9ca3af", "#4b5563", "#111827", "#000000",
        "#fee2e2", "#fca5a5", "#ef4444", "#b91c1c", "#7f1d1d", "#f97316",
        "#fef3c7", "#fde047", "#facc15", "#eab308", "#a16207", "#d97706",
        "#dcfce7", "#86efac", "#22c55e", "#15803d", "#14532d", "#84cc16",
        "#cffafe", "#67e8f9", "#06b6d4", "#0e7490", "#38bdf8", "#0284c7",
        "#dbeafe", "#93c5fd", "#3b82f6", "#1d4ed8", "#1e3a8a", "#6366f1",
        "#f3e8ff", "#d8b4fe", "#a855f7", "#7e22ce", "#ec4899", "#be185d"];
    const cbox = (id, val) => `<span class="gl-cbox-w"><button type="button" class="gl-cbox" data-gl-cbox="${id}" title="Rəng seç" style="background:${esc(val)}"></button><input type="hidden" id="${id}" value="${esc(val)}"></span>`;
    function bindCboxes(root, onChange) {
        root.querySelectorAll("[data-gl-cbox]").forEach(btn => btn.onclick = e => {
            e.stopPropagation();
            document.querySelectorAll(".gl-cpop").forEach(x => x.remove());
            const inp = root.querySelector(`#${btn.dataset.glCbox}`);
            const pop = document.createElement("div");
            pop.className = "gl-cpop";
            pop.innerHTML = `<div class="gl-cgrid">${PALETTE.map(c => `<button type="button" data-c="${c}" style="background:${c}" class="${inp.value.toLowerCase() === c ? "on" : ""}" title="${c}"></button>`).join("")}</div>
                <label class="gl-cmore">Digər rəng… <input type="color" value="${esc(inp.value)}"></label>`;
            document.body.appendChild(pop); // pəncərənin içində kəsilməsin
            const r = btn.getBoundingClientRect();
            pop.style.left = `${Math.min(window.innerWidth - 216, r.left)}px`;
            pop.style.top = `${r.bottom + 260 > window.innerHeight ? Math.max(8, r.top - 262) : r.bottom + 4}px`;
            const set = c => { inp.value = c; btn.style.background = c; onChange?.(); };
            pop.addEventListener("click", ev => { const b = ev.target.closest("[data-c]"); ev.stopPropagation(); if (b) { set(b.dataset.c); pop.remove(); } });
            pop.querySelector("input[type=color]").addEventListener("input", ev => set(ev.target.value));
            setTimeout(() => document.addEventListener("click", function off(ev) { if (!pop.contains(ev.target)) { pop.remove(); document.removeEventListener("click", off); } }), 0);
        });
    }
    const spin = (id, val, min, max, step, suffix = "") => `<span class="gl-spin"><input type="number" id="${id}" value="${val}" min="${min}" max="${max}" step="${step}" inputmode="decimal">${suffix ? `<i>${suffix}</i>` : ""}</span>`;
    const numIn = (b, id, def, min, max) => { const v = Number(String(b.querySelector(`#${id}`)?.value ?? def).replace(",", ".")); return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def; };
    // Pəncərəni xəritənin üstündə "üzən" et: arxa fon klikləri xəritəyə keçir (təpələri dartmaq olur), pəncərə sağda
    function geoNoteHtml(isPt) {
        return `<div class="gl-geo-note"><i class="fa-solid fa-bezier-curve"></i><div>${isPt
            ? "Nöqtəni dartın və ya xəritəyə <b>klik</b> edin — ora köçür"
            : "<b>Təpəyə toxun</b> — seçilir (qırmızı) · <b>dart</b> — yerini dəyiş<br><b>Sol klik</b> xəritəyə — seçilmişdən sonra yeni təpə<br><b>Sağ klik</b> — seçilmiş təpəni sil · <b>Ctrl+Z</b> — geri"}
</div></div>`;
    }
    function floatDialog(bg) {
        if (!bg) return;
        bg.classList.add("gl-dlg-float");
        bg.querySelector(".gl-dlg")?.setAttribute("aria-modal", "false");
    }
    // ✏️ Düzəliş et: xüsusiyyətlər + təpə nöqtələri BİRLİKDƏ (bir pəncərə, bir "Yadda saxla")
    function editOwnCombined(id) {
        const it = byId.get(id);
        if (!it || !canEdit() || it.kind === "folder") return;
        try { popup?.remove(); } catch (_) {}
        revealInTree(id);
        startEditGeometry(id);
        openProperties(id, false, { geo: true });
        if (draw) drawRender(); // ölçü pəncərədə dərhal görünsün
    }
    function editFieldCombined(vid) {
        const info = bridge()?.itemInfo?.(vid);
        if (!info || !info.canEdit) return toast("Yalnız admin redaktə edə bilər", "warning");
        try { popup?.remove(); } catch (_) {}
        startEditField(vid);
        openFieldProps(vid, { geo: true });
        if (draw) drawRender(); // ölçü pəncərədə dərhal görünsün
    }
    // Birləşmiş rejimdə pəncərə bağlananda (Ləğv / ✕ / Esc) həndəsə redaktəsi də ləğv olunur
    function bindGeoCancel(bg, isMine) {
        const cancel = () => { if (draw && draw.mode === "edit" && isMine(draw)) drawStop(); };
        bg.querySelectorAll("[data-gl-x]").forEach(b => b.addEventListener("click", cancel));
        bg.addEventListener("keydown", e => { if (e.key === "Escape") cancel(); });
    }
    function openProperties(id, isNew = false, opts = {}) {
        const it = byId.get(id);
        if (!it || !canEdit() || it.kind === "folder") return;
        const st = { ...(it.style || {}) };
        const kind = it.kind, isPt = kind === "point";
        const kindLbl = isPt ? "Yer nişanı" : kind === "line" ? "Xətt" : "Poliqon";
        const op = Math.round((st.opacity ?? 1) * 100);
        const styleTab = isPt
            ? `<div class="gl-ge-grp"><div class="gl-ge-grp-h">İkon</div>
                   <div class="gl-ge-row"><button type="button" class="gl-ic-cur" id="glPIcBtn" title="İkonu dəyiş"><canvas width="128" height="128" id="glPIcCur"></canvas></button>
                   <label>Rəng ${cbox("glPColor", st.color || "#ffffff")}</label><label>Ölçü ${spin("glPScale", st.scale || 1, 0.3, 5, 0.1)}</label><label>Şəffaflıq ${spin("glPOp", op, 0, 100, 5, "%")}</label></div>
                   <div class="gl-icons gl-icons-ge" id="glPIcGrid" hidden>${ICON_CATALOG.map(ic => `<button type="button" class="gl-ic ${(st.icon || "pin") === ic.id && (!ic.color || ic.color === st.color) ? "on" : ""}" data-gl-ic="${esc(ic.id)}" ${ic.color ? `data-gl-iccol="${ic.color}"` : ""} title="${esc(ic.label)}"><canvas width="128" height="128" data-gl-icprev="${esc(ic.id)}" ${ic.color ? `data-fixed="${ic.color}"` : ""}></canvas></button>`).join("")}</div></div>`
            : `<div class="gl-ge-grp"><div class="gl-ge-grp-h">Xətlər</div>
                   <div class="gl-ge-row"><label>Rəng ${cbox("glPColor", st.color || "#ffffff")}</label><label>Qalınlıq ${spin("glPWidth", st.width || 2, 0.5, 12, 0.5)}</label><label>Şəffaflıq ${spin("glPOp", op, 0, 100, 5, "%")}</label></div></div>
               ${kind === "polygon" ? `<div class="gl-ge-grp"><div class="gl-ge-grp-h">Sahə (dolğu)</div>
                   <div class="gl-ge-row"><label>Rəng ${cbox("glPFillC", st.fillColor || st.color || "#ffffff")}</label><label>Şəffaflıq ${spin("glPFill", Math.round((st.fillOpacity ?? 0.25) * 100), 0, 100, 5, "%")}</label></div></div>` : ""}`;
        const geo = Boolean(opts.geo);
        const bg = dialog(`${isNew ? "Yeni" : geo ? "Düzəliş et" : "Xüsusiyyətlər"} · ${kindLbl}`, `
            ${geo ? geoNoteHtml(isPt) : ""}
            <label class="gl-ge-name"><span>Ad:</span><input class="saha-sel" id="glPName" value="${esc(it.name)}"></label>
            <div class="gl-ge-tabs" role="tablist">
                <button type="button" class="${geo ? "" : "on"}" data-gl-tab="desc">Təsvir</button>
                <button type="button" data-gl-tab="style">Stil, Rəng</button>
                <button type="button" class="${geo ? "on" : ""}" data-gl-tab="meas">Ölçü</button>
            </div>
            <div class="gl-ge-pane" data-gl-pane="desc" ${geo ? "hidden" : ""}><textarea class="saha-sel" id="glPDesc" rows="5" style="height:auto;padding:8px;width:100%">${esc(String(it.description || "").replace(/<[^>]+>/g, " "))}</textarea></div>
            <div class="gl-ge-pane" data-gl-pane="style" hidden>${styleTab}</div>
            <div class="gl-ge-pane" data-gl-pane="meas" ${geo ? "" : "hidden"}><div id="glMeasLive">${measureHtml(kind, it.coords) || "<div class='gl-empty'>—</div>"}</div></div>`,
            geo ? "Yadda saxla" : "OK", b => {
                it.name = b.querySelector("#glPName").value.trim() || it.name;
                it.description = b.querySelector("#glPDesc").value.trim();
                st.color = b.querySelector("#glPColor").value;
                st.opacity = numIn(b, "glPOp", 100, 0, 100) / 100;
                if (isPt) st.scale = numIn(b, "glPScale", 1, 0.3, 5);
                else {
                    st.width = numIn(b, "glPWidth", 2, 0.5, 12);
                    if (kind === "polygon") { st.fillOpacity = numIn(b, "glPFill", 25, 0, 100) / 100; st.fillColor = b.querySelector("#glPFillC").value; }
                }
                it.style = st;
                renderTree(); refreshMapData(); persist([id]);
                if (geo && draw && draw.mode === "edit" && draw.editId === id) { drawFinish(); if (draw) return false; }
            });
        if (geo) { floatDialog(bg); bindGeoCancel(bg, d => d.editId === id); }
        const nm = bg.querySelector("#glPName"); setTimeout(() => { nm?.focus(); nm?.select(); }, 30);
        bg.querySelectorAll("[data-gl-tab]").forEach(t => t.onclick = () => {
            bg.querySelectorAll("[data-gl-tab]").forEach(x => x.classList.toggle("on", x === t));
            bg.querySelectorAll("[data-gl-pane]").forEach(p => { p.hidden = p.dataset.glPane !== t.dataset.glTab; });
        });
        bindCopy(bg);
        const colorNow = () => bg.querySelector("#glPColor").value;
        const paintCur = () => { const cv = bg.querySelector("#glPIcCur"); if (cv) cv.getContext("2d").putImageData(drawIcon(st.icon || "pin", colorNow()), 0, 0); };
        const paintIcons = () => bg.querySelectorAll("[data-gl-icprev]").forEach(cv => cv.getContext("2d").putImageData(drawIcon(cv.dataset.glIcprev, cv.dataset.fixed || colorNow()), 0, 0));
        bindCboxes(bg, () => { if (isPt) { paintCur(); paintIcons(); } });
        if (isPt) {
            paintCur(); paintIcons();
            try { document.fonts?.load('900 24px "Font Awesome 6 Free"').then(() => { paintCur(); paintIcons(); }); } catch (_) {}
            bg.querySelector("#glPIcBtn").onclick = () => { const g = bg.querySelector("#glPIcGrid"); g.hidden = !g.hidden; };
            bg.querySelectorAll("[data-gl-ic]").forEach(b => b.onclick = () => {
                st.icon = b.dataset.glIc;
                if (b.dataset.glIccol) { bg.querySelector("#glPColor").value = b.dataset.glIccol; bg.querySelector("[data-gl-cbox=glPColor]").style.background = b.dataset.glIccol; paintIcons(); }
                bg.querySelectorAll("[data-gl-ic]").forEach(x => x.classList.toggle("on", x === b));
                paintCur();
            });
        }
        if (isNew) bg.querySelector('[data-gl-tab="style"]')?.click();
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
        const pd = h.match(/\/paddle\/([a-z]|10|[1-9])\.png/);
        if (pd) return `paddle:${pd[1].toUpperCase()}`;
        if (/\/paddle\//.test(h)) return "paddle-blank";
        if (/pushpin/.test(h)) return "pin";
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

    /* GeoJSON → KML (sonra eyni KML idxalı ilə — üslub, sərhəd yoxlaması, qovluq ağacı eyni qalır) */
    function geojsonToKml(gj) {
        const x = v => String(v ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
        const cs = arr => arr.map(c => `${Number(c[0])},${Number(c[1])}`).join(" ");
        const geom = g => {
            if (!g) return "";
            if (g.type === "Point") return `<Point><coordinates>${cs([g.coordinates])}</coordinates></Point>`;
            if (g.type === "LineString") return `<LineString><coordinates>${cs(g.coordinates)}</coordinates></LineString>`;
            if (g.type === "Polygon") return `<Polygon><outerBoundaryIs><LinearRing><coordinates>${cs(g.coordinates[0] || [])}</coordinates></LinearRing></outerBoundaryIs></Polygon>`;
            if (g.type === "MultiPoint") return `<MultiGeometry>${g.coordinates.map(c => geom({ type: "Point", coordinates: c })).join("")}</MultiGeometry>`;
            if (g.type === "MultiLineString") return `<MultiGeometry>${g.coordinates.map(c => geom({ type: "LineString", coordinates: c })).join("")}</MultiGeometry>`;
            if (g.type === "MultiPolygon") return `<MultiGeometry>${g.coordinates.map(c => geom({ type: "Polygon", coordinates: c })).join("")}</MultiGeometry>`;
            if (g.type === "GeometryCollection") return `<MultiGeometry>${(g.geometries || []).map(geom).join("")}</MultiGeometry>`;
            return "";
        };
        const feats = gj?.type === "FeatureCollection" ? (gj.features || []) : gj?.type === "Feature" ? [gj] : gj?.type ? [{ type: "Feature", geometry: gj, properties: {} }] : [];
        const pm = feats.map(f => {
            const pr = f.properties || {};
            const nm = pr.name ?? pr.Name ?? pr.NAME ?? pr.ad ?? pr.title ?? "";
            const ds = pr.description ?? pr.desc ?? "";
            return `<Placemark><name>${x(nm)}</name>${ds ? `<description>${x(ds)}</description>` : ""}${geom(f.geometry)}</Placemark>`;
        }).join("");
        return `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>${pm}</Document></kml>`;
    }

    // HOME rejimində yuxarı menyudakı "İmport" düyməsi köhnə Status yaddaşına (Digər) yox — MƏNİM XƏRİTƏMƏ yazır
    document.addEventListener("click", e => {
        const b = e.target?.closest?.("#importBtn");
        if (!b || document.body.dataset.workspaceMode !== "admin_home" || !canEdit()) return;
        e.preventDefault(); e.stopImmediatePropagation();
        try { document.getElementById("topActions")?.classList.remove("open"); } catch (_) {}
        const bz = document.querySelector('.ah-tab[data-ahtab="projects"]');
        if (bz && !bz.classList.contains("active")) bz.click();
        let inp = document.getElementById("glHomeImportFile");
        if (!inp) {
            inp = document.createElement("input");
            inp.type = "file"; inp.id = "glHomeImportFile"; inp.accept = ".kmz,.kml,.geojson,.json"; inp.multiple = true; inp.hidden = true;
            inp.addEventListener("change", async () => {
                const files = [...(inp.files || [])]; inp.value = "";
                for (const f of files) await importFile(f, null, "mine");
            });
            document.body.appendChild(inp);
        }
        inp.click();
    }, true);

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
            } else if (/\.(geo)?json$/i.test(file.name)) {
                kmlText = geojsonToKml(JSON.parse(await file.text()));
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
        const rootFolder = { id: uid("glf"), parent_id: parentId || null, kind: "folder", name: file.name.replace(/\.(kmz|kml|geojson|json)$/i, ""), description: "", style: {}, coords: null, visible: true, open: true, sort_order: base, created_by: me(), scope };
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
            const icn = String(st.icon || "pin");
            const href = icn.startsWith("paddle:") ? `http://maps.google.com/mapfiles/kml/paddle/${icn.slice(7)}.png`
                : icn === "pushpin" ? "http://maps.google.com/mapfiles/kml/pushpin/wht-pushpin.png"
                : icn.startsWith("paddle-") ? "http://maps.google.com/mapfiles/kml/paddle/wht-blank.png"
                : (ICON_HREF[icn] || ICON_HREF.pin);
            style = `<Style><IconStyle><color>${kmlHex(st.color || "#facc15")}</color><scale>${Number(st.scale) || 1}</scale><Icon><href>${href}</href></Icon></IconStyle></Style>`;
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

    /* ================================================================
       ✏️ ÇƏKMƏ · HƏNDƏSƏ REDAKTƏSİ · XƏTKEŞ (Google Earth alət zolağı)
       ================================================================ */
    const DRAW_SRC = "gl-draw-src";
    const DL = { fill: "gl-draw-fill", line: "gl-draw-line", rb: "gl-draw-rb", mid: "gl-draw-mid", v: "gl-draw-v" };
    const EMPTY_FC = { type: "FeatureCollection", features: [] };
    let draw = null; // { mode: point|line|polygon|ruler|edit, kind, coords, color, editId, parentId, scope, cursor, drag, hist, done }
    const DRAW_META = {
        point: { t: "Yer nişanı əlavə et", i: "fa-location-dot" },
        line: { t: "Xətt çək", i: "fa-route" },
        polygon: { t: "Poliqon çək", i: "fa-draw-polygon" },
        ruler: { t: "Xətkeş", i: "fa-ruler" },
        edit: { t: "Yerini / təpələri redaktə et", i: "fa-bezier-curve" }
    };
    const isBusy = () => Boolean(draw || ruler);
    const ptInside = p => insideAz("point", p);
    function drawFeat(t, coords, k, extra) { return { type: "Feature", geometry: { type: t, coordinates: coords }, properties: { k, c: draw.color, ...(extra || {}) } }; }
    function drawEnsure(m) {
        if (!m?.getStyle?.()) return false;
        if (!m.getSource(DRAW_SRC)) m.addSource(DRAW_SRC, { type: "geojson", data: EMPTY_FC });
        const add = l => { if (!m.getLayer(l.id)) m.addLayer(l); };
        add({ id: DL.fill, type: "fill", source: DRAW_SRC, filter: ["==", ["get", "k"], "poly"], paint: { "fill-color": ["get", "c"], "fill-opacity": 0.2 } });
        add({ id: DL.line, type: "line", source: DRAW_SRC, filter: ["==", ["get", "k"], "path"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "c"], "line-width": 3 } });
        add({ id: DL.rb, type: "line", source: DRAW_SRC, filter: ["==", ["get", "k"], "rb"], paint: { "line-color": ["get", "c"], "line-width": 2, "line-dasharray": [2, 2] } });
        add({ id: DL.mid, type: "circle", source: DRAW_SRC, filter: ["==", ["get", "k"], "m"], paint: { "circle-radius": 3.5, "circle-color": "#ffffff", "circle-opacity": 0.6, "circle-stroke-color": ["get", "c"], "circle-stroke-width": 1 } });
        add({ id: DL.v, type: "circle", source: DRAW_SRC, filter: ["==", ["get", "k"], "v"], paint: { "circle-radius": ["case", ["==", ["get", "act"], true], 7.5, 5], "circle-color": ["case", ["==", ["get", "act"], true], "#ef4444", "#ffffff"], "circle-stroke-color": ["case", ["==", ["get", "act"], true], "#ffffff", "#ef4444"], "circle-stroke-width": ["case", ["==", ["get", "act"], true], 2.5, 2] } }); // təpələr ağ, SEÇİLMİŞ təpə qırmızı
        Object.values(DL).forEach(id => { try { m.moveLayer(id); } catch (_) {} });
        return true;
    }
    let drawRaf = 0;
    const drawRenderSoon = () => { if (!drawRaf) drawRaf = requestAnimationFrame(() => { drawRaf = 0; drawRender(); }); };
    function drawRender() {
        const m = window.map;
        if (!m || !draw || !drawEnsure(m)) return;
        const P = draw.coords, k = draw.kind, f = [];
        const closed = k === "polygon" && P.length >= 3;
        if (closed) f.push(drawFeat("Polygon", [[...P, P[0]]], "poly"));
        if (k !== "point" && P.length >= 2) f.push(drawFeat("LineString", closed ? [...P, P[0]] : P, "path"));
        if (draw.cursor && !draw.done && draw.mode !== "edit" && k !== "point" && P.length && !draw.drag) {
            const ai = actMode() && Number.isInteger(draw.act) ? Math.max(0, Math.min(P.length - 1, draw.act)) : P.length - 1;
            const rb = [P[ai], draw.cursor]; // rezin xətt seçilmiş təpədən çıxır
            if (ai < P.length - 1) rb.push(P[ai + 1]);
            else if (k === "polygon" && P.length >= 2) rb.push(P[0]);
            f.push(drawFeat("LineString", rb, "rb"));
        }
        if (k !== "point" && !draw.drag && P.length <= 150) {
            const segs = P.length - 1 + (closed ? 1 : 0);
            for (let i = 0; i < segs; i++) { const a = P[i], b = P[(i + 1) % P.length]; f.push(drawFeat("Point", [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], "m", { i })); }
        }
        if (Number.isInteger(draw.act)) draw.act = Math.max(0, Math.min(P.length - 1, draw.act));
        if (draw.mode !== "point") P.forEach((p, i) => f.push(drawFeat("Point", p, "v", { i, act: actMode() && i === draw.act })));
        m.getSource(DRAW_SRC)?.setData({ type: "FeatureCollection", features: f });
        drawHud();
    }
    function drawBindMap(m) {
        if (m.__glDrawBound) return;
        m.__glDrawBound = true;
        m.on("click", e => {
            if (!draw || draw.drag || Date.now() - (draw.dragEndAt || 0) < 350) return;
            drawClick(e);
        });
        m.on("dblclick", e => {
            if (!draw) return;
            e.preventDefault();
            if (draw.mode !== "edit" && draw.kind !== "point" && !draw.done) drawFinish();
        });
        m.on("mousemove", e => {
            if (!draw) return;
            drawCross(e.point);
            if (draw.drag) { drawDragTo(e.lngLat); return; }
            if (draw.mode !== "edit" && !draw.done) { draw.cursor = [e.lngLat.lng, e.lngLat.lat]; drawRenderSoon(); }
        });
        const start = type => e => drawStartDrag(e, type);
        m.on("mousedown", DL.v, start("v"));
        m.on("mousedown", DL.mid, start("m"));
        m.on("touchstart", DL.v, start("v"));
        m.on("touchstart", DL.mid, start("m"));
        m.on("touchmove", e => { if (draw?.drag) { e.preventDefault(); drawDragTo(e.lngLat); } });
        m.on("mouseup", () => drawEndDrag());
        m.on("touchend", () => drawEndDrag());
        m.on("contextmenu", DL.v, e => {
            if (!draw || actMode()) return; // redaktə / yeni xətt-poliqonda aşağıdakı DOM dinləyicisi işləyir
            e.preventDefault();
            drawRemoveVertex(Number(e.features?.[0]?.properties?.i));
        });
        // Redaktə: SAĞ klik — təpənin üstündə: o təpə silinir; xəritənin istənilən yerində: SEÇİLMİŞ (qırmızı) təpə silinir.
        // MapLibre-nin contextmenu hadisəsi sağ düymə ilə zoom jesti səbəbindən gəlmirdi — birbaşa DOM-da tuturuq.
        const box = m.getCanvasContainer();
        let rDown = null;
        box.addEventListener("mousedown", e => { if (e.button === 2) rDown = [e.clientX, e.clientY]; }, true);
        box.addEventListener("contextmenu", e => {
            if (!actMode() || !draw.coords.length) return;
            e.preventDefault();
            e.stopImmediatePropagation(); // app.js sağ-klik menyusu / sidebar jesti işə düşməsin
            if (rDown && Math.hypot(e.clientX - rDown[0], e.clientY - rDown[1]) > 4) { rDown = null; return; } // sağ düymə ilə zoom edilib
            rDown = null;
            const r = box.getBoundingClientRect(), pt = [e.clientX - r.left, e.clientY - r.top];
            const hit = m.queryRenderedFeatures(pt, { layers: [DL.v].filter(l => m.getLayer(l)) })[0];
            if (hit) drawRemoveVertex(Number(hit.properties.i));
            else if (Number.isInteger(draw.act)) drawRemoveVertex(draw.act);
        }, true);
        m.on("mouseenter", DL.v, () => { if (draw) m.getCanvas().style.cursor = "move"; });
        m.on("mouseenter", DL.mid, () => { if (draw) m.getCanvas().style.cursor = "copy"; });
        const back = () => { if (draw) m.getCanvas().style.cursor = draw.mode === "edit" ? "" : "crosshair"; };
        m.on("mouseleave", DL.v, back);
        m.on("mouseleave", DL.mid, back);
        m.on("styledata", () => { if (draw) setTimeout(drawRender, 0); });
    }
    // Çəkmə zamanı kursorun yerində "+" nişangah — təpə məhz bu nöqtəyə düşür
    function drawCross(pt) {
        let el = document.getElementById("glCross");
        const show = draw && draw.mode !== "edit" && draw.mode !== "point" && !draw.done;
        if (!show) { el?.remove(); return; }
        const r = window.map.getCanvas().getBoundingClientRect();
        if (!el) { el = document.createElement("div"); el.id = "glCross"; el.className = "gl-cross"; document.body.appendChild(el); }
        el.style.left = `${r.left + pt.x}px`; el.style.top = `${r.top + pt.y}px`;
    }
    const snapshot = () => draw.coords.map(p => [...p]);
    function pushHist() { draw.hist.push(snapshot()); if (draw.hist.length > 60) draw.hist.shift(); }
    // Ekran məsafəsi ilə ən yaxın təpə / seqment
    function nearestVertex(pt) {
        const m = window.map; let best = -1, bd = Infinity;
        draw.coords.forEach((c, i) => { const q = m.project(c), d = Math.hypot(q.x - pt.x, q.y - pt.y); if (d < bd) { bd = d; best = i; } });
        return { i: best, d: bd };
    }
    function nearestSegment(pt) {
        const m = window.map, P = draw.coords, closed = draw.kind === "polygon";
        let best = -1, bd = Infinity;
        const n = P.length - 1 + (closed && P.length >= 3 ? 1 : 0);
        for (let i = 0; i < n; i++) {
            const a = m.project(P[i]), b = m.project(P[(i + 1) % P.length]);
            const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy || 1;
            const t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / L));
            const d = Math.hypot(a.x + t * dx - pt.x, a.y + t * dy - pt.y);
            if (d < bd) { bd = d; best = i; }
        }
        return { i: best, d: bd };
    }
    // Seçilmiş (qırmızı) təpə rejimi: redaktə + YENİ xətt/poliqon çəkmə (Xətkeş yox)
    const actMode = () => Boolean(draw && draw.kind !== "point" && (draw.mode === "edit" || draw.mode === "line" || draw.mode === "polygon"));
    function drawClick(e) {
        const m = window.map, p = [e.lngLat.lng, e.lngLat.lat];
        if (draw.mode === "edit" && draw.kind !== "point" && draw.vmode) {
            if (draw.vmode === "del") { // "−": toxunduğun yerə ən yaxın təpə silinir (ardıcıl toxunaraq silə-silə get)
                const v = nearestVertex(e.point);
                if (v.i >= 0 && v.d < 40) drawRemoveVertex(v.i);
                return;
            }
            if (!ptInside(p)) return toast("⛔ Azərbaycan sərhədindən kənara nöqtə qoyulmur", "warning");
            pushHist();
            const sg = nearestSegment(e.point), P = draw.coords;
            const v0 = m.project(P[0]), vN = m.project(P[P.length - 1]);
            if (draw.kind === "line" && (Math.hypot(vN.x - e.point.x, vN.y - e.point.y) < sg.d || sg.d > 30)) {
                // xəttin sonuna (və ya əvvəlinə) uzat
                if (Math.hypot(v0.x - e.point.x, v0.y - e.point.y) < Math.hypot(vN.x - e.point.x, vN.y - e.point.y)) P.unshift(p); else P.push(p);
            } else P.splice(sg.i + 1, 0, p); // "+": ən yaxın seqmentin içinə yeni təpə
            drawRender();
            return;
        }
        // Redaktə: SOL klik — seçilmiş (qırmızı) təpədən SONRA yeni təpə; nöqtədə isə nöqtə ora köçür
        if (draw.mode === "edit") {
            if (m.queryRenderedFeatures(e.point, { layers: [DL.v, DL.mid].filter(l => m.getLayer(l)) }).length) return;
            if (!ptInside(p)) return toast("⛔ Azərbaycan sərhədindən kənara nöqtə qoyulmur", "warning");
            pushHist();
            if (draw.kind === "point") { draw.coords = [p]; drawRender(); return; }
            const at = Number.isInteger(draw.act) ? draw.act : draw.coords.length - 1;
            draw.coords.splice(at + 1, 0, p);
            draw.act = at + 1;
            drawRender();
            return;
        }
        if (draw.done) return;
        const hit = m.queryRenderedFeatures(e.point, { layers: [DL.v] })[0];
        if (hit) { // ilk təpəyə klik → poliqonu bağla; son təpəyə klik → bitir
            const i = Number(hit.properties.i), n = draw.coords.length;
            if ((draw.kind === "polygon" && i === 0 && n >= 3) || (draw.kind === "line" && i === n - 1 && n >= 2)) drawFinish();
            return;
        }
        if (!ptInside(p)) return toast("⛔ Azərbaycan sərhədindən kənara nöqtə qoyulmur", "warning");
        if (draw.mode === "point") {
            draw.coords = [p];
            draw.marker?.setLngLat(p);
            if (draw.marker && !draw.marker._map) draw.marker.addTo(m);
            drawHud();
            return;
        }
        if (actMode()) { // YENİ xətt/poliqon: SOL klik — seçilmiş (qırmızı) təpədən SONRA yeni təpə
            const at = !draw.coords.length ? -1 : Number.isInteger(draw.act) ? Math.min(draw.act, draw.coords.length - 1) : draw.coords.length - 1;
            const ref = draw.coords[at];
            if (ref) { const a = m.project(ref), b = m.project(p); if (Math.hypot(a.x - b.x, a.y - b.y) < 5) return; }
            pushHist();
            draw.coords.splice(at + 1, 0, p);
            draw.act = at + 1;
            drawRender();
            return;
        }
        const last = draw.coords[draw.coords.length - 1];
        if (last) { const a = m.project(last), b = m.project(p); if (Math.hypot(a.x - b.x, a.y - b.y) < 5) return; }
        pushHist();
        draw.coords.push(p);
        drawRender();
    }
    function drawStartDrag(e, type) {
        if (!draw) return;
        const f = e.features?.[0];
        if (!f) return;
        e.preventDefault();
        let i = Number(f.properties.i);
        if (draw.vmode === "del" && type === "v") { drawRemoveVertex(i); draw.dragEndAt = Date.now(); return; } // "−": toxunulan təpə silinir
        pushHist();
        if (type === "m") {
            const P = draw.coords, a = P[i], b = P[(i + 1) % P.length];
            P.splice(i + 1, 0, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
            i += 1;
        }
        if (actMode()) draw.act = i; // toxunulan təpə seçilir (qırmızı)
        draw.drag = { i, orig: [...draw.coords[i]] };
        try { window.map.dragPan.disable(); } catch (_) {}
        drawRender();
    }
    function drawDragTo(ll) {
        if (!draw?.drag) return;
        draw.coords[draw.drag.i] = [ll.lng, ll.lat];
        drawRenderSoon();
    }
    function drawEndDrag() {
        if (!draw?.drag) return;
        const { i, orig } = draw.drag;
        if (!ptInside(draw.coords[i])) { draw.coords[i] = orig; toast("⛔ Sərhəddən kənara sürüşdürmək olmaz — əvvəlki yerə qaytarıldı", "warning"); }
        draw.drag = null;
        draw.dragEndAt = Date.now();
        try { window.map.dragPan.enable(); } catch (_) {}
        drawRender();
    }
    function drawRemoveVertex(i) {
        if (!draw || !Number.isInteger(i)) return;
        const min = draw.kind === "polygon" ? 3 : draw.kind === "line" ? 2 : 1;
        if (draw.coords.length <= min && (draw.mode === "edit" || draw.done)) return toast(`Ən azı ${min} təpə qalmalıdır`, "warning");
        pushHist();
        draw.coords.splice(i, 1);
        if (Number.isInteger(draw.act) && draw.act >= i) draw.act = Math.max(0, draw.act - 1); // silinəndən əvvəlki təpə seçilir
        drawRender();
    }
    function drawUndo() {
        if (!draw) return;
        if (draw.hist.length) draw.coords = draw.hist.pop();
        else if (draw.mode !== "edit") draw.coords.pop();
        draw.done = draw.mode === "ruler" ? false : draw.done;
        drawRender();
    }
    function drawKey(e) {
        if (!draw || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.target.isContentEditable) return;
        const k = e.key;
        if (k === "Escape") { e.preventDefault(); e.stopPropagation(); drawStop(); }
        else if (k === "Enter") { e.preventDefault(); e.stopPropagation(); drawFinish(); }
        else if (k === "Backspace" || k === "Delete" || ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "z")) { e.preventDefault(); e.stopPropagation(); drawUndo(); }
    }
    function drawStart(mode, opts = {}) {
        const m = window.map;
        if (!m) return;
        if (mode !== "ruler" && !canEdit()) return toast("Xəritəyə yalnız admin çəkə bilər (Xətkeş hamı üçün açıqdır)", "warning");
        if (!mapActive) return toast("Əvvəlcə HOME → Baza tabını açın", "warning");
        drawStop(true);
        rulerStop();
        closeMenu();
        try { popup?.remove(); } catch (_) {}
        let parentId = opts.parentId ?? null, scope = opts.scope || "mine";
        if (mode !== "ruler" && mode !== "edit" && opts.parentId === undefined) {
            parentId = firstSelectedFolder();
            scope = selScope();
        }
        if (parentId && isLink(byId.get(parentId))) parentId = byId.get(parentId).parent_id || null;
        if (parentId && byId.get(parentId)) scope = scopeOf(byId.get(parentId));
        const kind = mode === "ruler" ? "line" : mode === "edit" ? opts.kind : mode;
        draw = {
            mode, kind, coords: (opts.coords || []).map(p => [...p]), editId: opts.id || null, fieldId: opts.fieldId || null, parentId, scope,
            color: opts.color || (mode === "ruler" ? "#f59e0b" : kind === "point" ? "#facc15" : "#ffffff"),
            cursor: null, drag: null, hist: [], done: false
        };
        if ((mode === "edit" || mode === "line" || mode === "polygon") && kind !== "point") draw.act = Math.max(0, draw.coords.length - 1); // seçilmiş (qırmızı) təpə
        window.__bcgGlBusy = true;
        try { m.doubleClickZoom.disable(); } catch (_) {}
        m.getCanvas().style.cursor = mode === "edit" ? "" : "crosshair";
        if (mode !== "edit") document.body.classList.add("gl-drawing");
        drawEnsure(m);
        drawBindMap(m);
        document.addEventListener("keydown", drawKey, true);
        window.addEventListener("resize", drawHud);
        if (mode === "edit") refreshMapData(); // orijinal obyekt redaktə zamanı gizlənir
        if (mode === "point") {
            // Google Earth kimi: nişan dərhal ekranın ortasında çıxır → sürüşdür → ad yaz → OK
            const c = m.getCenter(), p0 = [c.lng, c.lat];
            if (ptInside(p0)) draw.coords = [p0];
            const el = document.createElement("div");
            el.className = "gl-place-pin gl-pin-sel"; // Google Earth kimi sarı seçim çərçivəsi
            el.innerHTML = `<img alt="" src="${ownPointIcon({ icon: "pin", color: "#ffffff" })}" style="width:40px;height:40px;display:block">`;
            draw.marker = new maplibregl.Marker({ element: el, anchor: "bottom", draggable: true });
            if (draw.coords.length) draw.marker.setLngLat(draw.coords[0]).addTo(m);
            draw.marker.on("dragend", () => {
                if (!draw) return;
                const ll = draw.marker.getLngLat(), p = [ll.lng, ll.lat];
                if (!ptInside(p)) { toast("⛔ Azərbaycan sərhədindən kənara qoyulmur", "warning"); if (draw.coords[0]) draw.marker.setLngLat(draw.coords[0]); return; }
                draw.coords = [p]; drawHud();
            });
        }
        renderTree();
        drawRender();
        if (mode === "point") setTimeout(() => { const i = document.getElementById("glHudName"); i?.focus(); i?.select(); }, 60);
        if (mode === "edit" && draw.coords.length) {
            if (draw.coords.length === 1) m.easeTo({ center: draw.coords[0], zoom: Math.max(m.getZoom(), 16), duration: 500 });
            else { const b = new maplibregl.LngLatBounds(); draw.coords.forEach(p => b.extend(p)); m.fitBounds(b, { padding: 120, maxZoom: 18, duration: 500 }); }
        }
    }
    function drawStop(silent) {
        if (!draw) return;
        const m = window.map;
        try { draw.marker?.remove(); } catch (_) {}
        draw = null;
        window.__bcgGlBusy = false;
        try { m?.getSource(DRAW_SRC)?.setData(EMPTY_FC); } catch (_) {}
        try { m?.doubleClickZoom.enable(); m?.dragPan.enable(); } catch (_) {}
        if (m) m.getCanvas().style.cursor = "";
        document.removeEventListener("keydown", drawKey, true);
        window.removeEventListener("resize", drawHud);
        document.getElementById("glDrawHud")?.remove();
        document.getElementById("glCross")?.remove();
        document.body.classList.remove("gl-drawing");
        if (!silent) document.querySelector("#glDlg.gl-dlg-float")?.remove();
        if (!silent) { refreshMapData(); renderTree(); } else renderMapTools();
    }
    const DEF_NAME = { point: "Adsız yer nişanı", line: "Adsız xətt", polygon: "Adsız poliqon" };
    function drawFinish() {
        if (!draw) return;
        const d = draw, P = d.coords;
        if (d.mode === "ruler") {
            if (P.length < 2) return toast("Ölçmək üçün xəritədə ən azı 2 nöqtəyə klikləyin", "info");
            d.done = true; d.cursor = null; drawRender(); return;
        }
        const min = d.kind === "polygon" ? 3 : d.kind === "line" ? 2 : 1;
        if (P.length < min) return toast(d.kind === "polygon" ? "Poliqon üçün ən azı 3 nöqtə lazımdır" : d.kind === "line" ? "Xətt üçün ən azı 2 nöqtə lazımdır" : "Xəritəyə klikləyin", "warning");
        const coords = d.kind === "point" ? P[0] : P.map(p => [+p[0].toFixed(7), +p[1].toFixed(7)]);
        if (!insideAz(d.kind, coords)) return toast("⛔ Obyekt Azərbaycan sərhədindən kənara çıxır", "warning");
        if (d.mode === "edit" && d.fieldId) {
            const fid = d.fieldId;
            drawStop(true);
            const ok = bridge()?.updateItem?.(fid, { coords });
            refreshMapData(); renderTree();
            toast(ok ? "✅ Sahə obyektinin yeri yadda saxlanıldı" : "Yadda saxlanmadı (icazə yoxdur)", ok ? "success" : "warning");
            return;
        }
        if (d.mode === "edit") {
            const it = byId.get(d.editId);
            drawStop(true);
            if (it) { it.coords = coords; persist([it.id]); }
            refreshMapData(); renderTree();
            toast("✅ Həndəsə yadda saxlanıldı", "success");
            return;
        }
        const typed = d.mode === "point" ? (document.getElementById("glHudName")?.value || "").trim() : "";
        const hudEl = document.getElementById("glDrawHud");
        const hv = (id, def, lo, hi) => { const v = Number(String(hudEl?.querySelector(`#${id}`)?.value ?? def).replace(",", ".")); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def; };
        const pmDesc = d.mode === "point" ? (hudEl?.querySelector("#glHudDesc")?.value || "").trim() : "";
        const pmScale = d.mode === "point" ? hv("glHudScale", 1, 0.3, 5) : 1;
        const pmOp = d.mode === "point" ? hv("glHudOp", 100, 0, 100) / 100 : 1;
        const style = d.kind === "point" ? { icon: d.icon || "pin", color: d.icColor || "#ffffff", scale: pmScale, opacity: pmOp }
            : d.kind === "line" ? { color: d.color, width: 2, opacity: 1 } : { color: d.color, width: 2, opacity: 1, fillOpacity: 0.25 };
        const it = { id: uid("glo"), parent_id: d.parentId || null, kind: d.kind, name: typed || DEF_NAME[d.kind], description: pmDesc, style, coords, visible: true, open: false, sort_order: nextSort(d.parentId || null, d.scope), created_by: me(), scope: d.scope };
        items.push(it); rebuildIndex();
        if (it.parent_id && byId.get(it.parent_id)) byId.get(it.parent_id).open = true;
        selected = new Set([it.id]);
        drawStop(true);
        refreshMapData(); renderTree();
        persist([it.id, ...(it.parent_id ? [it.parent_id] : [])]);
        if (it.kind === "point") toast(`📍 "${it.name}" əlavə olundu`, "success");
        else openProperties(it.id, true); // xətt / poliqon: Google Earth kimi "Yeni" pəncərəsi
    }
    function rulerToLine() {
        if (!draw || draw.mode !== "ruler" || draw.coords.length < 2) return;
        if (!canEdit()) return toast("Yalnız admin yadda saxlaya bilər", "warning");
        const P = draw.coords;
        draw.mode = "line"; draw.kind = "line"; draw.color = "#ef4444"; draw.done = false;
        draw.parentId = firstSelectedFolder();
        draw.scope = selScope();
        if (draw.parentId && isLink(byId.get(draw.parentId))) draw.parentId = byId.get(draw.parentId).parent_id || null;
        if (draw.parentId && byId.get(draw.parentId)) draw.scope = scopeOf(byId.get(draw.parentId));
        draw.coords = P;
        drawFinish();
    }
    function startEditGeometry(id) {
        const it = byId.get(id);
        if (!it || it.kind === "folder" || !Array.isArray(it.coords)) return;
        if (!canEdit()) return toast("Yalnız admin redaktə edə bilər", "warning");
        if (it.visible === false) { it.visible = true; }
        drawStart("edit", { id, kind: it.kind, coords: it.kind === "point" ? [it.coords] : it.coords, color: it.style?.color || (it.kind === "point" ? "#facc15" : "#38bdf8") });
    }
    // Nişan əlavə edərkən Google Earth tipli ikon cədvəli (HUD-un içində açılır)
    function toggleHudIcons(h) {
        let g = h.querySelector(".gl-hud-icons");
        if (g) { g.remove(); return; }
        g = document.createElement("div");
        g.className = "gl-icons-ge gl-hud-icons";
        g.innerHTML = ICON_CATALOG.map(ic => `<button type="button" class="gl-ic" data-i="${esc(ic.id)}" data-c="${ic.color || ""}" title="${esc(ic.label)}"><img alt="" src="${ownPointIcon({ icon: ic.id, color: ic.color || draw?.icColor || "#ffffff" })}"></button>`).join("");
        h.appendChild(g);
        g.addEventListener("click", e => {
            const b = e.target.closest("[data-i]");
            if (!b || !draw) return;
            draw.icon = b.dataset.i;
            if (b.dataset.c) draw.icColor = b.dataset.c;
            const src = ownPointIcon({ icon: draw.icon, color: draw.icColor || "#ffffff" });
            const im = h.querySelector("#glHudIcBtn img"); if (im) im.src = src;
            const pin = draw.marker?.getElement(); if (pin) pin.innerHTML = `<img alt="" src="${src}" style="width:40px;height:40px;display:block">`;
            g.remove();
        });
    }
    function startEditField(vid) {
        const B = bridge(), info = B?.itemInfo?.(vid);
        if (!info || !Array.isArray(info.coords)) return;
        if (!info.canEdit) return toast("Yalnız admin redaktə edə bilər", "warning");
        drawStart("edit", { fieldId: vid, kind: info.type, coords: info.type === "point" ? [info.coords] : info.coords, color: info.type === "point" ? "#f59e0b" : (info.color || "#f59e0b") });
    }
    // Xəritənin SOL kənarında (paneldən sağda) şaquli alət zolağı: Nişan · Xətt · Poliqon
    // Nişan / Xətt / Poliqon — xəritənin sağdakı köməkçi alət sütununda (Zoom və s. ilə eyni sütun)
    function renderMapTools() {
        document.getElementById("glMapTools")?.remove(); // köhnə ayrıca zolaq
        const host = document.querySelector(".toolbar .toolbar-main");
        let grp = document.getElementById("glToolGroup");
        const show = mapActive && hostEl && hostEl.isConnected && host;
        if (!show) { grp?.remove(); return; }
        if (!grp) {
            grp = document.createElement("div");
            grp.id = "glToolGroup";
            grp.className = "tool-group gl-tool-group";
            host.appendChild(grp);
            grp.addEventListener("click", e => {
                const b = e.target.closest("[data-gl-draw]");
                if (!b) return;
                e.stopPropagation();
                const mode = b.dataset.glDraw;
                if (mode === "ruler") { if (ruler) rulerStop(); else rulerStart(); return; }
                if (draw && draw.mode === mode) drawStop(); else drawStart(mode);
            });
        }
        const B = (mode, ic, t) => `<button type="button" class="tool ${draw?.mode === mode ? "on" : ""}" data-gl-draw="${mode}" title="${t}" aria-label="${t}"><i class="fa-solid ${ic}"></i></button>`;
        grp.innerHTML = (canEdit() ? B("point", "fa-location-dot", "Nişan əlavə et") + B("line", "fa-route", "Xətt çək") + B("polygon", "fa-draw-polygon", "Poliqon çək") : "")
            ; // Xətkeş: Status-un ölçmə aləti (alət sütununda, HOME üçün ayrı yaddaşla)
    }
    function drawerRect() {
        const dr = document.getElementById("adminHomeDrawer");
        if (!dr || dr.classList.contains("collapsed") || getComputedStyle(dr).display === "none") return null;
        const r = dr.getBoundingClientRect();
        return r.width ? r : null;
    }
    function placeMapTools() {}
    function hudMeasure() {
        const d = draw, P = d.coords;
        if (d.kind === "point" && d.mode === "point") return ""; // en/uzunluq aşağıdakı xanalarda
        if (d.kind === "point") return P.length ? `${P[0][1].toFixed(6)}, ${P[0][0].toFixed(6)}` : "Xəritəyə klikləyin";
        const live = d.cursor && !d.done && d.mode !== "edit" && !d.drag ? [...P, d.cursor] : P;
        if (d.kind === "polygon") {
            const ring = live.length >= 3 ? [...live, live[0]] : live;
            return `Perimetr <b>${fmtM(lineLen(ring))}</b>${live.length >= 3 ? ` · Sahə <b>${fmtA(ringArea(live))}</b>` : ""}`;
        }
        const segs = live.length >= 2 ? `${live.length - 1} seqment` : "";
        return `Uzunluq <b>${fmtM(lineLen(live))}</b>${segs ? ` <small>· ${segs}</small>` : ""}`;
    }
    function drawHud() {
        let h = document.getElementById("glDrawHud");
        if (!draw) { h?.remove(); return; }
        if (!h) {
            h = document.createElement("div");
            h.id = "glDrawHud";
            h.className = "gl-hud";
            document.body.appendChild(h);
            // Başlıqdan (gl-hud-top) tutub istənilən yerə DARTMAQ olur — ekranda sabit qalmır
            h.addEventListener("pointerdown", e => {
                const top = e.target.closest(".gl-hud-top");
                if (!top || e.button !== 0 || e.target.closest("button, input, select, textarea")) return;
                e.preventDefault();
                const r = h.getBoundingClientRect(), sx = e.clientX, sy = e.clientY;
                const mv = ev => {
                    const nl = Math.max(4, Math.min(innerWidth - r.width - 4, r.left + ev.clientX - sx));
                    const nt = Math.max(4, Math.min(innerHeight - 40, r.top + ev.clientY - sy));
                    h.dataset.moved = "1";
                    h.style.transform = "none";
                    h.style.left = `${nl}px`; h.style.top = `${nt}px`;
                };
                const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); };
                addEventListener("pointermove", mv); addEventListener("pointerup", up);
            });
            h.addEventListener("click", e => {
                const b = e.target.closest("[data-gl-hud]");
                if (!b || b.disabled) return;
                const a = b.dataset.glHud;
                const fd = document.querySelector("#glDlg.gl-dlg-float");
                if (fd && (a === "finish" || a === "cancel")) { fd.querySelector(a === "finish" ? "[data-gl-ok]" : "[data-gl-x]")?.click(); return; }
                if (a === "undo") drawUndo();
                if (a === "finish") drawFinish();
                if (a === "cancel") drawStop();
                if (a === "clear") { draw.coords = []; draw.hist = []; draw.done = false; drawRender(); }
                if (a === "save") rulerToLine();
                if (a === "kind") { draw.kind = draw.kind === "line" ? "polygon" : "line"; drawRender(); }
                if (a === "vadd" || a === "vdel") {
                    const v = a === "vadd" ? "add" : "del";
                    draw.vmode = draw.vmode === v ? null : v;
                    window.map.getCanvas().style.cursor = draw.vmode ? (draw.vmode === "del" ? "not-allowed" : "copy") : "";
                    drawRender();
                }
            });
        }
        const d = draw, n = d.coords.length, M = DRAW_META[d.mode];
        const key = `${d.mode}|${d.kind}|${n}|${d.done}|${d.hist.length > 0}|${d.vmode || ""}`;
        if (h.dataset.key !== key) {
            h.dataset.key = key;
            const B = (a, ic, lbl, dis, cls = "") => `<button type="button" class="gl-hud-btn ${cls}" data-gl-hud="${a}" ${dis ? "disabled" : ""}><i class="fa-solid ${ic}"></i><span>${lbl}</span></button>`;
            let btns = "", hint = "";
            if (d.mode === "point") {
                hint = "Sarı nişanı dartıb istədiyiniz yerə aparın (və ya xəritəyə klikləyin) · ad yazın · OK";
                btns = `<div class="gl-pm-grid">
                        <label>Ad:</label><div class="gl-pm-name"><input class="gl-hud-name" id="glHudName" value="${esc(DEF_NAME.point)}" placeholder="Ad" autocomplete="off"><button type="button" class="gl-hud-icbtn" id="glHudIcBtn" title="İkon seç (Google Earth cədvəli)"><img alt="" src="${ownPointIcon({ icon: d.icon || "pin", color: d.icColor || "#ffffff" })}"></button></div>
                        <label>En (lat):</label><input class="gl-pm-ll" id="glHudLat" inputmode="decimal" autocomplete="off">
                        <label>Uzunluq (lng):</label><input class="gl-pm-ll" id="glHudLng" inputmode="decimal" autocomplete="off">
                    </div>
                    <div class="gl-ge-tabs gl-pm-tabs"><button type="button" class="on" data-pm-tab="desc">Təsvir</button><button type="button" data-pm-tab="style">Stil, Rəng</button></div>
                    <div class="gl-ge-pane gl-pm-pane" data-pm-pane="desc"><textarea id="glHudDesc" rows="3" placeholder="Qeyd / təsvir…"></textarea></div>
                    <div class="gl-ge-pane gl-pm-pane" data-pm-pane="style" hidden><div class="gl-ge-row"><label>Rəng ${cbox("glHudColor", d.icColor || "#ffffff")}</label><label>Ölçü ${spin("glHudScale", 1, 0.3, 5, 0.1)}</label><label>Şəffaflıq ${spin("glHudOp", 100, 0, 100, 5, "%")}</label></div></div>` + `<div class="gl-pm-btns">${B("finish", "fa-check", "OK", !n, "primary")}${B("cancel", "fa-xmark", "Ləğv")}</div>`;
            }
            else if (d.mode === "edit") {
                hint = d.kind === "point" ? "Ağ dairəni dartıb yeni yerə aparın · Enter — saxla · Esc — ləğv" : "Ağ təpələri dartın · ara nöqtəni dartıb yeni təpə yaradın · təpəyə sağ klik — sil · Ctrl+Z — geri";
                if (d.kind !== "point") {
                    hint = d.vmode === "del" ? "− rejimi: silmək istədiyiniz təpəyə toxunun (ardıcıl toxunaraq silə-silə gedin)"
                        : d.vmode === "add" ? "+ rejimi: xəttin üzərinə və ya sonuna toxunun — yeni təpə əlavə olunur"
                        : hint;
                    btns = B("vadd", "fa-plus", "Təpə", false, d.vmode === "add" ? "on" : "") + B("vdel", "fa-minus", "Təpə", false, d.vmode === "del" ? "on" : "");
                } else btns = "";
                btns += B("undo", "fa-rotate-left", "Geri", !d.hist.length) + B("finish", "fa-check", "Yadda saxla", false, "primary") + B("cancel", "fa-xmark", "Ləğv");
            } else if (d.mode === "ruler") {
                hint = d.done ? "Təpələri dartıb düzəldə bilərsiniz" : "Klik — nöqtə · 2× klik / Enter — bitir · Backspace — geri · Esc — bağla";
                btns = B("kind", d.kind === "line" ? "fa-draw-polygon" : "fa-route", d.kind === "line" ? "Sahə ölç" : "Məsafə ölç") + B("undo", "fa-rotate-left", "Geri", !n) + B("clear", "fa-eraser", "Təmizlə", !n)
                    + (canEdit() && d.kind === "line" ? B("save", "fa-floppy-disk", "Xətt kimi saxla", n < 2) : "") + B("cancel", "fa-xmark", "Bağla");
            } else {
                hint = "Sol klik — seçilmiş (qırmızı) təpədən sonra yeni təpə · təpəyə toxun — seç · Sağ klik — seçilmişi sil · 2× klik / Enter — bitir · Ctrl+Z — geri · Esc — ləğv";
                btns = B("undo", "fa-rotate-left", "Geri", !n) + B("finish", "fa-check", "Bitir", n < (d.kind === "polygon" ? 3 : 2), "primary") + B("cancel", "fa-xmark", "Ləğv");
            }
            const where = (d.mode === "point" || d.mode === "line" || d.mode === "polygon") ? `<span class="gl-hud-where"><i class="fa-regular fa-folder"></i> ${esc(d.parentId ? byId.get(d.parentId)?.name || "" : d.scope === "temp" ? "Müvəqqəti Yerlər" : "Mənim Xəritəm")}</span>` : "";
            const prevName = h.querySelector("#glHudName")?.value;
            h.classList.toggle("gl-hud-pm", d.mode === "point"); // nişan pəncərəsi: dar sütun (340px), sağda
            h.innerHTML = `<div class="gl-hud-top" title="Tutub dartın — pəncərəni yerini dəyişin"><i class="fa-solid fa-grip-vertical gl-hud-grip"></i><i class="fa-solid ${M.i}"></i><b>${M.t}</b>${where}</div>
                <div class="gl-hud-m" id="glHudMeas"></div>
                <div class="gl-hud-row">${btns}</div>
                <div class="gl-hud-hint">${hint}</div>`;
            h.querySelector("#glHudIcBtn")?.addEventListener("click", () => toggleHudIcons(h));
            h.querySelectorAll("[data-pm-tab]").forEach(t => t.onclick = () => {
                h.querySelectorAll("[data-pm-tab]").forEach(x => x.classList.toggle("on", x === t));
                h.querySelectorAll("[data-pm-pane]").forEach(p => { p.hidden = p.dataset.pmPane !== t.dataset.pmTab; });
            });
            bindCboxes(h, () => {
                if (!draw) return;
                draw.icColor = h.querySelector("#glHudColor")?.value || draw.icColor;
                const src = ownPointIcon({ icon: draw.icon || "pin", color: draw.icColor || "#ffffff" });
                const im = h.querySelector("#glHudIcBtn img"); if (im) im.src = src;
                const pin = draw.marker?.getElement(); if (pin) pin.innerHTML = `<img alt="" src="${src}" style="width:40px;height:40px;display:block">`;
            });
            // en/uzunluq əl ilə yazılanda nişan ora köçür
            const applyLL = () => {
                if (!draw) return;
                const num = v => parseFloat(String(v).replace(",", ".").replace(/[^0-9.\-]/g, ""));
                const lat = num(h.querySelector("#glHudLat")?.value), lng = num(h.querySelector("#glHudLng")?.value);
                if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
                const p = [lng, lat];
                if (!ptInside(p)) { toast("⛔ Koordinat Azərbaycan sərhədindən kənardadır", "warning"); return; }
                const wasEmpty = !draw.coords.length;
                draw.coords = [p];
                if (wasEmpty) { h.dataset.key = ""; } // OK düyməsini aktivləşdirmək üçün
                draw.marker?.setLngLat(p);
                if (draw.marker && !draw.marker._map) draw.marker.addTo(window.map);
                window.map?.easeTo({ center: p, duration: 400 });
                drawHud(); // xanalar yenidən yaradılmır (yazı itməsin)
            };
            ["#glHudLat", "#glHudLng"].forEach(q => { const el = h.querySelector(q); el?.addEventListener("change", applyLL); el?.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); applyLL(); } }); });
            const ni = h.querySelector("#glHudName");
            if (ni) {
                if (prevName != null) ni.value = prevName;
                ni.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); drawFinish(); } if (e.key === "Escape") { e.preventDefault(); drawStop(); } });
            }
        }
        const mEl = h.querySelector("#glHudMeas");
        if (mEl) { mEl.innerHTML = hudMeasure(); mEl.hidden = !mEl.innerHTML; }
        const gm = document.getElementById("glMeasLive"); // "Düzəliş et" pəncərəsində ölçü — təpələr dəyişdikcə CANLI
        if (gm && d.mode === "edit" && d.coords.length) { const k = d.kind === "point" ? "point" : d.kind; gm.innerHTML = measureHtml(k, k === "point" ? d.coords[0] : d.coords) || ""; }
        // Nişan: en / uzunluq xanaları (Google Earth kimi) — fokusda deyilsə yenilə
        const la = h.querySelector("#glHudLat"), lo = h.querySelector("#glHudLng");
        if (la && lo && d.coords[0]) {
            if (document.activeElement !== la) la.value = `${d.coords[0][1].toFixed(6)}°`;
            if (document.activeElement !== lo) lo.value = `${d.coords[0][0].toFixed(6)}°`;
        }
        if (h.dataset.moved === "1") return; // istifadəçi dartıb yerləşdirib — toxunma
        // Yer: xəritənin görünən hissəsinin yuxarı-ortası (sol panel və üst tablarla üst-üstə düşmür); nişan pəncərəsi — sağ sütunda
        const mapEl = document.getElementById("map");
        const mr = mapEl?.getBoundingClientRect();
        if (!mr) return;
        const dr = document.getElementById("adminHomeDrawer");
        const drR = drawerRect();
        const top = document.querySelector(".admin-home-top")?.getBoundingClientRect();
        const left = Math.max(mr.left, drR ? drR.right : mr.left) + 12;
        const tb = document.querySelector(".toolbar")?.getBoundingClientRect();
        const right = (tb && tb.width ? tb.left : mr.right - 56) - 10; // sağdakı alət sütunu ilə üst-üstə düşməsin
        h.style.maxWidth = `${Math.max(240, right - left)}px`;
        h.style.left = h.classList.contains("gl-hud-pm") && innerWidth > 640 ? `${right - h.offsetWidth / 2}px` : `${(left + right) / 2}px`;
        h.style.top = `${Math.max(mr.top, top ? top.bottom : mr.top) + 10}px`;
    }

    /* ================================================================
       🔎 AXTARIŞ: yer adı (OpenStreetMap) · koordinat · öz obyektlər
       ================================================================ */
    let search = { q: "", coord: null, own: [], places: [], loading: false, err: "" };
    let searchMarker = null, searchTimer = 0, searchSeq = 0;
    function parseCoord(q) {
        const s = String(q || "").trim().replace(/[°′″'"NnEeŞşBbSsWw]/g, " ");
        const m = s.match(/^(-?\d{1,3}(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:[.,]\d+)?)$/);
        if (!m) return null;
        let a = parseFloat(m[1].replace(",", ".")), b = parseFloat(m[2].replace(",", "."));
        if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
        // Azərbaycan üçün: enlik 38–42, uzunluq 44–51 — tərs yazılıbsa düzəlt
        if (a > 43 && a < 52 && b > 37 && b < 43) [a, b] = [b, a];
        if (Math.abs(a) > 90 || Math.abs(b) > 180) return null;
        return [b, a]; // [lng, lat]
    }
    function ownMatches(q) {
        const ql = q.toLowerCase(), out = [];
        items.forEach(it => {
            if (it.kind === "folder" || !Array.isArray(it.coords)) return;
            if (String(it.name || "").toLowerCase().includes(ql)) out.push({ kind: "own", id: it.id, name: it.name, sub: it.kind === "line" ? "Xətt" : it.kind === "polygon" ? "Poliqon" : "Yer nişanı", icon: nodeIcon(it) });
        });
        items.filter(isLink).forEach(l => linkItems(l).forEach(o => {
            if (out.length > 40) return;
            if (String(o.name || "").toLowerCase().includes(ql) || String(o.typeLabel || "").toLowerCase() === ql) out.push({ kind: "field", id: o.id, name: o.name, sub: `${o.typeLabel || ""} · ${l.name}`, icon: fieldKindIcon(o) });
        }));
        const seen = new Set();
        return out.filter(o => !seen.has(o.id) && seen.add(o.id)).slice(0, 8);
    }
    function runSearch(q, now) {
        q = String(q || "").trim();
        clearTimeout(searchTimer);
        search = { q, coord: null, own: [], places: [], loading: false, err: "" };
        if (!q) { renderSearch(); return; }
        search.coord = parseCoord(q);
        if (!search.coord) search.own = q.length >= 2 ? ownMatches(q) : [];
        if (!search.coord && q.length >= 3) {
            search.loading = true;
            const seq = ++searchSeq;
            searchTimer = setTimeout(async () => {
                try {
                    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=7&countrycodes=az&accept-language=az&q=${encodeURIComponent(q)}`;
                    const r = await fetch(url, { headers: { Accept: "application/json" } });
                    const js = r.ok ? await r.json() : [];
                    if (seq !== searchSeq) return;
                    search.places = (Array.isArray(js) ? js : []).map(p => ({ kind: "place", name: p.name || String(p.display_name || "").split(",")[0], sub: String(p.display_name || "").split(",").slice(1, 4).join(",").trim(), coords: [+p.lon, +p.lat], bbox: p.boundingbox ? p.boundingbox.map(Number) : null, type: p.type || "" }))
                        .filter(p => ptInside(p.coords));
                } catch (_) { if (seq === searchSeq) search.err = "Yer axtarışı alınmadı (internet?)"; }
                if (seq !== searchSeq) return;
                search.loading = false;
                renderSearch();
            }, now ? 0 : 650); // OSM qaydası: saniyədə 1 sorğudan çox yox
        }
        renderSearch();
    }
    function renderSearch() {
        const box = hostEl && $("#glSearchRes", hostEl);
        if (!box) return;
        const s = search;
        if (!s.q) { box.innerHTML = ""; box.hidden = true; return; }
        const row = (attr, icon, name, sub) => `<button type="button" class="gl-sr" ${attr}><span class="gl-sr-ic">${icon}</span><span class="gl-sr-t"><b>${esc(name)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span></button>`;
        let html = "";
        if (s.coord) {
            const ok = ptInside(s.coord);
            html += `<div class="gl-sr-h">Koordinat</div>` + (ok ? row(`data-gl-sr="coord"`, `<i class="fa-solid fa-crosshairs"></i>`, `${s.coord[1].toFixed(6)}, ${s.coord[0].toFixed(6)}`, "Bu nöqtəyə uç") : `<div class="gl-sr-empty">⛔ Koordinat Azərbaycan sərhədindən kənardadır</div>`);
        }
        if (s.own.length) html += `<div class="gl-sr-h">Mənim obyektlərim</div>` + s.own.map((o, i) => row(`data-gl-sr="own" data-i="${i}"`, o.icon, o.name, o.sub)).join("");
        if (!s.coord && s.q.length >= 3) {
            html += `<div class="gl-sr-h">Yerlər <small>OpenStreetMap</small></div>`;
            html += s.loading ? `<div class="gl-sr-empty"><i class="fa-solid fa-spinner fa-spin"></i> Axtarılır…</div>`
                : s.err ? `<div class="gl-sr-empty">${esc(s.err)}</div>`
                : s.places.length ? s.places.map((p, i) => row(`data-gl-sr="place" data-i="${i}"`, `<i class="fa-solid fa-location-dot" style="color:#d93025"></i>`, p.name, p.sub)).join("")
                : `<div class="gl-sr-empty">Tapılmadı</div>`;
        }
        if (!html) html = `<div class="gl-sr-empty">Ən azı 3 hərf yazın və ya koordinat daxil edin (40.4093, 49.8671)</div>`;
        box.hidden = false;
        box.innerHTML = html;
    }
    function goSearchResult(kind, i) {
        const m = window.map;
        if (!m) return;
        if (kind === "own") {
            const o = search.own[i];
            if (!o) return;
            if (o.kind === "own") { revealInTree(o.id); flyTo(o.id); } else bridge()?.openItem(o.id);
            return;
        }
        const p = kind === "coord" ? { name: `${search.coord[1].toFixed(6)}, ${search.coord[0].toFixed(6)}`, sub: "Koordinat", coords: search.coord } : search.places[i];
        if (!p) return;
        if (p.bbox && p.type !== "house" && Math.abs(p.bbox[1] - p.bbox[0]) > 0.002) m.fitBounds([[p.bbox[2], p.bbox[0]], [p.bbox[3], p.bbox[1]]], { padding: 80, maxZoom: 16, duration: 700 });
        else m.flyTo({ center: p.coords, zoom: Math.max(m.getZoom(), 16), duration: 700 });
        placeSearchMarker(p);
    }
    function placeSearchMarker(p) {
        const m = window.map;
        try { searchMarker?.remove(); } catch (_) {}
        const el = document.createElement("div");
        el.className = "gl-search-pin";
        el.innerHTML = `<svg viewBox="0 0 24 34" width="26" height="36"><path d="M12 33s11-11.6 11-20A11 11 0 0 0 1 13c0 8.4 11 20 11 20z" fill="#d93025" stroke="#fff" stroke-width="1.6"/><circle cx="12" cy="12.5" r="4.2" fill="#fff"/></svg>`;
        searchMarker = new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat(p.coords).addTo(m);
        const pop = new maplibregl.Popup({ offset: 30, closeButton: true, className: "mft-pop gl-pop", maxWidth: "280px" })
            .setHTML(`<div class="mft-pop-body"><div class="mft-pop-head"><b>${esc(p.name)}</b></div>${p.sub ? `<div class="mft-pop-row muted">${esc(p.sub)}</div>` : ""}
                <div class="mft-pop-row" style="font-variant-numeric:tabular-nums">${p.coords[1].toFixed(6)}, ${p.coords[0].toFixed(6)}</div>
                ${canEdit() ? `<button type="button" class="mft-pop-btn" data-gl-savepin><i class="fa-solid fa-thumbtack"></i> Yerlərimə əlavə et</button>` : ""}
                <button type="button" class="mft-pop-btn" data-gl-clrpin><i class="fa-solid fa-xmark"></i> Nişanı götür</button></div>`);
        searchMarker.setPopup(pop);
        searchMarker.togglePopup();
        setTimeout(() => {
            const pe = pop.getElement();
            pe?.querySelector("[data-gl-savepin]")?.addEventListener("click", () => {
                const scope = selScope(), pid = firstSelectedFolder();
                const it = { id: uid("glo"), parent_id: pid && !isLink(byId.get(pid)) ? pid : null, kind: "point", name: p.name, description: p.sub || "", style: { icon: "pin", color: "#ef4444", scale: 1 }, coords: p.coords, visible: true, open: false, sort_order: 0, created_by: me(), scope };
                it.sort_order = nextSort(it.parent_id, scope);
                items.push(it); rebuildIndex();
                selected = new Set([it.id]);
                try { searchMarker.remove(); } catch (_) {}
                refreshMapData(); renderTree(); persist([it.id]);
                toast(`📌 "${p.name}" ${scope === "temp" ? "Müvəqqəti Yerlərə" : "Mənim Xəritəmə"} əlavə olundu`, "success");
            });
            pe?.querySelector("[data-gl-clrpin]")?.addEventListener("click", () => { try { searchMarker.remove(); } catch (_) {} });
        }, 0);
    }
    function sortFolder(id) {
        const kidsL = childrenOf(id, id ? scopeOf(byId.get(id)) : "mine");
        const sorted = [...kidsL].sort((a, b) => (a.kind === "folder") === (b.kind === "folder") ? String(a.name).localeCompare(String(b.name), "az", { numeric: true }) : a.kind === "folder" ? -1 : 1);
        sorted.forEach((x, i) => { x.sort_order = i + 1; });
        renderTree();
        persist(sorted.map(x => x.id));
        toast("🔤 A–Z sıralandı", "success");
    }

    /* ================================================================
       📏 XƏTKEŞ (ÖLÇMƏ ALƏTİ) — yalnız HOME → Baza, müstəqil, müvəqqəti
       4 rejim: Düz xətt (azimut) · Marşrut · Sahə · Dairə
       Canlı lastik xətt, seqment etiketləri, "Ümumi" etiketi, snap, təpə sürüşdürmə
       ================================================================ */
    const RL_KEY = "bcg.glruler.style.v1";
    const RL_SRC = "gl-ruler-src";
    const RL = { fill: "gl-ruler-fill", line: "gl-ruler-line", dash: "gl-ruler-dash", rb: "gl-ruler-rb", v: "gl-ruler-v", snap: "gl-ruler-snap" };
    const RL_COLORS = ["#facc15", "#38bdf8", "#22c55e", "#ef4444", "#f97316", "#a855f7", "#ffffff"];
    const RL_MODES = [["line", "Düz xətt", "fa-slash"], ["path", "Marşrut", "fa-route"], ["area", "Sahə", "fa-draw-polygon"], ["circle", "Dairə", "fa-circle-notch"]];
    let ruler = null; // { mode, pts, cursor, snap, done, drag, dragEndAt, unit, hist }
    let rlMarkers = [];
    let rlCursorMk = null;
    function rlStyle() {
        let s = {};
        try { s = JSON.parse(localStorage.getItem(RL_KEY) || "{}") || {}; } catch (_) {}
        return { color: s.color || "#facc15", width: s.width || 3.5, dash: Boolean(s.dash), fill: Number.isFinite(s.fill) ? s.fill : 0.2, unit: s.unit === "km" ? "km" : "m", mode: s.mode || "path" };
    }
    function rlSaveStyle(patch) {
        const s = { ...rlStyle(), ...patch };
        try { localStorage.setItem(RL_KEY, JSON.stringify(s)); } catch (_) {}
        return s;
    }
    const grp3 = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
    function rlLen(m) {
        if (ruler?.unit === "km") return `${(m / 1000).toFixed(m < 10000 ? 3 : 2)} km`;
        return m >= 1000 ? `${grp3(m)} m (${(m / 1000).toFixed(2)} km)` : `${m < 10 ? m.toFixed(1) : grp3(m)} m`;
    }
    const rlShort = m => (ruler?.unit === "km" ? `${(m / 1000).toFixed(m < 10000 ? 3 : 2)} km` : m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${m < 10 ? m.toFixed(1) : grp3(m)} m`);
    function rlArea(a) {
        if (a >= 1e6) return `${(a / 1e6).toFixed(3)} km²`;
        if (a >= 1e4) return `${(a / 1e4).toFixed(2)} ha (${grp3(a)} m²)`;
        return `${grp3(a)} m²`;
    }
    function bearing(a, b) {
        const r = x => x * Math.PI / 180;
        const y = Math.sin(r(b[0] - a[0])) * Math.cos(r(b[1]));
        const x = Math.cos(r(a[1])) * Math.sin(r(b[1])) - Math.sin(r(a[1])) * Math.cos(r(b[1])) * Math.cos(r(b[0] - a[0]));
        return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
    }
    function circlePoly(c, rM, n = 72) {
        const out = [], R = 6371008.8, lat = c[1] * Math.PI / 180;
        for (let i = 0; i <= n; i++) {
            const t = (i / n) * Math.PI * 2;
            out.push([c[0] + (rM * Math.sin(t)) / (R * Math.cos(lat)) * 180 / Math.PI, c[1] + (rM * Math.cos(t)) / R * 180 / Math.PI]);
        }
        return out;
    }
    function rlEnsure(m) {
        if (!m?.getStyle?.()) return false;
        if (!m.getSource(RL_SRC)) m.addSource(RL_SRC, { type: "geojson", data: EMPTY_FC });
        const add = l => { if (!m.getLayer(l.id)) m.addLayer(l); };
        add({ id: RL.fill, type: "fill", source: RL_SRC, filter: ["==", ["get", "k"], "poly"], paint: { "fill-color": ["get", "c"], "fill-opacity": ["get", "fo"] } });
        add({ id: RL.line, type: "line", source: RL_SRC, filter: ["all", ["==", ["get", "k"], "path"], ["!=", ["get", "dash"], true]], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "c"], "line-width": ["get", "w"] } });
        add({ id: RL.dash, type: "line", source: RL_SRC, filter: ["all", ["==", ["get", "k"], "path"], ["==", ["get", "dash"], true]], paint: { "line-color": ["get", "c"], "line-width": ["get", "w"], "line-dasharray": [2.2, 1.6] } });
        add({ id: RL.rb, type: "line", source: RL_SRC, filter: ["==", ["get", "k"], "rb"], paint: { "line-color": ["get", "c"], "line-width": 2, "line-opacity": 0.85, "line-dasharray": [1.5, 1.5] } });
        add({ id: RL.v, type: "circle", source: RL_SRC, filter: ["==", ["get", "k"], "v"], paint: { "circle-radius": 4.5, "circle-color": "#ffffff", "circle-stroke-color": ["get", "c"], "circle-stroke-width": 2.5 } });
        add({ id: RL.snap, type: "circle", source: RL_SRC, filter: ["==", ["get", "k"], "snap"], paint: { "circle-radius": 9, "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": "#22c55e", "circle-stroke-width": 2.5 } });
        Object.values(RL).forEach(id => { try { m.moveLayer(id); } catch (_) {} });
        return true;
    }
    function rlMk(i, cls, html, ll, anchor = "center", offset = [0, 0]) {
        let mk = rlMarkers[i];
        if (!mk) {
            const el = document.createElement("div");
            mk = new maplibregl.Marker({ element: el, anchor, offset });
            rlMarkers[i] = mk;
            mk.addTo(window.map);
        }
        const el = mk.getElement();
        if (el.dataset.cls !== cls) { el.classList.remove(...String(el.dataset.cls || "").split(" ").filter(Boolean)); el.classList.add("gl-rl", ...cls.split(" ")); el.dataset.cls = cls; }
        if (el.innerHTML !== html) el.innerHTML = html;
        mk.setLngLat(ll);
        return mk;
    }
    function rlClearMarkers(from = 0) {
        rlMarkers.slice(from).forEach(mk => { try { mk.remove(); } catch (_) {} });
        rlMarkers = rlMarkers.slice(0, from);
    }
    let rlRaf = 0;
    const rlRenderSoon = () => { if (!rlRaf) rlRaf = requestAnimationFrame(() => { rlRaf = 0; rlRender(); }); };
    function rlStats() {
        const r = ruler, P = r.pts;
        const live = !r.done && r.cursor && !r.drag ? [...P, r.cursor] : P;
        if (r.mode === "circle") {
            const c = P[0], e = P[1] || (!r.done ? r.cursor : null);
            const rad = c && e ? hav(c, e) : 0;
            return { live, rad, center: c, edge: e, txt: c && e ? `Radius <b>${rlLen(rad)}</b> · Çevrə <b>${rlShort(2 * Math.PI * rad)}</b> · Sahə <b>${rlArea(Math.PI * rad * rad)}</b>` : "Mərkəzə klikləyin, sonra radiusu seçin" };
        }
        if (r.mode === "area") {
            const ring = live.length >= 3 ? [...live, live[0]] : live;
            const per = lineLen(ring), ar = live.length >= 3 ? ringArea(live) : 0;
            return { live, per, ar, txt: live.length >= 3 ? `Sahə <b>${rlArea(ar)}</b> · Perimetr <b>${rlLen(per)}</b>` : `Perimetr <b>${rlLen(per)}</b> <small>· sahə üçün ən azı 3 nöqtə</small>` };
        }
        const tot = lineLen(live);
        const az = live.length >= 2 ? bearing(live[live.length - 2], live[live.length - 1]) : null;
        if (r.mode === "line") return { live, tot, az, txt: live.length >= 2 ? `Məsafə <b>${rlLen(tot)}</b> · Azimut <b>${az.toFixed(1)}°</b>` : "Başlanğıc nöqtəyə klikləyin" };
        return { live, tot, az, txt: live.length >= 2 ? `Ümumi <b>${rlLen(tot)}</b> <small>· ${live.length - 1} seqment</small>` : "Nöqtələrə ardıcıl klikləyin · 2× klik / Enter — bitir" };
    }
    function rlRender() {
        const m = window.map;
        if (!m || !ruler || !rlEnsure(m)) return;
        const r = ruler, st = rlStyle(), P = r.pts, f = [];
        const F = (t, c, k, ex) => ({ type: "Feature", geometry: { type: t, coordinates: c }, properties: { k, c: st.color, w: st.width, dash: st.dash, fo: st.fill, ...(ex || {}) } });
        const S = rlStats();
        let labels = [];
        if (r.mode === "circle") {
            if (S.center && S.edge && S.rad > 0) {
                const poly = circlePoly(S.center, S.rad);
                f.push(F("Polygon", [poly], "poly"), F("LineString", poly, "path"), F("LineString", [S.center, S.edge], "rb"));
                labels.push(["seg", rlShort(S.rad), [(S.center[0] + S.edge[0]) / 2, (S.center[1] + S.edge[1]) / 2]]);
                labels.push(["tot", `R: ${rlShort(S.rad)} · S: ${rlArea(Math.PI * S.rad * S.rad).split(" (")[0]}`, S.edge, "left"]);
            }
            P.forEach((p, i) => f.push(F("Point", p, "v", { i })));
        } else {
            const closed = r.mode === "area";
            if (closed && S.live.length >= 3) f.push(F("Polygon", [[...S.live, S.live[0]]], "poly"));
            if (P.length >= 2) f.push(F("LineString", closed && r.done && P.length >= 3 ? [...P, P[0]] : P, "path"));
            if (!r.done && r.cursor && P.length && !r.drag) {
                const rb = [P[P.length - 1], r.cursor];
                if (closed && P.length >= 2) rb.push(P[0]);
                f.push(F("LineString", rb, "rb"));
            }
            P.forEach((p, i) => f.push(F("Point", p, "v", { i })));
            // A–B aralıq məsafələr: hər seqmentin ortasında
            const segPts = closed && r.done && P.length >= 3 ? [...P, P[0]] : P;
            for (let i = 1; i < segPts.length; i++) {
                const a = segPts[i - 1], b = segPts[i];
                labels.push(["seg", rlShort(hav(a, b)), [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]]);
            }
            if (P.length >= 2 && r.mode !== "area") {
                const last = P[P.length - 1], tot = lineLen(P);
                const totTxt = r.mode === "line" ? `${rlShort(tot)} · ${bearing(P[P.length - 2], last).toFixed(1)}°` : `Ümumi: ${rlLen(tot)}`;
                labels.push(["tot", totTxt, last, "left"]);
            }
            if (r.mode === "area" && P.length >= 3) {
                const c = P.reduce((s, p) => [s[0] + p[0] / P.length, s[1] + p[1] / P.length], [0, 0]);
                labels.push(["tot area", `${rlArea(ringArea(P)).split(" (")[0]}`, c]);
            }
        }
        if (r.snap) f.push(F("Point", r.snap, "snap"));
        m.getSource(RL_SRC)?.setData({ type: "FeatureCollection", features: f });
        // DOM etiketləri (kiçik, oxunaqlı)
        labels.forEach(([cls, txt, ll, side], i) => rlMk(i, cls, esc(txt), ll, side === "left" ? "left" : "center", side === "left" ? [12, 0] : [0, 0]));
        rlClearMarkers(labels.length);
        // kursor yanında cari aralıq məsafə
        const showCur = r.cursor && !r.done && !r.drag && P.length && r.mode !== "circle";
        if (showCur) {
            const last = P[P.length - 1], d = hav(last, r.cursor);
            const txt = r.mode === "line" ? `${rlShort(d)} · ${bearing(last, r.cursor).toFixed(1)}°` : rlShort(d);
            if (!rlCursorMk) { const el = document.createElement("div"); el.classList.add("gl-rl", "cur"); rlCursorMk = new maplibregl.Marker({ element: el, anchor: "left", offset: [16, 14] }).setLngLat(r.cursor).addTo(m); }
            rlCursorMk.getElement().textContent = txt;
            rlCursorMk.setLngLat(r.cursor);
        } else if (rlCursorMk) { try { rlCursorMk.remove(); } catch (_) {} rlCursorMk = null; }
        rlPanel(S);
    }
    function rlSnapAt(pt) {
        const m = window.map;
        try {
            const layers = (m.getStyle().layers || []).filter(l => (/^saha-/.test(l.id) || l.id === LYR.pts) && (l.type === "symbol" || l.type === "circle") && !/lbl|label|cluster|ring/.test(l.id)).map(l => l.id);
            const fs = m.queryRenderedFeatures([[pt.x - 12, pt.y - 12], [pt.x + 12, pt.y + 12]], { layers });
            let best = null, bd = Infinity;
            fs.forEach(f => {
                if (f.geometry?.type !== "Point") return;
                const q = m.project(f.geometry.coordinates), d = Math.hypot(q.x - pt.x, q.y - pt.y);
                if (d < bd) { bd = d; best = f.geometry.coordinates; }
            });
            return best ? [best[0], best[1]] : null;
        } catch (_) { return null; }
    }
    function rlBind(m) {
        if (m.__glRulerBound) return;
        m.__glRulerBound = true;
        m.on("mousemove", e => {
            if (!ruler) return;
            const snap = ruler.drag || ruler.done ? null : rlSnapAt(e.point);
            ruler.snap = snap;
            const p = snap || [e.lngLat.lng, e.lngLat.lat];
            if (ruler.drag) { ruler.pts[ruler.drag.i] = rlSnapAt(e.point) || p; rlRenderSoon(); return; }
            ruler.cursor = p;
            rlRenderSoon();
        });
        m.on("click", e => {
            if (!ruler || ruler.drag || Date.now() - (ruler.dragEndAt || 0) < 300) return;
            const p = rlSnapAt(e.point) || [e.lngLat.lng, e.lngLat.lat];
            if (!ptInside(p)) return toast("⛔ Azərbaycan sərhədindən kənarda ölçülmür", "warning");
            const r = ruler;
            const hit = m.queryRenderedFeatures(e.point, { layers: [RL.v] })[0];
            if (hit && !r.done) { // son nöqtəyə / (sahədə) ilk nöqtəyə klik → bitir
                const i = Number(hit.properties.i);
                if ((r.mode === "path" && i === r.pts.length - 1 && r.pts.length >= 2) || (r.mode === "area" && i === 0 && r.pts.length >= 3)) { rlFinish(); return; }
            }
            r.hist.push(r.pts.map(x => [...x]));
            if (r.mode === "line") { if (r.done || r.pts.length >= 2) { r.pts = [p]; r.done = false; } else { r.pts.push(p); if (r.pts.length === 2) r.done = true; } }
            else if (r.mode === "circle") { if (r.done || !r.pts.length) { r.pts = [p]; r.done = false; } else { r.pts = [r.pts[0], p]; r.done = true; } }
            else {
                if (r.done) { r.pts = [p]; r.done = false; }
                else {
                    const last = r.pts[r.pts.length - 1];
                    if (last) { const a = m.project(last), b = m.project(p); if (Math.hypot(a.x - b.x, a.y - b.y) < 5) return; }
                    r.pts.push(p);
                }
            }
            rlRender();
        });
        m.on("dblclick", e => { if (!ruler) return; e.preventDefault(); if (ruler.mode === "path" || ruler.mode === "area") rlFinish(); });
        m.on("contextmenu", e => { if (!ruler) return; e.preventDefault(); rlUndo(); });
        const start = e => {
            if (!ruler) return;
            const f = e.features?.[0];
            if (!f) return;
            e.preventDefault();
            ruler.hist.push(ruler.pts.map(x => [...x]));
            ruler.drag = { i: Number(f.properties.i) };
            try { m.dragPan.disable(); } catch (_) {}
        };
        m.on("mousedown", RL.v, start);
        m.on("touchstart", RL.v, start);
        m.on("touchmove", e => { if (ruler?.drag) { e.preventDefault(); ruler.pts[ruler.drag.i] = [e.lngLat.lng, e.lngLat.lat]; rlRenderSoon(); } });
        const end = () => {
            if (!ruler?.drag) return;
            const i = ruler.drag.i;
            if (!ptInside(ruler.pts[i])) { const h = ruler.hist.pop(); if (h) ruler.pts = h; toast("⛔ Sərhəddən kənara sürüşdürmək olmaz", "warning"); }
            ruler.drag = null; ruler.dragEndAt = Date.now();
            try { m.dragPan.enable(); } catch (_) {}
            rlRender();
        };
        m.on("mouseup", end);
        m.on("touchend", end);
        m.on("mouseenter", RL.v, () => { if (ruler) m.getCanvas().style.cursor = "move"; });
        m.on("mouseleave", RL.v, () => { if (ruler) m.getCanvas().style.cursor = "crosshair"; });
        m.on("styledata", () => { if (ruler) setTimeout(rlRender, 0); });
    }
    function rlFinish() { if (!ruler) return; if (ruler.mode === "area" && ruler.pts.length < 3) return toast("Sahə üçün ən azı 3 nöqtə", "info"); ruler.done = true; ruler.cursor = null; rlRender(); }
    function rlUndo() {
        if (!ruler) return;
        if (ruler.hist.length) ruler.pts = ruler.hist.pop(); else ruler.pts.pop();
        ruler.done = ruler.mode === "line" ? ruler.pts.length >= 2 : ruler.mode === "circle" ? ruler.pts.length >= 2 : false;
        rlRender();
    }
    function rlKey(e) {
        if (!ruler || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); rulerStop(); }
        else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); rlFinish(); }
        else if (e.key === "Backspace" || e.key === "Delete" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z")) { e.preventDefault(); e.stopPropagation(); rlUndo(); }
    }
    function rulerStart() {
        const m = window.map;
        if (!m || !mapActive) return;
        drawStop(true);
        try { popup?.remove(); } catch (_) {}
        const st = rlStyle();
        ruler = { mode: st.mode, pts: [], cursor: null, snap: null, done: false, drag: null, unit: st.unit, hist: [] };
        window.__bcgGlBusy = true;
        try { m.doubleClickZoom.disable(); } catch (_) {}
        m.getCanvas().style.cursor = "crosshair";
        rlEnsure(m); rlBind(m);
        document.addEventListener("keydown", rlKey, true);
        window.addEventListener("resize", rlPlace);
        renderMapTools();
        rlRender();
    }
    function rulerStop() {
        if (!ruler) return;
        const m = window.map;
        ruler = null;
        window.__bcgGlBusy = Boolean(draw);
        try { m?.getSource(RL_SRC)?.setData(EMPTY_FC); } catch (_) {}
        rlClearMarkers(0);
        if (rlCursorMk) { try { rlCursorMk.remove(); } catch (_) {} rlCursorMk = null; }
        try { m?.doubleClickZoom.enable(); m?.dragPan.enable(); } catch (_) {}
        if (m) m.getCanvas().style.cursor = "";
        document.removeEventListener("keydown", rlKey, true);
        window.removeEventListener("resize", rlPlace);
        document.getElementById("glRulerPanel")?.remove();
        renderMapTools();
    }
    function rlCopy() {
        if (!ruler || !ruler.pts.length) return toast("Kopyalanacaq ölçü yoxdur", "info");
        const S = rlStats(), name = RL_MODES.find(x => x[0] === ruler.mode)[1];
        const plain = String(S.txt).replace(/<[^>]+>/g, "");
        const coords = ruler.pts.map((p, i) => `${String.fromCharCode(65 + (i % 26))}: ${p[1].toFixed(6)}, ${p[0].toFixed(6)}`).join("\n");
        const segs = ruler.mode === "path" || ruler.mode === "area" ? "\n" + ruler.pts.slice(1).map((p, i) => `${String.fromCharCode(65 + i)}–${String.fromCharCode(66 + i)}: ${rlShort(hav(ruler.pts[i], p))}`).join("\n") : "";
        const text = `${name}: ${plain}${segs}\n${coords}`;
        (navigator.clipboard?.writeText(text) || Promise.reject()).then(() => toast("📋 Ölçü və koordinatlar kopyalandı", "success")).catch(() => toast("Kopyalamaq alınmadı", "warning"));
    }
    function rlPlace() {
        const p = document.getElementById("glRulerPanel");
        const mr = document.getElementById("map")?.getBoundingClientRect();
        if (!p || !mr) return;
        const drR = drawerRect();
        const top = document.querySelector(".admin-home-top")?.getBoundingClientRect();
        const tb = document.querySelector(".toolbar")?.getBoundingClientRect();
        const left = Math.max(mr.left, drR ? drR.right : mr.left) + 10;
        const right = (tb && tb.width ? tb.left : mr.right - 56) - 10;
        p.style.maxWidth = `${Math.max(250, right - left)}px`;
        p.style.left = `${(left + right) / 2}px`;
        p.style.top = `${Math.max(mr.top, top ? top.bottom : mr.top) + 8}px`;
    }
    function rlPanel(S) {
        let p = document.getElementById("glRulerPanel");
        if (!ruler) { p?.remove(); return; }
        const st = rlStyle(), r = ruler;
        const key = `${r.mode}|${r.unit}|${st.color}|${st.width}|${st.dash}|${st.fill}|${r.pts.length > 0}`;
        if (!p) {
            p = document.createElement("div");
            p.id = "glRulerPanel";
            p.className = "gl-rpanel";
            document.body.appendChild(p);
            p.addEventListener("click", e => {
                const b = e.target.closest("[data-rl]");
                if (!b || !ruler) return;
                const a = b.dataset.rl, v = b.dataset.v;
                if (a === "mode") { rlSaveStyle({ mode: v }); ruler.mode = v; ruler.pts = []; ruler.hist = []; ruler.done = false; }
                if (a === "unit") { ruler.unit = v; rlSaveStyle({ unit: v }); }
                if (a === "color") rlSaveStyle({ color: v });
                if (a === "width") rlSaveStyle({ width: Number(v) });
                if (a === "dash") rlSaveStyle({ dash: v === "1" });
                if (a === "undo") rlUndo();
                if (a === "clear") { ruler.pts = []; ruler.hist = []; ruler.done = false; }
                if (a === "copy") rlCopy();
                if (a === "close") { rulerStop(); return; }
                rlRender();
            });
            p.addEventListener("input", e => {
                if (e.target.id === "glRlColor") { rlSaveStyle({ color: e.target.value }); rlRender(); }
                if (e.target.id === "glRlFill") { rlSaveStyle({ fill: Number(e.target.value) / 100 }); rlRender(); }
            });
        }
        if (p.dataset.key !== key) {
            p.dataset.key = key;
            const tab = ([id, lbl, ic]) => `<button type="button" class="gl-rtab ${r.mode === id ? "on" : ""}" data-rl="mode" data-v="${id}"><i class="fa-solid ${ic}"></i>${lbl}</button>`;
            const seg = (a, v, lbl, on, t = "") => `<button type="button" class="gl-rseg ${on ? "on" : ""}" data-rl="${a}" data-v="${v}" title="${t}">${lbl}</button>`;
            p.innerHTML = `
                <div class="gl-rhead"><div class="gl-rtabs">${RL_MODES.map(tab).join("")}</div><button type="button" class="gl-rx" data-rl="close" title="Bağla (Esc)"><i class="fa-solid fa-xmark"></i></button></div>
                <div class="gl-rread" id="glRlRead"></div>
                <div class="gl-rrow">
                    <button type="button" class="gl-rbtn" data-rl="undo" title="Geri al (Backspace / sağ klik)"><i class="fa-solid fa-rotate-left"></i> Geri al</button>
                    <button type="button" class="gl-rbtn" data-rl="clear" title="Təmizlə"><i class="fa-solid fa-eraser"></i> Təmizlə</button>
                    <button type="button" class="gl-rbtn" data-rl="copy" title="Ümumi məsafə və koordinatları kopyala"><i class="fa-regular fa-copy"></i> Kopyala</button>
                    <span class="gl-rgrp">${seg("unit", "m", "m", r.unit === "m", "Metr")}${seg("unit", "km", "km", r.unit === "km", "Kilometr")}</span>
                </div>
                <div class="gl-rrow gl-rstyle">
                    <span class="gl-rsw">${RL_COLORS.map(c => `<button type="button" class="gl-rc ${st.color.toLowerCase() === c ? "on" : ""}" data-rl="color" data-v="${c}" style="background:${c}" title="${c}"></button>`).join("")}<input type="color" id="glRlColor" value="${esc(st.color)}" title="Xüsusi rəng"></span>
                    <span class="gl-rgrp">${seg("width", "2", "<i class='gl-rw' style='height:2px'></i>", st.width === 2, "Nazik 2px")}${seg("width", "3.5", "<i class='gl-rw' style='height:3.5px'></i>", st.width === 3.5, "Orta 3.5px")}${seg("width", "5", "<i class='gl-rw' style='height:5px'></i>", st.width === 5, "Qalın 5px")}</span>
                    <span class="gl-rgrp">${seg("dash", "0", "───", !st.dash, "Bütöv xətt")}${seg("dash", "1", "- - -", st.dash, "Qırıq xətt")}</span>
                    ${r.mode === "area" || r.mode === "circle" ? `<label class="gl-rfill" title="Doldurma şəffaflığı">Dolğu <input type="range" id="glRlFill" min="0" max="40" step="5" value="${Math.round(st.fill * 100)}"><b>${Math.round(st.fill * 100)}%</b></label>` : ""}
                </div>
                <div class="gl-rhint">Klik — nöqtə · nöqtəni dartıb düzəlt · layihə nöqtələrinə avtomatik yapışır · Backspace / sağ klik — geri · Esc — bağla</div>`;
            rlPlace();
        }
        const rd = p.querySelector("#glRlRead");
        if (rd) rd.innerHTML = (S || rlStats()).txt;
        const fl = p.querySelector(".gl-rfill b"), fi = p.querySelector("#glRlFill");
        if (fl && fi) fl.textContent = `${fi.value}%`;
    }

    /* ================================================================
       🪟 PƏNCƏRƏLƏR: başlıqdan tutub SÜRÜŞDÜR, kənarlarından / künclərindən tutub ÖLÇÜSÜNÜ DƏYİŞ
       (Baza dialoqları + saytın ümumi pəncərəsi .saha-modal-card)
       ================================================================ */
    (function windowEnhancer() {
        const SEL = ".gl-dlg, .saha-modal-card";
        const HEAD = ".gl-dlg-h, .saha-edit-head";
        const MINW = 280, MINH = 150;
        const toFixed = card => {
            const r = card.getBoundingClientRect();
            Object.assign(card.style, { position: "fixed", left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, maxHeight: "none", maxWidth: "none", margin: "0", transform: "none" });
            return r;
        };
        function enhance(card) {
            if (card.__bcgWin) return;
            card.__bcgWin = true;
            card.classList.add("bcg-win");
            ["n", "s", "e", "w", "ne", "nw", "se", "sw"].forEach(dir => {
                const hnd = document.createElement("div");
                hnd.className = `bcg-rh bcg-rh-${dir}`;
                hnd.addEventListener("pointerdown", e => {
                    e.preventDefault(); e.stopPropagation();
                    const r = toFixed(card), sx = e.clientX, sy = e.clientY;
                    hnd.setPointerCapture(e.pointerId);
                    const mv = ev => {
                        const dx = ev.clientX - sx, dy = ev.clientY - sy;
                        let { left, top, width, height } = r;
                        if (dir.includes("e")) width = Math.max(MINW, r.width + dx);
                        if (dir.includes("s")) height = Math.max(MINH, r.height + dy);
                        if (dir.includes("w")) { width = Math.max(MINW, r.width - dx); left = r.left + (r.width - width); }
                        if (dir.includes("n")) { height = Math.max(MINH, r.height - dy); top = Math.max(0, r.top + (r.height - height)); }
                        Object.assign(card.style, { left: `${left}px`, top: `${top}px`, width: `${Math.min(width, innerWidth)}px`, height: `${Math.min(height, innerHeight)}px` });
                    };
                    const up = () => { hnd.removeEventListener("pointermove", mv); hnd.removeEventListener("pointerup", up); };
                    hnd.addEventListener("pointermove", mv); hnd.addEventListener("pointerup", up);
                });
                card.appendChild(hnd);
            });
            const head = card.querySelector(HEAD);
            if (!head) return;
            head.classList.add("bcg-win-drag");
            head.title = head.title || "Tutub sürüşdürün";
            head.addEventListener("pointerdown", e => {
                if (e.button !== 0 || e.target.closest("button, input, select, textarea, a")) return;
                const r = toFixed(card), dx = e.clientX - r.left, dy = e.clientY - r.top;
                head.setPointerCapture(e.pointerId);
                const mv = ev => {
                    card.style.left = `${Math.min(innerWidth - 80, Math.max(80 - r.width, ev.clientX - dx))}px`;
                    card.style.top = `${Math.min(innerHeight - 40, Math.max(0, ev.clientY - dy))}px`;
                };
                const up = () => { head.removeEventListener("pointermove", mv); head.removeEventListener("pointerup", up); };
                head.addEventListener("pointermove", mv); head.addEventListener("pointerup", up);
            });
        }
        let pend = 0;
        const scan = () => { pend = 0; document.querySelectorAll(SEL).forEach(enhance); };
        try { new MutationObserver(() => { if (!pend) pend = requestAnimationFrame(scan); }).observe(document.body, { childList: true, subtree: true }); } catch (_) {}
        scan();
    })();

    /* ---------------------------------------------------------------- public API */
    let pulled = false;
    window.BCG_GIS_LIB = {
        mount(el) {
            hostEl = el;
            try { document.fonts?.load('900 24px "Font Awesome 6 Free"'); } catch (_) {}
            if (!pulled) {
                pulled = true;
                // v208: IndexedDB-dəki böyük keş gəlsin, sonra yüklə (adətən millisaniyələr)
                const go = () => { loadCache(); pull(); startRealtime(); renderTree(); };
                if (window.BCG_KV?.ready) window.BCG_KV.ready.then(go, go); else go();
            }
            ensureLinks();   // yeni təsdiqlənən sahə layihələri avtomatik Mənim Xəritəmə düşür
            renderTree();
            syncLinkVis();
        },
        setMapActive(on) {
            on = Boolean(on);
            if (on === mapActive) return;
            mapActive = on;
            if (!on) { drawStop(true); rulerStop(); try { searchMarker?.remove(); } catch (_) {} }
            refreshMapData();
            renderMapTools();
        },
        editOwn: id => editOwnCombined(id),
        editField: vid => editFieldCombined(vid),
        isBusy, drawStart, drawStop: () => drawStop(), startEditGeometry, startEditField, revealField,
        refresh: refreshMapData,
        importFile, exportKmz, flyTo, openCustomMenu, importObjects,
        _items: () => items
    };
    window.addEventListener("online", () => flushDirty());
})();
