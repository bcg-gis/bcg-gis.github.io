/* Supabase ilə əlaqə: giriş və məlumat */

const api = (() => {
    const configured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
    const client = configured ? supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

    function unwrap({ data, error }) {
        if (error) throw error;
        return data;
    }

    const META_SEP = " ||BCGMETA|| ";

    function packPointBMeta(rawPointB, metaObj) {
        const base = String(rawPointB || "").split(META_SEP)[0].trim();
        if (!metaObj || typeof metaObj !== "object") return base;
        const clean = {};
        for (const [k, v] of Object.entries(metaObj)) {
            if (v !== undefined && v !== null && v !== "" && v !== false) {
                clean[k] = v;
            } else if (k === "pFill" && v === false) {
                clean[k] = false;
            }
        }
        return Object.keys(clean).length > 0 ? `${base}${META_SEP}${JSON.stringify(clean)}` : base;
    }

    function unpackPointBMeta(rawPointB) {
        const s = String(rawPointB || "");
        const idx = s.indexOf(META_SEP);
        if (idx === -1) return { pointB: s, meta: {} };
        const pointB = s.slice(0, idx).trim();
        try {
            const meta = JSON.parse(s.slice(idx + META_SEP.length));
            return { pointB, meta: meta && typeof meta === "object" ? meta : {} };
        } catch {
            return { pointB, meta: {} };
        }
    }

    const toSegment = row => {
        const { pointB, meta } = unpackPointBMeta(row.point_b);
        let coords = row.coords;
        if (meta.pt1 && Array.isArray(coords) && coords.length === 2 && JSON.stringify(coords[0]) === JSON.stringify(coords[1])) {
            coords = [coords[0]];
        }
        const seg = {
            id: row.code,
            name: String(row.name || "").replace(/\s*\(Faz-\d+\)/gi, "").trim(),
            pointA: row.point_a || "",
            pointB: pointB || "",
            startDate: row.start_date || "",
            endDate: row.end_date || "",
            contractor: meta.ctr !== undefined ? meta.ctr : (row.contractor || ""),
            totalKm: meta.tKm !== undefined ? Number(meta.tKm) : Number(row.total_km),
            doneKm: meta.dKm !== undefined ? Number(meta.dKm) : Number(row.done_km),
            status: meta.st || row.status,
            closures: row.closures || 0,
            manholes: row.manholes || 0,
            antennas: meta.ant !== undefined ? Number(meta.ant) : Number(row.antennas || 0),
            coords
        };
        if (meta.unit) seg.unit = meta.unit;
        if (meta.sum !== undefined) seg.summary = Boolean(meta.sum);
        if (meta.ray) seg.rayon = meta.ray;
        if (meta.pTyp) seg.pointType = meta.pTyp;
        if (meta.eLead) seg.execLead = meta.eLead;
        if (meta.eWrk !== undefined) seg.execWorkers = meta.eWrk;
        if (meta.ePhn) seg.execPhone = meta.ePhn;
        if (meta.fo) seg.fiberCount = meta.fo;
        if (meta.uFo) seg.userSetFiber = true;
        if (meta.col) seg.customColor = meta.col;
        if (meta.fCol) seg.fillColor = meta.fCol;
        if (meta.fOp !== undefined) seg.fillOpacity = Number(meta.fOp);
        if (meta.lw) seg.lineWidth = Number(meta.lw);
        if (meta.poly) seg.isPolygon = true;
        if (meta.pFill !== undefined) seg.polyFilled = Boolean(meta.pFill);
        if (meta.cat) seg._metaCat = meta.cat;
        if (meta.pType) seg._metaProjType = meta.pType;
        if (meta.pSt) seg._metaProjSt = meta.pSt;
        if (meta.nim && typeof meta.nim === "object") seg.nimSpec = meta.nim;
        if (Array.isArray(meta.cf)) seg.customFields = meta.cf;
        return seg;
    };

    const detectCategory = (row, items = []) => {
        const metaCat = items.find(i => i && i._metaCat)?._metaCat;
        if (metaCat && ["project", "nim", "azconnect", "other"].includes(metaCat)) return metaCat;
        const rid = String(row.id || "").toLowerCase();
        if (rid.startsWith("imp_other_") || rid.startsWith("other_")) return "other";
        if (rid.startsWith("imp_azconnect_") || rid.startsWith("azc_")) return "azconnect";
        if (rid.startsWith("imp_nim_") || rid.startsWith("nim_")) return "nim";
        try {
            const pMap = JSON.parse(localStorage.getItem("bcg.proj.meta.v1") || "{}");
            if (row.id && pMap[row.id]?.category) return pMap[row.id].category;
            const imp = JSON.parse(localStorage.getItem("bcg.imported_projects.v2") || "[]");
            const found = Array.isArray(imp) ? imp.find(p => p && p.id === row.id) : null;
            if (found?.category) return found.category;
        } catch {}
        const pt = String(row.project_type || "").toLowerCase();
        const nm = String(row.name || "").trim();
        if (pt === "nim" || /^nim\b|^svetofor/i.test(nm)) return "nim";
        if (pt === "azconnect" || /^azconnect\b|^azcon/i.test(nm)) return "azconnect";
        if (pt === "other" || /^(rm\b|rm-|dendrologiya|digər|xəzər|xezer|caspian|rayon\s*sərhəd)/i.test(nm)) return "other";
        return "project";
    };

    const toProject = row => {
        const items = (row.segments || []).map(toSegment).sort((a, b) => a.id.localeCompare(b.id));
        const category = detectCategory(row, items);
        const metaProjType = items.find(i => i && i._metaProjType)?._metaProjType;
        const metaProjSt = items.find(i => i && i._metaProjSt)?._metaProjSt;
        const isPoints = category === "nim" || (category === "project" && (metaProjType === "points" || row.project_type === "points" || items.some(s => s.antennas > 0 || (Array.isArray(s.coords) && s.coords.length === 1))));
        const cleanProjName = String(row.name || "").replace(/\s*-\s*Faz\s*\d+/gi, "").replace(/\s*\(Faz-\d+\)/gi, "").trim();
        return {
            id: row.id, name: cleanProjName, status: metaProjSt || row.status, imported: row.imported,
            category,
            type: category === "azconnect" || category === "other" ? "lines" : (isPoints ? "points" : "lines"),
            startDate: row.start_date || "", endDate: row.end_date || "",
            items
        };
    };

    const toNote = row => ({
        id: row.id, userId: row.user_id, author: row.author,
        recipient: row.recipient || "all", durationHours: row.duration_hours ?? 24,
        expiresAt: row.expires_at, text: row.text, date: row.created_at
    });

    const toMaterial = row => {
        if (!row) return row;
        const { pointB: cleanQty, meta } = unpackPointBMeta(row.quantity);
        return {
            ...row,
            quantity: cleanQty,
            flow: meta.flow || row.flow || "out",
            category: meta.cat || row.category || "",
            supplier: meta.sup || row.supplier || "",
            qty_num: meta.qty !== undefined ? Number(meta.qty) : (Number(String(cleanQty || "").replace(/[^\d.,]/g, "").replace(",", ".")) || 0),
            unit: meta.unit || row.unit || "",
            invoice_no: meta.inv || row.invoice_no || "",
            issued_qty: meta.iq || row.issued_qty || cleanQty,
            used_qty: meta.uq || row.used_qty || cleanQty,
            note: meta.note || row.note || ""
        };
    };

    const USERS_STORAGE_KEY = "bcg.admin.users.v1";
    const DELETED_USERS_KEY = "bcg.deleted.users.v1";
    const LOCAL_SESSION_KEY = "bcg.local.session.v1";
    const DB_SNAPSHOT_KEY = "bcg.db.snapshot.v1";
    const CLOUD_NOTES_KEY = "bcg.cloud.notes.v1";
    const DELETED_PROJECTS_KEY = "bcg.deleted.projects.v1";
    const DELETED_SEGMENTS_KEY = "bcg.deleted.segments.v1";
    const CLOUD_SYNC_TOKEN = "00000000-0000-4000-8000-00000000bc60";

    const LEGACY_TEMPLATE_EMAILS = new Set([
        "admin@bcg.az",
        "rashad@bcg.az",
        "elvin@bcg.az",
        "orxan@bcg.az",
        "kamran@bcg.az"
    ]);

    function getDeletedUsersSet() {
        try {
            const arr = JSON.parse(localStorage.getItem(DELETED_USERS_KEY) || "[]");
            return new Set(Array.isArray(arr) ? arr.map(e => String(e).trim().toLowerCase()) : []);
        } catch {
            return new Set();
        }
    }

    function isLegacyTemplateUser(u) {
        if (!u || !u.email) return true;
        const em = String(u.email).trim().toLowerCase();
        if (u.customAdded) return false;
        return LEGACY_TEMPLATE_EMAILS.has(em);
    }

    function getDeletedProjectsSet() {
        try {
            const arr = JSON.parse(localStorage.getItem(DELETED_PROJECTS_KEY) || "[]");
            return new Set(Array.isArray(arr) ? arr : []);
        } catch {
            return new Set();
        }
    }

    function getDeletedSegmentsSet() {
        try {
            const arr = JSON.parse(localStorage.getItem(DELETED_SEGMENTS_KEY) || "[]");
            return new Set(Array.isArray(arr) ? arr : []);
        } catch {
            return new Set();
        }
    }

    const LEGACY_DEMO_PROJECT_IDS = new Set(["proj_magistral", "proj_gpon_north", "proj_gpon_west", "proj_karabakh"]);

    function filterOutDeleted(projList = []) {
        const delProjs = getDeletedProjectsSet();
        const delSegs = getDeletedSegmentsSet();
        return (Array.isArray(projList) ? projList : [])
            .filter(p => p && !delProjs.has(p.id) && !LEGACY_DEMO_PROJECT_IDS.has(p.id) && !String(p.id).startsWith("pmo_") && !(p.category === "project" && !p.isPmo && !String(p.id).startsWith("pmo_")))
            .map(p => ({
                ...p,
                items: (p.items || []).filter(r => r && !delSegs.has(`${p.id}:${r.id}`))
            }));
    }

    function mergeNoteLists(listA = [], listB = []) {
        const map = new Map();
        [...(Array.isArray(listA) ? listA : []), ...(Array.isArray(listB) ? listB : [])].forEach(n => {
            if (n && n.id !== undefined && n.text) {
                map.set(String(n.id), n);
            }
        });
        return [...map.values()].sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime());
    }

    const DEFAULT_ADMIN_USERS = [
        { id: 1, name: "Turan Bağırov (Admin)", email: "turan.bagirov@bcg.az", role: "admin", authMode: "🔑 Şifrə + Email", customAdded: true }
    ];

    function getAdminUsersList() {
        const delUsers = getDeletedUsersSet();
        let stored = null;
        try {
            const raw = JSON.parse(localStorage.getItem(USERS_STORAGE_KEY) || "null");
            if (Array.isArray(raw)) stored = raw;
        } catch {}
        const byEmail = new Map();
        const sourceList = stored !== null ? stored : DEFAULT_ADMIN_USERS;
        sourceList.forEach(u => {
            if (!u || !u.email) return;
            const k = String(u.email).trim().toLowerCase();
            if (delUsers.has(k) || isLegacyTemplateUser(u)) return;
            byEmail.set(k, { ...u });
        });
        if (byEmail.size === 0 && stored === null) {
            DEFAULT_ADMIN_USERS.forEach(u => {
                const k = String(u.email).trim().toLowerCase();
                if (!delUsers.has(k)) byEmail.set(k, { ...u });
            });
        }
        return [...byEmail.values()];
    }

    // Bulud reyestri bir dəfə yüklənir və 60 saniyə ərzində təkrar istifadə olunur (girişdə 2 dəfə yüklənməsin)
    let registryCache = { promise: null, at: 0 };
    function pullCloudRegistry(force = false) {
        if (!force && registryCache.promise && Date.now() - registryCache.at < 60000) return registryCache.promise;
        registryCache = { promise: pullCloudRegistryRaw(), at: Date.now() };
        return registryCache.promise;
    }

    async function pullCloudRegistryRaw() {
        if (!client) return null;
        try {
            const { data, error } = await client.rpc("get_shared_extras", { link: CLOUD_SYNC_TOKEN });
            if (error || !data || !data.view || typeof data.view !== "object") return null;
            const v = data.view;
            if (Array.isArray(v.deletedUsers)) {
                try {
                    const delSet = getDeletedUsersSet();
                    v.deletedUsers.forEach(em => { if (em) delSet.add(String(em).trim().toLowerCase()); });
                    localStorage.setItem(DELETED_USERS_KEY, JSON.stringify([...delSet]));
                } catch {}
            }
            if (Array.isArray(v.adminUsers)) {
                const delUsers = getDeletedUsersSet();
                const localRaw = JSON.parse(localStorage.getItem(USERS_STORAGE_KEY) || "[]");
                const mergedMap = new Map();
                // Buluddan gələn yeni istifadəçi, rol və şifrə lokal köhnə keşin üstünə yazılsın (telefonda dərhal işləsin)
                [...(Array.isArray(localRaw) ? localRaw : []), ...v.adminUsers].forEach(u => {
                    if (!u || !u.email) return;
                    const k = String(u.email).trim().toLowerCase();
                    if (delUsers.has(k) || isLegacyTemplateUser(u)) return;
                    mergedMap.set(k, { ...(mergedMap.get(k) || {}), ...u });
                });
                if (mergedMap.size === 0 && !delUsers.has("turan.bagirov@bcg.az")) {
                    DEFAULT_ADMIN_USERS.forEach(u => mergedMap.set(String(u.email).toLowerCase(), { ...u }));
                }
                localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify([...mergedMap.values()]));
            }
            if (v.contractors && typeof v.contractors === "object" && !Array.isArray(v.contractors)) {
                const curC = JSON.parse(localStorage.getItem("bcg.admin.contractors.v2") || "{}");
                localStorage.setItem("bcg.admin.contractors.v2", JSON.stringify({ ...v.contractors, ...curC }));
            }
            if (Array.isArray(v.bcgLeads) && v.bcgLeads.length > 0) {
                const curL = JSON.parse(localStorage.getItem("bcg.exec.leads.v1") || "[]");
                const lMap = new Map();
                [...v.bcgLeads, ...(Array.isArray(curL) ? curL : [])].forEach(item => {
                    if (item?.name) lMap.set(String(item.name).trim().toLowerCase(), item);
                });
                localStorage.setItem("bcg.exec.leads.v1", JSON.stringify([...lMap.values()]));
            }
            if (v.snapshot && typeof v.snapshot === "object") {
                // Buludda yüngül snapshot saxlanır (layihələrsiz) — lokal tam snapshot-un layihələri itməsin
                let curSnap = null;
                try { curSnap = JSON.parse(localStorage.getItem(DB_SNAPSHOT_KEY) || "null"); } catch {}
                const merged = { ...(curSnap && typeof curSnap === "object" ? curSnap : {}), ...v.snapshot };
                if (!Array.isArray(v.snapshot.projects) && Array.isArray(curSnap?.projects)) merged.projects = curSnap.projects;
                localStorage.setItem(DB_SNAPSHOT_KEY, JSON.stringify(merged));
            }
            let curRole = "";
            try { curRole = JSON.parse(localStorage.getItem(LOCAL_SESSION_KEY) || "null")?.role || ""; } catch {}
            if (v.segMeta && typeof v.segMeta === "object" && !Array.isArray(v.segMeta)) {
                const curS = JSON.parse(localStorage.getItem("bcg.seg.meta.v1") || "{}");
                const mergedS = curRole === "admin" ? { ...v.segMeta, ...curS } : { ...curS, ...v.segMeta };
                localStorage.setItem("bcg.seg.meta.v1", JSON.stringify(mergedS));
            }
            if (v.projMeta && typeof v.projMeta === "object" && !Array.isArray(v.projMeta)) {
                const curP = JSON.parse(localStorage.getItem("bcg.proj.meta.v1") || "{}");
                const mergedP = curRole === "admin" ? { ...v.projMeta, ...curP } : { ...curP, ...v.projMeta };
                localStorage.setItem("bcg.proj.meta.v1", JSON.stringify(mergedP));
            }
            if (Array.isArray(v.cloudNotes)) {
                try {
                    const curNotes = JSON.parse(localStorage.getItem(CLOUD_NOTES_KEY) || "[]");
                    localStorage.setItem(CLOUD_NOTES_KEY, JSON.stringify(mergeNoteLists(v.cloudNotes, curNotes)));
                } catch {}
            }
            if (Array.isArray(v.deletedProjects)) {
                try {
                    const set = getDeletedProjectsSet();
                    v.deletedProjects.forEach(id => { if (id) set.add(id); });
                    localStorage.setItem(DELETED_PROJECTS_KEY, JSON.stringify([...set]));
                } catch {}
            }
            if (Array.isArray(v.deletedSegments)) {
                try {
                    const set = getDeletedSegmentsSet();
                    v.deletedSegments.forEach(k => { if (k) set.add(k); });
                    localStorage.setItem(DELETED_SEGMENTS_KEY, JSON.stringify([...set]));
                } catch {}
            }
            if (Array.isArray(v.customItems) && v.customItems.length > 0) {
                try {
                    const delProjs = getDeletedProjectsSet();
                    const delSegs = getDeletedSegmentsSet();
                    const curCustom = JSON.parse(localStorage.getItem("bcg.custom.items.v1") || "[]");
                    const cMap = new Map();
                    [...v.customItems, ...(Array.isArray(curCustom) ? curCustom : [])].forEach(entry => {
                        if (!entry || !entry.projectId || !entry.item?.id) return;
                        if (delProjs.has(entry.projectId) || delSegs.has(`${entry.projectId}:${entry.item.id}`)) return;
                        cMap.set(`${entry.projectId}:${entry.item.id}`, entry);
                    });
                    localStorage.setItem("bcg.custom.items.v1", JSON.stringify([...cMap.values()]));
                } catch {}
            }
            return v;
        } catch {
            return null;
        }
    }

    let lastCloudUpdatedAt = "";
    let localWriteAt = 0;
    let broadcastTimer = null;
    let liveSyncTimer = null;
    let liveChannel = null;

    function scheduleCloudBroadcast() {
        localWriteAt = Date.now();
        clearTimeout(broadcastTimer);
        broadcastTimer = setTimeout(() => {
            syncCloudRegistry().catch(() => {});
        }, 500);
    }

    async function syncCloudRegistry(extraSnapshot = null) {
        if (!client) return;
        if (window.BCG_RBAC?.isPreview?.()) return; // Admin rol önizləməsində bulud reyestri yazılmır
        try {
            localWriteAt = Date.now();
            const nowIso = new Date().toISOString();
            lastCloudUpdatedAt = nowIso;
            // Açıq parollar buluda GETMİR: hash-ə çevrilir və lokal reyestr də təmizlənir
            const adminUsers = await migrateUsersToHashes(getAdminUsersList());
            try {
                const rawLocal = JSON.parse(localStorage.getItem(USERS_STORAGE_KEY) || "null");
                if (Array.isArray(rawLocal)) localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(await migrateUsersToHashes(rawLocal)));
            } catch {}
            let contractors = {};
            let bcgLeads = [];
            let segMeta = {};
            let projMeta = {};
            let cloudNotes = [];
            let deletedProjects = [];
            let deletedSegments = [];
            let deletedUsers = [];
            let customItems = [];
            let snapshot = extraSnapshot;
            try { contractors = JSON.parse(localStorage.getItem("bcg.admin.contractors.v2") || "{}"); } catch {}
            try { bcgLeads = JSON.parse(localStorage.getItem("bcg.exec.leads.v1") || "[]"); } catch {}
            try { segMeta = JSON.parse(localStorage.getItem("bcg.seg.meta.v1") || "{}"); } catch {}
            try { projMeta = JSON.parse(localStorage.getItem("bcg.proj.meta.v1") || "{}"); } catch {}
            try { cloudNotes = JSON.parse(localStorage.getItem(CLOUD_NOTES_KEY) || "[]"); } catch {}
            try { deletedProjects = [...getDeletedProjectsSet()]; } catch {}
            try { deletedSegments = [...getDeletedSegmentsSet()]; } catch {}
            try { deletedUsers = [...getDeletedUsersSet()]; } catch {}
            try { customItems = JSON.parse(localStorage.getItem("bcg.custom.items.v1") || "[]"); } catch {}
            if (!snapshot) {
                try { snapshot = JSON.parse(localStorage.getItem(DB_SNAPSHOT_KEY) || "null"); } catch {}
            }
            let projectIds = [];
            try {
                const { data: projRows } = await client.from("projects").select("id");
                if (Array.isArray(projRows) && projRows.length > 0) {
                    projectIds = projRows.map(r => r.id).filter(Boolean);
                }
            } catch {}
            if (projectIds.length === 0 && Array.isArray(snapshot?.projects)) {
                projectIds = snapshot.projects.map(p => p.id).filter(Boolean);
            }
            // PERFORMANS: 3+ MB-lıq layihə snapshot-u buluda YAZILMIR (bütün tablar bu sətri oxuyur → baza yaddaşı/swap tükənirdi).
            // Layihələr onsuz da projects/segments cədvəllərindən və get_shared_view-dan gəlir.
            const slimSnapshot = snapshot && typeof snapshot === "object"
                ? { materials: snapshot.materials || [], notes: snapshot.notes || [], users: snapshot.users || [] }
                : null;
            const { error: upErr } = await client.from("share_links").upsert({
                token: CLOUD_SYNC_TOKEN,
                project_ids: projectIds,
                expires_at: null,
                drawings: [],
                view: {
                    adminUsers,
                    contractors,
                    bcgLeads,
                    segMeta,
                    projMeta,
                    cloudNotes,
                    deletedProjects,
                    deletedSegments,
                    deletedUsers,
                    customItems,
                    snapshot: slimSnapshot,
                    updatedAt: nowIso
                }
            }, { onConflict: "token" });
            if (upErr) {
                console.warn("syncCloudRegistry upsert xətası:", upErr);
                return { ok: false, error: upErr };
            }
            return { ok: true };
        } catch (e) {
            console.warn("syncCloudRegistry xətası:", e);
            return { ok: false, error: e };
        }
    }

    async function registerAdminUserInCloud(userObj) {
        if (configured && userObj?.email && userObj?.password && String(userObj.password).length >= 6) {
            try {
                const tempClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
                    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
                });
                await tempClient.auth.signUp({
                    email: String(userObj.email).trim(),
                    password: String(userObj.password).trim()
                });
            } catch {}
        }
        // v184: yeni işçi bazaya giriş siyahısına (bcg_staff) əlavə olunur — yoxsa RLS məlumatı göstərməz
        if (configured && userObj?.email) {
            try { await client.rpc("bcg_add_staff", { p_email: String(userObj.email).trim(), p_role: String(userObj.role || "staff"), p_name: userObj.name || null }); } catch {}
        }
        try {
            if (userObj?.email && userObj?.password) {
                const passHash = await hashPassword(String(userObj.password).trim());
                const k = String(userObj.email).trim().toLowerCase();
                const raw = JSON.parse(localStorage.getItem(USERS_STORAGE_KEY) || "[]");
                if (Array.isArray(raw)) {
                    localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(raw.map(u =>
                        String(u?.email || "").trim().toLowerCase() === k ? stripPlainPassword({ ...u, passHash }) : u)));
                }
            }
        } catch {}
        await syncCloudRegistry();
    }

    /* ====================================================================
       PAROL TƏHLÜKƏSİZLİYİ: buludda və brauzerdə açıq parol SAXLANMIR.
       - Supabase Auth əsas yoxlamadır; lokal ehtiyat giriş yalnız PBKDF2-SHA256 hash ilə (120k iterasiya, fərdi duz)
       - Köhnə açıq parollar admin növbəti dəfə sinxronlaşdıranda avtomatik hash-ə çevrilir və silinir
       ==================================================================== */
    const PW_ITER = 120000;
    const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
    const unb64 = str => Uint8Array.from(atob(str), c => c.charCodeAt(0));
    async function hashPassword(pass, saltB64 = null) {
        const salt = saltB64 ? unb64(saltB64) : crypto.getRandomValues(new Uint8Array(16));
        const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(pass)), "PBKDF2", false, ["deriveBits"]);
        const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: PW_ITER, hash: "SHA-256" }, key, 256);
        return `pbkdf2$${PW_ITER}$${b64(salt)}$${b64(bits)}`;
    }
    async function verifyPasswordHash(pass, stored) {
        try {
            const parts = String(stored || "").split("$");
            if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
            const salt = unb64(parts[2]);
            const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(pass)), "PBKDF2", false, ["deriveBits"]);
            const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: Number(parts[1]) || PW_ITER, hash: "SHA-256" }, key, 256);
            const a = b64(bits), b = parts[3];
            if (a.length !== b.length) return false;
            let diff = 0;
            for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
            return diff === 0;
        } catch { return false; }
    }
    // İstifadəçi obyektindən açıq parolu təmizlə (passHash qalır); authMode-dakı "(parol)" hissəsi də silinir
    function stripPlainPassword(u) {
        if (!u || typeof u !== "object") return u;
        const c = { ...u };
        delete c.password;
        c.passMask = (u.passMask === "OTP" && !u.passHash && !extractUserPassword(u)) ? "OTP" : "••••••••";
        if (typeof c.authMode === "string") c.authMode = c.authMode.replace(/\s*\([^)]*\)\s*$/, "").trim() || "🔑 Şifrə";
        return c;
    }
    async function migrateUsersToHashes(list) {
        const out = [];
        for (const u of (Array.isArray(list) ? list : [])) {
            if (!u || typeof u !== "object") { out.push(u); continue; }
            const plain = extractUserPassword(u);
            let passHash = u.passHash;
            if (plain && !passHash) {
                try { passHash = await hashPassword(plain); } catch { passHash = undefined; }
                if (!passHash) { out.push(u); continue; } // WebCrypto yoxdursa (köhnə brauzer) toxunma
            }
            out.push(stripPlainPassword(passHash ? { ...u, passHash } : u));
        }
        return out;
    }

    function extractUserPassword(u) {
        if (!u) return "";
        if (typeof u.password === "string" && u.password.trim()) return u.password.trim();
        if (typeof u.passMask === "string" && u.passMask.trim() && u.passMask !== "••••••••" && u.passMask !== "OTP") {
            return u.passMask.trim();
        }
        const mode = String(u.authMode || "");
        const m = mode.match(/\(([^)]+)\)/);
        if (m && m[1] && m[1].toUpperCase() !== "OTP") {
            return m[1].trim();
        }
        return "";
    }

    async function findAdminPanelUser(email, password) {
        const cleanEmail = String(email || "").trim().toLowerCase();
        const cleanPass = String(password || "").trim();
        if (!cleanEmail || !cleanPass) return null;

        const list = getAdminUsersList();
        const found = list.find(u => {
            const em = String(u.email || "").trim().toLowerCase();
            const nm = String(u.name || "").trim().toLowerCase();
            return em === cleanEmail || nm === cleanEmail || (em.split("@")[0] === cleanEmail);
        });
        if (!found) return null;

        // Parolsuz ("OTP") istifadəçi lokal ehtiyat girişlə HEÇ VAXT açılmır (əvvəl istənilən parolla açılırdı!)
        let ok = false;
        if (found.passHash) ok = await verifyPasswordHash(cleanPass, found.passHash);
        if (!ok) {
            const storedPass = extractUserPassword(found);
            ok = Boolean(storedPass) && storedPass === cleanPass;
        }

        if (ok) {
            return {
                id: found.supabaseId || `local_user_${found.id || cleanEmail}`,
                email: String(found.email).trim(),
                name: found.name || cleanEmail.split("@")[0],
                role: found.role || "viewer",
                isLocalUser: true
            };
        }
        return null;
    }

    function markAdminUserLogin(email) {
        try {
            const cleanEmail = String(email || "").trim().toLowerCase();
            const list = getAdminUsersList();
            const idx = list.findIndex(u => String(u.email || "").trim().toLowerCase() === cleanEmail);
            if (idx >= 0) {
                const now = new Date();
                const pad = n => String(n).padStart(2, "0");
                list[idx].lastLogin = `${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${now.getFullYear()} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
                list[idx].lastAction = "Sistemə daxil oldu";
                localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(list));
            }
        } catch {}
    }

    function fallbackSeedProjects() {
        if (typeof window !== "undefined" && Array.isArray(window.PMO_SEED_PROJECTS) && window.PMO_SEED_PROJECTS.length > 0) {
            return JSON.parse(JSON.stringify(window.PMO_SEED_PROJECTS));
        }
        return [];
    }

    return {
        configured,

        // Giriş səhifəsi açılan kimi bulud reyestrini öncədən yüklə (istifadəçi şifrəni yazarkən)
        prefetch() {
            if (client) pullCloudRegistry().catch(() => {});
        },

        async getUser() {
            // Əvvəlcə lokal sessiyanı yoxla (telefonda və kompüterdə 0 millisaniyədə dərhal açılır)
            try {
                const localUser = JSON.parse(localStorage.getItem(LOCAL_SESSION_KEY) || "null");
                if (localUser && localUser.email) return localUser;
            } catch {}
            try {
                const { data } = await client.auth.getSession();
                if (data?.session?.user) return data.session.user;
            } catch {}
            return null;
        },

        /* { user } və ya { error: "credentials" | "network" } */
        async signIn(email, password) {
            const cleanEmail = String(email || "").trim();
            // Giriş zamanı bulud reyestrini MƏCBURİ (force=true) yenilə ki, yeni əlavə edilən istifadəçi/rol/şifrə telefonda dərhal tanınsın
            const registryPromise = pullCloudRegistry(true).catch(() => null);
            const authPromise = client.auth.signInWithPassword({ email: cleanEmail, password })
                .catch(err => ({ data: null, error: err || { message: "network" }, thrown: true }));
            const authRes = await authPromise;
            if (!authRes.error && authRes.data?.user) {
                await registryPromise;
                // v184: istifadəçi reyestri (rollar) yalnız GİRİŞ EDƏNLƏRƏ verilir → girişdən sonra yenidən çək
                await pullCloudRegistry(true).catch(() => null);
                const m = await findAdminPanelUser(cleanEmail, password);
                markAdminUserLogin(cleanEmail);
                if (m) localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify({ ...m, id: authRes.data.user.id, isLocalUser: false }));
                else localStorage.removeItem(LOCAL_SESSION_KEY);
                return { user: authRes.data.user };
            }
            await registryPromise;
            let localMatch = await findAdminPanelUser(cleanEmail, password);

            try {
                const { data, error, thrown } = authRes;
                if (thrown) throw error;
                if (!error && data?.user) {
                    markAdminUserLogin(cleanEmail);
                    if (localMatch) {
                        localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify({ ...localMatch, id: data.user.id, isLocalUser: false }));
                    } else {
                        localStorage.removeItem(LOCAL_SESSION_KEY);
                    }
                    return { user: data.user };
                }

                // Əgər Supabase Auth-da tapılmadısa, amma Admin Paneldə yaradılıbsa (başqa kompüter/telefonda belə):
                if (!localMatch) {
                    await pullCloudRegistry(true);
                    localMatch = await findAdminPanelUser(cleanEmail, password);
                }
                if (localMatch) {
                    markAdminUserLogin(cleanEmail);
                    localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(localMatch));
                    return { user: localMatch };
                }

                return { error: error.status === 400 || /invalid/i.test(error.message) ? "credentials" : "network" };
            } catch {
                if (localMatch) {
                    markAdminUserLogin(cleanEmail);
                    localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(localMatch));
                    return { user: localMatch };
                }
                return { error: "network" };
            }
        },

        /* v199: Avicom proqramına giriş etmiş BCG əməkdaşı — Avicom tokeni Edge Function-da yoxlanılır, BCG sessiyası qaytarılır */
        async avicomSso(avicomToken) {
            if (!client || !avicomToken) return { error: "config" };
            try {
                const r = await fetch(`${SUPABASE_URL}/functions/v1/avicom-sso`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
                    body: JSON.stringify({ token: avicomToken })
                });
                const d = await r.json().catch(() => ({}));
                if (!r.ok || !d.ok || !d.access_token) return { error: d.error || `HTTP ${r.status}` };
                const { error } = await client.auth.setSession({ access_token: d.access_token, refresh_token: d.refresh_token });
                if (error) return { error: error.message || "session" };
                await pullCloudRegistry(true).catch(() => null);
                const u = { id: d.user.id, email: d.user.email, name: d.user.name, role: d.user.role || "survey", isLocalUser: false, authMode: "🔗 Avicom" };
                localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(u));
                return { user: u };
            } catch (e) {
                return { error: "network" };
            }
        },

        /* v213: yalnız BU brauzerdəki girişi sil (scope: local → telefon/digər kompüterlər çıxmır) */
        async clearLocalSession() {
            try { this.stopLiveSync?.(); } catch {}
            try { localStorage.removeItem(LOCAL_SESSION_KEY); } catch {}
            try { await client?.auth.signOut({ scope: "local" }); } catch {}
        },

        async signOut() {
            this.stopLiveSync();
            try { localStorage.removeItem(LOCAL_SESSION_KEY); } catch {}
            return client.auth.signOut().catch(() => {});
        },

        // v254: Status qonaq (pmdesk / sitesurvey) — yalnız OXUMA: Status layihələri (Azərconnect, NİİM, Digər, BCG) SECURITY DEFINER RPC ilə
        async loadStatusPublic() {
            if (!client) return null;
            const { data, error } = await client.rpc("get_status_projects");
            if (error) throw error;
            if (!Array.isArray(data)) return null;
            return filterOutDeleted(data.map(toProject));
        },

        // v257: PMO (DİN Layihələri) ehtiyat nüsxəsi — Google-a çata bilməyən qonaqlar üçün
        async getPmoSnapshot(haveVer) {
            if (!client) return null;
            const { data, error } = await client.rpc("get_pmo_snapshot", { have_ver: haveVer || null });
            if (error) throw error;
            return data || null;
        },
        async putPmoSnapshot(build, ver, projects) {
            if (!client) return false;
            const { data, error } = await client.rpc("put_pmo_snapshot", { p_build: build, p_ver: ver, p_projects: projects });
            if (error) throw error;
            return data === true;
        },

        async loadAll(userId) {
            // Bulud reyestri və əsas cədvəllər PARALEL yüklənir (əvvəl ardıcıl idi → 2x gecikmə)
            const registryPromise = pullCloudRegistry().catch(() => null);
            const queriesPromise = Promise.all([
                client.from("profiles").select("id, email, role").order("email"),
                client.from("projects").select("*, segments(*)").order("name"),
                client.from("contractors").select("*"),
                client.from("materials").select("*").order("id"),
                client.from("notes").select("*").order("created_at", { ascending: false })
            ].map(query => query.then(unwrap)));
            queriesPromise.catch(() => {});
            // Admin Paneldə yaradılmış lokal istifadəçilər üçün paylaşılan görünüşü də ƏVVƏLCƏDƏN paralel yüklə
            let preSession = null;
            try { preSession = JSON.parse(localStorage.getItem(LOCAL_SESSION_KEY) || "null"); } catch {}
            let sharedViewPromise = preSession?.isLocalUser ? client.rpc("get_shared_view", { link: CLOUD_SYNC_TOKEN }).then(r => r, () => ({ data: null })) : null;
            const getSharedView = () => sharedViewPromise || (sharedViewPromise = client.rpc("get_shared_view", { link: CLOUD_SYNC_TOKEN }).then(r => r, () => ({ data: null })));
            await registryPromise;
            let contractorMap = {};
            try {
                const savedAdminContractors = JSON.parse(localStorage.getItem("bcg.admin.contractors.v2") || "{}");
                if (savedAdminContractors && typeof savedAdminContractors === "object" && !Array.isArray(savedAdminContractors)) {
                    contractorMap = savedAdminContractors;
                }
            } catch {}

            let localSession = null;
            try {
                localSession = JSON.parse(localStorage.getItem(LOCAL_SESSION_KEY) || "null");
            } catch {}

            const adminUsers = getAdminUsersList();
            const adminUserEmails = adminUsers.map(u => u.email).filter(Boolean);

            try {
                const [profiles, projects, contractors, materials, notes] = await queriesPromise;

                const own = profiles.find(p => p.id === userId);
                const ownEmail = (own?.email || localSession?.email || "").toLowerCase();
                const matchedAdminUser = adminUsers.find(u => String(u.email || "").trim().toLowerCase() === ownEmail);

                const mappedProjects = filterOutDeleted(projects.map(toProject));
                // Bulud reyestrindən gələn customItems və segMeta-dakı əlavə nöqtələri də birləşdir
                try {
                    const delProjs = getDeletedProjectsSet();
                    const delSegs = getDeletedSegmentsSet();
                    const customList = JSON.parse(localStorage.getItem("bcg.custom.items.v1") || "[]");
                    if (Array.isArray(customList)) {
                        customList.forEach(entry => {
                            if (!entry || !entry.projectId || !entry.item?.id) return;
                            if (String(entry.projectId).startsWith("pmo_")) return;
                            if (delProjs.has(entry.projectId) || delSegs.has(`${entry.projectId}:${entry.item.id}`)) return;
                            let proj = mappedProjects.find(p => p.id === entry.projectId);
                            if (!proj && entry.newProjectMeta) {
                                proj = { ...entry.newProjectMeta, items: [] };
                                mappedProjects.push(proj);
                            }
                            if (proj && !proj.items.some(i => i.id === entry.item.id)) {
                                proj.items.push(entry.item);
                            }
                        });
                    }
                    const sMeta = JSON.parse(localStorage.getItem("bcg.seg.meta.v1") || "{}");
                    if (sMeta && typeof sMeta === "object") {
                        for (const [k, m] of Object.entries(sMeta)) {
                            if (k.startsWith("pmo_")) continue;
                            if (!m || !Array.isArray(m.coords) || m.coords.length === 0) continue;
                            const sepIdx = k.indexOf(":");
                            if (sepIdx <= 0) continue;
                            const pId = k.slice(0, sepIdx);
                            const sId = k.slice(sepIdx + 1);
                            if (pId.startsWith("pmo_")) continue;
                            if (delProjs.has(pId) || delSegs.has(k)) continue;
                            const proj = mappedProjects.find(p => p.id === pId);
                            if (proj && !proj.items.some(i => i.id === sId)) {
                                proj.items.push({ id: sId, ...m });
                            }
                        }
                    }
                } catch {}
                let localCloudNotes = [];
                try { localCloudNotes = JSON.parse(localStorage.getItem(CLOUD_NOTES_KEY) || "[]"); } catch {}
                const mappedNotes = mergeNoteLists(notes.map(toNote), localCloudNotes);
                const mappedMaterials = (materials || []).map(toMaterial);

                const delUsersSet = getDeletedUsersSet();
                const cleanUsersList = [...new Set([...profiles.map(p => p.email), ...adminUserEmails])]
                    .filter(em => em && !delUsersSet.has(String(em).trim().toLowerCase()) && !LEGACY_TEMPLATE_EMAILS.has(String(em).trim().toLowerCase()));

                // Əgər bazadan məlumat gəlibsə (məs. Admin sessiyası zamanı), lokal istifadəçilər və digər kompüterlər üçün keşi yenilə
                if (mappedProjects.length > 0) {
                    const snapPayload = {
                        projects: mappedProjects,
                        materials: mappedMaterials,
                        notes: mappedNotes,
                        users: cleanUsersList
                    };
                    try {
                        localStorage.setItem(DB_SNAPSHOT_KEY, JSON.stringify(snapPayload));
                    } catch {}
                    if (own?.role === "admin" || matchedAdminUser?.role === "admin") {
                        // Sinxronizasiya açılışı yavaşlatmasın: 2 saniyə sonra arxa fonda
                        setTimeout(() => syncCloudRegistry().catch(() => {}), 2000);
                    }
                }

                // Əgər lokal istifadəçi ilə başqa kompüterdən girilibsə və RLS səbəbindən bazadan 0 layihə qayıdıbsa, bulud sinxron tokenindən və ya keşdən götür
                if (mappedProjects.length === 0 && localSession) {
                    let sharedProjects = [];
                    try {
                        const sharedRaw = await getSharedView();
                        if (Array.isArray(sharedRaw.data) && sharedRaw.data.length > 0) {
                            sharedProjects = filterOutDeleted(sharedRaw.data.map(toProject));
                        }
                    } catch {}
                    const snap = JSON.parse(localStorage.getItem(DB_SNAPSHOT_KEY) || "null");
                    return {
                        role: matchedAdminUser?.role || localSession.role || "viewer",
                        users: cleanUsersList.length ? cleanUsersList : adminUserEmails,
                        projects: sharedProjects.length ? sharedProjects : filterOutDeleted(snap?.projects?.length ? snap.projects : fallbackSeedProjects()),
                        contractors: contractorMap,
                        materials: snap?.materials || [],
                        notes: mergeNoteLists(localCloudNotes, snap?.notes || [])
                    };
                }

                const resolvedRole = matchedAdminUser?.role || (own ? own.role : (localSession?.role || "manager"));

                return {
                    role: resolvedRole,
                    users: cleanUsersList,
                    projects: mappedProjects,
                    contractors: contractorMap,
                    materials: mappedMaterials,
                    notes: mappedNotes
                };
            } catch (err) {
                // Lokal Admin Panel istifadəçisi üçün buluddan və ya keşdən yüklə
                if (localSession) {
                    const ownEmail = String(localSession.email || "").trim().toLowerCase();
                    const matchedAdminUser = adminUsers.find(u => String(u.email || "").trim().toLowerCase() === ownEmail);
                    let sharedProjects = [];
                    try {
                        const sharedRaw = await getSharedView();
                        if (Array.isArray(sharedRaw.data) && sharedRaw.data.length > 0) {
                            sharedProjects = filterOutDeleted(sharedRaw.data.map(toProject));
                        }
                    } catch {}
                    let snap = null;
                    try { snap = JSON.parse(localStorage.getItem(DB_SNAPSHOT_KEY) || "null"); } catch {}
                    let fallbackCloudNotes = [];
                    try { fallbackCloudNotes = JSON.parse(localStorage.getItem(CLOUD_NOTES_KEY) || "[]"); } catch {}
                    return {
                        role: matchedAdminUser?.role || localSession.role || "viewer",
                        users: snap?.users || adminUserEmails,
                        projects: sharedProjects.length ? sharedProjects : filterOutDeleted(snap?.projects?.length ? snap.projects : fallbackSeedProjects()),
                        contractors: contractorMap,
                        materials: snap?.materials || [],
                        notes: mergeNoteLists(fallbackCloudNotes, snap?.notes || [])
                    };
                }
                throw err;
            }
        },

        async addNote(text, recipient = "all", durationHours = 24) {
            const hours = Number(durationHours) || 0;
            const expires_at = hours > 0 ? new Date(Date.now() + hours * 3600000).toISOString() : null;
            let localSession = null;
            try { localSession = JSON.parse(localStorage.getItem(LOCAL_SESSION_KEY) || "null"); } catch {}
            let noteObj = null;
            try {
                noteObj = toNote(unwrap(await client.from("notes").insert({
                    text, recipient: recipient || "all", duration_hours: hours, expires_at
                }).select().single()));
            } catch {
                // Əgər Supabase notes cədvəli RLS və ya sütun fərqinə görə bloklasa, həm də hamı yaza bilsin deyə:
                let authUser = null;
                try { authUser = (await client.auth.getUser())?.data?.user || null; } catch {}
                const sender = localSession || authUser || { id: "user", email: "istifadeci@bcg.az" };
                noteObj = {
                    id: Date.now(),
                    userId: sender.id,
                    author: sender.email,
                    recipient: recipient || "all",
                    durationHours: hours,
                    expiresAt: expires_at,
                    text,
                    date: new Date().toISOString()
                };
            }
            try {
                const curCloud = JSON.parse(localStorage.getItem(CLOUD_NOTES_KEY) || "[]");
                localStorage.setItem(CLOUD_NOTES_KEY, JSON.stringify(mergeNoteLists([noteObj], curCloud)));
                const snap = JSON.parse(localStorage.getItem(DB_SNAPSHOT_KEY) || "{}");
                snap.notes = mergeNoteLists([noteObj], snap.notes || []);
                localStorage.setItem(DB_SNAPSHOT_KEY, JSON.stringify(snap));
            } catch {}
            syncCloudRegistry().catch(() => {});
            return noteObj;
        },

        async deleteNote(id) {
            try {
                await client.from("notes").delete().eq("id", id);
            } catch {}
            try {
                const curCloud = JSON.parse(localStorage.getItem(CLOUD_NOTES_KEY) || "[]");
                localStorage.setItem(CLOUD_NOTES_KEY, JSON.stringify(curCloud.filter(n => String(n.id) !== String(id))));
                const snap = JSON.parse(localStorage.getItem(DB_SNAPSHOT_KEY) || "{}");
                if (Array.isArray(snap.notes)) {
                    snap.notes = snap.notes.filter(n => String(n.id) !== String(id));
                    localStorage.setItem(DB_SNAPSHOT_KEY, JSON.stringify(snap));
                }
            } catch {}
            syncCloudRegistry().catch(() => {});
        },

        /* Layihə və seqmentləri bazada saxla. Əgər FK və ya constraint xətası olarsa təhlükəsiz bərpa et */
        async saveProject(project) {
            if (!project || !project.id || project.isPmo || String(project.id).startsWith("pmo_")) return;
            const VALID_DB_STATUSES = ["bitmis", "icrada", "tehvil", "layihe"];
            const dbStatus = VALID_DB_STATUSES.includes(project.status) ? project.status : "layihe";
            const dbType = project.type === "points" ? "points" : "lines";
            let pRes = await client.from("projects").upsert({
                id: project.id,
                name: project.name,
                status: dbStatus,
                project_type: dbType,
                imported: true,
                start_date: project.startDate || null,
                end_date: project.endDate || null
            });
            if (pRes.error) {
                pRes = await client.from("projects").upsert({
                    id: project.id,
                    name: project.name,
                    status: dbStatus,
                    imported: true,
                    start_date: project.startDate || null,
                    end_date: project.endDate || null
                });
            }

            // Podratçıların mövcudluğunu yoxla, xarici podratçılarda FK xətası olmasın deyə
            const buildSegmentPayload = (withContractor = true) => {
                const seenCodes = new Set();
                return (project.items || []).filter(r => r && Array.isArray(r.coords) && r.coords.length >= 1).map((r, idx) => {
                    let segCode = String(r.id || `PT-${idx + 1}`).trim();
                    while (seenCodes.has(segCode)) {
                        segCode = `${segCode}_${idx + 1}`;
                    }
                    seenCodes.add(segCode);
                    r.id = segCode;

                    const isSinglePt = Array.isArray(r.coords) && r.coords.length === 1;
                    const safeCoords = isSinglePt
                        ? [r.coords[0], r.coords[0]]
                        : (r.coords || []);
                    const totalKm = Math.max(0, Number(r.totalKm) || 0);
                    const doneKm = Math.max(0, Number(r.doneKm) || 0);
                    const dbTotalKm = Math.max(totalKm, doneKm);
                    const segDbStatus = VALID_DB_STATUSES.includes(r.status) ? r.status : "layihe";
                    const packedPointB = packPointBMeta(r.pointB || "", {
                        cat: project.category || "project",
                        pType: project.type || "lines",
                        pSt: project.status,
                        st: r.status,
                        tKm: totalKm,
                        dKm: doneKm,
                        fo: r.fiberCount,
                        uFo: r.userSetFiber,
                        col: r.customColor,
                        fCol: r.fillColor,
                        fOp: r.fillOpacity,
                        lw: r.lineWidth,
                        poly: r.isPolygon,
                        pFill: r.polyFilled,
                        unit: r.unit,
                        sum: r.summary,
                        ray: r.rayon,
                        pTyp: r.pointType,
                        ctr: r.contractor || "",
                        eLead: r.execLead,
                        eWrk: r.execWorkers,
                        ePhn: r.execPhone,
                        nim: r.nimSpec,
                        cf: Array.isArray(r.customFields) && r.customFields.length ? r.customFields : undefined,
                        ant: Number(r.antennas) || 0,
                        pt1: isSinglePt
                    });
                    return {
                        project_id: project.id,
                        code: segCode,
                        name: r.name || "",
                        point_a: r.pointA || r.name || "Mərkəz",
                        point_b: packedPointB,
                        contractor: withContractor ? (r.contractor || null) : null,
                        total_km: dbTotalKm,
                        done_km: doneKm,
                        status: segDbStatus,
                        closures: Number(r.closures) || 0,
                        manholes: Number(r.manholes) || 0,
                        coords: safeCoords
                    };
                });
            };

            const payloadWithCtr = buildSegmentPayload(true);
            if (payloadWithCtr.length > 0) {
                let res = await client.from("segments").upsert(payloadWithCtr, { onConflict: "project_id,code" });
                if (res.error) {
                    // Əgər contractor FK xətası olarsa, contractor-u null edib təkrar cəhd et
                    const retryRes = await client.from("segments").upsert(buildSegmentPayload(false), { onConflict: "project_id,code" });
                    if (retryRes.error) {
                        console.warn("saveProject segments upsert error:", retryRes.error);
                    }
                }
            }
            scheduleCloudBroadcast();
        },

        async deleteProject(id) {
            try {
                const delSet = getDeletedProjectsSet();
                delSet.add(id);
                localStorage.setItem(DELETED_PROJECTS_KEY, JSON.stringify([...delSet]));
            } catch {}
            // Əvvəlcə layihəyə aid bütün seqmentləri sil ki, FK (foreign key) xətası verməsin
            try { await client.from("segments").delete().eq("project_id", id); } catch {}
            try { await client.from("projects").delete().eq("id", id); } catch {}
            scheduleCloudBroadcast();
        },

        async saveProjectRow(id, row) {
            const VALID_DB_STATUSES = ["bitmis", "icrada", "tehvil", "layihe"];
            const projId = id || `proj_${Date.now()}`;
            const baseRow = {
                id: projId,
                name: row.name,
                status: VALID_DB_STATUSES.includes(row.status) ? row.status : "layihe",
                imported: true,
                start_date: row.start_date || null,
                end_date: row.end_date || null
            };
            let res = await client.from("projects").upsert({
                ...baseRow,
                project_type: row.project_type === "points" ? "points" : "lines"
            });
            if (res.error) {
                res = await client.from("projects").upsert(baseRow);
            }
            scheduleCloudBroadcast();
        },

        async saveSegment(projectId, code, row, extraMeta = null) {
            if (!projectId || String(projectId).startsWith("pmo_")) return;
            const VALID_DB_STATUSES = ["bitmis", "icrada", "tehvil", "layihe"];
            const segCode = code || row.code;
            let basePointB = row.point_b;
            let existingMeta = {};
            if (basePointB !== undefined && String(basePointB).includes(META_SEP)) {
                existingMeta = unpackPointBMeta(basePointB).meta;
            } else if (segCode) {
                try {
                    const { data: ex } = await client.from("segments").select("point_b").eq("project_id", projectId).eq("code", segCode).maybeSingle();
                    if (ex?.point_b !== undefined) {
                        if (basePointB === undefined) basePointB = ex.point_b;
                        existingMeta = unpackPointBMeta(ex.point_b).meta;
                    }
                } catch {}
            }
            const hasTotal = row.total_km !== undefined;
            const hasDone = row.done_km !== undefined;
            const totalKm = hasTotal ? Math.max(0, Number(row.total_km) || 0) : undefined;
            const doneKm = hasDone ? Math.max(0, Number(row.done_km) || 0) : undefined;
            const isSinglePt = Array.isArray(row.coords) && row.coords.length === 1;
            const mergedMeta = {
                ...existingMeta,
                ...(extraMeta || {}),
                ...(hasTotal ? { tKm: totalKm } : {}),
                ...(hasDone ? { dKm: doneKm } : {}),
                ...(row.status ? { st: row.status } : {}),
                ...(row.contractor !== undefined ? { ctr: row.contractor || "" } : {}),
                ...(row.antennas !== undefined ? { ant: Number(row.antennas) || 0 } : {}),
                ...(isSinglePt ? { pt1: true } : {})
            };
            const safeRow = {
                project_id: projectId,
                code: segCode
            };
            if (hasTotal || hasDone) {
                const tVal = totalKm ?? Math.max(0, Number(existingMeta.tKm) || 0);
                const dVal = doneKm ?? Math.max(0, Number(existingMeta.dKm) || 0);
                safeRow.total_km = Math.max(tVal, dVal);
                safeRow.done_km = dVal;
            }
            if (row.name !== undefined) safeRow.name = row.name;
            if (row.point_a !== undefined) safeRow.point_a = row.point_a;
            if (basePointB !== undefined || Object.keys(mergedMeta).length > 0) {
                safeRow.point_b = packPointBMeta(basePointB || "", mergedMeta);
            }
            if (row.start_date !== undefined) safeRow.start_date = row.start_date || null;
            if (row.end_date !== undefined) safeRow.end_date = row.end_date || null;
            if (row.contractor !== undefined) safeRow.contractor = row.contractor || null;
            if (row.closures !== undefined) safeRow.closures = Number(row.closures) || 0;
            if (row.manholes !== undefined) safeRow.manholes = Number(row.manholes) || 0;
            if (row.status !== undefined) {
                safeRow.status = VALID_DB_STATUSES.includes(row.status) ? row.status : "layihe";
            }
            if (Array.isArray(row.coords)) {
                safeRow.coords = isSinglePt ? [row.coords[0], row.coords[0]] : row.coords;
            }
            let res = await client.from("segments").upsert(safeRow, { onConflict: "project_id,code" });
            if (res.error) {
                // Əgər contractor FK xətası olarsa, contractor sütununu null edib point_b meta-sı (ctr) ilə yaz
                res = await client.from("segments").upsert({ ...safeRow, contractor: null }, { onConflict: "project_id,code" });
                if (res.error) {
                    console.warn("saveSegment error:", res.error);
                }
            }
            scheduleCloudBroadcast();
        },

        async deleteSegment(projectId, code) {
            try {
                const delSet = getDeletedSegmentsSet();
                delSet.add(`${projectId}:${code}`);
                localStorage.setItem(DELETED_SEGMENTS_KEY, JSON.stringify([...delSet]));
            } catch {}
            try { await client.from("segments").delete().eq("project_id", projectId).eq("code", code); } catch {}
            scheduleCloudBroadcast();
        },

        /* Ad dəyişəndə seqmentlərdəki ad bazada FK (on update cascade) ilə yenilənir */
        async saveContractor(name, row) {
            const query = name ? client.from("contractors").update(row).eq("name", name) : client.from("contractors").insert(row);
            unwrap(await query);
        },

        async deleteContractor(name) {
            unwrap(await client.from("contractors").delete().eq("name", name));
        },

        async saveMaterial(id, row) {
            const qtyNum = Number(row.qty_num ?? String(row.quantity || row.issued_qty || row.used_qty || "").replace(/[^\d.,]/g, "").replace(",", ".")) || 0;
            const unit = row.unit || (/km\b/i.test(String(row.quantity || "")) ? "km" : (/əd|eded|pcs/i.test(String(row.quantity || "")) ? "əd" : "m"));
            const displayQty = row.quantity || (qtyNum ? `${qtyNum} ${unit}` : "");
            const packedQty = packPointBMeta(displayQty, {
                flow: row.flow || "out",
                cat: row.category || "",
                sup: row.supplier || "",
                qty: qtyNum,
                unit,
                inv: row.invoice_no || "",
                iq: row.issued_qty || displayQty,
                uq: row.used_qty || displayQty,
                note: row.note || ""
            });
            const dbRow = {
                project: row.project || "🏢 Ümumi Anbar",
                material: row.material || "",
                quantity: packedQty,
                state: row.state || (row.flow === "in" ? "in_stock" : (row.flow === "return" ? "in_stock" : "issued")),
                used_date: row.used_date || new Date().toISOString().slice(0, 10)
            };
            const query = id ? client.from("materials").update(dbRow).eq("id", id) : client.from("materials").insert(dbRow);
            unwrap(await query);
            scheduleCloudBroadcast();
        },

        async deleteMaterial(id) {
            unwrap(await client.from("materials").delete().eq("id", id));
            scheduleCloudBroadcast();
        },

        startLiveSync(onRemoteUpdate) {
            this.stopLiveSync();
            if (!client || typeof onRemoteUpdate !== "function") return;
            let running = false;
            const trigger = () => {
                if (running || Date.now() - localWriteAt < 3500) return;
                running = true;
                Promise.resolve(onRemoteUpdate()).catch(() => {}).finally(() => { running = false; });
            };
            try {
                liveChannel = client.channel("bcg-live-sync")
                    .on("postgres_changes", { event: "*", schema: "public", table: "projects" }, trigger)
                    .on("postgres_changes", { event: "*", schema: "public", table: "segments" }, trigger)
                    .on("postgres_changes", { event: "*", schema: "public", table: "materials" }, trigger)
                    .on("postgres_changes", { event: "*", schema: "public", table: "notes" }, trigger)
                    .on("postgres_changes", { event: "*", schema: "public", table: "share_links" }, trigger)
                    .subscribe();
            } catch {}
            liveSyncTimer = setInterval(async () => {
                if (document.visibilityState !== "visible" || running) return;
                if (Date.now() - localWriteAt < 4000) return;
                try {
                    const v = await pullCloudRegistry(true);
                    if (v?.updatedAt) {
                        if (!lastCloudUpdatedAt) {
                            lastCloudUpdatedAt = v.updatedAt;
                        } else if (v.updatedAt !== lastCloudUpdatedAt) {
                            lastCloudUpdatedAt = v.updatedAt;
                            trigger();
                        }
                    }
                } catch {}
            }, 60000); // Realtime (share_links) ani xəbər verir; bu yalnız ehtiyat yoxlamadır (əvvəl 8 san idi → bazanı boğurdu)
        },

        stopLiveSync() {
            if (liveSyncTimer) { clearInterval(liveSyncTimer); liveSyncTimer = null; }
            if (liveChannel && client) {
                try { client.removeChannel(liveChannel); } catch {}
                liveChannel = null;
            }
        },

        async loadShared(token) {
            return unwrap(await client.rpc("get_shared_view", { link: token })).map(toProject);
        },

        async listShares() {
            return unwrap(await client.from("share_links").select("*").neq("token", CLOUD_SYNC_TOKEN).order("created_at", { ascending: false }));
        },

        syncCloudRegistry,
        pullCloudRegistry,
        registerAdminUserInCloud,
        // v184: işçinin bazaya girişini aç/bağla (Admin paneldən silinəndə bağlanır)
        // v203: admin.html kilidi — bazada (profiles.role) admin olub-olmadığını yoxla
        async isDbAdmin() {
            if (!client) return false;
            try { const { data, error } = await client.rpc("is_admin"); return !error && data === true; } catch { return false; }
        },
        /* v217: Maşın parkı icazəsi bazaya da yazılır (gps-vehicles serverdə bunu yoxlayır). SQL: supabase/security/02_masin_parklari.sql */
        async setStaffFleets(email, fleets) {
            if (!client || !email) return;
            try {
                const { error } = await client.rpc("bcg_set_staff_fleets", { p_email: String(email).trim(), p_fleets: String(fleets || "bcg") });
                if (error) console.warn("bcg_set_staff_fleets:", error.message);
            } catch (e) { console.warn("bcg_set_staff_fleets:", e?.message); }
        },

        async setStaffActive(email, active) {
            if (!configured || !email) return;
            try { await client.rpc("bcg_set_staff_active", { p_email: String(email).trim(), p_active: Boolean(active) }); } catch {}
        },
        // admin.html kilidi üçün: admin rolunda olan istifadəçinin parolunu hash ilə yoxla (açıq parol siyahısı YOXDUR)
        async verifyAdminPassword(email, password) {
            const m = await findAdminPanelUser(email, password);
            if (m && String(m.role || "").toLowerCase() === "admin") return true;
            // Supabase Auth ilə yoxla (yalnız müvəqqəti klient; mövcud sessiyaya toxunmur)
            try {
                if (!configured || !email || !password) return false;
                const tmp = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
                const { data, error } = await tmp.auth.signInWithPassword({ email: String(email).trim(), password });
                if (error || !data?.user) return false;
                // v204: bazada admin (profiles.role) — reyestr boş olsa da tanısın
                try { const r = await tmp.rpc("is_admin"); if (!r.error && r.data === true) return true; } catch {}
                try { await pullCloudRegistry(true); } catch {}
                const reg = getAdminUsersList().find(u => String(u.email || "").trim().toLowerCase() === String(email).trim().toLowerCase());
                // signOut ÇAĞIRILMIR: qlobal signOut adminin bütün cihazlardakı sessiyasını bağlayardı; bu sessiya onsuz da yaddaşa yazılmır
                return String(reg?.role || "").toLowerCase() === "admin";
            } catch { return false; }
        },

        async loadSharedExtras(token) {
            return unwrap(await client.rpc("get_shared_extras", { link: token }));
        },

        async createShare(projectIds, days, drawings, view) {
            const expires = days ? new Date(Date.now() + days * 86400000).toISOString() : null;
            return unwrap(await client.from("share_links").insert({ project_ids: projectIds, expires_at: expires, drawings, view }).select().single());
        },

        async revokeShare(token) {
            unwrap(await client.from("share_links").delete().eq("token", token));
        },

        /* ====================================================================
           SAHƏ & OPTİKÇİ ↔ SUPABASE BAZA KÖRPÜSÜ (field_inventory, optic_faults, field-photos)
           ==================================================================== */
        async uploadFieldPhoto(file, folder = "field") {
            if (!client || !file) return null;
            const ext = (file.name.split(".").pop() || "jpg").replace(/[^a-z0-9]/gi, "").toLowerCase() || "jpg";
            const path = `${folder}/${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;
            const { error } = await client.storage.from("field-photos").upload(path, file, { upsert: true, contentType: file.type || "image/jpeg" });
            if (error) throw error;
            const { data } = client.storage.from("field-photos").getPublicUrl(path);
            return data?.publicUrl || null;
        },

        async fetchFieldInventory(projectId = null) {
            if (!client) return [];
            let q = client.from("field_inventory").select("*").neq("approval_status", "archived").order("created_at", { ascending: true });
            if (projectId) q = q.eq("project_id", String(projectId));
            return unwrap(await q) || [];
        },

        async upsertFieldInventory(rows) {
            if (!client || !Array.isArray(rows) || !rows.length) return [];
            return unwrap(await client.from("field_inventory").upsert(rows, { onConflict: "id" }).select()) || [];
        },

        async updateFieldInventory(id, patch) {
            if (!client || !id) return null;
            return unwrap(await client.from("field_inventory").update(patch).eq("id", id).select().single());
        },

        async deleteFieldInventory(id) {
            if (!client || !id) return;
            unwrap(await client.from("field_inventory").delete().eq("id", id));
        },

        async fetchActiveOpticFaults() {
            if (!client) return [];
            return unwrap(await client.from("optic_faults").select("*").eq("status", "active").order("reported_at", { ascending: false })) || [];
        },

        async fetchAllOpticFaults() {
            if (!client) return [];
            return unwrap(await client.from("optic_faults").select("*").order("reported_at", { ascending: false }).limit(200)) || [];
        },

        async insertOpticFault(payload) {
            if (!client || !payload) return null;
            return unwrap(await client.from("optic_faults").insert(payload).select().single());
        },

        async resolveOpticFault(id, patch) {
            if (!client || !id) return null;
            return unwrap(await client.from("optic_faults").update({ ...patch, status: "resolved", resolved_at: new Date().toISOString() }).eq("id", id).select().single());
        },

        async updateOpticFault(id, patch) {
            if (!client || !id) return null;
            return unwrap(await client.from("optic_faults").update(patch).eq("id", id).select().single());
        },

        async deleteOpticFault(id) {
            if (!client || !id) return;
            unwrap(await client.from("optic_faults").delete().eq("id", id));
        },

        async fetchSiteSurveys() {
            if (!client) return [];
            return unwrap(await client.from("site_surveys").select("*").order("created_at", { ascending: false })) || [];
        },

        async upsertSiteSurvey(payload) {
            if (!client || !payload) return null;
            return unwrap(await client.from("site_surveys").upsert({ ...payload, updated_at: new Date().toISOString() }, { onConflict: "id" }).select().single());
        },

        async deleteSiteSurvey(id) {
            if (!client || !id) return;
            unwrap(await client.from("site_surveys").delete().eq("id", id));
        },

        async savePushSubscription(subPayload) {
            if (!client || !subPayload?.endpoint) return null;
            return unwrap(await client.from("push_subscriptions").upsert({
                ...subPayload,
                updated_at: new Date().toISOString()
            }, { onConflict: "endpoint" }).select().single());
        },

        async deletePushSubscription(endpoint) {
            if (!client || !endpoint) return;
            unwrap(await client.from("push_subscriptions").delete().eq("endpoint", endpoint));
        },

        getClient() {
            return client;
        },

        async fetchAuditLogs(limit = 200) {
            if (!client) return [];
            return unwrap(await client.from("audit_logs").select("*").order("created_at", { ascending: false }).limit(limit)) || [];
        },

        async insertAuditLog(entry) {
            if (!client || !entry?.id) return null;
            return unwrap(await client.from("audit_logs").insert(entry).select().single());
        },

        async fetchFieldTasks() {
            if (!client) return [];
            return unwrap(await client.from("field_tasks").select("*").order("created_at", { ascending: false }).limit(300)) || [];
        },

        async upsertFieldTask(row) {
            if (!client || !row?.id) return null;
            return unwrap(await client.from("field_tasks").upsert(row, { onConflict: "id" }).select().single());
        },

        async updateFieldTask(id, patch) {
            if (!client || !id) return null;
            return unwrap(await client.from("field_tasks").update(patch).eq("id", id).select().single());
        },

        async deleteFieldTask(id) {
            if (!client || !id) return;
            unwrap(await client.from("field_tasks").delete().eq("id", id));
        },

        async fetchWorkPermits() {
            if (!client) return [];
            return unwrap(await client.from("work_permits").select("*").order("created_at", { ascending: false }).limit(300)) || [];
        },

        async upsertWorkPermit(row) {
            if (!client || !row?.id) return null;
            return unwrap(await client.from("work_permits").upsert({
                ...row,
                updated_at: new Date().toISOString()
            }, { onConflict: "id" }).select().single());
        },

        async deleteWorkPermit(id) {
            if (!client || !id) return;
            unwrap(await client.from("work_permits").delete().eq("id", id));
        },

        // 🌍 Mənim Xəritəm (HOME → Baza) — Google Earth tipli kitabxana
        async fetchGisLibrary() {
            if (!client) return [];
            const rows = [];
            for (let from = 0; ; from += 1000) {
                const { data, error } = await client.from("gis_library").select("*").order("sort_order", { ascending: true }).range(from, from + 999);
                if (error) throw error;
                rows.push(...(data || []));
                if (!data || data.length < 1000) break;
            }
            return rows;
        },
        async upsertGisLibrary(rows) {
            if (!client || !Array.isArray(rows) || !rows.length) return;
            for (let i = 0; i < rows.length; i += 500) {
                const { error } = await client.from("gis_library").upsert(rows.slice(i, i + 500), { onConflict: "id" });
                if (error) throw error;
            }
        },
        async deleteGisLibrary(ids) {
            if (!client || !Array.isArray(ids) || !ids.length) return;
            for (let i = 0; i < ids.length; i += 300) {
                const { error } = await client.from("gis_library").delete().in("id", ids.slice(i, i + 300));
                if (error) throw error;
            }
        },

        async triggerWebPush(payload) {
            if (!configured || !payload) return { ok: false, error: "Supabase konfiqurasiya olunmayıb" };
            try {
                // v184: send-push yalnız girişli işçiyə icazə verir → istifadəçinin sessiya tokeni göndərilir
                const pushHeaders = { "Content-Type": "application/json", "apikey": SUPABASE_ANON_KEY };
                try {
                    const sess = await client.auth.getSession();
                    const tok = sess?.data?.session?.access_token;
                    if (tok) pushHeaders.Authorization = `Bearer ${tok}`;
                } catch (_) {}
                const res = await fetch(`${SUPABASE_URL}/functions/v1/send-push`, {
                    method: "POST",
                    headers: pushHeaders,
                    body: JSON.stringify(payload)
                });
                const txt = await res.text();
                let json = null;
                try { json = JSON.parse(txt); } catch (_) {}
                if (!res.ok) {
                    const msg = json?.error || json?.message || `HTTP ${res.status}: ${txt.slice(0, 120)}`;
                    console.warn("send-push xətası:", msg);
                    return { ok: false, error: msg };
                }
                return json || { ok: true };
            } catch (err) {
                console.warn("send-push çağırış xətası:", err);
                return { ok: false, error: err?.message || String(err) };
            }
        }
    };
})();
/* ROL ÖNİZLƏMƏ QORUYUCUSU: admin "👁️ Rol kimi bax" rejimində heç bir yazma əməliyyatı bazaya/Storage-a/Push-a getmir */
(function guardPreviewWrites(target) {
    if (!target) return;
    const WRITE_RE = /^(save|delete|add|create|revoke|upsert|update|insert|resolve|upload|trigger|sync|register)/;
    Object.keys(target).forEach(k => {
        const fn = target[k];
        if (typeof fn !== "function" || !WRITE_RE.test(k)) return;
        target[k] = function (...args) {
            if (typeof window !== "undefined" && window.BCG_RBAC?.isPreview?.()) {
                window.BCG_PREVIEW_BLOCKED?.(k);
                return Promise.reject(new Error("Önizləmə rejimi — dəyişiklik bazaya yazılmadı"));
            }
            return fn.apply(this, args);
        };
    });
})(api);
if (typeof window !== "undefined") window.bcgApi = api;
