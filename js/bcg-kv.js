/* BCG GIS — böyük yaddaş (v208)
   Brauzerin localStorage-i ~5 MB-dır. Sahə qaralamaları / HOME kitabxanası böyüyəndə yazma səssizcə dayanırdı.
   BCG_KV: hər yazı həm IndexedDB-yə (yüzlərlə MB), həm də (sığırsa) localStorage-ə gedir.
   localStorage dolanda həmin açar oradan silinir və "spilled" kimi işarələnir — sonrakı yükləmədə IndexedDB-dən oxunur.
   API sinxrondur (getItem/setItem), IndexedDB-dən yükləmə BCG_KV.ready ilə gözlənilir. */
(function () {
    const DB_NAME = "bcg_kv_v1", OS = "kv", SPILL_KEY = "bcg.kv.spilled.v1";
    const mem = new Map();
    let spilled = {};
    try { spilled = JSON.parse(localStorage.getItem(SPILL_KEY) || "{}") || {}; } catch (_) { spilled = {}; }

    let dbp = null;
    const db = () => dbp || (dbp = new Promise(res => {
        try {
            if (!window.indexedDB) return res(null);
            const r = indexedDB.open(DB_NAME, 1);
            r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(OS)) r.result.createObjectStore(OS); };
            r.onsuccess = () => res(r.result);
            r.onerror = () => res(null);
            r.onblocked = () => res(null);
        } catch (_) { res(null); }
    }));
    const idbGet = async k => {
        const d = await db(); if (!d) return null;
        return new Promise(res => {
            try { const q = d.transaction(OS).objectStore(OS).get(k); q.onsuccess = () => res(q.result ?? null); q.onerror = () => res(null); }
            catch (_) { res(null); }
        });
    };
    const idbPut = async (k, v) => {
        const d = await db(); if (!d) return false;
        return new Promise(res => {
            try {
                const tx = d.transaction(OS, "readwrite");
                if (v === null) tx.objectStore(OS).delete(k); else tx.objectStore(OS).put(v, k);
                tx.oncomplete = () => res(true); tx.onerror = () => res(false); tx.onabort = () => res(false);
            } catch (_) { res(false); }
        });
    };
    function markSpill(k, on) {
        if (on) spilled[k] = Date.now(); else delete spilled[k];
        try { localStorage.setItem(SPILL_KEY, JSON.stringify(spilled)); } catch (_) {}
    }

    // Yalnız localStorage-ə sığmayan açarlar IndexedDB-dən oxunur
    const ready = (async () => {
        for (const k of Object.keys(spilled)) {
            const v = await idbGet(k);
            if (v && typeof v.s === "string") mem.set(k, v.s);
        }
    })();

    // Brauzer yaddaşı təmizləyəndə bu saytın məlumatına toxunmasın (dəstəklənirsə)
    try { navigator.storage?.persist?.().catch(() => {}); } catch (_) {}

    window.BCG_KV = {
        ready,
        isSpilled: k => Boolean(spilled[k]),
        getItem(k) {
            if (mem.has(k)) return mem.get(k);
            try { return localStorage.getItem(k); } catch (_) { return null; }
        },
        setItem(k, s) {
            s = String(s);
            mem.set(k, s);
            idbPut(k, { s, t: Date.now() });
            try {
                localStorage.setItem(k, s);
                if (spilled[k]) markSpill(k, false);
                return "local";
            } catch (_) {
                try { localStorage.removeItem(k); } catch (__) {} // köhnə, yarımçıq nüsxə qalmasın
                if (!spilled[k]) markSpill(k, true);
                return "idb";
            }
        },
        removeItem(k) {
            mem.delete(k);
            try { localStorage.removeItem(k); } catch (_) {}
            idbPut(k, null);
            if (spilled[k]) markSpill(k, false);
        },
        async usage() {
            try { const e = await navigator.storage?.estimate?.(); return e ? { usedMB: +(e.usage / 1048576).toFixed(1), quotaMB: Math.round(e.quota / 1048576) } : null; } catch (_) { return null; }
        }
    };
})();
