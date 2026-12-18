/* ============================================================================
   BCG GIS — SADƏ, TƏMİZ VƏ REAL İŞLƏYƏN SAHƏ MODULU
   - Yuxarıda 3 sadə seçim: Layihə → Rayon → Nöqtə + GPS
   - Çox-layihəli Checkbox ağacı (boş alt-qovluq yoxdur; nöqtələrdə say, xətlərdə metr)
   - Nöqtə ikonları YALNIZ 2 rəng: BCG = içi boş AĞ (#FFF + qara kontur), Başqa = içi dolu QARA (#000 + ağ haşiyə)
   - Xəritədə nöqtə və xətt təpələrini sürüşdürmə (Edit) + Hazır KMZ ixracı
   ============================================================================ */
(function () {
    "use strict";

    const STORE_KEY = "bcg.saha.store.v3";
    const SNAP_METERS = 18;

    const OBJ_META = {
        pole6:       { label: "Dirək 6 m",     kind: "point",   shape: "square" },
        pole8:       { label: "Dirək 8 m",     kind: "point",   shape: "square", bcgColor: "#facc15" },
        well:        { label: "Quyu",          kind: "point",   shape: "circle" },
        mufta12:     { label: "Mufta 12",      kind: "point",   shape: "triangle" },
        mufta24:     { label: "Mufta 24",      kind: "point",   shape: "triangle" },
        mufta48:     { label: "Mufta 48",      kind: "point",   shape: "triangle" },
        source:      { label: "Mövcud mənbə",  kind: "point",   shape: "hexagon" },
        sp:          { label: "SP",            kind: "point",   shape: "diamond" },
        trafo:       { label: "Transf.",       kind: "point",   shape: "diamond" },
        antenna:     { label: "Antena",        kind: "point",   shape: "star" },
        cable12:     { label: "FO 12",         kind: "line",    color: "#22c55e", width: 3.5, dash: false },
        cable24:     { label: "FO 24",         kind: "line",    color: "#3b82f6", width: 4,   dash: false },
        cable48:     { label: "FO 48",         kind: "line",    color: "#f97316", width: 4.5, dash: false },
        trench:      { label: "Qazıntı",       kind: "line",    color: "#92400e", width: 4,   dash: true  },
        hidden_pass: { label: "Gizli keçid",   kind: "line",    color: "#a855f7", width: 4,   dash: true  },
        electric:    { label: "Elektrik",      kind: "line",    color: "#ef4444", width: 3.8, dash: false },
        copper:      { label: "Mis",           kind: "line",    color: "#ea580c", width: 3.5, dash: false },
        polygon:     { label: "Poliqon",       kind: "polygon", color: "#38bdf8", width: 2.5, dash: false }
    };

    const SUB_ORDER = [
        "6 m", "8 m", "MD", "KKS", "MQ",
        "Mufta 12", "Mufta 24", "Mufta 48", "Mövcud mufta",
        "Mövcud mənbə", "SP", "Transf.", "Antena",
        "FO 12", "FO 24", "FO 48", "Qazıntı", "Gizli keçid", "Elektrik", "Mis", "Poliqon"
    ];

    function getObjMeta(key) {
        return OBJ_META[key] || (store?.customTypes && store.customTypes[key]) || OBJ_META.pole6;
    }

    function polyAreaM2(ring) {
        if (!Array.isArray(ring) || ring.length < 3) return 0;
        const R = 6378137, toR = x => x * Math.PI / 180;
        let tot = 0;
        for (let i = 0; i < ring.length; i++) {
            const p = ring[i], q = ring[(i + 1) % ring.length];
            tot += toR(q[0] - p[0]) * (2 + Math.sin(toR(p[1])) + Math.sin(toR(q[1])));
        }
        return Math.abs(tot * R * R / 2);
    }

    function parseCoordInput(raw) {
        let s = String(raw || "").trim().replace(/(\d{2})\s+(\d{4,7})/g, "$1.$2");
        if (!s) return null;
        const dms = s.match(/(\d{1,3})[°\s]+(\d{1,2})['′\s]+(\d{1,2}(?:[.,]\d+)?)["″]?\s*([NSns])\s*[,;\s]+\s*(\d{1,3})[°\s]+(\d{1,2})['′\s]+(\d{1,2}(?:[.,]\d+)?)["″]?\s*([EWew])/);
        if (dms) {
            let lat = +dms[1] + +dms[2] / 60 + +dms[3].replace(",", ".") / 3600;
            let lng = +dms[5] + +dms[6] / 60 + +dms[7].replace(",", ".") / 3600;
            if (/s/i.test(dms[4])) lat = -lat;
            if (/w/i.test(dms[8])) lng = -lng;
            return [Number(lng.toFixed(6)), Number(lat.toFixed(6))];
        }
        const m = s.match(/(-?\d{1,2}[.,]\d+)\s*[,;\s/]+\s*(-?\d{1,3}[.,]\d+)/);
        if (!m) return null;
        const a = Number(m[1].replace(",", ".")), b = Number(m[2].replace(",", "."));
        if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
        if (a >= 37 && a <= 43 && b >= 43 && b <= 52) return [b, a];
        if (b >= 37 && b <= 43 && a >= 43 && a <= 52) return [a, b];
        return [b, a];
    }

    const uid = (p = "id") => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const esc = s => String(s ?? "").replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[m]));
    const notify = (msg, type = "info") => { if (typeof window.toast === "function") window.toast(msg, type); };

    function rbac() {
        return window.BCG_RBAC || {
            getRole: () => "view",
            getUserName: () => "İstifadəçi",
            getUserEmail: () => "",
            can: () => false
        };
    }

    // OPTİKÇİ REDAKTƏ LİMİTİ: hər mufta/nöqtə üçün 2 düzəliş. Say mufta qeydinin meta-sına (||MFT|| editCount)
    // da yazılır ki, bazaya getsin — başqa cihazdan / təmizlənmiş brauzerdən limit sıfırlanmasın.
    const OPTIC_EDIT_LIMIT = 2;
    function getItemEditCount(it) {
        if (!it || !it.id) return 0;
        const mapCnt = (store.opticEditCounts && Number(store.opticEditCounts[it.id])) || 0;
        let metaCnt = 0;
        if (isMuftaItemObj(it)) { try { metaCnt = Number(unpackMuftaMeta(it.note).meta.editCount) || 0; } catch (_) {} }
        return Math.max(Number(it.editCount) || 0, mapCnt, metaCnt);
    }
    function incItemEditCount(it) {
        if (!it || !it.id) return 0;
        store.opticEditCounts = store.opticEditCounts || {};
        const next = getItemEditCount(it) + 1;
        it.editCount = next;
        store.opticEditCounts[it.id] = next;
        if (isMuftaItemObj(it)) {
            const { text, meta } = unpackMuftaMeta(it.note);
            it.note = packMuftaMeta(text, { ...meta, editCount: next });
            if (it.fromDb) syncDbUpdate(it.id, { note: it.note });
        }
        return next;
    }
    function opticEditsLeft(it) {
        return Math.max(0, OPTIC_EDIT_LIMIT - getItemEditCount(it));
    }
    // YER DƏYİŞMƏ ayrıca limit: hər mufta üçün 2 dəfə (məlumat/svarka düzəlişlərindən asılı deyil)
    function getItemMoveCount(it) {
        if (!it || !it.id) return 0;
        const mapCnt = (store.opticMoveCounts && Number(store.opticMoveCounts[it.id])) || 0;
        let metaCnt = 0;
        if (isMuftaItemObj(it)) { try { metaCnt = Number(unpackMuftaMeta(it.note).meta.moveCount) || 0; } catch (_) {} }
        return Math.max(Number(it.moveCount) || 0, mapCnt, metaCnt);
    }
    function incItemMoveCount(it) {
        if (!it || !it.id) return 0;
        store.opticMoveCounts = store.opticMoveCounts || {};
        const next = getItemMoveCount(it) + 1;
        it.moveCount = next;
        store.opticMoveCounts[it.id] = next;
        if (isMuftaItemObj(it)) {
            const { text, meta } = unpackMuftaMeta(it.note);
            it.note = packMuftaMeta(text, { ...meta, moveCount: next });
        }
        return next;
    }
    function opticMovesLeft(it) {
        return Math.max(0, OPTIC_EDIT_LIMIT - getItemMoveCount(it));
    }
    function isOwnOpticItem(it) {
        if (!it) return true;
        const me = String(rbac().getUserEmail() || "").toLowerCase();
        let mine = !it.createdBy || !me || String(it.createdBy).toLowerCase() === me;
        if (!mine && isMuftaItemObj(it)) {
            const { meta } = unpackMuftaMeta(it.note);
            mine = [meta.placedByEmail, meta.completedByEmail].some(x => x && String(x).toLowerCase() === me);
        }
        return mine;
    }
    function canMoveItem(it) {
        if (!rbac().can("editMap")) return false;
        if (rbac().getRole() === "optic") return Boolean(it) && isOwnOpticItem(it) && getItemMoveCount(it) < OPTIC_EDIT_LIMIT;
        return canModifyItem(it);
    }

    function canModifyItem(it) {
        if (!rbac().can("editMap")) return false;
        const r = rbac().getRole();
        if (r === "admin") return true;
        if (r === "optic") {
            if (!it) return true;
            // Öz muftası: yaradan, yerini qoyan və ya vuran (Hazırdır edən) optikçi
            if (!isOwnOpticItem(it)) return false;
            // HƏR NÖQTƏ/MUFTA üçün ayrıca 2 dəfə redaktə şansı!
            return getItemEditCount(it) < OPTIC_EDIT_LIMIT;
        }
        if (r === "field") {
            if (!it) return true;
            // Mühəndis təsdiqlənənə (map_ok) qədər öz obyektlərini sərbəst redaktə edib səliqəyə sala bilsin!
            if (it.verified || it.approvalStatus === "map_ok") return false;
            const me = rbac().getUserEmail();
            if (it.createdBy && me && it.createdBy !== me) return false;
            return true;
        }
        return false;
    }

    function fmtTs(iso) {
        const d = iso ? new Date(iso) : new Date();
        const p = n => String(n).padStart(2, "0");
        return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} @ ${p(d.getHours())}:${p(d.getMinutes())}`;
    }

    function haversineM(a, b) {
        const R = 6371008.8, r = x => x * Math.PI / 180;
        const dLat = r(b[1] - a[1]), dLng = r(b[0] - a[0]);
        const s1 = Math.sin(dLat / 2), s2 = Math.sin(dLng / 2);
        return 2 * R * Math.asin(Math.min(1, Math.sqrt(s1 * s1 + Math.cos(r(a[1])) * Math.cos(r(b[1])) * s2 * s2)));
    }

    function lineMeters(coords) {
        if (!Array.isArray(coords) || coords.length < 2) return 0;
        let s = 0;
        for (let i = 1; i < coords.length; i++) s += haversineM(coords[i - 1], coords[i]);
        return s;
    }

    function hexToKmlColor(hex, alphaHex = "ff") {
        const h = String(hex || "#3b82f6").replace("#", "").padEnd(6, "0");
        return `${alphaHex}${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toLowerCase();
    }

    function resolveSubGroup(objType, owner) {
        const other = owner === "other";
        if (objType === "pole6") return other ? "MD" : "6 m";
        if (objType === "pole8") return other ? "MD" : "8 m";
        if (objType === "well") return other ? "MQ" : "KKS";
        if (objType === "mufta12") return other ? "Mövcud mufta" : "Mufta 12";
        if (objType === "mufta24") return other ? "Mövcud mufta" : "Mufta 24";
        if (objType === "mufta48") return other ? "Mövcud mufta" : "Mufta 48";
        if (objType === "source") return "Mövcud mənbə";
        if (objType === "sp") return "SP";
        if (objType === "trafo") return "Transf.";
        if (objType === "antenna") return "Antena";
        if (objType === "cable12") return "FO 12";
        if (objType === "cable24") return "FO 24";
        if (objType === "cable48") return "FO 48";
        if (objType === "trench") return "Qazıntı";
        if (objType === "hidden_pass") return "Gizli keçid";
        if (objType === "electric") return "Elektrik";
        if (objType === "copper") return "Mis";
        if (objType === "polygon") return "Poliqon";
        const cm = store?.customTypes && store.customTypes[objType];
        return cm ? cm.label : "6 m";
    }

    /* ========================================================================
       1) STORE (bcg.saha.store.v3)
       ======================================================================== */
    function defaultStore() {
        return {
            projects: [],
            items: [],
            surveys: [],          // site_surveys (Nöqtə Təyini / İlkin Baxış — İcradan TAM AYRI)
            surveyDraftItems: [], // Sahədə "2) Nöqtə Təyini" rejimində çəkilən ilkin sxem obyektləri
            surveyOpen: { proj: {}, pt: {} },
            surveyVis: { proj: {}, sub: {} },
            journal: [],
            faults: [],       // optic_faults (status = 'active')
            offlineQueue: [], // internet kəsiləndə gözləyən Supabase əməliyyatları
            customTypes: {},
            config: {
                activePmoProjId: "",
                activeRayonId: "",
                activeSubId: "",
                surveyProjTitle: "",
                surveyPointName: "",
                baseMap: "esri",
                webAppUrl: "",
                token: ""
            }
        };
    }

    let store = defaultStore();
    const undoStack = [];

    function pushUndo() {
        undoStack.push(JSON.stringify({ projects: store.projects, items: store.items, surveyDraftItems: store.surveyDraftItems || [] }));
        if (undoStack.length > 30) undoStack.shift();
        updateUndoUI();
    }

    function performUndo() {
        if (!rbac().can("editMap")) return notify("Bu rolda geri alma icazəsi yoxdur", "warning");
        if (!undoStack.length) return notify("Geri alınacaq əməliyyat yoxdur", "info");
        const snap = JSON.parse(undoStack.pop());
        store.projects = snap.projects || [];
        store.items = snap.items || [];
        if (Array.isArray(snap.surveyDraftItems)) store.surveyDraftItems = snap.surveyDraftItems;
        closeEditWin();
        saveStore();
        selectItem(null);
        renderPickerDropdowns();
        renderLeftTree();
        refreshMap();
        updateUndoUI();
        notify("Son əməliyyat geri qaytarıldı ↩", "success");
    }

    function updateUndoUI() {
        const has = undoStack.length > 0 && rbac().can("editMap");
        const b1 = document.getElementById("sahaSideUndoBtn");
        const b2 = document.getElementById("sahaFloatUndoBtn");
        if (b1) {
            b1.disabled = !has;
            b1.classList.toggle("undo-ready", has);
        }
        if (b2) b2.hidden = !has;
        document.querySelectorAll('[data-opt-tool="sahaFloatUndoBtn"]').forEach(x => { x.hidden = !has; });
    }

    function setSahaSideClosed(closed) {
        const side = document.getElementById("sahaSide");
        if (side) side.classList.toggle("collapsed", Boolean(closed));
        document.body.classList.toggle("saha-side-closed", Boolean(closed));
    }
    /* v208: Sahə yaddaşı BCG_KV ilə (IndexedDB + localStorage) — 5 MB limiti yoxdur.
       localStorage-ə sığmayıbsa ("spilled") store IndexedDB-dən asinxron gəlir; o gələnə qədər yazma dayandırılır ki, boş store köhnəni silməsin. */
    const KV = window.BCG_KV || null;
    function applyLoadedStore(raw) {
        if (!raw) return false;
        try {
            const p = JSON.parse(raw);
            if (p && Array.isArray(p.projects) && Array.isArray(p.items)) {
                store = { ...defaultStore(), ...p, config: { ...defaultStore().config, ...(p.config || {}) } };
                return true;
            }
        } catch (_) {}
        return false;
    }
    let storeLoaded = true;
    let sahaDomReady = false;
    applyLoadedStore(KV ? KV.getItem(STORE_KEY) : (() => { try { return localStorage.getItem(STORE_KEY); } catch (_) { return null; } })());
    if (KV?.isSpilled?.(STORE_KEY)) {
        storeLoaded = false;
        KV.ready.then(() => {
            applyLoadedStore(KV.getItem(STORE_KEY));
            storeLoaded = true;
            if (!sahaDomReady) return;
            try { applySahaRoleUI(); renderPickerDropdowns(); renderLeftTree(); refreshMap(); } catch (e) { console.warn("saha IDB render:", e); }
        });
    }

    let _saveTimer = null;
    const isRolePreview = () => Boolean(window.BCG_RBAC?.isPreview?.());
    function flushSaveStore() {
        clearTimeout(_saveTimer); _saveTimer = null;
        if (isRolePreview()) return; // Admin rol önizləməsi: Sahə yaddaşı dəyişmir
        if (!storeLoaded) return;    // v208: IndexedDB-dəki böyük store hələ gəlməyib — üstünə boş yazılmasın
        const json = JSON.stringify(store);
        if (KV) KV.setItem(STORE_KEY, json);
        else { try { localStorage.setItem(STORE_KEY, json); } catch (_) {} }
    }
    window.__bcgFlushSahaStore = flushSaveStore;
    function saveStore() {
        clearTimeout(_saveTimer);
        _saveTimer = setTimeout(flushSaveStore, 250);
    }
    window.addEventListener("pagehide", flushSaveStore);
    window.addEventListener("beforeunload", flushSaveStore);

    function ensureFieldProject(pmoId, name) {
        const clean = String(name || "Ümumi Sahə").trim();
        let prj = store.projects.find(p => (pmoId && String(p.pmoId) === String(pmoId)) || p.name.toLowerCase() === clean.toLowerCase());
        if (!prj) {
            prj = { id: uid("prj"), pmoId: pmoId || "", name: clean, visible: true, open: true, subOpen: {} };
            store.projects.push(prj);
            saveStore();
        }
        return prj;
    }

    function nextItemName(projectId, objType, owner) {
        const sub = resolveSubGroup(objType, owner);
        const same = store.items.filter(it => it.projectId === projectId && resolveSubGroup(it.objType, it.owner) === sub);
        const num = same.length + 1;
        if (OBJ_META[objType]?.kind === "line") return `${sub} #${num}`;
        const prefMap = {
            "6 m": "D6", "8 m": "D8", "MD": "MD", "KKS": "KKS", "MQ": "MQ",
            "Mufta 12": "M12", "Mufta 24": "M24", "Mufta 48": "M48", "Mövcud mufta": "MM",
            "Transf.": "TR", "Antena": "ANT"
        };
        return `${prefMap[sub] || "N"}-${num}`;
    }

    /* ========================================================================
       2) CANLI PMO EXCEL LAYİHƏLƏRİ (İcrada olan Layihə → Rayon → Nöqtə)
       ======================================================================== */
    function getLiveExcelProjects() {
        const live = (window.state && Array.isArray(window.state.projects)) ? window.state.projects : [];
        let list = live.filter(p => p && p.isPmo && Array.isArray(p.items) && p.items.length > 0);
        if (!list.length) list = live.filter(p => p && Array.isArray(p.items) && p.items.length > 0);
        if (!list.length && Array.isArray(window.PMO_SEED_PROJECTS)) {
            list = window.PMO_SEED_PROJECTS.filter(p => p && Array.isArray(p.items) && p.items.length > 0);
        }
        const active = list.filter(p => {
            const st = String(p.status || "").toLowerCase();
            const pct = Number(p.pmoMeta?.overallPct);
            if (st === "bitmis" || st === "tehvil") return false;
            if (Number.isFinite(pct) && pct >= 100) return false;
            return true;
        });
        return active.length ? active : list;
    }

    function getRayons(projId) {
        const p = getLiveExcelProjects().find(x => String(x.id) === String(projId));
        return p ? p.items : [];
    }

    function getSubPoints(projId, rayonId) {
        const r = getRayons(projId).find(x => String(x.id) === String(rayonId));
        if (!r) return [];
        if (r.isPmoRayon && r.pmoRayon && Array.isArray(r.pmoRayon.subPoints)) {
            return r.pmoRayon.subPoints.map((sp, i) => ({
                id: sp.id || `sp_${i}`,
                label: `${sp.tsNo || sp.name || `Nöqtə ${i + 1}`}${sp.address ? ` — ${sp.address}` : ""}`,
                coords: Array.isArray(sp.coords) && sp.coords.length === 2 ? [sp.coords[1], sp.coords[0]] : null
            }));
        }
        const c = Array.isArray(r.coords) && r.coords.length ? r.coords[0] : null;
        return [{ id: r.id, label: r.name || "Nöqtə", coords: Array.isArray(c) && c.length === 2 ? [c[1], c[0]] : null }];
    }

    function findNearestPoint(refLngLat) {
        let best = null, bestD = Infinity;
        getLiveExcelProjects().forEach(p => {
            (p.items || []).forEach(r => {
                getSubPoints(p.id, r.id).forEach(s => {
                    if (!s.coords) return;
                    const d = haversineM(refLngLat, s.coords);
                    if (d < bestD) bestD = d, best = { projId: p.id, projName: p.name, rayonId: r.id, subId: s.id, label: s.label, coords: s.coords, distM: d };
                });
            });
        });
        return best;
    }

    /* ========================================================================
       3) 2-RƏNGLİ NÖQTƏ İKONLARI (BCG = AĞ İÇİ BOŞ, BAŞQA = QARA İÇİ DOLU)
       ======================================================================== */
    function drawShapePath(ctx, shape, cx, cy, r) {
        ctx.beginPath();
        if (shape === "square") {
            ctx.rect(cx - r, cy - r, r * 2, r * 2);
        } else if (shape === "circle") {
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
        } else if (shape === "triangle") {
            ctx.moveTo(cx, cy - r * 1.12);
            ctx.lineTo(cx + r * 1.1, cy + r * 0.92);
            ctx.lineTo(cx - r * 1.1, cy + r * 0.92);
            ctx.closePath();
        } else if (shape === "diamond") {
            ctx.moveTo(cx, cy - r * 1.15);
            ctx.lineTo(cx + r * 1.15, cy);
            ctx.lineTo(cx, cy + r * 1.15);
            ctx.lineTo(cx - r * 1.15, cy);
            ctx.closePath();
        } else if (shape === "hexagon") {
            for (let i = 0; i < 6; i++) {
                const ang = (Math.PI / 3) * i - Math.PI / 6;
                const x = cx + Math.cos(ang) * r * 1.12, y = cy + Math.sin(ang) * r * 1.12;
                if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
            }
            ctx.closePath();
        } else if (shape === "star") {
            for (let i = 0; i < 10; i++) {
                const rad = i % 2 === 0 ? r * 1.18 : r * 0.52;
                const ang = (Math.PI / 5) * i - Math.PI / 2;
                const x = cx + Math.cos(ang) * rad, y = cy + Math.sin(ang) * rad;
                if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
            }
            ctx.closePath();
        } else {
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
        }
    }

    function renderPointIconCanvas(shape, owner, size = 64, bcgStroke = "#FFFFFF") {
        const c = document.createElement("canvas");
        c.width = size; c.height = size;
        const ctx = c.getContext("2d");
        const cx = size / 2, cy = size / 2, r = size * 0.31;
        const isBcg = owner !== "other";

        ctx.save();
        ctx.lineJoin = "round";
        ctx.lineCap = "round";

        if (isBcg) {
            // BCG: İçi BOŞ (6 m = AĞ #FFFFFF, 8 m = SARI #facc15) + peykdə seçilməsi üçün qara kontur
            drawShapePath(ctx, shape, cx, cy, r);
            ctx.strokeStyle = "#000000";
            ctx.lineWidth = size * 0.16;
            ctx.stroke();

            drawShapePath(ctx, shape, cx, cy, r);
            ctx.strokeStyle = bcgStroke || "#FFFFFF";
            ctx.lineWidth = size * 0.095;
            ctx.stroke();
        } else {
            // Başqa qurum: İçi DOLU, QARA (#000000) + tünd peykdə seçilməsi üçün incə ağ haşiyə
            drawShapePath(ctx, shape, cx, cy, r);
            ctx.fillStyle = "#000000";
            ctx.fill();
            ctx.strokeStyle = "#FFFFFF";
            ctx.lineWidth = size * 0.075;
            ctx.stroke();
        }
        ctx.restore();
        return c;
    }

    function inlineIconSvg(objType, owner) {
        const meta = getObjMeta(objType);
        if (meta.kind === "line") {
            const dash = meta.dash ? `stroke-dasharray="3 2"` : "";
            return `<svg class="saha-glyph-svg" viewBox="0 0 20 20"><line x1="2" y1="10" x2="18" y2="10" stroke="${meta.color || "#3b82f6"}" stroke-width="3.5" stroke-linecap="round" ${dash}/></svg>`;
        }
        if (meta.kind === "polygon") {
            return `<svg class="saha-glyph-svg" viewBox="0 0 20 20"><polygon points="4,4 16,5 17,15 3,16" fill="rgba(56,189,248,0.28)" stroke="#38bdf8" stroke-width="2"/></svg>`;
        }
        const isBcg = owner !== "other";
        const fill = isBcg ? "none" : "#000000";
        const stroke = isBcg ? (meta.bcgColor || "#FFFFFF") : "#FFFFFF";
        const sw = isBcg ? 2.2 : 1.5;
        const outer = isBcg ? `filter:drop-shadow(0 0 1.4px #000)` : "";
        let geom = `<rect x="4" y="4" width="12" height="12" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
        if (meta.shape === "circle") geom = `<circle cx="10" cy="10" r="6" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
        else if (meta.shape === "triangle") geom = `<polygon points="10,3 17,16 3,16" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`;
        else if (meta.shape === "diamond") geom = `<polygon points="10,2.5 17.5,10 10,17.5 2.5,10" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`;
        else if (meta.shape === "hexagon") geom = `<polygon points="10,2.5 16.5,6.2 16.5,13.8 10,17.5 3.5,13.8 3.5,6.2" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`;
        else if (meta.shape === "star") geom = `<polygon points="10,2 12.4,7.2 18,7.8 13.8,11.6 15,17.2 10,14.3 5,17.2 6.2,11.6 2,7.8 7.6,7.2" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`;
        return `<svg class="saha-glyph-svg" style="${outer}" viewBox="0 0 20 20">${geom}</svg>`;
    }

    /* ========================================================================
       4) MAPLIBRE QAT İDARƏÇİSİ & XƏRİTƏDƏ SÜRÜŞDÜRMƏ
       ======================================================================== */
    const rt = {
        mode: "status", // status | field | admin_home
        sahaSubmode: "exec", // exec (1: İcra) | survey (2: Nöqtə Təyini)
        activeRefSurveyId: null, // İcra zamanı yalnız baxış (read-only) ilkin sxem ID
        dismissedRefKey: "",
        editingSurveyId: null,       // Admin HOME-da xəritə üzərində redaktə etdiyi survey ID
        editingInventoryProjId: null, // Admin HOME İnventar-da xəritə üzərində redaktə etdiyi layihə ID
        placing: false,
        placeTool: "marker", // marker | line | polygon | optic_mufta | optic_fault
        placeObjType: "pole6",
        placeOwner: "bcg",
        placeSnap: true,
        draftPts: [],
        trackWatchId: null,
        selectedId: null,
        editingId: null,
        editVertIdx: -1,
        draggingVert: null,
        myLoc: null
    };

    function getActiveEditList() {
        if (rt.mode === "admin_home" && rt.editingSurveyId) {
            const sv = (store.surveys || []).find(s => s.id === rt.editingSurveyId);
            if (sv) { sv.items = Array.isArray(sv.items) ? sv.items : []; return sv.items; }
        }
        if (rt.mode === "field" && rt.sahaSubmode === "survey") {
            store.surveyDraftItems = Array.isArray(store.surveyDraftItems) ? store.surveyDraftItems : [];
            return store.surveyDraftItems;
        }
        return store.items;
    }

    function findEditableItem(id) {
        if (!id) return null;
        return getActiveEditList().find(x => x.id === id)
            || store.items.find(x => x.id === id)
            || (store.surveyDraftItems || []).find(x => x.id === id)
            || null;
    }

    const modeSnapshots = {};
    const regIcons = new Set();
    const regLabels = new Set();

    function ensureMapIcon(shape, owner, bcgStroke = "#FFFFFF") {
        const colTag = owner === "other" ? "other" : `bcg_${String(bcgStroke || "#FFFFFF").replace("#", "")}`;
        const key = `saha2-ic-${shape}-${colTag}`;
        if (!window.map || regIcons.has(key) || window.map.hasImage?.(key)) {
            regIcons.add(key);
            return key;
        }
        const c = renderPointIconCanvas(shape, owner, 64, bcgStroke);
        const img = c.getContext("2d").getImageData(0, 0, 64, 64);
        window.map.addImage(key, { width: 64, height: 64, data: img.data }, { pixelRatio: 2 });
        regIcons.add(key);
        return key;
    }

    function ensureLabelImg(id, text) {
        const clean = String(text || "").slice(0, 30);
        const key = `saha3-txt-${clean}`;
        if (!window.map || regLabels.has(key) || window.map.hasImage?.(key)) {
            regLabels.add(key);
            return key;
        }
        const c = document.createElement("canvas");
        const ctx = c.getContext("2d");
        ctx.font = "700 22px Inter, sans-serif";
        const w = Math.min(340, Math.ceil(ctx.measureText(clean).width) + 14), h = 30;
        c.width = w; c.height = h;
        ctx.clearRect(0, 0, w, h);
        ctx.font = "700 22px Inter, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        // Arxa fonsuz tək AĞ mətn (peykdə aydın oxunması üçün incə qara kontur)
        ctx.lineJoin = "round";
        ctx.lineWidth = 4.2;
        ctx.strokeStyle = "rgba(0, 0, 0, 0.88)";
        ctx.strokeText(clean, w / 2, h / 2 + 1, w - 8);
        ctx.fillStyle = "#FFFFFF";
        ctx.fillText(clean, w / 2, h / 2 + 1, w - 8);
        const img = ctx.getImageData(0, 0, w, h);
        window.map.addImage(key, { width: w, height: h, data: img.data }, { pixelRatio: 2 });
        regLabels.add(key);
        return key;
    }

    function ensureHomeClusterImg(count) {
        const key = `saha_hcl_${count}`;
        if (regLabels.has(key) && window.map?.hasImage?.(key)) return key;
        const size = 68;
        const c = document.createElement("canvas");
        c.width = size; c.height = size;
        const ctx = c.getContext("2d");
        const ringCol = count >= 30 ? "#2563eb" : (count >= 10 ? "#f59e0b" : "#16a34a");
        ctx.save();
        ctx.shadowColor = "rgba(0,0,0,0.42)";
        ctx.shadowBlur = 7;
        ctx.shadowOffsetY = 2;
        ctx.beginPath();
        ctx.arc(34, 34, 24, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.restore();
        ctx.beginPath();
        ctx.arc(34, 34, 24, 0, Math.PI * 2);
        ctx.lineWidth = 4.5;
        ctx.strokeStyle = ringCol;
        ctx.stroke();
        ctx.font = "800 20px 'Segoe UI', system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = "#0f172a";
        ctx.fillText(String(count), 34, 35);
        const img = ctx.getImageData(0, 0, size, size);
        window.map.addImage(key, { width: size, height: size, data: img.data }, { pixelRatio: 2 });
        regLabels.add(key);
        return key;
    }

    function ensureMapLayers() {
        const m = window.map;
        if (!m) return false;
        // Əgər əsas Sahə mənbələri və qatları artıq qurulubsa, peyk tile-ları yüklənərkən isStyleLoaded()=false olsa belə dərhal true qaytar!
        if (m.getSource("saha-pts-src") && m.getLayer("saha-points") && m.getSource("saha-repair-src") && m.getSource("saha-home-cluster-src")) {
            return true;
        }
        if (!m.isStyleLoaded?.() && !m.getStyle?.()) return false;
        const addSrc = id => { if (!m.getSource(id)) m.addSource(id, { type: "geojson", data: { type: "FeatureCollection", features: [] } }); };
        ["saha-polys-src", "saha-lines-src", "saha-pts-src", "saha-lbls-src", "saha-mufta-pts-src", "saha-mufta-lbls-src", "saha-cluster-src", "saha-home-cluster-src", "saha-faults-src", "saha-faults-line-src", "saha-repair-src", "saha-permits-src", "saha-tasks-src", "saha-ref-polys-src", "saha-ref-lines-src", "saha-ref-pts-src", "saha-ref-lbls-src", "saha-draft-src", "saha-verts-src", "saha-target-src", "saha-myloc-src"].forEach(addSrc);

        const addLyr = def => { if (!m.getLayer(def.id)) m.addLayer(def); };
        const DETAIL_MIN_ZOOM = 14.2;

        // Poliqonlar
        addLyr({ id: "saha-polys-fill", type: "fill", source: "saha-polys-src", paint: { "fill-color": ["coalesce", ["get", "color"], "#38bdf8"], "fill-opacity": 0.22 } });
        addLyr({ id: "saha-polys-line", type: "line", source: "saha-polys-src", paint: { "line-color": ["coalesce", ["get", "color"], "#38bdf8"], "line-width": 2.5 } });

        // Xətlər (xəttin adı nöqtələrlə üst-üstə düşmədən boşluq hissədə xəttə PARALEL yerləşir)
        addLyr({ id: "saha-lines-solid", type: "line", source: "saha-lines-src", filter: ["!=", ["get", "dash"], true], paint: { "line-color": ["get", "color"], "line-width": ["coalesce", ["get", "width"], 3.5] }, layout: { "line-cap": "round", "line-join": "round" } });
        addLyr({ id: "saha-lines-dash", type: "line", source: "saha-lines-src", filter: ["==", ["get", "dash"], true], paint: { "line-color": ["get", "color"], "line-width": 4, "line-dasharray": [2.2, 1.5] }, layout: { "line-cap": "round" } });
        addLyr({
            id: "saha-line-labels", type: "symbol", source: "saha-lines-src", minzoom: 11.5,
            filter: ["==", ["geometry-type"], "Point"],
            layout: {
                "symbol-placement": "point",
                "icon-rotate": ["coalesce", ["get", "rot"], 0],
                "icon-image": ["get", "lineLblImg"],
                "icon-rotation-alignment": "map",
                "icon-pitch-alignment": "viewport",
                "icon-keep-upright": true,
                "icon-allow-overlap": true,
                "icon-padding": 4,
                "icon-offset": [0, -10]
            }
        });

        // Fərdi nöqtələr (zoom >= 8) + mətnlər (zoom >= 12)
        addLyr({ id: "saha-points", type: "symbol", source: "saha-pts-src", minzoom: 8, layout: { "icon-image": ["get", "icon"], "icon-size": ["case", ["==", ["get", "selected"], true], 1.25, 0.95], "icon-allow-overlap": true } });
        addLyr({ id: "saha-labels", type: "symbol", source: "saha-lbls-src", minzoom: 12, layout: { "icon-image": ["get", "lblImg"], "icon-offset": [0, -22], "icon-allow-overlap": true } });

        // Optik Muftalar: gözə çarpan, aydın oxunan ölçü, zoom 15-dən sonra böyümə dayanır, heç vaxt klasterə yığılmır!
        addLyr({ id: "saha-mufta-points", type: "symbol", source: "saha-mufta-pts-src", layout: { "icon-image": ["get", "icon"], "icon-size": ["interpolate", ["linear"], ["zoom"], 8, 0.42, 12, 0.58, 15, 0.72], "icon-allow-overlap": true } });
        addLyr({ id: "saha-mufta-labels", type: "symbol", source: "saha-mufta-lbls-src", minzoom: 9.5, layout: { "icon-image": ["get", "lblImg"], "icon-size": ["interpolate", ["linear"], ["zoom"], 10, 0.72, 13, 0.88, 15, 1.02], "icon-offset": [0, -18], "icon-allow-overlap": true } });

        // Ümumi zoom (zoom < 14.2): Yalnız nöqtə adı çıxır
        addLyr({ id: "saha-cluster-ring", type: "circle", source: "saha-cluster-src", maxzoom: DETAIL_MIN_ZOOM, paint: { "circle-radius": 14, "circle-color": "rgba(245,158,11,0.24)", "circle-stroke-width": 2.5, "circle-stroke-color": "#fbbf24" } });
        addLyr({ id: "saha-cluster-dot", type: "circle", source: "saha-cluster-src", maxzoom: DETAIL_MIN_ZOOM, paint: { "circle-radius": 6, "circle-color": "#fbbf24", "circle-stroke-width": 2, "circle-stroke-color": "#111827" } });
        addLyr({ id: "saha-cluster-lbl", type: "symbol", source: "saha-cluster-src", maxzoom: DETAIL_MIN_ZOOM, layout: { "icon-image": ["get", "lblImg"], "icon-offset": [0, -24], "icon-allow-overlap": true } });
        // HOME → Baza ümumi görünüşdə GPS.az tipli klasterlər (kliklə yaxınlaşır)
        addLyr({ id: "saha-home-clusters", type: "symbol", source: "saha-home-cluster-src", layout: { "icon-image": ["get", "clImg"], "icon-allow-overlap": true } });

        addLyr({ id: "saha-draft-fill", type: "fill", source: "saha-draft-src", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": "#38bdf8", "fill-opacity": 0.2 } });
        addLyr({ id: "saha-draft-line", type: "line", source: "saha-draft-src", filter: ["==", ["geometry-type"], "LineString"], paint: { "line-color": "#fbbf24", "line-width": 3, "line-dasharray": [2, 1.2] } });
        addLyr({ id: "saha-draft-pts", type: "circle", source: "saha-draft-src", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 5, "circle-color": "#fbbf24", "circle-stroke-width": 2, "circle-stroke-color": "#111827" } });
        // QIZIL QAYDA (bütün rejimlər): seçilmiş təpə QIRMIZI (böyük), digərləri ağ + qırmızı kontur
        addLyr({ id: "saha-edit-verts", type: "circle", source: "saha-verts-src", paint: { "circle-radius": ["case", ["==", ["get", "active"], true], 8, 5.5], "circle-color": ["case", ["==", ["get", "active"], true], "#ef4444", "#ffffff"], "circle-stroke-width": 2.2, "circle-stroke-color": ["case", ["==", ["get", "active"], true], "#ffffff", "#ef4444"] } });
        addLyr({ id: "saha-target-ring", type: "circle", source: "saha-target-src", paint: { "circle-radius": ["case", ["==", ["get", "active"], true], 15, 10], "circle-color": ["case", ["==", ["get", "active"], true], "rgba(34,197,94,0.22)", "rgba(56,189,248,0.18)"], "circle-stroke-width": ["case", ["==", ["get", "active"], true], 2.5, 1.8], "circle-stroke-color": ["case", ["==", ["get", "active"], true], "#4ade80", "#38bdf8"] } });
        addLyr({ id: "saha-target-dot", type: "circle", source: "saha-target-src", paint: { "circle-radius": ["case", ["==", ["get", "active"], true], 6, 4.5], "circle-color": ["case", ["==", ["get", "active"], true], "#22c55e", "#0ea5e9"], "circle-stroke-width": 1.8, "circle-stroke-color": "#ffffff" } });
        addLyr({ id: "saha-target-lbl", type: "symbol", source: "saha-target-src", minzoom: 11, layout: { "icon-image": ["get", "lblImg"], "icon-offset": [0, -22], "icon-allow-overlap": false } });
        // Aktiv optik qəzalar — 2 mərhələli rəng: 🔴 Qəza (#ef4444) → 🟠 FO çəkildi (#f59e0b)
        addLyr({ id: "saha-faults-line", type: "line", source: "saha-faults-line-src", paint: { "line-color": ["case", ["==", ["get", "stage"], "fo_pulled"], "#f59e0b", "#ef4444"], "line-width": 4, "line-dasharray": [2.2, 1.4] }, layout: { "line-cap": "round", "line-join": "round" } });
        addLyr({ id: "saha-faults-line-lbl", type: "symbol", source: "saha-faults-line-src", layout: { "symbol-placement": "line-center", "icon-image": ["get", "lblImg"], "icon-size": 0.82, "icon-allow-overlap": true, "icon-offset": [0, -10] } });
        addLyr({ id: "saha-faults-ring", type: "circle", source: "saha-faults-src", paint: { "circle-radius": 16, "circle-color": ["match", ["get", "stage"], "fo_pulled", "rgba(245, 158, 11, 0.30)", "resolved", "rgba(22, 163, 74, 0.26)", "rgba(239, 68, 68, 0.28)"], "circle-stroke-width": 2.8, "circle-stroke-color": ["match", ["get", "stage"], "fo_pulled", "#f59e0b", "resolved", "#16a34a", "#ef4444"] } });
        addLyr({ id: "saha-faults-dot", type: "circle", source: "saha-faults-src", paint: { "circle-radius": 7.5, "circle-color": ["match", ["get", "stage"], "fo_pulled", "#f59e0b", "resolved", "#16a34a", "#ef4444"], "circle-stroke-width": 2.2, "circle-stroke-color": "#ffffff" } });
        addLyr({ id: "saha-faults-lbl", type: "symbol", source: "saha-faults-src", layout: { "icon-image": ["get", "lblImg"], "icon-offset": [0, -26], "icon-allow-overlap": true } });

        // Təmir-Bərpa gündəlik nöqtələr — Qəza rəngindən tam fərqli: Bənövşəyi (Optik #a855f7) & Çəhrayı (Enerji #ec4899)
        addLyr({ id: "saha-repair-ring", type: "circle", source: "saha-repair-src", paint: { "circle-radius": 14, "circle-color": ["case", ["==", ["get", "probType"], "Enerji"], "rgba(236, 72, 153, 0.24)", "rgba(168, 85, 247, 0.24)"], "circle-stroke-width": 2.4, "circle-stroke-color": ["case", ["==", ["get", "probType"], "Enerji"], "#ec4899", "#a855f7"] } });
        addLyr({ id: "saha-repair-dot", type: "circle", source: "saha-repair-src", paint: { "circle-radius": 6.5, "circle-color": ["case", ["==", ["get", "probType"], "Enerji"], "#ec4899", "#a855f7"], "circle-stroke-width": 2.2, "circle-stroke-color": "#ffffff" } });
        addLyr({ id: "saha-repair-lbl", type: "symbol", source: "saha-repair-src", minzoom: 10, layout: { "icon-image": ["get", "lblImg"], "icon-offset": [0, -24], "icon-allow-overlap": true } });

        // HOME → İcazə nöqtələri (qızılı-sarı #f59e0b) və Tapşırıq nöqtələri (göy #3b82f6)
        addLyr({ id: "saha-permits-ring", type: "circle", source: "saha-permits-src", paint: { "circle-radius": 13, "circle-color": "rgba(245, 158, 11, 0.22)", "circle-stroke-width": 2.2, "circle-stroke-color": "#fbbf24" } });
        addLyr({ id: "saha-permits-dot", type: "circle", source: "saha-permits-src", paint: { "circle-radius": 6, "circle-color": "#f59e0b", "circle-stroke-width": 2, "circle-stroke-color": "#ffffff" } });
        addLyr({ id: "saha-permits-lbl", type: "symbol", source: "saha-permits-src", minzoom: 10, layout: { "icon-image": ["get", "lblImg"], "icon-offset": [0, -22], "icon-allow-overlap": true } });
        addLyr({ id: "saha-tasks-ring", type: "circle", source: "saha-tasks-src", paint: { "circle-radius": 13, "circle-color": "rgba(59, 130, 246, 0.22)", "circle-stroke-width": 2.2, "circle-stroke-color": "#60a5fa" } });
        addLyr({ id: "saha-tasks-dot", type: "circle", source: "saha-tasks-src", paint: { "circle-radius": 6, "circle-color": "#3b82f6", "circle-stroke-width": 2, "circle-stroke-color": "#ffffff" } });
        addLyr({ id: "saha-tasks-lbl", type: "symbol", source: "saha-tasks-src", minzoom: 10, layout: { "icon-image": ["get", "lblImg"], "icon-offset": [0, -22], "icon-allow-overlap": true } });

        // İlkin Sxem (Yalnız Baxış / Read-Only) — İcra xətlərindən vizual fərqlənən yarı-şəffaf firuzəyi qırıq-qırıq stil
        addLyr({ id: "saha-ref-polys-fill", type: "fill", source: "saha-ref-polys-src", paint: { "fill-color": "#22d3ee", "fill-opacity": 0.14 } });
        addLyr({ id: "saha-ref-polys-line", type: "line", source: "saha-ref-polys-src", paint: { "line-color": "#22d3ee", "line-width": 2, "line-dasharray": [2.2, 1.5], "line-opacity": 0.8 } });
        addLyr({ id: "saha-ref-lines", type: "line", source: "saha-ref-lines-src", paint: { "line-color": "#22d3ee", "line-width": 3.5, "line-dasharray": [2.4, 1.6], "line-opacity": 0.78 }, layout: { "line-cap": "round", "line-join": "round" } });
        addLyr({ id: "saha-ref-line-lbls", type: "symbol", source: "saha-ref-lines-src", minzoom: 12, filter: ["==", ["geometry-type"], "Point"], layout: { "symbol-placement": "point", "icon-rotate": ["coalesce", ["get", "rot"], 0], "icon-rotation-alignment": "map", "icon-image": ["get", "lineLblImg"], "icon-size": 0.76, "icon-allow-overlap": false, "icon-offset": [0, -10] } });
        addLyr({ id: "saha-ref-pts", type: "symbol", source: "saha-ref-pts-src", layout: { "icon-image": ["get", "icon"], "icon-size": ["interpolate", ["linear"], ["zoom"], 10, 0.45, 15, 0.72], "icon-allow-overlap": true }, paint: { "icon-opacity": 0.82 } });
        addLyr({ id: "saha-ref-lbls", type: "symbol", source: "saha-ref-lbls-src", minzoom: 12, layout: { "icon-image": ["get", "lblImg"], "icon-size": 0.72, "icon-offset": [0, -18], "icon-allow-overlap": true }, paint: { "icon-opacity": 0.88 } });

        addLyr({ id: "saha-myloc-dot", type: "circle", source: "saha-myloc-src", paint: { "circle-radius": 7, "circle-color": "#3b82f6", "circle-stroke-width": 2.5, "circle-stroke-color": "#ffffff" } });
        return true;
    }

    function applyModeLayerVisibility() {
        const m = window.map;
        if (!m || !m.getStyle?.()) return;
        const isStatus = rt.mode === "status";
        const layers = m.getStyle().layers || [];
        for (let i = 0; i < layers.length; i++) {
            const lid = layers[i].id;
            let want = null;
            // "draw-*" = Status/HOME ölçmə-çəkmə aləti (tools.js) — HOME-da da görünür (ayrı yaddaş: tools.setScope("home"))
            if (/^draw-/i.test(lid)) want = (isStatus || rt.mode === "admin_home" || (rt.mode === "field" && rbac().getRole() === "optic")) ? "visible" : "none";
            else if (/^(routes|route|pmo)-/i.test(lid)) want = isStatus ? "visible" : "none";
            else if (/^saha-/i.test(lid)) want = isStatus ? "none" : "visible";
            if (!want) continue;
            try {
                if (m.getLayoutProperty(lid, "visibility") !== want) {
                    m.setLayoutProperty(lid, "visibility", want);
                }
            } catch (_) {}
        }
    }

    function refreshMap() {
        const m = window.map;
        if (!m || !ensureMapLayers()) return;

        const isHome = rt.mode === "admin_home";
        const isOptic = rbac().getRole() === "optic";
        const isFieldRole = rbac().getRole() === "field";
        const isSurveyDraftMode = rt.mode === "field" && rt.sahaSubmode === "survey" && rbac().can("viewSurvey");
        const isHomeSurveyTab = isHome && activeHomeTabs.has("surveys") && rbac().can("viewSurvey");
        const isHomeProjTab = isHome && activeHomeTabs.has("projects");
        try { window.BCG_GIS_LIB?.setMapActive?.(isHomeProjTab); } catch (_) {}
        const isHomePendTab = isHome && activeHomeTabs.has("pending");
        const isHomeDailyTab = isHome && activeHomeTabs.has("daily");
        const visProjIds = new Set(store.projects.filter(p => p.visible !== false && p.pmoId !== "optic_mufta" && p.name !== "Optik Muftalar").map(p => p.id));
        const pts = [], lbls = [], muftaPts = [], muftaLbls = [], lines = [], polys = [];
        const refPts = [], refLbls = [], refLines = [], refPolys = [];
        const projCoordsMap = new Map();

        const lineMidAndAngle = cs => {
            const segs = []; let tot = 0;
            for (let i = 1; i < cs.length; i++) { const k = Math.cos(cs[i][1] * Math.PI / 180); const dx = (cs[i][0] - cs[i - 1][0]) * k, dy = cs[i][1] - cs[i - 1][1]; const d = Math.hypot(dx, dy); segs.push([i, d, dx, dy]); tot += d; }
            if (!tot) return null;
            let acc = 0;
            for (const [i, d, dx, dy] of segs) {
                if (acc + d >= tot / 2 && d > 0) {
                    const t = (tot / 2 - acc) / d;
                    const pt = [cs[i - 1][0] + (cs[i][0] - cs[i - 1][0]) * t, cs[i - 1][1] + (cs[i][1] - cs[i - 1][1]) * t];
                    let rot = -Math.atan2(dy, dx) * 180 / Math.PI;
                    if (rot > 90) rot -= 180; if (rot < -90) rot += 180;
                    return { pt, rot };
                }
                acc += d;
            }
            return null;
        };
        const pushObjToArrays = (it, targetPts, targetLbls, targetLines, targetPolys, labelPrefix = "") => {
            const meta = getObjMeta(it.objType);
            const subName = resolveSubGroup(it.objType, it.owner);
            const sel = it.id === rt.selectedId;
            if (it.type === "point" && Array.isArray(it.coords)) {
                if (!isPointInsideAzDisplay(it.coords[0], it.coords[1])) return;
                const cat = window.BCG_SURVEY_CATALOG;
                const firstEx = (cat && Array.isArray(it.excelKeys) && it.excelKeys.length) ? cat.BY_KEY.get(it.excelKeys[0]) : null;
                const ptShape = firstEx?.shape || meta.shape || "square";
                const ptColor = itemColorOverride(it) || firstEx?.color || meta.bcgColor || "#FFFFFF";
                const ptLblText = firstEx ? `${labelPrefix}${it.name || firstEx.short || subName}` : `${labelPrefix}${subName}`;
                targetPts.push({ type: "Feature", geometry: { type: "Point", coordinates: it.coords }, properties: { id: it.id, icon: ensureMapIcon(ptShape, it.owner || "bcg", ptColor), selected: sel } });
                targetLbls.push({ type: "Feature", geometry: { type: "Point", coordinates: it.coords }, properties: { id: it.id, lblImg: ensureLabelImg(`pt_${it.id}_${ptLblText}`, ptLblText) } });
            } else if (it.type === "line" && Array.isArray(it.coords) && it.coords.length >= 2) {
                const cat = window.BCG_SURVEY_CATALOG;
                const firstEx = (cat && Array.isArray(it.excelKeys) && it.excelKeys.length) ? cat.BY_KEY.get(it.excelKeys[0]) : null;
                const lnColor = itemColorOverride(it) || firstEx?.color || meta.color || "#3b82f6";
                const lnDash = firstEx ? Boolean(firstEx.dash) : Boolean(meta.dash);
                const lnMeters = Math.round(lineMeters(it.coords));
                const lnLabel = firstEx ? `${labelPrefix}${it.name} (${lnMeters} m)` : `${labelPrefix}${subName} (${lnMeters} m)`;
                targetLines.push({
                    type: "Feature",
                    geometry: { type: "LineString", coordinates: it.coords },
                    properties: {
                        id: it.id,
                        color: lnColor,
                        width: meta.width || 4,
                        dash: lnDash,
                        lineLblImg: ensureLabelImg(`ln_${it.id}_${lnLabel}`, lnLabel, lnColor)
                    }
                });
                // Xəttin ADI: uzunluğun ortasında, xəttə paralel — qısa xətlərdə də həmişə görünür
                const lm = lineMidAndAngle(it.coords);
                if (lm) targetLines.push({ type: "Feature", geometry: { type: "Point", coordinates: lm.pt }, properties: { id: it.id, rot: lm.rot, lineLblImg: ensureLabelImg(`ln_${it.id}_${lnLabel}`, lnLabel, lnColor) } });
            } else if (it.type === "polygon" && Array.isArray(it.coords) && it.coords.length >= 3) {
                targetPolys.push({
                    type: "Feature",
                    geometry: { type: "Polygon", coordinates: [[...it.coords, it.coords[0]]] },
                    properties: { id: it.id, color: itemColorOverride(it) || meta.color || "#38bdf8" }
                });
            }
        };

        if (isSurveyDraftMode) {
            // SAHƏ → 2) NÖQTƏ TƏYİNİ: Yalnız ilkin baxış qaralaması görünür (İcra obyektlərinə QARIŞMIR!)
            (store.surveyDraftItems || []).forEach(it => {
                if (it.visible === false) return;
                pushObjToArrays(it, pts, lbls, lines, polys);
            });
            const lk = store.config?.svLink; // v196: Avicom nöqtəsi üçün artıq göndərilmiş iş də görünür
            if (lk) (store.surveys || []).forEach(sv => {
                if (!sv || sv.point_name !== linkPtName(lk) || sv.project_title !== linkProjTitle(lk)) return;
                (sv.items || []).forEach(it => { if (it && it.visible !== false) pushObjToArrays(it, pts, lbls, lines, polys); });
            });
        } else {
            if (isHomeSurveyTab) {
                // HOME → 📁 NÖQTƏ TƏYİNİ: 3-səviyyəli checkbox (Layihə → Nöqtə → Alt-qovluq) filtri ilə göstər
                const visMap = store.surveyVis || { proj: {}, sub: {} };
                (store.surveys || []).forEach(sv => {
                    if (!sv || sv.visible === false) return;
                    const pTitle = sv.project_title || "Ümumi";
                    if (visMap.proj && visMap.proj[pTitle] === false) return;
                    (sv.items || []).forEach(it => {
                        if (!it || it.visible === false) return;
                        const subName = resolveSubGroup(it.objType, it.owner);
                        if (visMap.sub && visMap.sub[`${sv.id}||${subName}`] === false) return;
                        pushObjToArrays(it, pts, lbls, lines, polys);
                    });
                });
            }
            const showInventoryOnMap = !isHome || isHomeProjTab || isHomePendTab;
            if (showInventoryOnMap) {
                store.items.forEach(it => {
                    const isMuftaItem = /^mufta/i.test(it.objType || "") || it.sourceRole === "optic";
                    if (it.visible === false) return;
                    if (isOptic) {
                        if (!isMuftaItem) return;
                        const ov = store.opticVis || {};
                        const wM = isWaitingMufta(it);
                        if (wM && ov.waiting === false) return;
                        if (!wM && ov.done === false) return;
                        if (!Array.isArray(it.coords) || !opticCanSeeCoord(it.coords[0], it.coords[1])) return;
                    } else if (isFieldRole) {
                        if (it.sourceRole === "optic" || !visProjIds.has(it.projectId)) return;
                    } else if (isHome) {
                        const isApproved = it.approvalStatus === "map_ok" || it.verified;
                        if (isMuftaItem) {
                            if (!isHomeProjTab) return;
                        } else if (isApproved) {
                            if (!isHomeProjTab || !visProjIds.has(it.projectId)) return;
                        } else {
                            if (!isHomePendTab) return;
                        }
                    } else {
                        if (!visProjIds.has(it.projectId)) return;
                    }
                    const meta = getObjMeta(it.objType);
                    const sel = it.id === rt.selectedId;

                    if (isMuftaItem && it.type === "point" && Array.isArray(it.coords)) {
                        if (!isPointInsideAzDisplay(it.coords[0], it.coords[1])) return;
                        const waiting = isWaitingMufta(it);
                        const ownTag = it.owner === "other" ? "AZRC" : "BCG";
                        const mLabel = waiting ? `⏳ ${it.name} (Gözləyir)` : `${it.name} (${ownTag})`;
                        const iconCol = waiting ? "#f59e0b" : (meta.bcgColor || "#FFFFFF");
                        const iconOwn = waiting ? "bcg" : (it.owner || "bcg");
                        muftaPts.push({ type: "Feature", geometry: { type: "Point", coordinates: it.coords }, properties: { id: it.id, icon: ensureMapIcon(meta.shape || "triangle", iconOwn, iconCol), selected: sel } });
                        muftaLbls.push({ type: "Feature", geometry: { type: "Point", coordinates: it.coords }, properties: { id: it.id, lblImg: ensureLabelImg(`mft_${waiting ? "w_" : ""}${it.id}`, mLabel) } });
                        return;
                    }

                    if (!projCoordsMap.has(it.projectId)) projCoordsMap.set(it.projectId, []);
                    if (it.type === "point" && Array.isArray(it.coords)) projCoordsMap.get(it.projectId).push(it.coords);
                    else if (Array.isArray(it.coords) && it.coords.length >= 2) projCoordsMap.get(it.projectId).push(it.coords[0]);
                    if (isHome && activeAdminHomeTab === "projects" && it.type === "line") {
                        const isFo = /^cable(12|24|48)$/i.test(it.objType || "") || (Array.isArray(it.excelKeys) && it.excelKeys.some(k => /^fo(12|24|48)/i.test(k)));
                        if (isFo) {
                            if (store.homeVis?.allLines === false) return;
                            const fSub = resolveSubGroup(it.objType, it.owner);
                            if (store.homeVis?.foSub && store.homeVis.foSub[fSub] === false) return;
                        }
                    }
                    pushObjToArrays(it, pts, lbls, lines, polys);
                });
            }

            // İcra rejimində aktiv "İlkin Sxem (Yalnız Baxış)" qatı (tam read-only!)
            if (rt.mode === "field" && rt.sahaSubmode === "exec" && rt.activeRefSurveyId && rbac().can("viewSurvey")) {
                const refSv = (store.surveys || []).find(s => s.id === rt.activeRefSurveyId);
                if (refSv) {
                    (refSv.items || []).forEach(it => pushObjToArrays(it, refPts, refLbls, refLines, refPolys, "[İlkin] "));
                }
            }
        }

        const useHomeCluster = isHome && activeAdminHomeTab === "projects" && !rt.editingInventoryProjId && (m.getZoom?.() || 0) < 13.2;
        const homeClusterFeats = [];
        let outPts = pts, outLbls = lbls, outMuftaPts = muftaPts, outMuftaLbls = muftaLbls;
        if (useHomeCluster) {
            const allClusterable = [...pts, ...muftaPts];
            const RADIUS_PX = 52;
            const clusters = [];
            allClusterable.forEach(f => {
                const c = f?.geometry?.coordinates;
                if (!Array.isArray(c) || c.length < 2) return;
                let px;
                try { px = m.project(c); } catch (_) { return; }
                let hit = null;
                for (let i = 0; i < clusters.length; i++) {
                    const cl = clusters[i];
                    const dx = cl.px - px.x, dy = cl.py - px.y;
                    if (dx * dx + dy * dy <= RADIUS_PX * RADIUS_PX) { hit = cl; break; }
                }
                if (hit) {
                    hit.coords.push(c);
                    hit.sumLng += c[0]; hit.sumLat += c[1];
                    hit.px = (hit.px * (hit.coords.length - 1) + px.x) / hit.coords.length;
                    hit.py = (hit.py * (hit.coords.length - 1) + px.y) / hit.coords.length;
                } else {
                    clusters.push({ coords: [c], sumLng: c[0], sumLat: c[1], px: px.x, py: px.y, singleFeat: f });
                }
            });
            outPts = []; outLbls = []; outMuftaPts = []; outMuftaLbls = [];
            clusters.forEach((cl, idx) => {
                if (cl.coords.length === 1) {
                    const f = cl.singleFeat;
                    if (muftaPts.includes(f)) outMuftaPts.push(f);
                    else outPts.push(f);
                } else {
                    const avgLng = cl.sumLng / cl.coords.length;
                    const avgLat = cl.sumLat / cl.coords.length;
                    const minLng = Math.min(...cl.coords.map(x => x[0]));
                    const maxLng = Math.max(...cl.coords.map(x => x[0]));
                    const minLat = Math.min(...cl.coords.map(x => x[1]));
                    const maxLat = Math.max(...cl.coords.map(x => x[1]));
                    homeClusterFeats.push({
                        type: "Feature",
                        geometry: { type: "Point", coordinates: [avgLng, avgLat] },
                        properties: {
                            clId: `hcl_${idx}`,
                            count: cl.coords.length,
                            clImg: ensureHomeClusterImg(cl.coords.length),
                            bbox: JSON.stringify([minLng, minLat, maxLng, maxLat])
                        }
                    });
                }
            });
        }

        m.getSource("saha-home-cluster-src")?.setData({ type: "FeatureCollection", features: homeClusterFeats });
        m.getSource("saha-pts-src").setData({ type: "FeatureCollection", features: outPts });
        m.getSource("saha-lbls-src").setData({ type: "FeatureCollection", features: outLbls });
        m.getSource("saha-mufta-pts-src")?.setData({ type: "FeatureCollection", features: outMuftaPts });
        m.getSource("saha-mufta-lbls-src")?.setData({ type: "FeatureCollection", features: outMuftaLbls });
        m.getSource("saha-lines-src").setData({ type: "FeatureCollection", features: lines });
        m.getSource("saha-polys-src").setData({ type: "FeatureCollection", features: polys });
        m.getSource("saha-ref-pts-src")?.setData({ type: "FeatureCollection", features: refPts });
        m.getSource("saha-ref-lbls-src")?.setData({ type: "FeatureCollection", features: refLbls });
        m.getSource("saha-ref-lines-src")?.setData({ type: "FeatureCollection", features: refLines });
        m.getSource("saha-ref-polys-src")?.setData({ type: "FeatureCollection", features: refPolys });

        // Ümumi zoom (zoom < 14.2) üçün YALNIZ nöqtənin adı çıxsın (optikçidə və HOME Baza klasterində gizlənir)
        const activeSub = !isOptic ? getSubPoints(store.config.activePmoProjId, store.config.activeRayonId).find(s => String(s.id) === String(store.config.activeSubId)) : null;
        const clusterFeats = [];
        if (!isOptic && !useHomeCluster) {
            projCoordsMap.forEach((coordsList, pid) => {
                if (!coordsList.length) return;
                const prj = store.projects.find(p => p.id === pid);
                if (!prj) return;
                const avgLng = coordsList.reduce((s, c) => s + c[0], 0) / coordsList.length;
                const avgLat = coordsList.reduce((s, c) => s + c[1], 0) / coordsList.length;
                const savedPtLbl = store.items.find(it => it.projectId === pid && it.pointLabel)?.pointLabel || "";
                const isActPrj = String(store.config.activePmoProjId || "") === String(prj.pmoId) || String(store.config.activePmoProjId || "") === `custom:${prj.id}`;
                const clusterTitle = (isActPrj && activeSub?.label) ? activeSub.label : (savedPtLbl || prj.name);
                clusterFeats.push({
                    type: "Feature",
                    geometry: { type: "Point", coordinates: [avgLng, avgLat] },
                    properties: { projectId: pid, lblImg: ensureLabelImg(`cl_${pid}`, clusterTitle, "#fbbf24") }
                });
            });
            // Əgər hələ obyekt çəkilməyibsə amma nöqtə seçilibsə, ümumi zoom-da həmin nöqtənin öz adını göstər
            if (!clusterFeats.length && activeSub?.coords) {
                clusterFeats.push({
                    type: "Feature",
                    geometry: { type: "Point", coordinates: activeSub.coords },
                    properties: { lblImg: ensureLabelImg(`cl_sub_${activeSub.id}`, activeSub.label, "#4ade80") }
                });
            }
        }
        m.getSource("saha-cluster-src").setData({ type: "FeatureCollection", features: clusterFeats });

        // Draft
        const dFeats = [];
        if (rt.draftPts.length) {
            rt.draftPts.forEach(p => dFeats.push({ type: "Feature", geometry: { type: "Point", coordinates: p }, properties: {} }));
            if (rt.draftPts.length >= 2) dFeats.push({ type: "Feature", geometry: { type: "LineString", coordinates: rt.draftPts }, properties: {} });
            if (rt.placeTool === "polygon" && rt.draftPts.length >= 3) {
                dFeats.push({ type: "Feature", geometry: { type: "Polygon", coordinates: [[...rt.draftPts, rt.draftPts[0]]] }, properties: {} });
            }
        }
        m.getSource("saha-draft-src").setData({ type: "FeatureCollection", features: dFeats });

        // Edit draggable handles (İcra, Nöqtə Təyini qaralaması və Admin HOME Nöqtə Təyini redaktəsi)
        const vFeats = [];
        if (rt.editingId) {
            const ed = findEditableItem(rt.editingId);
            if (ed && ed.type === "point" && Array.isArray(ed.coords)) {
                vFeats.push({ type: "Feature", geometry: { type: "Point", coordinates: ed.coords }, properties: { idx: 0, active: true } });
            } else if (ed && (ed.type === "line" || ed.type === "polygon") && Array.isArray(ed.coords)) {
                ed.coords.forEach((p, idx) => vFeats.push({ type: "Feature", geometry: { type: "Point", coordinates: p }, properties: { idx, active: idx === rt.editVertIdx } }));
            }
        }
        m.getSource("saha-verts-src").setData({ type: "FeatureCollection", features: vFeats });

        // Sahə rejimində YALNIZ konkret seçilmiş nöqtə (activeSubId) yaşıl hədəf kimi görünsün — sönülü qovluqlarda artıq mavi nöqtələr çıxmasın!
        const targetFeats = [];
        const actSubId = String(store.config.activeSubId || "");
        if (!isOptic && rt.mode === "field" && actSubId && store.config.activePmoProjId && !String(store.config.activePmoProjId).startsWith("custom:")) {
            const subObj = getSubPoints(store.config.activePmoProjId, store.config.activeRayonId).find(s => String(s.id) === actSubId);
            if (subObj?.coords) {
                targetFeats.push({
                    type: "Feature",
                    geometry: { type: "Point", coordinates: subObj.coords },
                    properties: { active: true, lblImg: ensureLabelImg(`tgt_a_${subObj.id}`, subObj.label, "#4ade80") }
                });
            }
        }
        m.getSource("saha-target-src").setData({ type: "FeatureCollection", features: targetFeats });

        // Aktiv optik qəzalar: HOME Qəza tabında və Optikçidə aktiv qəza qovluqlarına görə (yalnız Azərbaycan/RM daxili!)
        const ovOpt = store.opticVis || {};
        const showActiveFaults = isHomeDailyTab || (isOptic && rt.mode === "field");
        const activeFltList = showActiveFaults
            ? (store.faults || []).filter(f => {
                if (!f || f.status !== "active" || !Number.isFinite(Number(f.lat)) || !Number.isFinite(Number(f.lng))) return false;
                if (!isPointInsideAzDisplay(Number(f.lng), Number(f.lat))) return false;
                if (isOptic) {
                    const stg = getFaultStage(f);
                    if (stg === "fo_pulled" && ovOpt.foReady === false) return false;
                    if (stg !== "fo_pulled" && ovOpt.redActive === false) return false;
                    if (!opticCanSeeCoord(Number(f.lng), Number(f.lat))) return false;
                }
                return true;
            })
            : [];
        const faultFeats = activeFltList.map(f => {
            const stg = getFaultStage(f);
            const prefix = stg === "fo_pulled" ? "🟠 FO çəkildi" : "🔴 Qəza";
            return {
                type: "Feature",
                geometry: { type: "Point", coordinates: [Number(f.lng), Number(f.lat)] },
                properties: { id: f.id, stage: stg, lblImg: ensureLabelImg(`flt_${stg}_${f.id}`, `${prefix}${f.tsh_no ? " · " + f.tsh_no : ""}`) }
            };
        });
        // Optikçi: "🚨 Qəza (Arxiv)" qovluğunun ☑-i yanılı olanda həll olunmuş qəzalar yaşıl işarə ilə (yalnız AZ + öz RM)
        if (isOptic && rt.mode === "field" && ovOpt.archive === true) {
            const activeIds = new Set(activeFltList.map(f => f.id));
            getOpticArchivedFaults().forEach(f => {
                if (!f || activeIds.has(f.id) || f.status !== "resolved") return;
                const lng = Number(f.lng), lat = Number(f.lat);
                if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
                if (!isPointInsideAzDisplay(lng, lat) || !opticCanSeeCoord(lng, lat)) return;
                faultFeats.push({
                    type: "Feature",
                    geometry: { type: "Point", coordinates: [lng, lat] },
                    properties: { id: f.id, stage: "resolved", archived: true, lblImg: ensureLabelImg(`flt_resolved_${f.id}`, `🟢 Arxiv${f.tsh_no ? " · " + f.tsh_no : ""}`) }
                });
            });
        }
        const faultLineFeats = [];
        activeFltList.forEach(f => {
            const { route } = unpackFaultNote(f.note);
            const stg = getFaultStage(f);
            if (Array.isArray(route) && route.length >= 2) {
                const mLen = Math.round(lineMeters(route));
                faultLineFeats.push({
                    type: "Feature",
                    geometry: { type: "LineString", coordinates: route },
                    properties: { id: f.id, stage: stg, lblImg: ensureLabelImg(`fltl_${stg}_${f.id}`, `${stg === "fo_pulled" ? "🟠 FO xətti" : "🔴 Qəza xətti"} (${mLen} m)`) }
                });
            }
        });
        m.getSource("saha-faults-src")?.setData({ type: "FeatureCollection", features: faultFeats });
        m.getSource("saha-faults-line-src")?.setData({ type: "FeatureCollection", features: faultLineFeats });

        // Təmir-Bərpa gündəlik nöqtələr (HOME-da hamısı; Optikçidə sol Təmir-Bərpa qovluğu açıq olanda öz RM-i!)
        const showRepairs = (isHome && store.homeVis?.repairs !== false) || (isOptic && rt.mode === "field" && ovOpt.repairs !== false);
        const repairFeats = showRepairs ? (store.tasks || [])
            .filter(t => {
                if (!t || t.target_role !== "repair" || t.status === "done") return false;
                if (!Number.isFinite(Number(t.lat)) || !Number.isFinite(Number(t.lng))) return false;
                if (!isPointInsideAzDisplay(Number(t.lng), Number(t.lat))) return false;
                if (isOptic) {
                    const meta = parseRepairMeta(t);
                    if (meta.probType !== "Optik") return false;
                    if (!opticCanSeeCoord(Number(t.lng), Number(t.lat))) return false;
                }
                return true;
            })
            .map(t => {
                const meta = parseRepairMeta(t);
                const isEn = meta.probType === "Enerji";
                const col = isEn ? "#ec4899" : "#a855f7";
                const lbl = `${isEn ? "⚡" : "🛠️"} ${t.title || "Təmir-Bərpa"}${meta.ptType ? ` (${meta.ptType})` : ""}`;
                return {
                    type: "Feature",
                    geometry: { type: "Point", coordinates: [Number(t.lng), Number(t.lat)] },
                    properties: { id: t.id, probType: meta.probType, lblImg: ensureLabelImg(`rep_${t.id}_${lbl}`, lbl, col) }
                };
            }) : [];
        m.getSource("saha-repair-src")?.setData({ type: "FeatureCollection", features: repairFeats });

        // HOME → İcazə nöqtələri xəritədə (🚧)
        const showPermitsMap = isHome && store.homeVis?.permits !== false;
        const permitFeats = showPermitsMap ? (store.permits || [])
            .filter(p => p && p.status !== "closed" && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)) && isPointInsideAzDisplay(Number(p.lng), Number(p.lat)))
            .map(p => ({
                type: "Feature",
                geometry: { type: "Point", coordinates: [Number(p.lng), Number(p.lat)] },
                properties: { id: p.id, lblImg: ensureLabelImg(`prm_${p.id}`, `🚧 ${p.project_title || "İcazə"} (${p.authority || ""})`) }
            })) : [];
        m.getSource("saha-permits-src")?.setData({ type: "FeatureCollection", features: permitFeats });

        // HOME & Optikçi → Tapşırıq nöqtələri xəritədə (📋)
        const showTasksMap = (isHome && store.homeVis?.tasks !== false) || (isOptic && rt.mode === "field" && ovOpt.tasks !== false);
        const taskFeats = showTasksMap ? (store.tasks || [])
            .filter(t => {
                if (!t || t.target_role === "repair" || t.status === "done") return false;
                if (!Number.isFinite(Number(t.lat)) || !Number.isFinite(Number(t.lng))) return false;
                if (!isPointInsideAzDisplay(Number(t.lng), Number(t.lat))) return false;
                if (isOptic) {
                    if (t.target_role !== "optic") return false;
                    if (!opticCanSeeCoord(Number(t.lng), Number(t.lat))) return false;
                }
                return true;
            })
            .map(t => ({
                type: "Feature",
                geometry: { type: "Point", coordinates: [Number(t.lng), Number(t.lat)] },
                properties: { id: t.id, lblImg: ensureLabelImg(`tsk_${t.id}`, `📋 ${t.title || "Tapşırıq"}`) }
            })) : [];
        m.getSource("saha-tasks-src")?.setData({ type: "FeatureCollection", features: taskFeats });

        // My GPS
        m.getSource("saha-myloc-src").setData({ type: "FeatureCollection", features: rt.myLoc ? [{ type: "Feature", geometry: { type: "Point", coordinates: [rt.myLoc.lng, rt.myLoc.lat] }, properties: {} }] : [] });

        applyModeLayerVisibility();
    }

    function snapPoint(lngLat) {
        if (!rt.placeSnap) return lngLat;
        let best = lngLat, bestD = SNAP_METERS;
        store.items.forEach(it => {
            if (it.visible === false) return;
            if (it.type === "point" && Array.isArray(it.coords)) {
                const d = haversineM(lngLat, it.coords);
                if (d < bestD) { bestD = d; best = it.coords.slice(); }
            } else if (it.type === "line" && Array.isArray(it.coords) && it.coords.length >= 2) {
                // Yarımçıq kabelin başlanğıc və son ucuna da Snap (davam etmək üçün)
                [it.coords[0], it.coords[it.coords.length - 1]].forEach(ep => {
                    const d = haversineM(lngLat, ep);
                    if (d < bestD) { bestD = d; best = ep.slice(); }
                });
            }
        });
        // Aktiv seçilmiş PMO nöqtəsinə də Snap dəstəyi
        const activeSub = getSubPoints(store.config.activePmoProjId, store.config.activeRayonId).find(s => String(s.id) === String(store.config.activeSubId));
        if (activeSub?.coords) {
            const d = haversineM(lngLat, activeSub.coords);
            if (d < bestD) { bestD = d; best = activeSub.coords.slice(); }
        }
        return best;
    }

    /* ========================================================================
       5) DOM İNŞASI (YALNIZ REAL İŞLƏYƏN ELEMENTLƏR — ZERO CLUTTER)
       ======================================================================== */
    function buildDOM() {
        const stage = document.getElementById("mapStage") || document.querySelector(".map-stage") || document.body;

        stage.insertAdjacentHTML("beforeend", `
            <div class="saha-map-float-left">
                <button class="saha-side-toggle" id="sahaSideToggle" title="Sol paneli aç"><i class="fa-solid fa-bars"></i></button>
                <button class="saha-side-toggle side-caret" id="sahaSideCaret" title="Sol paneli aç / bağla"><i class="fa-solid fa-caret-right"></i></button>
                <button class="saha-side-toggle undo-fab" id="sahaFloatUndoBtn" hidden title="Son əməliyyatı geri qaytar (Undo)"><i class="fa-solid fa-rotate-left"></i></button>
            </div>

            <button class="mm-add-fab" id="mmAddFab" title="Nöqtə / Xətt əlavə et">+<i class="fa-solid fa-location-dot" style="font-size:16px"></i></button>

            <div class="mm-sel-bar" id="mmSelBar">
                <div class="mm-sel-info">
                    <strong id="mmSelName">—</strong>
                    <small id="mmSelMeta">—</small>
                </div>
                <div class="mm-sel-actions">
                    <button id="mmSelEdit" style="width:auto;padding:0 10px;gap:5px;background:rgba(245,158,11,0.22);color:#fbbf24;font-size:12.5px;font-weight:700" title="Redaktə et / Xəritədə sürüşdür"><i class="fa-solid fa-pen"></i> Edit</button>
                    <button id="mmSelDup" title="Dublikat yarat"><i class="fa-regular fa-copy"></i></button>
                    <a id="mmSelNav" href="#" target="_blank" rel="noopener" title="Google Maps"><i class="fa-solid fa-diamond-turn-right"></i></a>
                    <button id="mmSelDel" class="danger" title="Sil"><i class="fa-solid fa-trash"></i></button>
                </div>
            </div>

            <div class="mm-arc-tools" id="mmArcTools">
                <button class="mm-arc-btn active" data-tool="marker" title="Nöqtə"><i class="fa-solid fa-location-dot"></i></button>
                <button class="mm-arc-btn" data-tool="line" title="Xətt / Kabel"><i class="fa-solid fa-bezier-curve"></i></button>
                <button class="mm-arc-btn" data-tool="polygon" title="Poliqon"><i class="fa-solid fa-draw-polygon"></i></button>
                <button class="mm-arc-btn" data-tool="optic_mufta" hidden title="Mufta qoy (Optikçi)"><i class="fa-solid fa-plug"></i></button>
                <button class="mm-arc-btn" data-tool="optic_fault" hidden title="Qəza bildir (Optikçi)" style="color:#fca5a5"><i class="fa-solid fa-triangle-exclamation"></i></button>
            </div>

            <div class="mm-reticle">
                <i class="fa-solid fa-location-dot mm-ret-pin"></i>
            </div>

            <div class="mm-place-confirm">
                <div class="mm-place-subbar" id="mmPlaceSubbar"></div>
                <div class="mm-place-bottom-row">
                    <div class="mm-coord-wrap">
                        <span class="mm-coord-box" id="mmCoordBox">—</span>
                        <button class="mm-coord-btn" id="mmCopyCoordBtn" title="Mərkəz koordinatını kopyala"><i class="fa-regular fa-copy"></i></button>
                        <input class="mm-coord-inp" id="mmGoCoordInp" placeholder="Konum yaz (40.40, 49.86)">
                        <button class="mm-coord-btn" id="mmGoCoordBtn" title="Yazılan koordinata get"><i class="fa-solid fa-magnifying-glass"></i></button>
                    </div>
                    <div class="mm-place-btns">
                        <button class="mm-confirm-btn" id="mmPlaceCancel">Cancel</button>
                        <button class="mm-confirm-btn undopt" id="mmPlaceUndoPt" hidden title="Son nöqtəni geri çək">−</button>
                        <button class="mm-confirm-btn addpt" id="mmPlaceAddPt" hidden title="Nöqtə əlavə et">+</button>
                        <button class="mm-confirm-btn ok" id="mmPlaceOk">OK</button>
                    </div>
                </div>
            </div>
        `);

        document.body.insertAdjacentHTML("beforeend", `
            <aside class="saha-side" id="sahaSide">
                <div class="saha-side-top">
                    <button class="saha-top-btn" id="sahaSideHideBtn" title="Sol paneli gizlət"><i class="fa-solid fa-angles-left"></i> Panel</button>
                    <button class="saha-top-btn" id="sahaSideUndoBtn" disabled title="Silinən və ya dəyişdirilən son əməliyyatı geri qaytar"><i class="fa-solid fa-rotate-left"></i></button>
                    <button class="saha-top-btn" id="sahaSearchBtn" style="flex:0 0 auto;padding:6px 8px" title="Qlobal axtarış (Ctrl+K)"><i class="fa-solid fa-magnifying-glass"></i></button>
                    <button class="saha-top-btn" id="sahaSunModeBtn" style="flex:0 0 auto;padding:6px 8px" title="Günəş / Tünd tema keçidi"><i class="fa-solid fa-sun"></i></button>
                    <button class="saha-top-btn" id="sahaManualRefreshBtn" style="flex:0 0 auto;padding:6px 8px" title="Bazadan canlı yenilə"><i class="fa-solid fa-arrows-rotate"></i></button>
                    <button class="saha-top-btn" id="sahaOpticPushBtn" hidden style="flex:0 0 auto;padding:6px 8px" title="Bildirişlər: FO çəkildi + səhər hava təhlükəsizliyi xəbərdarlığı"><i class="fa-solid fa-bell"></i></button>
                </div>
                <div class="saha-submode-bar" id="sahaSubmodeBar">
                    <button class="saha-submode-btn active" data-saha-sub="exec" title="Gündəlik icra işləri">1) İcra</button>
                    <button class="saha-submode-btn" data-saha-sub="survey" title="İlkin baxış / Qiymət təklifi sxemi">2) Nöqtə Təyini</button>
                </div>
                <div class="saha-picker-box">
                    <div class="saha-sel-row">
                        <select class="saha-sel" id="sahaSelProj"></select>
                        <button class="saha-gps-mini" id="sahaNewProjQuickBtn" title="Yeni layihə / qovluq yarat" style="color:#4ade80;border-color:rgba(74,222,128,0.45)"><i class="fa-solid fa-folder-plus"></i></button>
                    </div>
                    <div class="saha-sel-row">
                        <select class="saha-sel" id="sahaSelRayon"></select>
                    </div>
                    <div class="saha-sel-row">
                        <select class="saha-sel" id="sahaSelPoint"></select>
                        <button class="saha-gps-mini" id="sahaNearestGps" title="Ən yaxın nöqtə (GPS)"><i class="fa-solid fa-location-crosshairs"></i></button>
                    </div>
                    <div class="saha-survey-manual" id="sahaSurveyManual">
                        <input class="saha-sel" id="sahaSurveyProjInp" placeholder="Layihə adı (əllə yazın və ya yuxarıdan seçin)">
                        <input class="saha-sel" id="sahaSurveyPtInp" placeholder="Nöqtə adı / TŞ (məs. 34TŞ-002 — Nizami küç.)">
                    </div>
                </div>
                <div class="saha-tree-wrap" id="sahaTreeWrap"></div>
                <div class="saha-side-foot" id="sahaSideFoot">
                    <button class="saha-foot-btn primary" id="sahaSendFieldBtn" hidden><i class="fa-solid fa-cloud-arrow-up"></i> Bazaya göndər</button>
                    <button class="saha-foot-btn primary" id="sahaSendSurveyBtn" hidden style="background:#0891b2;border-color:#22d3ee"><i class="fa-solid fa-compass-drafting"></i> Nöqtə təyinini bazaya göndər</button>
                    <button class="saha-foot-btn" id="sahaPermitReqBtn" hidden style="border-color:rgba(251,191,36,0.48);color:#fde68a"><i class="fa-solid fa-road-barrier"></i> İcazə tələbi</button>
                    <button class="saha-foot-btn" id="sahaOpenHomeSurveysBtn" hidden style="border-color:rgba(34,211,238,0.45);color:#67e8f9"><i class="fa-solid fa-folder-open"></i> Nöqtə Təyini (Baxış)</button>
                    <button class="saha-foot-btn primary" id="sahaOpticMuftaBtn" hidden><i class="fa-solid fa-plug"></i> Mufta Göndər</button>
                    <button class="saha-foot-btn danger-btn" id="sahaOpticFaultBtn" hidden><i class="fa-solid fa-triangle-exclamation"></i> Qəza bildir</button>
                    <button class="saha-foot-btn warn-btn" id="sahaSyncQueueBtn" hidden><i class="fa-solid fa-rotate"></i> Sinxronizasiya</button>
                    <button class="saha-foot-btn" id="sahaJournalBtn" hidden><i class="fa-solid fa-book"></i> Jurnal</button>
                    <button class="saha-foot-btn" id="sahaImportKmzBtn" hidden><i class="fa-solid fa-file-import"></i> KMZ İdxal</button>
                    <button class="saha-foot-btn primary" id="sahaExportKmz" hidden><i class="fa-solid fa-file-zipper"></i> Hazır KMZ</button>
                </div>
            </aside>

            <div class="saha-ref-card" id="sahaRefSurveyCard" hidden></div>

            <div class="ah-survey-edit-bar" id="ahSurveyEditBar" hidden>
                <span id="ahSurveyEditLbl">✏️ Nöqtə Təyini Redaktəsi</span>
                <button class="saha-foot-btn primary" id="ahSurveyEditSaveBtn" style="height:28px;padding:0 10px"><i class="fa-solid fa-check"></i> Yadda saxla</button>
                <button class="saha-foot-btn" id="ahSurveyEditCancelBtn" style="height:28px;padding:0 10px">Bitir</button>
            </div>

            <div class="saha-edit-win" id="sahaEditWin" hidden>
                <div class="saha-edit-head"><span id="sahaEditTitle">Redaktə</span><button class="saha-node-kmz" id="sahaEditClose">✕</button></div>
                <div class="saha-edit-body" id="sahaEditBody"></div>
            </div>

            <div class="saha-modal-bg" id="sahaKmzModal" hidden>
                <div class="saha-modal-card" style="width:min(460px,100%);max-height:85vh;display:flex;flex-direction:column">
                    <div class="saha-edit-head"><span id="sahaModalTitle">KMZ İxracı</span><button class="saha-node-kmz" id="sahaKmzClose">✕</button></div>
                    <div class="saha-edit-body" id="sahaKmzBody" style="overflow-y:auto"></div>
                </div>
            </div>

            <div class="bcg-search-backdrop" id="bcgSearchModal" hidden>
                <div class="bcg-search-dialog">
                    <div class="bcg-search-head">
                        <i class="fa-solid fa-magnifying-glass"></i>
                        <input class="bcg-search-input" id="bcgSearchInput" placeholder="TŞ, Mufta, Layihə, Qəza, Mühəndis axtar..." autocomplete="off">
                        <button class="bcg-search-close" id="bcgSearchClose" title="Bağla (Esc)">✕</button>
                    </div>
                    <div class="bcg-search-chips" id="bcgSearchChips">
                        <button class="bcg-search-chip active" data-sf="all">Hamısı</button>
                        <button class="bcg-search-chip" data-sf="mufta">Muftalar</button>
                        <button class="bcg-search-chip" data-sf="fault">Qəzalar</button>
                        <button class="bcg-search-chip" data-sf="item">Obyektlər</button>
                        <button class="bcg-search-chip" data-sf="survey">Nöqtə Təyini</button>
                    </div>
                    <div class="bcg-search-list" id="bcgSearchList"></div>
                </div>
            </div>

            <div class="admin-home-top" id="adminHomeTop">
                <div class="ah-tabs" id="ahTabs">
                    <button class="ah-tab" id="ahDrawerToggle" title="Siyahını aç/bağla"><i class="fa-solid fa-bars"></i></button>
                    <button class="ah-tab" id="ahBackFieldBtn" hidden style="border-color:rgba(56,189,248,0.5);color:#67e8f9"><i class="fa-solid fa-arrow-left"></i> Sahə</button>
                    <span class="ah-sep" aria-hidden="true"></span>
                    <button class="ah-tab active" data-ahtab="projects"><i class="fa-solid fa-database"></i> Baza <span class="ah-cnt" id="ahCntProj">0</span></button>
                    <button class="ah-tab" data-ahtab="pending"><i class="fa-solid fa-clipboard-check" style="color:#fbbf24"></i> <span class="ah-lbl">Təsdiq</span> <span class="ah-cnt" id="ahCntPend">0</span></button>
                    <button class="ah-tab" data-ahtab="daily"><i class="fa-solid fa-triangle-exclamation" style="color:#fca5a5"></i> <span class="ah-lbl">Qəza / Gündəlik</span> <span class="ah-cnt" id="ahCntFault">0</span></button>
                    <button class="ah-tab" data-ahtab="surveys" id="ahTabSurveys"><i class="fa-solid fa-compass-drafting" style="color:#38bdf8"></i> <span class="ah-lbl">Nöqtə Təyini</span> <span class="ah-cnt" id="ahCntSurvey">0</span></button>
                    <span class="ah-sep" aria-hidden="true"></span>
                    <button class="ah-tab" id="ahOpenTasksBtn" data-ahtab="tasks" title="Sahə və Optikçi iş tapşırıqları"><i class="fa-solid fa-list-check" style="color:#c084fc"></i> <span class="ah-lbl ah-lbl2">Tapşırıq</span> <span class="ah-cnt" id="ahTasksDot" hidden>0</span></button>
                    <button class="ah-tab" id="ahOpenPermitsBtn" data-ahtab="permits" title="Qazıntı / Bələdiyyə / Azərişıq icazələri"><i class="fa-solid fa-road-barrier" style="color:#fbbf24"></i> <span class="ah-lbl ah-lbl2">İcazə</span> <span class="ah-cnt" id="ahPermitsDot" hidden>0</span></button>
                    <button class="ah-tab" id="ahOpenRepairsBtn" data-ahtab="repairs" title="Təmir-Bərpa gündəlik nöqtələr (Optik / Enerji)"><i class="fa-solid fa-screwdriver-wrench" style="color:#d946ef"></i> <span class="ah-lbl ah-lbl2">Təmir-Bərpa</span> <span class="ah-cnt" id="ahRepairsDot" hidden>0</span></button>
                    <button class="ah-tab gps-vehicles-btn" id="ahGpsVehiclesBtn" hidden title="BCG maşınlarının canlı GPS mövqeyi (göstər / gizlət)"><i class="fa-solid fa-car-side"></i> <span class="ah-lbl ah-lbl2">BCG</span> <span class="ah-cnt" id="gpsVehiclesCount" hidden>0</span></button>
                    <button class="ah-tab gps-vehicles-btn gps-avicom-btn" id="ahGpsAvicomBtn" hidden title="Avicom maşınlarının canlı GPS mövqeyi (göstər / gizlət)"><i class="fa-solid fa-truck"></i> <span class="ah-lbl ah-lbl2">Avicom</span> <span class="ah-cnt" id="gpsAvicomCount" hidden>0</span></button>
                    <button class="ah-tab gps-find-btn" id="ahGpsFindBtn" hidden title="Maşın axtar — nömrə və ya ad (xəritədə həmin maşına gedir)"><i class="fa-solid fa-magnifying-glass-location"></i></button>
                    <span class="ah-sep" aria-hidden="true"></span>
                    <button class="ah-tab" id="ahSearchBtn" title="Qlobal axtarış (Ctrl+K)"><i class="fa-solid fa-magnifying-glass"></i></button>
                    <button class="ah-tab" id="ahSunModeBtn" title="Günəş / Tünd tema keçidi"><i class="fa-solid fa-sun"></i></button>
                    <button class="ah-tab" id="ahNotifPermBtn" hidden style="border-color:rgba(251,191,36,0.5);color:#fde68a" title="Səsli və ekran bildirişlərini aktiv et"><i class="fa-solid fa-bell"></i></button>
                    <button class="ah-tab" id="ahRefreshBtn" style="border-color:rgba(74,222,128,0.45);color:#4ade80" title="Bazadan yenilə"><i class="fa-solid fa-rotate"></i></button>
                </div>
            </div>

            <aside class="admin-home-drawer" id="adminHomeDrawer">
                <div class="ah-body" id="ahBody"></div>
            </aside>
            <input type="file" id="sahaKmzFileInp" accept=".kmz,.kml" hidden>
        `);
        // Üst tab zolağının real hündürlüyü → sol panel və xəritə alətləri onun ALTINDAN başlayır (üst-üstə düşmə yoxdur)
        try {
            const topEl = document.querySelector(".admin-home-top");
            const sync = () => {
                if (!topEl || !topEl.offsetParent && getComputedStyle(topEl).display === "none") return;
                const b = topEl.getBoundingClientRect().bottom;
                const mt = document.getElementById("map")?.getBoundingClientRect().top || 52;
                if (b > 0) { document.body.style.setProperty("--ah-top-bottom", `${Math.round(b)}px`); document.body.style.setProperty("--ah-top-in-map", `${Math.max(0, Math.round(b - mt))}px`); }
            };
            if (topEl && "ResizeObserver" in window) new ResizeObserver(sync).observe(topEl);
            window.addEventListener("resize", sync);
            setTimeout(sync, 300);
        } catch (_) {}
    }

    /* ========================================================================
       6) SOL PANEL: 3 SEÇİM (LAYİHƏ → RAYON → NÖQTƏ) + ÇOX-LAYİHƏLİ AĞAC
       ======================================================================== */
    function renderPickerDropdowns() {
        const selP = document.getElementById("sahaSelProj");
        const selR = document.getElementById("sahaSelRayon");
        const selS = document.getElementById("sahaSelPoint");
        if (!selP || !selR || !selS) return;

        const excelProjs = getLiveExcelProjects();
        const customProjs = store.projects.filter(p => !p.pmoId && p.name !== "Optik Muftalar");
        const curVal = String(store.config.activePmoProjId || "");
        selP.innerHTML = `<option value="">— Layihə seç (${excelProjs.length + customProjs.length}) —</option>`
            + customProjs.map(p => `<option value="custom:${esc(p.id)}" ${curVal === `custom:${p.id}` ? "selected" : ""}>★ ${esc(p.name)}</option>`).join("")
            + excelProjs.map(p => `<option value="${esc(p.id)}" ${curVal === String(p.id) ? "selected" : ""}>${esc(p.name)}</option>`).join("");

        const isCustom = curVal.startsWith("custom:");
        const rayons = isCustom ? [] : getRayons(selP.value);
        selR.innerHTML = `<option value="">${isCustom ? "— Cari tapşırıq (Rayon vacib deyil) —" : "— Rayon seç —"}</option>`
            + rayons.map(r => `<option value="${esc(r.id)}" ${String(r.id) === String(store.config.activeRayonId) ? "selected" : ""}>${esc(r.name)}</option>`).join("");

        const subs = isCustom ? [] : getSubPoints(selP.value, selR.value);
        selS.innerHTML = `<option value="">${isCustom ? "— Xəritədə birbaşa işləyin —" : "— Nöqtə seç —"}</option>`
            + subs.map(s => `<option value="${esc(s.id)}" ${String(s.id) === String(store.config.activeSubId) ? "selected" : ""}>${esc(s.label)}</option>`).join("");
    }

    const MFT_META_SEP = " ||MFT|| ";
    function packMuftaMeta(noteText, metaObj) {
        const clean = String(noteText || "").split(MFT_META_SEP)[0].trim();
        if (metaObj && typeof metaObj === "object" && Object.keys(metaObj).length) {
            return `${clean}${MFT_META_SEP}${JSON.stringify(metaObj)}`;
        }
        return clean;
    }
    function unpackMuftaMeta(raw) {
        const s = String(raw || "");
        const idx = s.indexOf(MFT_META_SEP);
        if (idx === -1) return { text: s, meta: {} };
        const text = s.slice(0, idx).trim();
        try {
            const meta = JSON.parse(s.slice(idx + MFT_META_SEP.length));
            return { text, meta: meta && typeof meta === "object" ? meta : {} };
        } catch (_) {
            return { text, meta: {} };
        }
    }
    // Obyektin fərdi rəngi (Baza → Xüsusiyyətlər) qeyddəki meta-da saxlanır
    function itemColorOverride(it) {
        const n = it?.note;
        if (!n || String(n).indexOf(MFT_META_SEP) === -1) return "";
        const c = unpackMuftaMeta(n).meta.color;
        return typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c) ? c : "";
    }
    function isMuftaItemObj(it) {
        return Boolean(it && (/^mufta/i.test(it.objType || "") || it.sourceRole === "optic"));
    }
    function isWaitingMufta(it) {
        if (!isMuftaItemObj(it)) return false;
        const { meta } = unpackMuftaMeta(it.note);
        if (meta.mftStatus === "waiting") return true;
        if (meta.mftStatus === "done") return false;
        return it.workState === "partial" && it.sourceRole === "field";
    }
    function muftaBrandLabel(objType) {
        if (objType === "mufta12") return "FO-12";
        if (objType === "mufta48") return "FO-48";
        return "FO-24";
    }

    const FAULT_STAGE_SEP = " ||STAGE|| ";
    function packFaultStage(text, stageObj) {
        const clean = String(text || "").split(FAULT_STAGE_SEP)[0].trim();
        if (stageObj && typeof stageObj === "object" && Object.keys(stageObj).length) {
            return `${clean}${FAULT_STAGE_SEP}${JSON.stringify(stageObj)}`;
        }
        return clean;
    }
    function unpackFaultStage(raw) {
        const s = String(raw || "");
        const idx = s.indexOf(FAULT_STAGE_SEP);
        if (idx === -1) return { text: s, stageMeta: {} };
        const text = s.slice(0, idx).trim();
        try {
            const stageMeta = JSON.parse(s.slice(idx + FAULT_STAGE_SEP.length));
            return { text, stageMeta: stageMeta && typeof stageMeta === "object" ? stageMeta : {} };
        } catch (_) {
            return { text, stageMeta: {} };
        }
    }
    function getFaultStage(flt) {
        if (!flt) return "reported";
        if (flt.status === "resolved") return "resolved";
        const { stageMeta } = unpackFaultStage(flt.resolve_note);
        return stageMeta.stage === "fo_pulled" ? "fo_pulled" : "reported";
    }

    const FAULT_ROUTE_SEP = " ||ROUTE|| ";
    function packFaultNote(noteText, routeCoords) {
        const clean = String(noteText || "").split(FAULT_ROUTE_SEP)[0].trim();
        if (Array.isArray(routeCoords) && routeCoords.length >= 2) {
            return `${clean}${FAULT_ROUTE_SEP}${JSON.stringify(routeCoords)}`;
        }
        return clean;
    }
    function unpackFaultNote(raw) {
        const s = String(raw || "");
        const idx = s.indexOf(FAULT_ROUTE_SEP);
        if (idx === -1) return { text: s, route: null };
        const text = s.slice(0, idx).trim();
        try {
            const route = JSON.parse(s.slice(idx + FAULT_ROUTE_SEP.length));
            return { text, route: Array.isArray(route) && route.length >= 2 ? route : null };
        } catch (_) {
            return { text, route: null };
        }
    }

    function getOpticArchivedFaults() {
        const byId = new Map();
        (store.opticFaultArchive || []).forEach(f => { if (f && f.id) byId.set(f.id, f); });
        (store.faults || []).forEach(f => { if (f && f.id) byId.set(f.id, f); });
        return Array.from(byId.values()).sort((a, b) => String(a.reported_at || "").localeCompare(String(b.reported_at || "")));
    }

    function openOpticFaultArchiveDetail(faultId) {
        const flt = getOpticArchivedFaults().find(f => f.id === faultId);
        if (!flt) return;
        const isResolved = flt.status === "resolved";
        const beforeStrip = renderPhotoStrip(flt.before_photos);
        const afterStrip = renderPhotoStrip(flt.after_photos);
        const { text: cleanNote, route: fRoute } = unpackFaultNote(flt.note);
        openModal(`📦 Qəza Arxivi · ${flt.tsh_no || "Ünvan"}`, `
            <div style="font-size:12px;color:#e2e8f0;line-height:1.55">
                <b>Status:</b> <span style="color:${isResolved ? "#4ade80" : "#fbbf24"};font-weight:700">${isResolved ? "Bərpa olundu ✓" : "HOME-a göndərildi (Baxılır)"}</span><br>
                <b>Tarix:</b> ${fmtTs(flt.reported_at)}<br>
                <b>Bildirən:</b> ${esc(flt.reported_by_name || flt.reported_by || "—")}<br>
                <b>Lazım olan material:</b> ${esc(flt.needed_material || "—")}<br>
                <b>Qeyd:</b> ${esc(cleanNote || "—")}<br>
                ${fRoute ? `<b style="color:#fbbf24">📏 Çəkiləcək xətt: ${Math.round(lineMeters(fRoute))} m</b><br>` : ""}
                ${beforeStrip ? `<b>Qəza fotoları:</b>${beforeStrip}` : ""}
                ${isResolved ? `<hr style="border-color:rgba(255,255,255,0.12);margin:6px 0"><b>Bərpa edən:</b> ${esc(flt.resolved_by_name || flt.resolved_by || "—")}<br><b>İstifadə olunan:</b> ${esc(flt.used_material || "—")}<br><b>Bərpa qeydi:</b> ${esc(flt.resolve_note || "—")}${afterStrip ? `<br><b>Bərpa fotoları:</b>${afterStrip}` : ""}` : ""}
            </div>
            ${Number.isFinite(Number(flt.lat)) && Number.isFinite(Number(flt.lng)) ? `<button class="saha-foot-btn" id="ofArchFlyBtn" style="width:100%"><i class="fa-solid fa-location-dot"></i> Xəritədə yerinə bax</button>` : ""}`, body => {
            bindPhotoClicks(body);
            body.querySelector("#ofArchFlyBtn")?.addEventListener("click", () => {
                document.getElementById("sahaKmzModal").hidden = true;
                window.map?.flyTo({ center: [Number(flt.lng), Number(flt.lat)], zoom: 17.5, duration: 650 });
            });
        });
    }

    function openOpticFaultArchiveModal() {
        const list = getOpticArchivedFaults().slice().reverse();
        openModal(`📦 Optikçi — Qəza Arxivi (${list.length})`, `
            <div style="display:flex;flex-direction:column;gap:6px;max-height:56vh;overflow-y:auto" id="optArchList">
                ${list.length ? list.map((f, idx) => `
                    <div class="saha-jrn-row" data-arch-flt="${esc(f.id)}" style="cursor:pointer">
                        <div style="display:flex;justify-content:space-between;gap:6px">
                            <b>🚨 #${list.length - idx} · ${esc(f.tsh_no || "Ünvan")}</b>
                            <small style="color:${f.status === "resolved" ? "#4ade80" : "#fbbf24"};font-weight:700">${f.status === "resolved" ? "Bərpa ✓" : "HOME-da"}</small>
                        </div>
                        <small style="color:#9aa0a6">👤 ${esc(f.reported_by_name || f.reported_by || "Optikçi")} · 🕒 ${fmtTs(f.reported_at)}</small>
                        <div style="color:#e8eaed;font-size:11.5px">${esc(f.needed_material || "—")}${f.note ? ` — <i>${esc(f.note)}</i>` : ""}</div>
                    </div>`).join("") : `<div style="color:#9aa0a6;text-align:center;padding:16px">Arxivdə hələ qəza qeydi yoxdur.</div>`}
            </div>`, body => {
            body.querySelectorAll("[data-arch-flt]").forEach(el => el.onclick = () => openOpticFaultArchiveDetail(el.dataset.archFlt));
        });
    }

    function buildMuftaTreeHtml(list, secKey, openMap) {
        if (!list.length) {
            return `<div class="saha-tree-empty" style="padding:7px 10px;font-size:11.5px">${secKey === "waiting" ? "Gözləyən mufta yoxdur." : "Tamamlanmış mufta yoxdur."}</div>`;
        }
        const byProj = new Map();
        list.forEach(it => {
            const prj = store.projects.find(p => p.id === it.projectId);
            const pName = prj?.name || "Optik Muftalar";
            if (!byProj.has(pName)) byProj.set(pName, []);
            byProj.get(pName).push(it);
        });
        return `<div class="saha-node-sub">${Array.from(byProj.entries()).map(([pName, pItems]) => {
            const pk = `${secKey}||p||${pName}`;
            const pOpen = openMap[pk] !== false;
            const byBrand = new Map();
            pItems.forEach(it => {
                const br = muftaBrandLabel(it.objType);
                if (!byBrand.has(br)) byBrand.set(br, []);
                byBrand.get(br).push(it);
            });
            const brandOrder = ["FO-12", "FO-24", "FO-48"];
            const brands = Array.from(byBrand.keys()).sort((a, b) => brandOrder.indexOf(a) - brandOrder.indexOf(b));
            const brandsHtml = pOpen ? `<div class="saha-node-items" style="margin-left:10px">${brands.map(br => {
                const bList = byBrand.get(br);
                const bk = `${secKey}||b||${pName}||${br}`;
                const bOpen = Boolean(openMap[bk]);
                const rowsHtml = bOpen ? `<div class="saha-node-items">${bList.map(it => {
                    const { meta } = unpackMuftaMeta(it.note);
                    const waiting = isWaitingMufta(it);
                    const tag = waiting ? (meta.mftType || "Gözləyir") : (it.owner === "other" ? "AZRC" : "BCG");
                    return `<div class="saha-node saha-node-itemrow ${rt.selectedId === it.id ? "selected" : ""}" data-mft-card="${it.id}">
                        <input type="checkbox" data-item-cb="${it.id}" ${it.visible !== false ? "checked" : ""}>
                        <span style="color:${waiting ? "#f59e0b" : "#4ade80"};font-size:11px">${waiting ? "⏳" : "✅"}</span>
                        <span class="saha-node-lbl">${esc(it.name)} · ${esc(tag)}</span>
                        ${canModifyItem(it) ? `<button class="saha-node-del" data-item-del="${it.id}" title="Sil"><i class="fa-solid fa-trash"></i></button>` : ""}
                    </div>`;
                }).join("")}</div>` : "";
                return `<div>
                    <div class="saha-node saha-node-subrow" data-mft-tree-toggle="${esc(bk)}">
                        <span class="saha-caret">${bOpen ? "▾" : "▸"}</span>
                        <i class="fa-solid fa-plug" style="color:${secKey === "waiting" ? "#f59e0b" : "#38bdf8"};font-size:11px"></i>
                        <span class="saha-node-lbl">${esc(br)}</span>
                        <span class="saha-sub-metric">${bList.length}</span>
                    </div>
                    ${rowsHtml}
                </div>`;
            }).join("")}</div>` : "";
            return `<div>
                <div class="saha-node saha-node-subrow" data-mft-tree-toggle="${esc(pk)}" style="background:rgba(15,23,42,0.58)">
                    <span class="saha-caret">${pOpen ? "▾" : "▸"}</span>
                    <i class="fa-solid fa-folder" style="color:${secKey === "waiting" ? "#fbbf24" : "#4ade80"};font-size:12px"></i>
                    <span class="saha-node-lbl">${esc(pName)}</span>
                    <span class="saha-sub-metric">${pItems.length}</span>
                </div>
                ${brandsHtml}
            </div>`;
        }).join("")}</div>`;
    }

    function parseQuickSplices(raw) {
        const txt = String(raw || "").trim();
        if (!txt) return [];
        return txt.split(/[;\n]+/).map(s => {
            const parts = s.split(/[:→=]/);
            const range = (parts[0] || "").replace(/lif/i, "").trim();
            const target = (parts.slice(1).join(":") || "").trim();
            const state = /ehtiyat|boş|free/i.test(target) ? "free" : "used";
            return { range, target, state };
        }).filter(x => x.range || x.target);
    }

    function getMuftaCapacity(objType) {
        if (/48/.test(String(objType || ""))) return 48;
        if (/12/.test(String(objType || ""))) return 12;
        return 24;
    }

    function countSpliceUsedCores(splices) {
        let used = 0;
        (Array.isArray(splices) ? splices : []).forEach(sp => {
            if (!sp || sp.state === "free") return;
            const r = String(sp.range || "").trim();
            const m = r.match(/^(\d+)\s*[-–]\s*(\d+)$/);
            if (m) {
                const a = Number(m[1]), b = Number(m[2]);
                if (b >= a) used += (b - a + 1);
            } else if (/^\d+$/.test(r)) {
                used += 1;
            }
        });
        return used;
    }

    function renderSpliceSummaryHtml(splices, objType) {
        const list = Array.isArray(splices) ? splices.filter(x => x && (x.range || x.target)) : [];
        const cap = getMuftaCapacity(objType);
        const used = Math.min(cap, countSpliceUsedCores(list));
        const free = Math.max(0, cap - used);
        if (!list.length) {
            return `<div class="bcg-splice-box" style="margin-top:6px">
                <div style="display:flex;justify-content:space-between;align-items:center">
                    <b style="font-size:11.5px;color:#38bdf8">🧵 Lif / Svarka Sxemi (${cap} lif)</b>
                    <span class="bcg-splice-pill">${cap} boş</span>
                </div>
                <div style="font-size:11px;color:#94a3b8">Hələ lif bölgüsü daxil edilməyib.</div>
            </div>`;
        }
        return `<div class="bcg-splice-box" style="margin-top:6px">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                <b style="font-size:11.5px;color:#38bdf8">🧵 Lif / Svarka Sxemi (${cap} lif)</b>
                <span class="bcg-splice-pill">${used} dolu · ${free} boş</span>
            </div>
            <div style="display:flex;flex-direction:column;gap:3px">${list.map(sp => {
                const isFree = sp.state === "free";
                return `<div style="display:flex;justify-content:space-between;align-items:center;font-size:11.5px;padding:3px 6px;border-radius:6px;background:rgba(30,41,59,0.55)">
                    <span>${fiberRangeHtml(sp.range, cap)} <b style="color:${isFree ? "#4ade80" : "#fbbf24"}">→ ${esc(sp.target || (isFree ? "Ehtiyat" : "—"))}</b></span>
                    <span style="font-size:10px;font-weight:700;color:${isFree ? "#4ade80" : "#67e8f9"}">${isFree ? "Ehtiyat" : "Aktiv"}</span>
                </div>`;
            }).join("")}</div>
        </div>`;
    }

    /* ========================================================================
       🧵 VİZUAL SVARKA / LİF SXEMİ (planşet üçün): mufta tipinə görə (FO-12/24/48) lif şəbəkəsi,
       TIA-598 rəng kodu, 12-lik modullar. Lifləri toxunaraq seç → "Hara gedir" yaz → Təyin et.
       Saxlanma formatı köhnə ilə eynidir: meta.splices = [{ range: "1-4", target, state }]
       ======================================================================== */
    const FIBER_COLORS = [
        ["Mavi", "#2563eb"], ["Narıncı", "#f97316"], ["Yaşıl", "#16a34a"], ["Qəhvəyi", "#92400e"],
        ["Boz", "#64748b"], ["Ağ", "#f8fafc"], ["Qırmızı", "#dc2626"], ["Qara", "#0f172a"],
        ["Sarı", "#eab308"], ["Bənövşəyi", "#7c3aed"], ["Çəhrayı", "#f472b6"], ["Firuzəyi", "#22d3ee"]
    ];
    // Boru (modul) rəngi: 1-ci boru Mavi, 2-ci Narıncı, 3-cü Yaşıl, 4-cü Qəhvəyi (TIA-598, 4×12 = 48)
    const tubeOf = n => FIBER_COLORS[Math.floor((n - 1) / 12) % 12];
    const fiberOf = n => FIBER_COLORS[(n - 1) % 12];
    const fdot = (hex, big = false) => `<i class="fdot${big ? " big" : ""}" style="background:${hex}"></i>`;
    // "1-4" → 🔵 Mavi boru: 🔵 Mavi → 🟤 Qəhvəyi (1-4) — sahədə rəngə görə tanınsın, rəqəmlə çaşmasın
    function fiberRangeHtml(range, cap) {
        const nums = parseFiberList(range, cap);
        if (!nums.length) return `<span class="fr-txt">${esc(range || "—")}</span>`;
        const groups = new Map();
        nums.forEach(n => {
            const t = Math.floor((n - 1) / 12);
            if (!groups.has(t)) groups.set(t, []);
            groups.get(t).push(n);
        });
        return [...groups.entries()].map(([t, arr]) => {
            const [tName, tHex] = FIBER_COLORS[t % 12];
            arr.sort((a, b) => a - b);
            const contiguous = arr.every((n, i) => i === 0 || n === arr[i - 1] + 1);
            let fibers;
            if (arr.length === 12) fibers = `<span class="fr-all">bütün 12 lif</span>`;
            else if (arr.length === 1) fibers = `${fdot(fiberOf(arr[0])[1])}${fiberOf(arr[0])[0]}`;
            else if (contiguous) fibers = `${fdot(fiberOf(arr[0])[1])}${fiberOf(arr[0])[0]} → ${fdot(fiberOf(arr[arr.length - 1])[1])}${fiberOf(arr[arr.length - 1])[0]}`;
            else fibers = arr.map(n => `${fdot(fiberOf(n)[1])}${fiberOf(n)[0]}`).join(", ");
            const nr = arr.length === 1 ? arr[0] : (contiguous ? `${arr[0]}-${arr[arr.length - 1]}` : arr.join(","));
            return `<span class="fr"><span class="fr-tube">${fdot(tHex, true)}${tName} boru:</span> ${fibers} <small class="fr-no">(${nr})</small></span>`;
        }).join(" ");
    }

    function parseFiberList(range, cap) {
        const out = [];
        String(range || "").split(/[,\s]+/).forEach(part => {
            const m = part.match(/^(\d+)\s*[-–]\s*(\d+)$/);
            if (m) { for (let n = Number(m[1]); n <= Number(m[2]) && n <= cap; n++) if (n >= 1) out.push(n); }
            else if (/^\d+$/.test(part)) { const n = Number(part); if (n >= 1 && n <= cap) out.push(n); }
        });
        return out;
    }
    function fibersToSplices(fiberMap, cap) {
        // Ardıcıl və eyni təyinatlı lifləri aralığa yığ: 1-4 → 34TŞ-002
        const out = [];
        let cur = null;
        for (let n = 1; n <= cap; n++) {
            const f = fiberMap[n];
            const key = f ? `${f.state}|${f.target}` : null;
            if (key && cur && cur.key === key && cur.to === n - 1) { cur.to = n; continue; }
            if (cur) out.push(cur);
            cur = key ? { key, from: n, to: n, target: f.target, state: f.state } : null;
        }
        if (cur) out.push(cur);
        return out.map(r => ({ range: r.from === r.to ? String(r.from) : `${r.from}-${r.to}`, target: r.target, state: r.state }));
    }

    /* Təkrar istifadə olunan vizual svarka redaktoru: modalda, yeni mufta formasında və "Hazırdır" pəncərəsində */
    function mountSpliceEditor(host, opts = {}) {
        let cap = Number(opts.cap) || 24;
        const fiberMap = {};
        (Array.isArray(opts.splices) ? opts.splices : []).forEach(sp => {
            parseFiberList(sp.range, cap).forEach(n => { fiberMap[n] = { target: String(sp.target || "").trim(), state: sp.state === "free" ? "free" : "used" }; });
        });
        const suggest = new Set((opts.suggest || []).map(x => String(x || "").trim()).filter(Boolean));
        Object.values(fiberMap).forEach(f => f.target && f.state === "used" && suggest.add(f.target));
        let selected = new Set();
        const listId = `sp2Sug_${Math.random().toString(36).slice(2, 8)}`;
        host.innerHTML = `
            <div class="sp2-wrap">
                <div class="sp2-help">1) Boruda lifləri <b>rənginə görə</b> toxunaraq seçin (və ya bütün borunu) · 2) Hara getdiyini yazın · 3) <b>Təyin et</b></div>
                <div class="sp2-mods"></div>
                <div class="sp2-grid"></div>
                <div class="sp2-assign">
                    <input class="saha-sel sp2-target" list="${listId}" placeholder="Hara gedir? (məs. 34TŞ-002 / Qəbələ istiqaməti)" autocomplete="off">
                    <datalist id="${listId}"></datalist>
                    <div class="sp2-actions">
                        <button type="button" class="saha-foot-btn primary sp2-assign-btn"><i class="fa-solid fa-link"></i> Təyin et</button>
                        <button type="button" class="saha-foot-btn sp2-reserve-btn" style="color:#4ade80;border-color:rgba(74,222,128,0.45)"><i class="fa-solid fa-box"></i> Ehtiyat</button>
                        <button type="button" class="saha-foot-btn sp2-unset-btn" style="color:#fca5a5;border-color:rgba(248,113,113,0.4)"><i class="fa-solid fa-eraser"></i> Boşalt</button>
                    </div>
                </div>
                <div class="sp2-summary"></div>
            </div>`;
        // Lif şəbəkəsi üçün pəncərəni genişləndir (sağ/sol kənar paneldə deyilsə)
        try {
            const card = host.closest(".saha-modal-card");
            const bg = host.closest(".saha-modal-bg");
            if (card && bg && !bg.classList.contains("dock-right") && !bg.classList.contains("dock-left")) card.style.width = "min(760px, 98vw)";
        } catch (_) {}
        const modsEl = host.querySelector(".sp2-mods");
        const grid = host.querySelector(".sp2-grid");
        const sum = host.querySelector(".sp2-summary");
        const tgtInp = host.querySelector(".sp2-target");
        const dl = host.querySelector(`#${listId}`);
        const draw = () => {
            const modules = Math.ceil(cap / 12);
            modsEl.innerHTML = Array.from({ length: modules }, (_, m) => `<button type="button" class="sp2-mod" data-sp-mod="${m}">${fdot(FIBER_COLORS[m % 12][1], true)} ${FIBER_COLORS[m % 12][0]} boru <small>(hamısı)</small></button>`).join("")
                + `<button type="button" class="sp2-mod" data-sp-free-sel="1">Boşları seç</button><button type="button" class="sp2-mod" data-sp-clear-sel="1">Seçimi sil</button>`;
            let html = "";
            for (let m = 0; m < modules; m++) {
                const [tName, tHex] = FIBER_COLORS[m % 12];
                html += `<div class="sp2-modrow"><span class="sp2-modlbl" style="--tube:${tHex}">${fdot(tHex, true)}<span>${tName}<br>boru</span></span><div class="sp2-fibers">`;
                for (let n = m * 12 + 1; n <= Math.min(cap, m * 12 + 12); n++) {
                    const [cName, cHex] = fiberOf(n);
                    const f = fiberMap[n];
                    const st = f ? f.state : "empty";
                    html += `<button type="button" class="sp2-fiber st-${st} ${selected.has(n) ? "sel" : ""}" data-fiber="${n}" title="${tName} boru · ${cName} lif (№${n})${f ? " → " + esc(f.target || "") : " · boş"}">
                        <i class="sp2-cdot" style="background:${cHex}"></i><span class="sp2-cname">${cName}</span><em class="sp2-no">${n}</em>${f ? `<small>${esc(f.state === "free" ? "Ehtiyat" : (f.target || "✓")).slice(0, 10)}</small>` : ""}
                    </button>`;
                }
                html += `</div></div>`;
            }
            grid.innerHTML = html;
            dl.innerHTML = [...suggest].slice(0, 60).map(x => `<option value="${esc(x)}">`).join("");
            const used = Object.values(fiberMap).filter(f => f.state === "used").length;
            const free = Object.values(fiberMap).filter(f => f.state === "free").length;
            const rows = fibersToSplices(fiberMap, cap);
            sum.innerHTML = `<div class="sp2-sumhead"><b>Nəticə (FO-${cap})</b><span>${used} aktiv · ${free} ehtiyat · ${cap - used - free} boş${selected.size ? ` · <b style="color:#fbbf24">${selected.size} seçilib</b>` : ""}</span></div>
                ${rows.length ? rows.map(r => `<div class="sp2-sumrow ${r.state === "free" ? "free" : "used"}">${fiberRangeHtml(r.range, cap)} <b class="sp2-arrow">→ ${esc(r.target || (r.state === "free" ? "Ehtiyat" : "—"))}</b></div>`).join("") : `<div style="color:#94a3b8;font-size:11.5px">Hələ lif təyin edilməyib (istəyə bağlı).</div>`}`;
        };
        host.addEventListener("click", e => {
            const fb = e.target.closest("[data-fiber]");
            if (fb) { const n = Number(fb.dataset.fiber); selected.has(n) ? selected.delete(n) : selected.add(n); draw(); return; }
            const mb = e.target.closest("[data-sp-mod]");
            if (mb) {
                const m = Number(mb.dataset.spMod);
                const ids = []; for (let n = m * 12 + 1; n <= Math.min(cap, m * 12 + 12); n++) ids.push(n);
                const allSel = ids.every(n => selected.has(n));
                ids.forEach(n => allSel ? selected.delete(n) : selected.add(n));
                draw(); return;
            }
            if (e.target.closest("[data-sp-free-sel]")) { for (let n = 1; n <= cap; n++) if (!fiberMap[n]) selected.add(n); draw(); return; }
            if (e.target.closest("[data-sp-clear-sel]")) { selected = new Set(); draw(); return; }
            const applySel = fn => {
                if (!selected.size) return notify("Əvvəlcə lif(lər) seçin", "warning");
                selected.forEach(fn); selected = new Set(); draw();
            };
            if (e.target.closest(".sp2-assign-btn")) {
                const t = tgtInp.value.trim();
                if (!t) { tgtInp.focus(); return notify("Hara getdiyini yazın (TŞ / istiqamət)", "warning"); }
                suggest.add(t);
                applySel(n => { fiberMap[n] = { target: t, state: "used" }; });
                return;
            }
            if (e.target.closest(".sp2-reserve-btn")) return applySel(n => { fiberMap[n] = { target: "Ehtiyat", state: "free" }; });
            if (e.target.closest(".sp2-unset-btn")) return applySel(n => { delete fiberMap[n]; });
        });
        draw();
        return {
            getSplices: () => fibersToSplices(fiberMap, cap),
            hasData: () => Object.keys(fiberMap).length > 0,
            setCap: newCap => {
                cap = Number(newCap) || cap;
                Object.keys(fiberMap).forEach(k => { if (Number(k) > cap) delete fiberMap[k]; });
                selected = new Set([...selected].filter(n => n <= cap));
                draw();
            },
            addSuggest: arr => { (arr || []).forEach(x => x && suggest.add(String(x).trim())); draw(); }
        };
    }
    function spliceSuggestFor(projectId, extra = []) {
        const sug = new Set(extra.map(x => String(x || "").trim()).filter(Boolean));
        store.items.filter(x => (!projectId || x.projectId === projectId) && x.pointLabel).slice(0, 40).forEach(x => sug.add(String(x.pointLabel).trim()));
        return [...sug];
    }

    // Svarka / lif sxemini YALNIZ optikçi (2 düzəliş limiti ilə) və admin dəyişə bilər; mühəndis — yalnız yer və ad
    function canEditSpliceRole(it) {
        const role = rbac().getRole();
        if (role === "admin") return true;
        if (role === "optic") return opticEditsLeft(it) > 0;
        return false;
    }
    function openMuftaSpliceEditorModal(muftaId) {
        const it = store.items.find(x => x.id === muftaId);
        if (!it) return;
        if (!canEditSpliceRole(it)) return notify("Svarka sxemini yalnız optikçi əlavə edə / dəyişə bilər. Mühəndis muftanın yalnız yerini və adını düzəldə bilər.", "warning");
        const { text: origNote, meta } = unpackMuftaMeta(it.note);
        const cap = getMuftaCapacity(it.objType);
        const isOpticUser = rbac().getRole() === "optic";
        // Mövcud (başqasının) mufta olsa belə optikçi svarka sxemi əlavə edə bilər — limit: hər mufta üçün 2 düzəliş
        if (isOpticUser && opticEditsLeft(it) <= 0) {
            return notify(opticEditsLeft(it) === 0 ? "Bu mufta üçün 2 düzəliş hüququ bitib — dəyişiklik üçün admin ilə əlaqə saxlayın" : "Bu muftanı yalnız onu qoyan / vuran optikçi düzəldə bilər", "warning");
        }
        openModal(`🧵 Svarka Sxemi · ${it.name} (FO-${cap})`, `
            ${isOpticUser ? `<div class="sp2-limit">✏️ Bu mufta üçün qalan düzəliş: <b>${opticEditsLeft(it)}</b> / ${OPTIC_EDIT_LIMIT} — yadda saxlamaq 1 düzəliş sayılır</div>` : ""}
            <div id="sp2Host"></div>
            <button type="button" class="saha-foot-btn primary" id="spSaveBtn" style="width:100%;height:42px"><i class="fa-solid fa-floppy-disk"></i> Yadda saxla</button>`, body => {
            const ed = mountSpliceEditor(body.querySelector("#sp2Host"), {
                cap,
                splices: meta.splices,
                suggest: spliceSuggestFor(it.projectId, String(meta.fedPoints || it.pointLabel || "").split(/[,;]+/))
            });
            body.querySelector("#spSaveBtn").onclick = () => {
                const clean = ed.getSplices();
                let editCount = Number(meta.editCount) || 0;
                if (isOpticUser) {
                    if (opticEditsLeft(it) <= 0) return notify("Bu mufta üçün düzəliş hüququ bitib", "warning");
                    editCount = getItemEditCount(it) + 1;
                    it.editCount = editCount;
                    store.opticEditCounts = store.opticEditCounts || {};
                    store.opticEditCounts[it.id] = editCount;
                }
                const updatedNote = packMuftaMeta(origNote, { ...meta, splices: clean, ...(isOpticUser ? { editCount } : {}) });
                it.note = updatedNote;
                if (it.fromDb) syncDbUpdate(it.id, { note: updatedNote });
                logAudit("splice_update", "mufta", it.id, `${it.name} svarka sxemi yeniləndi (${clean.length} sətir)`);
                saveStore();
                document.getElementById("sahaKmzModal").hidden = true;
                notify(`🧵 ${it.name} lif sxemi yadda saxlandı!`, "success");
                openMuftaDetailCard(it.id);
            };
        }, { wide: true });
    }

    function openMuftaCompleteConfirmModal(muftaId) {
        const it = store.items.find(x => x.id === muftaId);
        if (!it || !rbac().can("opticActions")) return;
        const { text: origNote, meta } = unpackMuftaMeta(it.note);
        const cap = getMuftaCapacity(it.objType);
        openModal(`✅ Mufta Hazırdır (Vuruldu) — ${it.name}`, `
            <div style="font-size:12px;color:#86efac;background:rgba(16,185,129,0.14);border:1px solid rgba(74,222,128,0.4);padding:7px 9px;border-radius:8px">
                Yenidən konum atmağa ehtiyac yoxdur — mövcud GPS nöqtəsində tamamlanmış (BCG △) kimi qeyd olunacaq.
            </div>
            <div class="saha-field"><span>Kimə təhvil verildi (istəyə bağlı)</span><input class="saha-sel" id="mcHanded" value="${esc(it.handedTo || "")}" placeholder="Məs. Əli / Briqada 2"></div>
            <div class="saha-field"><span>🧵 Svarka sxemi (FO-${cap} — istəyə bağlı)</span><div id="mcSpliceHost"></div></div>
            <div class="saha-field"><span>Foto — svarka / qapalı foto (istəyə bağlı)</span><input type="file" id="mcPhotos" accept="image/*" multiple style="font-size:11.5px;color:#cbd5e1"></div>
            <div class="saha-field"><span>Qeyd (istəyə bağlı)</span><input class="saha-sel" id="mcNote" placeholder="Əlavə qaynaq qeydi"></div>
            <button class="saha-foot-btn primary" id="mcConfirmBtn" style="width:100%"><i class="fa-solid fa-check-double"></i> ✓ Təsdiqlə — Hazırdır</button>`, body => {
            const mcSplice = mountSpliceEditor(body.querySelector("#mcSpliceHost"), {
                cap, splices: meta.splices,
                suggest: spliceSuggestFor(it.projectId, String(meta.fedPoints || it.pointLabel || "").split(/[,;]+/))
            });
            body.querySelector("#mcConfirmBtn").onclick = async () => {
                const btn = body.querySelector("#mcConfirmBtn");
                btn.disabled = true; btn.textContent = "Yenilənir...";
                const handedTo = body.querySelector("#mcHanded").value.trim();
                const doneNote = body.querySelector("#mcNote").value.trim();
                const parsedSplices = mcSplice.getSplices();
                const newPhotos = await uploadPhotosList(body.querySelector("#mcPhotos").files, "optic-mufta");
                const mergedPhotos = [...normalizePhotoUrls(it.photoUrls), ...newPhotos];
                const nowIso = new Date().toISOString();
                const updatedNote = packMuftaMeta(origNote, {
                    ...meta,
                    mftStatus: "done",
                    completedBy: rbac().getUserName(),
                    completedByEmail: rbac().getUserEmail(),
                    completedAt: nowIso,
                    doneNote,
                    splices: parsedSplices
                });
                it.workState = "done";
                it.approvalStatus = "map_ok";
                it.verified = true;
                it.handedTo = handedTo;
                it.photoUrls = mergedPhotos;
                it.note = updatedNote;
                const patch = {
                    work_state: "done",
                    approval_status: "map_ok",
                    subfolder: it.owner === "other" ? "Mövcud mufta" : "mufta",
                    handed_to: handedTo,
                    photo_urls: mergedPhotos,
                    note: updatedNote
                };
                if (it.fromDb) syncDbUpdate(it.id, patch);
                logAudit("mufta_complete", "mufta", it.id, `${it.name} tamamlandı (Optikçi: ${rbac().getUserName()})`);
                saveStore();
                document.getElementById("sahaKmzModal").hidden = true;
                renderLeftTree();
                if (rt.mode === "admin_home") renderAdminHome();
                refreshMap();
                notify(`✅ ${it.name} tamamlandı və "İcra olunan muftalar" bölməsinə keçdi!`, "success");
            };
        });
    }

    /* KİÇİK MƏLUMAT PƏNCƏRƏSİ: istənilən istifadəçi xəritədə muftaya klik edəndə — hara nə gedir (svarka) */
    let muftaPopup = null;
    // HOME: sahə obyektinə (nöqtə / xətt / poliqon) klik → məlumat + BİR "Düzəliş et" (xüsusiyyətlər + təpələr birlikdə)
    let homeItemPopup = null;
    function showHomeItemPopup(id, lngLat) {
        const it = store.items.find(x => x.id === id);
        const info = window.BCG_SAHA_BRIDGE?.itemInfo?.(id);
        if (!it || !info || !window.map) return;
        const meas = it.type === "point" ? `${it.coords[1].toFixed(6)}, ${it.coords[0].toFixed(6)}`
            : it.type === "line" ? `Uzunluq: ${Math.round(lineMeters(it.coords)).toLocaleString("az")} m`
            : `Sahə: ${Math.round(polyAreaM2(it.coords)).toLocaleString("az")} m²`;
        const html = `<div class="mft-pop-body">
            <div class="mft-pop-head"><i class="fdot big" style="background:${esc(info.color || "#38bdf8")}"></i><b>${esc(it.name || "Adsız")}</b></div>
            <div class="mft-pop-row muted">${esc(info.typeLabel || "")}${info.projectName ? ` · 📁 ${esc(info.projectName)}` : ""}</div>
            <div class="mft-pop-row" style="font-variant-numeric:tabular-nums">${esc(meas)}</div>
            ${info.pointLabel ? `<div class="mft-pop-row muted">📍 ${esc(info.pointLabel)}</div>` : ""}
            ${info.author ? `<div class="mft-pop-row muted">👤 ${esc(info.author)}${info.createdAt ? ` · ${fmtTs(info.createdAt)}` : ""}</div>` : ""}
            ${info.note ? `<div class="mft-pop-row muted">📝 ${esc(info.note).slice(0, 160)}</div>` : ""}
            ${info.canEdit ? `<button type="button" class="mft-pop-btn gl-pop-edit" data-hi-edit><i class="fa-solid fa-pen-to-square"></i> Düzəliş et <small>(xüsusiyyətlər + ${it.type === "point" ? "yeri" : "təpələr"})</small></button>` : ""}
        </div>`;
        try { homeItemPopup?.remove(); } catch (_) {}
        homeItemPopup = new maplibregl.Popup({ closeButton: true, closeOnClick: true, maxWidth: "300px", offset: 12, className: "mft-pop" })
            .setLngLat(lngLat || (it.type === "point" ? it.coords : it.coords[0])).setHTML(html).addTo(window.map);
        homeItemPopup.getElement()?.querySelector("[data-hi-edit]")?.addEventListener("click", () => {
            try { homeItemPopup.remove(); } catch (_) {}
            window.BCG_GIS_LIB?.editField?.(id);
        });
    }

    function showMuftaPopup(muftaId) {
        const it = store.items.find(x => x.id === muftaId) || findEditableItem(muftaId);
        if (!it || !window.map || !Array.isArray(it.coords) || typeof maplibregl === "undefined") return openMuftaDetailCard(muftaId);
        const { text: note, meta } = unpackMuftaMeta(it.note);
        const waiting = isWaitingMufta(it);
        const cap = getMuftaCapacity(it.objType);
        const rows = (Array.isArray(meta.splices) ? meta.splices : []).filter(x => x && (x.range || x.target));
        const used = Math.min(cap, countSpliceUsedCores(rows));
        const reserve = rows.filter(r => r.state === "free").reduce((a, r) => a + (parseFiberList(r.range, cap).length || 0), 0);
        const shown = rows.slice(0, 8);
        const html = `
            <div class="mft-pop-body">
                <div class="mft-pop-head">
                    <span class="mft-pop-st ${waiting ? "wait" : "done"}">${waiting ? "⏳ İcrada" : "✅ Vurulub"}</span>
                    <b>${esc(it.name)}</b>
                    <span class="mft-pop-brand">${esc(muftaBrandLabel(it.objType))}</span>
                </div>
                ${(() => { const pj = store.projects.find(p => p.id === it.projectId); return pj || it.pointLabel ? `<div class="mft-pop-row"><span>📍 Nöqtə:</span> ${esc(it.pointLabel || "—")}${pj ? ` <small style="opacity:.7">· ${esc(pj.name)}</small>` : ""}</div>` : ""; })()}
                ${meta.fedPoints ? `<div class="mft-pop-row"><span>Qidalanır:</span> ${esc(meta.fedPoints)}</div>` : ""}
                <div class="mft-pop-splice">
                    <div class="mft-pop-sh"><b>🧵 Svarka (FO-${cap})</b><span>${used} aktiv · ${reserve} ehtiyat · ${Math.max(0, cap - used - reserve)} boş</span></div>
                    ${shown.length ? shown.map(r => `<div class="mft-pop-sr ${r.state === "free" ? "free" : "used"}">${fiberRangeHtml(r.range, cap)}<b class="mft-pop-tgt">→ ${esc(r.target || (r.state === "free" ? "Ehtiyat" : "—"))}</b></div>`).join("")
                        + (rows.length > shown.length ? `<div class="mft-pop-more">+${rows.length - shown.length} sətir daha…</div>` : "")
                        : `<div class="mft-pop-empty">Svarka sxemi daxil edilməyib.</div>`}
                </div>
                ${!waiting && meta.completedBy ? `<div class="mft-pop-row muted">Vuran: ${esc(meta.completedBy)}${meta.completedAt ? ` · ${fmtTs(meta.completedAt)}` : ""}</div>` : ""}
                ${note ? `<div class="mft-pop-row muted">📝 ${esc(note).slice(0, 120)}</div>` : ""}
                ${rt.mode === "field" && rbac().getRole() === "optic" && isOwnOpticItem(it) ? (canMoveItem(it)
                    ? `<button type="button" class="mft-pop-btn move" data-mft-move="${esc(it.id)}"><i class="fa-solid fa-up-down-left-right"></i> Yerini dəyiş <small>(qalan ${opticMovesLeft(it)}/${OPTIC_EDIT_LIMIT})</small></button>`
                    : `<div class="mft-pop-row muted">🔒 Yer dəyişmə hüququ bitib (2/2) — admin</div>`) : ""}
                ${canEditSpliceRole(it) ? `<button type="button" class="mft-pop-btn splice" data-mft-splice="${esc(it.id)}"><i class="fa-solid fa-diagram-project"></i> ${rows.length ? "Svarka sxemini redaktə et" : "Svarka sxemi əlavə et"}</button>` : ""}
                ${rt.mode === "admin_home" && rbac().can("verifyMap") ? `<button type="button" class="mft-pop-btn gl-pop-edit" data-mft-geo="${esc(it.id)}"><i class="fa-solid fa-pen-to-square"></i> Düzəliş et <small>(ad, qeyd + yeri)</small></button>` : ""}
                <button type="button" class="mft-pop-btn" data-mft-more="${esc(it.id)}"><i class="fa-solid fa-circle-info"></i> Ətraflı${canModifyItem(it) || (waiting && rbac().can("opticActions")) ? " / Əməliyyat" : ""}</button>
            </div>`;
        try { muftaPopup?.remove(); } catch (_) {}
        // Telefon/planşet: pəncərə ekran kənarında kəsilməsin — muftanı ortaya gətir (pəncərə üstündə tam görünür)
        try { if (window.innerWidth < 900) window.map.easeTo({ center: it.coords, offset: [0, Math.round(window.innerHeight * 0.22)], duration: 350 }); } catch (_) {}
        muftaPopup = new maplibregl.Popup({ closeButton: true, closeOnClick: true, maxWidth: "310px", offset: 14, className: "mft-pop" })
            .setLngLat(it.coords).setHTML(html).addTo(window.map);
        muftaPopup.getElement()?.querySelector("[data-mft-move]")?.addEventListener("click", () => {
            try { muftaPopup.remove(); } catch (_) {}
            selectItem(it.id, false, 0, true);
            openEditWin(it.id);
            notify("✋ Yaşıl tutacağı tutub muftanı düzgün yerə sürüşdürün", "info");
        });
        muftaPopup.getElement()?.querySelector("[data-mft-geo]")?.addEventListener("click", () => {
            try { muftaPopup.remove(); } catch (_) {}
            if (!activeHomeTabs.has("projects")) { notify("Düzəliş üçün Baza tabını açın", "info"); return; }
            window.BCG_GIS_LIB?.editField?.(it.id);
        });
        muftaPopup.getElement()?.querySelector("[data-mft-splice]")?.addEventListener("click", () => {
            try { muftaPopup.remove(); } catch (_) {}
            openMuftaSpliceEditorModal(it.id);
        });
        muftaPopup.getElement()?.querySelector("[data-mft-more]")?.addEventListener("click", () => {
            try { muftaPopup.remove(); } catch (_) {}
            openMuftaDetailCard(it.id);
        });
    }

    function openMuftaDetailCard(muftaId) {
        const it = store.items.find(x => x.id === muftaId);
        if (!it) return;
        const prj = store.projects.find(p => p.id === it.projectId);
        const { text: cleanNote, meta } = unpackMuftaMeta(it.note);
        const waiting = isWaitingMufta(it);
        const brand = muftaBrandLabel(it.objType);
        const pt = Array.isArray(it.coords) ? it.coords : null;
        if (pt && window.map) {
            collapseHomeDrawer();
            if (rt.mode === "field") setSahaSideClosed(true);
            window.map.flyTo({ center: pt, zoom: 18, duration: 650 });
        }
        const gmapsUrl = pt ? `https://www.google.com/maps?q=${pt[1].toFixed(6)},${pt[0].toFixed(6)}` : "#";
        const canComplete = waiting && rbac().can("opticActions");
        const isOpticUser = rbac().getRole() === "optic";
        const canEditSplice = canEditSpliceRole(it) && (rbac().getRole() !== "optic" || canModifyItem(it));
        const pStrip = renderPhotoStrip(it.photoUrls);

        openModal(`${waiting ? "⏳ İcrada olan Mufta" : "✅ İcra olunan Mufta"} · ${it.name}`, `
            <div style="font-size:12px;color:#e2e8f0;line-height:1.55">
                <div><b>Layihə:</b> ${esc(prj?.name || "Optik Muftalar")}</div>
                <div><b>Marka / Tip:</b> <span style="color:#67e8f9;font-weight:700">${esc(brand)}</span> · ${esc(meta.mftType || (it.owner === "other" ? "AZRC" : "BCG"))}</div>
                <div><b>Qidalanan nöqtələr:</b> ${esc(meta.fedPoints || it.pointLabel || "—")}</div>
                <hr style="border-color:rgba(148,163,184,0.18);margin:6px 0">
                <div><b>Yeri təyin edən:</b> ${esc(meta.placedBy || it.createdByName || it.createdBy || "—")} · <small style="color:#94a3b8">${fmtTs(meta.placedAt || it.createdAt)}</small></div>
                ${cleanNote ? `<div><b>İcraçı qeydi:</b> ${esc(cleanNote)}</div>` : ""}
                ${!waiting ? `
                    <hr style="border-color:rgba(148,163,184,0.18);margin:6px 0">
                    <div><b>Vuran optikçi:</b> <span style="color:#4ade80">${esc(meta.completedBy || it.createdByName || "Optikçi")}</span>${meta.completedAt ? ` · <small style="color:#94a3b8">${fmtTs(meta.completedAt)}</small>` : ""}</div>
                    ${it.handedTo ? `<div><b>Təhvil verildi:</b> ${esc(it.handedTo)}</div>` : ""}
                    ${meta.doneNote ? `<div><b>Optikçi qeydi:</b> ${esc(meta.doneNote)}</div>` : ""}
                ` : ""}
                ${renderSpliceSummaryHtml(meta.splices, it.objType)}
                ${pStrip}
            </div>
            <div style="display:flex;flex-direction:column;gap:7px;margin-top:6px">
                ${pt ? `<a class="saha-foot-btn" href="${gmapsUrl}" target="_blank" rel="noopener" style="width:100%;text-decoration:none"><i class="fa-solid fa-diamond-turn-right" style="color:#38bdf8"></i> Google Maps-də yol göstər</a>` : ""}
                ${canComplete ? `<button class="saha-foot-btn primary" id="mdCompleteBtn" style="width:100%;height:42px;font-size:13.5px"><i class="fa-solid fa-check-double"></i> ✓ Hazırdır (Vuruldu)</button>` : ""}
                ${canEditSplice ? `<button class="saha-foot-btn" id="mdSpliceBtn" style="width:100%;border-color:rgba(56,189,248,0.45);color:#67e8f9"><i class="fa-solid fa-diagram-project"></i> 🧵 Svarka / Lif Sxemini Redaktə Et${isOpticUser ? ` <small style="opacity:.8">(qalan: ${opticEditsLeft(it)})</small>` : ""}</button>` : ""}
                ${isOpticUser && !canEditSplice && rbac().can("opticActions") ? `<div class="sp2-limit" style="text-align:center">🔒 ${opticEditsLeft(it) === 0 ? "Bu mufta üçün 2 düzəliş hüququ istifadə olunub" : "Bu muftanı başqa optikçi qoyub / vurub"} — dəyişiklik üçün admin</div>` : ""}
                ${canModifyItem(it) || canMoveItem(it) ? `<button class="saha-foot-btn" id="mdEditPosBtn" style="width:100%"><i class="fa-solid fa-pen"></i> Yerini / Adını düzəlt${isOpticUser ? ` <small style="opacity:.8">(yer: ${opticMovesLeft(it)}/${OPTIC_EDIT_LIMIT} · məlumat: ${opticEditsLeft(it)}/${OPTIC_EDIT_LIMIT})</small>` : ""}</button>` : ""}
            </div>`, body => {
            bindPhotoClicks(body);
            body.querySelector("#mdCompleteBtn")?.addEventListener("click", () => openMuftaCompleteConfirmModal(it.id));
            body.querySelector("#mdSpliceBtn")?.addEventListener("click", () => openMuftaSpliceEditorModal(it.id));
            body.querySelector("#mdEditPosBtn")?.addEventListener("click", () => {
                document.getElementById("sahaKmzModal").hidden = true;
                selectItem(it.id, false, 0, true);
                openEditWin(it.id);
            });
        });
    }

    /* OPTİKÇİ ÜST TAB ZOLAĞI (HOME kimi): tab = qovluq; klik → xəritədə göstər/gizlət + aşağı siyahıda aç/bağla */
    function renderOpticTopBar(tabs, isTabOn, rmBadgeText) {
        let bar = document.getElementById("opticTopBar");
        if (!bar) {
            bar = document.createElement("div");
            bar.id = "opticTopBar";
            bar.className = "optic-top";
            bar.innerHTML = `<div class="ah-tabs optic-tabs" id="opticTabs"></div>`;
            document.body.appendChild(bar);
            // Zolaq planşetdə 2 sətirə düşəndə siyahı paneli avtomatik aşağı sürüşsün (üst-üstə düşməsin)
            try {
                const ro = new ResizeObserver(() => {
                    const h = Math.ceil(bar.querySelector("#opticTabs")?.getBoundingClientRect().height || 44);
                    document.body.style.setProperty("--optic-bar-h", `${h + 2}px`);
                });
                ro.observe(bar);
            } catch (_) {}
            bar.addEventListener("click", e => {
                const tool = e.target.closest("[data-opt-tool]");
                if (tool) {
                    const t = tool.dataset.optTool;
                    if (t === "drawer") setSahaSideClosed(!document.body.classList.contains("saha-side-closed"));
                    else document.getElementById(t)?.click();
                    return;
                }
                const tab = e.target.closest("[data-opt-tab]");
                if (!tab) return;
                const k = tab.dataset.optTab;
                store.opticVis = store.opticVis || {};
                store.opticOpen = store.opticOpen || {};
                const on = k === "archive" ? store.opticVis.archive === true : store.opticVis[k] !== false;
                store.opticVis[k] = !on;
                if (!on) {
                    if (k === "archive") store.opticOpen.fault = true; else store.opticOpen[k] = true;
                    setSahaSideClosed(false);
                }
                saveStore(); renderLeftTree(); refreshMap();
            });
        }
        const pushBtn = document.getElementById("sahaOpticPushBtn");
        const tabsEl = bar.querySelector("#opticTabs");
        tabsEl.innerHTML = `
            <button class="ah-tab optic-tool" data-opt-tool="drawer" title="Siyahı panelini aç / bağla"><i class="fa-solid fa-bars"></i></button>
            ${rmBadgeText ? `<span class="optic-rm-pill" title="RM filtri">${esc(rmBadgeText)}</span>` : ""}
            <button class="ah-tab optic-tool optic-undo" data-opt-tool="sahaFloatUndoBtn" title="Son əməliyyatı geri qaytar" ${undoStack.length > 0 && rbac().can("editMap") ? "" : "hidden"}><i class="fa-solid fa-rotate-left"></i></button>
            ${tabs.map(t => `<button class="ah-tab optic-tab ${isTabOn(t.k) ? "active" : ""}" data-opt-tab="${t.k}" style="--opt-col:${t.col}" aria-pressed="${isTabOn(t.k)}">
                <i class="fa-solid ${t.icon}"></i><span class="opt-lbl">${t.lbl}</span><span class="opt-sh">${({ redActive: "Qəza", foReady: "FO", waiting: "İcrada", tasks: "Tapşırıq", repairs: "Təmir", done: "Bitən", archive: "Arxiv" })[t.k] || t.lbl}</span><span class="ah-cnt">${t.cnt}</span></button>`).join("")}
            <button class="ah-tab optic-tool" data-opt-tool="sahaSearchBtn" title="Axtarış (Ctrl+K)"><i class="fa-solid fa-magnifying-glass"></i></button>
            <button class="ah-tab optic-tool" data-opt-tool="sahaSunModeBtn" title="Günəş / Tünd tema"><i class="fa-solid fa-sun"></i></button>
            ${pushBtn && !pushBtn.hidden ? `<button class="ah-tab optic-tool" data-opt-tool="sahaOpticPushBtn" title="Bildirişlər: FO çəkildi + səhər hava təhlükəsizliyi xəbərdarlığı"><i class="fa-solid fa-bell"></i></button>` : ""}
            <button class="ah-tab optic-tool" data-opt-tool="sahaManualRefreshBtn" title="Bazadan canlı yenilə"><i class="fa-solid fa-arrows-rotate"></i></button>`;
    }

    function renderLeftTree() {
        const wrap = document.getElementById("sahaTreeWrap");
        if (!wrap) return;

        // OPTİKÇİ PANELİ: Sol qovluqlar (hər qovluqda aç/bağla + xəritə checkbox-u, RM & AZ sərhəd filtri ilə)
        if (rbac().getRole() === "optic") {
            store.opticOpen = store.opticOpen || { waiting: true, done: true, fault: false, repairs: true, foReady: true, redActive: true, nodes: {} };
            store.opticOpen.nodes = store.opticOpen.nodes || {};
            store.opticVis = store.opticVis || { waiting: true, done: true, foReady: true, redActive: true, repairs: true, tasks: true, archive: false };
            const ov = store.opticVis;
            const rmBadgeText = window.BCG_OPTIC_RM ? window.BCG_OPTIC_RM.getUserRmLabel(rbac().getUserName(), rbac().getUserEmail()) : "";
            const allMuftas = store.items
                .filter(it => isMuftaItemObj(it) && Array.isArray(it.coords) && opticCanSeeCoord(it.coords[0], it.coords[1]))
                .slice()
                .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
            const waitingMuftas = allMuftas.filter(isWaitingMufta);
            const doneMuftas = allMuftas.filter(it => !isWaitingMufta(it));
            const foReadyFaults = (store.faults || []).filter(f => f && f.status === "active" && getFaultStage(f) === "fo_pulled" && opticCanSeeCoord(Number(f.lng), Number(f.lat)));
            const redActiveFaults = (store.faults || []).filter(f => f && f.status === "active" && getFaultStage(f) !== "fo_pulled" && opticCanSeeCoord(Number(f.lng), Number(f.lat)));
            const opticRepairs = (store.tasks || []).filter(t => {
                if (!t || t.target_role !== "repair" || t.status === "done") return false;
                if (parseRepairMeta(t).probType !== "Optik") return false;
                return opticCanSeeCoord(Number(t.lng), Number(t.lat));
            });
            const faults = getOpticArchivedFaults().filter(f => opticCanSeeCoord(Number(f.lng), Number(f.lat)));

            const foReadyOpen = store.opticOpen.foReady !== false;
            const redActiveOpen = store.opticOpen.redActive !== false;
            const foReadyHtml = (`
                <div style="margin-bottom:6px">
                    <div class="saha-node saha-node-proj active-proj" data-opt-toggle="foReady" style="border-left-color:#f59e0b;background:rgba(245,158,11,0.22)">
                        <span class="saha-caret">${foReadyOpen ? "▾" : "▸"}</span>
                        <input type="checkbox" data-opt-vis="foReady" ${ov.foReady !== false ? "checked" : ""} title="Xəritədə göstər/gizlət">
                        <i class="fa-solid fa-bolt" style="color:#fbbf24"></i>
                        <span class="saha-node-lbl">🟠 FO Çəkildi (Mufta vur!)</span>
                        <span class="saha-sub-metric">${foReadyFaults.length}</span>
                    </div>
                    ${foReadyOpen ? `<div class="saha-node-items">${foReadyFaults.map(f => `
                        <div class="saha-node saha-node-itemrow" data-opt-fo-flt="${esc(f.id)}" style="border-left:2px solid #f59e0b">
                            <span style="color:#fbbf24">🟠</span>
                            <span class="saha-node-lbl">${esc(f.tsh_no || "Qəza")} · FO hazırdır</span>
                            <span class="saha-sub-metric" style="color:#4ade80">Vur</span>
                        </div>`).join("") || `<div class="saha-tree-empty" style="padding:8px 10px">FO çəkilmiş qəza yoxdur.</div>`}</div>` : ""}
                </div>`);
            const redActiveHtml = (`
                <div style="margin-bottom:6px">
                    <div class="saha-node saha-node-proj active-proj" data-opt-toggle="redActive" style="border-left-color:#ef4444;background:rgba(239,68,68,0.18)">
                        <span class="saha-caret">${redActiveOpen ? "▾" : "▸"}</span>
                        <input type="checkbox" data-opt-vis="redActive" ${ov.redActive !== false ? "checked" : ""} title="Xəritədə göstər/gizlət">
                        <i class="fa-solid fa-triangle-exclamation" style="color:#f87171"></i>
                        <span class="saha-node-lbl">🔴 Aktiv Qəzalar (FO gözləyir)</span>
                        <span class="saha-sub-metric">${redActiveFaults.length}</span>
                    </div>
                    ${redActiveOpen ? `<div class="saha-node-items">${redActiveFaults.map(f => `
                        <div class="saha-node saha-node-itemrow" data-opt-fo-flt="${esc(f.id)}" style="border-left:2px solid #ef4444">
                            <span style="color:#f87171">🔴</span>
                            <span class="saha-node-lbl">${esc(f.tsh_no || "Qəza")} · FO gözləyir</span>
                            <span class="saha-sub-metric" style="color:#f87171">Bax</span>
                        </div>`).join("") || `<div class="saha-tree-empty" style="padding:8px 10px">Aktiv qəza yoxdur.</div>`}</div>` : ""}
                </div>`);

            const waitTree = store.opticOpen.waiting !== false ? buildMuftaTreeHtml(waitingMuftas, "waiting", store.opticOpen.nodes) : "";
            const doneTree = store.opticOpen.done !== false ? buildMuftaTreeHtml(doneMuftas, "done", store.opticOpen.nodes) : "";
            const faultRows = store.opticOpen.fault === true ? `<div class="saha-node-items">${
                faults.length ? faults.map((f, idx) => {
                    const stg = getFaultStage(f);
                    const stLbl = stg === "resolved" ? "🟢 Hazır ✓" : (stg === "fo_pulled" ? "🟠 FO çəkildi" : "🔴 Gözləyir");
                    const stCol = stg === "resolved" ? "#4ade80" : (stg === "fo_pulled" ? "#fbbf24" : "#f87171");
                    return `<div class="saha-node saha-node-itemrow" data-opt-flt="${esc(f.id)}">
                        <i class="fa-solid fa-triangle-exclamation" style="color:${stCol};font-size:12px"></i>
                        <span class="saha-node-lbl">${idx + 1}. ${esc(f.tsh_no || "Qəza")}</span>
                        <span class="saha-sub-metric" style="color:${stCol}">${stLbl}</span>
                    </div>`;
                }).join("")
                    : `<div class="saha-tree-empty" style="padding:8px 10px">Göndərilmiş qəza yoxdur.</div>`
            }</div>` : "";

            const optRepOpen = store.opticOpen.repairs !== false;
            const opticRepairsHtml = `
                <div style="margin-bottom:6px">
                    <div class="saha-node saha-node-proj active-proj" data-opt-toggle="repairs" style="border-left-color:#a855f7;background:rgba(168,85,247,0.18)">
                        <span class="saha-caret">${optRepOpen ? "▾" : "▸"}</span>
                        <input type="checkbox" data-opt-vis="repairs" ${ov.repairs !== false ? "checked" : ""} title="Xəritədə göstər/gizlət">
                        <i class="fa-solid fa-screwdriver-wrench" style="color:#d8b4fe"></i>
                        <span class="saha-node-lbl">🛠️ Təmir-Bərpa (Optik)</span>
                        <span class="saha-sub-metric">${opticRepairs.length}</span>
                    </div>
                    ${optRepOpen && !opticRepairs.length ? `<div class="saha-node-items"><div class="saha-tree-empty" style="padding:8px 10px">Açıq optik təmir-bərpa yoxdur.</div></div>` : ""}
                    ${optRepOpen && opticRepairs.length ? `<div class="saha-node-items">${opticRepairs.map(r => {
                        const m = parseRepairMeta(r);
                        return `<div class="saha-node saha-node-itemrow" data-opt-rep-fly="${esc(r.id)}" style="border-left:2px solid #a855f7">
                            <span style="color:#d8b4fe">🛠️</span>
                            <span class="saha-node-lbl">${esc(r.title)}${m.ptType ? ` (${esc(m.ptType)})` : ""}</span>
                            <span class="saha-sub-metric" style="color:#d8b4fe">Bax</span>
                        </div>`;
                    }).join("")}</div>` : ""}
                </div>`;

            const opticSections = {
                tasks: renderMyTasksSidebarBlock("optic"),
                repairs: opticRepairsHtml,
                foReady: foReadyHtml,
                redActive: redActiveHtml,
                waiting: `
                <div>
                    <div class="saha-node saha-node-proj active-proj" data-opt-toggle="waiting" style="border-left-color:#f59e0b">
                        <span class="saha-caret">${store.opticOpen.waiting !== false ? "▾" : "▸"}</span>
                        <input type="checkbox" data-opt-vis="waiting" ${ov.waiting !== false ? "checked" : ""} title="Xəritədə göstər/gizlət">
                        <i class="fa-solid fa-hourglass-half" style="color:#fbbf24"></i>
                        <span class="saha-node-lbl">İcrada olan muftalar</span>
                        <span class="saha-sub-metric">${waitingMuftas.length}</span>
                    </div>
                    ${waitTree}
                </div>`,
                done: `
                <div style="margin-top:6px">
                    <div class="saha-node saha-node-proj" data-opt-toggle="done" style="border-left-color:#22c55e">
                        <span class="saha-caret">${store.opticOpen.done !== false ? "▾" : "▸"}</span>
                        <input type="checkbox" data-opt-vis="done" ${ov.done !== false ? "checked" : ""} title="Xəritədə göstər/gizlət">
                        <i class="fa-solid fa-circle-check" style="color:#4ade80"></i>
                        <span class="saha-node-lbl">İcra olunan muftalar</span>
                        <span class="saha-sub-metric">${doneMuftas.length}</span>
                    </div>
                    ${doneTree}
                </div>`,
                archive: `
                <div style="margin-top:6px">
                    <div class="saha-node saha-node-proj" data-opt-toggle="fault" style="border-left-color:#ef4444">
                        <span class="saha-caret">${store.opticOpen.fault === true ? "▾" : "▸"}</span>
                        <input type="checkbox" data-opt-vis="archive" ${ov.archive === true ? "checked" : ""} title="Arxiv qəzaları xəritədə göstər/gizlət">
                        <i class="fa-solid fa-triangle-exclamation" style="color:#f87171"></i>
                        <span class="saha-node-lbl">🚨 Qəza (Arxiv)</span>
                        <span class="saha-sub-metric">${faults.length}</span>
                    </div>
                    ${faultRows}
                </div>`
            };
            // HOME tipli ÜST TAB ZOLAĞI: aktiv tab = xəritədə görünür + aşağıdakı siyahıda açılır (2-3 tab eyni anda)
            // Sıra: əvvəl təcili işlər (qəza → FO çəkildi → gözləyən mufta), sonra tapşırıq/təmir, sonda tarixçə
            const OPTIC_TABS = [
                { k: "redActive", icon: "fa-triangle-exclamation", lbl: "Aktiv Qəza", cnt: redActiveFaults.length, col: "#ef4444" },
                { k: "foReady", icon: "fa-bolt", lbl: "FO Çəkildi", cnt: foReadyFaults.length, col: "#f59e0b" },
                { k: "waiting", icon: "fa-hourglass-half", lbl: "İcrada mufta", cnt: waitingMuftas.length, col: "#f59e0b" },
                { k: "tasks", icon: "fa-list-check", lbl: "Tapşırıq", cnt: getMyTasks("optic").length, col: "#3b82f6" },
                { k: "repairs", icon: "fa-screwdriver-wrench", lbl: "Təmir-Bərpa", cnt: opticRepairs.length, col: "#a855f7" },
                { k: "done", icon: "fa-circle-check", lbl: "İcra olunan", cnt: doneMuftas.length, col: "#22c55e" },
                { k: "archive", icon: "fa-box-archive", lbl: "Arxiv", cnt: faults.length, col: "#94a3b8" }
            ];
            const isTabOn = k => (k === "archive" ? ov.archive === true : ov[k] !== false);
            renderOpticTopBar(OPTIC_TABS, isTabOn, rmBadgeText);
            const activeSections = OPTIC_TABS.filter(t => isTabOn(t.k)).map(t => opticSections[t.k]).join("");
            wrap.innerHTML = activeSections || `<div class="saha-tree-empty" style="padding:10px">Yuxarıdan bölmə seçin (eyni anda 2-3 bölmə açmaq olar).</div>`;

            wrap.querySelectorAll("[data-opt-vis]").forEach(cb => cb.onchange = e => {
                e.stopPropagation();
                const k = cb.dataset.optVis;
                store.opticVis = store.opticVis || {};
                store.opticVis[k] = cb.checked;
                saveStore();
                refreshMap();
            });
            wrap.querySelectorAll("[data-opt-toggle]").forEach(row => row.onclick = e => {
                if (e.target.closest("input,button")) return;
                const k = row.dataset.optToggle;
                store.opticOpen[k] = k === "fault" ? !store.opticOpen[k] : (store.opticOpen[k] === false);
                saveStore(); renderLeftTree();
            });
            wrap.querySelectorAll("[data-opt-rep-fly]").forEach(row => row.onclick = () => {
                const r = (store.tasks || []).find(x => x.id === row.dataset.optRepFly);
                if (!r) return;
                const m = parseRepairMeta(r);
                if (window.map && Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lng))) {
                    setSideOpen(false);
                    window.map.flyTo({ center: [Number(r.lng), Number(r.lat)], zoom: 17.5, duration: 650 });
                }
                openModal(`🛠️ Təmir-Bərpa · ${r.title}`, `
                    <div style="font-size:12px;color:#e2e8f0;display:flex;flex-direction:column;gap:6px">
                        <div><b>Nöqtə növü:</b> ${esc(m.ptType || "—")} · <b>Problem:</b> <span style="color:#d8b4fe">${esc(m.probType)}</span></div>
                        <div><b>Aşkarlanma tarixi:</b> ${esc(m.detectedDate || "—")}</div>
                        ${m.reason ? `<div><b>Səbəb:</b> ${esc(m.reason)}</div>` : ""}
                        ${m.note ? `<div><b>Qeyd:</b> ${esc(m.note)}</div>` : ""}
                        ${Number.isFinite(Number(r.lat)) ? `<a class="saha-foot-btn" target="_blank" href="https://www.google.com/maps?q=${Number(r.lat).toFixed(6)},${Number(r.lng).toFixed(6)}" style="text-align:center;text-decoration:none"><i class="fa-solid fa-diamond-turn-right"></i> Google Maps-də aç</a>` : ""}
                    </div>`);
            });
            wrap.querySelectorAll("[data-mft-tree-toggle]").forEach(row => row.onclick = e => {
                if (e.target.closest("input,button")) return;
                const k = row.dataset.mftTreeToggle;
                store.opticOpen.nodes[k] = k.includes("||p||") ? (store.opticOpen.nodes[k] === false) : !store.opticOpen.nodes[k];
                saveStore(); renderLeftTree();
            });
            wrap.querySelectorAll("[data-item-cb]").forEach(cb => cb.onchange = e => {
                e.stopPropagation();
                const it = store.items.find(x => x.id === cb.dataset.itemCb);
                if (it) { it.visible = cb.checked; saveStore(); refreshMap(); renderLeftTree(); }
            });
            wrap.querySelectorAll("[data-item-del]").forEach(b => b.onclick = e => {
                e.stopPropagation();
                const it = store.items.find(x => x.id === b.dataset.itemDel);
                if (!it || !canModifyItem(it)) return notify("Bu muftanı silmək icazəniz yoxdur", "warning");
                if (!confirm(`"${it.name}" silinsin?`)) return;
                pushUndo();
                if (it.fromDb) syncDbDelete(it.id);
                store.items = store.items.filter(x => x.id !== it.id);
                closeEditWin(); saveStore(); selectItem(null); renderLeftTree(); refreshMap();
            });
            wrap.querySelectorAll("[data-mft-card]").forEach(row => row.onclick = e => {
                if (e.target.closest("input,button")) return;
                openMuftaDetailCard(row.dataset.mftCard);
            });
            wrap.querySelectorAll("[data-opt-flt]").forEach(row => row.onclick = () => openOpticFaultArchiveDetail(row.dataset.optFlt));
            wrap.querySelectorAll("[data-opt-fo-flt]").forEach(row => row.onclick = () => {
                const flt = (store.faults || []).find(x => x.id === row.dataset.optFoFlt);
                if (flt && window.map) {
                    setSahaSideClosed(true);
                    window.map.flyTo({ center: [Number(flt.lng), Number(flt.lat)], zoom: 18, duration: 650 });
                }
                openFaultDetailModal(row.dataset.optFoFlt);
            });
            bindMyTasksSidebar(wrap);
            return;
        }

        // SAHƏ → 2) NÖQTƏ TƏYİNİ (İLKİN BAXIŞ) REJİMİ: Yalnız ilkin baxış üçün çəkilən materiallar (İcradan TAM AYRI!)
        if (rt.sahaSubmode === "survey" && rbac().can("viewSurvey")) {
            const draft = store.surveyDraftItems || [];
            if (!draft.length) {
                wrap.innerHTML = `<div class="saha-tree-empty" style="border-left:3px solid #22d3ee;padding-left:10px">
                    <b style="color:#67e8f9">📍 Nöqtə Təyini (İlkin Baxış)</b><br>
                    Yuxarıdan layihə/nöqtə seçin və ya əllə yazın, <b>+📍</b> ilə ilkin sxemi (dirək, quyu, FO kabel, elektrik, mənbə) çəkin və <b>Nöqtə təyinini bazaya göndər</b> basın.
                </div>`;
                return;
            }
            // v189: qovluqlar = kataloqun 5 QRUPU (Fundament · Elektrik · Fiber-Optik · Boru · Qazıntı) — materialın öz qrupu
            const svc = window.BCG_SURVEY_CATALOG;
            const grpTitle = new Map((svc?.GROUPS || []).map(g => [g.id, g.title]));
            const grpOrder = (svc?.GROUPS || []).map(g => g.title);
            const groups = new Map();
            draft.forEach(it => {
                const ex = (svc && Array.isArray(it.excelKeys) && it.excelKeys.length) ? svc.BY_KEY.get(it.excelKeys[0]) : null;
                const sub = (ex && grpTitle.get(ex.group)) || resolveSubGroup(it.objType, it.owner);
                if (!groups.has(sub)) groups.set(sub, []);
                groups.get(sub).push(it);
            });
            const orderedSubs = Array.from(groups.keys()).sort((a, b) => {
                const ia = grpOrder.indexOf(a) !== -1 ? grpOrder.indexOf(a) : 10 + (SUB_ORDER.indexOf(a) === -1 ? 99 : SUB_ORDER.indexOf(a));
                const ib = grpOrder.indexOf(b) !== -1 ? grpOrder.indexOf(b) : 10 + (SUB_ORDER.indexOf(b) === -1 ? 99 : SUB_ORDER.indexOf(b));
                return ia - ib;
            });
            wrap.innerHTML = orderedSubs.map(subName => {
                const list = groups.get(subName);
                const first = list[0];
                const isLineG = OBJ_META[first.objType]?.kind === "line";
                const metric = isLineG ? `${Math.round(list.reduce((s, it) => s + lineMeters(it.coords), 0))} m` : `${list.length}`;
                return `<div>
                    <div class="saha-node saha-node-subrow">
                        ${inlineIconSvg(first.objType, first.owner)}
                        <span class="saha-node-lbl">${esc(subName)}</span>
                        <span class="saha-sub-metric">${metric}</span>
                    </div>
                    <div class="saha-node-items">${list.map(it => `
                        <div class="saha-node saha-node-itemrow ${rt.selectedId === it.id ? "selected" : ""}" data-sv-draft="${it.id}">
                            <input type="checkbox" data-sv-draft-cb="${it.id}" ${it.visible !== false ? "checked" : ""}>
                            ${inlineIconSvg(it.objType, it.owner)}
                            <span class="saha-node-lbl">${esc(it.name)}${it.type === "line" ? ` — ${Math.round(lineMeters(it.coords))} m` : ""}</span>
                            <button class="saha-node-del" data-sv-draft-del="${it.id}" title="Sil"><i class="fa-solid fa-trash"></i></button>
                        </div>`).join("")}</div>
                </div>`;
            }).join("");

            wrap.querySelectorAll("[data-sv-draft-cb]").forEach(cb => cb.onchange = e => {
                e.stopPropagation();
                const it = (store.surveyDraftItems || []).find(x => x.id === cb.dataset.svDraftCb);
                if (it) { it.visible = cb.checked; saveStore(); refreshMap(); renderLeftTree(); }
            });
            wrap.querySelectorAll("[data-sv-draft-del]").forEach(b => b.onclick = e => {
                e.stopPropagation();
                pushUndo();
                store.surveyDraftItems = (store.surveyDraftItems || []).filter(x => x.id !== b.dataset.svDraftDel);
                closeEditWin(); saveStore(); selectItem(null); renderLeftTree(); refreshMap();
            });
            wrap.querySelectorAll("[data-sv-draft]").forEach(row => row.onclick = e => {
                if (e.target.closest("input,button")) return;
                selectItem(row.dataset.svDraft, true);
            });
            return;
        }

        const fieldProjects = store.projects.filter(p => p.pmoId !== "optic_mufta" && p.name !== "Optik Muftalar");
        const myFieldTasksHtml = rbac().getRole() === "field" ? renderMyTasksSidebarBlock("field") : "";
        if (!fieldProjects.length) {
            wrap.innerHTML = myFieldTasksHtml + `<div class="saha-tree-empty">Yuxarıdan <b>Layihə → Rayon → Nöqtə</b> seçin və sağ-aşağıdakı <b>+📍</b> düyməsi ilə işə başlayın.</div>`;
            bindMyTasksSidebar(wrap);
            return;
        }

        const activeVal = String(store.config.activePmoProjId || "");
        wrap.innerHTML = myFieldTasksHtml + fieldProjects.map(prj => {
            const pItems = store.items.filter(it => it.projectId === prj.id);
            const isAct = activeVal && (activeVal === String(prj.pmoId) || activeVal === `custom:${prj.id}`);

            // 3-səviyyəli ağac: Layihə → Nöqtə / TŞ → Alt-qovluqlar → Obyektlər
            const ptGroups = new Map();
            pItems.forEach(it => {
                const ptKey = (it.pointLabel || "").trim() || "Ümumi nöqtə";
                if (!ptGroups.has(ptKey)) ptGroups.set(ptKey, []);
                ptGroups.get(ptKey).push(it);
            });

            const subsHtml = prj.open !== false ? Array.from(ptGroups.entries()).map(([ptName, ptList]) => {
                const ptVisCnt = ptList.filter(it => it.visible !== false).length;
                const ptAllVis = ptVisCnt === ptList.length;
                const ptSomeVis = ptVisCnt > 0 && ptVisCnt < ptList.length;
                const ptIsOpen = !(prj.ptOpen && prj.ptOpen[ptName] === false);

                const groups = new Map();
                ptList.forEach(it => {
                    const sub = resolveSubGroup(it.objType, it.owner);
                    if (!groups.has(sub)) groups.set(sub, []);
                    groups.get(sub).push(it);
                });
                const orderedSubs = Array.from(groups.keys()).sort((a, b) => {
                    const ia = SUB_ORDER.indexOf(a), ib = SUB_ORDER.indexOf(b);
                    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
                });

                const ptSubsHtml = ptIsOpen ? `<div class="saha-node-sub">${orderedSubs.map(subName => {
                    const list = groups.get(subName);
                    const first = list[0];
                    const isLineGroup = OBJ_META[first.objType]?.kind === "line";
                    const metric = isLineGroup
                        ? `${Math.round(list.reduce((s, it) => s + lineMeters(it.coords), 0))} m`
                        : `${list.length}`;
                    const visCnt = list.filter(it => it.visible !== false).length;
                    const allVis = visCnt === list.length;
                    const someVis = visCnt > 0 && visCnt < list.length;
                    const subKey = `${ptName}||${subName}`;
                    const subIsOpen = Boolean(prj.subOpen && prj.subOpen[subKey]);

                    const itemsHtml = subIsOpen ? `<div class="saha-node-items">${list.map(it => {
                        const extra = it.type === "line" ? ` — ${Math.round(lineMeters(it.coords))} m` : (it.type === "polygon" ? ` — ${Math.round(polyAreaM2(it.coords))} m²` : "");
                        return `<div class="saha-node saha-node-itemrow ${rt.selectedId === it.id ? "selected" : ""}" data-item="${it.id}">
                            <input type="checkbox" data-item-cb="${it.id}" ${it.visible !== false ? "checked" : ""}>
                            ${inlineIconSvg(it.objType, it.owner)}
                            <span class="saha-node-lbl">${esc(it.name)}${extra}</span>
                            <button class="saha-node-del" data-item-del="${it.id}" title="Sil"><i class="fa-solid fa-trash"></i></button>
                        </div>`;
                    }).join("")}</div>` : "";

                    return `<div>
                        <div class="saha-node saha-node-subrow" data-sub-toggle="${prj.id}||${esc(ptName)}||${esc(subName)}">
                            <span class="saha-caret">${subIsOpen ? "▾" : "▸"}</span>
                            <input type="checkbox" data-sub-cb="${prj.id}||${esc(ptName)}||${esc(subName)}" ${allVis ? "checked" : ""} data-indet="${someVis ? "1" : "0"}">
                            ${inlineIconSvg(first.objType, first.owner)}
                            <span class="saha-node-lbl">${esc(subName)}</span>
                            <span class="saha-sub-metric">${metric}</span>
                            <button class="saha-node-del" data-sub-del="${prj.id}||${esc(ptName)}||${esc(subName)}" title="Alt-qovluğu sil"><i class="fa-solid fa-trash"></i></button>
                        </div>
                        ${itemsHtml}
                    </div>`;
                }).join("")}</div>` : "";

                return `<div>
                    <div class="saha-node saha-node-subrow" data-pt-toggle="${prj.id}||${esc(ptName)}" style="background:rgba(15,23,42,0.58);border-left:2px solid #38bdf8" title="1x klik: Aç/Yığ · 2x klik: Nöqtəyə yaxınlaş">
                        <span class="saha-caret">${ptIsOpen ? "▾" : "▸"}</span>
                        <input type="checkbox" data-pt-cb="${prj.id}||${esc(ptName)}" ${ptAllVis ? "checked" : ""} data-indet="${ptSomeVis ? "1" : "0"}">
                        <i class="fa-solid fa-location-dot" style="color:#38bdf8;font-size:12px"></i>
                        <span class="saha-node-lbl">${esc(ptName)}</span>
                        <span class="saha-sub-metric">${ptList.length}</span>
                    </div>
                    ${ptSubsHtml}
                </div>`;
            }).join("") : "";

            const canVerify = rbac().can("verifyMap");
            const canKmz = rbac().can("kmzExport");
            return `<div>
                <div class="saha-node saha-node-proj ${isAct ? "active-proj" : ""}" data-prj-row="${prj.id}">
                    <span class="saha-caret" data-prj-toggle="${prj.id}">${prj.open !== false ? "▾" : "▸"}</span>
                    <input type="checkbox" data-prj-cb="${prj.id}" ${prj.visible !== false ? "checked" : ""}>
                    <i class="fa-solid fa-folder" style="color:${prj.verified ? "#4ade80" : (isAct ? "#fbbf24" : "#9aa0a6")}"></i>
                    <span class="saha-node-lbl">${esc(prj.name)}${prj.verified ? " ✓" : ""}</span>
                    ${canVerify ? `<button class="saha-node-kmz" data-prj-verify="${prj.id}" title="Xəritəni təsdiqlə" style="${prj.verified ? "color:#4ade80;border-color:#4ade80" : ""}">✓</button>` : ""}
                    ${canKmz ? `<button class="saha-node-kmz" data-prj-kmz="${prj.id}" title="Bu layihəni KMZ endir">KMZ</button>` : ""}
                    <button class="saha-node-del" data-prj-del="${prj.id}" title="Qovluğu sil"><i class="fa-solid fa-trash"></i></button>
                </div>
                ${prj.open !== false && subsHtml ? `<div class="saha-node-sub">${subsHtml}</div>` : ""}
            </div>`;
        }).join("");

        // Indeterminate checkboxes
        wrap.querySelectorAll("[data-indet='1']").forEach(cb => { cb.indeterminate = true; });
        bindMyTasksSidebar(wrap);

        // Bindings
        wrap.querySelectorAll("[data-prj-row]").forEach(row => row.onclick = e => {
            if (e.target.closest("input,button,[data-prj-toggle]")) return;
            const p = store.projects.find(x => x.id === row.dataset.prjRow);
            if (!p) return;
            store.config.activePmoProjId = p.pmoId ? String(p.pmoId) : `custom:${p.id}`;
            saveStore(); renderPickerDropdowns(); renderLeftTree();
        });
        wrap.querySelectorAll("[data-prj-toggle]").forEach(el => el.onclick = e => {
            e.stopPropagation();
            const p = store.projects.find(x => x.id === el.dataset.prjToggle);
            if (p) { p.open = p.open === false; saveStore(); renderLeftTree(); }
        });
        wrap.querySelectorAll("[data-prj-cb]").forEach(cb => cb.onchange = e => {
            e.stopPropagation();
            const p = store.projects.find(x => x.id === cb.dataset.prjCb);
            if (p) { p.visible = cb.checked; saveStore(); refreshMap(); }
        });
        wrap.querySelectorAll("[data-prj-verify]").forEach(b => b.onclick = async e => {
            e.stopPropagation();
            if (!rbac().can("verifyMap")) return notify("Yalnız GIS Admin xəritəni təsdiqləyə bilər", "warning");
            const pid = b.dataset.prjVerify;
            const p = store.projects.find(x => x.id === pid);
            if (!p) return;
            p.verified = !p.verified;
            const newStatus = p.verified ? "map_ok" : "pending";
            const prjItems = store.items.filter(it => it.projectId === pid);
            prjItems.forEach(it => { it.verified = p.verified; it.approvalStatus = newStatus; });
            saveStore(); renderLeftTree();
            // Supabase field_inventory cədvəlində approval_status yenilə
            for (const it of prjItems) {
                if (it.fromDb) syncDbUpdate(it.id, { approval_status: newStatus });
            }
            notify(p.verified ? `"${p.name}" — Təsdiqləndi (map_ok) ✓` : `"${p.name}" təsdiqi ləğv edildi`, "success");
        });
        wrap.querySelectorAll("[data-prj-kmz]").forEach(b => b.onclick = e => {
            e.stopPropagation();
            if (!rbac().can("kmzExport")) return notify("Bu rolda KMZ ixrac icazəsi yoxdur", "warning");
            exportToKmz(b.dataset.prjKmz);
        });
        wrap.querySelectorAll("[data-prj-del]").forEach(b => b.onclick = e => {
            e.stopPropagation();
            const pid = b.dataset.prjDel;
            const p = store.projects.find(x => x.id === pid);
            if (!p) return;
            if (!rbac().can("editMap") || (rbac().getRole() === "field" && p.verified)) return notify("Təsdiqlənmiş layihəni silmək olmaz", "warning");
            if (!confirm(`"${p.name}" qovluğu və içindəki bütün obyektlər silinsin?`)) return;
            pushUndo();
            store.projects = store.projects.filter(x => x.id !== pid);
            store.items = store.items.filter(it => it.projectId !== pid);
            if (store.config.activePmoProjId === `custom:${pid}` || store.config.activePmoProjId === String(p.pmoId)) {
                store.config.activePmoProjId = "";
            }
            closeEditWin(); saveStore(); selectItem(null); renderPickerDropdowns(); renderLeftTree(); refreshMap();
        });
        const matchPt = (it, ptName) => ((it.pointLabel || "").trim() || "Ümumi nöqtə") === ptName;
        wrap.querySelectorAll("[data-pt-toggle]").forEach(row => {
            row.onclick = e => {
                if (e.target.closest("input,button")) return;
                const [pid, ptName] = row.dataset.ptToggle.split("||");
                const p = store.projects.find(x => x.id === pid);
                if (p) {
                    p.ptOpen = p.ptOpen || {};
                    p.ptOpen[ptName] = p.ptOpen[ptName] === false ? true : false;
                    saveStore(); renderLeftTree();
                }
            };
            row.ondblclick = e => {
                if (e.target.closest("input,button")) return;
                const [pid, ptName] = row.dataset.ptToggle.split("||");
                flyToItemsList(store.items.filter(it => it.projectId === pid && matchPt(it, ptName)));
            };
        });
        wrap.querySelectorAll("[data-pt-cb]").forEach(cb => cb.onchange = e => {
            e.stopPropagation();
            const [pid, ptName] = cb.dataset.ptCb.split("||");
            store.items.filter(it => it.projectId === pid && matchPt(it, ptName)).forEach(it => { it.visible = cb.checked; });
            saveStore(); refreshMap(); renderLeftTree();
        });
        wrap.querySelectorAll("[data-sub-toggle]").forEach(row => row.onclick = e => {
            if (e.target.closest("input,button")) return;
            const [pid, ptName, sub] = row.dataset.subToggle.split("||");
            const p = store.projects.find(x => x.id === pid);
            if (p) {
                p.subOpen = p.subOpen || {};
                const sk = `${ptName}||${sub}`;
                p.subOpen[sk] = !p.subOpen[sk];
                saveStore(); renderLeftTree();
            }
        });
        wrap.querySelectorAll("[data-sub-del]").forEach(b => b.onclick = e => {
            e.stopPropagation();
            const [pid, ptName, sub] = b.dataset.subDel.split("||");
            const subItems = store.items.filter(it => it.projectId === pid && matchPt(it, ptName) && resolveSubGroup(it.objType, it.owner) === sub);
            if (!rbac().can("editMap") || subItems.some(it => !canModifyItem(it))) return notify("Təsdiqlənmiş və ya başqasının işini silmək olmaz", "warning");
            if (!confirm(`"${ptName} → ${sub}" alt-qovluğundakı bütün obyektlər silinsin?`)) return;
            pushUndo();
            store.items = store.items.filter(it => !(it.projectId === pid && matchPt(it, ptName) && resolveSubGroup(it.objType, it.owner) === sub));
            closeEditWin(); saveStore(); selectItem(null); renderLeftTree(); refreshMap();
        });
        wrap.querySelectorAll("[data-sub-cb]").forEach(cb => cb.onchange = e => {
            e.stopPropagation();
            const [pid, ptName, sub] = cb.dataset.subCb.split("||");
            store.items.filter(it => it.projectId === pid && matchPt(it, ptName) && resolveSubGroup(it.objType, it.owner) === sub).forEach(it => { it.visible = cb.checked; });
            saveStore(); refreshMap(); renderLeftTree();
        });
        wrap.querySelectorAll("[data-item-cb]").forEach(cb => cb.onchange = e => {
            e.stopPropagation();
            const it = store.items.find(x => x.id === cb.dataset.itemCb);
            if (it) { it.visible = cb.checked; saveStore(); refreshMap(); renderLeftTree(); }
        });
        wrap.querySelectorAll("[data-item-del]").forEach(b => b.onclick = e => {
            e.stopPropagation();
            const id = b.dataset.itemDel;
            const it = store.items.find(x => x.id === id);
            if (!it) return;
            if (!canModifyItem(it)) return notify("Təsdiqlənmiş və ya başqasının obyektini silmək olmaz", "warning");
            if (!confirm(`"${it.name}" silinsin?`)) return;
            pushUndo();
            if (it.fromDb) syncDbDelete(it.id);
            store.items = store.items.filter(x => x.id !== id);
            closeEditWin(); saveStore(); selectItem(null); renderLeftTree(); refreshMap();
        });
        wrap.querySelectorAll("[data-item]").forEach(row => row.onclick = e => {
            if (e.target.closest("input,button")) return;
            selectItem(row.dataset.item, true);
        });
    }

    /* ========================================================================
       7) SEÇİM, YERLƏŞDİRMƏ VƏ REDAKTƏ (XƏRİTƏDƏ SÜRÜŞDÜRMƏ)
       ======================================================================== */
    let selBarAutoTimer = null;

    function selectItem(id, fly = false, autoHideMs = 0, enableQuickDrag = false) {
        clearTimeout(selBarAutoTimer);
        rt.selectedId = id;
        const it = findEditableItem(id);
        const bar = document.getElementById("mmSelBar");
        if (!it) {
            bar?.classList.remove("show");
            if (!document.getElementById("sahaEditWin") || document.getElementById("sahaEditWin").hidden) {
                rt.editingId = null;
            }
            refreshMap(); renderLeftTree();
            return;
        }
        document.getElementById("mmSelName").textContent = it.name;
        const metaTxt = it.type === "line" ? `${Math.round(lineMeters(it.coords))} m · ${fmtTs(it.createdAt)}`
            : it.type === "polygon" ? `${Math.round(polyAreaM2(it.coords))} m² · ${fmtTs(it.createdAt)}`
            : fmtTs(it.createdAt);
        document.getElementById("mmSelMeta").textContent = metaTxt;
        const pt = it.type === "point" ? it.coords : it.coords[0];
        if (pt) document.getElementById("mmSelNav").href = `https://www.google.com/maps?q=${pt[1].toFixed(6)},${pt[0].toFixed(6)}`;
        if ((rt.mode === "field" || (rt.mode === "admin_home" && (rt.editingSurveyId || rt.editingInventoryProjId))) && !rt.placing) {
            bar?.classList.add("show");
            if (autoHideMs > 0) {
                selBarAutoTimer = setTimeout(() => { bar?.classList.remove("show"); }, autoHideMs);
            }
        }
        // Nöqtə üzərinə klik edəndə sürüşdürmə (Edit) dərhal aktiv olsun
        if (enableQuickDrag && (rbac().getRole() === "optic" ? canMoveItem(it) : canModifyItem(it))) {
            if (rt.editingId !== it.id) rt.editVertIdx = (it.type === "line" || it.type === "polygon") ? it.coords.length - 1 : -1; // son təpə seçili (qırmızı)
            rt.editingId = it.id;
        }

        if (fly && window.map) {
            if (it.type === "point") window.map.flyTo({ center: it.coords, zoom: Math.max(window.map.getZoom(), 17.5), duration: 650 });
            else if (it.coords.length >= 2) {
                const b = new maplibregl.LngLatBounds();
                it.coords.forEach(c => b.extend(c));
                window.map.fitBounds(b, { padding: 70, maxZoom: 18, duration: 650 });
            }
        }
        refreshMap(); renderLeftTree();
    }

    function openEditWin(id) {
        const it = findEditableItem(id);
        if (!it) return;
        if (!canModifyItem(it) && !canMoveItem(it)) {
            if (rbac().getRole() === "optic" && isOwnOpticItem(it)) return notify("Bu mufta üçün 2 yer dəyişmə və 2 düzəliş hüququ bitib — admin ilə əlaqə saxlayın", "warning");
            return notify("Bu rolda redaktə icazəsi yoxdur (və ya təsdiqlənib)", "warning");
        }
        const sameEd = rt.editingId === id;
        rt.editingId = canMoveItem(it) ? id : null;
        if (!sameEd || rt.editVertIdx < 0 || rt.editVertIdx >= (it.coords?.length || 0)) rt.editVertIdx = (it.type === "line" || it.type === "polygon") ? it.coords.length - 1 : -1;
        refreshMap();

        const isPt = it.type === "point";
        const meas = isPt ? `Lat: ${it.coords[1].toFixed(6)} · Lng: ${it.coords[0].toFixed(6)}` : `Uzunluq: ${Math.round(lineMeters(it.coords))} m`;
        document.getElementById("sahaEditTitle").textContent = `Redaktə: ${it.name}`;
        // Növ siyahısı: Nöqtə Təyini obyektlərində YENİ kataloq (seçicidəki adlarla), İcrada standart + istifadəçinin yaratdığı növlər
        const svCat = window.BCG_SURVEY_CATALOG;
        const isSvItem = Boolean(svCat) && Array.isArray(it.excelKeys) && it.excelKeys.length > 0 && (it.type === "line" || it.type === "point");
        const svLabel = k => { const x = svCat?.BY_KEY?.get(k); return x ? (it.type === "point" ? (x.short || x.label) : x.label) : k; };
        let edTypeOptions = "";
        if (isSvItem) {
            const cur = it.excelKeys[0];
            const groups = it.type === "line"
                ? [["fo", "🧵 FO Kabel"], ["elektrik", "⚡ Elektrik & SİP"], ["boru", "🕳️ Borular"], ["qazinti", "🚜 Qazıntı, Bərpa & Keçidlər"]].map(([g, t]) => [t, (svCat.METER_ITEMS || []).filter(x => x.group === g)])
                : (svCat.POINT_GROUPS || []).map(g => [g.title, (svCat.POINT_ITEMS || []).filter(x => x.ptGroup === g.id)]);
            edTypeOptions = groups.filter(([, xs]) => xs.length).map(([t, xs]) => `<optgroup label="${esc(t)}">${xs.map(x => `<option value="${esc(x.key)}" ${x.key === cur ? "selected" : ""}>${esc(it.type === "point" ? (x.short || x.label) : x.label)}</option>`).join("")}</optgroup>`).join("");
        } else {
            const allTypes = { ...OBJ_META, ...(store.customTypes || {}) };
            edTypeOptions = Object.entries(allTypes).filter(([, m]) => m.kind === it.type).map(([k, m]) => `<option value="${esc(k)}" ${it.objType === k ? "selected" : ""}>${esc(m.label)}</option>`).join("");
        }
        const body = document.getElementById("sahaEditBody");
        body.innerHTML = `
            <div class="saha-field"><span>Ad</span><input class="saha-sel" id="edName" value="${esc(it.name)}"></div>
            <div class="saha-field"><span>Növ</span>
                <select class="saha-sel" id="edType">${edTypeOptions}</select>
            </div>
            ${isPt ? `<div class="saha-field"><span>Mülkiyyət</span>
                <select class="saha-sel" id="edOwner">
                    <option value="bcg" ${it.owner !== "other" ? "selected" : ""}>□ BCG (Ağ içi boş)</option>
                    <option value="other" ${it.owner === "other" ? "selected" : ""}>■ Başqa qurum (Qara içi dolu)</option>
                </select>
            </div>` : ""}
            <div style="padding:6px 8px;border-radius:7px;background:rgba(34,197,94,0.12);border:1px solid rgba(34,197,94,0.35);color:#4ade80;font-size:11.5px">
                <div id="edMeas">${meas}</div>
                <small style="color:#cbd5e1">✋ ${isPt ? "Tutacağı xəritədə tutub sürüşdürün" : "Təpəyə toxun — seç (qırmızı) · tutub sürüşdür · <b>Sol klik</b> — seçilmişdən sonra yeni təpə · <b>Sağ klik</b> — seçilmişi sil"}</small>
                ${!isPt ? `<div class="ed-vtx-row">
                    <button type="button" class="ed-vtx-btn minus" id="edPopVert" title="Seçilmiş (qırmızı) təpəni sil">−</button>
                    <span class="ed-vtx-info">Təpə <b>${rt.editVertIdx + 1}</b> / ${it.coords.length}<br><small>+ = mərkəzdəki nişana</small></span>
                    <button type="button" class="ed-vtx-btn plus" id="edAddVert" title="Xəritənin mərkəzinə (nişana) yeni təpə — seçilmişdən sonra">+</button>
                </div>` : ""}
            </div>
            <div class="saha-btn-row">
                <button class="saha-foot-btn" id="edCancel">Bağla</button>
                <button class="saha-foot-btn primary" id="edSave">Saxla</button>
            </div>`;

        body.querySelector("#edPopVert")?.addEventListener("click", () => { sahaVertexDelete(it, rt.editVertIdx); });
        body.querySelector("#edAddVert")?.addEventListener("click", () => {
            const c = window.map?.getCenter();
            if (c) sahaVertexAdd(it, snapPoint([Number(c.lng.toFixed(6)), Number(c.lat.toFixed(6))]));
        });
        document.body.classList.toggle("saha-vtx-edit", !isPt && rt.editingId === it.id);
        body.querySelector("#edCancel").onclick = closeEditWin;
        body.querySelector("#edSave").onclick = () => {
            let newName = body.querySelector("#edName").value.trim() || it.name;
            let newType = body.querySelector("#edType").value;
            let newKeys = null;
            if (isSvItem) {
                const k0 = newType;
                if (k0 !== it.excelKeys[0]) {
                    const rest = it.excelKeys.slice(1).filter(k => k !== k0);
                    newKeys = [k0, ...rest];
                    const oldAuto = svLabel(it.excelKeys[0]);
                    if (newName === it.name && String(it.name || "").replace(/^Mövcud\s+/, "").startsWith(oldAuto)) {
                        newName = `${it.owner === "other" && it.type === "point" ? "Mövcud " : ""}${svLabel(k0)}${rest.length ? ` (+${rest.length})` : ""}`;
                    }
                }
                newType = it.type === "line" ? mapExcelKeyToLineObjType(k0) : mapExcelKeyToPointObjType(k0);
            }
            const newOwner = isPt ? body.querySelector("#edOwner").value : it.owner;
            const infoChanged = newName !== it.name || newType !== it.objType || Boolean(newKeys) || (isPt && newOwner !== it.owner);
            let extraMsg = "";
            if (rbac().getRole() === "optic" && infoChanged) {
                if (!canModifyItem(it)) return notify("Bu mufta üçün məlumat düzəlişi hüququ bitib (2/2) — yer dəyişməsi isə ayrıca hesablanır", "warning");
            }
            pushUndo();
            it.name = newName;
            it.objType = newType;
            if (newKeys) it.excelKeys = newKeys;
            if (isPt) it.owner = newOwner;
            if (rbac().getRole() === "optic" && infoChanged) {
                const cnt = incItemEditCount(it);
                const left = Math.max(0, OPTIC_EDIT_LIMIT - cnt);
                extraMsg = left > 0 ? ` (qalan məlumat düzəlişi: ${left})` : " (son məlumat düzəlişi istifadə olundu)";
            }
            if (it.fromDb) {
                syncDbUpdate(it.id, {
                    label: it.name,
                    kind: it.objType,
                    owner: it.owner || "bcg",
                    subfolder: resolveSubGroup(it.objType, it.owner),
                    coords: it.coords,
                    length_m: it.type === "line" ? Math.round(lineMeters(it.coords)) : 0
                });
            }
            saveStore(); closeEditWin(); selectItem(it.id, false);
            notify(`Yadda saxlanıldı${extraMsg}`, "success");
        };
        document.getElementById("sahaEditWin").hidden = false;
    }

    function closeEditWin() {
        const ew = document.getElementById("sahaEditWin"); if (ew) ew.hidden = true;
        document.body.classList.remove("saha-vtx-edit");
        rt.editingId = null;
        rt.editVertIdx = -1;
        refreshMap();
    }

    function enterPlacement(tool = null) {
        if (!rbac().can("editMap")) return notify("Bu rolda xəritəyə obyekt əlavə etmək icazəsi yoxdur", "warning");
        closeEditWin();
        const r = rbac().getRole();
        rt.placing = true;
        rt.placeTool = tool || (r === "optic" ? "optic_mufta" : "marker");
        if (r === "optic" && rt.placeTool !== "optic_mufta" && rt.placeTool !== "optic_fault") {
            rt.placeTool = "optic_mufta";
        }
        rt.draftPts = [];
        document.body.classList.add("mm-placing");
        document.getElementById("mmSelBar")?.classList.remove("show");
        // Rola görə sağ alətləri göstər: Optikçi yalnız Mufta və Qəza görür
        document.querySelectorAll("#mmArcTools .mm-arc-btn").forEach(b => {
            const t = b.dataset.tool;
            if (r === "optic") b.hidden = !(t === "optic_mufta" || t === "optic_fault");
            else if (r === "admin") b.hidden = !(t === "marker" || t === "line" || t === "polygon" || t === "optic_fault");
            else b.hidden = !(t === "marker" || t === "line" || t === "polygon");
        });
        updatePlacementUI();
        updateReticleCoords();
        refreshMap();
        // Sahə və Nöqtə Təyinində + basanda (marker) SAĞ tərəfdə 1-klik seçici açılsın!
        if (rt.placeTool === "marker" && !stickyValid()) {
            openRightPointPicker();
        }
        showPlaceHead();
    }

    function exitPlacement() {
        rt.placing = false;
        document.getElementById("mmPlaceHead")?.setAttribute("hidden", "");
        document.getElementById("mmPlaceFolderMenu")?.remove();
        rt.draftPts = [];
        if (rt.trackWatchId !== null) { navigator.geolocation?.clearWatch(rt.trackWatchId); rt.trackWatchId = null; }
        document.body.classList.remove("mm-placing");
        const mdl = document.getElementById("sahaKmzModal");
        if (mdl && (mdl.classList.contains("dock-left") || mdl.classList.contains("dock-right"))) {
            mdl.hidden = true;
            mdl.classList.remove("dock-left", "dock-right");
        }
        refreshMap();
    }

    function promptCreateCustomType(kind) {
        const label = prompt(kind === "point" ? "Yeni nöqtə növünün adı (məs. Kamera, Şkaf):" : "Yeni xətt növünün adı (məs. Kanalizasiya, Boru):", "");
        if (!label || !label.trim()) return;
        const id = uid("ct");
        store.customTypes = store.customTypes || {};
        if (kind === "point") {
            const shapes = ["square", "circle", "triangle", "diamond", "star"];
            const pick = prompt("Forma seçin: 1=Kvadrat, 2=Dairə, 3=Üçbucaq, 4=Romb, 5=Ulduz", "2");
            const shape = shapes[Math.max(0, Math.min(4, (Number(pick) || 2) - 1))];
            store.customTypes[id] = { label: label.trim(), kind: "point", shape };
        } else {
            const col = prompt("Xəttin HEX rəngi (məs. #06b6d4, #ec4899, #84cc16):", "#06b6d4") || "#06b6d4";
            const dash = confirm("Xətt qırıq-qırıq (dashed) olsun? (OK = Qırıq, Cancel = Bütöv)");
            store.customTypes[id] = { label: label.trim(), kind: "line", color: /^#[0-9a-f]{3,6}$/i.test(col.trim()) ? col.trim() : "#06b6d4", width: 3.5, dash };
        }
        rt.placeObjType = id;
        saveStore();
        updatePlacementUI();
        notify(`Yeni növ əlavə olundu: ${label.trim()}`, "success");
    }

    /* ================= v190: ARDICIL NÖQTƏ QOYMA + YUXARI PƏNCƏRƏ (rejim · qovluq · növ) ================= */
    function curSubKey() { return ((rt.mode === "field" && rt.sahaSubmode === "survey") || (rt.mode === "admin_home" && rt.editingSurveyId)) ? "survey" : "exec"; }
    function stickyValid() { return Boolean(rt.stickyPt && rt.stickyPt.sub === curSubKey()); }
    function hidePickerDock() {
        const mdl = document.getElementById("sahaKmzModal");
        if (mdl && (mdl.classList.contains("dock-left") || mdl.classList.contains("dock-right"))) { mdl.hidden = true; mdl.classList.remove("dock-left", "dock-right"); }
    }
    function addStickyPointAt(rawPt) {
        if (!stickyValid()) return openRightPointPicker();
        if (!assertInsideAzerbaijan("point", rawPt).ok) return;
        const sp = rt.stickyPt;
        if (sp.sub === "survey") {
            const n = getActiveEditList().filter(x => x.name && String(x.name).startsWith(sp.pick.shortName)).length + 1;
            addSurveyPointItem(rawPt, getActiveEditList(), rbac().getUserEmail(), curPtLabel(), { ...sp.pick, shortName: n > 1 ? `${sp.pick.shortName} ${n}` : sp.pick.shortName });
        } else {
            rt.placeObjType = sp.objType;
            rt.placeOwner = sp.owner;
            commitPlacement(true, rawPt);
        }
        if (rt.placing) { updatePlacementUI(); showPlaceHead(); }
    }
    // v192: aktiv alt qovluq (TŞ / nöqtə qrupu) — yuxarı pəncərədən seçilə bilir
    function ptSig() { return `${store.config.activePmoProjId || ""}|${store.config.activeRayonId || ""}|${store.config.activeSubId || ""}`; }
    function curPtLabel() {
        const o = store.config.activePtLabel;
        if (typeof o === "string" && store.config.activePtFor === ptSig()) return o;
        return getSubPoints(store.config.activePmoProjId, store.config.activeRayonId).find(x => String(x.id) === String(store.config.activeSubId))?.label || "";
    }
    function setPtLabel(lbl) { store.config.activePtLabel = String(lbl || ""); store.config.activePtFor = ptSig(); }
    function activeFolderInfo() {
        const v = String(store.config.activePmoProjId || "");
        let name = "";
        if (v.startsWith("custom:")) name = store.projects.find(p => p.id === v.slice(7))?.name || "";
        else if (v) name = getLiveExcelProjects().find(p => String(p.id) === v)?.name || store.projects.find(p => String(p.pmoId) === v)?.name || "";
        return { name: name || "Ümumi Sahə", sub: curPtLabel() };
    }
    function showPlaceHead() {
        if (!rt.placing || !(rt.mode === "field" || (rt.mode === "admin_home" && (rt.editingSurveyId || rt.editingInventoryProjId))) || rbac().getRole() === "optic") return;
        let h = document.getElementById("mmPlaceHead");
        if (!h) {
            h = document.createElement("div");
            h.id = "mmPlaceHead";
            h.className = "mm-place-head";
            (document.querySelector(".map-stage") || document.body).appendChild(h);
        }
        h.removeAttribute("hidden");
        const isSv = curSubKey() === "survey";
        const f = activeFolderInfo();
        const tool = rt.placeTool;
        const typeHtml = tool === "marker"
            ? (stickyValid() ? `<span class="mph-dot" style="background:${esc(rt.stickyPt.color || "#38bdf8")}"></span><span class="mph-tl">${esc(rt.stickyPt.label)}</span>` : `<span class="mph-tl">Növ seç</span>`)
            : `<span class="mph-tl">${tool === "line" ? "📏 Xətt" : tool === "polygon" ? "⬟ Poliqon" : esc(tool)}</span>`;
        const canSwitch = rt.mode === "field" && rbac().can("viewSurvey") && !surveyOnly();
        h.innerHTML = `
            <button type="button" class="mph-mode ${isSv ? "sv" : ""}" ${canSwitch ? "" : "disabled"} title="${canSwitch ? "Rejimi dəyiş: İcra ⇄ Nöqtə Təyini" : ""}">${isSv ? "N.Təyini" : "İcra"}${canSwitch ? ` <i class="fa-solid fa-right-left"></i>` : ""}</button>
            <button type="button" class="mph-folder" title="Hansı qovluğa yazılır — dəyişmək üçün toxun"><i class="fa-solid fa-folder-open"></i><span class="mph-fn">${esc(f.name)}${f.sub ? ` › ${esc(f.sub)}` : ""}</span><i class="fa-solid fa-caret-down mph-car"></i></button>
            <button type="button" class="mph-type" ${tool === "marker" ? "" : "disabled"} title="Nöqtə növünü dəyiş">${typeHtml}${tool === "marker" ? ` <i class="fa-solid fa-caret-down mph-car"></i>` : ""}</button>`;
        h.querySelector(".mph-mode").onclick = () => {
            if (!canSwitch) return;
            const keepTool = rt.placeTool;
            setSahaSubmode(isSv ? "exec" : "survey");
            rt.placing = true; rt.placeTool = keepTool; document.body.classList.add("mm-placing");
            updatePlacementUI(); showPlaceHead(); refreshMap();
            if (keepTool === "marker" && !stickyValid()) openRightPointPicker();
        };
        h.querySelector(".mph-type").onclick = () => { if (rt.placeTool === "marker") openRightPointPicker({ changeOnly: true }); };
        const lk = isSv ? svLinkActive() : null;
        if (lk) { // v196: Avicom linki — layihə/nöqtə oradan gəlir, qovluq seçimi yoxdur
            const fb = h.querySelector(".mph-folder");
            fb.classList.add("mph-link");
            fb.title = "Bu iş Avicom proqramından açılıb — layihə və nöqtə oradan gəlir. ✕ = linkdən çıx";
            fb.innerHTML = `<i class="fa-solid fa-link"></i><span class="mph-fn">${esc(lk.src || "Link")}${lk.ref ? ` › ${esc(lk.ref)}` : ""}</span><i class="fa-solid fa-xmark mph-x" title="Linkdən çıx"></i>`;
            fb.onclick = e => {
                e.stopPropagation();
                if (!e.target.closest(".mph-x")) return;
                if (!confirm("Avicom linkindən çıxılsın? (çəkilmiş, göndərilməmiş işlər həmin nöqtə üçün yadda qalır)")) return;
                exitSurveyLink(); showPlaceHead();
            };
        } else if (isSv) {
            // v197: Nöqtə Təyinində köhnə (İcra) qovluqları yoxdur — layihə/nöqtə Avicom linkindən və ya Göndər pəncərəsində yazılır
            h.querySelector(".mph-folder")?.remove();
            document.getElementById("mmPlaceFolderMenu")?.remove();
        } else h.querySelector(".mph-folder").onclick = e => { e.stopPropagation(); togglePlaceFolderMenu(h); };
        // yuxarı zolaqlarla / sağ relslə üst-üstə düşməsin
        try {
            const stage = h.offsetParent?.getBoundingClientRect() || { top: 0 };
            let top = 10;
            document.querySelectorAll(".saha-map-float-left, #sahaSubmodeBar, .saha-topbar").forEach(el => {
                if (!el.getClientRects().length) return;
                const r = el.getBoundingClientRect();
                if (r.left < innerWidth / 2 - 180 || r.right > innerWidth / 2 + 180) return; // yalnız ortadakılar
                top = Math.max(top, r.bottom - stage.top + 8);
            });
            h.style.top = `${top}px`;
        } catch (_) {}
    }
    function togglePlaceFolderMenu(head) {
        const old = document.getElementById("mmPlaceFolderMenu");
        if (old) { old.remove(); return; }
        const list = store.projects.filter(p => p.pmoId !== "optic_mufta" && p.name !== "Optik Muftalar");
        const cur = String(store.config.activePmoProjId || "");
        const curPt = curPtLabel();
        const m = document.createElement("div");
        m.id = "mmPlaceFolderMenu";
        m.className = "mm-place-fmenu";
        // v192: hər qovluğun altında onun alt qovluqları (sol paneldəki TŞ / nöqtə qrupları) da görünür
        m.innerHTML = list.map(p => {
            const val = p.pmoId ? String(p.pmoId) : `custom:${p.id}`;
            // v194: PMO layihəsində onun Rayon → TŞ nöqtələri də (seçəndə xəritə oraya gedir); + sahədən gələn alt qovluqlar
            const pmoSubs = [];
            if (p.pmoId) getRayons(val).forEach(r => getSubPoints(val, r.id).forEach(sp => pmoSubs.push({ rid: String(r.id), sid: String(sp.id), label: sp.label, rn: r.name || "" })));
            const pmoLbls = new Set(pmoSubs.map(x => x.label));
            const usedPmo = new Set(store.items.filter(it => it.projectId === p.id).map(it => (it.pointLabel || "").trim()).filter(l => pmoLbls.has(l)));
            const subs = Array.from(new Set(store.items.filter(it => it.projectId === p.id).map(it => (it.pointLabel || "").trim()))).filter(l => !pmoLbls.has(l));
            if (val === cur && curPt && !subs.includes(curPt) && !pmoLbls.has(curPt)) subs.push(curPt);
            const ovr = typeof store.config.activePtLabel === "string" && store.config.activePtFor === ptSig();
            const pmoSorted = pmoSubs.sort((a, b) => (usedPmo.has(b.label) - usedPmo.has(a.label)) || a.label.localeCompare(b.label, "az", { numeric: true }));
            const showOwn = subs.length > 1 || (subs.length === 1 && subs[0] !== "");
            const total = (showOwn ? subs.length : 0) + pmoSorted.length;
            const showSubs = total > 0;
            const ownHtml = showOwn ? subs.sort((a, b) => (a === "") - (b === "") || a.localeCompare(b, "az")).map(sl =>
                `<button type="button" class="mph-sub ${val === cur && ovr && sl === curPt ? "on" : ""}" data-fv="${esc(val)}" data-fpt="${esc(sl)}" title="${esc(sl || "Ümumi nöqtə")}"><i class="fa-regular fa-folder"></i><span>${esc(sl || "Ümumi nöqtə")}</span></button>`).join("") : "";
            const pmoHtml = pmoSorted.map(x =>
                `<button type="button" class="mph-sub pmo ${val === cur && !ovr && String(store.config.activeRayonId) === x.rid && String(store.config.activeSubId) === x.sid ? "on" : ""}" data-fv="${esc(val)}" data-frid="${esc(x.rid)}" data-fsid="${esc(x.sid)}" title="${esc(x.rn ? `${x.rn} · ${x.label}` : x.label)}"><i class="fa-solid ${usedPmo.has(x.label) ? "fa-folder" : "fa-location-dot"}"></i><span>${esc(x.label)}</span></button>`).join("");
            // v193: yığcam — alt qovluqlar yalnız aktiv qovluqda açıq; digərlərində ▸ N ilə açılır
            const subHtml = showSubs ? `<div class="mph-subs" data-subs-of="${esc(val)}" ${val === cur ? "" : "hidden"}>${ownHtml}${pmoHtml}</div>` : "";
            const exp = showSubs ? `<span class="mph-exp" data-exp="${esc(val)}" title="Alt qovluqlar / TŞ nöqtələri">${val === cur ? "▾" : "▸"} ${total}</span>` : "";
            return `<div class="mph-frow"><button type="button" data-fv="${esc(val)}" class="${val === cur && (!showSubs || !curPt) ? "on" : ""}" title="${esc(p.name)}"><i class="fa-solid fa-folder"></i><span>${esc(p.name)}</span></button>${exp}</div>${subHtml}`;
        }).join("") + (cur ? `<button type="button" data-fsubnew="1" class="mph-new"><i class="fa-solid fa-folder-tree"></i> Yeni alt qovluq…</button>` : "")
          + `<button type="button" data-fnew="1" class="mph-new"><i class="fa-solid fa-folder-plus"></i> Yeni qovluq…</button>`;
        // v194: axtarış — çox sətir olanda yazıb tez tapmaq üçün
        if (m.querySelectorAll(".mph-sub, .mph-frow").length > 7) {
            m.insertAdjacentHTML("afterbegin", `<input type="search" class="mph-q" placeholder="🔍 Qovluq / TŞ axtar…">`);
            const q = m.querySelector(".mph-q");
            q.onclick = e => e.stopPropagation();
            q.oninput = () => {
                const v = q.value.trim().toLocaleLowerCase("az");
                m.querySelectorAll(".mph-frow").forEach(r => { r.hidden = Boolean(v) && !r.textContent.toLocaleLowerCase("az").includes(v); });
                m.querySelectorAll("[data-subs-of]").forEach(box => {
                    let any = false;
                    box.querySelectorAll(".mph-sub").forEach(b => { const ok = !v || (b.title || b.textContent).toLocaleLowerCase("az").includes(v); b.hidden = !ok; any = any || ok; });
                    if (v) { box.hidden = !any; if (any) { const row = Array.from(m.querySelectorAll(".mph-frow")).find(r => r.querySelector(`[data-exp]`)?.dataset.exp === box.dataset.subsOf); if (row) row.hidden = false; } }
                });
            };
        }
        head.appendChild(m);
        m.querySelectorAll("[data-exp]").forEach(x => x.onclick = e => {
            e.stopPropagation();
            const box = Array.from(m.querySelectorAll("[data-subs-of]")).find(d => d.dataset.subsOf === x.dataset.exp);
            if (!box) return;
            box.hidden = !box.hidden;
            x.textContent = `${box.hidden ? "▸" : "▾"} ${box.querySelectorAll(".mph-sub").length}`;
        });
        m.querySelector(".mph-sub.on, button.on")?.scrollIntoView({ block: "nearest" });
        m.querySelectorAll("[data-fv]").forEach(b => b.onclick = e => {
            e.stopPropagation();
            if (b.dataset.fv !== cur) { store.config.activePmoProjId = b.dataset.fv; store.config.activeRayonId = ""; store.config.activeSubId = ""; }
            let fly = null;
            if (b.hasAttribute("data-frid")) {
                store.config.activeRayonId = b.dataset.frid; store.config.activeSubId = b.dataset.fsid;
                store.config.activePtLabel = null; store.config.activePtFor = "";
                fly = getSubPoints(b.dataset.fv, b.dataset.frid).find(x => String(x.id) === b.dataset.fsid)?.coords;
            } else if (b.hasAttribute("data-fpt")) setPtLabel(b.dataset.fpt);
            else { store.config.activePtLabel = null; store.config.activePtFor = ""; }
            if (Array.isArray(fly) && window.map) window.map.flyTo({ center: fly, zoom: Math.max(window.map.getZoom(), 16.5), duration: 600 });
            saveStore(); renderPickerDropdowns(); renderLeftTree();
            m.remove(); showPlaceHead();
        });
        m.querySelector("[data-fsubnew]")?.addEventListener("click", e => {
            e.stopPropagation();
            const nm = prompt("Yeni alt qovluğun adı (məs. TŞ-15, Dirəklər 2-ci hissə):", "");
            if (!nm || !nm.trim()) return;
            setPtLabel(nm.trim()); saveStore();
            m.remove(); showPlaceHead();
            notify(`📁 Alt qovluq: ${nm.trim()} — yeni obyektlər bura yazılacaq`, "success");
        });
        m.querySelector("[data-fnew]").onclick = e => {
            e.stopPropagation();
            const nm = prompt("Yeni qovluğun adı:", "");
            if (!nm || !nm.trim()) return;
            const prj = ensureFieldProject("", nm.trim());
            store.config.activePmoProjId = `custom:${prj.id}`; store.config.activeRayonId = ""; store.config.activeSubId = "";
            saveStore(); renderPickerDropdowns(); renderLeftTree();
            m.remove(); showPlaceHead();
        };
        setTimeout(() => document.addEventListener("click", function off(ev) { if (!m.contains(ev.target)) { m.remove(); document.removeEventListener("click", off); } }), 0);
    }

    function updatePlacementUI() {
        document.querySelectorAll("#mmArcTools .mm-arc-btn").forEach(b => b.classList.toggle("active", b.dataset.tool === rt.placeTool));
        const isMulti = rt.placeTool === "line" || rt.placeTool === "polygon" || rt.placeTool === "optic_fault";
        document.getElementById("mmPlaceAddPt").hidden = !isMulti;
        document.getElementById("mmPlaceUndoPt").hidden = !isMulti;
        const sub = document.getElementById("mmPlaceSubbar");
        const custEntries = Object.entries(store.customTypes || {});

        if (rt.placeTool === "optic_mufta") {
            const mfts = [["mufta12", "Mufta 12"], ["mufta24", "Mufta 24"], ["mufta48", "Mufta 48"]];
            if (!["mufta12", "mufta24", "mufta48"].includes(rt.placeObjType)) rt.placeObjType = "mufta24";
            sub.innerHTML = mfts.map(([k, l]) => `<button class="mm-place-chip ${rt.placeObjType === k ? "active" : ""}" data-ot="${k}">${l}</button>`).join("")
                + `<button class="mm-place-chip ${rt.placeOwner === "bcg" ? "active" : ""}" data-own="1">${rt.placeOwner === "bcg" ? "□ BCG" : "■ AZRC"}</button>`;
        } else if (rt.placeTool === "optic_fault") {
            const segInfo = rt.draftPts.length >= 2 ? ` · Xətt: ${Math.round(lineMeters(rt.draftPts))} m (${rt.draftPts.length} nöqtə)` : (rt.draftPts.length === 1 ? " · 1-ci nöqtə qoyuldu (+ ilə davam edin)" : "");
            sub.innerHTML = `<span class="mm-place-chip active" style="background:#dc2626;color:#fff;border-color:#fca5a5">🚨 Qəza: Nöqtə üçün OK · Xətt çəkmək üçün + basın${segInfo}</span>`;
        } else if (rt.placeTool === "marker") {
            const isSurveyPointMode = (rt.mode === "field" && rt.sahaSubmode === "survey") || (rt.mode === "admin_home" && Boolean(rt.editingSurveyId));
            const lastPick = isSurveyPointMode ? rt.lastSurveyPointPick : null;
            const repeatHtml = lastPick
                ? `<button class="mm-place-chip" data-sv-repeat="1" style="background:rgba(16,185,129,0.22);border-color:#34d399;color:#a7f3d0">⚡ Təkrarla: ${esc(lastPick.shortName)}</button>`
                : "";
            sub.innerHTML = stickyValid()
                ? `<span class="mm-place-chip active" style="background:#0891b2;color:#fff;border-color:#22d3ee">👆 Xəritəyə toxun və ya mərkəzi tut + OK — hər dəfə 1 nöqtə</span>`
                : `<button class="mm-place-chip active" data-sv-rightpal="1" style="background:#0891b2;color:#fff;border-color:#22d3ee">📍 Xəritədə yerini tut, sağdan növ seç</button>${repeatHtml}`;
        } else if (rt.placeTool === "line") {
            const segInfo = rt.draftPts.length >= 2 ? ` · ${Math.round(lineMeters(rt.draftPts))} m (${rt.draftPts.length} nöqtə)` : "";
            sub.innerHTML = `<span class="mm-place-chip active" style="background:#0891b2;color:#fff;border-color:#22d3ee">📏 Xətti + ilə çəkin, OK basanda sağdan növ seçin${segInfo}</span>`
                + `<button class="mm-place-chip ${rt.placeSnap ? "active" : ""}" data-snap="1">🧲 Snap</button>`;
        } else {
            sub.innerHTML = `<span class="mm-place-chip active">⬟ Poliqon · ${rt.draftPts.length} nöqtə (${Math.round(polyAreaM2(rt.draftPts))} m²)</span>`
                + `<button class="mm-place-chip ${rt.placeSnap ? "active" : ""}" data-snap="1">🧲 Snap</button>`;
        }
        sub.querySelectorAll("[data-ot]").forEach(b => b.onclick = () => {
            rt.placeObjType = b.dataset.ot;
            updatePlacementUI();
        });
        sub.querySelector("[data-sv-rightpal]")?.addEventListener("click", () => openRightPointPicker());
        if (rt.placing && document.getElementById("mmPlaceHead") && !document.getElementById("mmPlaceHead").hidden) showPlaceHead();
        sub.querySelector("[data-own]")?.addEventListener("click", () => { rt.placeOwner = rt.placeOwner === "bcg" ? "other" : "bcg"; updatePlacementUI(); });
        sub.querySelector("[data-snap]")?.addEventListener("click", () => { rt.placeSnap = !rt.placeSnap; updatePlacementUI(); });
        sub.querySelector("[data-new-type]")?.addEventListener("click", e => promptCreateCustomType(e.currentTarget.dataset.newType));
        sub.querySelector("[data-sv-repeat]")?.addEventListener("click", () => {
            if (!rt.lastSurveyPointPick || !window.map) return;
            const c = window.map.getCenter();
            const rawPt = [Number(c.lng.toFixed(6)), Number(c.lat.toFixed(6))];
            if (!assertInsideAzerbaijan("point", rawPt).ok) return;
            addSurveyPointItem(rawPt, getActiveEditList(), rbac().getUserEmail(), curPtLabel(), rt.lastSurveyPointPick);
            exitPlacement();
        });
    }

    function updateReticleCoords() {
        const box = document.getElementById("mmCoordBox");
        if (!box || !window.map) return;
        const c = window.map.getCenter();
        let extra = "";
        if ((rt.placeTool === "line" || rt.placeTool === "optic_fault") && rt.draftPts.length >= 1) {
            const m = Math.round(lineMeters([...rt.draftPts, [c.lng, c.lat]]));
            extra = ` · <b style="color:#fbbf24">${m}m (${rt.draftPts.length})</b>`;
        } else if (rt.placeTool === "polygon" && rt.draftPts.length >= 2) {
            const a = Math.round(polyAreaM2([...rt.draftPts, [c.lng, c.lat]]));
            extra = ` · <b style="color:#38bdf8">${a}m² (${rt.draftPts.length})</b>`;
        }
        const outWarn = (window.BCG_AZ_BORDER?.isLoaded?.() && !window.BCG_AZ_BORDER.isPointInside(c.lng, c.lat))
            ? ` · <b style="color:#f87171">⛔ Sərhəddən kənarda!</b>` : "";
        box.innerHTML = `${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}${extra}${outWarn}`;
    }

    function assertInsideAzerbaijan(type, coords) {
        if (!window.BCG_AZ_BORDER?.validateGeom) return { ok: true };
        const res = window.BCG_AZ_BORDER.validateGeom(type, coords);
        if (!res.ok) notify(res.reason, "error");
        return res;
    }

    function isPointInsideAzDisplay(lng, lat) {
        if (!window.BCG_AZ_BORDER?.isLoaded?.()) return true;
        if (!Number.isFinite(Number(lng)) || !Number.isFinite(Number(lat))) return false;
        return window.BCG_AZ_BORDER.isPointInside(Number(lng), Number(lat));
    }

    function opticCanSeeCoord(lng, lat) {
        if (rbac().getRole() !== "optic") return isPointInsideAzDisplay(lng, lat);
        if (!Number.isFinite(Number(lng)) || !Number.isFinite(Number(lat))) return false;
        if (!window.BCG_OPTIC_RM?.canUserSeeCoord) return isPointInsideAzDisplay(lng, lat);
        return window.BCG_OPTIC_RM.canUserSeeCoord(Number(lng), Number(lat), rbac().getUserName(), rbac().getUserEmail());
    }

    function commitPlacement(keepPlacing = false, atPt = null) {
        const keep = keepPlacing === true;
        if (!rbac().can("editMap")) return notify("Bu rolda xəritəyə əlavə etmək icazəsi yoxdur", "warning");
        if (!window.map) return;
        const c = window.map.getCenter();
        // Nöqtə əlavə edəndə HEÇ VAXT başqa nöqtəyə yapışmasın (üst-üstə düşməsin)! Snap yalnız xətt üçündür.
        const rawPt = Array.isArray(atPt) ? atPt : [Number(c.lng.toFixed(6)), Number(c.lat.toFixed(6))];
        // v190: yadda qalan nöqtə növü varsa — OK / toxunuş birbaşa həmin növü əlavə edir, pəncərə açıq qalır
        if (rt.placeTool === "marker" && !atPt && pickerDockOpen()) return notify("Sağdan nöqtə növünü seçin", "info");
        if (rt.placeTool === "marker" && !atPt && stickyValid()) { addStickyPointAt(rawPt); return; }

        // QIZIL QAYDA: Azərbaycan sərhədindən (rm_F.json) kənarda nöqtə/xətt/poliqon yaddaşa düşmür!
        if (rt.placeTool === "marker" || rt.placeTool === "optic_mufta") {
            if (!assertInsideAzerbaijan("point", rawPt).ok) return;
        } else if (rt.placeTool === "optic_fault") {
            const checkPts = rt.draftPts.length >= 2 ? rt.draftPts : (rt.draftPts.length === 1 ? [...rt.draftPts, rawPt] : [rawPt]);
            if (!assertInsideAzerbaijan("line", checkPts).ok) return;
        } else {
            const checkPts = rt.draftPts.length ? [...rt.draftPts, rawPt] : [rawPt];
            if (!assertInsideAzerbaijan("line", checkPts).ok) return;
        }

        // Optikçi: +📍 ilə dəqiq pin koordinatını təyin edib Mufta və ya Qəza göndərir
        if (rt.placeTool === "optic_mufta") {
            const chosenKind = ["mufta12", "mufta24", "mufta48"].includes(rt.placeObjType) ? rt.placeObjType : "mufta24";
            const chosenOwner = rt.placeOwner || "bcg";
            exitPlacement();
            openOpticMuftaModal(rawPt, chosenKind, chosenOwner);
            return;
        }
        if (rt.placeTool === "optic_fault") {
            const routeCoords = rt.draftPts.length >= 2 ? rt.draftPts.slice() : (rt.draftPts.length === 1 ? [...rt.draftPts, rawPt] : null);
            const anchorPt = rt.pendingFaultBreakPt || (routeCoords ? routeCoords[0] : rawPt);
            rt.pendingFaultBreakPt = null;
            exitPlacement();
            openOpticFaultModal(anchorPt, routeCoords);
            return;
        }

        const isSurveyTarget = (rt.mode === "field" && rt.sahaSubmode === "survey") || (rt.mode === "admin_home" && Boolean(rt.editingSurveyId));
        const isHomeInvEdit = rt.mode === "admin_home" && Boolean(rt.editingInventoryProjId);
        const curVal = String(store.config.activePmoProjId || "");
        let prj = null;
        if (isHomeInvEdit) {
            prj = store.projects.find(p => p.id === rt.editingInventoryProjId) || ensureFieldProject("", "Ümumi Sahə");
        } else if (!isSurveyTarget) {
            if (curVal.startsWith("custom:")) {
                const cid = curVal.slice(7);
                prj = store.projects.find(p => p.id === cid);
            } else if (curVal) {
                const pmoProj = getLiveExcelProjects().find(p => String(p.id) === curVal);
                if (pmoProj) prj = ensureFieldProject(pmoProj.id, pmoProj.name);
            }
            if (!prj) prj = ensureFieldProject("", "Ümumi Sahə");
        }

        const ptLbl = curPtLabel();
        const author = rbac().getUserEmail();
        const targetList = getActiveEditList();
        const nextDraftName = (ot, own) => {
            const sub = resolveSubGroup(ot, own);
            const cnt = targetList.filter(x => resolveSubGroup(x.objType, x.owner) === sub).length + 1;
            return `${sub}-${cnt}`;
        };

        let item = null;
        if (rt.placeTool === "marker") {
            // Nöqtə Təyini rejimində nöqtə qoyanda təmiz Excel nöqtə növü pəncərəsi açılsın
            if (isSurveyTarget && window.BCG_SURVEY_CATALOG) {
                openRightPointPicker(); // növ seçilməyib → sağda seçici (seçim yadda qalır)
                return;
            }
            const ot = getObjMeta(rt.placeObjType)?.kind === "point" ? rt.placeObjType : "pole6";
            // Sahə İcra rejimində (iş icraçısı və ya admin) Mufta (△) qoyanda qısa Təhvil-Təslim pəncərəsi açılsın!
            if (rbac().getRole() !== "optic" && !isSurveyTarget && /^mufta(12|24|48)$/i.test(ot)) {
                const chosenOwn = rt.placeOwner || "bcg";
                exitPlacement();
                openFieldMuftaHandoverModal(rawPt, prj, ot, chosenOwn);
                return;
            }
            const nm = isSurveyTarget ? nextDraftName(ot, rt.placeOwner) : nextItemName(prj.id, ot, rt.placeOwner);
            item = { id: uid("pt"), projectId: prj?.id || "survey", type: "point", objType: ot, owner: rt.placeOwner, name: nm, pointLabel: ptLbl, coords: rawPt, visible: true, verified: false, createdBy: author, createdAt: new Date().toISOString() };
        } else if (rt.placeTool === "polygon") {
            const snapped = snapPoint(rawPt);
            const pts = rt.draftPts.length >= 3 ? rt.draftPts.slice() : [...rt.draftPts, snapped];
            if (pts.length < 3) return notify("Poliqon üçün ən azı 3 nöqtə qoyun (+ düyməsi ilə)", "warning");
            const nm = isSurveyTarget ? nextDraftName("polygon", "bcg") : nextItemName(prj.id, "polygon", "bcg");
            item = { id: uid("pg"), projectId: prj?.id || "survey", type: "polygon", objType: "polygon", owner: "bcg", name: nm, pointLabel: ptLbl, coords: pts, visible: true, verified: false, createdBy: author, createdAt: new Date().toISOString() };
        } else {
            const snapped = snapPoint(rawPt);
            const pts = rt.draftPts.length >= 2 ? rt.draftPts.slice() : [...rt.draftPts, snapped];
            if (pts.length < 2) return notify("Ən azı 2 nöqtə qoyun (+ düyməsi ilə)", "warning");
            // Həm İcra, həm Nöqtə Təyinində xətti OK edəndə SAĞ panel açılır — 1 kliklə növ seçib avtomatik bağlanır!
            exitPlacement();
            if (isSurveyTarget && window.BCG_SURVEY_CATALOG) {
                openSurveyLineTypePicker(pts, targetList, author, ptLbl);
            } else {
                openExecRightLinePicker(pts, targetList, prj, author, ptLbl, isHomeInvEdit);
            }
            return;
        }

        if (prj) {
            prj.visible = true;
            prj.open = true;
        }
        if (isHomeInvEdit && item) {
            item.verified = true;
            item.approvalStatus = "map_ok";
        }
        pushUndo();
        targetList.push(item);
        saveStore();
        if (!keep) {
            exitPlacement();
        } else {
            renderLeftTree();
            refreshMap();
        }
        if (rt.mode === "admin_home" && (rt.editingSurveyId || rt.editingInventoryProjId)) renderAdminHome();
        if (!keep) selectItem(item.id, false, 5000, false);
        notify(`✓ Əlavə edildi: ${item.name}`, "success");
    }

    function openModal(title, html, onBind, opts = {}) {
        document.getElementById("sahaModalTitle").textContent = title;
        const modal = document.getElementById("sahaKmzModal");
        modal.classList.toggle("dock-right", opts?.dock === "right");
        modal.classList.toggle("dock-left", opts?.dock === "left");
        const card = modal?.querySelector(".saha-modal-card");
        if (card) {
            // istifadəçi əvvəlki pəncərəni sürüşdürüb / ölçüsünü dəyişibsə — yeni pəncərə yenə mərkəzdən başlasın
            ["position", "left", "top", "height", "maxWidth", "margin", "transform"].forEach(k => { card.style[k] = ""; });
            card.style.maxHeight = "85vh";
            card.style.width = opts?.dock ? "" : (opts?.wide ? "min(760px, 98vw)" : "min(460px, 100%)");
        }
        const body = document.getElementById("sahaKmzBody");
        body.innerHTML = html;
        modal.hidden = false;
        if (onBind) onBind(body);
    }

    function openKmzChoiceModal() {
        if (!rbac().can("kmzExport")) return notify("Bu rolda KMZ ixrac icazəsi yoxdur", "warning");
        const projsWithItems = store.projects.filter(p => store.items.some(it => it.projectId === p.id));
        if (!projsWithItems.length) return notify("İxrac etmək üçün xəritədə obyekt yoxdur", "warning");
        openModal("KMZ İxracı — Hansı layihə?", `
            <button class="saha-foot-btn primary" id="kmzAllBtn" style="width:100%"><i class="fa-solid fa-layer-group"></i> Hamısını ixrac et (${projsWithItems.length} layihə)</button>
            <div style="font-size:11px;color:#9aa0a6;margin-top:4px">Və ya tək bir layihə seçin:</div>
            <div style="display:flex;flex-direction:column;gap:5px;max-height:42vh;overflow-y:auto">
                ${projsWithItems.map(p => {
                    const cnt = store.items.filter(it => it.projectId === p.id).length;
                    return `<button class="saha-foot-btn" data-kmz-one="${p.id}" style="justify-content:space-between;padding:0 10px"><span>📁 ${esc(p.name)}</span><small style="color:#9aa0a6">${cnt} obyekt</small></button>`;
                }).join("")}
            </div>`, body => {
            const modal = document.getElementById("sahaKmzModal");
            body.querySelector("#kmzAllBtn").onclick = () => { modal.hidden = true; exportToKmz(null); };
            body.querySelectorAll("[data-kmz-one]").forEach(b => b.onclick = () => { modal.hidden = true; exportToKmz(b.dataset.kmzOne); });
        });
    }

    /* ========================================================================
       7B) SUPABASE BAZA KÖRPÜSÜ (field_inventory, optic_faults, field-photos, OFFLINE QUEUE)
       ======================================================================== */
    function getDbApi() {
        return (typeof window !== "undefined" && window.bcgApi && window.bcgApi.configured) ? window.bcgApi : null;
    }

    function updateOfflineQueueBtn() {
        const btn = document.getElementById("sahaSyncQueueBtn");
        const cnt = (store.offlineQueue || []).length;
        if (btn) {
            btn.hidden = cnt === 0;
            btn.innerHTML = `<i class="fa-solid fa-rotate"></i> Sinxronizasiya (${cnt})`;
        }
    }

    function queueOfflineOp(op) {
        if (isRolePreview()) return; // Önizləmədə bloklanan yazma sonradan növbədən göndərilməsin
        store.offlineQueue = store.offlineQueue || [];
        store.offlineQueue.push({ id: uid("oq"), ...op, createdAt: new Date().toISOString() });
        saveStore();
        updateOfflineQueueBtn();
    }

    async function syncDbUpdate(id, patch) {
        const db = getDbApi();
        if (!db || !navigator.onLine) { queueOfflineOp({ kind: "inv_update", id, patch }); return; }
        try { await db.updateFieldInventory(id, patch); }
        catch (_) { queueOfflineOp({ kind: "inv_update", id, patch }); }
    }

    async function syncDbDelete(id) {
        const db = getDbApi();
        if (!db || !navigator.onLine) { queueOfflineOp({ kind: "inv_delete", id }); return; }
        try { await db.deleteFieldInventory(id); }
        catch (_) { queueOfflineOp({ kind: "inv_delete", id }); }
    }

    function compressImageToDataUrl(file, maxDim = 960, quality = 0.72) {
        return new Promise(resolve => {
            try {
                const reader = new FileReader();
                reader.onerror = () => resolve(null);
                reader.onload = () => {
                    const img = new Image();
                    img.onerror = () => resolve(typeof reader.result === "string" ? reader.result : null);
                    img.onload = () => {
                        let w = img.width, h = img.height;
                        if (w > maxDim || h > maxDim) {
                            const scale = Math.min(maxDim / w, maxDim / h);
                            w = Math.round(w * scale);
                            h = Math.round(h * scale);
                        }
                        const c = document.createElement("canvas");
                        c.width = w; c.height = h;
                        c.getContext("2d").drawImage(img, 0, 0, w, h);
                        resolve(c.toDataURL("image/jpeg", quality));
                    };
                    img.src = reader.result;
                };
                reader.readAsDataURL(file);
            } catch (_) { resolve(null); }
        });
    }

    function dataUrlToJpegFile(dataUrl, baseName = "photo") {
        try {
            const parts = String(dataUrl).split(",");
            const bin = atob(parts[1] || "");
            const arr = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
            return new File([arr], `${baseName}.jpg`, { type: "image/jpeg" });
        } catch (_) { return null; }
    }

    function normalizePhotoUrls(raw) {
        if (!raw) return [];
        if (Array.isArray(raw)) return raw.filter(x => typeof x === "string" && x.trim().length > 5);
        if (typeof raw === "string") {
            const s = raw.trim();
            if (!s) return [];
            if (s.startsWith("[")) {
                try { const p = JSON.parse(s); return Array.isArray(p) ? p.filter(Boolean) : []; } catch (_) {}
            }
            return [s];
        }
        return [];
    }

    function openPhotoLightbox(url) {
        if (!url) return;
        const ov = document.createElement("div");
        ov.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(2,6,23,0.92);display:flex;align-items:center;justify-content:center;padding:16px;cursor:zoom-out";
        ov.innerHTML = `<img src="${esc(url)}" style="max-width:94vw;max-height:88vh;border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,0.7);object-fit:contain">
            <button style="position:fixed;top:16px;right:16px;width:38px;height:38px;border-radius:50%;border:1px solid rgba(255,255,255,0.25);background:rgba(15,23,42,0.85);color:#fff;font-size:18px;cursor:pointer">✕</button>`;
        ov.onclick = () => ov.remove();
        document.body.appendChild(ov);
    }

    function renderPhotoStrip(urls) {
        const list = normalizePhotoUrls(urls);
        if (!list.length) return "";
        return `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">${list.map((u, i) => `
            <div style="position:relative;display:inline-flex">
                <img src="${esc(u)}" data-photo-view="${esc(u)}" alt="Foto ${i + 1}" title="Böyütmək üçün klikləyin"
                     onerror="this.style.display='none';this.nextElementSibling.style.display='inline-flex'"
                     style="width:64px;height:64px;object-fit:cover;border-radius:7px;border:1px solid rgba(255,255,255,0.28);cursor:pointer;background:#0f172a">
                <a href="${esc(u)}" target="_blank" rel="noopener" style="display:none;align-items:center;padding:4px 8px;border-radius:6px;background:rgba(56,189,248,0.18);color:#38bdf8;font-size:11px;text-decoration:none">📷 Şəkil ${i + 1}</a>
            </div>`).join("")}</div>`;
    }

    function bindPhotoClicks(container) {
        if (!container) return;
        container.querySelectorAll("[data-photo-view]").forEach(img => {
            img.onclick = e => { e.stopPropagation(); openPhotoLightbox(img.dataset.photoView); };
        });
    }

    async function uploadPhotosList(fileList, folder) {
        const urls = [];
        const db = getDbApi();
        if (!fileList || !fileList.length) return urls;
        for (const f of Array.from(fileList)) {
            // Əvvəlcə telefon fotosunu (HEIC/böyük JPG) universal kiçik JPEG-ə çevir ki, həm telefonda, həm kompüterdə 100% açılsın!
            const compressedUrl = await compressImageToDataUrl(f, 960, 0.72);
            const jpgFile = compressedUrl ? (dataUrlToJpegFile(compressedUrl, "img") || f) : f;
            let uploaded = null;
            if (db && navigator.onLine) {
                try {
                    uploaded = await db.uploadFieldPhoto(jpgFile, folder);
                } catch (err) {
                    console.warn("Supabase field-photos yükləmə xətası, sıxılmış foto bazaya yazılır:", err);
                }
            }
            if (uploaded) {
                urls.push(uploaded);
            } else if (compressedUrl) {
                urls.push(compressedUrl);
            }
        }
        return urls;
    }

    async function flushOfflineQueue() {
        const db = getDbApi();
        if (!db || !navigator.onLine || !(store.offlineQueue || []).length) return;
        const remain = [];
        let okCnt = 0;
        for (const op of store.offlineQueue) {
            try {
                if (op.kind === "inventory") {
                    await db.upsertFieldInventory(op.rows);
                    (op.rows || []).forEach(r => {
                        const it = store.items.find(x => x.id === r.id);
                        if (it) it.fromDb = true;
                    });
                } else if (op.kind === "inv_update") {
                    await db.updateFieldInventory(op.id, op.patch);
                } else if (op.kind === "inv_delete") {
                    await db.deleteFieldInventory(op.id);
                } else if (op.kind === "fault_new") {
                    await db.insertOpticFault(op.payload);
                } else if (op.kind === "fault_resolve") {
                    await db.resolveOpticFault(op.id, op.patch);
                } else if (op.kind === "fault_update") {
                    await db.updateOpticFault?.(op.id, op.patch);
                } else if (op.kind === "survey_upsert") {
                    await db.upsertSiteSurvey(op.payload);
                    const sv = (store.surveys || []).find(s => s.id === op.payload?.id);
                    if (sv) sv.fromDb = true;
                } else if (op.kind === "survey_delete") {
                    await db.deleteSiteSurvey(op.id);
                }
                okCnt++;
            } catch (_) {
                remain.push(op);
            }
        }
        store.offlineQueue = remain;
        saveStore();
        updateOfflineQueueBtn();
        if (okCnt > 0) {
            notify(`☁️ ${okCnt} gözləyən əməliyyat Supabase-ə yükləndi`, "success");
            pullSupabaseFieldData();
        }
    }

    let alertSeeded = false;
    const knownFaultIds = new Set();
    const knownPendingIds = new Set();
    const knownDoneMuftaIds = new Set(); // vurulmuş (Hazırdır) muftalar — yenisi gələndə HOME-a bildiriş

    function urlBase64ToUint8Array(base64String) {
        const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
        const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
        const rawData = atob(base64);
        const out = new Uint8Array(rawData.length);
        for (let i = 0; i < rawData.length; i++) out[i] = rawData.charCodeAt(i);
        return out;
    }

    // Telefonun yeri (icazə verilibsə) — hava bildirişi üçün; 30 dəq-lik keş
    function getPushLocation() {
        return new Promise(resolve => {
            if (!navigator.geolocation) return resolve(null);
            let done = false;
            const fin = v => { if (!done) { done = true; resolve(v); } };
            setTimeout(() => fin(null), 9000);
            navigator.geolocation.getCurrentPosition(
                p => fin(insideAzLL(p.coords.longitude, p.coords.latitude) ? { lat: +p.coords.latitude.toFixed(4), lng: +p.coords.longitude.toFixed(4), loc_at: new Date().toISOString() } : null),
                () => fin(null),
                { enableHighAccuracy: false, maximumAge: 30 * 60 * 1000, timeout: 8000 }
            );
        });
    }
    function insideAzLL(lng, lat) { try { return window.BCG_AZ_BORDER?.isPointInside && window.BCG_AZ_BORDER.isLoaded?.() ? window.BCG_AZ_BORDER.isPointInside(lng, lat) : (lat > 38 && lat < 42 && lng > 44.5 && lng < 51); } catch (_) { return true; } }
    async function subscribeOfficePush(silent = false) {
        const myRole = rbac().getRole();
        if (!rbac().can("viewHome") && myRole !== "optic" && myRole !== "field") return false;
        if (!("serviceWorker" in navigator) || !("PushManager" in window) || typeof Notification === "undefined") {
            if (!silent) notify("Bu brauzer arxa plan Push bildirişini dəstəkləmir (iPhone-da saytı Ana ekrana əlavə edin)", "warning");
            return false;
        }
        const vapidKey = typeof VAPID_PUBLIC_KEY !== "undefined" ? VAPID_PUBLIC_KEY : "";
        if (!vapidKey) return false;
        let perm = Notification.permission;
        if (perm !== "granted") {
            if (silent) return false;
            perm = await Notification.requestPermission().catch(() => "denied");
        }
        if (perm !== "granted") {
            if (!silent) notify("Bildiriş icazəsi verilmədi — brauzer ayarlarından icazə verin", "warning");
            return false;
        }
        try {
            const reg = await navigator.serviceWorker.ready;
            await reg.update().catch(() => {});
            let sub = await reg.pushManager.getSubscription();
            if (!sub) {
                sub = await reg.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: urlBase64ToUint8Array(vapidKey)
                });
            }
            const json = sub.toJSON();
            const db = getDbApi();
            if (db && db.savePushSubscription && json?.endpoint && json?.keys?.p256dh && json?.keys?.auth) {
                const basePayload = {
                    endpoint: json.endpoint,
                    p256dh: json.keys.p256dh,
                    auth: json.keys.auth,
                    user_email: rbac().getUserEmail(),
                    user_name: rbac().getUserName(),
                    user_role: rbac().getRole(),
                    user_agent: (navigator.userAgent || "").slice(0, 180)
                };
                // Sahə / Optikçi: səhər hava xəbərdarlığı üçün son yer (lat/lng). Sütun yoxdursa yersiz yazılır.
                const loc = (myRole === "field" || myRole === "optic") ? await getPushLocation() : null;
                try { await db.savePushSubscription(loc ? { ...basePayload, ...loc } : basePayload); }
                catch (e) { if (loc) await db.savePushSubscription(basePayload); else throw e; }
            }
            [document.getElementById("ahNotifPermBtn"), document.getElementById("sahaOpticPushBtn")].forEach(btn => {
                if (!btn) return;
                btn.style.borderColor = "rgba(74,222,128,0.55)";
                btn.style.color = "#4ade80";
                btn.title = "Push aktivdir ✓ — Test bildirişi göndərmək üçün klikləyin";
            });
            if (!silent) {
                playAlertSound("pending");
                // Dərhal real test push göndər ki, istifadəçi 100% işlədiyini görsün!
                const isOpticPush = myRole === "optic";
                const res = await db?.triggerWebPush?.({
                    kind: "fault",
                    title: "🔔 BCG GIS — Push Bildirişi Aktivdir!",
                    body: isOpticPush
                        ? `Bu cihaz (${rbac().getUserName()}) artıq '🟠 FO çəkildi — Mufta vur!' bildirişlərini alacaq.`
                        : `Bu cihaz (${rbac().getUserName()}) artıq arxa plan Qəza/Təsdiq bildirişlərini alacaq.`,
                    url: isOpticPush ? "./" : "./?homeTab=daily",
                    roles: [myRole]
                });
                if (res && res.ok && Number(res.sent) > 0) {
                    notify(`🔔 Push GÖNDƏRİLDİ! (${res.sent}/${res.total || res.sent} cihaz)`, "success");
                } else if (res && res.ok) {
                    notify(`⚠️ Push getmədi (sent=${res.sent ?? 0}, failed=${res.failed ?? 0}): ${res.lastErr || "abunə tapılmadı"}`, "warning");
                } else {
                    notify(`⚠️ send-push xətası: ${res?.error || "cavab yoxdur"}`, "warning");
                }
            }
            return true;
        } catch (err) {
            console.warn("Push abunə xətası:", err);
            if (!silent) notify(`Push aktivləşdirmə xətası: ${err.message || err}`, "warning");
            return false;
        }
    }

    function playAlertSound(kind = "fault") {
        try {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (!Ctx) return;
            const ctx = new Ctx();
            const notes = kind === "fault" ? [880, 660, 880] : [587, 880];
            notes.forEach((freq, i) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = kind === "fault" ? "triangle" : "sine";
                osc.frequency.value = freq;
                gain.gain.setValueAtTime(0.001, ctx.currentTime + i * 0.16);
                gain.gain.exponentialRampToValueAtTime(0.22, ctx.currentTime + i * 0.16 + 0.02);
                gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.16 + 0.15);
                osc.connect(gain); gain.connect(ctx.destination);
                osc.start(ctx.currentTime + i * 0.16);
                osc.stop(ctx.currentTime + i * 0.16 + 0.16);
            });
            setTimeout(() => ctx.close?.(), 900);
        } catch (_) {}
    }

    /* v191: bildirişə toxunanda xəritə HƏMİN nöqtəyə yaxınlaşır — link-ə ?at=lng,lat&lbl=ad əlavə olunur */
    function focusUrl(base, coords, label) {
        const lng = Number(coords?.[0]), lat = Number(coords?.[1]);
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) return base;
        const sep = base.includes("?") ? (base.endsWith("?") ? "" : "&") : "?";
        return `${base}${sep}at=${lng.toFixed(6)},${lat.toFixed(6)}${label ? `&lbl=${encodeURIComponent(String(label).slice(0, 60))}` : ""}`;
    }
    /* v195: Digər şirkətin saytından gələn link → Nöqtə Təyini
       ./noqte-teyini.html?at=lng,lat&ref=DIREK-125&src=Şirkət&prj=Layihə  (→ ./?survey=1&...)
       Giriş edilməyibsə link sessionStorage-də gözləyir, girişdən sonra tətbiq olunur. */
    const SV_LINK_KEY = "bcg.survey.link.v1";
    function captureSurveyLink() {
        try {
            const u = new URL(location.href);
            if (u.searchParams.get("survey") !== "1") return;
            const d = {};
            ["at", "ref", "src", "prj"].forEach(k => { d[k] = String(u.searchParams.get(k) || "").slice(0, 120); });
            sessionStorage.setItem(SV_LINK_KEY, JSON.stringify(d));
            ["survey", "at", "ref", "src", "prj", "lbl"].forEach(k => u.searchParams.delete(k));
            history.replaceState(null, "", u.pathname + (u.search || ""));
        } catch (_) {}
    }
    function parseLinkCoords(str) {
        let c = String(str || "").split(/[,;\s]+/).map(Number).filter(Number.isFinite);
        if (c.length !== 2) return null;
        // Azərbaycan: lng 44–51, lat 38–42 — tərs göndərilibsə (lat,lng) avtomatik düzəlt
        if (c[0] >= 38 && c[0] <= 42.5 && c[1] >= 44 && c[1] <= 51) c = [c[1], c[0]];
        return c;
    }
    // v196: link rejimi — hər Avicom nöqtəsinin öz qaralaması var; başqa nöqtəyə keçəndə xəritə boş açılır
    function svLinkKey(d) { return d ? `${d.src || ""}|${d.prj || ""}|${d.ref || ""}` : ""; }
    function svLinkActive() {
        const d = store.config?.svLink;
        return d && rt.mode === "field" && rt.sahaSubmode === "survey" ? d : null;
    }
    function switchSurveyLinkDraft(newD) {
        store.surveyDraftsByLink = store.surveyDraftsByLink || {};
        const oldKey = svLinkKey(store.config.svLink);
        const newKey = svLinkKey(newD);
        if (oldKey === newKey) return;
        const cur = store.surveyDraftItems || [];
        if (oldKey) { if (cur.length) store.surveyDraftsByLink[oldKey] = cur; else delete store.surveyDraftsByLink[oldKey]; }
        else if (cur.length) store.surveyDraftsByLink["__own__"] = cur; // linksiz öz qaralaması itməsin
        store.surveyDraftItems = (newKey ? store.surveyDraftsByLink[newKey] : store.surveyDraftsByLink["__own__"]) || [];
        if (newKey) delete store.surveyDraftsByLink[newKey]; else delete store.surveyDraftsByLink["__own__"];
        store.config.svLink = newD || null;
    }
    function exitSurveyLink() {
        switchSurveyLinkDraft(null);
        if (rbac().isLinkWindow?.()) { // v200: link pəncərəsi bitdi → öz rolu ilə yenidən açılsın
            rbac().endLinkWindow?.();
            store.config.activePtLabel = null; store.config.activePtFor = "";
            saveStore();
            try { window.__bcgFlushSahaStore?.(); } catch (_) {}
            setTimeout(() => location.reload(), 150);
            return;
        }
        store.config.activePtLabel = null; store.config.activePtFor = "";
        const pjInp = document.getElementById("sahaSurveyProjInp");
        const ptInp = document.getElementById("sahaSurveyPtInp");
        if (pjInp) pjInp.value = ""; if (ptInp) ptInp.value = "";
        document.body.classList.remove("saha-sv-link");
        saveStore(); renderLeftTree(); refreshMap();
    }
    function linkProjTitle(d) { return d?.prj || d?.src || ""; }
    function linkPtName(d) { return d?.ref || [d?.src, d?.ref].filter(Boolean).join(" · ") || ""; }
    function applySurveyLink() {
        let d = null;
        try { d = JSON.parse(sessionStorage.getItem(SV_LINK_KEY) || "null"); } catch (_) {}
        if (!d) return;
        if (!rbac().getUserEmail()) return; // hələ giriş edilməyib — gözləyir
        const r = rbac().getRole();
        const at = parseLinkCoords(d.at);
        const lbl = [d.src, d.ref].filter(Boolean).join(" · ");
        if (r === "admin") {
            // v198: admin yalnız nöqtəyə baxır, link silinmir — "Rol kimi bax → Nöqtə Təyini" seçəndə layihə/nöqtə adı avtomatik dolsun
            const sig = JSON.stringify(d);
            if (rt.svLinkAdminSig !== sig) { rt.svLinkAdminSig = sig; if (at) applyFocusFromUrl(focusUrl("./?", at, lbl || "Dirək")); }
            return;
        }
        if (!(r === "field" && rbac().can("viewSurvey"))) {
            sessionStorage.removeItem(SV_LINK_KEY);
            return notify("Bu link Nöqtə Təyini hüququ olan hesab üçündür", "warning");
        }
        if (!window.map) return setTimeout(applySurveyLink, 500);
        sessionStorage.removeItem(SV_LINK_KEY);
        if (rt.mode !== "field") setWorkspaceMode("field");
        switchSurveyLinkDraft(d); // əvvəlki nöqtənin işi öz yerində qalır, yeni nöqtə boş (və ya əvvəlki qaralaması ilə) açılır
        if (rt.sahaSubmode !== "survey") setSahaSubmode("survey");
        const pjInp = document.getElementById("sahaSurveyProjInp");
        const ptInp = document.getElementById("sahaSurveyPtInp");
        if (pjInp) pjInp.value = linkProjTitle(d);
        if (ptInp) ptInp.value = linkPtName(d);
        if (lbl) setPtLabel(lbl);
        document.body.classList.add("saha-sv-link");
        saveStore(); renderLeftTree(); refreshMap();
        if (at) applyFocusFromUrl(focusUrl("./?", at, lbl || "Dirək"));
        notify(`🔗 ${d.src ? d.src + " — " : ""}${d.ref ? "dirək " + d.ref : "link"} açıldı. + ilə işləri əlavə edin`, "success");
    }
    function applyFocusFromUrl(urlStr) {
        try {
            const u = new URL(urlStr || location.href, location.origin);
            const at = (u.searchParams.get("at") || "").split(",").map(Number);
            if (at.length !== 2 || !at.every(Number.isFinite)) return false;
            const lbl = u.searchParams.get("lbl") || "";
            const go = () => {
                if (!window.map) return setTimeout(go, 400);
                if (rt.mode === "admin_home") collapseHomeDrawer();
                if (rt.mode === "field") setSahaSideClosed(true);
                window.map.flyTo({ center: at, zoom: 18, duration: 900 });
                setTimeout(() => showSearchFocus({ type: "point", coords: at }, lbl, "#ef4444"), 250);
            };
            setTimeout(go, 350);
            if (!urlStr) { try { u.searchParams.delete("at"); u.searchParams.delete("lbl"); history.replaceState(null, "", u.pathname + (u.search || "")); } catch (_) {} }
            return true;
        } catch (_) { return false; }
    }
    function showLiveOfficeAlert(kind, title, subtitle, targetTab, focusId, focusAt) {
        if (!rbac().can("viewHome")) return;
        if (rt.mode !== "admin_home") return; // v214: HOME bildirişləri (qəza / təsdiq / mufta) YALNIZ HOME rejimində — Status-a qarışmır
        playAlertSound(kind);
        // OS / Brauzer ekran bildirişi (Service Worker üzərindən daha etibarlıdır!)
        if (typeof Notification !== "undefined" && Notification.permission === "granted") {
            if ("serviceWorker" in navigator) {
                navigator.serviceWorker.ready.then(reg => {
                    reg.showNotification(title, {
                        body: subtitle,
                        icon: "./favicon.svg",
                        tag: `bcg_${kind}_${Date.now()}`,
                        requireInteraction: kind === "fault",
                        data: { url: focusUrl(`./?homeTab=${targetTab}`, focusAt, subtitle.split(" · ")[0]), kind }
                    }).catch(() => {});
                }).catch(() => {});
            } else {
                try { new Notification(title, { body: subtitle, icon: "favicon.svg", tag: `bcg_${kind}` }); } catch (_) {}
            }
        }
        // Sayt daxilində kliklənən canlı banner
        document.querySelectorAll(".bcg-live-alert").forEach(el => el.remove());
        const el = document.createElement("div");
        el.className = `bcg-live-alert${kind === "pending" ? " pending-alert" : ""}`;
        el.innerHTML = `
            <span style="font-size:20px">${kind === "fault" ? "🚨" : kind === "mufta" ? "🟢" : "✅"}</span>
            <div style="flex:1;min-width:0">
                <strong style="display:block;font-size:13px">${esc(title)}</strong>
                <small style="color:#cbd5e1;font-size:11.5px">${esc(subtitle)}</small>
            </div>
            <button style="border:0;background:transparent;color:#94a3b8;font-size:14px;cursor:pointer">✕</button>`;
        el.onclick = e => {
            if (e.target.tagName === "BUTTON") { el.remove(); return; }
            el.remove();
            activeAdminHomeTab = targetTab;
            activeHomeTabs.add(targetTab);
            setWorkspaceMode("admin_home");
            document.getElementById("adminHomeDrawer")?.classList.remove("collapsed");
            renderAdminHome();
            if (focusId) setTimeout(() => { try { window.BCG_SAHA_BRIDGE?.openItem?.(focusId); } catch (_) {} }, 250); // vurulan muftaya uç + pəncərəsini aç
            else if (focusAt) applyFocusFromUrl(focusUrl("./?", focusAt, subtitle.split(" · ")[0])); // qəza → nöqtəyə yaxınlaş
            if (kind === "mufta") setTimeout(() => openRecentMuftasWin(true), 300); // + 🕒 son vurulanlar pəncərəsi
        };
        document.body.appendChild(el);
        setTimeout(() => { if (el.parentNode) el.remove(); }, 10000);
    }

    let pullInFlight = false;
    let lastPullSig = "";
    async function pullSupabaseFieldData(forceRender = false) {
        const db = getDbApi();
        if (!db || !navigator.onLine || pullInFlight || rt.draggingVert) return;
        // v226: Status rejimi sahə/HOME məlumatlarını GÖSTƏRMİR → bazadan da çəkmir (egress qənaəti; rejim izolyasiyası)
        if (rt.mode === "status") return;
        pullInFlight = true;
        try {
            const [invRows, faultRows, allFaultRows, surveyRows, taskRows, permitRows, auditRows] = await Promise.all([
                db.fetchFieldInventory(null).catch(() => null),
                db.fetchActiveOpticFaults().catch(() => null),
                db.fetchAllOpticFaults ? db.fetchAllOpticFaults().catch(() => null) : Promise.resolve(null),
                (rbac().can("viewSurvey") && db.fetchSiteSurveys) ? db.fetchSiteSurveys().catch(() => null) : Promise.resolve(null),
                db.fetchFieldTasks ? db.fetchFieldTasks().catch(() => null) : Promise.resolve(null),
                (rbac().can("viewHome") && db.fetchWorkPermits) ? db.fetchWorkPermits().catch(() => null) : Promise.resolve(null),
                (rbac().can("viewHome") && db.fetchAuditLogs) ? db.fetchAuditLogs(200).catch(() => null) : Promise.resolve(null)
            ]);
            const sig = [
                Array.isArray(invRows) ? invRows.map(r => `${r.id}:${r.approval_status}:${r.updated_at || r.created_at}:${JSON.stringify(r.coords)}`).join("|") : "n",
                Array.isArray(faultRows) ? faultRows.map(f => `${f.id}:${f.status}:${f.updated_at || f.created_at}`).join("|") : "n",
                Array.isArray(allFaultRows) ? allFaultRows.length : "n",
                Array.isArray(surveyRows) ? surveyRows.map(s => `${s.id}:${s.updated_at || s.created_at}:${(s.items || []).length}`).join("|") : "n",
                Array.isArray(taskRows) ? taskRows.map(t => `${t.id}:${t.status}`).join("|") : "n",
                Array.isArray(permitRows) ? permitRows.map(p => `${p.id}:${p.status}`).join("|") : "n"
            ].join("##");

            const changed = forceRender || !lastPullSig || sig !== lastPullSig;
            if (!changed) return;
            lastPullSig = sig;

            if (Array.isArray(invRows)) {
                const localUnsynced = store.items.filter(it => !it.fromDb);
                const protectedEditItems = new Map();
                store.items.forEach(it => {
                    if (!it) return;
                    if ((rt.editingInventoryProjId && it.projectId === rt.editingInventoryProjId) || (rt.editingId && it.id === rt.editingId)) {
                        protectedEditItems.set(it.id, it);
                    }
                });
                const dbItems = [];
                invRows.forEach(row => {
                    if (!row || !row.id || !row.coords) return;
                    if (protectedEditItems.has(row.id)) {
                        dbItems.push(protectedEditItems.get(row.id));
                        return;
                    }
                    const prj = ensureFieldProject(row.project_id || "", row.project_title || "Ümumi Sahə");
                    if (row.approval_status === "map_ok") prj.verified = true;
                    dbItems.push({
                        id: row.id,
                        projectId: prj.id,
                        type: row.geom_type || "point",
                        objType: row.kind || "pole6",
                        owner: row.owner || "bcg",
                        name: row.label || "Obyekt",
                        pointLabel: row.tsh_no || "",
                        coords: row.coords,
                        visible: true,
                        verified: row.approval_status === "map_ok",
                        approvalStatus: row.approval_status || "pending",
                        sourceRole: row.source_role || "field",
                        handedTo: row.handed_to || "",
                        workState: row.work_state || "partial",
                        note: row.note || "",
                        photoUrls: Array.isArray(row.photo_urls) ? row.photo_urls : [],
                        createdBy: row.created_by || "",
                        createdByName: row.created_by_name || "",
                        createdAt: row.created_at || new Date().toISOString(),
                        fromDb: true
                    });
                });
                const dbIds = new Set(dbItems.map(x => x.id));
                const extraProtected = Array.from(protectedEditItems.values()).filter(x => !dbIds.has(x.id));
                store.items = [...dbItems, ...extraProtected, ...localUnsynced.filter(x => !dbIds.has(x.id) && !protectedEditItems.has(x.id))];
            }
            if (Array.isArray(faultRows)) {
                if (alertSeeded && rbac().can("viewHome")) {
                    const newF = faultRows.find(f => f && f.id && !knownFaultIds.has(f.id));
                    if (newF) {
                        showLiveOfficeAlert("fault", "YENİ QƏZA BİLDİRİLDİ!", `${newF.tsh_no || "Ünvan"} · ${newF.reported_by_name || "Optikçi"} — ${newF.needed_material || ""}`, "daily", null, [newF.lng, newF.lat]);
                    }
                }
                faultRows.forEach(f => { if (f?.id) knownFaultIds.add(f.id); });
                store.faults = faultRows;
            }
            if (Array.isArray(invRows)) {
                const pendRows = invRows.filter(r => r && r.approval_status === "pending" && r.source_role === "field");
                if (alertSeeded && rbac().can("viewHome")) {
                    const newP = pendRows.find(r => r.id && !knownPendingIds.has(r.id));
                    if (newP) {
                        showLiveOfficeAlert("pending", "YENİ TƏSDİQ GÖZLƏYİR", `${newP.project_title || "Layihə"} · ${newP.tsh_no || newP.label || ""} (${newP.created_by_name || "Mühəndis"})`, "pending");
                    }
                }
                pendRows.forEach(r => { if (r.id) knownPendingIds.add(r.id); });
                // YENİ MUFTA VURULDU (optikçi "Hazırdır" etdi və ya hazır mufta əlavə etdi) → HOME bildirişi
                const doneMft = store.items.filter(it => it && it.fromDb && isMuftaItemObj(it) && !isWaitingMufta(it));
                if (alertSeeded && rbac().can("viewHome")) {
                    const meMail = String(rbac().getUserEmail?.() || "").toLowerCase();
                    const fresh = doneMft.filter(it => !knownDoneMuftaIds.has(it.id) && !(meMail && String(unpackMuftaMeta(it.note).meta.completedByEmail || "").toLowerCase() === meMail)); // öz vurduğuna bildiriş yox
                    if (fresh.length) {
                        const it = fresh[0];
                        const { meta } = unpackMuftaMeta(it.note);
                        const prj = store.projects.find(p => p.id === it.projectId);
                        const who = meta.completedBy || it.createdByName || "Optikçi";
                        showLiveOfficeAlert("mufta", fresh.length > 1 ? `${fresh.length} YENİ MUFTA VURULDU` : "YENİ MUFTA VURULDU",
                            `${it.name || muftaBrandLabel(it.objType)}${it.pointLabel ? ` · ${it.pointLabel}` : ""}${prj?.name ? ` · ${prj.name}` : ""} — ${who}`, "projects", it.id);
                    }
                }
                doneMft.forEach(it => knownDoneMuftaIds.add(it.id));
                if (document.getElementById("mftRecentWin")) renderRecentMuftasWin(); else updateNotifBadge();
            }
            alertSeeded = true;
            if (Array.isArray(allFaultRows)) {
                const dbArchIds = new Set(allFaultRows.map(x => x.id));
                const localArch = (store.opticFaultArchive || []).filter(x => x && x.id && !dbArchIds.has(x.id));
                store.opticFaultArchive = [...allFaultRows, ...localArch];
            }
            if (Array.isArray(surveyRows)) {
                const prevVis = new Map((store.surveys || []).map(s => [s.id, s.visible !== false]));
                const editingLocalSv = rt.editingSurveyId ? (store.surveys || []).find(s => s && s.id === rt.editingSurveyId) : null;
                const localUnsyncedSv = (store.surveys || []).filter(s => s && !s.fromDb);
                const dbSv = surveyRows.map(r => {
                    if (editingLocalSv && r.id === editingLocalSv.id) return editingLocalSv;
                    return {
                        ...r,
                        items: Array.isArray(r.items) ? r.items : [],
                        photo_urls: normalizePhotoUrls(r.photo_urls),
                        visible: prevVis.has(r.id) ? prevVis.get(r.id) : true,
                        fromDb: true
                    };
                });
                const dbSvIds = new Set(dbSv.map(x => x.id));
                store.surveys = [...dbSv, ...localUnsyncedSv.filter(x => !dbSvIds.has(x.id))];
            }
            if (Array.isArray(taskRows)) {
                const dbTaskIds = new Set(taskRows.map(x => x.id));
                const localTasks = (store.tasks || []).filter(x => x && !x.fromDb && !dbTaskIds.has(x.id));
                store.tasks = [...taskRows.map(x => ({ ...x, fromDb: true })), ...localTasks];
            }
            if (Array.isArray(permitRows)) {
                const dbPermIds = new Set(permitRows.map(x => x.id));
                const localPerms = (store.permits || []).filter(x => x && !x.fromDb && !dbPermIds.has(x.id));
                store.permits = [...permitRows.map(x => ({ ...x, fromDb: true })), ...localPerms];
            }
            if (Array.isArray(auditRows)) {
                const dbAudIds = new Set(auditRows.map(x => x.id));
                const localAud = (store.auditLogs || []).filter(x => x && !dbAudIds.has(x.id));
                store.auditLogs = [...auditRows, ...localAud].slice(0, 300);
            }
            saveStore();
            updateHomeToolDots();
            const activeEl = document.activeElement;
            const isTypingInPicker = activeEl && activeEl.closest && activeEl.closest("#sahaDrawer");
            if (!isTypingInPicker) renderPickerDropdowns();
            renderLeftTree();
            if (rt.mode === "admin_home" && !rt.editingSurveyId && !rt.editingInventoryProjId) renderAdminHome();
            refreshMap();
        } catch (err) {
            console.warn("Supabase field pull xətası:", err);
        } finally {
            pullInFlight = false;
        }
    }

    function openFieldSubmitModal() {
        if (!rbac().can("fieldSubmit")) return notify("Yalnız Mühəndis sahə qeydi göndərə bilər", "warning");
        const curVal = String(store.config.activePmoProjId || "");
        const pmoProj = getLiveExcelProjects().find(p => String(p.id) === curVal);
        const custProj = curVal.startsWith("custom:") ? store.projects.find(p => p.id === curVal.slice(7)) : null;
        const projTitle = pmoProj?.name || custProj?.name || "Ümumi Sahə";
        const projIdStr = pmoProj ? String(pmoProj.id) : (custProj ? `custom:${custProj.id}` : "general");
        const rayonObj = getRayons(store.config.activePmoProjId).find(r => String(r.id) === String(store.config.activeRayonId));
        const sub = getSubPoints(store.config.activePmoProjId, store.config.activeRayonId).find(s => String(s.id) === String(store.config.activeSubId));
        const prjObj = store.projects.find(p => (pmoProj && String(p.pmoId) === String(pmoProj.id)) || (custProj && p.id === custProj.id));
        const unsynced = prjObj ? store.items.filter(it => it.projectId === prjObj.id && !it.fromDb) : store.items.filter(it => !it.fromDb);

        openModal("Bazaya Göndər (field_inventory)", `
            <div style="font-size:12px;color:#cbd5e1">
                <b>Layihə:</b> ${esc(projTitle)}<br>
                <b>Rayon / Nöqtə:</b> ${esc(rayonObj?.name || "—")} · ${esc(sub?.label || "—")}<br>
                <b>Göndəriləcək obyekt:</b> <b style="color:#4ade80">${unsynced.length} ədəd</b>
            </div>
            <div class="saha-field"><span>İş statusu</span>
                <select class="saha-sel" id="fsWorkState">
                    <option value="partial">🟡 Yarımçıq (davam ediləcək)</option>
                    <option value="done">🟢 Tamamlandı</option>
                </select>
            </div>
            <div class="saha-field"><span>Foto əlavə et (field-photos)</span><input type="file" id="fsPhoto" accept="image/*" multiple style="font-size:11.5px;color:#cbd5e1"></div>
            <div class="saha-field"><span>Qeyd</span><input class="saha-sel" id="fsNote" placeholder="Qısa sahə qeydi"></div>
            <button class="saha-foot-btn primary" id="fsSendNow" style="width:100%"><i class="fa-solid fa-cloud-arrow-up"></i> Bazaya göndər</button>`, body => {
            body.querySelector("#fsSendNow").onclick = async () => {
                // Aktiv seçilmiş PMO nöqtəsi (sub) varsa və hələ layihə obyektlərində yoxdursa, onu da avtomatik əlavə et ki, HOME-a düşsün!
                const targetPrj = prjObj || ensureFieldProject(pmoProj?.id || "", projTitle);
                const sendList = unsynced.slice();
                if (sub && Array.isArray(sub.coords) && sub.coords.length === 2) {
                    const alreadyHasSub = store.items.some(it =>
                        it.projectId === targetPrj.id && it.type === "point" &&
                        (it.name === sub.label || (Array.isArray(it.coords) && haversineM(it.coords, sub.coords) < 3))
                    );
                    if (!alreadyHasSub) {
                        const subItem = {
                            id: uid("actpt"),
                            projectId: targetPrj.id,
                            type: "point",
                            objType: "sp",
                            owner: "bcg",
                            name: sub.label || "Aktiv Nöqtə",
                            pointLabel: sub.label || "",
                            coords: sub.coords.slice(),
                            visible: true,
                            verified: false,
                            createdBy: rbac().getUserEmail(),
                            createdByName: rbac().getUserName(),
                            createdAt: new Date().toISOString()
                        };
                        store.items.push(subItem);
                        sendList.unshift(subItem);
                    }
                }
                if (!sendList.length) return notify("Göndərmək üçün yeni çəkilmiş nöqtə və ya xətt yoxdur", "warning");
                const btn = body.querySelector("#fsSendNow");
                btn.disabled = true; btn.textContent = "Göndərilir...";
                const workState = body.querySelector("#fsWorkState").value;
                const note = body.querySelector("#fsNote").value.trim();
                // QIZIL QAYDA (Baza kilidi): Azərbaycan sərhədindən kənar obyekt bazaya yazılmır!
                for (const it of sendList) {
                    const chk = assertInsideAzerbaijan(it.type, it.coords);
                    if (!chk.ok) {
                        btn.disabled = false; btn.textContent = "Bazaya Göndər";
                        return;
                    }
                }
                const files = body.querySelector("#fsPhoto").files;
                const photoUrls = await uploadPhotosList(files, "field");
                const today = new Date().toISOString().slice(0, 10);
                const nowIso = new Date().toISOString();
                const rows = sendList.map(it => {
                    const isMft = /^mufta/i.test(it.objType || "");
                    let rowNote = it.note || note;
                    if (isMft && !unpackMuftaMeta(rowNote).meta.mftStatus) {
                        rowNote = packMuftaMeta(note || unpackMuftaMeta(rowNote).clean, {
                            mftStatus: "waiting",
                            mftType: "Birləşdirici",
                            fedPoints: sub?.label || it.pointLabel || "",
                            placedBy: rbac().getUserName(),
                            placedByEmail: rbac().getUserEmail(),
                            placedAt: nowIso
                        });
                        it.note = rowNote;
                    }
                    return {
                        id: it.id,
                        project_id: projIdStr,
                        project_title: projTitle,
                        region: rayonObj?.name || "",
                        tsh_no: sub?.label || it.pointLabel || "",
                        geom_type: it.type,
                        kind: it.objType,
                        owner: it.owner || "bcg",
                        subfolder: isMft ? "mufta" : resolveSubGroup(it.objType, it.owner),
                        label: it.name,
                        coords: it.coords,
                        length_m: it.type === "line" ? Math.round(lineMeters(it.coords)) : 0,
                        handed_to: "",
                        note: rowNote,
                        photo_urls: photoUrls,
                        source_role: "field",
                        work_date: today,
                        work_state: workState,
                        approval_status: isMft ? "map_ok" : "pending",
                        created_by: rbac().getUserEmail(),
                        created_by_name: rbac().getUserName()
                    };
                });

                const db = getDbApi();
                let sentOk = false;
                if (db && navigator.onLine) {
                    try {
                        await db.upsertFieldInventory(rows);
                        sendList.forEach(it => {
                            it.fromDb = true;
                            it.approvalStatus = /^mufta/i.test(it.objType || "") ? "map_ok" : "pending";
                            it.workState = workState;
                            it.photoUrls = photoUrls;
                        });
                        sentOk = true;
                        db.triggerWebPush?.({
                            kind: "pending",
                            title: `✅ YENİ TƏSDİQ · ${projTitle}`,
                            body: `${rbac().getUserName()}: ${sub?.label || "Sahə işi"} (${rows.length} obyekt)`,
                            url: "./?homeTab=pending",
                            roles: ["admin"]
                        });
                        const mftRows = rows.filter(r => /^mufta/i.test(r.kind || ""));
                        if (mftRows.length) {
                            db.triggerWebPush?.({
                                kind: "pending",
                                title: `⏳ Yeni Mufta Yeri · ${projTitle}`,
                                body: `${rbac().getUserName()}: ${mftRows.length} mufta (İcrada olanlar bölməsinə düşdü)`,
                                url: focusUrl("./?", mftRows[0]?.coords, mftRows[0]?.label),
                                roles: ["optic"]
                            });
                        }
                    } catch (_) {}
                }
                if (!sentOk) queueOfflineOp({ kind: "inventory", rows });

                store.journal.unshift({
                    id: uid("jrn"), date: today, time: fmtTs(), engineer: rbac().getUserName(),
                    authorEmail: rbac().getUserEmail(), projectName: projTitle, pointLabel: sub?.label || "—",
                    materials: `${rows.length} obyekt (${workState === "done" ? "Tamamlandı" : "Yarımçıq"})`,
                    note, photoName: photoUrls.length ? `${photoUrls.length} foto` : "", excelWritten: false, undone: false
                });
                saveStore();
                document.getElementById("sahaKmzModal").hidden = true;
                renderLeftTree(); refreshMap();
                notify(sentOk ? `✅ ${rows.length} obyekt Supabase bazasına yazıldı!` : `⏳ İnternet yoxdur — ${rows.length} obyekt sinxronizasiya növbəsinə saxlandı`, sentOk ? "success" : "info");
            };
        });
    }

    /* ========================================================================
       7B-2) NÖQTƏ TƏYİNİ (İLKİN BAXIŞ / QİYMƏT TƏKLİFİ SXEMİ) — YALNIZ admin & field
       ======================================================================== */
    // v195: "Nöqtə Təyini" rolu (regional rəhbərlər) — yalnız N.Təyini, İcra bağlı
    function surveyOnly() { return Boolean(rbac().isSurveyOnly?.()); }
    function setSahaSubmode(sub) {
        if (!rbac().can("viewSurvey")) sub = "exec";
        if (surveyOnly()) sub = "survey";
        rt.sahaSubmode = sub === "survey" ? "survey" : "exec";
        document.body.dataset.sahaSubmode = rt.sahaSubmode;
        document.querySelectorAll("#sahaSubmodeBar .saha-submode-btn").forEach(b => b.classList.toggle("active", b.dataset.sahaSub === rt.sahaSubmode));
        if (rt.sahaSubmode === "survey") {
            rt.activeRefSurveyId = null;
            renderRefSurveyCard();
        } else {
            const actSub = getSubPoints(store.config.activePmoProjId, store.config.activeRayonId).find(s => String(s.id) === String(store.config.activeSubId));
            if (actSub) checkSurveyPromptForPoint(actSub);
        }
        closeEditWin();
        selectItem(null);
        applySahaRoleUI();
        renderLeftTree();
        refreshMap();
    }

    function summarizeSurveyItems(items) {
        const cat = window.BCG_SURVEY_CATALOG;
        if (cat && (items || []).some(it => Array.isArray(it?.excelKeys) && it.excelKeys.length)) {
            const auto = cat.computeAutoMaterials(items, lineMeters);
            const entries = [];
            cat.ITEMS.forEach(ci => {
                if (auto[ci.key] > 0) entries.push([ci.label, { val: auto[ci.key], unit: ci.unit }]);
            });
            if (entries.length) return entries;
        }
        const groups = new Map();
        (items || []).forEach(it => {
            if (!it) return;
            const sub = resolveSubGroup(it.objType, it.owner);
            const isLn = it.type === "line";
            const val = isLn ? Math.round(lineMeters(it.coords)) : 1;
            const prev = groups.get(sub) || { val: 0, unit: isLn ? "m" : "ədəd" };
            prev.val += val;
            groups.set(sub, prev);
        });
        return Array.from(groups.entries()).sort((a, b) => {
            const ia = SUB_ORDER.indexOf(a[0]), ib = SUB_ORDER.indexOf(b[0]);
            return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
        });
    }

    function mapExcelKeyToLineObjType(key) {
        if (key === "fo48_bron") return "cable48";
        if (key === "fo24_bron" || key === "fo24_tros") return "cable24";
        if (key === "fo12_bron" || key === "fo12_tros") return "cable12";
        if (key === "el_kabel_2x4" || key === "sip_2x25") return "electric";
        if (key === "gizli_kecid" || key === "korpu_kecid" || key === "demiryol_kecid") return "hdd";
        if (/^qaz_|asfalt|uzluk|qazon|qaya|kanal|boru_/.test(key)) return "trench";
        return "cable24";
    }

    function mapExcelKeyToPointObjType(key) {
        if (key === "direk_8") return "pole8";
        if (key === "direk_65" || key === "direk_65_4mm" || key === "kamera_direk" || key === "fundament" || key === "nisan_direyi") return "pole6";
        if (key === "krq_f500" || key === "krq_f400" || key === "krq_berpa" || /^qapaq_/.test(key)) return "well";
        if (key === "mufta_48") return "mufta48";
        if (key === "mufta_24" || key === "movcud_mufta") return "mufta24";
        if (/^patch_/.test(key) || key === "sonlama_qutu") return "sp";
        if (key === "el_avtomat_16a") return "trafo";
        return "pole6";
    }

    function addSurveyPointItem(rawPt, targetList, author, ptLbl, pick) {
        const isRefOnly = Boolean(pick.refObjType) && (!pick.excelKeys || !pick.excelKeys.length);
        const ot = isRefOnly ? pick.refObjType : mapExcelKeyToPointObjType(pick.excelKeys[0]);
        const own = pick.owner || "bcg";
        const item = {
            id: uid("pt"),
            projectId: "survey",
            type: "point",
            objType: ot,
            owner: own,
            name: pick.shortName,
            excelKeys: Array.isArray(pick.excelKeys) ? pick.excelKeys.slice() : [],
            pointLabel: ptLbl || "",
            coords: rawPt,
            visible: true,
            verified: false,
            createdBy: author,
            createdAt: new Date().toISOString()
        };
        pushUndo();
        targetList.push(item);
        saveStore();
        if (rt.mode === "admin_home" && rt.editingSurveyId) renderAdminHome();
        renderLeftTree();
        refreshMap();
        selectItem(item.id, false, 5000, false);
        notify(`✓ Nöqtə əlavə edildi: ${item.name}`, "success");
    }

    function pickerDockOpen() {
        const mdl = document.getElementById("sahaKmzModal");
        return Boolean(mdl && !mdl.hidden && mdl.classList.contains("dock-right"));
    }
    // v192: növ seçicisi açıq ikən xəritəyə toxunuş KÖHNƏ növü əlavə etmir — sadəcə hədəfi (mərkəzi) ora aparır
    function tapWhilePicking(pt) {
        if (!pickerDockOpen()) return false;
        window.map?.easeTo({ center: pt, duration: 250 });
        return true;
    }
    function stickyChanged() {
        hidePickerDock();
        if (rt.placing) { updatePlacementUI(); showPlaceHead(); }
        notify(`Növ: ${rt.stickyPt?.label || ""} — indi xəritəyə toxunun və ya OK basın`, "success");
    }
    function openRightPointPicker(opts = {}) {
        const changeOnly = Boolean(opts.changeOnly);
        const isSurveyMode = (rt.mode === "field" && rt.sahaSubmode === "survey") || (rt.mode === "admin_home" && Boolean(rt.editingSurveyId));
        let chosenOwner = rt.placeOwner || "bcg";

        if (isSurveyMode && window.BCG_SURVEY_CATALOG) {
            const cat = window.BCG_SURVEY_CATALOG;
            const groupsHtml = (cat.POINT_GROUPS || []).map(g => {
                const items = (cat.POINT_ITEMS || []).filter(x => x.ptGroup === g.id);
                if (!items.length) return "";
                return `<div class="sv-lp-group">
                    <div class="sv-lp-gtitle">${esc(g.title)}</div>
                    <div style="display:flex;flex-wrap:wrap;gap:5px">${items.map(it => `
                        <button type="button" class="sv-quick-pt-btn" data-qpt-key="${esc(it.key)}" title="${esc(it.label)}">
                            <span class="sv-lp-dot" style="background:${it.color || "#38bdf8"};border:1px solid rgba(15,23,42,0.5)"></span>
                            <span>${esc(it.short || it.label)}</span>
                        </button>`).join("")}
                    </div>
                </div>`;
            }).join("");
            const refHtml = `<div class="sv-lp-group">
                <div class="sv-lp-gtitle">📌 Köməkçi İşarələr</div>
                <div style="display:flex;flex-wrap:wrap;gap:5px">
                    ${[["source", "Mövcud mənbə"], ["sp", "SP"], ["trafo", "Transf."], ["antenna", "Antena"]].map(([k, lbl]) => `
                        <button type="button" class="sv-quick-pt-btn" data-qpt-ref="${k}" data-lbl="${esc(lbl)}">
                            <span class="sv-lp-dot" style="background:#94a3b8"></span>
                            <span>${esc(lbl)}</span>
                        </button>`).join("")}
                </div>
            </div>`;

            openModal("📍 Nöqtə Növü Seç (1 Klik = OK)", `
                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;font-size:11px;color:#67e8f9;background:rgba(8,145,178,0.16);border:1px solid rgba(34,211,238,0.32);padding:6px 8px;border-radius:8px">
                    <span>Xəritədə yerini tut, növə <b>klik et</b>:</span>
                    <div style="display:flex;gap:4px">
                        <button type="button" class="mm-place-chip ${chosenOwner !== "other" ? "active" : ""}" id="svRqOwnBcg" style="font-size:10.5px;padding:3px 7px">□ BCG</button>
                        <button type="button" class="mm-place-chip ${chosenOwner === "other" ? "active" : ""}" id="svRqOwnOther" style="font-size:10.5px;padding:3px 7px">■ Mövcud</button>
                    </div>
                </div>
                <div class="sv-lp-wrap">${groupsHtml}${refHtml}</div>`, body => {
                const bBcg = body.querySelector("#svRqOwnBcg");
                const bOth = body.querySelector("#svRqOwnOther");
                bBcg.onclick = () => { chosenOwner = "bcg"; rt.placeOwner = "bcg"; bBcg.classList.add("active"); bOth.classList.remove("active"); };
                bOth.onclick = () => { chosenOwner = "other"; rt.placeOwner = "other"; bOth.classList.add("active"); bBcg.classList.remove("active"); };

                const dropAndClose = pick => {
                    if (!window.map) return;
                    rt.lastSurveyPointPick = pick;
                    // v190: seçilən növ YADDA QALIR — sonrakı hər toxunuş / OK eyni növü əlavə edir (növ dəyişənə qədər)
                    const ex = (pick.excelKeys || []).length ? cat.BY_KEY.get(pick.excelKeys[0]) : null;
                    rt.stickyPt = { sub: "survey", pick, label: pick.shortName, color: ex?.color || "#94a3b8" };
                    if (changeOnly) return stickyChanged();
                    hidePickerDock();
                    const c = window.map.getCenter();
                    addStickyPointAt([Number(c.lng.toFixed(6)), Number(c.lat.toFixed(6))]);
                };

                body.querySelectorAll("[data-qpt-key]").forEach(btn => btn.onclick = () => {
                    const key = btn.dataset.qptKey;
                    const it = cat.BY_KEY.get(key);
                    const base = it?.short || it?.label || key;
                    const ownPrefix = chosenOwner === "other" && key !== "movcud_mufta" ? "Mövcud " : "";
                    dropAndClose({ excelKeys: [key], refObjType: "", owner: chosenOwner, shortName: `${ownPrefix}${base}` });
                });
                body.querySelectorAll("[data-qpt-ref]").forEach(btn => btn.onclick = () => {
                    dropAndClose({ excelKeys: [], refObjType: btn.dataset.qptRef, owner: chosenOwner, shortName: btn.dataset.lbl || btn.dataset.qptRef });
                });
            }, { dock: "right" });
            return;
        }

        // Sahə İcra rejimi: bütün nöqtə növləri SAĞ paneldə — 1 klik = OK + avtomatik bağlanır!
        const custEntries = Object.entries(store.customTypes || {}).filter(([, m]) => m.kind === "point");
        const execPts = [
            ["pole6", "Dirək 6 m", "#ffffff"],
            ["pole8", "Dirək 8 m", "#facc15"],
            ["well", "Quyu (KKS)", "#38bdf8"],
            ["mufta12", "Mufta 12", "#22c55e"],
            ["mufta24", "Mufta 24", "#4ade80"],
            ["mufta48", "Mufta 48", "#f97316"],
            ["source", "Mövcud mənbə", "#94a3b8"],
            ["sp", "SP", "#c084fc"],
            ["trafo", "Transf.", "#fbbf24"],
            ["antenna", "Antena", "#f472b6"],
            ...custEntries.map(([k, m]) => [k, m.label, "#38bdf8"])
        ];
        openModal("📍 Nöqtə Növü Seç (1 Klik = OK)", `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;font-size:11px;color:#67e8f9;background:rgba(8,145,178,0.16);border:1px solid rgba(34,211,238,0.32);padding:6px 8px;border-radius:8px">
                <span>Xəritədə yerini tut, növə <b>klik et</b>:</span>
                <div style="display:flex;gap:4px">
                    <button type="button" class="mm-place-chip ${chosenOwner !== "other" ? "active" : ""}" id="exRqOwnBcg" style="font-size:10.5px;padding:3px 7px">□ BCG</button>
                    <button type="button" class="mm-place-chip ${chosenOwner === "other" ? "active" : ""}" id="exRqOwnOther" style="font-size:10.5px;padding:3px 7px">■ Başqa</button>
                </div>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:4px">
                ${execPts.map(([k, lbl, col]) => `
                    <button type="button" class="sv-quick-pt-btn" data-expt-key="${esc(k)}">
                        <span class="sv-lp-dot" style="background:${col};border:1px solid rgba(15,23,42,0.5)"></span>
                        <span>${esc(lbl)}</span>
                    </button>`).join("")}
                <button type="button" class="sv-quick-pt-btn" id="exPtAddCustomBtn" style="border-style:dashed;color:#67e8f9">+ Yeni növ</button>
            </div>`, body => {
            const bBcg = body.querySelector("#exRqOwnBcg");
            const bOth = body.querySelector("#exRqOwnOther");
            bBcg.onclick = () => { chosenOwner = "bcg"; rt.placeOwner = "bcg"; bBcg.classList.add("active"); bOth.classList.remove("active"); };
            bOth.onclick = () => { chosenOwner = "other"; rt.placeOwner = "other"; bOth.classList.add("active"); bBcg.classList.remove("active"); };
            body.querySelectorAll("[data-expt-key]").forEach(btn => btn.onclick = () => {
                rt.placeObjType = btn.dataset.exptKey;
                rt.placeOwner = chosenOwner;
                const row = execPts.find(r => r[0] === btn.dataset.exptKey);
                // v190: seçilən növ YADDA QALIR (mufta istisna — onun öz təhvil pəncərəsi var)
                const isMft = /^mufta(12|24|48)$/i.test(rt.placeObjType);
                if (!isMft) rt.stickyPt = { sub: "exec", objType: rt.placeObjType, owner: chosenOwner, label: row?.[1] || rt.placeObjType, color: row?.[2] || "#38bdf8" };
                else rt.stickyPt = null; // mufta öz təhvil pəncərəsi ilə gedir — köhnə növ yadda qalmasın
                if (changeOnly && !isMft) return stickyChanged();
                hidePickerDock();
                const cc = window.map?.getCenter();
                if (cc) commitPlacement(true, [Number(cc.lng.toFixed(6)), Number(cc.lat.toFixed(6))]);
                if (rt.placing) { updatePlacementUI(); showPlaceHead(); }
            });
            body.querySelector("#exPtAddCustomBtn")?.addEventListener("click", () => {
                promptCreateCustomType("point");
                openRightPointPicker(opts);
            });
        }, { dock: "right" });
    }

    function openExecRightLinePicker(pts, targetList, prj, author, ptLbl, isHomeInvEdit) {
        const lenM = Math.round(lineMeters(pts));
        const custEntries = Object.entries(store.customTypes || {}).filter(([, m]) => m.kind === "line");
        const execLns = [
            ["cable12", "FO 12", "#22c55e"],
            ["cable24", "FO 24", "#3b82f6"],
            ["cable48", "FO 48", "#f97316"],
            ["trench", "Qazıntı", "#d97706"],
            ["hidden_pass", "Gizli keçid", "#a855f7"],
            ["electric", "Elektrik", "#ef4444"],
            ["copper", "Mis", "#ea580c"],
            ...custEntries.map(([k, m]) => [k, m.label, m.color || "#38bdf8"])
        ];
        openModal(`📏 Xətt Növü Seç (${lenM} m)`, `
            <div style="font-size:11.5px;color:#67e8f9;background:rgba(8,145,178,0.16);border:1px solid rgba(34,211,238,0.32);padding:6px 8px;border-radius:8px">
                Uzunluq: <b>${lenM} m</b>. Növə <b>1 klik</b> et — dərhal yaddaşa düşüb bağlanacaq:
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:4px">
                ${execLns.map(([k, lbl, col]) => `
                    <button type="button" class="sv-quick-pt-btn" data-exln-key="${esc(k)}">
                        <span class="sv-lp-dot" style="background:${col}"></span>
                        <span>${esc(lbl)}</span>
                    </button>`).join("")}
                <button type="button" class="sv-quick-pt-btn" id="exLnAddCustomBtn" style="border-style:dashed;color:#67e8f9">+ Yeni növ</button>
            </div>`, body => {
            body.querySelectorAll("[data-exln-key]").forEach(btn => btn.onclick = () => {
                const ot = btn.dataset.exlnKey;
                if (prj) { prj.visible = true; prj.open = true; }
                const nm = nextItemName(prj.id, ot, "bcg");
                const item = { id: uid("ln"), projectId: prj.id, type: "line", objType: ot, owner: "bcg", name: nm, pointLabel: ptLbl, coords: pts, visible: true, verified: Boolean(isHomeInvEdit), approvalStatus: isHomeInvEdit ? "map_ok" : undefined, createdBy: author, createdAt: new Date().toISOString() };
                pushUndo();
                targetList.push(item);
                saveStore();
                document.getElementById("sahaKmzModal").hidden = true;
                if (rt.mode === "admin_home" && rt.editingInventoryProjId) renderAdminHome();
                renderLeftTree();
                refreshMap();
                selectItem(item.id, false, 5000, false);
                notify(`✓ Əlavə edildi: ${item.name} (${lenM} m)`, "success");
            });
            body.querySelector("#exLnAddCustomBtn")?.addEventListener("click", () => {
                promptCreateCustomType("line");
                openExecRightLinePicker(pts, targetList, prj, author, ptLbl, isHomeInvEdit);
            });
        }, { dock: "right" });
    }

    function openSurveyPointTypePicker(rawPt, targetList, author, ptLbl) {
        const cat = window.BCG_SURVEY_CATALOG;
        if (!cat) return;
        let chosenOwner = "bcg";

        const groupsHtml = (cat.POINT_GROUPS || []).map(g => {
            const items = (cat.POINT_ITEMS || []).filter(x => x.ptGroup === g.id);
            if (!items.length) return "";
            return `<div class="sv-lp-group">
                <div class="sv-lp-gtitle">${esc(g.title)}</div>
                <div class="sv-lp-chips">${items.map(it => `
                    <label class="sv-lp-chip">
                        <input type="checkbox" class="sv-pp-cb" value="${esc(it.key)}">
                        <span class="sv-lp-dot" style="background:${it.color || "#38bdf8"};border:1px solid rgba(15,23,42,0.5)"></span>
                        <span>${esc(it.label)}</span>
                    </label>`).join("")}
                </div>
            </div>`;
        }).join("");

        const refHtml = `<div class="sv-lp-group">
            <div class="sv-lp-gtitle">📌 Köməkçi İşarələr (Excel materialına yazılmır)</div>
            <div class="sv-lp-chips">
                ${[["source", "Mövcud mənbə"], ["sp", "SP"], ["trafo", "Transformator"], ["antenna", "Antena"]].map(([k, lbl]) => `
                    <label class="sv-lp-chip">
                        <input type="checkbox" class="sv-pp-ref" value="${k}" data-lbl="${esc(lbl)}">
                        <span class="sv-lp-dot" style="background:#94a3b8"></span>
                        <span>${esc(lbl)}</span>
                    </label>`).join("")}
            </div>
        </div>`;

        openModal("📍 Bu Nöqtə Nədir?", `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:11.5px;color:#67e8f9;background:rgba(8,145,178,0.16);border:1px solid rgba(34,211,238,0.35);padding:7px 9px;border-radius:8px">
                <span>Eyni nöqtədə <b>1 və ya bir neçə</b> obyekt seçə bilərsiniz (məs. <i>Quyu F500 + Çuqun qapaq</i>).</span>
                <div style="display:flex;gap:5px">
                    <button type="button" class="mm-place-chip active" id="svPpOwnBcg" style="font-size:11px;padding:4px 9px">□ Yeni (BCG)</button>
                    <button type="button" class="mm-place-chip" id="svPpOwnOther" style="font-size:11px;padding:4px 9px">■ Mövcud (Başqa)</button>
                </div>
            </div>
            <div class="sv-lp-wrap">${groupsHtml}${refHtml}</div>
            <div class="saha-btn-row" style="margin-top:4px">
                <button class="saha-foot-btn" id="svPpCancelBtn" type="button">Ləğv et</button>
                <button class="saha-foot-btn primary" id="svPpConfirmBtn" type="button" style="background:#0891b2;border-color:#22d3ee"><i class="fa-solid fa-check"></i> ✓ Nöqtəni Əlavə Et</button>
            </div>`, body => {
            const btnBcg = body.querySelector("#svPpOwnBcg");
            const btnOther = body.querySelector("#svPpOwnOther");
            btnBcg.onclick = () => { chosenOwner = "bcg"; btnBcg.classList.add("active"); btnOther.classList.remove("active"); };
            btnOther.onclick = () => { chosenOwner = "other"; btnOther.classList.add("active"); btnBcg.classList.remove("active"); };

            body.querySelectorAll(".sv-pp-cb, .sv-pp-ref").forEach(cb => {
                cb.onchange = () => cb.closest(".sv-lp-chip")?.classList.toggle("checked", cb.checked);
            });
            body.querySelector("#svPpCancelBtn").onclick = () => {
                document.getElementById("sahaKmzModal").hidden = true;
            };
            body.querySelector("#svPpConfirmBtn").onclick = () => {
                const pickedExcel = Array.from(body.querySelectorAll(".sv-pp-cb:checked")).map(c => c.value);
                const pickedRefEl = body.querySelector(".sv-pp-ref:checked");
                if (!pickedExcel.length && !pickedRefEl) return notify("Ən azı 1 nöqtə növü seçin", "warning");

                let shortName = "";
                let refObjType = "";
                if (pickedExcel.length) {
                    const firstIt = cat.BY_KEY.get(pickedExcel[0]);
                    const base = firstIt?.short || firstIt?.label || pickedExcel[0];
                    const ownPrefix = chosenOwner === "other" && pickedExcel[0] !== "movcud_mufta" ? "Mövcud " : "";
                    shortName = pickedExcel.length === 1 ? `${ownPrefix}${base}` : `${ownPrefix}${base} (+${pickedExcel.length - 1})`;
                } else {
                    refObjType = pickedRefEl.value;
                    shortName = pickedRefEl.dataset.lbl || refObjType;
                }

                const pick = { excelKeys: pickedExcel, refObjType, owner: chosenOwner, shortName };
                rt.lastSurveyPointPick = pick;
                document.getElementById("sahaKmzModal").hidden = true;
                addSurveyPointItem(rawPt, targetList, author, ptLbl, pick);
            };
        }, { dock: "right" });
    }

    function openSurveyLineTypePicker(pts, targetList, author, ptLbl) {
        const cat = window.BCG_SURVEY_CATALOG;
        if (!cat) return;
        const lenM = Math.round(lineMeters(pts));
        const meterGroups = [
            { id: "fo",       title: "🧵 FO Kabel (metr)" },
            { id: "elektrik", title: "⚡ Elektrik & SİP (metr)" },
            { id: "boru",     title: "🕳️ Borular (metr)" },
            { id: "qazinti",  title: "🚜 Qazıntı, Bərpa & Keçidlər (metr / pm)" }
        ];
        const groupsHtml = meterGroups.map(g => {
            const items = cat.METER_ITEMS.filter(x => x.group === g.id);
            return `<div class="sv-lp-group">
                <div class="sv-lp-gtitle">${esc(g.title)}</div>
                <div class="sv-lp-chips">${items.map(it => `
                    <label class="sv-lp-chip">
                        <input type="checkbox" class="sv-lp-cb" value="${esc(it.key)}">
                        <span class="sv-lp-dot" style="background:${it.color || "#38bdf8"}"></span>
                        <span>${esc(it.label)} <small>(${it.unit})</small></span>
                    </label>`).join("")}
                </div>
            </div>`;
        }).join("");

        openModal(`📏 Bu Xətt Nədir? (${lenM} m)`, `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;font-size:11px;color:#67e8f9;background:rgba(8,145,178,0.16);border:1px solid rgba(34,211,238,0.35);padding:6px 8px;border-radius:8px">
                <span><b>${lenM} m</b> · 1 kliklə əlavə olunar</span>
                <label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;color:#fde68a;font-weight:700">
                    <input type="checkbox" id="svLpMultiCb"> Çoxlu seçim
                </label>
            </div>
            <div class="sv-lp-wrap">${groupsHtml}</div>
            <div class="saha-btn-row" id="svLpMultiBtns" hidden style="margin-top:4px">
                <button class="saha-foot-btn" id="svLpCancelBtn" type="button">Ləğv et</button>
                <button class="saha-foot-btn primary" id="svLpConfirmBtn" type="button" style="background:#0891b2;border-color:#22d3ee"><i class="fa-solid fa-check"></i> ✓ Əlavə Et (${lenM} m)</button>
            </div>`, body => {
            const commitPicked = picked => {
                if (!picked.length) return notify("Ən azı 1 material / iş növü seçin", "warning");
                const names = picked.map(k => cat.BY_KEY.get(k)?.label || k);
                const shortName = names.length === 1 ? names[0] : `${names[0]} (+${names.length - 1})`;
                const ot = mapExcelKeyToLineObjType(picked[0]);
                const item = {
                    id: uid("ln"),
                    projectId: "survey",
                    type: "line",
                    objType: ot,
                    owner: "bcg",
                    name: shortName,
                    excelKeys: picked,
                    pointLabel: ptLbl || "",
                    coords: pts,
                    visible: true,
                    verified: false,
                    createdBy: author,
                    createdAt: new Date().toISOString()
                };
                pushUndo();
                targetList.push(item);
                saveStore();
                document.getElementById("sahaKmzModal").hidden = true;
                if (rt.mode === "admin_home" && rt.editingSurveyId) renderAdminHome();
                renderLeftTree();
                refreshMap();
                selectItem(item.id, false, 5000, false);
                notify(`✓ Əlavə edildi: ${shortName} (${lenM} m)`, "success");
            };
            const multiCb = body.querySelector("#svLpMultiCb");
            const multiBtns = body.querySelector("#svLpMultiBtns");
            multiCb.onchange = () => { multiBtns.hidden = !multiCb.checked; };
            body.querySelectorAll(".sv-lp-cb").forEach(cb => {
                cb.onchange = () => {
                    cb.closest(".sv-lp-chip")?.classList.toggle("checked", cb.checked);
                    if (!multiCb.checked && cb.checked) {
                        commitPicked([cb.value]);
                    }
                };
            });
            body.querySelector("#svLpCancelBtn").onclick = () => {
                document.getElementById("sahaKmzModal").hidden = true;
            };
            body.querySelector("#svLpConfirmBtn").onclick = () => {
                commitPicked(Array.from(body.querySelectorAll(".sv-lp-cb:checked")).map(c => c.value));
            };
        }, { dock: "right" });
    }

    function openSurveySubmitModal() {
        if (!rbac().can("submitSurvey")) return notify("Bu rolda Nöqtə Təyini göndərmək icazəsi yoxdur", "warning");
        const draft = store.surveyDraftItems || [];
        const curVal = String(store.config.activePmoProjId || "");
        const pmoProj = getLiveExcelProjects().find(p => String(p.id) === curVal);
        const rayonObj = getRayons(store.config.activePmoProjId).find(r => String(r.id) === String(store.config.activeRayonId));
        const sub = getSubPoints(store.config.activePmoProjId, store.config.activeRayonId).find(s => String(s.id) === String(store.config.activeSubId));

        const manualProj = (document.getElementById("sahaSurveyProjInp")?.value || "").trim();
        const manualPt = (document.getElementById("sahaSurveyPtInp")?.value || "").trim();
        const lkSv = store.config?.svLink || null;
        const defProj = lkSv ? linkProjTitle(lkSv) : (manualProj || pmoProj?.name || "");
        const defPt = lkSv ? linkPtName(lkSv) : (manualPt || sub?.label || "");
        const lockAttr = lkSv ? ` readonly title="Avicom proqramından gəlir"` : "";
        const summaryText = summarizeSurveyItems(draft).map(([k, v]) => `${k}: ${v.val} ${v.unit}`).join(" · ") || "Hələ obyekt çəkilməyib";

        const cat = window.BCG_SURVEY_CATALOG;
        const autoMats = cat ? cat.computeAutoMaterials(draft, lineMeters) : {};
        const matGroupsHtml = cat ? cat.GROUPS.map(g => {
            const gItems = cat.ITEMS.filter(x => x.group === g.id);
            const filledCnt = gItems.filter(x => (autoMats[x.key] || 0) > 0).length;
            return `<details class="sv-mat-acc" ${filledCnt > 0 ? "open" : ""}>
                <summary class="sv-mat-sum">
                    <span>${esc(g.title)}</span>
                    <span class="sv-mat-cnt ${filledCnt > 0 ? "has" : ""}">${filledCnt > 0 ? `⚡ ${filledCnt} dolub` : `${gItems.length} bənd`}</span>
                </summary>
                <div class="sv-mat-list">${gItems.map(it => {
                    const autoVal = autoMats[it.key] || 0;
                    return `<div class="sv-mat-row ${autoVal > 0 ? "auto-filled" : ""}">
                        <div class="sv-mat-lbl">
                            <span>${esc(it.label)}</span>
                            ${autoVal > 0 ? `<span class="sv-auto-tag">⚡ Xəritədən</span>` : ""}
                        </div>
                        <div class="sv-mat-inp-wrap">
                            <button class="sv-step-btn" type="button" data-smat-step="-1" title="Azalt">−</button>
                            <input class="saha-sel sv-mat-inp" type="number" min="0" step="any" data-smat-key="${esc(it.key)}" value="${autoVal > 0 ? autoVal : ""}" placeholder="0">
                            <button class="sv-step-btn" type="button" data-smat-step="1" title="Artır">+</button>
                            <small>${esc(it.unit)}</small>
                        </div>
                    </div>`;
                }).join("")}</div>
            </details>`;
        }).join("") : "";

        openModal("📍 Nöqtə Təyinini Bazaya Göndər (Excel + KMZ)", `
            <div style="font-size:11.5px;color:#67e8f9;background:rgba(8,145,178,0.16);border:1px solid rgba(34,211,238,0.35);padding:7px 9px;border-radius:8px">
                <b>Xəritədən çəkilən (${draft.length} obyekt):</b><br>${esc(summaryText)}
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
                <div class="saha-field"><span>Layihə adı *</span><input class="saha-sel" id="svProjTitle" value="${esc(defProj)}" placeholder="Məs. 93 Radar"${lockAttr}></div>
                <div class="saha-field"><span>Nöqtə adı / TŞ *</span><input class="saha-sel" id="svPtName" value="${esc(defPt)}" placeholder="Məs. 34TŞ-002"${lockAttr}></div>
            </div>
            ${matGroupsHtml ? `<div style="font-size:11.5px;font-weight:700;color:#fde68a;margin-top:2px">📋 Excel Material Cədvəli (51 bənd — xəritədən çəkilənlər hazır dolub):</div><div class="sv-mat-wrap">${matGroupsHtml}</div>` : ""}
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
                <div class="saha-field"><span>Ərazidən fotolar</span><input type="file" id="svPhotos" accept="image/*" multiple style="font-size:11.5px;color:#cbd5e1"></div>
                <div class="saha-field"><span>Qeyd</span><input class="saha-sel" id="svNote" placeholder="Qiymət təklifi / ərazi qeydi"></div>
            </div>
            <button class="saha-foot-btn primary" id="svSendNowBtn" style="width:100%;height:40px;background:#0891b2;border-color:#22d3ee"><i class="fa-solid fa-cloud-arrow-up"></i> Nöqtə Təyinini Göndər (Excel + KMZ)</button>`, body => {
            const syncGroupBadge = accEl => {
                if (!accEl) return;
                const inps = Array.from(accEl.querySelectorAll("[data-smat-key]"));
                const filled = inps.filter(i => Number(i.value) > 0).length;
                const badge = accEl.querySelector(".sv-mat-cnt");
                if (badge) {
                    badge.classList.toggle("has", filled > 0);
                    badge.textContent = filled > 0 ? `⚡ ${filled} dolub` : `${inps.length} bənd`;
                }
            };
            body.querySelectorAll("[data-smat-step]").forEach(btn => {
                btn.onclick = () => {
                    const row = btn.closest(".sv-mat-row");
                    const inp = row?.querySelector("[data-smat-key]");
                    if (!inp) return;
                    const delta = Number(btn.dataset.smatStep) || 0;
                    const next = Math.max(0, Math.round(((Number(inp.value) || 0) + delta) * 100) / 100);
                    inp.value = next > 0 ? String(next) : "";
                    row.classList.toggle("auto-filled", next > 0);
                    syncGroupBadge(btn.closest(".sv-mat-acc"));
                };
            });
            body.querySelectorAll("[data-smat-key]").forEach(inp => {
                inp.oninput = () => {
                    const val = Number(inp.value) || 0;
                    inp.closest(".sv-mat-row")?.classList.toggle("auto-filled", val > 0);
                    syncGroupBadge(inp.closest(".sv-mat-acc"));
                };
            });
            body.querySelector("#svSendNowBtn").onclick = async () => {
                const projectTitle = body.querySelector("#svProjTitle").value.trim();
                const pointName = body.querySelector("#svPtName").value.trim();
                if (!projectTitle) return notify("Layihə adını daxil edin", "warning");
                if (!pointName) return notify("Nöqtə adını / TŞ nömrəsini daxil edin", "warning");
                const btn = body.querySelector("#svSendNowBtn");
                btn.disabled = true; btn.textContent = "Göndərilir...";

                const photoUrls = await uploadPhotosList(body.querySelector("#svPhotos").files, "surveys");
                let anchor = sub?.coords || null;
                if (!anchor && draft.length) {
                    const f = draft[0];
                    anchor = f.type === "point" ? f.coords : (Array.isArray(f.coords) ? f.coords[0] : null);
                }
                if (!anchor && window.map) {
                    const c = window.map.getCenter();
                    anchor = [Number(c.lng.toFixed(6)), Number(c.lat.toFixed(6))];
                }
                // QIZIL QAYDA (Baza kilidi): Nöqtə Təyini sərhəddən kənarda ola bilməz!
                if (anchor && !assertInsideAzerbaijan("point", anchor).ok) {
                    btn.disabled = false; btn.textContent = "Nöqtə Təyinini Göndər (Excel + KMZ)";
                    return;
                }
                for (const it of draft) {
                    if (!assertInsideAzerbaijan(it.type, it.coords).ok) {
                        btn.disabled = false; btn.textContent = "Nöqtə Təyinini Göndər (Excel + KMZ)";
                        return;
                    }
                }
                const collectedMats = {};
                body.querySelectorAll("[data-smat-key]").forEach(inp => {
                    const v = Number(inp.value);
                    if (Number.isFinite(v) && v > 0) collectedMats[inp.dataset.smatKey] = v;
                });
                const rawNote = body.querySelector("#svNote").value.trim();
                const packedNote = cat ? cat.packNoteWithMaterials(rawNote, collectedMats) : rawNote;

                const payload = {
                    id: uid("sv"),
                    project_id: pmoProj ? String(pmoProj.id) : "",
                    project_title: projectTitle,
                    region: rayonObj?.name || "",
                    point_name: pointName,
                    lat: anchor ? Number(anchor[1]) : null,
                    lng: anchor ? Number(anchor[0]) : null,
                    optic_source: "",
                    electric_source: "",
                    note: packedNote,
                    photo_urls: photoUrls,
                    items: draft.map(it => ({
                        id: it.id, type: it.type, objType: it.objType, owner: it.owner || "bcg",
                        name: it.name, excelKeys: Array.isArray(it.excelKeys) ? it.excelKeys : undefined,
                        coords: it.coords, visible: true
                    })),
                    created_by: rbac().getUserEmail(),
                    created_by_name: rbac().getUserName(),
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString()
                };

                const db = getDbApi();
                let ok = false, errMsg = "";
                if (db && navigator.onLine && db.upsertSiteSurvey) {
                    try { await db.upsertSiteSurvey(payload); ok = true; }
                    catch (e) { errMsg = e?.message || ""; console.error("site_surveys yazma xətası:", e); }
                }
                if (!ok) queueOfflineOp({ kind: "survey_upsert", payload });

                store.surveys = store.surveys || [];
                store.surveys.unshift({ ...payload, visible: true, fromDb: ok });
                store.surveyDraftItems = [];
                if (!lkSv) {
                    if (document.getElementById("sahaSurveyProjInp")) document.getElementById("sahaSurveyProjInp").value = "";
                    if (document.getElementById("sahaSurveyPtInp")) document.getElementById("sahaSurveyPtInp").value = "";
                }
                saveStore();
                document.getElementById("sahaKmzModal").hidden = true;
                renderLeftTree();
                if (rt.mode === "admin_home") renderAdminHome();
                refreshMap();
                if (ok && lkSv) notify(`✅ ${pointName} bazaya yazıldı. Növbəti nöqtə üçün Avicom proqramına qayıdın`, "success"); else
                notify(ok ? `✅ Nöqtə təyini bazaya yazıldı: ${pointName}` : `⏳ Nöqtə təyini növbəyə saxlandı${errMsg ? " (" + errMsg + ")" : ""}`, ok ? "success" : "warning");
            };
        }, { wide: true });
    }

    function flyToSurvey(sv) {
        if (!sv || !window.map) return;
        const b = new maplibregl.LngLatBounds();
        let hasPts = false;
        (sv.items || []).forEach(it => {
            if (!it || !Array.isArray(it.coords)) return;
            if (it.type === "point" && it.coords.length === 2) { b.extend(it.coords); hasPts = true; }
            else if (Array.isArray(it.coords[0])) { it.coords.forEach(c => { if (Array.isArray(c) && c.length >= 2) { b.extend(c); hasPts = true; } }); }
        });
        if (hasPts && !b.isEmpty()) {
            window.map.fitBounds(b, { padding: 75, maxZoom: 17.8, duration: 700 });
        } else if (Number.isFinite(Number(sv.lat)) && Number.isFinite(Number(sv.lng))) {
            window.map.flyTo({ center: [Number(sv.lng), Number(sv.lat)], zoom: 17.5, duration: 700 });
        }
    }

    function renderRefSurveyCard() {
        const card = document.getElementById("sahaRefSurveyCard");
        if (!card) return;
        if (!rt.activeRefSurveyId || rt.mode !== "field" || rt.sahaSubmode !== "exec" || !rbac().can("viewSurvey")) {
            card.hidden = true;
            card.innerHTML = "";
            return;
        }
        const sv = (store.surveys || []).find(s => s.id === rt.activeRefSurveyId);
        if (!sv) { card.hidden = true; return; }
        const matsArr = summarizeSurveyItems(sv.items);
        const matsInline = matsArr.map(([k, v]) => `${k}: ${v.val} ${v.unit}`).join(" · ");
        const matsChips = matsArr.map(([k, v]) => `<span class="ah-chip">${esc(k)}: <b>${v.val} ${v.unit}</b></span>`).join("");
        const pStrip = renderPhotoStrip(sv.photo_urls);
        card.innerHTML = `
            <div class="saha-ref-strip">
                <div class="saha-ref-strip-txt" title="${esc(sv.point_name)}">
                    <strong>👁️ İlkin Sxem:</strong> ${esc(sv.point_name)}${matsInline ? ` · <span style="color:#94a3b8">${esc(matsInline)}</span>` : ""}
                </div>
                <button class="saha-node-kmz" id="sahaRefGoBtn" style="border-color:rgba(34,211,238,0.5);color:#67e8f9" title="Xəritədə sxemin yerinə get"><i class="fa-solid fa-location-dot"></i></button>
                <button class="saha-node-kmz" id="sahaRefMoreBtn" style="border-color:rgba(148,163,184,0.35);color:#e2e8f0">Detal ▾</button>
                <button class="saha-node-kmz" id="sahaHideRefSvBtn" style="border-color:rgba(248,113,113,0.5);color:#fca5a5" title="İlkin sxemi gizlət">✕</button>
            </div>
            <div class="saha-ref-detail" id="sahaRefDetailBox" hidden>
                <div><b>Layihə:</b> ${esc(sv.project_title)} · <b>Nöqtə:</b> ${esc(sv.point_name)}</div>
                <div style="margin-top:3px"><b>Optik mənbə:</b> ${esc(sv.optic_source || "—")} · <b>Elektrik:</b> ${esc(sv.electric_source || "—")}</div>
                ${matsChips ? `<div class="ah-chips" style="margin-top:5px">${matsChips}</div>` : ""}
                ${sv.note ? `<div style="margin-top:4px;color:#cbd5e1"><b>Qeyd:</b> ${esc(sv.note)}</div>` : ""}
                <small style="display:block;margin-top:4px;color:#94a3b8">👤 ${esc(sv.created_by_name || sv.created_by || "Mühəndis")} · 🕒 ${fmtTs(sv.created_at)}</small>
                ${pStrip}
            </div>`;
        card.hidden = false;
        bindPhotoClicks(card);
        card.querySelector("#sahaRefGoBtn").onclick = () => flyToSurvey(sv);
        card.querySelector("#sahaRefMoreBtn").onclick = () => {
            const box = card.querySelector("#sahaRefDetailBox");
            const btn = card.querySelector("#sahaRefMoreBtn");
            if (box) {
                box.hidden = !box.hidden;
                if (btn) btn.textContent = box.hidden ? "Detal ▾" : "Yığ ▴";
            }
        };
        card.querySelector("#sahaHideRefSvBtn").onclick = () => {
            rt.activeRefSurveyId = null;
            renderRefSurveyCard();
            refreshMap();
        };
    }

    function openFieldSurveyPickerModal() {
        if (!rbac().can("viewSurvey")) return;
        const surveys = store.surveys || [];
        const byProj = new Map();
        surveys.forEach(sv => {
            const pName = sv.project_title || "Ümumi";
            if (!byProj.has(pName)) byProj.set(pName, []);
            byProj.get(pName).push(sv);
        });
        openModal(`📁 Nöqtə Təyini — İcra Xəritəsində Bax (${surveys.length})`, `
            <div style="font-size:11.5px;color:#94a3b8;margin-bottom:4px">
                Seçdiyiniz ilkin sxem birbaşa <b>İcra</b> xəritəsində yarı-şəffaf <b>Yalnız Baxış</b> qatı kimi açılacaq — üzərində rahatlıqla İcra işinizi çəkə bilərsiniz.
            </div>
            ${rt.activeRefSurveyId ? `<button class="saha-foot-btn warn-btn" id="fpHideRefNow" style="width:100%;margin-bottom:4px"><i class="fa-solid fa-eye-slash"></i> Hazırkı ilkin sxemi gizlət</button>` : ""}
            <div style="display:flex;flex-direction:column;gap:8px;max-height:54vh;overflow-y:auto">
                ${surveys.length ? Array.from(byProj.entries()).map(([pName, list]) => `
                    <div style="border:1px solid rgba(34,211,238,0.28);border-radius:8px;padding:7px 9px;background:rgba(8,25,42,0.55)">
                        <div style="font-weight:700;color:#67e8f9;font-size:12px;margin-bottom:5px">📁 ${esc(pName)} (${list.length})</div>
                        ${list.map(sv => {
                            const mats = summarizeSurveyItems(sv.items).map(([k, v]) => `${k}: ${v.val} ${v.unit}`).join(" · ") || "—";
                            const isAct = rt.activeRefSurveyId === sv.id;
                            return `<div style="padding:6px 7px;margin-top:4px;border-radius:7px;background:rgba(15,23,42,0.75);border:1px solid ${isAct ? "#22d3ee" : "rgba(255,255,255,0.1)"}">
                                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                                    <b style="font-size:12px;color:#fff">📍 ${esc(sv.point_name)}</b>
                                    <button class="saha-node-kmz" data-fp-show="${sv.id}" style="color:#22d3ee;border-color:#22d3ee">${isAct ? "Aktiv ✓" : "👁️ İcrada göstər"}</button>
                                </div>
                                <div style="font-size:11px;color:#cbd5e1;margin-top:2px">Optik: ${esc(sv.optic_source || "—")} · Elektrik: ${esc(sv.electric_source || "—")}</div>
                                <div style="font-size:10.5px;color:#94a3b8">${esc(mats)}</div>
                            </div>`;
                        }).join("")}
                    </div>`).join("") : `<div style="color:#94a3b8;text-align:center;padding:16px">Bazadan hələ Nöqtə Təyini tapılmadı.</div>`}
            </div>`, body => {
            body.querySelector("#fpHideRefNow")?.addEventListener("click", () => {
                rt.activeRefSurveyId = null;
                document.getElementById("sahaKmzModal").hidden = true;
                renderRefSurveyCard(); refreshMap();
            });
            body.querySelectorAll("[data-fp-show]").forEach(b => b.onclick = () => {
                const sv = surveys.find(s => s.id === b.dataset.fpShow);
                if (!sv) return;
                // İcra rejimində QALARAQ yalnız baxış qatı kimi aç!
                if (surveyOnly()) return notify("Bu rolda yalnız Nöqtə Təyini açıqdır", "info");
                if (rt.sahaSubmode !== "exec") setSahaSubmode("exec");
                rt.activeRefSurveyId = sv.id;
                document.getElementById("sahaKmzModal").hidden = true;
                renderRefSurveyCard();
                refreshMap();
                flyToSurvey(sv);
                notify(`İlkin sxem İcra xəritəsində açıldı (Yalnız Baxış): ${sv.point_name}`, "info");
            });
        });
    }

    async function checkSurveyPromptForPoint(sub) {
        if (!sub || rt.mode !== "field" || rt.sahaSubmode !== "exec" || !rbac().can("viewSurvey")) return;
        if (!(store.surveys || []).length && navigator.onLine) {
            await pullSupabaseFieldData();
        }
        const surveys = store.surveys || [];
        if (!surveys.length) return;
        const norm = s => String(s || "").toLowerCase().replace(/[^a-z0-9əöüğçşı]/gi, "");
        const subKey = norm(sub.label);
        const subTsTokens = String(sub.label || "").toLowerCase().match(/\d+\s*t[sş][\-\s]*\d+|t[sş][\-\s]*\d+/gi) || [];

        const match = surveys.find(sv => {
            if (!sv) return false;
            const ptKey = norm(sv.point_name);
            if (subKey && ptKey && (ptKey === subKey || ptKey.includes(subKey) || subKey.includes(ptKey))) return true;
            if (subTsTokens.length) {
                const ptNormTs = String(sv.point_name || "").toLowerCase().replace(/\s+/g, "");
                if (subTsTokens.some(tk => ptNormTs.includes(tk.replace(/\s+/g, "")))) return true;
            }
            if (Array.isArray(sub.coords) && sub.coords.length === 2) {
                if (Number.isFinite(Number(sv.lat)) && Number.isFinite(Number(sv.lng)) && haversineM(sub.coords, [Number(sv.lng), Number(sv.lat)]) <= 250) return true;
                if (Array.isArray(sv.items) && sv.items.some(it => {
                    const c = it?.type === "point" ? it.coords : (Array.isArray(it?.coords) ? it.coords[0] : null);
                    return Array.isArray(c) && c.length === 2 && haversineM(sub.coords, c) <= 250;
                })) return true;
            }
            return false;
        });
        if (!match) return;
        const promptKey = `${sub.id}_${match.id}`;
        if (rt.dismissedRefKey === promptKey || rt.activeRefSurveyId === match.id) return;

        const mats = summarizeSurveyItems(match.items).map(([k, v]) => `${k}: ${v.val} ${v.unit}`).join(" · ") || "—";
        openModal("📍 İlkin Sxem (Nöqtə Təyini) Tapıldı", `
            <div style="font-size:12.5px;color:#e2e8f0;line-height:1.5">
                Bu nöqtə üçün <b>İlkin Sxem (Nöqtə Təyini)</b> mövcuddur. Baxmaq istəyirsiniz?
                <div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:rgba(8,145,178,0.16);border:1px solid rgba(34,211,238,0.35);font-size:11.5px">
                    <b>${esc(match.project_title)} — ${esc(match.point_name)}</b><br>
                    Optik: ${esc(match.optic_source || "—")} · Elektrik: ${esc(match.electric_source || "—")}<br>
                    Materiallar: ${esc(mats)}
                </div>
            </div>
            <div class="saha-btn-row" style="margin-top:6px">
                <button class="saha-foot-btn" id="refSvNoBtn">Xeyr</button>
                <button class="saha-foot-btn primary" id="refSvYesBtn" style="background:#0891b2;border-color:#22d3ee"><i class="fa-solid fa-eye"></i> Bəli, xəritədə göstər</button>
            </div>`, body => {
            body.querySelector("#refSvNoBtn").onclick = () => {
                rt.dismissedRefKey = promptKey;
                document.getElementById("sahaKmzModal").hidden = true;
            };
            body.querySelector("#refSvYesBtn").onclick = () => {
                rt.activeRefSurveyId = match.id;
                document.getElementById("sahaKmzModal").hidden = true;
                renderRefSurveyCard();
                refreshMap();
                flyToSurvey(match);
                notify("İlkin sxem xəritədə açıldı (Yalnız Baxış)", "info");
            };
        });
    }

    function openFieldMuftaHandoverModal(coords, prj, presetKind = "mufta24", presetOwner = "bcg") {
        const curVal = String(store.config.activePmoProjId || "");
        const pmoProj = getLiveExcelProjects().find(p => String(p.id) === curVal);
        const projTitle = prj?.name || pmoProj?.name || "Ümumi Sahə";
        const projIdStr = pmoProj ? String(pmoProj.id) : (prj ? `custom:${prj.id}` : "general");
        const rayonObj = getRayons(store.config.activePmoProjId).find(r => String(r.id) === String(store.config.activeRayonId));
        const allSubs = getSubPoints(store.config.activePmoProjId, store.config.activeRayonId);
        const activeSub = allSubs.find(s => String(s.id) === String(store.config.activeSubId));
        const subChipsHtml = allSubs.slice(0, 24).map(s => `
            <label style="display:inline-flex;align-items:center;gap:4px;padding:3px 7px;border-radius:6px;background:rgba(30,41,59,0.85);border:1px solid rgba(148,163,184,0.22);font-size:11px;cursor:pointer">
                <input type="checkbox" class="fm-sub-cb" value="${esc(s.label)}" ${activeSub && String(activeSub.id) === String(s.id) ? "checked" : ""}>
                <span>${esc(s.label)}</span>
            </label>`).join("");

        openModal("⏳ Ehtiyat Mufta Yeri (Optikçiyə Göndər)", `
            <div style="font-size:11.5px;color:#fde68a;background:rgba(245,158,11,0.14);border:1px solid rgba(251,191,36,0.4);padding:7px 9px;border-radius:8px">
                <b>Layihə:</b> ${esc(projTitle)} · <b>GPS:</b> ${coords[1].toFixed(6)}, ${coords[0].toFixed(6)}<br>
                <b>İcraçı:</b> ${esc(rbac().getUserName())} · <b>Tarix:</b> ${fmtTs()}
            </div>
            <div class="saha-field"><span>Mufta markası (neçəlik)</span>
                <select class="saha-sel" id="fmKind">
                    <option value="mufta12" ${presetKind === "mufta12" ? "selected" : ""}>FO-12 (12 liflik)</option>
                    <option value="mufta24" ${presetKind === "mufta24" ? "selected" : ""}>FO-24 (24 liflik)</option>
                    <option value="mufta48" ${presetKind === "mufta48" ? "selected" : ""}>FO-48 (48 liflik)</option>
                </select>
            </div>
            <div class="saha-field"><span>Mufta tipi</span>
                <select class="saha-sel" id="fmType">
                    <option value="Birləşdirici">Birləşdirici</option>
                    <option value="Magistral">Magistral</option>
                </select>
            </div>
            ${subChipsHtml ? `<div class="saha-field"><span>Hansı nöqtələr qidalanır (seçin)</span><div style="display:flex;flex-wrap:wrap;gap:4px;max-height:84px;overflow-y:auto">${subChipsHtml}</div></div>` : ""}
            <div class="saha-field"><span>Qidalanan nöqtələr (əllə əlavə)</span><input class="saha-sel" id="fmFedManual" placeholder="Məs. 34TŞ-002, 34TŞ-005"></div>
            ${["admin", "optic"].includes(rbac().getRole()) ? `<div class="saha-field"><span>🧵 Svarka sxemi (istəyə bağlı)</span><div id="fmSpliceHost"></div></div>` : ""}
            <div class="saha-field"><span>Əlavə qeyd</span><input class="saha-sel" id="fmNote" placeholder="Məs. 8m dirəkdə 20m ehtiyat kabel saxlanılıb"></div>
            <button class="saha-foot-btn warn-btn" id="fmSendBtn" style="width:100%"><i class="fa-solid fa-paper-plane"></i> Göndər (Optikçi üçün — Gözləyir)</button>`, body => {
            const fmSpliceHost = body.querySelector("#fmSpliceHost"); // mühəndisdə yoxdur — svarkanı yalnız optikçi yazır
            const fmSplice = !fmSpliceHost ? { setCap() {}, getSplices: () => [] } : mountSpliceEditor(fmSpliceHost, {
                cap: getMuftaCapacity(body.querySelector("#fmKind").value),
                suggest: spliceSuggestFor(prj?.id, allSubs.map(s => s.label))
            });
            body.querySelector("#fmKind").addEventListener("change", e => fmSplice.setCap(getMuftaCapacity(e.target.value)));
            body.querySelector("#fmSendBtn").onclick = async () => {
                if (!assertInsideAzerbaijan("point", coords).ok) return;
                const btn = body.querySelector("#fmSendBtn");
                btn.disabled = true; btn.textContent = "Göndərilir...";
                const kind = body.querySelector("#fmKind").value;
                const mftType = body.querySelector("#fmType").value;
                const picked = Array.from(body.querySelectorAll(".fm-sub-cb:checked")).map(c => c.value);
                const manual = body.querySelector("#fmFedManual").value.trim();
                const fedPoints = [...picked, ...(manual ? [manual] : [])].join(", ");
                const splices = fmSplice.getSplices();
                const rawNote = body.querySelector("#fmNote").value.trim();
                const nowIso = new Date().toISOString();
                const packedNote = packMuftaMeta(rawNote, {
                    mftStatus: "waiting",
                    mftType,
                    fedPoints,
                    splices,
                    placedBy: rbac().getUserName(),
                    placedByEmail: rbac().getUserEmail(),
                    placedAt: nowIso
                });
                const targetPrj = prj || ensureFieldProject(pmoProj?.id || "", projTitle);
                const id = uid("mft");
                const label = nextItemName(targetPrj.id, kind, presetOwner);
                const row = {
                    id, project_id: projIdStr, project_title: projTitle, region: rayonObj?.name || "",
                    tsh_no: activeSub?.label || "", geom_type: "point", kind, owner: presetOwner || "bcg",
                    subfolder: "mufta", label, coords, length_m: 0, handed_to: "", note: packedNote, photo_urls: [],
                    source_role: "field", work_date: nowIso.slice(0, 10),
                    work_state: "partial", approval_status: "map_ok",
                    created_by: rbac().getUserEmail(), created_by_name: rbac().getUserName()
                };
                const db = getDbApi();
                let ok = false;
                if (db && navigator.onLine) {
                    try {
                        await db.upsertFieldInventory([row]);
                        ok = true;
                        db.triggerWebPush?.({
                            kind: "pending",
                            title: `⏳ Yeni Mufta Yeri · ${projTitle}`,
                            body: `${rbac().getUserName()}: ${label} (${mftType})${fedPoints ? " · " + fedPoints : ""}`,
                            url: focusUrl("./?homeTab=projects", coords, label),
                            roles: ["admin", "optic"]
                        });
                    } catch (e) { console.error("Waiting mufta DB err:", e); }
                }
                if (!ok) queueOfflineOp({ kind: "inventory", rows: [row] });
                store.items.push({
                    id, projectId: targetPrj.id, type: "point", objType: kind, owner: presetOwner || "bcg",
                    name: label, pointLabel: activeSub?.label || "",
                    coords, visible: true, verified: true, approvalStatus: "map_ok", sourceRole: "field",
                    workState: "partial", handedTo: "", note: packedNote, photoUrls: [],
                    createdBy: rbac().getUserEmail(), createdByName: rbac().getUserName(), createdAt: nowIso, fromDb: ok
                });
                saveStore(); renderLeftTree(); refreshMap();
                document.getElementById("sahaKmzModal").hidden = true;
                notify(ok ? `⏳ Mufta yeri optikçilərə göndərildi (${label})` : `⏳ Oflayn növbəyə saxlandı (${label})`, "success");
            };
        });
    }

    function openOpticMuftaModal(pinnedCoords = null, presetKind = "mufta24", presetOwner = "bcg") {
        if (!rbac().can("opticActions")) return notify("Yalnız Optikçi / Admin mufta göndərə bilər", "warning");
        if (!window.map && !pinnedCoords) return;
        const coords = Array.isArray(pinnedCoords) ? pinnedCoords : [Number(window.map.getCenter().lng.toFixed(6)), Number(window.map.getCenter().lat.toFixed(6))];
        const isOpticRole = rbac().getRole() === "optic";
        const curVal = isOpticRole ? "" : String(store.config.activePmoProjId || "");
        const pmoProj = isOpticRole ? null : getLiveExcelProjects().find(p => String(p.id) === curVal);
        const custProj = (!isOpticRole && curVal.startsWith("custom:")) ? store.projects.find(p => p.id === curVal.slice(7)) : null;
        const projTitle = isOpticRole ? "Optik Muftalar" : (pmoProj?.name || custProj?.name || "Ümumi Sahə");
        const projIdStr = isOpticRole ? "optic_mufta" : (pmoProj ? String(pmoProj.id) : (custProj ? `custom:${custProj.id}` : "general"));
        const rayonObj = isOpticRole ? null : getRayons(store.config.activePmoProjId).find(r => String(r.id) === String(store.config.activeRayonId));
        const sub = isOpticRole ? null : getSubPoints(store.config.activePmoProjId, store.config.activeRayonId).find(s => String(s.id) === String(store.config.activeSubId));

        openModal("🔧 Optikçi — Mufta Göndər (Dəqiq Pin Konumu)", `
            <div style="font-size:12px;color:#cbd5e1">${isOpticRole ? "" : `<b>Layihə:</b> ${esc(projTitle)} · `}<b>Koordinat:</b> ${coords[1].toFixed(6)}, ${coords[0].toFixed(6)}</div>
            <div class="saha-field"><span>Mufta növü</span>
                <select class="saha-sel" id="omKind">
                    <option value="mufta12" ${presetKind === "mufta12" ? "selected" : ""}>Mufta 12</option>
                    <option value="mufta24" ${presetKind === "mufta24" ? "selected" : ""}>Mufta 24</option>
                    <option value="mufta48" ${presetKind === "mufta48" ? "selected" : ""}>Mufta 48</option>
                </select>
            </div>
            <div class="saha-field"><span>Şəbəkə / Mülkiyyət</span>
                <select class="saha-sel" id="omOwner">
                    <option value="bcg" ${presetOwner !== "other" ? "selected" : ""}>□ BCG</option>
                    <option value="other" ${presetOwner === "other" ? "selected" : ""}>■ AZRC</option>
                </select>
            </div>
            <div class="saha-field"><span>Kimə təhvil verildi</span><input class="saha-sel" id="omHanded" placeholder="Məs. Əli / Briqada 2"></div>
            <div class="saha-field"><span>🧵 Svarka sxemi (istəyə bağlı)</span><div id="omSpliceHost"></div></div>
            <div class="saha-field"><span>Foto əlavə et</span><input type="file" id="omPhoto" accept="image/*" multiple style="font-size:11.5px;color:#cbd5e1"></div>
            <div class="saha-field"><span>Qeyd</span><input class="saha-sel" id="omNote" placeholder="Əlavə qaynaq qeydi"></div>
            <button class="saha-foot-btn primary" id="omSendBtn" style="width:100%"><i class="fa-solid fa-check"></i> HOME-a Göndər (Təsdiqsiz)</button>`, body => {
            const omSplice = mountSpliceEditor(body.querySelector("#omSpliceHost"), {
                cap: getMuftaCapacity(body.querySelector("#omKind").value),
                suggest: spliceSuggestFor(null, sub ? [sub.label] : [])
            });
            body.querySelector("#omKind").addEventListener("change", e => omSplice.setCap(getMuftaCapacity(e.target.value)));
            body.querySelector("#omSendBtn").onclick = async () => {
                if (!assertInsideAzerbaijan("point", coords).ok) return;
                const btn = body.querySelector("#omSendBtn");
                btn.disabled = true; btn.textContent = "Yazılır...";
                const kind = body.querySelector("#omKind").value;
                const owner = body.querySelector("#omOwner").value;
                const handedTo = body.querySelector("#omHanded").value.trim();
                const splices = omSplice.getSplices();
                const rawNote = body.querySelector("#omNote").value.trim();
                const nowIso = new Date().toISOString();
                const note = packMuftaMeta(rawNote, {
                    mftStatus: "done",
                    completedBy: rbac().getUserName(),
                    completedByEmail: rbac().getUserEmail(),
                    completedAt: nowIso,
                    splices
                });
                const photoUrls = await uploadPhotosList(body.querySelector("#omPhoto").files, "optic-mufta");
                const prj = ensureFieldProject(pmoProj?.id || "", projTitle);
                const id = uid("opt");
                const label = nextItemName(prj.id, kind, owner);
                const subFld = owner === "other" ? "Mövcud mufta" : "mufta";
                const row = {
                    id, project_id: projIdStr, project_title: projTitle, region: rayonObj?.name || "",
                    tsh_no: sub?.label || "", geom_type: "point", kind, owner, subfolder: subFld, label,
                    coords, length_m: 0, handed_to: handedTo, note, photo_urls: photoUrls,
                    source_role: "optic", work_date: new Date().toISOString().slice(0, 10),
                    work_state: "done", approval_status: "map_ok",
                    created_by: rbac().getUserEmail(), created_by_name: rbac().getUserName()
                };
                const db = getDbApi();
                let ok = false, errMsg = "";
                if (db && navigator.onLine) {
                    try { await db.upsertFieldInventory([row]); ok = true; }
                    catch (e) { errMsg = e?.message || ""; console.error("Optic mufta DB xətası:", e); }
                }
                if (!ok) queueOfflineOp({ kind: "inventory", rows: [row] });
                store.items.push({
                    id, projectId: prj.id, type: "point", objType: kind, owner, name: label, pointLabel: sub?.label || "",
                    coords, visible: true, verified: true, approvalStatus: "map_ok", sourceRole: "optic",
                    handedTo, note, photoUrls, createdBy: rbac().getUserEmail(), createdByName: rbac().getUserName(), createdAt: new Date().toISOString(), fromDb: ok
                });
                saveStore(); renderLeftTree(); if (rt.mode === "admin_home") renderAdminHome(); refreshMap();
                document.getElementById("sahaKmzModal").hidden = true;
                notify(ok ? `✅ Mufta birbaşa HOME-a yazıldı (${label})` : `⏳ Bazaya yazıla bilmədi${errMsg ? " (" + errMsg + ")" : ""} — növbəyə saxlandı`, ok ? "success" : "warning");
            };
        });
    }

    function openOpticFaultModal(pinnedCoords = null, routeCoords = null) {
        if (!rbac().can("opticActions")) return notify("Yalnız Optikçi / Admin qəza bildirə bilər", "warning");
        if (!window.map && !pinnedCoords) return;
        const coords = Array.isArray(pinnedCoords) ? pinnedCoords : [Number(window.map.getCenter().lng.toFixed(6)), Number(window.map.getCenter().lat.toFixed(6))];
        const hasLine = Array.isArray(routeCoords) && routeCoords.length >= 2;
        const lineLenM = hasLine ? Math.round(lineMeters(routeCoords)) : 0;
        const curVal = String(store.config.activePmoProjId || "");
        const sub = getSubPoints(store.config.activePmoProjId, store.config.activeRayonId).find(s => String(s.id) === String(store.config.activeSubId));

        openModal(hasLine ? `🚨 Qəza + Kabel Trayektoriyası (${lineLenM} m)` : "🚨 Qəza Bildir (Qırılma Yeri)", `
            <div style="font-size:12px;color:#fca5a5">
                <b>📍 Qırılma yeri:</b> ${coords[1].toFixed(6)}, ${coords[0].toFixed(6)}
                ${hasLine ? `<br><b style="color:#fbbf24">📏 Kabel trayektoriyası: ${lineLenM} m (${routeCoords.length} nöqtə)</b>` : ""}
            </div>
            <button class="saha-foot-btn" id="ofDrawLineBtn" type="button" style="width:100%;border-color:rgba(251,191,36,0.55);color:#fde68a">
                <i class="fa-solid fa-bezier-curve"></i> ${hasLine ? "Kabel trayektoriyasını yenidən çək" : "+ Kabel trayektoriyası (xətt) də çək (istəyə bağlı)"}
            </button>
            <div class="saha-field"><span>TŞ nömrəsi / Ünvan</span><input class="saha-sel" id="ofTsh" value="${esc(sub?.label || "")}" placeholder="TŞ və ya küçə adı"></div>
            <div class="saha-field"><span>Lazım olan material</span><input class="saha-sel" id="ofMat" placeholder="Məs. Mufta 24, 50m FO24"></div>
            <div class="saha-field"><span>Qəza fotosu</span><input type="file" id="ofPhoto" accept="image/*" multiple style="font-size:11.5px;color:#cbd5e1"></div>
            <div class="saha-field"><span>Qeyd</span><input class="saha-sel" id="ofNote" placeholder="Qırılma səbəbi / qısa izah"></div>
            <div id="ofConfirmWarn" hidden style="font-size:11.5px;color:#fde68a;background:rgba(180,83,9,0.28);border:1px solid rgba(251,191,36,0.6);border-radius:8px;padding:7px 9px;font-weight:700">
                ⚠️ Diqqət! Bu MUFTA deyil, <u>QƏZA</u> bildirişidir — ofisə səsli siqnal gedəcək. Əminsinizsə düyməyə yenidən toxunun!
            </div>
            <button class="saha-foot-btn danger-btn" id="ofSubmitBtn" style="width:100%"><i class="fa-solid fa-triangle-exclamation"></i> Qəzanı Bildir</button>`, body => {
            body.querySelector("#ofDrawLineBtn").onclick = () => {
                rt.pendingFaultBreakPt = coords.slice();
                document.getElementById("sahaKmzModal").hidden = true;
                enterPlacement("optic_fault");
                rt.draftPts = [coords.slice()];
                updatePlacementUI(); updateReticleCoords(); refreshMap();
                notify("Kabelin gedəcəyi xətti + ilə (və ya xəritəyə toxunaraq) çəkib OK basın", "info");
            };
            let faultConfirmStep = 0;
            body.querySelector("#ofSubmitBtn").onclick = async () => {
                const btn = body.querySelector("#ofSubmitBtn");
                const warnBox = body.querySelector("#ofConfirmWarn");
                if (faultConfirmStep === 0) {
                    faultConfirmStep = 1;
                    if (warnBox) warnBox.hidden = false;
                    btn.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> 🚨 BƏLİ, QƏZANI GÖNDƏR (2/2)`;
                    return;
                }
                if (!confirm("Son təsdiq: Mufta əvəzinə QƏZA bildirişi göndərmək istədiyinizə əminsiniz?")) return;
                if (!assertInsideAzerbaijan("point", coords).ok) return;
                if (Array.isArray(routeCoords) && routeCoords.length >= 2 && !assertInsideAzerbaijan("line", routeCoords).ok) return;
                btn.disabled = true; btn.textContent = "Göndərilir...";
                const photos = await uploadPhotosList(body.querySelector("#ofPhoto").files, "faults-before");
                const payload = {
                    id: uid("flt"),
                    project_id: curVal || "general",
                    tsh_no: body.querySelector("#ofTsh").value.trim(),
                    lat: coords[1],
                    lng: coords[0],
                    needed_material: body.querySelector("#ofMat").value.trim(),
                    note: packFaultNote(body.querySelector("#ofNote").value.trim(), routeCoords),
                    before_photos: photos,
                    status: "active",
                    reported_by: rbac().getUserEmail(),
                    reported_by_name: rbac().getUserName(),
                    reported_at: new Date().toISOString()
                };
                const db = getDbApi();
                let ok = false, errMsg = "";
                if (db && navigator.onLine) {
                    try {
                        await db.insertOpticFault(payload);
                        ok = true;
                        db.triggerWebPush?.({
                            kind: "fault",
                            title: `🚨 YENİ QƏZA · ${payload.tsh_no || "Ünvan"}`,
                            body: `${payload.reported_by_name || "Optikçi"}: ${payload.needed_material || "Material qeyd olunmayıb"}`,
                            url: focusUrl("./?homeTab=daily", [payload.lng, payload.lat], payload.tsh_no || "Qəza"),
                            roles: ["admin", "pmo", "view"]
                        });
                    }
                    catch (e) { errMsg = e?.message || ""; console.error("Optic fault DB xətası:", e); }
                }
                if (!ok) queueOfflineOp({ kind: "fault_new", payload });
                store.faults = store.faults || [];
                store.faults.unshift(payload);
                store.opticFaultArchive = store.opticFaultArchive || [];
                store.opticFaultArchive.unshift(payload);
                saveStore(); renderLeftTree(); if (rt.mode === "admin_home") renderAdminHome(); refreshMap();
                document.getElementById("sahaKmzModal").hidden = true;
                notify(ok ? "🚨 Qəza HOME-a göndərildi və Arxivə köçürüldü!" : `⏳ Qəza növbəyə saxlandı${errMsg ? " (" + errMsg + ")" : ""}`, "warning");
            };
        });
    }

    /* v191: QƏZA — briqada üçün HAZIR MƏTN (kopyala / paylaş): yer, rayon, RM, koordinat + xəritə linki, material, foto, vaxt */
    async function lookupRayon(lat, lng) {
        const key = `${Number(lat).toFixed(4)},${Number(lng).toFixed(4)}`;
        let cache = {};
        try { cache = JSON.parse(localStorage.getItem("bcg_rayon_cache") || "{}"); } catch (_) {}
        if (cache[key]) return cache[key];
        try {
            const ctl = new AbortController();
            const t = setTimeout(() => ctl.abort(), 4500);
            const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=12&accept-language=az&lat=${lat}&lon=${lng}`, { signal: ctl.signal });
            clearTimeout(t);
            const j = await r.json();
            const a = j?.address || {};
            const rayon = a.county || a.state_district || a.municipality || a.city || a.town || a.state || "";
            const place = a.village || a.town || a.city || a.suburb || a.hamlet || "";
            const val = [rayon, place && place !== rayon ? place : ""].filter(Boolean).join(", ");
            if (val) { cache[key] = val; try { localStorage.setItem("bcg_rayon_cache", JSON.stringify(cache)); } catch (_) {} }
            return val;
        } catch (_) { return ""; }
    }
    async function buildFaultBrief(flt) {
        const lat = Number(flt.lat), lng = Number(flt.lng);
        const has = Number.isFinite(lat) && Number.isFinite(lng);
        const rm = has ? (window.BCG_AZ_BORDER?.findRm?.(lng, lat) || "") : "";
        const rayon = has ? await lookupRayon(lat, lng) : "";
        const { text: note, route } = unpackFaultNote(flt.note);
        const stg = getFaultStage(flt);
        const prjName = (() => {
            const id = String(flt.project_id || "");
            return getLiveExcelProjects().find(p => String(p.id) === id)?.name || store.projects.find(p => p.id === id || String(p.pmoId) === id)?.name || "";
        })();
        const media = normalizePhotoUrls(flt.before_photos);
        const links = media.filter(u => /^https?:/i.test(u));
        const local = media.length - links.length;
        const lines = [
            `🚨 QƏZA${flt.tsh_no ? " — " + flt.tsh_no : ""}`,
            `Mərhələ: ${stg === "fo_pulled" ? "🟠 FO çəkilib — mufta vurulmalıdır" : stg === "resolved" ? "🟢 Bərpa olunub" : "🔴 FO çəkilməlidir"}`,
            prjName ? `📁 Layihə: ${prjName}` : "",
            (rayon || rm) ? `🗺️ Rayon: ${rayon || "—"}${rm ? ` (${rm})` : ""}` : "",
            has ? `📍 Koordinat: ${lat.toFixed(6)}, ${lng.toFixed(6)}` : "",
            has ? `🔗 Xəritə: https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}` : "",
            `🧰 Lazım olan material: ${flt.needed_material || "—"}`,
            route ? `📏 Kabel trayektoriyası: ${Math.round(lineMeters(route))} m` : "",
            note ? `📝 Qeyd: ${note}` : "",
            `🕒 Vaxt: ${fmtTs(flt.reported_at)}`,
            `👤 Bildirən: ${flt.reported_by_name || flt.reported_by || "—"}`,
            links.length ? `📷 Foto / video:\n${links.map((u, i) => `  ${i + 1}) ${u}`).join("\n")}` : "",
            local ? `📷 ${local} foto saytda (bcg-gis.github.io)` : ""
        ];
        return lines.filter(Boolean).join("\n");
    }
    async function copyText(txt) {
        try { await navigator.clipboard.writeText(txt); return true; } catch (_) {}
        try {
            const ta = document.createElement("textarea");
            ta.value = txt; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
            document.body.appendChild(ta); ta.select(); const ok = document.execCommand("copy"); ta.remove(); return ok;
        } catch (_) { return false; }
    }
    function bindFaultBrief(body, flt) {
        const pre = body.querySelector("#frBriefTxt");
        if (!pre) return;
        let txt = "";
        buildFaultBrief(flt).then(t => { txt = t; pre.textContent = t; });
        body.querySelector("#frBriefCopy")?.addEventListener("click", async () => {
            if (!txt) txt = await buildFaultBrief(flt);
            notify(await copyText(txt) ? "📋 Qəza məlumatı kopyalandı — WhatsApp / Telegram-a yapışdırın" : "Kopyalamaq alınmadı — mətni əllə seçin", "success");
        });
        body.querySelector("#frBriefShare")?.addEventListener("click", async () => {
            if (!txt) txt = await buildFaultBrief(flt);
            try { await navigator.share({ title: `Qəza ${flt.tsh_no || ""}`.trim(), text: txt }); } catch (_) {}
        });
    }
    function faultBriefHtml() {
        return `<div class="flt-brief">
            <div style="display:flex;gap:6px">
                <button class="saha-foot-btn primary" id="frBriefCopy" style="flex:1;height:40px"><i class="fa-regular fa-copy"></i> 📋 Briqada üçün kopyala</button>
                ${navigator.share ? `<button class="saha-foot-btn" id="frBriefShare" style="flex:0 0 auto;height:40px" title="WhatsApp / Telegram ilə göndər"><i class="fa-solid fa-share-nodes"></i></button>` : ""}
            </div>
            <details style="margin-top:5px"><summary style="cursor:pointer;font-size:11.5px;color:#94a3b8">Mətnə bax</summary><pre id="frBriefTxt" class="flt-brief-pre">Hazırlanır…</pre></details>
        </div>`;
    }
    function openFaultDetailModal(faultId) {
        const flt = (store.faults || []).find(f => f.id === faultId);
        if (!flt) return;
        const r = rbac().getRole();
        const stg = getFaultStage(flt);
        const isFoPulled = stg === "fo_pulled";
        const canMarkFo = !isFoPulled && (r === "admin" || r === "pmo" || r === "field");
        const canResolve = r === "optic" || r === "admin";
        const beforeStrip = renderPhotoStrip(flt.before_photos);
        const { text: cleanNote, route: fRoute } = unpackFaultNote(flt.note);
        const { text: foNoteTxt, stageMeta } = unpackFaultStage(flt.resolve_note);
        const gmapsUrl = `https://www.google.com/maps?q=${Number(flt.lat).toFixed(6)},${Number(flt.lng).toFixed(6)}`;

        openModal(`${isFoPulled ? "🟠 FO Çəkildi — Mufta Gözləyir" : "🔴 Aktiv Qəza (FO Gözləyir)"}${flt.tsh_no ? " · " + flt.tsh_no : ""}`, `
            <div style="font-size:12px;color:#e2e8f0;line-height:1.55">
                <div style="margin-bottom:5px;padding:5px 8px;border-radius:7px;background:${isFoPulled ? "rgba(245,158,11,0.18)" : "rgba(239,68,68,0.18)"};border:1px solid ${isFoPulled ? "rgba(251,191,36,0.5)" : "rgba(248,113,113,0.5)"};font-weight:700;color:${isFoPulled ? "#fde68a" : "#fca5a5"}">
                    ${isFoPulled ? "🟠 Mərhələ 2: FO çəkildi — Optikçinin mufta vurması gözlənilir" : "🔴 Mərhələ 1: Qəza bildirilib — Briqadanın FO çəkməsi gözlənilir"}
                </div>
                <b>Bildirən:</b> ${esc(flt.reported_by_name || flt.reported_by || "—")} · <small style="color:#94a3b8">${fmtTs(flt.reported_at)}</small><br>
                <b>Lazım olan material:</b> ${esc(flt.needed_material || "—")}<br>
                <b>Qeyd:</b> ${esc(cleanNote || "—")}<br>
                ${fRoute ? `<b style="color:#fbbf24">📏 Kabel trayektoriyası: ${Math.round(lineMeters(fRoute))} m</b><br>` : ""}
                ${isFoPulled ? `<div style="margin-top:4px;color:#fde68a"><b>FO çəkən:</b> ${esc(stageMeta.foBy || "İcraçı")} · ${fmtTs(stageMeta.foAt)}${foNoteTxt ? `<br><b>FO qeydi:</b> ${esc(foNoteTxt)}` : ""}</div>` : ""}
                ${beforeStrip ? `<b>Qəza fotoları:</b>${beforeStrip}` : ""}
            </div>
            ${faultBriefHtml()}
            <a class="saha-foot-btn" href="${gmapsUrl}" target="_blank" rel="noopener" style="width:100%;text-decoration:none"><i class="fa-solid fa-diamond-turn-right" style="color:#38bdf8"></i> Google Maps-də yol göstər</a>
            ${canMarkFo ? `
                <hr style="border-color:rgba(255,255,255,0.12);margin:4px 0">
                <div class="saha-field"><span>FO çəkilişi qeydi (istəyə bağlı)</span><input class="saha-sel" id="frFoNote" placeholder="Məs. 40m FO24 çəkildi, muftaya hazırdır"></div>
                <button class="saha-foot-btn warn-btn" id="frFoPulledBtn" style="width:100%;height:40px"><i class="fa-solid fa-bolt"></i> 🟠 FO çəkildi — Optikçiyə bildir</button>
            ` : ""}
            ${canResolve ? `
                <hr style="border-color:rgba(255,255,255,0.12);margin:4px 0">
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
                    <div class="saha-field"><span>Mufta markası</span>
                        <select class="saha-sel" id="frMuftaKind">
                            <option value="mufta12">FO-12</option>
                            <option value="mufta24" selected>FO-24</option>
                            <option value="mufta48">FO-48</option>
                        </select>
                    </div>
                    <div class="saha-field"><span>Şəbəkə</span>
                        <select class="saha-sel" id="frMuftaOwner">
                            <option value="bcg" selected>□ BCG</option>
                            <option value="other">■ AZRC</option>
                        </select>
                    </div>
                </div>
                <label style="display:flex;align-items:center;gap:6px;font-size:11.5px;color:#86efac;cursor:pointer">
                    <input type="checkbox" id="frAddToMufta" checked>
                    <span>Bu nöqtəni avtomatik "✅ İcra olunan muftalar" bölməsinə də əlavə et</span>
                </label>
                <div class="saha-field"><span>İstifadə olunan material / Təhvil</span><input class="saha-sel" id="frMat" placeholder="Məs. Mufta 24, 30m kabel"></div>
                <div class="saha-field"><span>Bərpa fotosu</span><input type="file" id="frPhoto" accept="image/*" multiple style="font-size:11.5px;color:#cbd5e1"></div>
                <div class="saha-field"><span>Bərpa qeydi</span><input class="saha-sel" id="frNote" placeholder="Mufta vuruldu, xətt bərpa olundu"></div>
                <button class="saha-foot-btn primary" id="frResolveBtn" style="width:100%;height:40px"><i class="fa-solid fa-check-double"></i> 🟢 ✓ Hazırdır (Mufta vuruldu)</button>
            ` : ""}
            ${(rbac().can("verifyMap") || (!isFoPulled && String(flt.reported_by || "").toLowerCase() === String(rbac().getUserEmail() || "").toLowerCase())) ? `
                <button class="saha-foot-btn danger-btn" id="frDeleteFaultBtn" style="width:100%;margin-top:4px"><i class="fa-solid fa-trash"></i> Qəzanı Sil (Səhvən göndərilib)</button>
            ` : ""}`, body => {
            bindPhotoClicks(body);
            bindFaultBrief(body, flt);
            body.querySelector("#frDeleteFaultBtn")?.addEventListener("click", async () => {
                if (!confirm(`"${flt.tsh_no || "Qəza"}" bildirişi tam silinsin?`)) return;
                const db = getDbApi();
                if (db && navigator.onLine && db.deleteOpticFault) {
                    try { await db.deleteOpticFault(flt.id); } catch (_) {}
                }
                store.faults = (store.faults || []).filter(x => x && x.id !== flt.id);
                store.opticFaultArchive = (store.opticFaultArchive || []).filter(x => x && x.id !== flt.id);
                saveStore(); renderLeftTree(); if (rt.mode === "admin_home") renderAdminHome(); refreshMap();
                document.getElementById("sahaKmzModal").hidden = true;
                notify("🗑️ Qəza bildirişi silindi", "info");
            });
            // MƏRHƏLƏ 2: 🔴 Qəza → 🟠 FO çəkildi (Optikçiyə bildiriş gedir!)
            body.querySelector("#frFoPulledBtn")?.addEventListener("click", async () => {
                const btn = body.querySelector("#frFoPulledBtn");
                btn.disabled = true; btn.textContent = "Göndərilir...";
                const foNote = body.querySelector("#frFoNote").value.trim();
                const packed = packFaultStage(foNote, {
                    stage: "fo_pulled",
                    foBy: rbac().getUserName(),
                    foAt: new Date().toISOString()
                });
                const patch = { resolve_note: packed };
                const db = getDbApi();
                let ok = false;
                if (db && navigator.onLine && db.updateOpticFault) {
                    try {
                        await db.updateOpticFault(flt.id, patch);
                        ok = true;
                        db.triggerWebPush?.({
                            kind: "fault",
                            title: `🟠 FO ÇƏKİLDİ · ${flt.tsh_no || "Qəza"}`,
                            body: `${rbac().getUserName()}: Optik kabel çəkildi, mufta vurulmağa hazırdır — iş səndədir!`,
                            url: focusUrl("./?", [flt.lng, flt.lat], flt.tsh_no || "Qəza"),
                            roles: ["optic"]
                        });
                    } catch (_) {}
                }
                if (!ok) queueOfflineOp({ kind: "fault_update", id: flt.id, patch });
                flt.resolve_note = packed;
                const archHit = (store.opticFaultArchive || []).find(f => f && f.id === flt.id);
                if (archHit) archHit.resolve_note = packed;
                saveStore(); renderLeftTree(); if (rt.mode === "admin_home") renderAdminHome(); refreshMap();
                document.getElementById("sahaKmzModal").hidden = true;
                notify("🟠 Status Narıncı (FO çəkildi) oldu və optikçiyə bildirildi!", "success");
            });

            // MƏRHƏLƏ 3: 🟠 FO çəkildi → 🟢 Hazırdır (Qəza Arxivi + Avtomatik İcra olunan Mufta!)
            body.querySelector("#frResolveBtn")?.addEventListener("click", async () => {
                const btn = body.querySelector("#frResolveBtn");
                btn.disabled = true; btn.textContent = "Yenilənir...";
                const afterPhotos = await uploadPhotosList(body.querySelector("#frPhoto").files, "faults-after");
                const matTxt = body.querySelector("#frMat").value.trim();
                const resNote = body.querySelector("#frNote").value.trim();
                const addToMufta = body.querySelector("#frAddToMufta")?.checked;
                const mKind = body.querySelector("#frMuftaKind")?.value || "mufta24";
                const mOwner = body.querySelector("#frMuftaOwner")?.value || "bcg";
                const patch = {
                    resolved_by: rbac().getUserEmail(),
                    resolved_by_name: rbac().getUserName(),
                    used_material: matTxt,
                    resolve_note: packFaultStage(resNote || foNoteTxt, { ...stageMeta, stage: "resolved" }),
                    after_photos: afterPhotos
                };
                const db = getDbApi();
                let ok = false;
                if (db && navigator.onLine) {
                    try { await db.resolveOpticFault(flt.id, patch); ok = true; } catch (_) {}
                }
                if (!ok) queueOfflineOp({ kind: "fault_resolve", id: flt.id, patch });

                // İstəyə görə eyni GPS nöqtəsini avtomatik "✅ İcra olunan muftalar" bölməsinə əlavə et!
                if (addToMufta && Number.isFinite(Number(flt.lat)) && Number.isFinite(Number(flt.lng))) {
                    const prj = ensureFieldProject("optic_mufta", "Optik Muftalar");
                    const mid = uid("opt");
                    const mLbl = nextItemName(prj.id, mKind, mOwner);
                    const nowIso = new Date().toISOString();
                    const mNote = packMuftaMeta(resNote || `Qəza bərpası (${flt.tsh_no || "Ünvan"})`, {
                        mftStatus: "done",
                        mftType: "Birləşdirici",
                        fedPoints: flt.tsh_no || "",
                        placedBy: stageMeta.foBy || flt.reported_by_name || "",
                        placedAt: flt.reported_at || nowIso,
                        completedBy: rbac().getUserName(),
                        completedAt: nowIso
                    });
                    const mRow = {
                        id: mid, project_id: "optic_mufta", project_title: "Optik Muftalar", region: "",
                        tsh_no: flt.tsh_no || "", geom_type: "point", kind: mKind, owner: mOwner,
                        subfolder: mOwner === "other" ? "Mövcud mufta" : "mufta", label: mLbl,
                        coords: [Number(flt.lng), Number(flt.lat)], length_m: 0, handed_to: matTxt,
                        note: mNote, photo_urls: afterPhotos, source_role: "optic",
                        work_date: nowIso.slice(0, 10), work_state: "done", approval_status: "map_ok",
                        created_by: rbac().getUserEmail(), created_by_name: rbac().getUserName()
                    };
                    let mOk = false;
                    if (db && navigator.onLine) {
                        try { await db.upsertFieldInventory([mRow]); mOk = true; } catch (_) {}
                    }
                    if (!mOk) queueOfflineOp({ kind: "inventory", rows: [mRow] });
                    store.items.push({
                        id: mid, projectId: prj.id, type: "point", objType: mKind, owner: mOwner,
                        name: mLbl, pointLabel: flt.tsh_no || "", coords: [Number(flt.lng), Number(flt.lat)],
                        visible: true, verified: true, approvalStatus: "map_ok", sourceRole: "optic",
                        workState: "done", handedTo: matTxt, note: mNote, photoUrls: afterPhotos,
                        createdBy: rbac().getUserEmail(), createdByName: rbac().getUserName(), createdAt: nowIso, fromDb: mOk
                    });
                }

                db?.triggerWebPush?.({
                    kind: "pending",
                    title: `🟢 QƏZA TAMAMLANDI · ${flt.tsh_no || "Ünvan"}`,
                    body: `${rbac().getUserName()}: Mufta vuruldu və bərpa olundu ✓`,
                    url: focusUrl("./?homeTab=daily", [flt.lng, flt.lat], flt.tsh_no || "Qəza"),
                    roles: ["admin", "pmo"]
                });

                store.faults = (store.faults || []).filter(f => f.id !== flt.id);
                const archHit = (store.opticFaultArchive || []).find(f => f && f.id === flt.id);
                if (archHit) Object.assign(archHit, patch, { status: "resolved", resolved_at: new Date().toISOString() });
                saveStore(); renderLeftTree(); if (rt.mode === "admin_home") renderAdminHome(); refreshMap();
                document.getElementById("sahaKmzModal").hidden = true;
                notify("🟢 Qəza Hazırdır (Yaşıl) — Arxivə və İcra olunan muftalara yazıldı ✓", "success");
            });
        });
    }

    function openJournalModal() {
        if (rbac().getRole() === "optic") return openOpticFaultArchiveModal();
        if (!rbac().can("viewJournal")) return notify("Jurnala baxış icazəniz yoxdur", "warning");
        const isPmo = rbac().can("writeExcel");
        const onlyOwn = !rbac().can("viewAllJournal");
        const me = rbac().getUserEmail();
        const title = isPmo ? "Sahə Jurnalı · Excel-ə Yaz · Undo" : (onlyOwn ? "Mənim Göndərdiyim Qeydlər" : "Sahə Jurnalı (Yalnız Baxış)");

        openModal(title, `
            ${!onlyOwn ? `<div class="saha-jrn-filters">
                <input class="saha-sel" id="jfProj" placeholder="Layihə filtri...">
                <input class="saha-sel" id="jfPoint" placeholder="Nöqtə filtri...">
                <input class="saha-sel" id="jfEng" placeholder="Mühəndis filtri...">
                <input class="saha-sel" id="jfDate" type="date">
            </div>` : ""}
            <div id="jfRows" style="display:flex;flex-direction:column;gap:6px;max-height:46vh;overflow-y:auto"></div>
            ${rbac().can("exportJournal") ? `<button class="saha-foot-btn" id="jfCsv" style="width:100%"><i class="fa-solid fa-file-csv"></i> CSV İxrac et</button>` : ""}`, body => {
            const rowsEl = body.querySelector("#jfRows");
            const render = () => {
                const qP = (body.querySelector("#jfProj")?.value || "").toLowerCase();
                const qPt = (body.querySelector("#jfPoint")?.value || "").toLowerCase();
                const qE = (body.querySelector("#jfEng")?.value || "").toLowerCase();
                const qD = body.querySelector("#jfDate")?.value || "";
                const list = (store.journal || []).filter(j => {
                    if (onlyOwn && j.authorEmail !== me) return false;
                    if (qP && !String(j.projectName || "").toLowerCase().includes(qP)) return false;
                    if (qPt && !String(j.pointLabel || "").toLowerCase().includes(qPt)) return false;
                    if (qE && !String(j.engineer || "").toLowerCase().includes(qE)) return false;
                    if (qD && j.date !== qD) return false;
                    return true;
                });
                rowsEl.innerHTML = list.length ? list.map(j => `
                    <div class="saha-jrn-row">
                        <div style="display:flex;justify-content:space-between;gap:6px">
                            <b>${esc(j.projectName)} · ${esc(j.pointLabel)}</b>
                            <small style="color:${j.undone ? "#f87171" : (j.excelWritten ? "#4ade80" : "#fbbf24")}">${j.undone ? "Geri alındı" : (j.excelWritten ? "Excel ✓" : "Gözləyir")}</small>
                        </div>
                        <small style="color:#9aa0a6">👤 ${esc(j.engineer)} · 🕒 ${esc(j.time)}${j.photoName ? ` · 📷 ${esc(j.photoName)}` : ""}</small>
                        <div style="color:#e8eaed">${esc(j.materials || "—")}${j.note ? ` — <i>${esc(j.note)}</i>` : ""}</div>
                        ${isPmo ? `<div style="display:flex;gap:5px;margin-top:4px">
                            <button class="saha-node-kmz" data-j-edit="${j.id}">✏️ Düzəliş</button>
                            ${!j.excelWritten || j.undone ? `<button class="saha-node-kmz" data-j-excel="${j.id}" style="color:#4ade80;border-color:#4ade80">📊 Excel-ə yaz</button>` : ""}
                            ${j.excelWritten && !j.undone ? `<button class="saha-node-kmz" data-j-undo="${j.id}" style="color:#f87171;border-color:#f87171">↩ Geri al (Undo)</button>` : ""}
                        </div>` : ""}
                    </div>`).join("") : `<div style="color:#9aa0a6;text-align:center;padding:14px">Qeyd tapılmadı.</div>`;

                if (isPmo) {
                    rowsEl.querySelectorAll("[data-j-edit]").forEach(b => b.onclick = () => {
                        if (!rbac().can("editMaterials")) return;
                        const j = store.journal.find(x => x.id === b.dataset.jEdit);
                        if (!j) return;
                        const nv = prompt("Materiallara düzəliş:", j.materials || "");
                        if (nv !== null) { j.materials = nv.trim(); saveStore(); render(); }
                    });
                    rowsEl.querySelectorAll("[data-j-excel]").forEach(b => b.onclick = () => {
                        if (!rbac().can("writeExcel")) return;
                        const j = store.journal.find(x => x.id === b.dataset.jExcel);
                        if (!j) return;
                        j.excelWritten = true; j.undone = false; saveStore(); render();
                        window.__triggerPmoQuickSync?.();
                        notify("Excel-ə yazıldı ✓", "success");
                    });
                    rowsEl.querySelectorAll("[data-j-undo]").forEach(b => b.onclick = () => {
                        if (!rbac().can("undoExcel")) return;
                        const j = store.journal.find(x => x.id === b.dataset.jUndo);
                        if (!j || !confirm("Bu Excel yazılışı geri alınsın (Undo)?")) return;
                        j.undone = true; j.excelWritten = false; saveStore(); render();
                        notify("Əməliyyat geri alındı (Undo)");
                    });
                }
            };
            ["#jfProj", "#jfPoint", "#jfEng", "#jfDate"].forEach(s => body.querySelector(s)?.addEventListener("input", render));
            body.querySelector("#jfCsv")?.addEventListener("click", () => {
                const rows = [["Tarix", "Vaxt", "Mühəndis", "Layihə", "Nöqtə", "Materiallar", "Qeyd", "Status"]];
                (store.journal || []).forEach(j => rows.push([j.date, j.time, j.engineer, j.projectName, j.pointLabel, j.materials, j.note, j.undone ? "Undo" : (j.excelWritten ? "Excel" : "Gozleyir")]));
                const csv = "\uFEFF" + rows.map(r => r.map(c => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
                const a = document.createElement("a");
                a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
                a.download = `BCG_Saha_Jurnal_${new Date().toISOString().slice(0, 10)}.csv`;
                a.click();
            });
            render();
        });
    }

    async function importKmzFile(file) {
        if (!rbac().can("kmzManage")) return notify("Bu rolda KMZ idxal icazəsi yoxdur", "warning");
        try {
            let kml = "";
            if (file.name.toLowerCase().endsWith(".kmz")) {
                const JSZip = await window.__pmoEnsureJSZip?.().catch(() => window.JSZip);
                const zip = await JSZip.loadAsync(file);
                const ent = Object.values(zip.files).find(f => f.name.toLowerCase().endsWith(".kml"));
                if (!ent) throw new Error("KMZ daxilində KML tapılmadı");
                kml = await ent.async("text");
            } else kml = await file.text();
            const doc = new DOMParser().parseFromString(kml, "text/xml");
            const prj = ensureFieldProject("", file.name.replace(/\.(kmz|kml)$/i, ""));
            let cnt = 0;
            const parseC = t => String(t || "").trim().split(/\s+/).map(p => p.split(",").map(Number)).filter(c => c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1])).map(c => [c[0], c[1]]);
            doc.querySelectorAll("Placemark").forEach(pm => {
                const nm = pm.querySelector("name")?.textContent?.trim() || `Obyekt ${cnt + 1}`;
                const ptEl = pm.querySelector("Point coordinates"), lnEl = pm.querySelector("LineString coordinates");
                if (ptEl) {
                    const c = parseC(ptEl.textContent)[0];
                    if (c) {
                        const ot = /8\s*m|d8/i.test(nm) ? "pole8" : /mufta\s*48|m48/i.test(nm) ? "mufta48" : /mufta\s*12|m12/i.test(nm) ? "mufta12" : /mufta|m24/i.test(nm) ? "mufta24" : /kks|quyu|mq/i.test(nm) ? "well" : /tr/i.test(nm) ? "trafo" : /ant/i.test(nm) ? "antenna" : "pole6";
                        const own = /md|mq|mövcud|başqa/i.test(nm) ? "other" : "bcg";
                        store.items.push({ id: uid("pt"), projectId: prj.id, type: "point", objType: ot, owner: own, name: nm, coords: c, visible: true, createdBy: rbac().getUserEmail(), createdAt: new Date().toISOString() });
                        cnt++;
                    }
                } else if (lnEl) {
                    const cs = parseC(lnEl.textContent);
                    if (cs.length >= 2) {
                        const ot = /48/i.test(nm) ? "cable48" : /12/i.test(nm) ? "cable12" : /qaz/i.test(nm) ? "trench" : /elek/i.test(nm) ? "electric" : "cable24";
                        store.items.push({ id: uid("ln"), projectId: prj.id, type: "line", objType: ot, owner: "bcg", name: nm, coords: cs, visible: true, createdBy: rbac().getUserEmail(), createdAt: new Date().toISOString() });
                        cnt++;
                    }
                }
            });
            saveStore(); renderPickerDropdowns(); renderLeftTree(); refreshMap();
            notify(`${cnt} obyekt KMZ-dən idxal edildi`, "success");
        } catch (err) {
            notify(`KMZ idxal xətası: ${err.message}`, "error");
        }
    }

    /* ========================================================================
       7C) HOME İNVENTAR — CANLI XƏRİTƏ + SAHƏ / MUFTA / QƏZA + BİTMİŞ STATUS LAYİHƏLƏRİ
       ======================================================================== */
    let activeAdminHomeTab = "projects";
    const activeHomeTabs = new Set(["projects"]); // HOME çoxlu seçim: projects | pending | daily | surveys
    // Baza (Mənim Xəritəm) açıq olanda sol pəncərə BAĞLANMIR (Google Earth kimi); mobil ekranda bağlanır
    function collapseHomeDrawer(force) {
        if (!force && (activeHomeTabs.has("projects") || activeHomeTabs.has("tasks") || activeHomeTabs.has("permits") || activeHomeTabs.has("repairs")) && window.innerWidth > 760) return;
        document.getElementById("adminHomeDrawer")?.classList.add("collapsed");
    }
    const activeOpticTabs = new Set(["waiting"]); // Optikçi çoxlu seçim: waiting | done | faults | repairs | tasks

    function getCompletedStatusProjects() {
        const live = (window.state && Array.isArray(window.state.projects)) ? window.state.projects : [];
        const list = live.length ? live : (Array.isArray(window.PMO_SEED_PROJECTS) ? window.PMO_SEED_PROJECTS : []);
        return list.filter(p => {
            if (!p || !Array.isArray(p.items) || !p.items.length) return false;
            const st = String(p.status || "").toLowerCase();
            const pct = Number(p.pmoMeta?.overallPct);
            return st === "bitmis" || st === "tehvil" || (Number.isFinite(pct) && pct >= 100);
        });
    }

    function flyHomeToItem(it) {
        if (!it || !window.map) return;
        collapseHomeDrawer();
        if (it.type === "point" && Array.isArray(it.coords)) {
            window.map.flyTo({ center: it.coords, zoom: 17.5, duration: 650 });
        } else if (Array.isArray(it.coords) && it.coords.length >= 2) {
            const b = new maplibregl.LngLatBounds();
            it.coords.forEach(c => b.extend(c));
            window.map.fitBounds(b, { padding: 70, maxZoom: 18, duration: 650 });
        }
    }

    function exportSurveyCsv(surveyList, fileTitle = "Noqte_Teyini") {
        const cat = window.BCG_SURVEY_CATALOG;
        const rows = [];
        if (cat && Array.isArray(cat.ITEMS)) {
            // Dəqiq Excel Sheet2 formatı: S/s | Ünvan | Koordinat | [51 material sütunu] | Layihə | Qeyd | Baxış edən | Tarix
            rows.push([
                "S/s", "Ünvan", "Koordinat",
                ...cat.ITEMS.map(x => x.label),
                "Layihə", "Qeyd", "Baxış Edən", "Tarix"
            ]);
            (surveyList || []).forEach((sv, idx) => {
                const { text: cleanNote, materials: savedMats } = cat.unpackNoteMaterials(sv.note);
                const autoMats = cat.computeAutoMaterials(sv.items, lineMeters);
                const merged = { ...autoMats, ...savedMats };
                const coordStr = (Number.isFinite(Number(sv.lat)) && Number.isFinite(Number(sv.lng)))
                    ? `${Number(sv.lat).toFixed(6)}, ${Number(sv.lng).toFixed(6)}` : "";
                rows.push([
                    idx + 1,
                    sv.point_name || "",
                    coordStr,
                    ...cat.ITEMS.map(x => merged[x.key] ? merged[x.key] : ""),
                    sv.project_title || "",
                    cleanNote || "",
                    sv.created_by_name || sv.created_by || "",
                    fmtTs(sv.created_at)
                ]);
            });
        } else {
            rows.push(["Layihə", "Nöqtə / TŞ", "Optik Mənbə", "Elektrik Mənbəyi", "Material / Alt-qovluq", "Miqdar", "Vahid", "Qeyd", "Baxış Edən", "Tarix"]);
            (surveyList || []).forEach(sv => {
                const mats = summarizeSurveyItems(sv.items);
                if (!mats.length) rows.push([sv.project_title || "", sv.point_name || "", sv.optic_source || "", sv.electric_source || "", "—", 0, "", sv.note || "", sv.created_by_name || sv.created_by || "", fmtTs(sv.created_at)]);
                else mats.forEach(([mat, info]) => rows.push([sv.project_title || "", sv.point_name || "", sv.optic_source || "", sv.electric_source || "", mat, info.val, info.unit, sv.note || "", sv.created_by_name || sv.created_by || "", fmtTs(sv.created_at)]));
            });
        }
        const csv = "\uFEFF" + rows.map(r => r.map(c => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
        a.download = `BCG_NoqteTeyini_${String(fileTitle || "Sxem").replace(/[^\w\-]+/g, "_")}_${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        notify("Nöqtə Təyini Excel (Sheet2 formatlı CSV) endirildi ✓", "success");
    }

    async function exportSurveyKmz(surveyList, fileTitle = "Noqte_Teyini") {
        try {
            const JSZip = await window.__pmoEnsureJSZip?.().catch(() => window.JSZip);
            if (!JSZip) throw new Error("JSZip yüklənə bilmədi");
            const zip = new JSZip();
            const styles = new Map();
            const getStyleId = it => {
                const meta = getObjMeta(it.objType);
                if (it.type === "point") {
                    const own = it.owner === "other" ? "other" : "bcg";
                    const bCol = own === "other" ? "other" : String(meta.bcgColor || "#FFFFFF").replace("#", "");
                    const sid = `st_sv_pt_${meta.shape || "square"}_${bCol}`;
                    if (!styles.has(sid)) {
                        const fn = `files/${sid}.png`;
                        const b64 = renderPointIconCanvas(meta.shape || "square", own, 48, meta.bcgColor || "#FFFFFF").toDataURL("image/png").split(",")[1];
                        zip.file(fn, b64, { base64: true });
                        styles.set(sid, `<Style id="${sid}"><IconStyle><scale>0.85</scale><Icon><href>${fn}</href></Icon></IconStyle></Style>`);
                    }
                    return sid;
                }
                const sid = `st_sv_ln_${it.objType}`;
                if (!styles.has(sid)) {
                    const col = meta.color || "#3b82f6";
                    styles.set(sid, `<Style id="${sid}"><LineStyle><color>${hexToKmlColor(col, "ff")}</color><width>${meta.width || 3.5}</width></LineStyle><PolyStyle><color>${hexToKmlColor(col, "44")}</color></PolyStyle></Style>`);
                }
                return sid;
            };
            const byProj = new Map();
            (surveyList || []).forEach(sv => {
                const k = sv.project_title || "Ümumi";
                if (!byProj.has(k)) byProj.set(k, []);
                byProj.get(k).push(sv);
            });
            const projFolders = Array.from(byProj.entries()).map(([pName, svs]) => {
                const ptFolders = svs.map(sv => {
                    const groups = new Map();
                    (sv.items || []).forEach(it => {
                        const sub = resolveSubGroup(it.objType, it.owner);
                        if (!groups.has(sub)) groups.set(sub, []);
                        groups.get(sub).push(it);
                    });
                    const subXml = Array.from(groups.entries()).map(([subName, list]) => {
                        const pms = list.map(it => {
                            const sid = getStyleId(it);
                            let geom = "";
                            if (it.type === "point") geom = `<Point><coordinates>${it.coords[0]},${it.coords[1]},0</coordinates></Point>`;
                            else if (it.type === "polygon") geom = `<Polygon><outerBoundaryIs><LinearRing><coordinates>${[...it.coords, it.coords[0]].map(c => `${c[0]},${c[1]},0`).join(" ")}</coordinates></LinearRing></outerBoundaryIs></Polygon>`;
                            else geom = `<LineString><tessellate>1</tessellate><coordinates>${it.coords.map(c => `${c[0]},${c[1]},0`).join(" ")}</coordinates></LineString>`;
                            const lbl = it.type === "line" ? `${it.name} (${Math.round(lineMeters(it.coords))} m)` : it.name;
                            return `<Placemark><name>${esc(lbl)}</name><styleUrl>#${sid}</styleUrl>${geom}</Placemark>`;
                        }).join("");
                        return `<Folder><name>${esc(subName)}</name>${pms}</Folder>`;
                    }).join("");
                    const desc = `Optik: ${sv.optic_source || "—"} | Elektrik: ${sv.electric_source || "—"} | Qeyd: ${sv.note || "—"}`;
                    return `<Folder><name>${esc(sv.point_name)}</name><description>${esc(desc)}</description>${subXml}</Folder>`;
                }).join("");
                return `<Folder><name>${esc(pName)}</name>${ptFolders}</Folder>`;
            }).join("");

            const kml = `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>BCG Nöqtə Təyini KMZ</name>\n${Array.from(styles.values()).join("\n")}\n${projFolders}\n</Document></kml>`;
            zip.file("doc.kml", kml);
            const rawBlob = await zip.generateAsync({ type: "blob", mimeType: "application/vnd.google-earth.kmz", compression: "DEFLATE" });
            const blob = new Blob([rawBlob], { type: "application/vnd.google-earth.kmz" });
            const fname = `BCG_NoqteTeyini_${String(fileTitle || "Sxem").replace(/[^\w\-]+/g, "_")}.kmz`;
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = fname;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(a.href), 5000);
            notify(`Nöqtə Təyini KMZ endirildi: ${fname}`, "success");
        } catch (err) {
            notify(`KMZ xətası: ${err.message}`, "error");
        }
    }

    async function syncSurveyToDb(sv) {
        const db = getDbApi();
        const payload = {
            id: sv.id, project_id: sv.project_id || "", project_title: sv.project_title || "Ümumi",
            region: sv.region || "", point_name: sv.point_name || "Nöqtə",
            lat: sv.lat ?? null, lng: sv.lng ?? null,
            optic_source: sv.optic_source || "", electric_source: sv.electric_source || "",
            note: sv.note || "", photo_urls: normalizePhotoUrls(sv.photo_urls),
            items: Array.isArray(sv.items) ? sv.items : [],
            created_by: sv.created_by || "", created_by_name: sv.created_by_name || "",
            created_at: sv.created_at || new Date().toISOString(),
            updated_at: new Date().toISOString()
        };
        if (db && navigator.onLine && db.upsertSiteSurvey) {
            try { await db.upsertSiteSurvey(payload); sv.fromDb = true; return true; }
            catch (e) { console.error("Survey update error:", e); }
        }
        queueOfflineOp({ kind: "survey_upsert", payload });
        return false;
    }

    function openSurveyMetaEditModal(surveyId) {
        if (!rbac().can("editSurvey")) return;
        const sv = (store.surveys || []).find(s => s.id === surveyId);
        if (!sv) return;
        const cat = window.BCG_SURVEY_CATALOG;
        const unpacked = cat ? cat.unpackNoteMaterials(sv.note) : { text: sv.note || "", materials: {} };
        const curMats = Object.keys(unpacked.materials || {}).length
            ? unpacked.materials
            : (cat ? cat.computeAutoMaterials(sv.items || [], lineMeters) : {});

        const matGroupsHtml = cat ? cat.GROUPS.map(g => {
            const gItems = cat.ITEMS.filter(x => x.group === g.id);
            const filledCnt = gItems.filter(x => (curMats[x.key] || 0) > 0).length;
            return `<details class="sv-mat-acc" ${filledCnt > 0 ? "open" : ""}>
                <summary class="sv-mat-sum">
                    <span>${esc(g.title)}</span>
                    <span class="sv-mat-cnt ${filledCnt ? "has" : ""}">${filledCnt ? `⚡ ${filledCnt} dolub` : `${gItems.length} bənd`}</span>
                </summary>
                <div class="sv-mat-list">${gItems.map(it => {
                    const val = curMats[it.key] || 0;
                    return `<div class="sv-mat-row ${val > 0 ? "auto-filled" : ""}">
                        <span class="sv-mat-lbl">${esc(it.label)}</span>
                        <div class="sv-mat-inp-wrap">
                            <button class="sv-step-btn" type="button" data-smat-step="-1" title="Azalt">−</button>
                            <input class="saha-sel sv-mat-inp" type="number" min="0" step="any" data-smat-key="${esc(it.key)}" value="${val > 0 ? val : ""}" placeholder="0">
                            <button class="sv-step-btn" type="button" data-smat-step="1" title="Artır">+</button>
                            <small>${esc(it.unit)}</small>
                        </div>
                    </div>`;
                }).join("")}</div>
            </details>`;
        }).join("") : "";

        openModal(`✏️ Nöqtə Təyini Redaktəsi — ${sv.point_name}`, `
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
                <div class="saha-field"><span>Layihə adı</span><input class="saha-sel" id="esvProj" value="${esc(sv.project_title)}"></div>
                <div class="saha-field"><span>Nöqtə adı / TŞ</span><input class="saha-sel" id="esvPt" value="${esc(sv.point_name)}"></div>
            </div>
            ${matGroupsHtml ? `<div style="font-size:11.5px;font-weight:700;color:#fde68a;margin-top:2px">📋 Excel Material Cədvəli (51 bənd):</div><div class="sv-mat-wrap">${matGroupsHtml}</div>` : ""}
            <div class="saha-field"><span>Qeyd</span><input class="saha-sel" id="esvNote" value="${esc(unpacked.text || "")}"></div>
            <button class="saha-foot-btn primary" id="esvSaveBtn" style="width:100%"><i class="fa-solid fa-check"></i> Yadda saxla</button>`, body => {
            const syncGroupBadge = accEl => {
                if (!accEl) return;
                const inps = Array.from(accEl.querySelectorAll("[data-smat-key]"));
                const filled = inps.filter(i => Number(i.value) > 0).length;
                const badge = accEl.querySelector(".sv-mat-cnt");
                if (badge) {
                    badge.classList.toggle("has", filled > 0);
                    badge.textContent = filled > 0 ? `⚡ ${filled} dolub` : `${inps.length} bənd`;
                }
            };
            body.querySelectorAll("[data-smat-step]").forEach(btn => {
                btn.onclick = () => {
                    const row = btn.closest(".sv-mat-row");
                    const inp = row?.querySelector("[data-smat-key]");
                    if (!inp) return;
                    const delta = Number(btn.dataset.smatStep) || 0;
                    const next = Math.max(0, Math.round(((Number(inp.value) || 0) + delta) * 100) / 100);
                    inp.value = next > 0 ? String(next) : "";
                    row.classList.toggle("auto-filled", next > 0);
                    syncGroupBadge(btn.closest(".sv-mat-acc"));
                };
            });
            body.querySelectorAll("[data-smat-key]").forEach(inp => {
                inp.oninput = () => {
                    const val = Number(inp.value) || 0;
                    inp.closest(".sv-mat-row")?.classList.toggle("auto-filled", val > 0);
                    syncGroupBadge(inp.closest(".sv-mat-acc"));
                };
            });
            body.querySelector("#esvSaveBtn").onclick = async () => {
                sv.project_title = body.querySelector("#esvProj").value.trim() || sv.project_title;
                sv.point_name = body.querySelector("#esvPt").value.trim() || sv.point_name;
                sv.optic_source = "";
                sv.electric_source = "";
                const collectedMats = {};
                body.querySelectorAll("[data-smat-key]").forEach(inp => {
                    const v = Number(inp.value);
                    if (Number.isFinite(v) && v > 0) collectedMats[inp.dataset.smatKey] = v;
                });
                const rawNote = body.querySelector("#esvNote").value.trim();
                sv.note = cat ? cat.packNoteWithMaterials(rawNote, collectedMats) : rawNote;
                saveStore();
                const ok = await syncSurveyToDb(sv);
                document.getElementById("sahaKmzModal").hidden = true;
                renderAdminHome(); refreshMap();
                notify(ok ? "Nöqtə təyini yeniləndi ✓" : "Yadda saxlandı (oflayn növbə)", "success");
            };
        }, { wide: true });
    }

    function flyToItemsList(list) {
        if (!window.map || !Array.isArray(list) || !list.length) return;
        collapseHomeDrawer();
        const b = new maplibregl.LngLatBounds();
        let has = false;
        list.forEach(it => {
            if (!it || !Array.isArray(it.coords)) return;
            if (it.type === "point" && it.coords.length === 2) { b.extend(it.coords); has = true; }
            else if (Array.isArray(it.coords[0])) { it.coords.forEach(c => { if (Array.isArray(c) && c.length >= 2) { b.extend(c); has = true; } }); }
        });
        if (has && !b.isEmpty()) window.map.fitBounds(b, { padding: 75, maxZoom: 17.5, duration: 700 });
    }

    function startAdminSurveyMapEdit(surveyId) {
        if (!rbac().can("editSurvey")) return;
        const sv = (store.surveys || []).find(s => s.id === surveyId);
        if (!sv) return;
        rt.editingInventoryProjId = null;
        rt.editingSurveyId = sv.id;
        document.body.classList.add("ah-survey-editing");
        collapseHomeDrawer(true);
        const bar = document.getElementById("ahSurveyEditBar");
        const lbl = document.getElementById("ahSurveyEditLbl");
        if (lbl) lbl.textContent = `✏️ Nöqtə Təyini: ${sv.point_name}`;
        if (bar) bar.hidden = false;
        flyToSurvey(sv);
        refreshMap();
    }

    function startAdminInventoryMapEdit(projId) {
        if (!rbac().can("verifyMap")) return;
        const prj = store.projects.find(p => p.id === projId);
        if (!prj) return;
        rt.editingSurveyId = null;
        rt.editingInventoryProjId = prj.id;
        document.body.classList.add("ah-survey-editing");
        collapseHomeDrawer(true);
        const bar = document.getElementById("ahSurveyEditBar");
        const lbl = document.getElementById("ahSurveyEditLbl");
        if (lbl) lbl.textContent = `✏️ Baza Redaktə: ${prj.name}`;
        if (bar) bar.hidden = false;
        flyToItemsList(store.items.filter(it => it.projectId === prj.id));
        refreshMap();
    }

    async function finishAdminSurveyMapEdit(saveToDb = true) {
        const sv = (store.surveys || []).find(s => s.id === rt.editingSurveyId);
        const invPrj = store.projects.find(p => p.id === rt.editingInventoryProjId);
        exitPlacement();
        closeEditWin();
        selectItem(null);
        rt.editingSurveyId = null;
        rt.editingInventoryProjId = null;
        document.body.classList.remove("ah-survey-editing");
        const bar = document.getElementById("ahSurveyEditBar");
        if (bar) bar.hidden = true;
        if (sv && saveToDb) {
            saveStore();
            const ok = await syncSurveyToDb(sv);
            notify(ok ? `✅ "${sv.point_name}" dəyişiklikləri bazaya yazıldı!` : "Dəyişikliklər oflayn növbəyə yazıldı", "success");
        } else if (invPrj && saveToDb) {
            saveStore();
            const prjIts = store.items.filter(it => it.projectId === invPrj.id && it.sourceRole !== "optic");
            const rows = prjIts.map(it => ({
                id: it.id, project_id: invPrj.pmoId ? String(invPrj.pmoId) : `custom:${invPrj.id}`,
                project_title: invPrj.name, region: "", tsh_no: it.pointLabel || "",
                geom_type: it.type, kind: it.objType, owner: it.owner || "bcg",
                subfolder: resolveSubGroup(it.objType, it.owner), label: it.name,
                coords: it.coords, length_m: it.type === "line" ? Math.round(lineMeters(it.coords)) : 0,
                handed_to: it.handedTo || "", note: it.note || "", photo_urls: normalizePhotoUrls(it.photoUrls),
                source_role: it.sourceRole || "admin", work_date: new Date().toISOString().slice(0, 10),
                work_state: "done", approval_status: "map_ok",
                created_by: it.createdBy || rbac().getUserEmail(), created_by_name: it.createdByName || rbac().getUserName()
            }));
            const db = getDbApi();
            let ok = false;
            if (db && navigator.onLine && rows.length) {
                try { await db.upsertFieldInventory(rows); prjIts.forEach(x => { x.fromDb = true; }); ok = true; } catch (_) {}
            }
            if (!ok && rows.length) queueOfflineOp({ kind: "inventory", rows });
            saveStore();
            notify(ok ? `✅ "${invPrj.name}" inventar dəyişiklikləri bazaya yazıldı!` : "Dəyişikliklər yadda saxlanıldı", "success");
        }
        renderAdminHome();
        refreshMap();
    }

    /* v181: HOME sol panel — AKTİV olan bütün alətlər (Baza, Təsdiq, Qəza/Gündəlik, Nöqtə Təyini, Tapşırıq, İcazə, Təmir-Bərpa)
       açılma ardıcıllığı ilə ALT-ALTA bölmələr kimi görünür (hər biri öz başlığı altında); alət söndürüləndə bölməsi yığışır. */
    const HOME_SEC_META = {
        projects: ["fa-database", "#60a5fa", "Baza"], pending: ["fa-clipboard-check", "#f59e0b", "Təsdiq"], daily: ["fa-triangle-exclamation", "#ef4444", "Qəza / Gündəlik"],
        surveys: ["fa-compass-drafting", "#0ea5e9", "Nöqtə Təyini"], tasks: ["fa-list-check", "#a855f7", "Tapşırıq"], permits: ["fa-road-barrier", "#f59e0b", "İcazə"], repairs: ["fa-screwdriver-wrench", "#d946ef", "Təmir-Bərpa"]
    };
    function renderAdminHome() {
        const host = document.getElementById("ahBody");
        if (!host || (!rbac().can("viewHome") && !rbac().can("viewSurvey"))) return;
        if (rbac().getRole() === "field") { activeHomeTabs.clear(); activeHomeTabs.add("surveys"); activeAdminHomeTab = "surveys"; }
        if (!rbac().can("viewSurvey")) activeHomeTabs.delete("surveys");
        let tabs = Array.from(activeHomeTabs).filter(k => HOME_SEC_META[k]);
        if (!tabs.length) { tabs = ["projects"]; activeHomeTabs.add("projects"); }
        const primary = tabs.includes(activeAdminHomeTab) ? activeAdminHomeTab : tabs[0];
        const keepScroll = host.scrollTop;
        if (tabs.length === 1) {
            host.classList.remove("ah-stacked");
            activeAdminHomeTab = tabs[0];
            renderAdminHomeTab(host);
        } else {
            host.classList.add("ah-stacked");
            host.innerHTML = tabs.map(k => {
                const [ic, col, lbl] = HOME_SEC_META[k];
                return `<section class="ah-sec" data-ah-sec="${k}">
                    <div class="ah-sec-h"><i class="fa-solid ${ic}" style="color:${col}"></i><b>${lbl}</b><button type="button" class="ah-sec-x" data-ah-sec-x="${k}" title="${lbl} — bağla (yuxarıdakı aləti söndürür)"><i class="fa-solid fa-xmark"></i></button></div>
                    <div class="ah-sec-b"></div>
                </section>`;
            }).join("");
            tabs.forEach(k => {
                activeAdminHomeTab = k;
                try { renderAdminHomeTab(host.querySelector(`[data-ah-sec="${k}"] .ah-sec-b`)); } catch (err) { console.warn("HOME bölmə:", k, err); }
            });
            host.querySelectorAll("[data-ah-sec-x]").forEach(b => b.onclick = () => {
                document.querySelector(`.ah-tab[data-ahtab="${b.dataset.ahSecX}"]`)?.click();
            });
            host.scrollTop = keepScroll;
        }
        activeAdminHomeTab = primary;
        document.querySelectorAll(".ah-tab[data-ahtab]").forEach(t => t.classList.toggle("active", activeHomeTabs.has(t.dataset.ahtab)));
        refreshMap();
    }
    function renderAdminHomeTab(body) {
        if (!body) return;
        const canAdmin = rbac().can("verifyMap");
        const canEditSv = rbac().can("editSurvey");
        const canKmz = rbac().can("kmzExport");
        if (rbac().getRole() === "field") activeAdminHomeTab = "surveys";
        if (!rbac().can("viewSurvey") && activeAdminHomeTab === "surveys") activeAdminHomeTab = "projects";

        const fieldProjs = store.projects.filter(p => p.pmoId !== "optic_mufta" && p.name !== "Optik Muftalar");
        // Bitmiş / Təsdiqlənmiş sahə layihələri (İnventar)
        const approvedProjs = fieldProjs.filter(p => {
            const its = store.items.filter(it => it.projectId === p.id && it.sourceRole !== "optic");
            return its.length > 0 && its.some(it => it.approvalStatus === "map_ok" || it.verified);
        });
        // Təsdiq gözləyən sahə layihələri (Təsdiq tabı)
        const pendingProjs = fieldProjs.filter(p => {
            const its = store.items.filter(it => it.projectId === p.id && it.sourceRole !== "optic");
            return its.some(it => it.approvalStatus !== "map_ok" && !it.verified);
        });
        const donePmoProjs = getCompletedStatusProjects();
        const muftas = store.items
            .filter(it => /^mufta/i.test(it.objType || "") || it.sourceRole === "optic")
            .slice()
            .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
        // Qızıl Qayda 3: sərhəddən kənar (test) qəzalar sayılmır və siyahıda göstərilmir — HOME səhvən qırmızı yanmasın
        const activeFaults = (store.faults || []).filter(f => f && f.status === "active" && (!Number.isFinite(Number(f.lng)) || isPointInsideAzDisplay(Number(f.lng), Number(f.lat))));
        const resolvedFaults = (store.opticFaultArchive || [])
            .filter(f => f && f.status === "resolved")
            .slice()
            .sort((a, b) => String(b.resolved_at || b.reported_at || "").localeCompare(String(a.resolved_at || a.reported_at || "")));
        const seenResSet = new Set(Array.isArray(store.seenResolvedFaultIds) ? store.seenResolvedFaultIds : []);
        const isUnseenResolved = f => {
            if (!f || !f.id || seenResSet.has(f.id)) return false;
            if (!f.resolved_at) return true;
            const ageMs = Date.now() - new Date(f.resolved_at).getTime();
            return !Number.isFinite(ageMs) || ageMs < 7 * 86400000;
        };
        const unseenResolved = resolvedFaults.filter(isUnseenResolved);
        const surveys = rbac().can("viewSurvey") ? (store.surveys || []) : [];

        const cP = document.getElementById("ahCntProj");
        const cPend = document.getElementById("ahCntPend");
        const cF = document.getElementById("ahCntFault");
        const cSv = document.getElementById("ahCntSurvey");
        if (cP) cP.textContent = approvedProjs.length;
        if (cPend) cPend.textContent = pendingProjs.length;
        if (cF) cF.textContent = unseenResolved.length ? `${activeFaults.length} · +${unseenResolved.length}✓` : `${activeFaults.length}`;
        if (cSv) cSv.textContent = surveys.length;
        const dailyTabEl = document.querySelector('.ah-tab[data-ahtab="daily"]');
        if (dailyTabEl) {
            dailyTabEl.classList.toggle("has-new-done", unseenResolved.length > 0);
            dailyTabEl.classList.toggle("ah-alarm", activeFaults.length > 0); // aktiv qəza varsa tab qırmızı yanıb-sönür
            dailyTabEl.title = activeFaults.length ? `${activeFaults.length} aktiv qəza var` : "Qəza / Gündəlik";
        }

        document.querySelectorAll(".ah-tab[data-ahtab]").forEach(t => t.classList.toggle("active", activeHomeTabs.has(t.dataset.ahtab)));

        if (activeAdminHomeTab === "tasks" || activeAdminHomeTab === "permits" || activeAdminHomeTab === "repairs") {
            // 📋 Tapşırıq / 🚧 İcazə / 🛠️ Təmir-Bərpa — sol paneldə siyahı + "＋ Yeni" (hamısı xəritədə də görünür)
            const ttl = { tasks: ["İş tapşırıqları", "Yeni tapşırıq"], permits: ["İcazələr", "Yeni icazə"], repairs: ["Təmir-Bərpa", "Yeni Təmir-Bərpa nöqtəsi"] }[activeAdminHomeTab];
            body.innerHTML = `<div class="ah-panel-head"><b>${ttl[0]}</b>${canAdmin ? `<button type="button" class="ah-plus" title="${ttl[1]}"><i class="fa-solid fa-plus"></i></button>` : ""}</div><div class="ah-panel-body"></div>`;
            const pb = body.querySelector(".ah-panel-body");
            if (activeAdminHomeTab === "tasks") openTasksModal(pb); else if (activeAdminHomeTab === "permits") openPermitsModal(pb); else openRepairsModal(pb);
            body.querySelector(".ah-plus")?.addEventListener("click", () => {
                pb.querySelector("#ntOpenFormBtn, #pmOpenFormBtn, #rpOpenFormBtn")?.click();
                setTimeout(() => pb.querySelector("#ntCreateWrap, #pmCreateWrap, #rpCreateWrap, input")?.scrollIntoView({ block: "center", behavior: "smooth" }), 50);
            });
            return;
        }
        if (activeAdminHomeTab === "projects") {
            store.homeOpen = store.homeOpen || { mufta: true, allLines: false, prj: {}, pt: {}, sub: {} };
            store.homeOpen.pt = store.homeOpen.pt || {};
            store.homeVis = store.homeVis || { allLines: true, foSub: {} };
            store.homeVis.foSub = store.homeVis.foSub || {};
            store.config.bazaProjectOrder = Array.isArray(store.config.bazaProjectOrder) ? store.config.bazaProjectOrder : [];

            const isFoLineItem = it => Boolean(it && it.type === "line" && (
                /^cable(12|24|48)$/i.test(it.objType || "")
                || (Array.isArray(it.excelKeys) && it.excelKeys.some(k => /^fo(12|24|48)/i.test(k)))
            ));

            // Google Earth tipli yaddaş sırası ilə layihələri düz
            const orderArr = store.config.bazaProjectOrder;
            const orderedApprovedProjs = approvedProjs.slice().sort((a, b) => {
                const ia = orderArr.indexOf(a.id), ib = orderArr.indexOf(b.id);
                if (ia !== -1 && ib !== -1) return ia - ib;
                if (ia !== -1) return -1;
                if (ib !== -1) return 1;
                return String(a.name || "").localeCompare(String(b.name || ""));
            });

            // 1) ÜMUMİ MUFTALAR (⏳ İcrada olan | ✅ İcra olunan — hər qovluqda yandırıb-söndürmə xanası)
            store.homeOpen.mftNodes = store.homeOpen.mftNodes || {};
            const waitMuftas = muftas.filter(isWaitingMufta);
            const doneMuftas = muftas.filter(m => !isWaitingMufta(m));
            const waitVisCnt = waitMuftas.filter(m => m.visible !== false).length;
            const doneVisCnt = doneMuftas.filter(m => m.visible !== false).length;
            const waitIndet = waitVisCnt > 0 && waitVisCnt < waitMuftas.length;
            const doneIndet = doneVisCnt > 0 && doneVisCnt < doneMuftas.length;
            const muftaFolderHtml = `
                <div>
                    <div class="saha-node saha-node-proj" data-ah-mufta-toggle="waiting" style="border-left:3px solid #f59e0b">
                        <span class="saha-caret">${store.homeOpen.muftaWaiting !== false ? "▾" : "▸"}</span>
                        <input type="checkbox" id="ahWaitMuftaCb" ${waitVisCnt > 0 ? "checked" : ""} ${waitIndet ? 'data-indet="1"' : ""} title="İcrada olan muftaları göstər/gizlət">
                        <i class="fa-solid fa-hourglass-half" style="color:#fbbf24"></i>
                        <span class="saha-node-lbl">İcrada olan muftalar</span>
                        <span class="saha-sub-metric">${waitMuftas.length}</span>
                    </div>
                    ${store.homeOpen.muftaWaiting !== false ? buildMuftaTreeHtml(waitMuftas, "waiting", store.homeOpen.mftNodes) : ""}
                </div>
                <div>
                    <div class="saha-node saha-node-proj" data-ah-mufta-toggle="done" style="border-left:3px solid #22c55e">
                        <span class="saha-caret">${store.homeOpen.mufta !== false ? "▾" : "▸"}</span>
                        <input type="checkbox" id="ahDoneMuftaCb" ${doneVisCnt > 0 ? "checked" : ""} ${doneIndet ? 'data-indet="1"' : ""} title="İcra olunan muftaları göstər/gizlət">
                        <i class="fa-solid fa-circle-check" style="color:#4ade80"></i>
                        <span class="saha-node-lbl">İcra olunan muftalar</span>
                        <span class="saha-sub-metric">${doneMuftas.length}</span>
                    </div>
                    ${store.homeOpen.mufta !== false ? buildMuftaTreeHtml(doneMuftas, "done", store.homeOpen.mftNodes) : ""}
                </div>`;

            // 2) ÜMUMİ FO XƏTTLƏR (Yalnız FO-12 / FO-24 / FO-48 fiber-optik kabellər — qazıntı/elektrik olmadan!)
            const allFoLines = store.items.filter(it => it && it.sourceRole !== "optic" && (it.approvalStatus === "map_ok" || it.verified) && isFoLineItem(it));
            const totalFoM = Math.round(allFoLines.reduce((s, it) => s + lineMeters(it.coords), 0));
            const totalFoLbl = totalFoM >= 1000 ? `${(totalFoM / 1000).toFixed(2)} km` : `${totalFoM} m`;
            const foByType = new Map();
            allFoLines.forEach(it => {
                const sub = resolveSubGroup(it.objType, it.owner);
                if (!foByType.has(sub)) foByType.set(sub, []);
                foByType.get(sub).push(it);
            });
            const allLinesOpen = Boolean(store.homeOpen.allLines);
            const allLinesSubHtml = allLinesOpen ? `<div class="saha-node-sub">${Array.from(foByType.entries()).map(([subName, list]) => {
                const mSum = Math.round(list.reduce((s, it) => s + lineMeters(it.coords), 0));
                const mLbl = mSum >= 1000 ? `${(mSum / 1000).toFixed(2)} km` : `${mSum} m`;
                const subChecked = store.homeVis.allLines !== false && store.homeVis.foSub[subName] !== false;
                return `<div class="saha-node saha-node-subrow" data-ah-fly-linetype="${esc(subName)}" title="Klik: Bu FO kabelləri göstər">
                    <input type="checkbox" data-ah-fosub-cb="${esc(subName)}" ${subChecked ? "checked" : ""}>
                    ${inlineIconSvg(list[0].objType, list[0].owner)}
                    <span class="saha-node-lbl">${esc(subName)}</span>
                    <span class="saha-sub-metric">${mLbl}</span>
                </div>`;
            }).join("") || `<div style="color:#64748b;font-size:11px;padding:4px 8px">Təsdiqlənmiş FO kabel xətti yoxdur</div>`}</div>` : "";
            const allLinesFolderHtml = `
                <div>
                    <div class="saha-node saha-node-proj" data-ah-alllines-toggle="1" style="border-left:3px solid #38bdf8">
                        <span class="saha-caret">${allLinesOpen ? "▾" : "▸"}</span>
                        <input type="checkbox" id="ahAllLinesCb" ${store.homeVis.allLines !== false ? "checked" : ""} title="Bütün FO kabelləri xəritədə göstər/gizlət">
                        <i class="fa-solid fa-route" style="color:#38bdf8"></i>
                        <span class="saha-node-lbl">Ümumi FO Xətlər</span>
                        <span class="saha-sub-metric">${totalFoLbl}</span>
                    </div>
                    ${allLinesSubHtml}
                </div>`;

            // 3) ƏRAZİDƏN GƏLƏN LAYİHƏLƏR (Google Earth tipli dartma + silmə + hər qovluqda checkbox!)
            const approvedTreeHtml = orderedApprovedProjs.map(prj => {
                const its = store.items.filter(it => it.projectId === prj.id && it.sourceRole !== "optic" && (it.approvalStatus === "map_ok" || it.verified));
                const isOpen = Boolean(store.homeOpen.prj[prj.id]);

                const byPoint = new Map();
                its.forEach(it => {
                    const ptKey = (it.pointLabel || "").trim() || "Ümumi Nöqtə";
                    if (!byPoint.has(ptKey)) byPoint.set(ptKey, []);
                    byPoint.get(ptKey).push(it);
                });

                const pointsHtml = isOpen ? `<div class="saha-node-sub">${Array.from(byPoint.entries()).map(([ptName, ptItems]) => {
                    const ptStateKey = `${prj.id}||pt||${ptName}`;
                    const ptOpen = Boolean(store.homeOpen.pt[ptStateKey]);
                    const ptVisCnt = ptItems.filter(x => x.visible !== false).length;
                    const ptIndet = ptVisCnt > 0 && ptVisCnt < ptItems.length;
                    const groups = new Map();
                    ptItems.forEach(it => {
                        const sub = resolveSubGroup(it.objType, it.owner);
                        if (!groups.has(sub)) groups.set(sub, []);
                        groups.get(sub).push(it);
                    });
                    const orderedSubs = Array.from(groups.keys()).sort((a, b) => {
                        const ia = SUB_ORDER.indexOf(a), ib = SUB_ORDER.indexOf(b);
                        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
                    });
                    const subsHtml = ptOpen ? `<div class="saha-node-items" style="margin-left:12px">${orderedSubs.map(subName => {
                        const list = groups.get(subName);
                        const first = list[0];
                        const isLineG = OBJ_META[first.objType]?.kind === "line";
                        const metric = isLineG ? `${Math.round(list.reduce((s, it) => s + lineMeters(it.coords), 0))} m` : `${list.length}`;
                        const subKey = `${prj.id}||${ptName}||${subName}`;
                        const subOpen = Boolean(store.homeOpen.sub[subKey]);
                        const subVisCnt = list.filter(x => x.visible !== false).length;
                        const subIndet = subVisCnt > 0 && subVisCnt < list.length;
                        const itemsHtml = subOpen ? `<div class="saha-node-items">${list.map(it => `
                            <div class="saha-node saha-node-itemrow" data-ah-fly-item="${it.id}">
                                <input type="checkbox" data-item-cb="${it.id}" ${it.visible !== false ? "checked" : ""}>
                                ${inlineIconSvg(it.objType, it.owner)}
                                <span class="saha-node-lbl">${esc(it.name)}${it.type === "line" ? ` — ${Math.round(lineMeters(it.coords))} m` : ""}</span>
                            </div>`).join("")}</div>` : "";
                        return `<div>
                            <div class="saha-node saha-node-subrow" data-ah-sub-toggle="${esc(subKey)}">
                                <span class="saha-caret">${subOpen ? "▾" : "▸"}</span>
                                <input type="checkbox" data-ah-sub-cb="${esc(subKey)}" ${subVisCnt > 0 ? "checked" : ""} ${subIndet ? 'data-indet="1"' : ""}>
                                ${inlineIconSvg(first.objType, first.owner)}
                                <span class="saha-node-lbl">${esc(subName)}</span>
                                <span class="saha-sub-metric">${metric}</span>
                            </div>
                            ${itemsHtml}
                        </div>`;
                    }).join("")}</div>` : "";

                    return `<div>
                        <div class="saha-node saha-node-subrow" data-ah-pt-toggle="${esc(ptStateKey)}" data-ah-pt-prj="${prj.id}" data-ah-pt-name="${esc(ptName)}" title="2x klik: Bu nöqtəni xəritədə göstər">
                            <span class="saha-caret">${ptOpen ? "▾" : "▸"}</span>
                            <input type="checkbox" data-ah-pt-cb="${esc(ptStateKey)}" ${ptVisCnt > 0 ? "checked" : ""} ${ptIndet ? 'data-indet="1"' : ""}>
                            <i class="fa-solid fa-location-dot" style="color:#38bdf8;font-size:12px"></i>
                            <span class="saha-node-lbl">${esc(ptName)}</span>
                            <span class="saha-sub-metric">${ptItems.length}</span>
                        </div>
                        ${subsHtml}
                    </div>`;
                }).join("")}</div>` : "";

                return `<div class="baza-prj-wrap" data-baza-prj-id="${prj.id}" draggable="true">
                    <div class="saha-node saha-node-proj" data-ah-prj-toggle="${prj.id}" title="Dartıb sırala · 2x klik: Xəritədə göstər">
                        <span class="baza-drag-grip" title="Yuxarı / aşağı dart">⋮⋮</span>
                        <span class="saha-caret">${isOpen ? "▾" : "▸"}</span>
                        <input type="checkbox" data-ah-prj-cb="${prj.id}" ${prj.visible !== false ? "checked" : ""}>
                        <i class="fa-solid fa-folder" style="color:#4ade80"></i>
                        <span class="saha-node-lbl">${esc(prj.name)}</span>
                        <span class="baza-prj-acts">
                            ${canAdmin ? `<button class="saha-node-kmz" data-ah-inv-edit="${prj.id}" style="color:#38bdf8;border-color:rgba(56,189,248,0.45)" title="Xəritədə redaktə et">✏️</button>` : ""}
                            ${canKmz ? `<button class="saha-node-kmz" data-ah-kmz="${prj.id}" title="KMZ endir">KMZ</button>` : ""}
                            ${canAdmin ? `<button class="saha-node-del" data-ah-prj-del="${prj.id}" title="Layihəni Baza-dan sil"><i class="fa-solid fa-trash"></i></button>` : ""}
                        </span>
                    </div>
                    ${pointsHtml}
                </div>`;
            }).join("");

            body.innerHTML = `
                <div class="baza-sec-hdr"><span>🗄️ Ümumi Baza</span><small>Muftalar & FO Kabellər</small></div>
                <div style="display:flex;flex-direction:column;gap:5px">${muftaFolderHtml}${allLinesFolderHtml}</div>
                <div class="baza-sec-hdr" style="margin-top:10px"><span>📁 Ərazidən Gələn Layihələr</span><small>${orderedApprovedProjs.length} layihə · dartıb sırala</small></div>
                <div id="bazaPrjList" style="display:flex;flex-direction:column;gap:5px">${approvedTreeHtml || `<div style="color:#64748b;font-size:11.5px;padding:10px 6px">Ərazidən təsdiqlənmiş layihə hələ yoxdur.</div>`}</div>`;

            body.querySelectorAll("[data-indet='1']").forEach(cb => { cb.indeterminate = true; });
            bindPhotoClicks(body);

            // Mufta master qovluq checkbox-ları
            body.querySelector("#ahWaitMuftaCb")?.addEventListener("change", e => {
                e.stopPropagation();
                waitMuftas.forEach(m => { m.visible = e.target.checked; });
                saveStore(); refreshMap(); renderAdminHome();
            });
            body.querySelector("#ahDoneMuftaCb")?.addEventListener("change", e => {
                e.stopPropagation();
                doneMuftas.forEach(m => { m.visible = e.target.checked; });
                saveStore(); refreshMap(); renderAdminHome();
            });

            // Ümumi FO Xətlər qovluğu + alt-növ checkbox-ları + növə uçuş
            body.querySelector("[data-ah-alllines-toggle]")?.addEventListener("click", e => {
                if (e.target.closest("input,button")) return;
                store.homeOpen.allLines = !store.homeOpen.allLines;
                saveStore(); renderAdminHome();
            });
            body.querySelector("#ahAllLinesCb")?.addEventListener("change", e => {
                e.stopPropagation();
                store.homeVis.allLines = e.target.checked;
                Array.from(foByType.keys()).forEach(k => { store.homeVis.foSub[k] = e.target.checked; });
                saveStore(); refreshMap(); renderAdminHome();
            });
            body.querySelectorAll("[data-ah-fosub-cb]").forEach(cb => cb.onchange = e => {
                e.stopPropagation();
                const sub = cb.dataset.ahFosubCb;
                store.homeVis.foSub[sub] = cb.checked;
                if (cb.checked) store.homeVis.allLines = true;
                saveStore(); refreshMap(); renderAdminHome();
            });
            body.querySelectorAll("[data-ah-fly-linetype]").forEach(r => r.onclick = e => {
                if (e.target.closest("input,button")) return;
                const sub = r.dataset.ahFlyLinetype;
                flyToItemsList(allFoLines.filter(it => resolveSubGroup(it.objType, it.owner) === sub));
            });

            // Layihə → Nöqtə/TŞ və Alt-qovluq checkbox-ları
            body.querySelectorAll("[data-ah-pt-cb]").forEach(cb => cb.onchange = e => {
                e.stopPropagation();
                const [pid, , ptName] = cb.dataset.ahPtCb.split("||");
                store.items.forEach(it => {
                    if (it.projectId === pid && it.sourceRole !== "optic" && ((it.pointLabel || "").trim() || "Ümumi Nöqtə") === ptName) {
                        it.visible = cb.checked;
                    }
                });
                saveStore(); refreshMap(); renderAdminHome();
            });
            body.querySelectorAll("[data-ah-sub-cb]").forEach(cb => cb.onchange = e => {
                e.stopPropagation();
                const [pid, ptName, subName] = cb.dataset.ahSubCb.split("||");
                store.items.forEach(it => {
                    if (it.projectId === pid && it.sourceRole !== "optic" && ((it.pointLabel || "").trim() || "Ümumi Nöqtə") === ptName && resolveSubGroup(it.objType, it.owner) === subName) {
                        it.visible = cb.checked;
                    }
                });
                saveStore(); refreshMap(); renderAdminHome();
            });

            // Google Earth tipli Drag & Drop sıralama (Layihələri yuxarı/aşağı dart)
            let dragPrjId = null;
            body.querySelectorAll(".baza-prj-wrap").forEach(wrap => {
                wrap.addEventListener("dragstart", e => {
                    dragPrjId = wrap.dataset.bazaPrjId;
                    wrap.classList.add("baza-dragging");
                    try { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", dragPrjId); } catch (_) {}
                });
                wrap.addEventListener("dragend", () => {
                    dragPrjId = null;
                    body.querySelectorAll(".baza-prj-wrap").forEach(w => w.classList.remove("baza-dragging", "baza-drop-target"));
                });
                wrap.addEventListener("dragover", e => {
                    if (!dragPrjId || dragPrjId === wrap.dataset.bazaPrjId) return;
                    e.preventDefault();
                    body.querySelectorAll(".baza-prj-wrap").forEach(w => w.classList.remove("baza-drop-target"));
                    wrap.classList.add("baza-drop-target");
                });
                wrap.addEventListener("drop", e => {
                    e.preventDefault();
                    const targetId = wrap.dataset.bazaPrjId;
                    if (!dragPrjId || !targetId || dragPrjId === targetId) return;
                    const ids = orderedApprovedProjs.map(p => p.id);
                    const fromIdx = ids.indexOf(dragPrjId);
                    const toIdx = ids.indexOf(targetId);
                    if (fromIdx === -1 || toIdx === -1) return;
                    ids.splice(fromIdx, 1);
                    ids.splice(toIdx, 0, dragPrjId);
                    store.config.bazaProjectOrder = ids;
                    saveStore();
                    renderAdminHome();
                });
            });

            // Layihəni Baza-dan silmə (Google Earth tipli)
            body.querySelectorAll("[data-ah-prj-del]").forEach(b => b.onclick = async e => {
                e.stopPropagation();
                const pid = b.dataset.ahPrjDel;
                const prj = store.projects.find(p => p.id === pid);
                const prjIts = store.items.filter(it => it.projectId === pid && it.sourceRole !== "optic");
                if (!prj || !confirm(`"${prj.name}" layihəsi və içindəki ${prjIts.length} obyekt Baza-dan silinsin?`)) return;
                const db = getDbApi();
                if (db && navigator.onLine && db.deleteFieldInventoryItem) {
                    await Promise.all(prjIts.map(it => db.deleteFieldInventoryItem(it.id).catch(() => {})));
                }
                store.items = store.items.filter(it => !(it.projectId === pid && it.sourceRole !== "optic"));
                store.projects = store.projects.filter(p => p.id !== pid);
                store.config.bazaProjectOrder = (store.config.bazaProjectOrder || []).filter(id => id !== pid);
                saveStore(); renderAdminHome(); refreshMap();
                notify(`🗑️ "${prj.name}" Baza-dan silindi`, "success");
            });

            body.querySelectorAll("[data-ah-prj-toggle]").forEach(row => {
                row.onclick = e => {
                    if (e.target.closest("input,button")) return;
                    const k = row.dataset.ahPrjToggle;
                    store.homeOpen.prj[k] = !store.homeOpen.prj[k];
                    saveStore(); renderAdminHome();
                };
                // 2x klik: Bütün layihəni ümumi xəritədə göstər!
                row.ondblclick = e => {
                    if (e.target.closest("input,button")) return;
                    const k = row.dataset.ahPrjToggle;
                    flyToItemsList(store.items.filter(it => it.projectId === k && it.sourceRole !== "optic"));
                };
            });
            body.querySelectorAll("[data-ah-pt-toggle]").forEach(row => {
                row.onclick = e => {
                    if (e.target.closest("input,button")) return;
                    const k = row.dataset.ahPtToggle;
                    store.homeOpen.pt[k] = !store.homeOpen.pt[k];
                    saveStore(); renderAdminHome();
                };
                row.ondblclick = e => {
                    if (e.target.closest("input,button")) return;
                    const pid = row.dataset.ahPtPrj, pnm = row.dataset.ahPtName;
                    flyToItemsList(store.items.filter(it => it.projectId === pid && ((it.pointLabel || "").trim() || "Ümumi Nöqtə") === pnm));
                };
            });
            body.querySelectorAll("[data-ah-inv-edit]").forEach(b => b.onclick = e => {
                e.stopPropagation();
                startAdminInventoryMapEdit(b.dataset.ahInvEdit);
            });
            body.querySelectorAll("[data-ah-sub-toggle]").forEach(row => row.onclick = e => {
                if (e.target.closest("input,button")) return;
                const k = row.dataset.ahSubToggle;
                store.homeOpen.sub[k] = !store.homeOpen.sub[k];
                saveStore(); renderAdminHome();
            });
            body.querySelectorAll("[data-ah-mufta-toggle]").forEach(row => row.onclick = e => {
                if (e.target.closest("input,button")) return;
                if (row.dataset.ahMuftaToggle === "waiting") store.homeOpen.muftaWaiting = store.homeOpen.muftaWaiting === false;
                else store.homeOpen.mufta = store.homeOpen.mufta === false;
                saveStore(); renderAdminHome();
            });
            body.querySelectorAll("[data-mft-tree-toggle]").forEach(row => row.onclick = e => {
                if (e.target.closest("input,button")) return;
                const k = row.dataset.mftTreeToggle;
                store.homeOpen.mftNodes[k] = k.includes("||p||") ? (store.homeOpen.mftNodes[k] === false) : !store.homeOpen.mftNodes[k];
                saveStore(); renderAdminHome();
            });
            body.querySelectorAll("[data-mft-card]").forEach(row => row.onclick = e => {
                if (e.target.closest("input,button")) return;
                openMuftaDetailCard(row.dataset.mftCard);
            });
            body.querySelectorAll("[data-item-cb]").forEach(cb => cb.onchange = e => {
                e.stopPropagation();
                const it = store.items.find(x => x.id === cb.dataset.itemCb);
                if (it) { it.visible = cb.checked; saveStore(); refreshMap(); renderAdminHome(); }
            });
            body.querySelectorAll("[data-item-del]").forEach(b => b.onclick = e => {
                e.stopPropagation();
                const it = store.items.find(x => x.id === b.dataset.itemDel);
                if (!it || !canModifyItem(it)) return;
                if (!confirm(`"${it.name}" silinsin?`)) return;
                if (it.fromDb) syncDbDelete(it.id);
                store.items = store.items.filter(x => x.id !== it.id);
                saveStore(); renderAdminHome(); refreshMap();
            });
            body.querySelectorAll("[data-ah-prj-cb]").forEach(cb => cb.onchange = e => {
                e.stopPropagation();
                const p = store.projects.find(x => x.id === cb.dataset.ahPrjCb);
                if (p) { p.visible = cb.checked; saveStore(); refreshMap(); }
            });
            body.querySelectorAll("[data-ah-item-cb]").forEach(cb => cb.onchange = e => {
                e.stopPropagation();
                const it = store.items.find(x => x.id === cb.dataset.ahItemCb);
                if (it) { it.visible = cb.checked; saveStore(); refreshMap(); renderAdminHome(); }
            });
            body.querySelectorAll("[data-ah-fly-item]").forEach(row => row.onclick = e => {
                if (e.target.closest("input,button,img,a")) return;
                const it = store.items.find(x => x.id === row.dataset.ahFlyItem);
                if (it) flyHomeToItem(it);
            });
            body.querySelectorAll("[data-ah-fly-pmo]").forEach(b => b.onclick = () => {
                const p = donePmoProjs.find(x => String(x.id) === String(b.dataset.ahFlyPmo));
                if (!p || !window.map) return;
                collapseHomeDrawer();
                const bd = new maplibregl.LngLatBounds();
                (p.items || []).forEach(r => {
                    const sps = (r.isPmoRayon && r.pmoRayon && Array.isArray(r.pmoRayon.subPoints)) ? r.pmoRayon.subPoints : [r];
                    sps.forEach(sp => {
                        if (Array.isArray(sp.coords) && sp.coords.length === 2 && typeof sp.coords[0] === "number") bd.extend([sp.coords[1], sp.coords[0]]);
                    });
                });
                if (!bd.isEmpty()) window.map.fitBounds(bd, { padding: 70, maxZoom: 15, duration: 700 });
            });
            body.querySelectorAll("[data-ah-kmz]").forEach(b => b.onclick = e => { e.stopPropagation(); exportToKmz(b.dataset.ahKmz); });
            // Sağ klik / uzun basma menyusu (köhnə Baza qovluqları — Mənim Xəritəm ilə eyni üslubda)
            const openPrjMenu = (row, x, y) => {
                const pid = row.dataset.ahPrjToggle;
                const prj = store.projects.find(p => p.id === pid);
                if (!prj || !window.BCG_GIS_LIB?.openCustomMenu) return;
                const wrap = row.closest(".baza-prj-wrap");
                const its = store.items.filter(it => it.projectId === pid && it.sourceRole !== "optic" && (it.approvalStatus === "map_ok" || it.verified));
                window.BCG_GIS_LIB.openCustomMenu(x, y, [
                    { icon: "fa-location-crosshairs", label: "Xəritədə bax", fn: () => row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })) },
                    { icon: "fa-file-export", label: "KMZ ixrac", fn: () => exportToKmz(pid), disabled: !canKmz },
                    "-",
                    { icon: "fa-copy", label: "📋 Mənim Xəritəmə kopyala", disabled: !canAdmin, fn: () => window.BCG_GIS_LIB.importObjects(prj.name, its.map(it => ({ name: it.name, type: it.type, coords: it.coords, objType: it.objType, owner: it.owner, group: (it.pointLabel || "").trim() }))) },
                    { icon: "fa-pen", label: "Xəritədə redaktə et", disabled: !canAdmin, fn: () => wrap?.querySelector("[data-ah-inv-edit]")?.click() },
                    "-",
                    { icon: "fa-trash", label: "Baza-dan sil", danger: true, disabled: !canAdmin, fn: () => wrap?.querySelector("[data-ah-prj-del]")?.click() }
                ]);
            };
            body.querySelectorAll("[data-ah-prj-toggle]").forEach(row => {
                row.addEventListener("contextmenu", e => { e.preventDefault(); openPrjMenu(row, e.clientX, e.clientY); });
                let lp = null;
                row.addEventListener("touchstart", e => { const t = e.touches[0]; lp = setTimeout(() => openPrjMenu(row, t.clientX, t.clientY), 550); }, { passive: true });
                ["touchend", "touchmove", "touchcancel"].forEach(ev => row.addEventListener(ev, () => clearTimeout(lp), { passive: true }));
            });
            // 🌍 BAZA = YALNIZ "Mənim Xəritəm" + "Müvəqqəti Yerlər" (Google Earth tipli). Ümumi Baza və Ərazidən gələnlər
            // artıq Mənim Xəritəm içində CANLI qovluqlar kimidir (window.BCG_SAHA_BRIDGE vasitəsilə).
            if (window.BCG_GIS_LIB) {
                body.innerHTML = "";
                const glHost = document.createElement("div");
                glHost.className = "gl-host";
                body.appendChild(glHost);
                window.BCG_GIS_LIB.mount(glHost);
            }
        } else if (activeAdminHomeTab === "pending") {
            // TƏSDİQ TABI: Yalnız sahə mühəndislərindən gələn təsdiq gözləyən layihələr (hər nöqtə üzrə ayrı material siyahısı ilə!)
            body.innerHTML = pendingProjs.length ? pendingProjs.map(prj => {
                const its = store.items.filter(it => it.projectId === prj.id && it.sourceRole !== "optic" && it.approvalStatus !== "map_ok" && !it.verified);
                const byPt = new Map();
                its.forEach(it => {
                    const ptNm = (it.pointLabel || "").trim() || "Ümumi Nöqtə";
                    if (!byPt.has(ptNm)) byPt.set(ptNm, []);
                    byPt.get(ptNm).push(it);
                });
                const ptsBreakdown = Array.from(byPt.entries()).map(([ptNm, list]) => {
                    const g = summarizeSurveyItems(list).map(([k, v]) => `<span class="ah-chip">${esc(k)}: <b>${v.val}${v.unit === "m" ? " m" : ""}</b></span>`).join("");
                    return `<div data-ah-pend-pt="${esc(prj.id)}||${esc(ptNm)}" title="Kliklə: Xəritədə bu nöqtəyə bax" style="margin-top:4px;padding:6px 8px;border-radius:7px;background:rgba(2,6,23,0.42);border:1px solid rgba(56,189,248,0.22);cursor:pointer">
                        <div style="display:flex;justify-content:space-between;align-items:center;font-size:11.5px;font-weight:700;color:#7dd3fc;margin-bottom:3px"><span>📍 ${esc(ptNm)} (${list.length})</span><small style="color:#38bdf8;font-weight:600">Xəritədə bax →</small></div>
                        <div class="ah-chips">${g}</div>
                    </div>`;
                }).join("");
                const authors = [...new Set(its.map(x => x.createdByName || x.createdBy).filter(Boolean))].join(", ") || "—";
                const allPhotos = its.flatMap(x => normalizePhotoUrls(x.photoUrls));
                return `<div class="ah-card">
                    <div class="ah-card-top">
                        <strong>📁 ${esc(prj.name)}</strong>
                        <span class="ah-badge pend">${its.length} gözləyir</span>
                    </div>
                    <small style="color:#94a3b8">👤 ${esc(authors)} · ${byPt.size} nöqtə</small>
                    ${ptsBreakdown}
                    ${renderPhotoStrip(allPhotos)}
                    <div class="ah-actions">
                        <button class="saha-foot-btn" data-ah-open="${prj.id}" style="color:#38bdf8;border-color:rgba(56,189,248,0.45)"><i class="fa-solid fa-map-location-dot"></i> Xəritədə Bax</button>
                        ${canAdmin ? `<button class="saha-foot-btn primary" data-ah-ok="${prj.id}"><i class="fa-solid fa-check"></i> Təsdiqlə</button>` : ""}
                        ${canKmz ? `<button class="saha-foot-btn" data-ah-kmz="${prj.id}"><i class="fa-solid fa-file-zipper"></i> KMZ</button>` : ""}
                    </div>
                </div>`;
            }).join("") : `<div style="color:#94a3b8;padding:14px">Təsdiq gözləyən sahə layihəsi yoxdur.</div>`;

            bindPhotoClicks(body);
            body.querySelectorAll("[data-ah-open]").forEach(b => b.onclick = () => {
                const pendIts = store.items.filter(it => it.projectId === b.dataset.ahOpen && it.sourceRole !== "optic" && it.approvalStatus !== "map_ok" && !it.verified);
                if (pendIts.length) {
                    refreshMap();
                    flyToItemsList(pendIts);
                }
            });
            body.querySelectorAll("[data-ah-pend-pt]").forEach(card => card.onclick = () => {
                const [pid, ptNm] = card.dataset.ahPendPt.split("||");
                const pendIts = store.items.filter(it => it.projectId === pid && it.sourceRole !== "optic" && it.approvalStatus !== "map_ok" && !it.verified && ((it.pointLabel || "").trim() || "Ümumi Nöqtə") === ptNm);
                if (pendIts.length) {
                    refreshMap();
                    flyToItemsList(pendIts);
                }
            });
            body.querySelectorAll("[data-ah-ok]").forEach(b => b.onclick = async () => {
                const pid = b.dataset.ahOk;
                const prj = store.projects.find(p => p.id === pid);
                const its = store.items.filter(it => it.projectId === pid);
                if (prj) prj.verified = true;
                its.forEach(it => { it.verified = true; it.approvalStatus = "map_ok"; });
                saveStore();
                for (const it of its) { if (it.fromDb) syncDbUpdate(it.id, { approval_status: "map_ok" }); }
                renderAdminHome(); renderLeftTree(); refreshMap();
                notify(`"${prj?.name}" təsdiqləndi və Baza-ya keçirildi ✓`, "success");
            });
            body.querySelectorAll("[data-ah-kmz]").forEach(b => b.onclick = () => exportToKmz(b.dataset.ahKmz));
        } else if (activeAdminHomeTab === "surveys" && rbac().can("viewSurvey")) {
            // 📁 NÖQTƏ TƏYİNİ — 3 SƏVİYYƏLİ CHECKBOX AĞACI: Layihə → Nöqtə / TŞ → Alt-qovluqlar
            store.surveyOpen = store.surveyOpen || { proj: {}, pt: {} };
            store.surveyVis = store.surveyVis || { proj: {}, sub: {} };

            if (!surveys.length) {
                body.innerHTML = `<div style="color:#94a3b8;padding:14px">Hələ <b>Nöqtə Təyini (İlkin Baxış)</b> qeydi yoxdur.</div>`;
            } else {
                const byProj = new Map();
                surveys.forEach(sv => {
                    const pName = sv.project_title || "Ümumi";
                    if (!byProj.has(pName)) byProj.set(pName, []);
                    byProj.get(pName).push(sv);
                });

                body.innerHTML = Array.from(byProj.entries()).map(([pName, svList]) => {
                    const pOpen = store.surveyOpen.proj[pName] !== false;
                    const pVis = store.surveyVis.proj[pName] !== false;

                    const ptsHtml = pOpen ? `<div class="saha-node-sub">${svList.map(sv => {
                        const ptOpen = Boolean(store.surveyOpen.pt[sv.id]);
                        const ptVis = sv.visible !== false;
                        const groups = new Map();
                        (sv.items || []).forEach(it => {
                            const sub = resolveSubGroup(it.objType, it.owner);
                            if (!groups.has(sub)) groups.set(sub, []);
                            groups.get(sub).push(it);
                        });
                        const orderedSubs = Array.from(groups.keys()).sort((a, b) => {
                            const ia = SUB_ORDER.indexOf(a), ib = SUB_ORDER.indexOf(b);
                            return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
                        });

                        const cat = window.BCG_SURVEY_CATALOG;
                        const unpacked = cat ? cat.unpackNoteMaterials(sv.note) : { text: sv.note || "", materials: {} };
                        const svMats = Object.keys(unpacked.materials || {}).length
                            ? unpacked.materials
                            : (cat ? cat.computeAutoMaterials(sv.items || [], lineMeters) : {});
                        const matSummaryHtml = cat ? cat.GROUPS.map(g => {
                            const filled = cat.ITEMS.filter(ci => ci.group === g.id && (Number(svMats[ci.key]) || 0) > 0);
                            if (!filled.length) return "";
                            return `<div style="margin-top:4px;padding-top:4px;border-top:1px dashed rgba(148,163,184,0.22)">
                                <div style="font-size:10.5px;font-weight:700;color:#67e8f9;margin-bottom:2px">${esc(g.title)}</div>
                                ${filled.map(ci => `<div style="display:flex;justify-content:space-between;gap:8px;font-size:11px;line-height:1.45;color:#e2e8f0">
                                    <span style="overflow:hidden;text-overflow:ellipsis">${esc(ci.label)}</span>
                                    <b style="color:#4ade80;white-space:nowrap">${svMats[ci.key]} ${esc(ci.unit)}</b>
                                </div>`).join("")}
                            </div>`;
                        }).filter(Boolean).join("") : "";

                        const subsHtml = ptOpen ? `
                            <div style="margin:4px 0 4px 16px;padding:7px 9px;border-radius:8px;background:rgba(8,25,42,0.65);border:1px solid rgba(34,211,238,0.28);font-size:11px;color:#cbd5e1">
                                ${matSummaryHtml ? `<div><b style="color:#fde68a">📋 Materiallar:</b>${matSummaryHtml}</div>` : `<div style="color:#94a3b8">Material qeyd olunmayıb</div>`}
                                ${unpacked.text ? `<div style="color:#cbd5e1;margin-top:5px;padding-top:4px;border-top:1px solid rgba(148,163,184,0.2)"><b>Qeyd:</b> ${esc(unpacked.text)}</div>` : ""}
                                <small style="display:block;margin-top:4px;color:#64748b">👤 ${esc(sv.created_by_name || sv.created_by || "—")} · 🕒 ${fmtTs(sv.created_at)}</small>
                                ${renderPhotoStrip(sv.photo_urls)}
                                ${canEditSv ? `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:6px">
                                    <button class="saha-node-kmz" data-sv-meta="${sv.id}" title="Ad və materialların redaktəsi">✏️ Məlumat</button>
                                    <button class="saha-node-kmz" data-sv-maped="${sv.id}" style="color:#22d3ee;border-color:#22d3ee" title="Xəritədə sürüşdür / əlavə et / sil">📍 Xəritədə düzəlt</button>
                                    <button class="saha-node-kmz" data-sv-csv="${sv.id}" style="color:#4ade80;border-color:#4ade80">CSV</button>
                                    <button class="saha-node-kmz" data-sv-kmz="${sv.id}">KMZ</button>
                                    <button class="saha-node-del" data-sv-del="${sv.id}" title="Sil"><i class="fa-solid fa-trash"></i></button>
                                </div>` : ""}
                            </div>
                            <div class="saha-node-items" style="margin-left:14px">${orderedSubs.map(subName => {
                                const list = groups.get(subName);
                                const first = list[0];
                                const isLn = OBJ_META[first.objType]?.kind === "line";
                                const metric = isLn ? `${Math.round(list.reduce((s, it) => s + lineMeters(it.coords), 0))} m` : `${list.length}`;
                                const subKey = `${sv.id}||${subName}`;
                                const subVis = store.surveyVis.sub[subKey] !== false;
                                return `<div class="saha-node saha-node-subrow" data-sv-fly-sub="${esc(subKey)}">
                                    <input type="checkbox" data-sv-sub-cb="${esc(subKey)}" ${subVis ? "checked" : ""}>
                                    ${inlineIconSvg(first.objType, first.owner)}
                                    <span class="saha-node-lbl">${esc(subName)}</span>
                                    <span class="saha-sub-metric">${metric}</span>
                                </div>`;
                            }).join("")}</div>` : "";

                        return `<div>
                            <div class="saha-node saha-node-subrow" data-sv-pt-toggle="${sv.id}">
                                <span class="saha-caret">${ptOpen ? "▾" : "▸"}</span>
                                <input type="checkbox" data-sv-pt-cb="${sv.id}" ${ptVis ? "checked" : ""}>
                                <i class="fa-solid fa-location-dot" style="color:#22d3ee"></i>
                                <span class="saha-node-lbl">${esc(sv.point_name)}</span>
                                <span class="saha-sub-metric">${(sv.items || []).length}</span>
                            </div>
                            ${subsHtml}
                        </div>`;
                    }).join("")}</div>` : "";

                    return `<div>
                        <div class="saha-node saha-node-proj" data-sv-proj-toggle="${esc(pName)}">
                            <span class="saha-caret">${pOpen ? "▾" : "▸"}</span>
                            <input type="checkbox" data-sv-proj-cb="${esc(pName)}" ${pVis ? "checked" : ""}>
                            <i class="fa-solid fa-folder" style="color:#22d3ee"></i>
                            <span class="saha-node-lbl">${esc(pName)} (${svList.length})</span>
                            ${canEditSv ? `<button class="saha-node-kmz" data-sv-proj-csv="${esc(pName)}" title="Bütün layihənin material CSV-si" style="color:#4ade80;border-color:#4ade80">CSV</button>` : ""}
                            ${canEditSv ? `<button class="saha-node-kmz" data-sv-proj-kmz="${esc(pName)}" title="Bütün layihənin KMZ-si">KMZ</button>` : ""}
                        </div>
                        ${ptsHtml}
                    </div>`;
                }).join("");

                bindPhotoClicks(body);
                body.querySelectorAll("[data-sv-proj-toggle]").forEach(r => r.onclick = e => {
                    if (e.target.closest("input,button")) return;
                    const k = r.dataset.svProjToggle;
                    store.surveyOpen.proj[k] = store.surveyOpen.proj[k] === false;
                    saveStore(); renderAdminHome();
                });
                body.querySelectorAll("[data-sv-proj-cb]").forEach(cb => cb.onchange = e => {
                    e.stopPropagation();
                    store.surveyVis.proj[cb.dataset.svProjCb] = cb.checked;
                    saveStore(); refreshMap();
                });
                body.querySelectorAll("[data-sv-pt-toggle]").forEach(r => r.onclick = e => {
                    if (e.target.closest("input,button")) return;
                    const id = r.dataset.svPtToggle;
                    store.surveyOpen.pt[id] = !store.surveyOpen.pt[id];
                    saveStore(); renderAdminHome();
                    const sv = surveys.find(s => s.id === id);
                    if (sv && store.surveyOpen.pt[id]) {
                        if (sv.items?.length) flyHomeToItem(sv.items[0]);
                        else if (Number.isFinite(Number(sv.lat)) && Number.isFinite(Number(sv.lng))) window.map?.flyTo({ center: [Number(sv.lng), Number(sv.lat)], zoom: 17, duration: 650 });
                    }
                });
                body.querySelectorAll("[data-sv-pt-cb]").forEach(cb => cb.onchange = e => {
                    e.stopPropagation();
                    const sv = surveys.find(s => s.id === cb.dataset.svPtCb);
                    if (sv) { sv.visible = cb.checked; saveStore(); refreshMap(); }
                });
                body.querySelectorAll("[data-sv-sub-cb]").forEach(cb => cb.onchange = e => {
                    e.stopPropagation();
                    store.surveyVis.sub[cb.dataset.svSubCb] = cb.checked;
                    saveStore(); refreshMap();
                });
                body.querySelectorAll("[data-sv-fly-sub]").forEach(r => r.onclick = e => {
                    if (e.target.closest("input,button")) return;
                    const [sid, sub] = r.dataset.svFlySub.split("||");
                    const sv = surveys.find(s => s.id === sid);
                    const hit = (sv?.items || []).find(it => resolveSubGroup(it.objType, it.owner) === sub);
                    if (hit) flyHomeToItem(hit);
                });
                if (canEditSv) {
                    body.querySelectorAll("[data-sv-meta]").forEach(b => b.onclick = e => { e.stopPropagation(); openSurveyMetaEditModal(b.dataset.svMeta); });
                    body.querySelectorAll("[data-sv-maped]").forEach(b => b.onclick = e => { e.stopPropagation(); startAdminSurveyMapEdit(b.dataset.svMaped); });
                    body.querySelectorAll("[data-sv-csv]").forEach(b => b.onclick = e => {
                        e.stopPropagation();
                        const sv = surveys.find(s => s.id === b.dataset.svCsv);
                        if (sv) exportSurveyCsv([sv], sv.point_name);
                    });
                    body.querySelectorAll("[data-sv-kmz]").forEach(b => b.onclick = e => {
                        e.stopPropagation();
                        const sv = surveys.find(s => s.id === b.dataset.svKmz);
                        if (sv) exportSurveyKmz([sv], sv.point_name);
                    });
                    body.querySelectorAll("[data-sv-proj-csv]").forEach(b => b.onclick = e => {
                        e.stopPropagation();
                        const pName = b.dataset.svProjCsv;
                        exportSurveyCsv(surveys.filter(s => (s.project_title || "Ümumi") === pName), pName);
                    });
                    body.querySelectorAll("[data-sv-proj-kmz]").forEach(b => b.onclick = e => {
                        e.stopPropagation();
                        const pName = b.dataset.svProjKmz;
                        exportSurveyKmz(surveys.filter(s => (s.project_title || "Ümumi") === pName), pName);
                    });
                    body.querySelectorAll("[data-sv-del]").forEach(b => b.onclick = async e => {
                        e.stopPropagation();
                        const id = b.dataset.svDel;
                        const sv = surveys.find(s => s.id === id);
                        if (!sv || !confirm(`"${sv.point_name}" ilkin sxemi silinsin?`)) return;
                        const db = getDbApi();
                        if (db && navigator.onLine && db.deleteSiteSurvey) {
                            try { await db.deleteSiteSurvey(id); } catch (_) { queueOfflineOp({ kind: "survey_delete", id }); }
                        } else { queueOfflineOp({ kind: "survey_delete", id }); }
                        store.surveys = (store.surveys || []).filter(s => s.id !== id);
                        saveStore(); renderAdminHome(); refreshMap();
                        notify("Nöqtə təyini silindi", "info");
                    });
                }
            }
        } else {
            store.homeOpen = store.homeOpen || { prj: {}, pt: {}, sub: {}, svPrj: {}, svPt: {}, mufta: true, muftaWaiting: true, mftNodes: {} };
            store.homeOpen.flt = store.homeOpen.flt || { red: true, orange: true, done: false, logs: false };
            const fltOpen = store.homeOpen.flt;
            const today = new Date().toISOString().slice(0, 10);
            const todayLogs = (store.journal || []).filter(j => j.date === today);
            const redFaults = activeFaults.filter(f => getFaultStage(f) !== "fo_pulled");
            const orangeFaults = activeFaults.filter(f => getFaultStage(f) === "fo_pulled");

            const renderActiveFaultCard = f => {
                const photoStrip = renderPhotoStrip(f.before_photos);
                const { text: cleanNote, route: fRoute } = unpackFaultNote(f.note);
                const isFo = getFaultStage(f) === "fo_pulled";
                const routeBadge = fRoute ? `<div style="color:#fbbf24;font-weight:700;font-size:11px;margin-top:2px">📏 Çəkiləcək xətt: ${Math.round(lineMeters(fRoute))} m</div>` : "";
                return `<div class="ah-card fault" style="${isFo ? "border-color:rgba(245,158,11,0.75);background:rgba(120,53,15,0.45)" : ""}">
                    <div class="ah-card-top">
                        <strong>${isFo ? "🟠 FO Çəkildi" : "🔴 Qəza"} · ${esc(f.tsh_no || "Ünvan")}</strong>
                        <span class="ah-badge ${isFo ? "pend" : "red"}">${isFo ? "OPTİKÇİDƏ" : "FO GÖZLƏYİR"}</span>
                    </div>
                    <small style="color:${isFo ? "#fde68a" : "#fca5a5"}">👤 ${esc(f.reported_by_name || f.reported_by || "Optikçi")} · 🕒 ${fmtTs(f.reported_at)}</small>
                    <div style="font-size:11.5px;color:#f1f5f9">
                        <b>Material:</b> ${esc(f.needed_material || "—")}<br>
                        <b>Qeyd:</b> ${esc(cleanNote || "—")}
                        ${routeBadge}
                    </div>
                    ${photoStrip}
                    <div class="ah-actions">
                        <button class="saha-foot-btn" data-ah-fly-flt="${f.id}"><i class="fa-solid fa-location-dot"></i> Göstər</button>
                        <button class="saha-foot-btn ${isFo ? "primary" : "warn-btn"}" data-ah-res-flt="${f.id}"><i class="fa-solid ${isFo ? "fa-check-double" : "fa-bolt"}"></i> ${isFo ? "🟢 Hazırdır" : "🟠 FO çəkildi"}</button>
                    </div>
                </div>`;
            };

            const renderResolvedFaultCard = f => {
                const isNew = isUnseenResolved(f);
                const { text: cleanNote } = unpackFaultNote(f.note);
                const { clean: resNote } = unpackFaultStage(f.resolve_note);
                const photos = [...(Array.isArray(f.before_photos) ? f.before_photos : []), ...(Array.isArray(f.after_photos) ? f.after_photos : [])];
                const photoStrip = renderPhotoStrip(photos);
                return `<div class="ah-card resolved-flt${isNew ? " ah-flt-pulse-green" : ""}">
                    <div class="ah-card-top">
                        <strong>🟢 ${esc(f.tsh_no || "Ünvan")}</strong>
                        ${isNew ? `<span class="ah-new-pill">✨ YENİ</span>` : `<span class="ah-badge ok">Arxiv</span>`}
                    </div>
                    <small style="color:#86efac">
                        ✅ Tamamladı: <b>${esc(f.resolved_by_name || f.resolved_by || "Optikçi")}</b> · 🕒 ${fmtTs(f.resolved_at)}<br>
                        <span style="color:#94a3b8">🔴 Bildirdi: ${esc(f.reported_by_name || f.reported_by || "Optikçi")} · ${fmtTs(f.reported_at)}</span>
                    </small>
                    <div style="font-size:11.5px;color:#e2e8f0">
                        ${cleanNote ? `<b>Qəza:</b> ${esc(cleanNote)}<br>` : ""}
                        ${resNote ? `<b>Tamamlanma:</b> ${esc(resNote)}` : ""}
                    </div>
                    ${photoStrip}
                    <div class="ah-actions">
                        <button class="saha-foot-btn" data-ah-fly-arch-flt="${f.id}"><i class="fa-solid fa-location-dot"></i> Xəritədə bax</button>
                        ${isNew ? `<button class="saha-foot-btn primary" data-ah-seen-flt="${f.id}"><i class="fa-solid fa-check"></i> Gördüm</button>` : ""}
                    </div>
                </div>`;
            };

            const redFolderHtml = `
                <div>
                    <div class="saha-node saha-node-proj${redFaults.length ? " active-proj" : ""}" data-ah-flt-folder="red" style="border-left-color:#ef4444">
                        <span class="saha-caret">${fltOpen.red !== false ? "▾" : "▸"}</span>
                        <i class="fa-solid fa-triangle-exclamation" style="color:#f87171"></i>
                        <span class="saha-node-lbl">🔴 Aktiv Qəzalar (FO gözləyir)</span>
                        <span class="saha-sub-metric">${redFaults.length}</span>
                    </div>
                    ${fltOpen.red !== false ? `<div style="display:flex;flex-direction:column;gap:6px;padding:6px 0 2px">${redFaults.length ? redFaults.map(renderActiveFaultCard).join("") : `<div style="color:#94a3b8;font-size:11.5px;padding:4px 10px">Aktiv qəza yoxdur.</div>`}</div>` : ""}
                </div>`;

            const orangeFolderHtml = `
                <div style="margin-top:4px">
                    <div class="saha-node saha-node-proj${orangeFaults.length ? " active-proj" : ""}" data-ah-flt-folder="orange" style="border-left-color:#f59e0b">
                        <span class="saha-caret">${fltOpen.orange !== false ? "▾" : "▸"}</span>
                        <i class="fa-solid fa-bolt" style="color:#fbbf24"></i>
                        <span class="saha-node-lbl">🟠 İcrada olan (FO çəkildi)</span>
                        <span class="saha-sub-metric">${orangeFaults.length}</span>
                    </div>
                    ${fltOpen.orange !== false ? `<div style="display:flex;flex-direction:column;gap:6px;padding:6px 0 2px">${orangeFaults.length ? orangeFaults.map(renderActiveFaultCard).join("") : `<div style="color:#94a3b8;font-size:11.5px;padding:4px 10px">FO çəkilmiş gözləyən qəza yoxdur.</div>`}</div>` : ""}
                </div>`;

            const doneExpanded = fltOpen.done === true || (unseenResolved.length > 0 && fltOpen.done !== false);
            const doneFolderHtml = `
                <div style="margin-top:4px">
                    <div class="saha-node saha-node-proj${unseenResolved.length ? " ah-flt-pulse-green" : ""}" data-ah-flt-folder="done" style="border-left-color:#22c55e">
                        <span class="saha-caret">${doneExpanded ? "▾" : "▸"}</span>
                        <i class="fa-solid fa-box-archive" style="color:#4ade80"></i>
                        <span class="saha-node-lbl">🟢 Tamamlandı (Qəza Arxivi)</span>
                        ${unseenResolved.length ? `<span class="ah-new-pill">✨ ${unseenResolved.length} YENİ</span>` : ""}
                        <span class="saha-sub-metric">${resolvedFaults.length}</span>
                    </div>
                    ${doneExpanded ? `<div style="display:flex;flex-direction:column;gap:6px;padding:6px 0 2px">
                        ${unseenResolved.length > 1 ? `<button class="saha-foot-btn primary" data-ah-seen-all="1" style="height:30px;font-size:11px"><i class="fa-solid fa-check-double"></i> Hamısını gördüm (${unseenResolved.length})</button>` : ""}
                        ${resolvedFaults.length ? resolvedFaults.slice(0, 60).map(renderResolvedFaultCard).join("") : `<div style="color:#94a3b8;font-size:11.5px;padding:4px 10px">Tamamlanmış qəza arxivi boşdur.</div>`}
                    </div>` : ""}
                </div>`;

            const logsFolderHtml = todayLogs.length ? `
                <div style="margin-top:4px">
                    <div class="saha-node saha-node-proj" data-ah-flt-folder="logs" style="border-left-color:#38bdf8">
                        <span class="saha-caret">${fltOpen.logs === true ? "▾" : "▸"}</span>
                        <i class="fa-solid fa-clipboard-list" style="color:#38bdf8"></i>
                        <span class="saha-node-lbl">📋 Gündəlik İşlər (Bugün)</span>
                        <span class="saha-sub-metric">${todayLogs.length}</span>
                    </div>
                    ${fltOpen.logs === true ? `<div style="display:flex;flex-direction:column;gap:6px;padding:6px 0 2px">${todayLogs.map(j => `<div class="ah-card">
                        <div class="ah-card-top"><strong>📋 ${esc(j.projectName)}</strong><span class="ah-badge ok">Gündəlik</span></div>
                        <small style="color:#94a3b8">👤 ${esc(j.engineer)} · 🕒 ${esc(j.time)}</small>
                        <div style="font-size:11.5px;color:#e2e8f0">${esc(j.materials || "—")}</div>
                    </div>`).join("")}</div>` : ""}
                </div>` : "";

            body.innerHTML = redFolderHtml + orangeFolderHtml + doneFolderHtml + logsFolderHtml;

            bindPhotoClicks(body);

            const markSeenFaultIds = ids => {
                const cur = new Set(Array.isArray(store.seenResolvedFaultIds) ? store.seenResolvedFaultIds : []);
                ids.forEach(id => { if (id) cur.add(id); });
                store.seenResolvedFaultIds = Array.from(cur).slice(-300);
                saveStore();
                renderAdminHome();
            };

            body.querySelectorAll("[data-ah-flt-folder]").forEach(row => row.onclick = () => {
                const k = row.dataset.ahFltFolder;
                if (k === "done") fltOpen.done = !doneExpanded;
                else fltOpen[k] = fltOpen[k] === false ? true : (fltOpen[k] === true ? false : (k === "logs"));
                saveStore();
                renderAdminHome();
            });

            // Qəzaya baxanda Sahə rejiminə KEÇMİR — birbaşa HOME xəritəsində göstərir!
            body.querySelectorAll("[data-ah-fly-flt]").forEach(b => b.onclick = () => {
                const flt = activeFaults.find(x => x.id === b.dataset.ahFlyFlt);
                if (!flt || !window.map) return;
                collapseHomeDrawer();
                window.map.flyTo({ center: [Number(flt.lng), Number(flt.lat)], zoom: 17.5, duration: 650 });
            });
            body.querySelectorAll("[data-ah-res-flt]").forEach(b => b.onclick = () => openFaultDetailModal(b.dataset.ahResFlt));
            body.querySelectorAll("[data-ah-fly-arch-flt]").forEach(b => b.onclick = () => {
                const flt = resolvedFaults.find(x => x.id === b.dataset.ahFlyArchFlt);
                if (!flt) return;
                if (isUnseenResolved(flt)) markSeenFaultIds([flt.id]);
                if (window.map && Number.isFinite(Number(flt.lat)) && Number.isFinite(Number(flt.lng))) {
                    collapseHomeDrawer();
                    window.map.flyTo({ center: [Number(flt.lng), Number(flt.lat)], zoom: 17.5, duration: 650 });
                }
            });
            body.querySelectorAll("[data-ah-seen-flt]").forEach(b => b.onclick = () => markSeenFaultIds([b.dataset.ahSeenFlt]));
            const seenAllBtn = body.querySelector("[data-ah-seen-all]");
            if (seenAllBtn) seenAllBtn.onclick = () => markSeenFaultIds(unseenResolved.map(f => f.id));
        }
    }

    /* ========================================================================
       KÖRPÜ: "Mənim Xəritəm" (js/gis-library.js) ↔ Sahə bazası (field_inventory)
       Ərazidən gələn təsdiqli layihələr, muftalar və FO xətlər Mənim Xəritəmdə CANLI qovluq kimi görünür.
       ======================================================================== */
    const bridgeIsFo = it => Boolean(it && it.type === "line" && (/^cable(12|24|48)$/i.test(it.objType || "") || (Array.isArray(it.excelKeys) && it.excelKeys.some(k => /^fo(12|24|48)/i.test(k)))));
    const bridgeIconCache = new Map();
    // Xəritədəki ilə EYNİ ikon/rəng (Baza siyahısında dairə yox, real ikon görünsün)
    function bridgeVisual(it) {
        const meta = getObjMeta(it.objType);
        const cat = window.BCG_SURVEY_CATALOG;
        const firstEx = (cat && Array.isArray(it.excelKeys) && it.excelKeys.length) ? cat.BY_KEY.get(it.excelKeys[0]) : null;
        const ovr = itemColorOverride(it);
        const typeLabel = isMuftaItemObj(it) ? (meta.label || "Mufta") : (firstEx?.name || firstEx?.short || meta.label || resolveSubGroup(it.objType, it.owner));
        if (it.type === "line") return { typeLabel, meters: Math.round(lineMeters(it.coords || [])), color: ovr || firstEx?.color || meta.color || "#3b82f6", dash: firstEx ? Boolean(firstEx.dash) : Boolean(meta.dash) };
        if (it.type === "polygon") return { typeLabel, color: ovr || meta.color || "#38bdf8" };
        let shape, own, col;
        if (isMuftaItemObj(it)) {
            const w = isWaitingMufta(it);
            shape = meta.shape || "triangle"; own = w ? "bcg" : (it.owner || "bcg"); col = w ? "#f59e0b" : (meta.bcgColor || "#FFFFFF");
        } else {
            shape = firstEx?.shape || meta.shape || "square"; own = it.owner || "bcg"; col = ovr || firstEx?.color || meta.bcgColor || "#FFFFFF";
        }
        const key = `${shape}|${own}|${col}`;
        if (!bridgeIconCache.has(key)) {
            try { bridgeIconCache.set(key, renderPointIconCanvas(shape, own, 40, col).toDataURL("image/png")); } catch (_) { bridgeIconCache.set(key, ""); }
        }
        return { typeLabel, icon: bridgeIconCache.get(key), color: col };
    }
    const bridgeSimple = it => ({ id: it.id, name: it.name, type: it.type, objType: it.objType, owner: it.owner, coords: it.coords, group: (it.pointLabel || "").trim(), waiting: isMuftaItemObj(it) ? isWaitingMufta(it) : undefined, ...bridgeVisual(it) });
    const bridgeApproved = it => it.sourceRole !== "optic" && !isMuftaItemObj(it) && (it.approvalStatus === "map_ok" || it.verified);
    window.BCG_SAHA_BRIDGE = {
        openRecentMuftas: () => openRecentMuftasWin(),
        recentMuftaUnseen: () => { try { return recentMuftaUnseenCount(); } catch (_) { return 0; } },
        isAdmin: () => rbac().can("verifyMap"),
        fieldProjects() {
            return store.projects
                .filter(p => p.pmoId !== "optic_mufta" && p.name !== "Optik Muftalar")
                .filter(p => store.items.some(it => it.projectId === p.id && bridgeApproved(it)))
                .map(p => ({ id: p.id, name: p.name, visible: p.visible !== false }));
        },
        projectItems: id => store.items.filter(it => it.projectId === id && bridgeApproved(it)).map(bridgeSimple),
        muftaItems: status => store.items.filter(it => isMuftaItemObj(it) && (status === "waiting" ? isWaitingMufta(it) : !isWaitingMufta(it))).map(it => ({ ...bridgeSimple(it), group: "" })),
        // Google Earth tipli "Xüsusiyyətlər" üçün tam məlumat
        itemInfo(id) {
            const it = store.items.find(x => x.id === id);
            if (!it) return null;
            const prj = store.projects.find(p => p.id === it.projectId);
            const { text, meta } = unpackMuftaMeta(it.note);
            const v = bridgeVisual(it);
            const isMft = isMuftaItemObj(it);
            return {
                id: it.id, name: it.name || "", type: it.type, typeLabel: v.typeLabel, color: v.color, icon: v.icon || "",
                customColor: itemColorOverride(it), note: text || "", coords: it.coords,
                meters: it.type === "line" ? Math.round(lineMeters(it.coords || [])) : 0,
                area: it.type === "polygon" ? Math.round(polyAreaM2(it.coords || [])) : 0,
                projectName: prj?.name || "", pointLabel: isMft ? (meta.fedPoints || it.pointLabel || "") : (it.pointLabel || ""),
                isMufta: isMft, waiting: isMft ? isWaitingMufta(it) : undefined,
                author: it.createdByName || it.createdBy || meta.placedBy || "", createdAt: it.createdAt || meta.placedAt || "",
                canEdit: rbac().can("verifyMap")
            };
        },
        updateItem(id, patch) {
            const it = store.items.find(x => x.id === id);
            if (!it || !rbac().can("verifyMap")) return false;
            const { text, meta } = unpackMuftaMeta(it.note);
            const dbPatch = {};
            const before = { name: it.name, note: it.note, coords: it.coords }; // Ctrl+Z (HOME) üçün
            if (typeof patch.name === "string" && patch.name.trim() && patch.name.trim() !== it.name) { it.name = patch.name.trim(); dbPatch.label = it.name; }
            if ("color" in patch || "note" in patch) {
                const nm = { ...meta };
                if ("color" in patch) { if (patch.color) nm.color = patch.color; else delete nm.color; }
                const nt = "note" in patch ? String(patch.note || "").trim() : text;
                const packed = Object.keys(nm).length ? packMuftaMeta(nt, nm) : nt;
                if (packed !== it.note) { it.note = packed; dbPatch.note = packed; }
            }
            if (Array.isArray(patch.coords)) {
                if (!assertInsideAzerbaijan(it.type, patch.coords).ok) return false;
                it.coords = patch.coords;
                dbPatch.coords = it.coords;
                dbPatch.length_m = it.type === "line" ? Math.round(lineMeters(it.coords)) : 0;
            }
            if (Object.keys(dbPatch).length && it.fromDb) syncDbUpdate(it.id, dbPatch);
            if (Object.keys(dbPatch).length && window.BCG_UNDO) window.BCG_UNDO.push(() => {
                const x = store.items.find(y => y.id === id);
                if (!x) return;
                const back = {};
                if ("label" in dbPatch) { x.name = before.name; back.label = before.name; }
                if ("note" in dbPatch) { x.note = before.note; back.note = before.note; }
                if ("coords" in dbPatch) { x.coords = before.coords; back.coords = before.coords; back.length_m = x.type === "line" ? Math.round(lineMeters(x.coords || [])) : 0; }
                if (x.fromDb && Object.keys(back).length) syncDbUpdate(x.id, back);
                saveStore(); refreshMap();
                try { window.BCG_GIS_LIB?.refresh?.(); } catch (_) {}
                notify("↩ Son dəyişiklik geri qaytarıldı", "success");
            }, "saha-bridge");
            saveStore(); refreshMap();
            return true;
        },
        deleteItem(id) {
            const it = store.items.find(x => x.id === id);
            if (!it || !rbac().can("verifyMap")) return false;
            if (it.fromDb) syncDbDelete(it.id);
            store.items = store.items.filter(x => x.id !== id);
            saveStore(); refreshMap();
            return true;
        },
        editItemOnMap(id) {
            const it = store.items.find(x => x.id === id);
            if (!it) return;
            if (isMuftaItemObj(it)) return openMuftaDetailCard(id);
            startAdminInventoryMapEdit(it.projectId);
            setTimeout(() => { try { selectItem(id, true); } catch (_) {} }, 250);
        },
        openSplice: id => openMuftaSpliceEditorModal(id),
        foLineItems: () => store.items.filter(it => bridgeIsFo(it) && bridgeApproved(it)).map(bridgeSimple),
        setProjectVisible(id, v) {
            const p = store.projects.find(x => x.id === id);
            if (!p || (p.visible !== false) === Boolean(v)) return;
            p.visible = Boolean(v); saveStore(); refreshMap();
        },
        setMuftasVisible(status, v) {
            let ch = false;
            store.items.forEach(it => {
                if (!isMuftaItemObj(it) || (status === "waiting") !== isWaitingMufta(it)) return;
                if ((it.visible !== false) !== Boolean(v)) { it.visible = Boolean(v); ch = true; }
            });
            if (ch) { saveStore(); refreshMap(); }
        },
        setFoLinesVisible(v) {
            store.homeVis = store.homeVis || {};
            if ((store.homeVis.allLines !== false) === Boolean(v)) return;
            store.homeVis.allLines = Boolean(v); saveStore(); refreshMap();
        },
        flyToItems(ids) { const set = new Set(ids || []); flyToItemsList(store.items.filter(it => set.has(it.id))); },
        openItem(id) {
            const it = store.items.find(x => x.id === id);
            if (!it) return;
            if (isMuftaItemObj(it)) { if (Array.isArray(it.coords)) window.map?.flyTo({ center: it.coords, zoom: Math.max(window.map.getZoom(), 16.5), duration: 600 }); setTimeout(() => showMuftaPopup(id), 650); }
            else flyToItemsList([it]);
        },
        editProject: id => startAdminInventoryMapEdit(id),
        exportProjectKmz: id => exportToKmz(id),
        renameProject(id, name) {
            const p = store.projects.find(x => x.id === id);
            if (!p || !name) return;
            p.name = name;
            store.items.filter(it => it.projectId === id).forEach(it => { if (it.fromDb) syncDbUpdate(it.id, { project_title: name }); });
            saveStore(); refreshMap();
        },
        async deleteProject(id) {
            const its = store.items.filter(it => it.projectId === id && it.sourceRole !== "optic");
            its.forEach(it => { if (it.fromDb) syncDbDelete(it.id); }); // əvvəl bazadan silinmirdi (mövcud olmayan funksiya çağırılırdı)
            store.items = store.items.filter(it => !(it.projectId === id && it.sourceRole !== "optic"));
            store.projects = store.projects.filter(p => p.id !== id);
            saveStore(); refreshMap();
            return its.length;
        }
    };

    /* v205: Nöqtə Təyini qaralaması İSTİFADƏÇİYƏ AİDDİR — eyni brauzerdə başqa hesabla girəndə
       əvvəlkinin çəkdikləri görünmür (hər hesabın öz qaralaması ayrıca saxlanır, geri girəndə qayıdır) */
    function ensureDraftOwner() {
        if (isRolePreview()) return;
        const me = String(rbac().getUserEmail() || "").trim().toLowerCase();
        if (!me) return;
        const owner = String(store.draftOwner || (store.surveyDraftItems || []).find(x => x && x.createdBy)?.createdBy || "").trim().toLowerCase();
        if (owner === me) return;
        store.draftsByUser = store.draftsByUser || {};
        if (owner || (store.surveyDraftItems || []).length) {
            store.draftsByUser[owner || "__unknown__"] = {
                survey: store.surveyDraftItems || [],
                byLink: store.surveyDraftsByLink || {},
                svLink: store.config?.svLink || null
            };
        }
        const mine = store.draftsByUser[me] || {};
        store.surveyDraftItems = mine.survey || [];
        store.surveyDraftsByLink = mine.byLink || {};
        store.config.svLink = mine.svLink || null;
        delete store.draftsByUser[me];
        store.draftOwner = me;
        const pjInp = document.getElementById("sahaSurveyProjInp"), ptInp = document.getElementById("sahaSurveyPtInp");
        if (pjInp) pjInp.value = ""; if (ptInp) ptInp.value = "";
        saveStore();
    }
    function applySahaRoleUI() {
        ensureDraftOwner();
        const r = rbac().getRole();
        const isSvMode = rt.sahaSubmode === "survey" && rbac().can("viewSurvey");
        const sendBtn = document.getElementById("sahaSendFieldBtn");
        const sendSvBtn = document.getElementById("sahaSendSurveyBtn");
        const openHomeSvBtn = document.getElementById("sahaOpenHomeSurveysBtn");
        const permitReqBtn = document.getElementById("sahaPermitReqBtn");
        const backFieldBtn = document.getElementById("ahBackFieldBtn");
        const muftaBtn = document.getElementById("sahaOpticMuftaBtn");
        const faultBtn = document.getElementById("sahaOpticFaultBtn");
        const jrnBtn = document.getElementById("sahaJournalBtn");
        const impBtn = document.getElementById("sahaImportKmzBtn");
        const expBtn = document.getElementById("sahaExportKmz");
        if (sendBtn) sendBtn.hidden = !rbac().can("fieldSubmit") || isSvMode;
        if (sendSvBtn) sendSvBtn.hidden = !rbac().can("submitSurvey") || !isSvMode;
        if (permitReqBtn) permitReqBtn.hidden = r === "optic" || (!rbac().can("fieldSubmit") && !rbac().can("verifyMap"));
        if (openHomeSvBtn) openHomeSvBtn.hidden = !(r === "field" && rbac().can("viewSurvey")) || surveyOnly();
        if (backFieldBtn) backFieldBtn.hidden = r !== "field" || surveyOnly();
        document.body.classList.toggle("bcg-survey-only", surveyOnly());
        { // v211: ayrı Status / HOME linki
            const locked = appLockMode();
            document.body.classList.toggle("bcg-app-locked", Boolean(locked));
            if (locked) enforceAppLock();
        }
        // v215: sayt Status-da açılanda (rejim dəyişmir → setWorkspaceMode erkən qayıdır) ⋮⋮⋮ Alətlər + istifadəçi düyməsi də yaransın
        const syncChipSoon = () => { if (!sahaDomReady) return setTimeout(syncChipSoon, 150); if (rt.mode === "status" || rt.mode === "admin_home") { try { syncHomeUserChip(); } catch (_) {} try { syncBarThemeToggle(); } catch (_) {} } }; // v233: ☀️ Açıq / 🌙 Tünd seçimi də ilk açılışda yaransın
        syncChipSoon(); setTimeout(syncChipSoon, 1500);
        try { placeStatusTools(rt.mode); } catch (_) {} // v210: ilk açılışda da Status zolağı (🚗 Maşınlar və s.) qurulsun
        { // v196: Avicom link rejimi səhifə yenilənəndə də qalır
            const lk = store.config?.svLink;
            document.body.classList.toggle("saha-sv-link", Boolean(lk));
            if (lk) {
                const pjInp = document.getElementById("sahaSurveyProjInp"), ptInp = document.getElementById("sahaSurveyPtInp");
                if (pjInp && !pjInp.value) pjInp.value = linkProjTitle(lk);
                if (ptInp && !ptInp.value) ptInp.value = linkPtName(lk);
            }
        }
        if (surveyOnly() && permitReqBtn) permitReqBtn.hidden = true;
        if (muftaBtn) muftaBtn.hidden = true;
        if (faultBtn) faultBtn.hidden = true;
        if (jrnBtn) {
            jrnBtn.hidden = !rbac().can("viewJournal") || isSvMode;
            jrnBtn.innerHTML = r === "pmo"
                ? `<i class="fa-solid fa-table"></i> Jurnal & Excel`
                : (r === "optic" ? `<i class="fa-solid fa-box-archive"></i> Qəza Arxivi`
                : (r === "field" ? `<i class="fa-solid fa-clock-rotate-left"></i> Qeydlərim` : `<i class="fa-solid fa-book"></i> Jurnal (Baxış)`));
        }
        if (impBtn) impBtn.hidden = !rbac().can("kmzManage") || isSvMode;
        if (expBtn) expBtn.hidden = !rbac().can("kmzExport") || isSvMode;
        updateOfflineQueueBtn();

        // Mühəndis (field) və Optikçi (optic) giriş edən kimi Sahə açılır (field yalnız Nöqtə Təyini baxışı üçün HOME-a keçə bilər)
        if (r === "optic") {
            if (rt.mode !== "field") setWorkspaceMode("field");
            else { document.body.dataset.workspaceMode = "field"; if (typeof window.drawRoutes === "function") window.drawRoutes(); refreshMap(); }
            try { if (typeof tools !== "undefined") tools.setScope?.("optic"); } catch (_) {}
            try { applyModeLayerVisibility(); } catch (_) {}
        } else if (r === "field") {
            if (rt.mode === "status" || (surveyOnly() && rt.mode !== "field")) setWorkspaceMode("field");
            if (surveyOnly() && rt.sahaSubmode !== "survey") { setSahaSubmode("survey"); return; } // setSahaSubmode → applySahaRoleUI yenidən çağırılır
        }
        setTimeout(applySurveyLink, 700);
        applySunMode(sunPref);
        renderRefSurveyCard();
        renderLeftTree();
        if (rt.mode === "admin_home") renderAdminHome();
        // Rol təyin olunan kimi (admin / pmo / view / optic) push abunəsini yenilə və 🔔 düyməsini göstər
        const npBtn = document.getElementById("ahNotifPermBtn");
        if (npBtn) npBtn.hidden = !rbac().can("viewHome");
        const manualRefBtn = document.getElementById("sahaManualRefreshBtn");
        if (manualRefBtn) {
            manualRefBtn.onclick = async () => {
                const ico = manualRefBtn.querySelector("i");
                if (ico) ico.classList.add("fa-spin");
                await pullSupabaseFieldData();
                if (ico) ico.classList.remove("fa-spin");
                notify("Bazadan yeniləndi ✓", "info");
            };
        }
        const optPushBtn = document.getElementById("sahaOpticPushBtn");
        if (optPushBtn) optPushBtn.hidden = r !== "optic" && r !== "field";
        if ((rbac().can("viewHome") || r === "optic" || r === "field") && window.BCG_APP_LOCK !== "status" && typeof Notification !== "undefined" && Notification.permission === "granted") {
            subscribeOfficePush(true); // v214: ayrıca Status linki HOME push-una abunə olmur
        }
        // Sahə / Optikçi: hava xəbərdarlığı DÜZGÜN yerə gəlsin — sayt açıq olduqca hər 30 dəq telefonun yeri yenilənir
        if ((r === "optic" || r === "field") && !window.__bcgLocTimer && typeof Notification !== "undefined") {
            window.__bcgLocTimer = setInterval(() => { if (Notification.permission === "granted" && !document.hidden) subscribeOfficePush(true); }, 30 * 60 * 1000);
        }
    }

    /* ========================================================================
       8) HAZIR KMZ İXRACI (LAYİHƏ → ALT-QOVLUQ + AĞ BOŞ / QARA DOLU PNG İKON)
       ======================================================================== */
    async function exportToKmz(onlyProjectId = null) {
        try {
            const JSZip = await window.__pmoEnsureJSZip?.().catch(() => window.JSZip);
            if (!JSZip) throw new Error("JSZip yüklənə bilmədi");
            const zip = new JSZip();
            const styles = new Map();

            const getStyleId = it => {
                const meta = getObjMeta(it.objType);
                if (it.type === "point") {
                    const own = it.owner === "other" ? "other" : "bcg";
                    const bCol = own === "other" ? "other" : String(meta.bcgColor || "#FFFFFF").replace("#", "");
                    const sid = `st_pt_${meta.shape || "square"}_${bCol}`;
                    if (!styles.has(sid)) {
                        const fn = `files/${sid}.png`;
                        const b64 = renderPointIconCanvas(meta.shape || "square", own, 48, meta.bcgColor || "#FFFFFF").toDataURL("image/png").split(",")[1];
                        zip.file(fn, b64, { base64: true });
                        styles.set(sid, `<Style id="${sid}"><IconStyle><scale>0.85</scale><Icon><href>${fn}</href></Icon></IconStyle></Style>`);
                    }
                    return sid;
                } else {
                    const sid = `st_ln_${it.objType}`;
                    if (!styles.has(sid)) {
                        const col = meta.color || "#3b82f6";
                        styles.set(sid, `<Style id="${sid}"><LineStyle><color>${hexToKmlColor(col, "ff")}</color><width>${meta.width || 3.5}</width></LineStyle><PolyStyle><color>${hexToKmlColor(col, "44")}</color></PolyStyle></Style>`);
                    }
                    return sid;
                }
            };

            const projs = onlyProjectId ? store.projects.filter(p => p.id === onlyProjectId) : store.projects.filter(p => p.visible !== false);
            const foldersXml = projs.map(prj => {
                const pItems = store.items.filter(it => it.projectId === prj.id && it.visible !== false);
                if (!pItems.length) return "";
                const groups = new Map();
                pItems.forEach(it => {
                    const sub = resolveSubGroup(it.objType, it.owner);
                    if (!groups.has(sub)) groups.set(sub, []);
                    groups.get(sub).push(it);
                });
                const subsXml = Array.from(groups.entries()).map(([subName, list]) => {
                    const pms = list.map(it => {
                        const sid = getStyleId(it);
                        let geom = "";
                        if (it.type === "point") geom = `<Point><coordinates>${it.coords[0]},${it.coords[1]},0</coordinates></Point>`;
                        else if (it.type === "polygon") {
                            const ring = [...it.coords, it.coords[0]];
                            geom = `<Polygon><outerBoundaryIs><LinearRing><coordinates>${ring.map(c => `${c[0]},${c[1]},0`).join(" ")}</coordinates></LinearRing></outerBoundaryIs></Polygon>`;
                        } else {
                            geom = `<LineString><tessellate>1</tessellate><coordinates>${it.coords.map(c => `${c[0]},${c[1]},0`).join(" ")}</coordinates></LineString>`;
                        }
                        const lbl = it.type === "line" ? `${it.name} (${Math.round(lineMeters(it.coords))} m)` : it.name;
                        return `<Placemark><name>${esc(lbl)}</name><styleUrl>#${sid}</styleUrl>${geom}</Placemark>`;
                    }).join("");
                    return `<Folder><name>${esc(subName)}</name>${pms}</Folder>`;
                }).join("");
                return `<Folder><name>${esc(prj.name)}</name>${subsXml}</Folder>`;
            }).join("");

            const kml = `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>BCG Sahə KMZ</name>\n${Array.from(styles.values()).join("\n")}\n${foldersXml}\n</Document></kml>`;
            zip.file("doc.kml", kml);
            // MIME tipi mütləq application/vnd.google-earth.kmz olmalıdır ki, telefon .zip kimi yox, adi .kmz kimi yükləsin
            const rawBlob = await zip.generateAsync({ type: "blob", mimeType: "application/vnd.google-earth.kmz", compression: "DEFLATE" });
            const blob = new Blob([rawBlob], { type: "application/vnd.google-earth.kmz" });
            const fname = `${(onlyProjectId ? (store.projects.find(p => p.id === onlyProjectId)?.name || "Layihe") : "BCG_Saha").replace(/[^\w\-]+/g, "_")}.kmz`;
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = fname;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(a.href), 5000);
            notify(`Hazır KMZ endirildi: ${fname}`, "success");
        } catch (err) {
            notify(`KMZ xətası: ${err.message}`, "error");
        }
    }

    /* ========================================================================
       9) REJİM KEÇİDİ (Status | Sahə — TAM İZOLYASİYA + KAMERA YADDAŞI)
       ======================================================================== */
    /* ---------- HOME: bütün pəncərələrdə eyni Google Earth ağac görünüşü + sadə üst zolaq ---------- */
    const HOME_FOLDER_SVG = open => open
        ? `<svg class="gl-fsvg" viewBox="0 0 18 16" aria-hidden="true"><path d="M1.5 13.5V3.2h4.6l1.3 1.5h7v2.4" fill="#9fb0c2" stroke="#3f4f61" stroke-linejoin="round"/><path d="M1.5 13.5l2.6-6.4h12.4l-2.6 6.4z" fill="#c9d4df" stroke="#3f4f61" stroke-linejoin="round"/></svg>`
        : `<svg class="gl-fsvg" viewBox="0 0 18 16" aria-hidden="true"><path d="M1.5 3.2h4.6l1.3 1.5h8.9v8.8H1.5z" fill="#a9b8c8" stroke="#3f4f61" stroke-linejoin="round"/><path d="M1.5 6.2h14.8" stroke="#3f4f61" stroke-opacity=".55"/></svg>`;
    function treeifyHomeBody() {
        const body = document.getElementById("ahBody");
        if (!body || (body.querySelector(".gl-host") && !body.classList.contains("ah-stacked"))) return; // alt-alta bölmələrdə də ağac görünüşü
        body.classList.add("ah-tree-mode");
        body.querySelectorAll(".saha-caret").forEach(c => {
            const t = c.textContent.trim();
            if (t === "▾") c.textContent = "▼"; else if (t === "▸") c.textContent = "▶";
        });
        body.querySelectorAll(".ah-card-top strong").forEach(t => { if (!t.title) t.title = t.textContent.trim(); });
        body.querySelectorAll(".saha-node").forEach(row => {
            const caret = row.querySelector(":scope > .saha-caret");
            if (row.style.borderLeft) row.style.borderLeft = "";
            if (!caret || !/[▼▶]/.test(caret.textContent) || row.querySelector(":scope > .gl-fsvg")) return;
            const svg = HOME_FOLDER_SVG(caret.textContent.includes("▼"));
            const ic = row.querySelector(":scope > i.fa-solid, :scope > i.fa-regular");
            if (ic) ic.outerHTML = svg;
            else (row.querySelector(":scope > input[type=checkbox]") || caret).insertAdjacentHTML("afterend", svg);
        });
    }
    // HOME: loqo + ad görünür; köməkçi alətlər loqoya yığılıb — loqoya klik → açılır, yenə klik / kənara klik → bağlanır
    function bindBrandMenu() {
        const brand = document.querySelector(".appbar .brand");
        if (!brand || brand.__ahMenu) return;
        brand.__ahMenu = true;
        brand.setAttribute("role", "button");
        brand.setAttribute("tabindex", "0");
        brand.title = "Alətlər menyusu";
        const toggle = e => {
            return; // v154: alətlər yalnız sağdakı 9 nöqtəli düymədədir — loqo menyu açmır
            if (rt.mode !== "admin_home") return;
            e.stopPropagation();
            const ta = document.getElementById("topActions");
            const open = ta?.classList.toggle("open");
            brand.classList.toggle("open", Boolean(open));
            brand.setAttribute("aria-expanded", String(Boolean(open)));
        };
        brand.addEventListener("click", toggle);
        brand.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(e); } });
        document.addEventListener("click", e => {
            if (rt.mode !== "admin_home") return;
            const ta = document.getElementById("topActions");
            if (ta?.classList.contains("open") && !e.target.closest("#topActions, .appbar .brand, .theme-menu")) { ta.classList.remove("open"); brand.classList.remove("open"); }
        });
    }
    // Köməkçi alətlər (Təsdiq, Qəza, Nöqtə Təyini, Tapşırıq, İcazə, Təmir-Bərpa, Maşınlar, 🔔, 🔄) — geniş ekranda
    // loqo olan YUXARI zolağa daşınır; Baza solda paneldə qalır. Dar ekranda (≤ 860px) əvvəlki yerində qalır.
    const HOME_TOOL_SEL = '[data-ahtab="pending"], [data-ahtab="daily"], [data-ahtab="surveys"], [data-ahtab="tasks"], [data-ahtab="permits"], #ahOpenRepairsBtn, #ahGpsVehiclesBtn, #ahGpsAvicomBtn, #ahGpsFindBtn, #ahNotifPermBtn, #ahRefreshBtn';
    function placeHomeTools() {
        const bar = document.querySelector(".appbar"), tabs = document.getElementById("ahTabs");
        if (!bar || !tabs) return;
        let host = document.getElementById("ahBarTools");
        if (!host) {
            host = document.createElement("div");
            host.id = "ahBarTools";
            host.className = "ah-bar-tools";
            host.setAttribute("role", "toolbar");
            const rail = document.getElementById("modeRail");
            (rail || bar.querySelector(".brand"))?.after(host);
            window.addEventListener("resize", () => { clearTimeout(placeHomeTools._t); placeHomeTools._t = setTimeout(placeHomeTools, 150); });
        }
        const wide = window.innerWidth > 860;
        host.querySelectorAll(".ah-tab").forEach(b => { if (!b.title) b.title = b.textContent.replace(/\s+/g, " ").replace(/\d+$/, "").trim(); });
        tabs.querySelectorAll(HOME_TOOL_SEL).forEach(b => { if (!b.title) b.title = b.textContent.replace(/\s+/g, " ").replace(/\d+$/, "").trim(); });
        if (wide) tabs.querySelectorAll(HOME_TOOL_SEL).forEach(b => host.appendChild(b));
        else host.querySelectorAll(HOME_TOOL_SEL).forEach(b => tabs.appendChild(b));
        document.body.classList.toggle("ah-tools-in-bar", wide);
    }
    /* v187: STATUS yuxarı zolağı = HOME kimi. Görünən: 🔔 Bildirişlər · İmport · Çap/Export; qalanı sağdakı ⋮⋮⋮ menyusunda.
       Rejimdən çıxanda düymələr öz yerinə (⋮⋮⋮ menyusuna) qaytarılır. */
    const ST_BAR_IDS = ["pmoNotifBtn", "importBtn", "printBtn"];
    function placeStatusTools(mode) {
        const bar = document.querySelector(".appbar");
        if (!bar) return;
        let host = document.getElementById("stBarTools");
        if (!host) {
            host = document.createElement("div");
            host.id = "stBarTools";
            host.className = "st-bar-tools";
        }
        { // v210: həmişə yuxarı zolaqda, rejim düymələrinin (və ya loqonun) dərhal yanında
            const rail = document.getElementById("modeRail");
            const anchor = (rail && rail.closest(".appbar")) ? rail : bar.querySelector(".brand");
            if (anchor && host.previousElementSibling !== anchor) anchor.after(host);
        }
        // v210: 🚗 Maşınlar — Status zolağında (hələlik yalnız admin; görünməni gps-vehicles.js idarə edir)
        if (!document.getElementById("stGpsVehiclesBtn")) {
            const vb = document.createElement("button");
            vb.type = "button";
            vb.id = "stGpsVehiclesBtn";
            vb.className = "bar-item st-gps-btn";
            vb.hidden = true;
            vb.title = "Maşınların canlı GPS mövqeyini xəritədə göstər / gizlət";
            vb.innerHTML = `<i class="fa-solid fa-car-side"></i><span>BCG</span><span class="count" id="stGpsVehiclesCount" hidden>0</span>`;
            vb.title = "BCG maşınlarının canlı GPS mövqeyi (göstər / gizlət)";
            host.appendChild(vb);
            setTimeout(() => window.BCG_GPS_VEHICLES?.refreshRoleVisibility?.(), 0);
        }
        // v217: 🚚 Avicom maşınları — ayrıca düymə (kim görür: Admin Panel → "Maşınlar")
        if (!document.getElementById("stGpsAvicomBtn")) {
            const ab = document.createElement("button");
            ab.type = "button";
            ab.id = "stGpsAvicomBtn";
            ab.className = "bar-item st-gps-btn st-gps-avicom";
            ab.hidden = true;
            ab.title = "Avicom maşınlarının canlı GPS mövqeyi (göstər / gizlət)";
            ab.innerHTML = `<i class="fa-solid fa-truck"></i><span>Avicom</span><span class="count" id="stGpsAvicomCount" hidden>0</span>`;
            document.getElementById("stGpsVehiclesBtn")?.after(ab);
        }
        // v225: 🔍 Maşın axtar (Status zolağı)
        if (!document.getElementById("stGpsFindBtn")) {
            const fb = document.createElement("button");
            fb.type = "button";
            fb.id = "stGpsFindBtn";
            fb.className = "bar-item st-gps-btn st-gps-find";
            fb.hidden = true;
            fb.title = "Maşın axtar — nömrə və ya ad (xəritədə həmin maşına gedir)";
            fb.innerHTML = `<i class="fa-solid fa-magnifying-glass-location"></i>`;
            (document.getElementById("stGpsAvicomBtn") || document.getElementById("stGpsVehiclesBtn"))?.after(fb);
            setTimeout(() => window.BCG_GPS_VEHICLES?.refreshRoleVisibility?.(), 0);
        }
        const wide = window.innerWidth > 860;
        ST_BAR_IDS.forEach(id => {
            const b = document.getElementById(id);
            if (!b) return;
            if (!b.__stHome) { b.__stHome = document.createComment(`st-home:${id}`); b.before(b.__stHome); } // köhnə yer nişanı
            if (mode === "status" && wide) { if (b.parentElement !== host) host.appendChild(b); }
            else if (b.parentElement === host) b.__stHome.after(b);
        });
        if (!placeStatusTools._bound) {
            placeStatusTools._bound = true;
            window.addEventListener("resize", () => { clearTimeout(placeStatusTools._t); placeStatusTools._t = setTimeout(() => placeStatusTools(rt.mode), 150); });
        }
    }
    /* v187: ☀️ Günəş / 🌙 Ay — HƏR İKİ rejimdə ⋮⋮⋮ menyusunda (🎨 5 tema ləğv). Status: açıq ↔ tünd tema; HOME: açıq ↔ qara. */
    function barIsMoon() {
        if (rt.mode === "admin_home") { try { return localStorage.getItem("bcg_home_moon") === "1"; } catch (_) { return false; } }
        const th = document.documentElement.dataset.theme || "dark";
        return th === "dark" || th === "graphite";
    }
    function syncBarThemeToggle() {
        const ta = document.getElementById("topActions");
        if (!ta) return;
        let b = document.getElementById("barThemeToggle");
        if (!b) {
            b = document.createElement("button");
            b.type = "button";
            b.id = "barThemeToggle";
            b.className = "bar-item";
            b.addEventListener("click", e => {
                e.stopPropagation();
                if (rt.mode === "admin_home") toggleRailTheme();
                else if (rt.mode === "status" && typeof applyTheme === "function") {
                    const next = barIsMoon() ? "light" : "dark";
                    applyTheme(next);
                    try { if (typeof writeStore === "function" && typeof STORAGE !== "undefined") writeStore(STORAGE.theme, next); else localStorage.setItem("bcg.theme", JSON.stringify(next)); } catch (_) {}
                } else toggleSunMode();
                syncBarThemeToggle();
            });
            const anchor = document.getElementById("themeBtn") || ta.lastElementChild;
            anchor ? anchor.before(b) : ta.appendChild(b);
        }
        // v233: Status — yuxarı zolaqda görünən ☀️ Açıq / 🌙 Tünd seçimi (⋮⋮⋮ menyusundakı ikonla sinxron)
        if (rt.mode === "status") {
            const host = document.getElementById("stBarTools");
            if (host) {
                let seg = document.getElementById("stThemeSeg");
                if (!seg) {
                    seg = document.createElement("div");
                    seg.id = "stThemeSeg";
                    seg.className = "st-theme-seg";
                    seg.setAttribute("role", "group");
                    seg.setAttribute("aria-label", "Panel rəngi");
                    seg.innerHTML = `<button type="button" data-th="light" title="☀️ Açıq rəng"><i class="fa-solid fa-sun"></i><span>Açıq</span></button><button type="button" data-th="dark" title="🌙 Tünd rəng"><i class="fa-solid fa-moon"></i><span>Tünd</span></button>`;
                    seg.addEventListener("click", e => {
                        const btn = e.target.closest("[data-th]");
                        if (!btn || typeof applyTheme !== "function") return;
                        e.stopPropagation();
                        const th = btn.dataset.th;
                        applyTheme(th);
                        try { if (typeof writeStore === "function" && typeof STORAGE !== "undefined") writeStore(STORAGE.theme, th); else localStorage.setItem("bcg.theme", JSON.stringify(th)); } catch (_) {}
                        syncBarThemeToggle();
                    });
                }
                if (seg.parentElement !== host) host.appendChild(seg);
                const curTh = barIsMoon() ? "dark" : "light";
                seg.querySelectorAll("[data-th]").forEach(x => {
                    const on = x.dataset.th === curTh;
                    x.classList.toggle("on", on);
                    x.setAttribute("aria-pressed", on ? "true" : "false");
                });
            }
        }
        const moon = rt.mode === "field" ? !sunPref : barIsMoon();
        b.innerHTML = moon ? `<i class="fa-solid fa-moon" style="color:#93c5fd"></i>` : `<i class="fa-solid fa-sun" style="color:#f59e0b"></i>`; // yalnız ikon
        b.title = moon ? "🌙 Ay (tünd) tema aktivdir — klik: ☀️ Günəş" : "☀️ Günəş (açıq) tema aktivdir — klik: 🌙 Ay";
        document.body.classList.toggle("bcg-status-moon", rt.mode === "status" && moon);
    }
    function syncHomeUserChip() {
        bindBrandMenu();
        const bar = document.querySelector(".appbar");
        if (!bar) return;
        let chip = document.getElementById("ahUserChip");
        if (!chip) {
            chip = document.createElement("div");
            chip.id = "ahUserChip";
            chip.className = "ah-user-chip";
            chip.title = "İstifadəçi";
            bar.insertBefore(chip, document.getElementById("menuBtn") || null);
        }
        // Google tipli: sağda 9 nöqtəli "alətlər" düyməsi (yığılmış köməkçi alətlər) + istifadəçi avatarı
        let apps = document.getElementById("ahAppsBtn");
        if (!apps) {
            apps = document.createElement("button");
            apps.type = "button";
            apps.id = "ahAppsBtn";
            apps.className = "ah-apps-btn";
            apps.title = "Alətlər";
            apps.setAttribute("aria-label", "Alətlər");
            apps.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">${[5, 12, 19].flatMap(y => [5, 12, 19].map(x => `<circle cx="${x}" cy="${y}" r="2.1" fill="currentColor"/>`)).join("")}</svg>`;
            apps.addEventListener("click", e => {
                e.stopPropagation();
                const ta = document.getElementById("topActions");
                const open = ta?.classList.toggle("open");
                apps.classList.toggle("open", Boolean(open));
            });
            document.addEventListener("click", e => {
                const ta = document.getElementById("topActions");
                if (ta?.classList.contains("open") && !e.target.closest("#topActions, #ahAppsBtn, .appbar .brand, .theme-menu")) { ta.classList.remove("open"); apps.classList.remove("open"); }
            });
            bar.insertBefore(apps, chip);
        }
        placeHomeTools();
        const name = (document.getElementById("userEmail")?.textContent || "").trim();
        const real = rbac().getRealRole?.() || rbac().getRole();
        const roleTxt = { admin: "GIS Admin", pmo: "PMO Excel", field: "Sahə Mühəndisi", optic: "Optikçi", view: "Yalnız Baxış" }[real] || (document.getElementById("roleBadge")?.textContent || "").trim();
        // v242: Status qonağı (pmdesk / sitesurvey-dən parolsuz baxış) — avatar yerinə "Giriş" düyməsi (admin üçün)
        if (typeof window.BCG_IS_GUEST === "function" && window.BCG_IS_GUEST()) {
            chip.title = "Admin girişi";
            chip.classList.add("is-guest");
            chip.innerHTML = `<button type="button" class="ah-guest-login" aria-label="Giriş et"><i class="fa-solid fa-right-to-bracket" aria-hidden="true"></i><span>Giriş</span></button>`;
            chip.querySelector(".ah-guest-login").addEventListener("click", e => { e.stopPropagation(); window.BCG_GUEST_LOGIN?.(); });
            return;
        }
        chip.classList.remove("is-guest");
        chip.title = `${name} · ${roleTxt}`;
        chip.innerHTML = `<span class="ah-uc-t"><b>${esc(name || "—")}</b><small>${esc(roleTxt)}</small></span><span class="ah-uc-av">${esc((name[0] || "?").toUpperCase())}</span>`;
    }
    // renderAdminHome hər dəfə çəkiləndən sonra ağac görünüşü tətbiq olunur
    const __origRenderAdminHome = renderAdminHome;
    renderAdminHome = function () { const r = __origRenderAdminHome.apply(this, arguments); try { if (rt.mode === "admin_home") treeifyHomeBody(); } catch (_) {} return r; };
    try {
        const ahb = () => document.getElementById("ahBody");
        const hookTree = () => {
            const b = ahb();
            if (!b || b.__treeObs) return;
            b.__treeObs = new MutationObserver(() => { if (rt.mode === "admin_home") treeifyHomeBody(); });
            b.__treeObs.observe(b, { childList: true });
        };
        setTimeout(hookTree, 1200);
        document.addEventListener("click", () => setTimeout(hookTree, 0), { once: true });
    } catch (_) {}

    /* v211: ayrı link (status.html / home.html) — rol icazə verirsə rejim kilidlənir, keçid düymələri gizlənir */
    function appLockMode() {
        const lock = window.BCG_APP_LOCK || "";
        if (lock === "status" && rbac().can("viewStatus")) return "status";
        if (lock === "home" && rbac().can("viewHome")) return "admin_home";
        // v216: istifadəçinin bölməsi (Admin panel → "Yalnız Status" / "Yalnız HOME") — tək rejim qalırsa ora kilidlənir
        const vs = rbac().can("viewStatus"), vh = rbac().can("viewHome"), vf = rbac().can("viewField");
        if (vs && !vh && !vf) return "status";
        if (vh && !vs && !vf) return "admin_home";
        return "";
    }
    function enforceAppLock() {
        const locked = appLockMode();
        if (!locked) return;
        if (!sahaDomReady) { setTimeout(enforceAppLock, 150); return; }
        const cur = document.body.dataset.workspaceMode;
        if (rt.mode === locked && cur === locked) return;
        if (cur && cur !== locked) rt.mode = cur; // init() DOM-u "status" ilə başladır → tam keçid etsin
        try { setWorkspaceMode(locked); } catch (_) {}
    }
    function setWorkspaceMode(mode) {
        if (mode !== "status" && mode !== "field" && mode !== "admin_home") mode = "status";
        const locked = appLockMode();
        if (locked) mode = locked;
        if (mode === "admin_home" && !rbac().can("viewHome") && !rbac().can("viewSurvey")) mode = "field";
        if (mode === "field" && !rbac().can("viewField")) mode = "admin_home";
        if (mode === "status" && !rbac().can("viewStatus")) mode = "field";
        if (rt.mode === mode) return;
        if ((rt.editingSurveyId || rt.editingInventoryProjId) && mode !== "admin_home") finishAdminSurveyMapEdit(false);

        if (window.map && window.map.getCenter) {
            const c = window.map.getCenter();
            modeSnapshots[rt.mode] = { center: [c.lng, c.lat], zoom: window.map.getZoom(), bearing: window.map.getBearing(), pitch: window.map.getPitch() };
        }
        exitPlacement();
        closeEditWin();
        document.getElementById("mmSelBar")?.classList.remove("show");

        const prevModeForPull = rt.mode;
        rt.mode = mode;
        // v226: Status-dan HOME / Sahə-yə keçəndə sahə məlumatları dərhal yenilənsin (Status-da çəkilmirdi)
        if (prevModeForPull === "status" && mode !== "status") setTimeout(() => { try { pullSupabaseFieldData(true); } catch (_) {} }, 0);
        document.body.dataset.workspaceMode = mode;
        // Rəng ahəngi: 🎨 tema palitrası yalnız Status üçündür; digər rejimlərdə vahid tünd Impeccable (+ Sahədə ☀️)
        try {
            if (mode === "status" && typeof applyTheme === "function" && typeof readStore === "function" && typeof STORAGE !== "undefined") applyTheme(readStore(STORAGE.theme, "dark"));
            else if (mode !== "status") document.documentElement.dataset.theme = "dark";
        } catch (_) {}
        applySunMode(sunPref);
        try { if (typeof tools !== "undefined") tools.setScope?.(mode === "admin_home" ? "home" : (mode === "field" && rbac().getRole() === "optic") ? "optic" : ""); } catch (_) {}
        if (mode === "admin_home") { syncHomeUserChip(); setTimeout(syncHomeUserChip, 1500); setTimeout(() => { try { treeifyHomeBody(); } catch (_) {} }, 50); }
        if (mode === "status") { syncHomeUserChip(); setTimeout(syncHomeUserChip, 1500); } // v187: Status zolağı da HOME kimi (⋮⋮⋮ + istifadəçi)
        placeStatusTools(mode);
        syncBarThemeToggle();
        document.getElementById("topActions")?.classList.remove("open");
        document.querySelectorAll(".mode-rail-btn[data-workspace-mode]").forEach(b => b.classList.toggle("active", b.dataset.workspaceMode === mode));

        if (mode === "field" && typeof window.switchBaseLayer === "function") {
            // "esri" app.js-in BASE_MAPS-ında YOXDUR → əvvəl xəta atırdı və "Adlar" düyməsi Sahədə işləmirdi
            const bm = ["satellite", "street", "dark", "blank"].includes(store.config.baseMap) ? store.config.baseMap : "satellite";
            try { window.switchBaseLayer(bm); } catch (_) {}
        }
        // Telefonda Sahə açılarkən sol panel xəritəni örtməsin (istəyəndə ☰ ilə açılır)
        if (mode === "field") {
            setSahaSideClosed(window.innerWidth <= 860);
        }
        setTimeout(() => {
            window.map?.resize?.();
            const snap = modeSnapshots[mode];
            if (snap && window.map?.jumpTo) { try { window.map.jumpTo(snap); } catch (_) {} }
            if (typeof window.drawRoutes === "function") window.drawRoutes();
            renderPickerDropdowns();
            renderLeftTree();
            refreshMap();
            if (mode === "admin_home") {
                renderAdminHome();
                pullSupabaseFieldData().then(renderAdminHome);
            }
        }, 50);
    }

    /* ========================================================================
       10) HADİSƏLƏR & XƏRİTƏ KLİK / SÜRÜŞDÜRMƏ
       ======================================================================== */
    function handleMapClick(e) {
        if (rt.mode === "admin_home") {
            collapseHomeDrawer();
            const m = window.map;
            const pt = [Number(e.lngLat.lng.toFixed(6)), Number(e.lngLat.lat.toFixed(6))];
            if ((rt.editingSurveyId && rbac().can("editSurvey")) || (rt.editingInventoryProjId && rbac().can("verifyMap"))) {
                if (rt.placing && (rt.placeTool === "line" || rt.placeTool === "polygon")) {
                    rt.draftPts.push(snapPoint(pt));
                    updatePlacementUI(); updateReticleCoords(); refreshMap();
                    return true;
                }
                if (rt.placing && rt.placeTool === "marker") {
                    if (tapWhilePicking(pt)) return true;
                    if (stickyValid()) addStickyPointAt(pt); else openRightPointPicker();
                    return true;
                }
                if (m) {
                    const vHit = m.getLayer("saha-edit-verts") ? m.queryRenderedFeatures(e.point, { layers: ["saha-edit-verts"] }) : [];
                    if (vHit.length && rt.editingId) { rt.editVertIdx = Number(vHit[0].properties?.idx ?? rt.editVertIdx); refreshMap(); return true; }
                    const edNow = rt.editingId && !document.getElementById("sahaEditWin")?.hidden ? findEditableItem(rt.editingId) : null;
                    const hits = m.queryRenderedFeatures(e.point, { layers: ["saha-points", "saha-lines-solid", "saha-lines-dash", "saha-polys-fill"].filter(l => m.getLayer(l)) });
                    if (hits.length && hits[0].properties?.id && !(edNow && hits[0].properties.id === edNow.id && edNow.type !== "point")) {
                        selectItem(hits[0].properties.id, false, 0, true);
                        return true;
                    }
                }
                if (rt.editingId && !document.getElementById("sahaEditWin")?.hidden) {
                    const ed = findEditableItem(rt.editingId);
                    if (ed && (ed.type === "line" || ed.type === "polygon")) { sahaVertexAdd(ed, snapPoint(pt)); return true; }
                }
                selectItem(null);
                return true;
            }
            if (m) {
                const fltHits = m.queryRenderedFeatures(e.point, { layers: ["saha-faults-dot", "saha-faults-ring", "saha-faults-lbl"].filter(l => m.getLayer(l)) });
                if (fltHits.length && fltHits[0].properties?.id) {
                    if (fltHits[0].properties.archived) openOpticFaultArchiveDetail(fltHits[0].properties.id);
                    else openFaultDetailModal(fltHits[0].properties.id);
                    return true;
                }
                const mftHits = m.queryRenderedFeatures(e.point, { layers: ["saha-mufta-points", "saha-mufta-labels"].filter(l => m.getLayer(l)) });
                if (mftHits.length && mftHits[0].properties?.id) {
                    showMuftaPopup(mftHits[0].properties.id);
                    return true;
                }
                const objHits = m.queryRenderedFeatures(e.point, { layers: ["saha-points", "saha-lines-solid", "saha-lines-dash", "saha-polys-fill"].filter(l => m.getLayer(l)) });
                const oid = objHits.find(h => h.properties?.id && store.items.some(x => x.id === h.properties.id))?.properties.id;
                if (oid) { showHomeItemPopup(oid, e.lngLat); return true; }
            }
            return true;
        }
        if (rt.mode !== "field") return false;
        // Xəritənin istənilən yerinə toxunduqda sol panel avtomatik bağlansın
        if (!document.body.classList.contains("saha-side-closed")) {
            setSahaSideClosed(true);
        }
        const pt = [Number(e.lngLat.lng.toFixed(6)), Number(e.lngLat.lat.toFixed(6))];

        if (rt.placing && (rt.placeTool === "line" || rt.placeTool === "polygon" || rt.placeTool === "optic_fault")) {
            rt.draftPts.push(rt.placeTool === "optic_fault" ? pt : snapPoint(pt));
            updatePlacementUI(); updateReticleCoords(); refreshMap();
            return true;
        }
        if (rt.placing && rt.placeTool === "marker") { // v190: toxunulan yerə yadda qalan növdə nöqtə
            if (tapWhilePicking(pt)) return true;
            if (stickyValid()) addStickyPointAt(pt); else openRightPointPicker();
            return true;
        }
        const m = window.map;
        if (m) {
            // Aktiv optik qəza işarəsinə klik
            const fltHits = m.queryRenderedFeatures(e.point, { layers: ["saha-faults-dot", "saha-faults-ring", "saha-faults-lbl"].filter(l => m.getLayer(l)) });
            if (fltHits.length && fltHits[0].properties?.id) {
                if (fltHits[0].properties.archived) openOpticFaultArchiveDetail(fltHits[0].properties.id);
                else openFaultDetailModal(fltHits[0].properties.id);
                return true;
            }
            const clHits = m.queryRenderedFeatures(e.point, { layers: ["saha-cluster-dot", "saha-cluster-ring", "saha-cluster-lbl"].filter(l => m.getLayer(l)) });
            if (clHits.length && clHits[0].geometry?.coordinates) {
                m.flyTo({ center: clHits[0].geometry.coordinates, zoom: 16.8, duration: 700 });
                return true;
            }
            const hits = m.queryRenderedFeatures(e.point, { layers: ["saha-mufta-points", "saha-points", "saha-lines-solid", "saha-lines-dash", "saha-polys-fill"].filter(l => m.getLayer(l)) });
            const vHit = m.getLayer("saha-edit-verts") ? m.queryRenderedFeatures(e.point, { layers: ["saha-edit-verts"] }) : [];
            if (vHit.length && rt.editingId) { rt.editVertIdx = Number(vHit[0].properties?.idx ?? rt.editVertIdx); refreshMap(); return true; } // təpəyə toxunuş = seç
            const edNow = rt.editingId && !document.getElementById("sahaEditWin")?.hidden ? findEditableItem(rt.editingId) : null;
            if (hits.length && hits[0].properties?.id && !(edNow && hits[0].properties.id === edNow.id && edNow.type !== "point")) {
                const hitId = hits[0].properties.id;
                const hitIt = findEditableItem(hitId);
                // MUFTA: istənilən rol üçün kiçik məlumat pəncərəsi (svarka — hara nə gedir); redaktə "Ətraflı"dan
                if (hitIt && isMuftaItemObj(hitIt)) {
                    // OPTİKÇİ: icra olunmuş (vurulmuş) muftaya klik = birbaşa svarka sxemi redaktəsi
                    if (rbac().getRole() === "optic" && !isWaitingMufta(hitIt) && opticEditsLeft(hitIt) > 0) {
                        try { muftaPopup?.remove(); } catch (_) {}
                        openMuftaSpliceEditorModal(hitId);
                        return true;
                    }
                    showMuftaPopup(hitId);
                    return true;
                }
                // Nöqtə/obyekt üzərinə klik edəndə Edit və xəritədə sürüşdürmə dərhal aktiv olsun
                selectItem(hitId, false, 0, true);
                return true;
            }
        }
        if (rt.editingId && !document.getElementById("sahaEditWin")?.hidden) {
            const ed = findEditableItem(rt.editingId);
            if (ed && (ed.type === "line" || ed.type === "polygon")) { sahaVertexAdd(ed, snapPoint(pt)); return true; }
        }
        selectItem(null);
        return true;
    }

    /* QIZIL QAYDA — xətt/poliqon redaktəsi BÜTÜN rejimlərdə eyni: seçilmiş (qırmızı) təpə; SOL klik = ondan SONRA yeni təpə,
       SAĞ klik = seçilmişi (və ya üstünə basılan təpəni) sil; Ctrl+Z geri. */
    function sahaVertexAdd(ed, p) {
        if (!ed || !Array.isArray(ed.coords)) return;
        if (!assertInsideAzerbaijan("point", p).ok) return;
        pushUndo();
        const at = rt.editVertIdx >= 0 && rt.editVertIdx < ed.coords.length ? rt.editVertIdx : ed.coords.length - 1;
        ed.coords.splice(at + 1, 0, p);
        rt.editVertIdx = at + 1;
        saveStore(); refreshMap(); openEditWin(ed.id);
    }
    function sahaVertexDelete(ed, i) {
        if (!ed || !Array.isArray(ed.coords)) return;
        const min = ed.type === "polygon" ? 3 : 2;
        if (ed.coords.length <= min) return notify(ed.type === "polygon" ? "Poliqonda ən az 3 təpə qalmalıdır" : "Xətdə ən az 2 təpə qalmalıdır", "warning");
        const idx = Number.isInteger(i) && i >= 0 && i < ed.coords.length ? i : ed.coords.length - 1;
        pushUndo();
        ed.coords.splice(idx, 1);
        rt.editVertIdx = Math.max(0, idx - 1);
        saveStore(); refreshMap(); openEditWin(ed.id);
    }
    function bindSahaVertexRightClick(m) {
        const el = m.getCanvasContainer();
        let rDown = null;
        el.addEventListener("mousedown", e => { if (e.button === 2) rDown = [e.clientX, e.clientY]; }, true);
        el.addEventListener("contextmenu", e => {
            // Yeni xətt/poliqon çəkilərkən: SAĞ klik = son təpəni sil
            if (rt.placing && (rt.placeTool === "line" || rt.placeTool === "polygon") && rt.draftPts.length && (rt.mode === "field" || rt.mode === "admin_home")) {
                e.preventDefault(); e.stopImmediatePropagation();
                if (rDown && Math.hypot(e.clientX - rDown[0], e.clientY - rDown[1]) > 4) { rDown = null; return; }
                rDown = null;
                rt.draftPts.pop();
                updatePlacementUI(); updateReticleCoords(); refreshMap();
                return;
            }
            if (!rt.editingId || document.getElementById("sahaEditWin")?.hidden) return;
            if (window.BCG_GIS_LIB?.isBusy?.()) return; // Mənim Xəritəm redaktoru öz sağ klikini edir
            const ed = findEditableItem(rt.editingId);
            if (!ed || (ed.type !== "line" && ed.type !== "polygon")) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            if (rDown && Math.hypot(e.clientX - rDown[0], e.clientY - rDown[1]) > 4) { rDown = null; return; } // sağ düymə ilə dartıb zoom
            rDown = null;
            const r = el.getBoundingClientRect();
            const hit = m.queryRenderedFeatures([e.clientX - r.left, e.clientY - r.top], { layers: ["saha-edit-verts"].filter(l => m.getLayer(l)) });
            sahaVertexDelete(ed, hit.length ? Number(hit[0].properties?.idx) : rt.editVertIdx);
        }, true);
    }

    function bindEvents() {
        document.querySelectorAll(".mode-rail-btn[data-workspace-mode]").forEach(b => b.onclick = () => setWorkspaceMode(b.dataset.workspaceMode));
        // Rejim düymələri (Status / Sahə / HOME) soldan çıxarılıb yuxarı zolağa, loqonun yanına köçürülür — yalnız ikon
        try {
            const rail = document.getElementById("modeRail"), brand = document.querySelector(".appbar .brand");
            if (rail && brand && rail.previousElementSibling !== brand) { brand.after(rail); document.body.classList.add("rail-in-bar"); }
            rail?.querySelectorAll(".mode-rail-btn").forEach(b => { if (!b.title) b.title = b.textContent.trim(); });
        } catch (_) {}

        document.getElementById("sahaSideToggle").onclick = () => setSahaSideClosed(false);
        document.getElementById("sahaSideCaret").onclick = () => setSahaSideClosed(!document.body.classList.contains("saha-side-closed"));
        document.getElementById("sahaSideHideBtn").onclick = () => setSahaSideClosed(true);
        document.getElementById("sahaSideUndoBtn").onclick = performUndo;
        document.getElementById("sahaFloatUndoBtn").onclick = performUndo;

        document.addEventListener("keydown", e => {
            if (rt.mode !== "field" || e.defaultPrevented) return;
            if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); performUndo(); }
        });

        // 3 Sadə Seçim: Layihə → Rayon → Nöqtə + GPS
        const selP = document.getElementById("sahaSelProj");
        const selR = document.getElementById("sahaSelRayon");
        const selS = document.getElementById("sahaSelPoint");

        selP.onchange = () => {
            store.config.activePmoProjId = selP.value;
            store.config.activeRayonId = "";
            store.config.activeSubId = "";
            if (selP.value && !selP.value.startsWith("custom:")) {
                const p = getLiveExcelProjects().find(x => String(x.id) === String(selP.value));
                if (p) ensureFieldProject(p.id, p.name);
            }
            saveStore(); renderPickerDropdowns(); renderLeftTree(); refreshMap();
        };
        selR.onchange = () => {
            store.config.activeRayonId = selR.value;
            store.config.activeSubId = "";
            saveStore(); renderPickerDropdowns(); refreshMap();
        };
        selS.onchange = () => {
            store.config.activeSubId = selS.value;
            saveStore(); refreshMap();
            const sub = getSubPoints(selP.value, selR.value).find(s => String(s.id) === String(selS.value));
            if (sub?.coords && window.map) window.map.flyTo({ center: sub.coords, zoom: 17.2, duration: 700 });
            if (sub) checkSurveyPromptForPoint(sub);
        };

        document.getElementById("sahaNearestGps").onclick = () => {
            const go = ref => {
                const near = findNearestPoint(ref);
                if (!near) return notify("Koordinatlı nöqtə tapılmadı", "warning");
                store.config.activePmoProjId = near.projId;
                store.config.activeRayonId = near.rayonId;
                store.config.activeSubId = near.subId;
                ensureFieldProject(near.projId, near.projName);
                saveStore(); renderPickerDropdowns(); renderLeftTree(); refreshMap();
                window.map?.flyTo({ center: near.coords, zoom: 17.5, duration: 700 });
                notify(`Ən yaxın: ${near.label} (${Math.round(near.distM)} m)`, "success");
                checkSurveyPromptForPoint({ id: near.subId, label: near.label, coords: near.coords });
            };
            if (rt.myLoc) return go([rt.myLoc.lng, rt.myLoc.lat]);
            if (navigator.geolocation) {
                navigator.geolocation.getCurrentPosition(pos => {
                    rt.myLoc = { lat: pos.coords.latitude, lng: pos.coords.longitude };
                    go([rt.myLoc.lng, rt.myLoc.lat]);
                }, () => go(window.map ? [window.map.getCenter().lng, window.map.getCenter().lat] : [49.8671, 40.4093]));
            } else {
                go(window.map ? [window.map.getCenter().lng, window.map.getCenter().lat] : [49.8671, 40.4093]);
            }
        };

        // Xəritə düyməsi: +📍 (Optikçi üçün əvvəlcə aydın Mufta / Qəza seçimi çıxır, digərləri üçün Nöqtə/Xətt/Poliqon)
        document.getElementById("mmAddFab").onclick = () => {
            if (rbac().getRole() === "optic") {
                openModal("Nə əlavə etmək istəyirsiniz?", `
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;padding:4px 0">
                        <button class="saha-foot-btn primary" id="optPickMuftaBtn" style="height:56px;flex-direction:column;gap:5px;background:linear-gradient(135deg,#0284c7,#0369a1);border-color:rgba(56,189,248,0.65)">
                            <i class="fa-solid fa-plug" style="font-size:18px"></i>
                            <span>Mufta əlavə et</span>
                        </button>
                        <button class="saha-foot-btn danger-btn" id="optPickFaultBtn" style="height:56px;flex-direction:column;gap:5px">
                            <i class="fa-solid fa-triangle-exclamation" style="font-size:18px"></i>
                            <span>Qəza bildir</span>
                        </button>
                    </div>`, body => {
                    body.querySelector("#optPickMuftaBtn").onclick = () => {
                        document.getElementById("sahaKmzModal").hidden = true;
                        enterPlacement("optic_mufta");
                    };
                    body.querySelector("#optPickFaultBtn").onclick = () => {
                        document.getElementById("sahaKmzModal").hidden = true;
                        enterPlacement("optic_fault");
                    };
                });
                return;
            }
            enterPlacement(null);
        };

        // Admin HOME tabları və siyahı aç/bağla
        document.getElementById("ahDrawerToggle").onclick = () => document.getElementById("adminHomeDrawer")?.classList.toggle("collapsed");
        document.querySelectorAll(".ah-tab[data-ahtab]").forEach(btn => {
            btn.onclick = () => {
                const k = btn.dataset.ahtab;
                if (activeHomeTabs.has(k) && activeHomeTabs.size > 1) {
                    activeHomeTabs.delete(k);
                    if (activeAdminHomeTab === k) activeAdminHomeTab = Array.from(activeHomeTabs)[0];
                } else {
                    activeHomeTabs.delete(k); activeHomeTabs.add(k); // yeni açılan bölmə ən aşağıda
                    activeAdminHomeTab = k;
                }
                const added = activeHomeTabs.has(k);
                // 0ms ani rəng dəyişikliyi
                document.querySelectorAll(".ah-tab[data-ahtab]").forEach(t => t.classList.toggle("active", activeHomeTabs.has(t.dataset.ahtab)));
                document.getElementById("adminHomeDrawer")?.classList.remove("collapsed");
                requestAnimationFrame(() => {
                    renderAdminHome();
                    refreshMap();
                    if (added) document.querySelector(`#ahBody [data-ah-sec="${k}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" });
                });
            };
        });
        document.getElementById("ahRefreshBtn").onclick = () => {
            notify("Bazadan yenilənir...", "info");
            pullSupabaseFieldData().then(renderAdminHome);
        };
        const notifPermBtn = document.getElementById("ahNotifPermBtn");
        if (notifPermBtn && typeof Notification !== "undefined") {
            notifPermBtn.hidden = !rbac().can("viewHome");
            notifPermBtn.onclick = () => subscribeOfficePush(false); // 🔔 — push bildirişləri (son vurulan muftalar: Muftalar qovluğunda 🕒)
        }
        const manualRefBtn = document.getElementById("sahaManualRefreshBtn");
        if (manualRefBtn) {
            manualRefBtn.onclick = async () => {
                const ico = manualRefBtn.querySelector("i");
                if (ico) ico.classList.add("fa-spin");
                await pullSupabaseFieldData();
                if (ico) ico.classList.remove("fa-spin");
                notify("Bazadan yeniləndi ✓", "info");
            };
        }
        const optPushBtn = document.getElementById("sahaOpticPushBtn");
        if (optPushBtn && typeof Notification !== "undefined") {
            optPushBtn.hidden = !["optic", "field"].includes(rbac().getRole()); // hava + qəza bildirişləri
            optPushBtn.onclick = () => subscribeOfficePush(false);
        }
        // Push bildirişinə kliklənəndə birbaşa HOME Qəza/Təsdiq tabını aç
        if ("serviceWorker" in navigator) {
            navigator.serviceWorker.addEventListener("message", ev => {
                if (ev.data?.type === "BCG_OPEN_HOME_TAB" && window.BCG_APP_LOCK === "status") return; // v214
                if (ev.data?.type === "BCG_OPEN_HOME_TAB" && rbac().can("viewHome")) {
                    const u = new URL(ev.data.url || location.href, location.origin);
                    const tab = u.searchParams.get("homeTab");
                    if (tab) activeAdminHomeTab = tab;
                    setWorkspaceMode("admin_home");
                    document.getElementById("adminHomeDrawer")?.classList.remove("collapsed");
                    pullSupabaseFieldData().then(renderAdminHome);
                    applyFocusFromUrl(ev.data.url);
                } else if (ev.data?.type === "BCG_OPEN_HOME_TAB") applyFocusFromUrl(ev.data.url); // optikçi / mühəndis: nöqtəyə yaxınlaş
            });
        }

        // Yerləşdirmə
        document.getElementById("mmPlaceCancel").onclick = exitPlacement;
        document.getElementById("mmPlaceOk").onclick = commitPlacement;
        document.getElementById("mmPlaceAddPt").onclick = () => {
            if (!window.map) return;
            const c = window.map.getCenter();
            rt.draftPts.push(snapPoint([Number(c.lng.toFixed(6)), Number(c.lat.toFixed(6))]));
            updatePlacementUI(); updateReticleCoords(); refreshMap();
        };
        document.getElementById("mmPlaceUndoPt").onclick = () => {
            if (!rt.draftPts.length) return notify("Geri alınacaq nöqtə yoxdur", "info");
            rt.draftPts.pop();
            updatePlacementUI(); updateReticleCoords(); refreshMap();
        };
        document.getElementById("mmCopyCoordBtn").onclick = async () => {
            if (!window.map) return;
            const c = window.map.getCenter();
            const txt = `${c.lat.toFixed(6)}, ${c.lng.toFixed(6)}`;
            try { await navigator.clipboard.writeText(txt); } catch (_) {}
            notify(`Kopyalandı: ${txt}`, "success");
        };
        const goCoordNow = () => {
            const inp = document.getElementById("mmGoCoordInp");
            const pt = parseCoordInput(inp?.value);
            if (!pt) return notify("Düzgün koordinat yazın (məs. 40.4093, 49.8671)", "warning");
            window.map?.flyTo({ center: pt, zoom: Math.max(window.map.getZoom(), 17.5), duration: 650 });
            notify(`Konuma gedildi: ${pt[1].toFixed(5)}, ${pt[0].toFixed(5)}`, "success");
        };
        document.getElementById("mmGoCoordBtn").onclick = goCoordNow;
        document.getElementById("mmGoCoordInp").onkeydown = e => { if (e.key === "Enter") goCoordNow(); };
        document.querySelectorAll("#mmArcTools .mm-arc-btn").forEach(b => b.onclick = () => {
            rt.placeTool = b.dataset.tool;
            rt.draftPts = [];
            const mdl = document.getElementById("sahaKmzModal");
            if (rt.placeTool === "marker") {
                if (!stickyValid()) openRightPointPicker();
            } else if (mdl && (mdl.classList.contains("dock-left") || mdl.classList.contains("dock-right"))) {
                mdl.hidden = true;
                mdl.classList.remove("dock-left", "dock-right");
            }
            updatePlacementUI(); updateReticleCoords(); refreshMap();
        });
        document.getElementById("sahaNewProjQuickBtn")?.addEventListener("click", () => {
            const nm = prompt("Yeni iş / layihə qovluğunun adı (məs. Xırdalan əlavə xətt):", "");
            if (!nm || !nm.trim()) return;
            const prj = ensureFieldProject("", nm.trim());
            store.config.activePmoProjId = `custom:${prj.id}`;
            store.config.activeRayonId = "";
            store.config.activeSubId = "";
            saveStore();
            renderPickerDropdowns();
            renderLeftTree();
            notify(`📁 Yeni qovluq yaradıldı: ${prj.name}`, "success");
        });

        // Seçim zolağı
        document.getElementById("mmSelEdit").onclick = () => { if (rt.selectedId) openEditWin(rt.selectedId); };
        document.getElementById("mmSelDup").onclick = () => {
            if (!rbac().can("editMap")) return notify("Bu rolda dublikat icazəsi yoxdur", "warning");
            const list = getActiveEditList();
            const it = findEditableItem(rt.selectedId);
            if (!it) return;
            pushUndo();
            const cp = JSON.parse(JSON.stringify(it));
            cp.id = uid("cp"); cp.name = `${it.name}-2`; cp.verified = false; cp.createdBy = rbac().getUserEmail(); cp.createdAt = new Date().toISOString();
            if (cp.type === "point") cp.coords = [cp.coords[0] + 0.00007, cp.coords[1] + 0.00007];
            list.push(cp); saveStore(); selectItem(cp.id, false);
        };
        document.getElementById("mmSelDel").onclick = () => {
            const it = findEditableItem(rt.selectedId);
            if (!it) return;
            if (!canModifyItem(it)) return notify("Təsdiqlənmiş və ya başqasının obyektini silmək olmaz", "warning");
            if (!confirm(`"${it.name}" silinsin?`)) return;
            pushUndo();
            if (rt.mode === "admin_home" && rt.editingSurveyId) {
                const sv = (store.surveys || []).find(s => s.id === rt.editingSurveyId);
                if (sv) sv.items = (sv.items || []).filter(x => x.id !== it.id);
            } else if (rt.mode === "field" && rt.sahaSubmode === "survey") {
                store.surveyDraftItems = (store.surveyDraftItems || []).filter(x => x.id !== it.id);
            } else {
                store.items = store.items.filter(x => x.id !== it.id);
            }
            closeEditWin(); saveStore(); selectItem(null);
            if (rt.mode === "admin_home") renderAdminHome();
        };

        document.querySelectorAll("#sahaSubmodeBar .saha-submode-btn").forEach(b => b.onclick = () => setSahaSubmode(b.dataset.sahaSub));
        document.getElementById("sahaSendSurveyBtn").onclick = openSurveySubmitModal;
        document.getElementById("sahaOpenHomeSurveysBtn").onclick = () => {
            openFieldSurveyPickerModal();
        };
        document.getElementById("ahBackFieldBtn").onclick = () => setWorkspaceMode("field");
        document.getElementById("ahSurveyEditSaveBtn").onclick = () => finishAdminSurveyMapEdit(true);
        document.getElementById("ahSurveyEditCancelBtn").onclick = () => finishAdminSurveyMapEdit(false);

        document.getElementById("sahaEditClose").onclick = closeEditWin;
        document.getElementById("sahaSendFieldBtn").onclick = openFieldSubmitModal;
        document.getElementById("sahaOpticMuftaBtn").onclick = openOpticMuftaModal;
        document.getElementById("sahaOpticFaultBtn").onclick = openOpticFaultModal;
        document.getElementById("sahaSyncQueueBtn").onclick = flushOfflineQueue;
        document.getElementById("sahaJournalBtn").onclick = openJournalModal;
        document.getElementById("sahaImportKmzBtn").onclick = () => document.getElementById("sahaKmzFileInp").click();
        document.getElementById("sahaKmzFileInp").onchange = e => { if (e.target.files?.[0]) importKmzFile(e.target.files[0]); e.target.value = ""; };
        document.getElementById("sahaExportKmz").onclick = openKmzChoiceModal;
        document.getElementById("sahaKmzClose").onclick = () => { document.getElementById("sahaKmzModal").hidden = true; };
        document.getElementById("sahaKmzModal").onclick = e => { if (e.target.id === "sahaKmzModal") e.target.hidden = true; };

        window.addEventListener("online", () => { flushOfflineQueue(); pullSupabaseFieldData(); });
        window.addEventListener("bcg-pmo-updated", () => {
            renderPickerDropdowns();
            refreshMap();
        });
    }

    function attachMapListeners() {
        if (!window.map) { setTimeout(attachMapListeners, 250); return; }
        const m = window.map;
        let styleTimer = null;
        const onReady = () => { ensureMapLayers(); refreshMap(); };
        if (m.isStyleLoaded?.()) onReady(); else m.once("load", onReady);
        m.on("styledata", () => {
            if (m.getLayer("saha-points") && m.getLayer("saha-lines")) return;
            clearTimeout(styleTimer);
            styleTimer = setTimeout(onReady, 120);
        });
        m.on("move", () => { if (rt.placing) updateReticleCoords(); });
        let clZoomTimer = null;
        m.on("zoomend", () => {
            if (rt.mode === "admin_home" && activeAdminHomeTab === "projects" && !rt.editingInventoryProjId) {
                clearTimeout(clZoomTimer);
                clZoomTimer = setTimeout(refreshMap, 60);
            }
        });
        m.on("click", "saha-home-clusters", e => {
            const f = e.features?.[0];
            if (!f) return;
            try {
                const bb = JSON.parse(f.properties?.bbox || "[]");
                if (bb.length === 4 && (Math.abs(bb[2] - bb[0]) > 0.0005 || Math.abs(bb[3] - bb[1]) > 0.0005)) {
                    m.fitBounds([[bb[0], bb[1]], [bb[2], bb[3]]], { padding: 80, maxZoom: 15.5, duration: 550 });
                    return;
                }
            } catch (_) {}
            const c = f.geometry?.coordinates;
            if (Array.isArray(c)) m.flyTo({ center: c, zoom: Math.min(16, (m.getZoom?.() || 10) + 3), duration: 550 });
        });
        m.on("mouseenter", "saha-home-clusters", () => { m.getCanvas().style.cursor = "pointer"; });
        m.on("mouseleave", "saha-home-clusters", () => { if (!rt.draggingVert) m.getCanvas().style.cursor = ""; });
        m.on("click", "saha-repair-dot", () => { if (rbac().can("viewHome") && !window.BCG_GIS_LIB?.isBusy?.()) openHomePanelTab("repairs"); });
        m.on("mouseenter", "saha-repair-dot", () => { m.getCanvas().style.cursor = "pointer"; });
        m.on("mouseleave", "saha-repair-dot", () => { if (!rt.draggingVert) m.getCanvas().style.cursor = ""; });
        m.on("click", "saha-permits-dot", () => { if (rbac().can("viewHome") && !window.BCG_GIS_LIB?.isBusy?.()) openHomePanelTab("permits"); });
        m.on("mouseenter", "saha-permits-dot", () => { m.getCanvas().style.cursor = "pointer"; });
        m.on("mouseleave", "saha-permits-dot", () => { if (!rt.draggingVert) m.getCanvas().style.cursor = ""; });
        m.on("click", "saha-tasks-dot", () => { if (rbac().can("viewHome") && !window.BCG_GIS_LIB?.isBusy?.()) openHomePanelTab("tasks"); });
        m.on("mouseenter", "saha-tasks-dot", () => { m.getCanvas().style.cursor = "pointer"; });
        m.on("mouseleave", "saha-tasks-dot", () => { if (!rt.draggingVert) m.getCanvas().style.cursor = ""; });

        // Xəritədə nöqtə və xətt təpələrini sürüşdürmə (Mouse + Touch — Sahə və Admin HOME Nöqtə Təyini)
        const startDrag = e => {
            const inHomeSvEdit = rt.mode === "admin_home" && Boolean((rt.editingSurveyId && rbac().can("editSurvey")) || (rt.editingInventoryProjId && rbac().can("verifyMap")));
            if (!rt.editingId || (rt.mode !== "field" && !inHomeSvEdit) || !rbac().can("editMap")) return;
            const hit = m.queryRenderedFeatures(e.point, { layers: ["saha-edit-verts"].filter(l => m.getLayer(l)) });
            if (!hit.length) return;
            e.preventDefault();
            const idx = Number(hit[0].properties?.idx ?? 0);
            const curEd = findEditableItem(rt.editingId);
            if (rbac().getRole() === "optic" && curEd && !canMoveItem(curEd)) {
                rt.editingId = null; refreshMap();
                return notify("Bu mufta üçün 2 yer dəyişmə hüququ bitib — admin ilə əlaqə saxlayın", "warning");
            }
            const origCoords = curEd ? JSON.parse(JSON.stringify(curEd.coords)) : null;
            pushUndo();
            rt.editVertIdx = idx;
            rt.draggingVert = { id: rt.editingId, idx, origCoords };
            m.dragPan.disable();
            m.getCanvas().style.cursor = "grabbing";
        };
        const moveDrag = e => {
            if (!rt.draggingVert) return;
            const ed = findEditableItem(rt.draggingVert.id);
            if (!ed) return;
            const p = [Number(e.lngLat.lng.toFixed(6)), Number(e.lngLat.lat.toFixed(6))];
            if (ed.type === "point") {
                ed.coords = p;
                const el = document.getElementById("edMeas");
                if (el) el.textContent = `Lat: ${p[1].toFixed(6)} · Lng: ${p[0].toFixed(6)}`;
            } else if (ed.type === "line" || ed.type === "polygon") {
                ed.coords[rt.draggingVert.idx] = p;
                const el = document.getElementById("edMeas");
                if (el) el.textContent = ed.type === "line" ? `Uzunluq: ${Math.round(lineMeters(ed.coords))} m` : `Sahə: ${Math.round(polyAreaM2(ed.coords))} m²`;
            }
            refreshMap();
        };
        const endDrag = () => {
            if (!rt.draggingVert) return;
            const { id, origCoords } = rt.draggingVert;
            const ed = findEditableItem(id);
            rt.draggingVert = null;
            m.dragPan.enable();
            m.getCanvas().style.cursor = "";
            // QIZIL QAYDA: Sürüşdürülən nöqtə/təpə RM/Azərbaycan sərhədindən kənara çıxa bilməz!
            if (ed && !assertInsideAzerbaijan(ed.type, ed.coords).ok) {
                if (origCoords) ed.coords = origCoords;
                refreshMap();
                return;
            }
            if (ed && ed.fromDb && rt.mode === "field" && rt.sahaSubmode === "exec") {
                const movedOptic = rbac().getRole() === "optic" && JSON.stringify(origCoords) !== JSON.stringify(ed.coords);
                if (movedOptic) {
                    const cnt = incItemMoveCount(ed);
                    const left = Math.max(0, OPTIC_EDIT_LIMIT - cnt);
                    notify(left > 0 ? `📍 Mufta yeri yeniləndi (qalan yer dəyişmə: ${left})` : "📍 Mufta yeri yeniləndi (son yer dəyişmə istifadə olundu)", "success");
                    if (left === 0) { rt.editingId = null; }
                }
                syncDbUpdate(ed.id, {
                    coords: ed.coords,
                    length_m: ed.type === "line" ? Math.round(lineMeters(ed.coords)) : 0,
                    ...(movedOptic ? { note: ed.note } : {})
                });
            }
            saveStore(); selectItem(id, false);
            if (rt.mode === "admin_home" && rt.editingSurveyId) renderAdminHome();
        };
        bindSahaVertexRightClick(m);
        m.on("mousedown", "saha-edit-verts", startDrag);
        m.on("touchstart", "saha-edit-verts", startDrag);
        m.on("mousemove", moveDrag);
        m.on("touchmove", moveDrag);
        m.on("mouseup", endDrag);
        m.on("touchend", endDrag);
        m.on("touchcancel", endDrag);
        m.on("mouseenter", "saha-edit-verts", () => { if (rt.editingId) m.getCanvas().style.cursor = "grab"; });
        m.on("mouseleave", "saha-edit-verts", () => { if (!rt.draggingVert) m.getCanvas().style.cursor = ""; });
    }

    window.refreshSahaUnifiedMap = refreshMap;
    // Baza-da çəkmə / redaktə / xətkeş aktivdirsə xəritə klikləri yalnız ona gedir
    window.handleSahaUnifiedMapClick = e => {
        if (window.BCG_GIS_LIB?.isBusy?.()) return true;
        if (typeof tools !== "undefined" && tools.isActive?.()) return false; // HOME və Optikçidə Status xətkeşi işləyir
        const r = handleMapClick(e);
        // HOME → Baza: xəritədəki sahə obyektinə klik → soldakı qovluğu açıb yandırıb-söndür
        try {
            if (rt.mode === "admin_home" && activeHomeTabs.has("projects")) {
                const f = (window.map?.queryRenderedFeatures(e.point) || []).find(x => x?.properties?.id && !/^gl-/.test(x.layer?.id || ""));
                if (f) window.BCG_GIS_LIB?.revealField?.(f.properties.id);
            }
        } catch (_) {}
        return r;
    };
    window.setBcgWorkspaceMode = setWorkspaceMode;
    window.applySahaRoleUI = applySahaRoleUI;

    /* ========================================================================
       10) PREMIUM UX/UI MODULLARI:
           #29 Günəş Rejimi · #8 Qlobal Axtarış · #10 Audit & Backup
           #2 KPI & Qəza SLA Hesabatı · #13 Tapşırıq · #17 İcazə İzləməsi
       ======================================================================== */
    // ☀️ Günəş rejimi YALNIZ Sahə və Optikçi (field) rejimində tətbiq olunur; HOME/Status-da həmişə tünd Impeccable
    let sunPref = false;
    function applySunMode(enabled) {
        sunPref = Boolean(enabled);
        try { localStorage.setItem("bcg_sun_mode", sunPref ? "1" : "0"); } catch (_) {}
        const curMode = rt.mode || document.body.dataset.workspaceMode;
        // HOME həmişə AÇIQ (Google Earth kimi); Sahə/Optikçidə ☀️ seçimə görə; Status öz 🎨 temasındadır
        const isSun = curMode === "admin_home" || (sunPref && (rt.mode === "field" || document.body.dataset.workspaceMode === "field"));
        document.body.classList.toggle("saha-sun-mode", isSun);
        // 🌙 AY (qara) tema: HOME-da ayrıca seçim (standart — Günəş/açıq); Sahə/Optikçidə Günəş deyilsə tünd
        let homeMoon = false;
        try { homeMoon = localStorage.getItem("bcg_home_moon") === "1"; } catch (_) {}
        const isHome = curMode === "admin_home";
        const moon = isHome ? homeMoon : !isSun;
        document.body.classList.toggle("bcg-moon", isHome && homeMoon);
        const rb = document.getElementById("themeRailBtn");
        if (rb) {
            rb.innerHTML = moon ? `<i class="fa-solid fa-moon"></i>` : `<i class="fa-solid fa-sun"></i>`;
            rb.classList.toggle("moon", moon);
            rb.title = moon ? "🌙 Ay (tünd) tema — klik: ☀️ Günəş (açıq)" : "☀️ Günəş (açıq) tema — klik: 🌙 Ay (tünd)";
        }
        ["sahaSunModeBtn", "ahSunModeBtn"].forEach(id => {
            const b = document.getElementById(id);
            if (!b) return;
            b.innerHTML = isSun ? `<i class="fa-solid fa-moon" style="color:#0284c7"></i>` : `<i class="fa-solid fa-sun" style="color:#fbbf24"></i>`;
            b.title = isSun ? "Tünd temaya qayıt" : "Günəş (yüksək kontrast) rejiminə keç";
        });
    }

    // Sağ alət relsindəki ☀️/🌙 düyməsi: HOME-da açıq ↔ qara; Sahə/Optikçidə Günəş ↔ tünd
    function toggleRailTheme() {
        const mode = rt.mode || document.body.dataset.workspaceMode;
        if (mode === "admin_home") {
            let cur = false;
            try { cur = localStorage.getItem("bcg_home_moon") === "1"; } catch (_) {}
            try { localStorage.setItem("bcg_home_moon", cur ? "0" : "1"); } catch (_) {}
            applySunMode(sunPref);
            try { syncBarThemeToggle(); } catch (_) {}
            notify(cur ? "☀️ Günəş (açıq) tema" : "🌙 Ay (tünd) tema", "info");
        } else toggleSunMode();
    }
    function toggleSunMode() {
        const next = !sunPref;
        applySunMode(next);
        notify(next ? "☀️ Günəş rejimi aktivdir (yüksək kontrast)" : "🌙 Tünd şüşəli tema aktivdir", "info");
    }

    function logAudit(action, entityType, entityId, summary, details = {}) {
        const entry = {
            id: uid("aud"),
            action: String(action || "update"),
            entity_type: String(entityType || "item"),
            entity_id: String(entityId || ""),
            summary: String(summary || ""),
            actor_email: rbac().getUserEmail(),
            actor_name: rbac().getUserName(),
            actor_role: rbac().getRole(),
            details,
            created_at: new Date().toISOString()
        };
        store.auditLogs = [entry, ...(store.auditLogs || [])].slice(0, 300);
        saveStore();
        const db = getDbApi();
        if (db && navigator.onLine && db.insertAuditLog) {
            db.insertAuditLog(entry).catch(() => {});
        }
    }

    /* 🔔 BİLDİRİŞLƏR paneli — son vurulan muftalar (bildiriş gəlib-getsə də siyahıda qalır) */
    function doneMuftaTs(it) { const { meta } = unpackMuftaMeta(it.note); return meta.completedAt || it.createdAt || ""; }
    function recentDoneMuftas(days) {
        const cut = days > 0 ? Date.now() - days * 86400000 : 0;
        return store.items
            .filter(it => it && isMuftaItemObj(it) && !isWaitingMufta(it))
            .filter(it => { if (!cut) return true; const t = new Date(doneMuftaTs(it)).getTime(); return Number.isFinite(t) && t >= cut; })
            .sort((a, b) => String(doneMuftaTs(b)).localeCompare(String(doneMuftaTs(a))));
    }
    function unseenDoneMuftas() {
        const seen = store.config?.notifSeenAt || "";
        const meMail = String(rbac().getUserEmail?.() || "").toLowerCase();
        return recentDoneMuftas(7).filter(it => {
            if (String(doneMuftaTs(it)) <= seen) return false;
            const em = String(unpackMuftaMeta(it.note).meta.completedByEmail || "").toLowerCase();
            return !(meMail && em === meMail);
        });
    }
    // 🕒 "Muftalar" qovluğundakı saat düyməsi: görülməmiş yeni vurulan muftaların sayı (zəng 🔔 yenə push bildirişləri üçündür)
    function recentMuftaUnseenCount() {
        if (store.config && !store.config.notifSeenAt) { store.config.notifSeenAt = new Date().toISOString(); saveStore(); } // ilk dəfə: köhnələr "yeni" sayılmır
        return unseenDoneMuftas().length;
    }
    function updateNotifBadge() {
        const n = recentMuftaUnseenCount();
        document.querySelectorAll("[data-gl-recent]").forEach(b => {
            let dot = b.querySelector(".gl-mft-recent-n");
            if (!dot) { dot = document.createElement("span"); dot.className = "gl-mft-recent-n"; b.appendChild(dot); }
            dot.hidden = n === 0;
            dot.textContent = String(n);
            b.classList.toggle("on", Boolean(document.getElementById("mftRecentWin")));
            b.title = n ? `${n} yeni vurulan mufta — son vurulanlara bax` : "Son vurulan muftalar";
        });
    }
    // 🕒 SON VURULAN MUFTALAR — ayrı (sürüşdürülə bilən) pəncərə; xəritəni bağlamır
    function renderRecentMuftasWin() {
        const win = document.getElementById("mftRecentWin");
        if (!win) return;
        const days = Number.isFinite(Number(store.config.notifRange)) ? Number(store.config.notifRange) : 7;
        const seenBefore = win.dataset.seenBefore || "";
        const list = recentDoneMuftas(days);
        win.querySelector(".mft-rw-cnt").textContent = String(list.length);
        win.querySelector(".mft-rw-pills").innerHTML = [[1, "Bugün"], [7, "7 gün"], [30, "30 gün"], [0, "Hamısı"]].map(([d, l]) => `<button type="button" class="bcg-range-pill ${days === d ? "active" : ""}" data-nf-d="${d}">${l}</button>`).join("");
        win.querySelector(".mft-rw-list").innerHTML = list.length ? list.slice(0, 300).map(it => {
            const { meta } = unpackMuftaMeta(it.note);
            const ts = doneMuftaTs(it);
            const prj = store.projects.find(p => p.id === it.projectId);
            const isNew = Boolean(seenBefore) && String(ts) > seenBefore;
            return `<div class="ah-card resolved-flt mft-rw-card" data-nf-mft="${esc(it.id)}" title="Xəritədə göstər">
                <div class="ah-card-top"><strong>🟢 ${esc(it.name || muftaBrandLabel(it.objType))}</strong>${isNew ? `<span class="ah-new-pill">YENİ</span>` : `<span class="ah-badge">${esc(muftaBrandLabel(it.objType))}</span>`}</div>
                <small class="mft-rw-sub">${esc([it.pointLabel, prj?.name].filter(Boolean).join(" · ") || "—")}</small>
                <small class="mft-rw-who">👤 ${esc(meta.completedBy || it.createdByName || "Optikçi")}${ts ? ` · <span class="tnum">${esc(fmtTs(ts))}</span>` : ""}</small>
            </div>`;
        }).join("") : `<div class="mft-rw-empty">Bu müddətdə vurulan mufta yoxdur.</div>`;
        win.querySelectorAll("[data-nf-d]").forEach(b => b.onclick = () => { store.config.notifRange = Number(b.dataset.nfD); saveStore(); renderRecentMuftasWin(); });
        win.querySelectorAll("[data-nf-mft]").forEach(c => c.onclick = () => {
            if (window.innerWidth <= 760) win.remove(); // telefonda xəritə görünsün
            window.BCG_SAHA_BRIDGE?.openItem?.(c.dataset.nfMft);
        });
        // Görüldü: saydakı rəqəm sıfırlanır (YENİ nişanı pəncərə açıq qaldıqca qalır)
        const newest = list.length ? String(doneMuftaTs(list[0])) : "";
        const nowIso = new Date().toISOString();
        store.config.notifSeenAt = newest && newest > nowIso ? newest : nowIso;
        saveStore();
        updateNotifBadge();
    }
    function openRecentMuftasWin(forceOpen = false) {
        let win = document.getElementById("mftRecentWin");
        if (win && !forceOpen) { win.remove(); updateNotifBadge(); return; }
        if (!win) {
            win = document.createElement("div");
            win.id = "mftRecentWin";
            win.className = "saha-modal-card mft-recent-win";
            win.dataset.seenBefore = store.config?.notifSeenAt || "";
            win.innerHTML = `
                <div class="saha-edit-head"><span>🕒 Son vurulan muftalar <b class="tnum mft-rw-cnt"></b></span><button type="button" class="saha-node-kmz" data-mft-rw-x title="Bağla">✕</button></div>
                <div class="bcg-range-pills mft-rw-pills"></div>
                <div class="mft-rw-list"></div>`;
            document.body.appendChild(win);
            win.querySelector("[data-mft-rw-x]").onclick = () => { win.remove(); updateNotifBadge(); };
        }
        renderRecentMuftasWin();
    }
    function updateHomeToolDots() {
        try { updateNotifBadge(); } catch (_) {}
        const openTasks = (store.tasks || []).filter(t => t && t.target_role !== "repair" && t.status !== "done").length;
        const tDot = document.getElementById("ahTasksDot");
        if (tDot) {
            tDot.hidden = openTasks === 0;
            tDot.textContent = String(openTasks);
        }
        const openRepairs = (store.tasks || []).filter(t => t && t.target_role === "repair" && t.status !== "done").length;
        const rDot = document.getElementById("ahRepairsDot");
        if (rDot) {
            rDot.hidden = openRepairs === 0;
            rDot.textContent = String(openRepairs);
            rDot.style.background = openRepairs > 0 ? "#a855f7" : "";
            rDot.style.color = openRepairs > 0 ? "#fff" : "";
        }
        const nowMs = Date.now();
        const activePermits = (store.permits || []).filter(p => p && p.status !== "closed");
        const hasExpired = activePermits.some(p => p.expiry_date && Math.ceil((new Date(p.expiry_date).getTime() - nowMs) / 86400000) < 0);
        const hasSoon = activePermits.some(p => {
            if (!p.expiry_date) return false;
            const d = Math.ceil((new Date(p.expiry_date).getTime() - nowMs) / 86400000);
            return d >= 0 && d <= 3;
        });
        const pDot = document.getElementById("ahPermitsDot");
        if (pDot) {
            pDot.hidden = activePermits.length === 0;
            pDot.textContent = String(activePermits.length);
            pDot.style.background = hasExpired ? "#dc2626" : (hasSoon ? "#d97706" : "");
            pDot.style.color = (hasExpired || hasSoon) ? "#fff" : "";
        }
        const canHome = rbac().can("viewHome");
        const tkBtn = document.getElementById("ahOpenTasksBtn");
        const pmBtn = document.getElementById("ahOpenPermitsBtn");
        const rpBtn = document.getElementById("ahOpenRepairsBtn");
        if (tkBtn) tkBtn.hidden = !canHome;
        if (pmBtn) pmBtn.hidden = !canHome;
        if (rpBtn) rpBtn.hidden = !canHome;
    }

    /* --- #8 QLOBAL AXTARIŞ (SPOTLIGHT) --- */
    let activeSearchCat = "all";
    function openGlobalSearch() {
        const modal = document.getElementById("bcgSearchModal");
        const inp = document.getElementById("bcgSearchInput");
        if (!modal || !inp) return;
        modal.hidden = false;
        inp.value = "";
        renderGlobalSearchResults("");
        setTimeout(() => inp.focus(), 40);
    }

    /* v183: Ctrl+K nəticəsinə klik → xəritədə HƏMİN obyekt aydın göstərilir: yanıb-sönən sarı halqa + ad etiketi,
       xətt/poliqon üçün sarı parıltı. Qovluğu sönülü olsa da görünür; 12 saniyədən və ya xəritəyə klikdən sonra itir. */
    let searchHl = null;
    function clearSearchFocus() {
        if (!searchHl) return;
        try { searchHl.marker?.remove(); } catch (_) {}
        const m = window.map;
        try { if (m?.getLayer("bcg-search-hl-line")) m.removeLayer("bcg-search-hl-line"); if (m?.getLayer("bcg-search-hl-glow")) m.removeLayer("bcg-search-hl-glow"); if (m?.getSource("bcg-search-hl")) m.removeSource("bcg-search-hl"); } catch (_) {}
        clearTimeout(searchHl.t);
        try { m?.off("click", searchHl.onClick); } catch (_) {}
        searchHl = null;
    }
    function showSearchFocus(geom, label, color = "#facc15") {
        const m = window.map;
        if (!m || !geom) return;
        clearSearchFocus();
        let pt = null, lines = [];
        if (geom.type === "point") pt = geom.coords;
        else if (geom.type === "points") { lines = []; pt = geom.coords[0]; }
        else { lines = [geom.coords]; pt = geom.coords[Math.floor(geom.coords.length / 2)]; }
        if (!Array.isArray(pt) || !Number.isFinite(Number(pt[0])) || !Number.isFinite(Number(pt[1]))) return;
        searchHl = {};
        if (lines.length && lines[0].length >= 2) {
            try {
                m.addSource("bcg-search-hl", { type: "geojson", data: { type: "FeatureCollection", features: lines.map(c => ({ type: "Feature", geometry: { type: "LineString", coordinates: c }, properties: {} })) } });
                m.addLayer({ id: "bcg-search-hl-glow", type: "line", source: "bcg-search-hl", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": color, "line-width": 14, "line-opacity": 0.35, "line-blur": 4 } });
                m.addLayer({ id: "bcg-search-hl-line", type: "line", source: "bcg-search-hl", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": color, "line-width": 4, "line-opacity": 0.95 } });
            } catch (_) {}
        }
        const el = document.createElement("div");
        el.className = "bcg-search-hl";
        el.style.setProperty("--hl", color);
        el.innerHTML = `<span class="bcg-search-hl-ring"></span><span class="bcg-search-hl-ring r2"></span><span class="bcg-search-hl-dot"></span>${label ? `<span class="bcg-search-hl-lbl">${esc(label)}</span>` : ""}`;
        searchHl.marker = new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat(pt).addTo(m);
        searchHl.t = setTimeout(clearSearchFocus, 12000);
        searchHl.onClick = () => clearSearchFocus();
        setTimeout(() => { if (searchHl) m.once("click", searchHl.onClick); }, 900); // uçuş bitəndən sonra xəritəyə klik → itir
    }
    window.bcgShowSearchFocus = showSearchFocus;

    function closeGlobalSearch() {
        const modal = document.getElementById("bcgSearchModal");
        if (modal) modal.hidden = true;
    }

    function renderGlobalSearchResults(rawQuery) {
        const listEl = document.getElementById("bcgSearchList");
        if (!listEl) return;
        const q = String(rawQuery || "").trim().toLowerCase();
        const role = rbac().getRole();
        const isOptic = role === "optic";
        const hits = [];

        const pushHit = (cat, icon, color, title, sub, onPick) => {
            if (activeSearchCat !== "all" && activeSearchCat !== cat) return;
            const hay = `${title} ${sub}`.toLowerCase();
            if (q && !hay.includes(q)) return;
            hits.push({ cat, icon, color, title, sub, onPick });
        };

        // 1) Muftalar
        store.items.filter(isMuftaItemObj).forEach(it => {
            const prj = store.projects.find(p => p.id === it.projectId);
            const { meta } = unpackMuftaMeta(it.note);
            const w = isWaitingMufta(it);
            pushHit(
                "mufta",
                w ? "fa-hourglass-half" : "fa-plug",
                w ? "#fbbf24" : "#4ade80",
                `${it.name} · ${muftaBrandLabel(it.objType)}`,
                `${prj?.name || "Optik Muftalar"} · ${meta.fedPoints || it.pointLabel || "—"} · ${w ? "Gözləyir" : "Hazır"}`,
                () => {
                    closeGlobalSearch();
                    if (Array.isArray(it.coords) && window.map) {
                        collapseHomeDrawer();
                        if (rt.mode === "field") setSahaSideClosed(true);
                        window.map.flyTo({ center: it.coords, zoom: 18, duration: 650 });
                        showSearchFocus({ type: "point", coords: it.coords }, it.name, w ? "#f59e0b" : "#22c55e");
                        setTimeout(() => showMuftaPopup(it.id), 700); // xəritədəki pəncərə (mərkəzi modal xəritəni örtməsin)
                    } else openMuftaDetailCard(it.id);
                }
            );
        });

        // 2) Aktiv & Arxiv Qəzalar
        const seenF = new Set();
        [...(store.faults || []), ...(store.opticFaultArchive || [])].forEach(f => {
            if (!f || !f.id || seenF.has(f.id)) return;
            seenF.add(f.id);
            const stg = getFaultStage(f);
            const stLbl = stg === "resolved" ? "🟢 Arxiv" : (stg === "fo_pulled" ? "🟠 FO çəkildi" : "🔴 Aktiv Qəza");
            pushHit(
                "fault",
                "fa-triangle-exclamation",
                stg === "resolved" ? "#4ade80" : (stg === "fo_pulled" ? "#fbbf24" : "#f87171"),
                `${f.tsh_no || "Qəza"} · ${stLbl}`,
                `${f.reported_by_name || f.reported_by || "Optikçi"} · ${f.needed_material || "—"}`,
                () => {
                    closeGlobalSearch();
                    if (window.map && Number.isFinite(Number(f.lat)) && Number.isFinite(Number(f.lng))) {
                        collapseHomeDrawer();
                        if (rt.mode === "field") setSahaSideClosed(true);
                        window.map.flyTo({ center: [Number(f.lng), Number(f.lat)], zoom: 18, duration: 650 });
                        showSearchFocus({ type: "point", coords: [Number(f.lng), Number(f.lat)] }, f.tsh_no || "Qəza", stg === "resolved" ? "#22c55e" : "#ef4444");
                    } else if (f.status === "active") openFaultDetailModal(f.id); // koordinatı yoxdursa — məlumat kartı
                }
            );
        });

        // 3) Sahə Obyektləri (optikçiyə gizli)
        if (!isOptic) {
            store.items.filter(it => !isMuftaItemObj(it)).forEach(it => {
                const prj = store.projects.find(p => p.id === it.projectId);
                pushHit(
                    "item",
                    it.type === "line" ? "fa-route" : "fa-location-dot",
                    "#38bdf8",
                    `${it.name} · ${it.pointLabel || prj?.name || "Sahə"}`,
                    `${prj?.name || "Ümumi"} · ${resolveSubGroup(it.objType, it.owner)} · ${it.createdByName || ""}`,
                    () => {
                        closeGlobalSearch();
                        collapseHomeDrawer();
                        if (rt.mode === "field") setSahaSideClosed(true);
                        flyHomeToItem(it);
                        if (Array.isArray(it.coords)) showSearchFocus(it.type === "point" ? { type: "point", coords: it.coords } : { type: "line", coords: it.type === "polygon" && it.coords.length > 2 ? [...it.coords, it.coords[0]] : it.coords }, it.name);
                    }
                );
            });
        }

        // 4) Nöqtə Təyinləri (yalnız icazəsi olanlara)
        if (rbac().can("viewSurvey")) {
            (store.surveys || []).forEach(sv => {
                pushHit(
                    "survey",
                    "fa-compass-drafting",
                    "#22d3ee",
                    `${sv.point_name} · ${sv.project_title || "Nöqtə Təyini"}`,
                    `Optik: ${sv.optic_source || "—"} · ${sv.created_by_name || ""}`,
                    () => {
                        closeGlobalSearch();
                        collapseHomeDrawer();
                        if (rt.mode === "field") setSahaSideClosed(true);
                        flyToSurvey(sv);
                        const svPt = (sv.items || []).find(x => x && x.type === "point" && Array.isArray(x.coords) && x.coords.length === 2)?.coords
                            || (Number.isFinite(Number(sv.lng)) && Number.isFinite(Number(sv.lat)) ? [Number(sv.lng), Number(sv.lat)] : null);
                        if (svPt) showSearchFocus({ type: "point", coords: svPt }, sv.point_name, "#22d3ee");
                    }
                );
            });
        }

        const shown = hits.slice(0, 40);
        if (!shown.length) {
            listEl.innerHTML = `<div style="padding:20px;text-align:center;color:#94a3b8;font-size:12px">Uyğun nəticə tapılmadı.</div>`;
            return;
        }
        listEl.innerHTML = shown.map((h, i) => `
            <div class="bcg-search-item" data-sr-idx="${i}">
                <span class="bcg-search-ico" style="color:${h.color}"><i class="fa-solid ${h.icon}"></i></span>
                <div class="bcg-search-meta">
                    <div class="bcg-search-title">${esc(h.title)}</div>
                    <div class="bcg-search-sub">${esc(h.sub)}</div>
                </div>
                <i class="fa-solid fa-arrow-right" style="color:#64748b;font-size:11px"></i>
            </div>`).join("");
        listEl.querySelectorAll("[data-sr-idx]").forEach(row => {
            row.onclick = () => shown[Number(row.dataset.srIdx)]?.onPick?.();
        });
    }

    /* --- #2 GÜNDƏLİK / AYLIQ KPI & QƏZA SLA HESABATI --- */
    function openKpiDashboardModal() {
        let rangeDays = 30;
        const renderKpi = body => {
            const now = Date.now();
            const cutoff = rangeDays > 0 ? (now - rangeDays * 86400000) : 0;
            const inRange = iso => {
                if (!cutoff) return true;
                if (!iso) return false;
                const t = new Date(iso).getTime();
                return Number.isFinite(t) && t >= cutoff;
            };

            const itemsIn = store.items.filter(it => inRange(it.createdAt));
            const fieldItems = itemsIn.filter(it => !isMuftaItemObj(it));
            const doneMuftas = store.items.filter(it => {
                if (!isMuftaItemObj(it) || isWaitingMufta(it)) return false;
                const { meta } = unpackMuftaMeta(it.note);
                return inRange(meta.completedAt || it.createdAt);
            });
            const allFaults = (store.opticFaultArchive || []).filter(f => f && inRange(f.reported_at));
            const resolvedFaults = allFaults.filter(f => f.status === "resolved");

            let totalFoM = 0, totalPoles = 0, totalDigM = 0;
            const engMap = new Map();
            fieldItems.forEach(it => {
                const who = it.createdByName || it.createdBy || "Mühəndis";
                const rec = engMap.get(who) || { name: who, foM: 0, poles: 0, digM: 0, count: 0 };
                rec.count += 1;
                if (it.type === "line" && /^cable/i.test(it.objType || "")) {
                    const m = Math.round(lineMeters(it.coords));
                    totalFoM += m; rec.foM += m;
                } else if (it.type === "line" && /(trench|hdd)/i.test(it.objType || "")) {
                    const m = Math.round(lineMeters(it.coords));
                    totalDigM += m; rec.digM += m;
                } else if (/^pole/i.test(it.objType || "")) {
                    totalPoles += 1; rec.poles += 1;
                }
                engMap.set(who, rec);
            });

            const optMap = new Map();
            doneMuftas.forEach(it => {
                const { meta } = unpackMuftaMeta(it.note);
                const who = meta.completedBy || it.createdByName || "Optikçi";
                const rec = optMap.get(who) || { name: who, m12: 0, m24: 0, m48: 0, faults: 0 };
                if (/48/.test(it.objType || "")) rec.m48 += 1;
                else if (/12/.test(it.objType || "")) rec.m12 += 1;
                else rec.m24 += 1;
                optMap.set(who, rec);
            });
            resolvedFaults.forEach(f => {
                const who = f.resolved_by_name || f.resolved_by || "Optikçi";
                const rec = optMap.get(who) || { name: who, m12: 0, m24: 0, m48: 0, faults: 0 };
                rec.faults += 1;
                optMap.set(who, rec);
            });

            // Qəza SLA (orta bərpa müddəti)
            let slaSumMin = 0, slaCnt = 0;
            resolvedFaults.forEach(f => {
                if (f.reported_at && f.resolved_at) {
                    const diffMin = (new Date(f.resolved_at).getTime() - new Date(f.reported_at).getTime()) / 60000;
                    if (Number.isFinite(diffMin) && diffMin >= 0 && diffMin < 100000) {
                        slaSumMin += diffMin; slaCnt += 1;
                    }
                }
            });
            const avgSlaMin = slaCnt ? Math.round(slaSumMin / slaCnt) : 0;
            const avgSlaTxt = slaCnt ? (avgSlaMin >= 60 ? `${(avgSlaMin / 60).toFixed(1)} saat` : `${avgSlaMin} dəq`) : "—";

            const engRows = Array.from(engMap.values()).sort((a, b) => b.foM - a.foM);
            const optRows = Array.from(optMap.values()).sort((a, b) => (b.m12 + b.m24 + b.m48 + b.faults) - (a.m12 + a.m24 + a.m48 + a.faults));

            body.innerHTML = `
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                    <div class="bcg-range-pills">
                        <button class="bcg-range-pill ${rangeDays === 1 ? "active" : ""}" data-kpi-d="1">Bugün</button>
                        <button class="bcg-range-pill ${rangeDays === 7 ? "active" : ""}" data-kpi-d="7">7 Gün</button>
                        <button class="bcg-range-pill ${rangeDays === 30 ? "active" : ""}" data-kpi-d="30">30 Gün</button>
                        <button class="bcg-range-pill ${rangeDays === 0 ? "active" : ""}" data-kpi-d="0">Hamısı</button>
                    </div>
                    <button class="saha-foot-btn primary" id="kpiCsvBtn" style="height:30px;padding:0 12px;font-size:11.5px"><i class="fa-solid fa-file-excel"></i> Excel (CSV)</button>
                </div>
                <div class="bcg-kpi-grid">
                    <div class="bcg-kpi-card"><div class="bcg-kpi-val">${totalFoM.toLocaleString()} m</div><div class="bcg-kpi-lbl">Çəkilən FO Kabel</div></div>
                    <div class="bcg-kpi-card green"><div class="bcg-kpi-val">${totalPoles} əd · ${totalDigM} m</div><div class="bcg-kpi-lbl">Dirək · Qazıntı</div></div>
                    <div class="bcg-kpi-card amber"><div class="bcg-kpi-val">${doneMuftas.length}</div><div class="bcg-kpi-lbl">Vurulan Mufta</div></div>
                    <div class="bcg-kpi-card red"><div class="bcg-kpi-val">${resolvedFaults.length}/${allFaults.length} · ${avgSlaTxt}</div><div class="bcg-kpi-lbl">Qəza Bərpası · Orta SLA</div></div>
                </div>
                <div style="font-size:12px;font-weight:700;color:#38bdf8;margin-top:4px">👷 İş İcraçıları (Sahə Mühəndisləri)</div>
                <div class="bcg-table-wrap">
                    <table class="bcg-data-table">
                        <thead><tr><th>İcraçı</th><th>FO Kabel (m)</th><th>Dirək</th><th>Qazıntı (m)</th><th>Obyekt</th></tr></thead>
                        <tbody>${engRows.length ? engRows.map(r => `<tr><td><b>${esc(r.name)}</b></td><td>${r.foM} m</td><td>${r.poles}</td><td>${r.digM} m</td><td>${r.count}</td></tr>`).join("") : `<tr><td colspan="5" style="text-align:center;color:#94a3b8">Seçilmiş aralıqda sahə qeydi yoxdur</td></tr>`}</tbody>
                    </table>
                </div>
                <div style="font-size:12px;font-weight:700;color:#4ade80;margin-top:4px">🔧 Optikçilər (Mufta & Qəza Bərpası)</div>
                <div class="bcg-table-wrap">
                    <table class="bcg-data-table">
                        <thead><tr><th>Optikçi</th><th>FO-12</th><th>FO-24</th><th>FO-48</th><th>Cəmi Mufta</th><th>Həll Olunan Qəza</th></tr></thead>
                        <tbody>${optRows.length ? optRows.map(r => `<tr><td><b>${esc(r.name)}</b></td><td>${r.m12}</td><td>${r.m24}</td><td>${r.m48}</td><td><b>${r.m12 + r.m24 + r.m48}</b></td><td style="color:#4ade80"><b>${r.faults}</b></td></tr>`).join("") : `<tr><td colspan="6" style="text-align:center;color:#94a3b8">Seçilmiş aralıqda optikçi qeydi yoxdur</td></tr>`}</tbody>
                    </table>
                </div>`;

            body.querySelectorAll("[data-kpi-d]").forEach(b => b.onclick = () => {
                rangeDays = Number(b.dataset.kpiD);
                renderKpi(body);
            });
            body.querySelector("#kpiCsvBtn").onclick = () => {
                const csvRows = [
                    ["Rol", "Ad", "FO Kabel (m)", "Direk", "Qazinti (m)", "FO-12", "FO-24", "FO-48", "Hell olunan qeza"],
                    ...engRows.map(r => ["Muhendis", r.name, r.foM, r.poles, r.digM, 0, 0, 0, 0]),
                    ...optRows.map(r => ["Optikci", r.name, 0, 0, 0, r.m12, r.m24, r.m48, r.faults])
                ];
                const csv = "\uFEFF" + csvRows.map(r => r.map(v => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
                const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
                const a = document.createElement("a");
                a.href = URL.createObjectURL(blob);
                a.download = `BCG_KPI_Hesabat_${new Date().toISOString().slice(0, 10)}.csv`;
                a.click();
                notify("📊 KPI Hesabatı CSV (Excel) olaraq endirildi!", "success");
            };
        };
        openModal("📊 BCG GIS — KPI & Qəza SLA Hesabatı", "", renderKpi, { wide: true });
    }

    /* --- #10 AUDİT JURNALI & TAM EHTİYAT NÜSXƏ (BACKUP) --- */
    function openAuditBackupModal() {
        const canAdmin = rbac().can("verifyMap");
        const logs = (store.auditLogs || []).slice(0, 120);
        openModal("🛡️ Audit Jurnalı & Ehtiyat Nüsxə (Backup)", `
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
                <button class="saha-foot-btn primary" id="audExportJsonBtn" style="flex:1"><i class="fa-solid fa-download"></i> Tam Backup Endir (.json)</button>
                ${canAdmin ? `<label class="saha-foot-btn" style="flex:1;cursor:pointer"><i class="fa-solid fa-upload"></i> Backup Geri Yüklə<input type="file" id="audImportJsonInp" accept=".json" hidden></label>` : ""}
            </div>
            <div style="font-size:11.5px;color:#94a3b8">Son ${logs.length} əməliyyat (əlavə etmə, redaktə, təsdiq, mufta, tapşırıq):</div>
            <div class="bcg-table-wrap" style="max-height:52vh;overflow-y:auto">
                <table class="bcg-data-table">
                    <thead><tr><th>Tarix</th><th>İstifadəçi</th><th>Əməliyyat</th><th>Təsvir</th></tr></thead>
                    <tbody>${logs.length ? logs.map(l => `<tr>
                        <td style="white-space:nowrap;color:#94a3b8">${fmtTs(l.created_at)}</td>
                        <td><b>${esc(l.actor_name || l.actor_email || "—")}</b></td>
                        <td><span class="ah-chip">${esc(l.action || "—")}</span></td>
                        <td>${esc(l.summary || "—")}</td>
                    </tr>`).join("") : `<tr><td colspan="4" style="text-align:center;color:#94a3b8;padding:16px">Hələ audit qeydi yoxdur.</td></tr>`}</tbody>
                </table>
            </div>`, body => {
            body.querySelector("#audExportJsonBtn").onclick = () => {
                const snap = {
                    exportedAt: new Date().toISOString(),
                    version: "bcg-gis-backup-v1",
                    projects: store.projects || [],
                    items: store.items || [],
                    faults: store.opticFaultArchive || store.faults || [],
                    surveys: store.surveys || [],
                    tasks: store.tasks || [],
                    permits: store.permits || [],
                    auditLogs: store.auditLogs || []
                };
                const blob = new Blob([JSON.stringify(snap, null, 2)], { type: "application/json" });
                const a = document.createElement("a");
                a.href = URL.createObjectURL(blob);
                a.download = `BCG_GIS_Backup_${new Date().toISOString().slice(0, 10)}.json`;
                a.click();
                logAudit("backup_export", "system", "all", "Tam JSON ehtiyat nüsxəsi endirildi");
                notify("🛡️ Tam Backup (.json) endirildi!", "success");
            };
            body.querySelector("#audImportJsonInp")?.addEventListener("change", async e => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                    const txt = await f.text();
                    const parsed = JSON.parse(txt);
                    if (!Array.isArray(parsed.items)) throw new Error("Yanlış backup faylı");
                    if (!confirm(`Backup faylından ${parsed.items.length} obyekt, ${(parsed.surveys || []).length} nöqtə təyini lokal bazaya bərpa olunsun?`)) return;
                    if (Array.isArray(parsed.projects)) store.projects = parsed.projects;
                    if (Array.isArray(parsed.items)) store.items = parsed.items;
                    if (Array.isArray(parsed.surveys)) store.surveys = parsed.surveys;
                    if (Array.isArray(parsed.tasks)) store.tasks = parsed.tasks;
                    if (Array.isArray(parsed.permits)) store.permits = parsed.permits;
                    saveStore();
                    renderLeftTree(); renderAdminHome(); refreshMap();
                    notify("✅ Backup uğurla bərpa olundu!", "success");
                } catch (err) {
                    notify("Backup oxunmadı: " + (err?.message || err), "warning");
                }
            });
        }, { wide: true });
    }

    /* --- #13 İŞ TAPŞIRIĞI VER (TASK DISPATCH) --- */
    function getMyTasks(roleKey) {
        const myEmail = (rbac().getUserEmail() || "").toLowerCase();
        return (store.tasks || []).filter(t => {
            if (!t || t.status === "done" || t.target_role === "repair") return false;
            if (t.assignee_email && t.assignee_email.toLowerCase() === myEmail) return true;
            if (t.target_role !== roleKey) return false;
            if (roleKey === "optic" && Number.isFinite(Number(t.lat)) && Number.isFinite(Number(t.lng))) {
                return opticCanSeeCoord(Number(t.lng), Number(t.lat), t.created_by);
            }
            return true;
        });
    }

    function renderMyTasksSidebarBlock(roleKey) {
        const myTasks = getMyTasks(roleKey);
        const isOpt = roleKey === "optic";
        if (!myTasks.length && !isOpt) return "";
        const tOpen = !isOpt || store.opticOpen?.tasks !== false;
        const tVis = !isOpt || store.opticVis?.tasks !== false;
        return `<div style="margin-bottom:6px">
            <div class="saha-node saha-node-proj active-proj" ${isOpt ? 'data-opt-toggle="tasks"' : ""} style="border-left-color:#3b82f6;background:rgba(59,130,246,0.18)">
                ${isOpt ? `<span class="saha-caret">${tOpen ? "▾" : "▸"}</span><input type="checkbox" data-opt-vis="tasks" ${tVis ? "checked" : ""} title="Xəritədə göstər/gizlət">` : ""}
                <i class="fa-solid fa-list-check" style="color:#93c5fd"></i>
                <span class="saha-node-lbl">📋 Tapşırıqlarım</span>
                <span class="saha-sub-metric">${myTasks.length}</span>
            </div>
            ${tOpen && !myTasks.length ? `<div class="saha-node-items"><div class="saha-tree-empty" style="padding:8px 10px">Açıq tapşırıq yoxdur.</div></div>` : ""}
            ${tOpen && myTasks.length ? `<div class="saha-node-items">${myTasks.map(t => `
                <div class="saha-node saha-node-itemrow" data-my-task="${esc(t.id)}" style="border-left:2px solid ${t.priority === "urgent" ? "#ef4444" : "#3b82f6"}">
                    <span>${t.priority === "urgent" ? "🔴" : "📋"}</span>
                    <span class="saha-node-lbl">${esc(t.title)}${t.due_date ? ` (${esc(t.due_date)})` : ""}</span>
                    <span class="saha-sub-metric" style="color:#4ade80">Bax</span>
                </div>`).join("")}</div>` : ""}
        </div>`;
    }

    function bindMyTasksSidebar(wrap) {
        wrap.querySelectorAll("[data-my-task]").forEach(row => row.onclick = () => {
            const t = (store.tasks || []).find(x => x.id === row.dataset.myTask);
            if (!t) return;
            if (window.map && Number.isFinite(Number(t.lat)) && Number.isFinite(Number(t.lng))) {
                setSahaSideClosed(true);
                window.map.flyTo({ center: [Number(t.lng), Number(t.lat)], zoom: 17.5, duration: 650 });
            }
            openModal(`📋 Tapşırıq · ${t.title}`, `
                <div style="font-size:12px;line-height:1.55">
                    <div><b>Prioritet:</b> ${t.priority === "urgent" ? "<span style='color:#f87171;font-weight:700'>🔴 Təcili</span>" : "Normal"}</div>
                    ${t.project_title ? `<div><b>Layihə / Nöqtə:</b> ${esc(t.project_title)}${t.point_name ? ` · ${esc(t.point_name)}` : ""}</div>` : ""}
                    ${t.due_date ? `<div><b>Son tarix:</b> ${esc(t.due_date)}</div>` : ""}
                    <div><b>Təyin edən:</b> ${esc(t.created_by_name || "Admin")} · <small style="color:#94a3b8">${fmtTs(t.created_at)}</small></div>
                    ${t.description ? `<div style="margin-top:6px;padding:7px 9px;border-radius:8px;background:rgba(30,41,59,0.6)">${esc(t.description)}</div>` : ""}
                </div>
                <div class="saha-field"><span>İcra qeydi (istəyə bağlı)</span><input class="saha-sel" id="tkDoneNote" placeholder="Nə edildi?"></div>
                <button class="saha-foot-btn primary" id="tkMarkDoneBtn" style="width:100%;height:40px"><i class="fa-solid fa-check-double"></i> ✓ İcra Olundu</button>`, body => {
                body.querySelector("#tkMarkDoneBtn").onclick = async () => {
                    const note = body.querySelector("#tkDoneNote").value.trim();
                    const patch = {
                        status: "done",
                        completed_by: rbac().getUserName(),
                        completed_at: new Date().toISOString(),
                        complete_note: note
                    };
                    Object.assign(t, patch);
                    const db = getDbApi();
                    if (db && navigator.onLine && db.updateFieldTask) {
                        db.updateFieldTask(t.id, patch).catch(() => {});
                        db.triggerWebPush?.({
                            kind: "pending",
                            title: `✅ Tapşırıq İcra Olundu`,
                            body: `${rbac().getUserName()}: ${t.title}`,
                            url: "./?homeTab=projects",
                            roles: ["admin"]
                        });
                    }
                    logAudit("task_done", "task", t.id, `Tapşırıq icra olundu: ${t.title}`);
                    saveStore(); updateHomeToolDots(); renderLeftTree();
                    document.getElementById("sahaKmzModal").hidden = true;
                    notify("✅ Tapşırıq icra olundu kimi qeyd edildi!", "success");
                };
            });
        });
    }

    function openHomePanelTab(k) {
        activeHomeTabs.add(k);
        activeAdminHomeTab = k;
        document.querySelectorAll(".ah-tab[data-ahtab]").forEach(t => t.classList.toggle("active", activeHomeTabs.has(t.dataset.ahtab)));
        document.getElementById("adminHomeDrawer")?.classList.remove("collapsed");
        renderAdminHome(); refreshMap();
    }
    function openTasksModal(target) {
        const canCreate = rbac().can("verifyMap");
        let showForm = false;
        const drawTasks = body => {
            const tasks = (store.tasks || []).filter(t => t && t.target_role !== "repair").sort((a, b) => (a.status === "done" ? 1 : 0) - (b.status === "done" ? 1 : 0));
            body.innerHTML = `
                <div style="display:flex;flex-direction:column;gap:7px;max-height:54vh;overflow-y:auto">
                    ${tasks.length ? tasks.map(t => {
                        const isDone = t.status === "done";
                        return `<div class="bcg-task-card ${isDone ? "done" : (t.priority === "urgent" ? "urgent" : "")}">
                            <div class="ah-card-top">
                                <strong>${isDone ? "✅" : (t.priority === "urgent" ? "🔴" : "📋")} ${esc(t.title)}</strong>
                                <span class="ah-badge ${isDone ? "ok" : (t.priority === "urgent" ? "red" : "pend")}">${isDone ? "İcra olundu" : (t.target_role === "optic" ? "Optikçi" : "Sahə")}</span>
                            </div>
                            <small style="color:#94a3b8">${t.project_title ? `📁 ${esc(t.project_title)} · ` : ""}${t.due_date ? `📅 Son: ${esc(t.due_date)} · ` : ""}🕒 ${fmtTs(t.created_at)}</small>
                            ${t.description ? `<div style="font-size:11.5px">${esc(t.description)}</div>` : ""}
                            ${isDone ? `<small style="color:#86efac">✓ ${esc(t.completed_by || "İcraçı")} · ${fmtTs(t.completed_at)}${t.complete_note ? ` — ${esc(t.complete_note)}` : ""}</small>` : ""}
                            <div class="ah-actions">
                                ${Number.isFinite(Number(t.lat)) ? `<button class="saha-foot-btn" data-tk-fly="${t.id}"><i class="fa-solid fa-location-dot"></i> Göstər</button>` : ""}
                                ${canCreate ? `<button class="saha-foot-btn danger-btn" data-tk-del="${t.id}"><i class="fa-solid fa-trash"></i></button>` : ""}
                            </div>
                        </div>`;
                    }).join("") : `<div style="text-align:center;color:#94a3b8;padding:18px">Hələ iş tapşırığı yoxdur.</div>`}
                </div>
                ${canCreate ? `
                <div id="ntCreateWrap" ${showForm ? "" : "hidden"} style="border:1px solid rgba(168,85,247,0.4);background:rgba(88,28,135,0.2);border-radius:11px;padding:10px;display:flex;flex-direction:column;gap:7px">
                    <div style="display:flex;align-items:center;justify-content:space-between">
                        <b style="font-size:12px;color:#d8b4fe">➕ Yeni İş Tapşırığı Ver</b>
                        <button type="button" class="saha-foot-btn" id="ntCloseFormBtn" style="padding:3px 9px;font-size:11px">✕</button>
                    </div>
                    <input class="saha-sel" id="ntTitle" placeholder="Tapşırıq başlığı * (məs. 34TŞ-004-də 2 dirək dəyiş)">
                    <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px">
                        <select class="saha-sel" id="ntRole">
                            <option value="field">👷 Sahə Mühəndisi</option>
                            <option value="optic">🔧 Optikçi</option>
                        </select>
                        <select class="saha-sel" id="ntPrio">
                            <option value="normal">Normal</option>
                            <option value="urgent">🔴 Təcili</option>
                        </select>
                        <input class="saha-sel" id="ntDue" type="date" title="Son tarix">
                    </div>
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
                        <input class="saha-sel" id="ntProj" placeholder="Layihə adı (istəyə bağlı)">
                        <input class="saha-sel" id="ntPt" placeholder="Nöqtə / TŞ (istəyə bağlı)">
                    </div>
                    <input class="saha-sel" id="ntDesc" placeholder="Ətraflı izah / qeyd">
                    <button class="saha-foot-btn primary" id="ntSaveBtn" style="width:100%"><i class="fa-solid fa-paper-plane"></i> Tapşırığı Göndər (Push ilə)</button>
                </div>
                ${!showForm ? `<button class="saha-foot-btn primary" id="ntOpenFormBtn" style="width:100%;height:38px;background:#7c3aed;border-color:#a855f7;font-size:13px"><i class="fa-solid fa-plus"></i> Yeni Tapşırıq</button>` : ""}` : ""}`;

            body.querySelector("#ntOpenFormBtn")?.addEventListener("click", () => { showForm = true; drawTasks(body); body.querySelector("#ntTitle")?.focus(); });
            body.querySelector("#ntCloseFormBtn")?.addEventListener("click", () => { showForm = false; drawTasks(body); });
            body.querySelector("#ntSaveBtn")?.addEventListener("click", async () => {
                const title = body.querySelector("#ntTitle").value.trim();
                if (!title) return notify("Tapşırıq başlığını daxil edin", "warning");
                const target_role = body.querySelector("#ntRole").value;
                const priority = body.querySelector("#ntPrio").value;
                const due_date = body.querySelector("#ntDue").value || "";
                const project_title = body.querySelector("#ntProj").value.trim();
                const point_name = body.querySelector("#ntPt").value.trim();
                const description = body.querySelector("#ntDesc").value.trim();
                const center = window.map ? window.map.getCenter() : null;
                const row = {
                    id: uid("tsk"),
                    title, description, target_role, priority, due_date,
                    project_title, point_name,
                    lat: center ? Number(center.lat.toFixed(6)) : null,
                    lng: center ? Number(center.lng.toFixed(6)) : null,
                    status: "open",
                    created_by: rbac().getUserEmail(),
                    created_by_name: rbac().getUserName(),
                    created_at: new Date().toISOString()
                };
                store.tasks = [row, ...(store.tasks || [])];
                const db = getDbApi();
                if (db && navigator.onLine && db.upsertFieldTask) {
                    db.upsertFieldTask(row).then(() => { row.fromDb = true; }).catch(() => {});
                    db.triggerWebPush?.({
                        kind: priority === "urgent" ? "fault" : "pending",
                        title: `${priority === "urgent" ? "🔴 TƏCİLİ TAPŞIRIQ" : "📋 Yeni Tapşırıq"}`,
                        body: `${title}${due_date ? ` (Son: ${due_date})` : ""}`,
                        url: "./",
                        roles: [target_role]
                    });
                }
                logAudit("task_create", "task", row.id, `Yeni tapşırıq (${target_role}): ${title}`);
                saveStore(); updateHomeToolDots(); renderLeftTree();
                notify("📋 Tapşırıq göndərildi!", "success");
                showForm = false;
                drawTasks(body);
            });
            body.querySelectorAll("[data-tk-fly]").forEach(b => b.onclick = () => {
                const t = (store.tasks || []).find(x => x.id === b.dataset.tkFly);
                if (!t || !window.map) return;
                document.getElementById("sahaKmzModal").hidden = true;
                collapseHomeDrawer();
                window.map.flyTo({ center: [Number(t.lng), Number(t.lat)], zoom: 17.5, duration: 650 });
            });
            body.querySelectorAll("[data-tk-del]").forEach(b => b.onclick = () => {
                const id = b.dataset.tkDel;
                if (!confirm("Tapşırıq silinsin?")) return;
                store.tasks = (store.tasks || []).filter(x => x.id !== id);
                getDbApi()?.deleteFieldTask?.(id).catch(() => {});
                saveStore(); updateHomeToolDots(); drawTasks(body);
            });
        };
        if (target instanceof Element) { drawTasks(target); return; } // sol panel
        openModal("📋 İş Tapşırıqları (Sahə & Optikçi)", "", drawTasks, { wide: true });
    }

    /* --- #17 İCAZƏ & QAZINTI MÜDDƏTİ İZLƏMƏSİ --- */
    function openPermitsModal(target) {
        const canEdit = rbac().can("verifyMap");
        let showForm = false;
        const drawPermits = body => {
            const nowMs = Date.now();
            const permits = (store.permits || []).slice().sort((a, b) => String(a.expiry_date || "9999").localeCompare(String(b.expiry_date || "9999")));
            body.innerHTML = `
                <div style="display:flex;flex-direction:column;gap:7px;max-height:54vh;overflow-y:auto">
                    ${permits.length ? permits.map(p => {
                        const diffDays = p.expiry_date ? Math.ceil((new Date(p.expiry_date).getTime() - nowMs) / 86400000) : null;
                        const isClosed = p.status === "closed";
                        const isExpired = !isClosed && diffDays !== null && diffDays < 0;
                        const isSoon = !isClosed && diffDays !== null && diffDays >= 0 && diffDays <= 3;
                        const cls = isExpired ? "expired" : (isSoon ? "warn" : (p.status === "approved" ? "ok" : ""));
                        const expLbl = isExpired ? `🔴 Müddəti bitib (${Math.abs(diffDays)} gün əvvəl)` : (isSoon ? `🟠 ${diffDays} gün qalıb!` : (p.expiry_date ? `📅 Bitmə: ${p.expiry_date}` : "Müddət göstərilməyib"));
                        return `<div class="bcg-permit-card ${cls}">
                            <div class="ah-card-top">
                                <strong>🚧 ${esc(p.project_title)}${p.point_name ? ` · ${esc(p.point_name)}` : ""}</strong>
                                <span class="ah-badge ${isExpired ? "red" : (isSoon || p.status === "waiting" ? "pend" : "ok")}">${esc(p.authority)} · ${esc(p.permit_type)}</span>
                            </div>
                            <small style="color:${isExpired ? "#fca5a5" : (isSoon ? "#fde68a" : "#94a3b8")}">${expLbl}${p.permit_no ? ` · № ${esc(p.permit_no)}` : ""}</small>
                            ${p.note ? `<div style="font-size:11.5px">${esc(p.note)}</div>` : ""}
                            <div class="ah-actions">
                                ${Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)) ? `<button class="saha-foot-btn" data-pm-fly="${p.id}"><i class="fa-solid fa-location-dot"></i> Göstər</button>` : ""}
                                ${canEdit && p.status !== "approved" ? `<button class="saha-foot-btn primary" data-pm-st="${p.id}||approved">✅ Alındı</button>` : ""}
                                ${canEdit && p.status !== "closed" ? `<button class="saha-foot-btn" data-pm-st="${p.id}||closed">🔒 Bağla</button>` : ""}
                                ${canEdit ? `<button class="saha-foot-btn danger-btn" data-pm-del="${p.id}"><i class="fa-solid fa-trash"></i></button>` : ""}
                            </div>
                        </div>`;
                    }).join("") : `<div style="text-align:center;color:#94a3b8;padding:18px">Hələ icazə qeydi yoxdur.</div>`}
                </div>
                ${canEdit ? `
                <div id="pmCreateWrap" ${showForm ? "" : "hidden"} style="border:1px solid rgba(251,191,36,0.4);background:rgba(120,53,15,0.2);border-radius:11px;padding:10px;display:flex;flex-direction:column;gap:7px">
                    <div style="display:flex;align-items:center;justify-content:space-between">
                        <b style="font-size:12px;color:#fde68a">➕ Yeni İcazə / Razılaşma Qeydi</b>
                        <button type="button" class="saha-foot-btn" id="pmCloseFormBtn" style="padding:3px 9px;font-size:11px">✕</button>
                    </div>
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
                        <input class="saha-sel" id="pmProj" placeholder="Layihə adı *">
                        <input class="saha-sel" id="pmPt" placeholder="Nöqtə / Küçə / TŞ">
                    </div>
                    <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px">
                        <select class="saha-sel" id="pmAuth">
                            <option value="Bələdiyyə">Bələdiyyə</option>
                            <option value="Azərişıq">Azərişıq</option>
                            <option value="AAYDA">AAYDA (Yol)</option>
                            <option value="İcra Hakimiyyəti">İcra Hakimiyyəti</option>
                            <option value="Digər">Digər</option>
                        </select>
                        <select class="saha-sel" id="pmType">
                            <option value="Qazıntı">Qazıntı</option>
                            <option value="Gizli keçid">Gizli keçid</option>
                            <option value="Dirək istifadəsi">Dirək istifadəsi</option>
                            <option value="KKS Quyu">KKS Quyu</option>
                        </select>
                        <select class="saha-sel" id="pmStatus">
                            <option value="waiting">⏳ Gözləyir</option>
                            <option value="approved">✅ Alındı</option>
                            <option value="closed">🔒 Bağlandı</option>
                        </select>
                    </div>
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
                        <input class="saha-sel" id="pmNo" placeholder="İcazə nömrəsi (istəyə bağlı)">
                        <input class="saha-sel" id="pmExp" type="date" title="Bitmə tarixi">
                    </div>
                    <input class="saha-sel" id="pmNote" placeholder="Qeyd">
                    <button class="saha-foot-btn primary" id="pmSaveBtn" style="width:100%"><i class="fa-solid fa-floppy-disk"></i> İcazəni Yadda Saxla</button>
                </div>
                ${!showForm ? `<button class="saha-foot-btn primary" id="pmOpenFormBtn" style="width:100%;height:38px;background:#b45309;border-color:#fbbf24;font-size:13px"><i class="fa-solid fa-plus"></i> Yeni İcazə</button>` : ""}` : ""}`;

            body.querySelector("#pmOpenFormBtn")?.addEventListener("click", () => { showForm = true; drawPermits(body); body.querySelector("#pmProj")?.focus(); });
            body.querySelector("#pmCloseFormBtn")?.addEventListener("click", () => { showForm = false; drawPermits(body); });
            body.querySelector("#pmSaveBtn")?.addEventListener("click", () => {
                const project_title = body.querySelector("#pmProj").value.trim();
                if (!project_title) return notify("Layihə adını daxil edin", "warning");
                const center = window.map ? window.map.getCenter() : null;
                const row = {
                    id: uid("prm"),
                    project_title,
                    point_name: body.querySelector("#pmPt").value.trim(),
                    authority: body.querySelector("#pmAuth").value,
                    permit_type: body.querySelector("#pmType").value,
                    status: body.querySelector("#pmStatus").value,
                    permit_no: body.querySelector("#pmNo").value.trim(),
                    expiry_date: body.querySelector("#pmExp").value || "",
                    note: body.querySelector("#pmNote").value.trim(),
                    lat: center ? Number(center.lat.toFixed(6)) : null,
                    lng: center ? Number(center.lng.toFixed(6)) : null,
                    created_by: rbac().getUserEmail(),
                    created_by_name: rbac().getUserName(),
                    created_at: new Date().toISOString()
                };
                store.permits = [row, ...(store.permits || [])];
                getDbApi()?.upsertWorkPermit?.(row).then(() => { row.fromDb = true; }).catch(() => {});
                logAudit("permit_add", "permit", row.id, `İcazə əlavə edildi: ${project_title} (${row.authority})`);
                saveStore(); updateHomeToolDots(); refreshMap();
                notify("🚧 İcazə qeydi saxlandı!", "success");
                showForm = false;
                drawPermits(body);
            });
            body.querySelectorAll("[data-pm-st]").forEach(b => b.onclick = () => {
                const [id, st] = b.dataset.pmSt.split("||");
                const p = (store.permits || []).find(x => x.id === id);
                if (!p) return;
                p.status = st;
                getDbApi()?.upsertWorkPermit?.(p).catch(() => {});
                logAudit("permit_status", "permit", id, `İcazə statusu: ${p.project_title} → ${st}`);
                saveStore(); updateHomeToolDots(); drawPermits(body);
            });
            body.querySelectorAll("[data-pm-fly]").forEach(b => b.onclick = () => {
                const p = (store.permits || []).find(x => x.id === b.dataset.pmFly);
                if (!p || !window.map) return;
                document.getElementById("sahaKmzModal").hidden = true;
                collapseHomeDrawer();
                window.map.flyTo({ center: [Number(p.lng), Number(p.lat)], zoom: 17.5, duration: 650 });
            });
            body.querySelectorAll("[data-pm-del]").forEach(b => b.onclick = () => {
                const id = b.dataset.pmDel;
                if (!confirm("İcazə qeydi silinsin?")) return;
                store.permits = (store.permits || []).filter(x => x.id !== id);
                getDbApi()?.deleteWorkPermit?.(id).catch(() => {});
                saveStore(); updateHomeToolDots(); drawPermits(body);
            });
        };
        if (target instanceof Element) { drawPermits(target); return; } // sol panel
        openModal("🚧 İcazə & Qazıntı Müddətləri", "", drawPermits, { wide: true });
    }

    function openFieldPermitRequestModal() {
        const curVal = String(store.config.activePmoProjId || "");
        const pmoProj = getLiveExcelProjects().find(p => String(p.id) === curVal);
        const custProj = curVal.startsWith("custom:") ? store.projects.find(p => p.id === curVal.slice(7)) : null;
        const sub = getSubPoints(store.config.activePmoProjId, store.config.activeRayonId).find(s => String(s.id) === String(store.config.activeSubId));
        const defProj = pmoProj?.name || custProj?.name || "";
        const defPt = sub?.label || "";

        openModal("🚧 Sahədən İcazə Tələbi (HOME-a Göndər)", `
            <div style="font-size:11.5px;color:#fde68a;background:rgba(245,158,11,0.14);border:1px solid rgba(251,191,36,0.4);padding:7px 9px;border-radius:8px">
                Göndərdiyiniz icazə tələbi dərhal <b>HOME → 🚧 İcazə</b> bölməsinə düşəcək və ofisə bildiriş gedəcək.
            </div>
            <div class="saha-field"><span>Layihə *</span><input class="saha-sel" id="fpProj" value="${esc(defProj)}" placeholder="Məs. 93 Radar"></div>
            <div class="saha-field"><span>Nöqtə / TŞ / Küçə *</span><input class="saha-sel" id="fpPt" value="${esc(defPt)}" placeholder="Məs. 34TŞ-002 — Nizami küç."></div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
                <div class="saha-field"><span>Hansı qurum</span>
                    <select class="saha-sel" id="fpAuth">
                        <option value="Bələdiyyə">Bələdiyyə</option>
                        <option value="Azərişıq">Azərişıq</option>
                        <option value="AAYDA">AAYDA (Yol)</option>
                        <option value="İcra Hakimiyyəti">İcra Hakimiyyəti</option>
                        <option value="Digər">Digər</option>
                    </select>
                </div>
                <div class="saha-field"><span>İcazə növü</span>
                    <select class="saha-sel" id="fpType">
                        <option value="Qazıntı">Qazıntı</option>
                        <option value="Gizli keçid">Gizli keçid</option>
                        <option value="Dirək istifadəsi">Dirək istifadəsi</option>
                        <option value="KKS Quyu">KKS Quyu</option>
                        <option value="Əraziyə giriş">Əraziyə giriş</option>
                    </select>
                </div>
            </div>
            <div class="saha-field"><span>Son / Lazım olan tarix (istəyə bağlı)</span><input class="saha-sel" id="fpExp" type="date"></div>
            <div class="saha-field"><span>Qeyd / İzah</span><input class="saha-sel" id="fpNote" placeholder="Məs. 40m asfalt kəsimi üçün bələdiyyə icazəsi lazımdır"></div>
            <button class="saha-foot-btn warn-btn" id="fpSendBtn" style="width:100%;height:40px"><i class="fa-solid fa-paper-plane"></i> İcazə Tələbini Göndər</button>`, body => {
            body.querySelector("#fpSendBtn").onclick = async () => {
                const project_title = body.querySelector("#fpProj").value.trim();
                const point_name = body.querySelector("#fpPt").value.trim();
                if (!project_title) return notify("Layihə adını daxil edin", "warning");
                if (!point_name) return notify("Nöqtə / TŞ adını daxil edin", "warning");
                const btn = body.querySelector("#fpSendBtn");
                btn.disabled = true; btn.textContent = "Göndərilir...";
                const center = sub?.coords ? { lng: sub.coords[0], lat: sub.coords[1] } : (window.map ? window.map.getCenter() : null);
                if (center && !assertInsideAzerbaijan("point", [center.lng, center.lat]).ok) {
                    btn.disabled = false; btn.textContent = "İcazə Tələbini Göndər";
                    return;
                }
                const row = {
                    id: uid("prm"),
                    project_title,
                    point_name,
                    authority: body.querySelector("#fpAuth").value,
                    permit_type: body.querySelector("#fpType").value,
                    permit_no: "",
                    status: "waiting",
                    expiry_date: body.querySelector("#fpExp").value || "",
                    lat: center ? Number(center.lat.toFixed(6)) : null,
                    lng: center ? Number(center.lng.toFixed(6)) : null,
                    note: body.querySelector("#fpNote").value.trim(),
                    created_by: rbac().getUserEmail(),
                    created_by_name: rbac().getUserName(),
                    created_at: new Date().toISOString()
                };
                store.permits = [row, ...(store.permits || [])];
                const db = getDbApi();
                if (db && navigator.onLine && db.upsertWorkPermit) {
                    try {
                        await db.upsertWorkPermit(row);
                        row.fromDb = true;
                        db.triggerWebPush?.({
                            kind: "pending",
                            title: `🚧 İCAZƏ TƏLƏBİ · ${project_title}`,
                            body: `${rbac().getUserName()}: ${point_name} (${row.authority} · ${row.permit_type})`,
                            url: "./?homeTab=projects",
                            roles: ["admin", "pmo"]
                        });
                    } catch (_) {}
                }
                saveStore(); updateHomeToolDots();
                document.getElementById("sahaKmzModal").hidden = true;
                notify(`🚧 İcazə tələbi HOME-a göndərildi (${row.authority} · ${row.permit_type})`, "success");
            };
        });
    }

    /* --- 🛠️ TƏMİR-BƏRPA GÜNDƏLİK NÖQTƏLƏR (Optik / Enerji — Qəzadan tam ayrı) --- */
    function parseRepairMeta(row) {
        const raw = String(row?.description || "");
        const sep = " ||REP|| ";
        const idx = raw.indexOf(sep);
        let meta = {};
        if (idx !== -1) {
            try { meta = JSON.parse(raw.slice(idx + sep.length)) || {}; } catch (_) {}
        }
        return {
            ptType: meta.ptType || row?.point_name || "",
            probType: meta.probType || (row?.priority === "urgent" ? "Enerji" : "Optik"),
            detectedDate: meta.detectedDate || row?.due_date || "",
            reason: meta.reason || "",
            note: idx !== -1 ? raw.slice(0, idx).trim() : raw.trim()
        };
    }

    function exportRepairsCsv(list) {
        const rows = [["Ünvan", "Nöqtə növü", "Problemin növü", "Problem aşkarlanma tarixi", "Səbəb", "Qeyd", "Status", "Koordinat", "Əlavə edən"]];
        (list || []).forEach(r => {
            const m = parseRepairMeta(r);
            const coord = (Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lng))) ? `${Number(r.lat).toFixed(6)}, ${Number(r.lng).toFixed(6)}` : "";
            rows.push([
                r.title || "",
                m.ptType,
                m.probType,
                m.detectedDate,
                m.reason,
                m.note,
                r.status === "done" ? "Həll olundu" : "Aktiv",
                coord,
                r.created_by_name || r.created_by || ""
            ]);
        });
        const csv = "\uFEFF" + rows.map(r => r.map(c => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
        a.download = `BCG_TemirBerpa_${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        notify("🛠️ Təmir-Bərpa Excel (CSV) endirildi ✓", "success");
    }

    function openRepairsModal(target) {
        const canEdit = rbac().can("verifyMap");
        let showForm = false;
        let filterTab = "active"; // active | Optik | Enerji | done
        store.homeVis = store.homeVis || {};

        const drawRepairs = body => {
            const allRepairs = (store.tasks || [])
                .filter(t => t && t.target_role === "repair")
                .sort((a, b) => (a.status === "done" ? 1 : 0) - (b.status === "done" ? 1 : 0) || String(b.created_at || "").localeCompare(String(a.created_at || "")));
            const filtered = allRepairs.filter(r => {
                const m = parseRepairMeta(r);
                if (filterTab === "done") return r.status === "done";
                if (filterTab === "Optik") return r.status !== "done" && m.probType === "Optik";
                if (filterTab === "Enerji") return r.status !== "done" && m.probType === "Enerji";
                return r.status !== "done";
            });
            const todayIso = new Date().toISOString().slice(0, 10);
            const mapCtr = window.map ? window.map.getCenter() : null;
            const defCoord = mapCtr ? `${mapCtr.lat.toFixed(6)}, ${mapCtr.lng.toFixed(6)}` : "";

            body.innerHTML = `
                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap">
                    <div style="display:flex;gap:5px;flex-wrap:wrap">
                        <button type="button" class="mm-place-chip ${filterTab === "active" ? "active" : ""}" data-rp-f="active">Aktiv (${allRepairs.filter(x => x.status !== "done").length})</button>
                        <button type="button" class="mm-place-chip ${filterTab === "Optik" ? "active" : ""}" data-rp-f="Optik" style="border-color:rgba(168,85,247,0.5)">🧵 Optik</button>
                        <button type="button" class="mm-place-chip ${filterTab === "Enerji" ? "active" : ""}" data-rp-f="Enerji" style="border-color:rgba(236,72,153,0.5)">⚡ Enerji</button>
                        <button type="button" class="mm-place-chip ${filterTab === "done" ? "active" : ""}" data-rp-f="done">✅ Həll olunan (${allRepairs.filter(x => x.status === "done").length})</button>
                    </div>
                    <div style="display:flex;align-items:center;gap:8px">
                        <label style="display:inline-flex;align-items:center;gap:5px;font-size:11.5px;color:#cbd5e1;cursor:pointer">
                            <input type="checkbox" id="rpShowOnMapCb" ${store.homeVis.repairs !== false ? "checked" : ""}> Xəritədə göstər
                        </label>
                        <button type="button" class="saha-node-kmz" id="rpExportCsvBtn" style="color:#4ade80;border-color:rgba(74,222,128,0.5)">📊 CSV</button>
                    </div>
                </div>
                <div style="display:flex;flex-direction:column;gap:7px;max-height:50vh;overflow-y:auto">
                    ${filtered.length ? filtered.map(r => {
                        const m = parseRepairMeta(r);
                        const isDone = r.status === "done";
                        const isEn = m.probType === "Enerji";
                        const leftCol = isDone ? "#22c55e" : (isEn ? "#ec4899" : "#a855f7");
                        const badgeBg = isDone ? "rgba(34,197,94,0.2)" : (isEn ? "rgba(236,72,153,0.22)" : "rgba(168,85,247,0.22)");
                        const badgeCol = isDone ? "#86efac" : (isEn ? "#f9a8d4" : "#d8b4fe");
                        return `<div class="bcg-task-card ${isDone ? "done" : ""}" style="border-left:3px solid ${leftCol}">
                            <div class="ah-card-top">
                                <strong>${isDone ? "✅" : (isEn ? "⚡" : "🛠️")} ${esc(r.title || "Ünvan")}${m.ptType ? ` <small style="color:#94a3b8;font-weight:600">· ${esc(m.ptType)}</small>` : ""}</strong>
                                <span class="ah-badge" style="background:${badgeBg};color:${badgeCol}">${esc(m.probType)}</span>
                            </div>
                            <small style="color:#94a3b8">📅 Aşkarlanma: <b>${esc(m.detectedDate || "—")}</b>${m.reason ? ` · Səbəb: <span style="color:#e2e8f0">${esc(m.reason)}</span>` : ""}</small>
                            ${m.note ? `<div style="font-size:11.5px;color:#cbd5e1">${esc(m.note)}</div>` : ""}
                            <div class="ah-actions">
                                ${Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lng)) ? `<button class="saha-foot-btn" data-rp-fly="${r.id}"><i class="fa-solid fa-location-dot"></i> Göstər</button>` : ""}
                                ${canEdit && !isDone ? `<button class="saha-foot-btn primary" data-rp-done="${r.id}" style="background:#16a34a;border-color:#22c55e">✅ Həll olundu</button>` : ""}
                                ${canEdit ? `<button class="saha-foot-btn danger-btn" data-rp-del="${r.id}"><i class="fa-solid fa-trash"></i></button>` : ""}
                            </div>
                        </div>`;
                    }).join("") : `<div style="text-align:center;color:#94a3b8;padding:18px">Bu filtrdə Təmir-Bərpa qeydi yoxdur.</div>`}
                </div>
                ${canEdit ? `
                <div id="rpCreateWrap" ${showForm ? "" : "hidden"} style="border:1px solid rgba(168,85,247,0.42);background:rgba(88,28,135,0.18);border-radius:10px;padding:10px;display:flex;flex-direction:column;gap:7px">
                    <div style="display:flex;align-items:center;justify-content:space-between">
                        <b style="font-size:12px;color:#e9d5ff">➕ Yeni Təmir-Bərpa Nöqtəsi</b>
                        <button type="button" class="saha-foot-btn" id="rpCloseFormBtn" style="padding:3px 9px;font-size:11px">✕</button>
                    </div>
                    <div style="display:grid;grid-template-columns:1.3fr 1fr;gap:6px">
                        <input class="saha-sel" id="rpAddr" placeholder="Ünvan *">
                        <input class="saha-sel" id="rpPtType" list="rpPtTypeList" placeholder="Nöqtə növü (Kamera, Radar, TŞ...)">
                        <datalist id="rpPtTypeList">
                            <option value="Kamera"><option value="Radar"><option value="TŞ"><option value="Dirək"><option value="Quyu"><option value="Mufta"><option value="Şkaf">
                        </datalist>
                    </div>
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
                        <select class="saha-sel" id="rpProbType">
                            <option value="Optik">🧵 Optik</option>
                            <option value="Enerji">⚡ Enerji</option>
                        </select>
                        <input class="saha-sel" id="rpDate" type="date" value="${todayIso}" title="Problem aşkarlanma tarixi">
                    </div>
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
                        <input class="saha-sel" id="rpReason" placeholder="Səbəb (məs. Kabel qırılması / Avtomat atıb)">
                        <input class="saha-sel" id="rpCoord" value="${esc(defCoord)}" placeholder="Koordinat (Lat, Lng)">
                    </div>
                    <input class="saha-sel" id="rpNote" placeholder="Qeyd">
                    <button class="saha-foot-btn primary" id="rpSaveBtn" style="width:100%;background:#9333ea;border-color:#c084fc"><i class="fa-solid fa-floppy-disk"></i> Təmir-Bərpa Nöqtəsini Əlavə Et</button>
                </div>
                ${!showForm ? `<button class="saha-foot-btn primary" id="rpOpenFormBtn" style="width:100%;height:38px;background:#9333ea;border-color:#c084fc;font-size:13px"><i class="fa-solid fa-plus"></i> Yeni Təmir-Bərpa Nöqtəsi</button>` : ""}` : ""}`;

            body.querySelectorAll("[data-rp-f]").forEach(b => b.onclick = () => { filterTab = b.dataset.rpF; drawRepairs(body); });
            body.querySelector("#rpShowOnMapCb")?.addEventListener("change", e => {
                store.homeVis.repairs = e.target.checked;
                saveStore(); refreshMap();
            });
            body.querySelector("#rpExportCsvBtn")?.addEventListener("click", () => exportRepairsCsv(allRepairs));
            body.querySelector("#rpOpenFormBtn")?.addEventListener("click", () => { showForm = true; drawRepairs(body); body.querySelector("#rpAddr")?.focus(); });
            body.querySelector("#rpCloseFormBtn")?.addEventListener("click", () => { showForm = false; drawRepairs(body); });
            body.querySelector("#rpSaveBtn")?.addEventListener("click", () => {
                const addr = body.querySelector("#rpAddr").value.trim();
                if (!addr) return notify("Ünvanı daxil edin", "warning");
                const ptType = body.querySelector("#rpPtType").value.trim();
                const probType = body.querySelector("#rpProbType").value;
                const detectedDate = body.querySelector("#rpDate").value || todayIso;
                const reason = body.querySelector("#rpReason").value.trim();
                const note = body.querySelector("#rpNote").value.trim();
                const parsedCoord = parseCoordInput(body.querySelector("#rpCoord").value.trim());
                if (parsedCoord && !assertInsideAzerbaijan("point", parsedCoord).ok) return;

                const metaJson = JSON.stringify({ ptType, probType, detectedDate, reason });
                const row = {
                    id: uid("rep"),
                    title: addr,
                    description: `${note} ||REP|| ${metaJson}`.trim(),
                    target_role: "repair",
                    priority: probType === "Enerji" ? "urgent" : "normal",
                    due_date: detectedDate,
                    project_title: "Təmir-Bərpa",
                    point_name: ptType,
                    lat: parsedCoord ? Number(parsedCoord[1]) : null,
                    lng: parsedCoord ? Number(parsedCoord[0]) : null,
                    status: "open",
                    created_by: rbac().getUserEmail(),
                    created_by_name: rbac().getUserName(),
                    created_at: new Date().toISOString()
                };
                store.tasks = [row, ...(store.tasks || [])];
                getDbApi()?.upsertFieldTask?.(row).then(() => { row.fromDb = true; }).catch(() => {});
                logAudit("repair_add", "repair", row.id, `Təmir-Bərpa (${probType}): ${addr}`);
                saveStore(); updateHomeToolDots(); refreshMap();
                notify(`🛠️ Təmir-Bərpa əlavə edildi: ${addr}`, "success");
                showForm = false;
                drawRepairs(body);
            });
            body.querySelectorAll("[data-rp-fly]").forEach(b => b.onclick = () => {
                const r = (store.tasks || []).find(x => x.id === b.dataset.rpFly);
                if (!r || !window.map) return;
                document.getElementById("sahaKmzModal").hidden = true;
                collapseHomeDrawer();
                window.map.flyTo({ center: [Number(r.lng), Number(r.lat)], zoom: 17.5, duration: 650 });
            });
            body.querySelectorAll("[data-rp-done]").forEach(b => b.onclick = () => {
                const r = (store.tasks || []).find(x => x.id === b.dataset.rpDone);
                if (!r) return;
                r.status = "done";
                r.completed_at = new Date().toISOString();
                r.completed_by = rbac().getUserName();
                getDbApi()?.upsertFieldTask?.(r).catch(() => {});
                saveStore(); updateHomeToolDots(); refreshMap(); drawRepairs(body);
                notify("✅ Təmir-Bərpa həll olundu kimi qeyd edildi", "success");
            });
            body.querySelectorAll("[data-rp-del]").forEach(b => b.onclick = () => {
                const id = b.dataset.rpDel;
                if (!confirm("Təmir-Bərpa qeydi silinsin?")) return;
                store.tasks = (store.tasks || []).filter(x => x.id !== id);
                getDbApi()?.deleteFieldTask?.(id).catch(() => {});
                saveStore(); updateHomeToolDots(); refreshMap(); drawRepairs(body);
            });
        };
        if (target instanceof Element) { drawRepairs(target); return; } // sol panel
        openModal("🛠️ Təmir-Bərpa (Gündəlik Nöqtələr)", "", drawRepairs, { wide: true });
    }

    function bindPremiumToolsUI() {
        applySunMode(localStorage.getItem("bcg_sun_mode") === "1");
        document.getElementById("sahaSunModeBtn")?.addEventListener("click", toggleSunMode);
        document.getElementById("ahSunModeBtn")?.addEventListener("click", toggleSunMode);
        document.getElementById("themeRailBtn")?.addEventListener("click", toggleRailTheme);
        document.getElementById("sahaSearchBtn")?.addEventListener("click", openGlobalSearch);
        document.getElementById("ahSearchBtn")?.addEventListener("click", openGlobalSearch);
        document.getElementById("bcgSearchClose")?.addEventListener("click", closeGlobalSearch);
        document.getElementById("bcgSearchModal")?.addEventListener("click", e => {
            if (e.target.id === "bcgSearchModal") closeGlobalSearch();
        });
        document.getElementById("bcgSearchInput")?.addEventListener("input", e => renderGlobalSearchResults(e.target.value));
        document.querySelectorAll("#bcgSearchChips .bcg-search-chip").forEach(ch => {
            ch.onclick = () => {
                activeSearchCat = ch.dataset.sf || "all";
                document.querySelectorAll("#bcgSearchChips .bcg-search-chip").forEach(x => x.classList.toggle("active", x === ch));
                renderGlobalSearchResults(document.getElementById("bcgSearchInput")?.value || "");
            };
        });
        document.addEventListener("keydown", e => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
                e.preventDefault();
                openGlobalSearch();
            } else if (e.key === "Escape") {
                closeGlobalSearch();
            }
        });
        // Tapşırıq və İcazə artıq SOL paneldə açılır (data-ahtab ilə) — ayrıca pəncərə yoxdur
        // Təmir-Bərpa da Tapşırıq/İcazə kimi SOL paneldə açılır (data-ahtab="repairs")
        document.getElementById("sahaPermitReqBtn")?.addEventListener("click", openFieldPermitRequestModal);

        window.addEventListener("bcg-az-border-loaded", () => {
            renderLeftTree();
            if (rt.mode === "admin_home") renderAdminHome();
            refreshMap();
        });
        updateHomeToolDots();
    }

    /* v189: Hesab bazaya (Supabase) qoşulmayıbsa — yalnız Admin paneldə yaradılıb — göndərilən qəza/mufta bazaya
       getmir (RLS). İstifadəçi bunu dərhal bilsin; növbədə qalan əməliyyatların sayı da göstərilir. */
    function warnIfNotDbAccount() {
        let ls = null;
        try { ls = JSON.parse(localStorage.getItem("bcg.local.session.v1") || "null"); } catch (_) {}
        if (!ls?.isLocalUser) return;
        const q = (store.offlineQueue || []).length;
        notify(`⚠️ Bu hesab bazaya qoşulmayıb — göndərdiyiniz qəza / mufta / xətt HOME-a ÇATMIR${q ? ` (${q} əməliyyat növbədə gözləyir)` : ""}. Admin Supabase-də hesab açmalıdır.`, "error");
        let bar = document.getElementById("bcgNoDbBar");
        if (!bar) {
            bar = document.createElement("div");
            bar.id = "bcgNoDbBar";
            bar.className = "bcg-nodb-bar";
            bar.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> Hesab bazaya qoşulmayıb — məlumat göndərilmir`;
            bar.title = "Bu istifadəçinin Supabase hesabı yoxdur və ya təsdiqlənməyib. Admin: Supabase → Authentication → Add user (Auto Confirm) + bcg_staff.";
            document.body.appendChild(bar);
        }
    }
    function init() {
        captureSurveyLink();
        document.body.dataset.workspaceMode = "status";
        buildDOM();
        bindEvents();
        bindPremiumToolsUI();
        sahaDomReady = true;
        attachMapListeners();
        renderPickerDropdowns();
        renderLeftTree();
        applySahaRoleUI();
        flushOfflineQueue();
        pullSupabaseFieldData();
        setTimeout(warnIfNotDbAccount, 3500);
        setTimeout(() => {
            if (rbac().can("viewHome") && window.BCG_APP_LOCK !== "status" && typeof Notification !== "undefined" && Notification.permission === "granted") {
                subscribeOfficePush(true);
            }
            const urlTab = new URLSearchParams(location.search).get("homeTab");
            if (urlTab && rbac().can("viewHome")) {
                activeAdminHomeTab = urlTab;
                setWorkspaceMode("admin_home");
                document.getElementById("adminHomeDrawer")?.classList.remove("collapsed");
                renderAdminHome();
            }
            applyFocusFromUrl(); // bildirişdən açıldısa → nöqtəyə yaxınlaş
        }, 1200);
        // Aktiv qəza işarəsinin yüngül yanıb-sönən animasiyası — yalnız qəza ekranda görünəndə və xəritə hərəkət etməyəndə!
        let pulseOn = false;
        setInterval(() => {
            if (document.hidden || !window.map || window.map.isMoving?.()) return;
            const roleNow = rbac().getRole();
            const faultsVisible = (rt.mode === "admin_home" && activeHomeTabs.has("daily")) || (roleNow === "optic" && rt.mode === "field" && (store.opticVis?.foReady !== false || store.opticVis?.redActive !== false));
            if (!faultsVisible || !(store.faults || []).length || !window.map.getLayer?.("saha-faults-ring")) return;
            pulseOn = !pulseOn;
            try {
                window.map.setPaintProperty("saha-faults-ring", "circle-radius", pulseOn ? 21 : 14);
                window.map.setPaintProperty("saha-faults-ring", "circle-opacity", pulseOn ? 0.45 : 0.18);
            } catch (_) {}
        }, 900);
        // Çox-istifadəçili optimizasiya: Realtime ani yeniləyir, ehtiyat sorğu isə jitter-lə 18-22 san aralıqla (tab gizli olanda 0 yük)
        const pollMs = 18000 + Math.floor(Math.random() * 4000);
        setInterval(() => {
            if (navigator.onLine && document.visibilityState === "visible") pullSupabaseFieldData();
        }, pollMs);
        // Telefonda tətbiqə qayıdan kimi (WhatsApp / kilid ekranından sonra) dərhal yenilə!
        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible" && navigator.onLine) pullSupabaseFieldData();
        });
        window.addEventListener("focus", () => {
            if (navigator.onLine) pullSupabaseFieldData();
        });
        // Supabase Realtime (field_inventory + optic_faults + site_surveys + field_tasks + work_permits) — 1 saniyə içində ani yenilənmə!
        try {
            const sbClient = getDbApi()?.getClient?.();
            if (sbClient && typeof sbClient.channel === "function") {
                let rtTimer = null;
                const schedulePull = () => {
                    clearTimeout(rtTimer);
                    rtTimer = setTimeout(() => { if (navigator.onLine && document.visibilityState === "visible") pullSupabaseFieldData(); }, 600);
                };
                sbClient.channel("bcg-saha-live")
                    .on("postgres_changes", { event: "*", schema: "public", table: "field_inventory" }, schedulePull)
                    .on("postgres_changes", { event: "*", schema: "public", table: "optic_faults" }, schedulePull)
                    .on("postgres_changes", { event: "*", schema: "public", table: "site_surveys" }, schedulePull)
                    .on("postgres_changes", { event: "*", schema: "public", table: "field_tasks" }, schedulePull)
                    .on("postgres_changes", { event: "*", schema: "public", table: "work_permits" }, schedulePull)
                    .subscribe();
            }
        } catch (_) {}
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
    else init();
})();
