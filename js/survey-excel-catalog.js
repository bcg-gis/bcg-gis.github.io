/* ============================================================================
   BCG GIS — NÖQTƏ TƏYİNİ 51 MATERİAL EXCEL KATALOQU
   Mənbə: Nöqtə təyini (nümunə).xlsx (Sheet1 / Sheet2 — 51 unikal sütun)
   ============================================================================ */
(() => {
    "use strict";

    const GROUPS = [
        { id: "fundament", title: "🏗️ Fundament & Kamera Dirəyi" },
        { id: "elektrik",  title: "⚡ Elektrik & SİP" },
        { id: "fo",        title: "🧵 Fiber-Optik, Mufta & Patchpanel" },
        { id: "boru",      title: "🕳️ Boru & KRQ Quyu" },
        { id: "qazinti",   title: "🚜 Qazıntı, Bərpa & Keçidlər" }
    ];

    const ITEMS = [
        // 1) Fundament & Kamera Dirəyi
        { key: "fundament",       label: "Səyyar fundament( 1,20x1,20x0,40 m)", unit: "ədəd", group: "fundament", isMeter: false },
        { key: "karkas_m22",      label: "Karkas 4 ədəd M22 anker ilə birgə", unit: "ədəd", group: "fundament", isMeter: false },
        { key: "kamera_direk",    label: "Kamera dirəyi (Ətək və montaj lövhəsi ilə birgə)", unit: "ədəd", group: "fundament", isMeter: false },
        { key: "kamera_qol",      label: "Kamera dirəyinin qolu", unit: "ədəd", group: "fundament", isMeter: false },
        { key: "xeberdarliq_lov", label: "Xəbərdarlıq lövhəsi", unit: "ədəd", group: "fundament", isMeter: false },
        { key: "direk_65",        label: "Dəmir dirək 100x100 H6,5 m", unit: "ədəd", group: "fundament", isMeter: false },
        { key: "direk_8",         label: "Dəmir dirək 100x100 H8 m", unit: "ədəd", group: "fundament", isMeter: false },
        { key: "direk_65_4mm",    label: "Dəmir dirək 100x100 H6,5 m ( 4mm)", unit: "ədəd", group: "fundament", isMeter: false },
        { key: "demir_lent",      label: "Dəmir lent", unit: "ədəd", group: "fundament", isMeter: false },

        // 2) Elektrik & SİP
        { key: "el_kabel_2x4",    label: "Elektrik kabeli (2x4)", unit: "metr", group: "elektrik", isMeter: true, color: "#facc15" },
        { key: "el_avtomat_16a",  label: "Elektrik avtomatı 16A", unit: "ədəd", group: "elektrik", isMeter: false },
        { key: "el_zajim",        label: "Elektrik zajimi", unit: "ədəd", group: "elektrik", isMeter: false },
        { key: "sip_2x25",        label: "SİP kabel (2x25)", unit: "metr", group: "elektrik", isMeter: true, color: "#fb923c" },
        { key: "sip_asqi",        label: "SİP kabel üçün asqı", unit: "ədəd", group: "elektrik", isMeter: false },
        { key: "sip_sonlama",     label: "SİP kabel üçün sonlama", unit: "ədəd", group: "elektrik", isMeter: false },

        // 3) Fiber-Optik, Mufta & Patchpanel
        { key: "fo48_bron",       label: "Kabel FO-48 (bronlu)", unit: "metr", group: "fo", isMeter: true, color: "#f97316" },
        { key: "fo24_bron",       label: "Kabel FO-24 (bronlu)", unit: "metr", group: "fo", isMeter: true, color: "#22c55e" },
        { key: "fo24_tros",       label: "Kabel FO-24 (troslu)", unit: "metr", group: "fo", isMeter: true, color: "#10b981" },
        { key: "fo12_bron",       label: "Kabel FO-12 (bronlu)", unit: "metr", group: "fo", isMeter: true, color: "#3b82f6" },
        { key: "fo12_tros",       label: "Kabel FO-12 (troslu)", unit: "metr", group: "fo", isMeter: true, color: "#38bdf8" },
        { key: "fo_asqi_qisqac",  label: "FO kabel üçün asqı (qısqac) troslu", unit: "ədəd", group: "fo", isMeter: false },
        { key: "mufta_24",        label: "Mufta FO-24", unit: "ədəd", group: "fo", isMeter: false },
        { key: "mufta_48",        label: "Mufta FO-48", unit: "ədəd", group: "fo", isMeter: false },
        { key: "movcud_mufta",    label: "Mövcud muftanın vurulması", unit: "ədəd", group: "fo", isMeter: false },
        { key: "sonlama_qutu",    label: "Sonlama qutusu plastik (kiçik)", unit: "ədəd", group: "fo", isMeter: false },
        { key: "patch_12",        label: "Patchpanel FO-12", unit: "ədəd", group: "fo", isMeter: false },
        { key: "patch_24",        label: "Patchpanel FO-24", unit: "ədəd", group: "fo", isMeter: false },
        { key: "patch_48",        label: "Patchpanel FO-48", unit: "ədəd", group: "fo", isMeter: false },
        { key: "birka",           label: "Birka kabel üçün", unit: "ədəd", group: "fo", isMeter: false },

        // 4) Boru & KRQ Quyu
        { key: "boru_pe32",       label: "Polietilen boru F32", unit: "metr", group: "boru", isMeter: true, color: "#06b6d4" },
        { key: "boru_pe50",       label: "Polietilen boru F50", unit: "metr", group: "boru", isMeter: true, color: "#0ea5e9" },
        { key: "boru_qofra100",   label: "Qofralı boru F100", unit: "metr", group: "boru", isMeter: true, color: "#8b5cf6" },
        { key: "boru_demir76",    label: "Dəmir boru ∅76 mm", unit: "metr", group: "boru", isMeter: true, color: "#94a3b8" },
        { key: "krq_f500",        label: "KRQ-1 F500 polietilen quyu", unit: "ədəd", group: "boru", isMeter: false },
        { key: "krq_f400",        label: "KRQ-1 F400 polietilen quyu", unit: "ədəd", group: "boru", isMeter: false },
        { key: "qapaq_beton",     label: "Beton quyu qapağı", unit: "ədəd", group: "boru", isMeter: false },
        { key: "qapaq_cuqun60",   label: "Çuqun quyu qapağı DN60", unit: "ədəd", group: "boru", isMeter: false },
        { key: "qapaq_cuqun40",   label: "Çuqun quyu qapağı DN40", unit: "ədəd", group: "boru", isMeter: false },
        { key: "krq_berpa",       label: "KRQ quyularının bərpası", unit: "ədəd", group: "boru", isMeter: false },
        { key: "nisan_direyi",    label: "Nişan ölçü dirəyi", unit: "ədəd", group: "boru", isMeter: false },

        // 5) Qazıntı, Bərpa & Keçidlər
        { key: "qaz_ekskavator",  label: "Xəndəyin ekskavator ilə qazılması", unit: "metr", group: "qazinti", isMeter: true, color: "#d97706", dash: true },
        { key: "qaz_el",          label: "Xəndəyin əl ilə qazılması", unit: "metr", group: "qazinti", isMeter: true, color: "#f59e0b", dash: true },
        { key: "asfalt_kesim",    label: "Asfalt qatın kəsilməsi", unit: "pm", group: "qazinti", isMeter: true, color: "#ef4444", dash: true },
        { key: "uzluk_das",       label: "Üzlük daşların sökülməsi və yenidən bərpa olunması", unit: "pm", group: "qazinti", isMeter: true, color: "#ec4899", dash: true },
        { key: "qazon",           label: "Qazon örtüyün kəsilməsi və yenidən bərpa olunması", unit: "metr", group: "qazinti", isMeter: true, color: "#84cc16", dash: true },
        { key: "qaya_skala",      label: "Torpağın qaya qatının qazılması (Skala)", unit: "metr", group: "qazinti", isMeter: true, color: "#a855f7", dash: true },
        { key: "kanal_demir",     label: "Kanal üzərində dəmir boruların quraşdırılması", unit: "metr", group: "qazinti", isMeter: true, color: "#cbd5e1", dash: false },
        { key: "korpu_kecid",     label: "Körpü boyunca üfüqi üsulla keçid,kanalın quraşdırılması", unit: "metr", group: "qazinti", isMeter: true, color: "#14b8a6", dash: true },
        { key: "demiryol_kecid",  label: "Dəmiryol altı üfüqi üsulla keçid,kanalın quraşdırılması", unit: "metr", group: "qazinti", isMeter: true, color: "#e11d48", dash: true },
        { key: "gizli_kecid",     label: "Gizli keçid (asfalt qatı zədələmədən xüsusi avadanlıqla yeraltı keçid)", unit: "metr", group: "qazinti", isMeter: true, color: "#c084fc", dash: true },
        { key: "divar_desik",     label: "Divarda deşiklərin perferatorla açılması ∅ 50 mm", unit: "ədəd", group: "qazinti", isMeter: false }
    ];

    const BY_KEY = new Map(ITEMS.map(it => [it.key, it]));
    const METER_ITEMS = ITEMS.filter(it => it.isMeter);

    const SMAT_SEP = " ||SMAT|| ";
    function packNoteWithMaterials(noteText, matsObj) {
        const clean = String(noteText || "").split(SMAT_SEP)[0].trim();
        const filtered = {};
        if (matsObj && typeof matsObj === "object") {
            for (const [k, v] of Object.entries(matsObj)) {
                const n = Number(v);
                if (Number.isFinite(n) && n > 0) filtered[k] = Math.round(n * 100) / 100;
            }
        }
        return Object.keys(filtered).length ? `${clean}${SMAT_SEP}${JSON.stringify(filtered)}` : clean;
    }

    function unpackNoteMaterials(rawNote) {
        const s = String(rawNote || "");
        const idx = s.indexOf(SMAT_SEP);
        if (idx === -1) return { text: s, materials: {} };
        const text = s.slice(0, idx).trim();
        try {
            const parsed = JSON.parse(s.slice(idx + SMAT_SEP.length));
            return { text, materials: (parsed && typeof parsed === "object") ? parsed : {} };
        } catch (_) {
            return { text, materials: {} };
        }
    }

    function computeAutoMaterials(items, lineMetersFn) {
        const out = {};
        const add = (k, v) => {
            if (!k || !Number.isFinite(v) || v <= 0) return;
            out[k] = Math.round(((out[k] || 0) + v) * 100) / 100;
        };
        (Array.isArray(items) ? items : []).forEach(it => {
            if (!it) return;
            if (it.type === "line" && Array.isArray(it.coords) && it.coords.length >= 2) {
                const m = Math.round(lineMetersFn(it.coords));
                if (Array.isArray(it.excelKeys) && it.excelKeys.length) {
                    it.excelKeys.forEach(k => add(k, m));
                } else {
                    const ot = String(it.objType || "");
                    if (ot === "cable48") add("fo48_bron", m);
                    else if (ot === "cable24") add("fo24_tros", m);
                    else if (ot === "cable12") add("fo12_tros", m);
                    else if (ot === "electric") add("el_kabel_2x4", m);
                    else if (ot === "trench") add("qaz_el", m);
                    else if (ot === "hdd") add("gizli_kecid", m);
                }
            } else if (it.type === "point") {
                const ot = String(it.objType || "");
                const isOther = it.owner === "other";
                if (ot === "pole6" && !isOther) add("direk_65", 1);
                else if (ot === "pole8" && !isOther) add("direk_8", 1);
                else if (ot === "well" && !isOther) add("krq_f500", 1);
                else if (ot === "mufta24") add(isOther ? "movcud_mufta" : "mufta_24", 1);
                else if (ot === "mufta48") add(isOther ? "movcud_mufta" : "mufta_48", 1);
                else if (ot === "mufta12" && isOther) add("movcud_mufta", 1);
            }
        });
        return out;
    }

    window.BCG_SURVEY_CATALOG = {
        GROUPS,
        ITEMS,
        METER_ITEMS,
        BY_KEY,
        packNoteWithMaterials,
        unpackNoteMaterials,
        computeAutoMaterials
    };
})();
