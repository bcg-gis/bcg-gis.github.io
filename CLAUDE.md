# CLAUDE.md — BCG Fiber-Optik GIS Layihə Yaddaşı & Qaydaları

> **DİQQƏT (AI Agent / Claude Code üçün):** Bu fayl layihənin rəsmi əməliyyat yaddaşıdır. Əlavə olaraq bütün texniki sxem, fayl xəritəsi, SQL strukturu, Edge Function protokolları və daxili məlumat formatları **[docs/SYSTEM_BLUEPRINT.md](docs/SYSTEM_BLUEPRINT.md)** faylında yazılıb — işə başlamazdan əvvəl onu da nəzərdən keçirin. Mövcud işləyən sistemi sıfırlamayın və icazəsiz strukturu dəyişməyin.

## 1. İstifadəçi & Ünsiyyət Qaydası
- **Layihə sahibi:** **Turan bəy**.
- **Dil:** Həmişə **Azərbaycan dilində**, konkret, praktik və qısa cavab verin; dəyişdiyiniz faylları link/yol ilə göstərin.
- **Keş & Deploy Qaydası:** Hər JS/CSS dəyişikliyindən sonra:
  1. [index.html](index.html)-də müvafiq `?v=YYYYMMDDx` query-sini yeniləyin.
  2. [sw.js](sw.js)-də `CACHE_NAME` versiyasını (`bcg-gis-pwa-vXXX`) 1 vahid artırın.
  3. İstifadəçi canlıya atmaq üçün `Sayti-Yenile-GitHub.cmd` faylını işə salır (`git push origin main` → GitHub Pages).
- **Təhlükəsizlik:** Parolları, `SUPABASE_SERVICE_ROLE_KEY`, `VAPID_PRIVATE_KEY` və `GPS_AZ_LOGIN` / `GPS_AZ_PASSWORD` dəyərlərini heç vaxt koda/sənədə yazmayın (yalnız Supabase Secrets-də saxlanır).

---

## 2. QIZIL QAYDALAR (Heç vaxt pozmayın!)
1. **UI Üst-Üstə Düşmə Qadağası:** Heç bir panel, alt-panel, düymə, tab və ya modal başqa bir UI elementinin üstünə düşməməlidir. Nöqtə/Xətt seçiciləri xəritəni örtməmək üçün kənarda açılır: **Sahə mühəndisi (planşet/kompüter, ≥861px) — SOL panel yerində** (sol panelin enində, tam hündürlük, v162); telefonda aşağı yarım panel.
2. **PMO Status Mənbəyi:** Status layihələrində status yalnız Google Sheets **A sütunundan** oxunur (`Bitmiş`, `İcrada`, `Layihə`, `Təhvil`).
3. **Azərbaycan Sərhəd Kilidi ([js/az-border.js](js/az-border.js) + [rm_F.json](rm_F.json)):**
   - Sərhəddən kənarda olan heç bir nöqtə, xətt, poliqon, mufta, qəza, təmir-bərpa, icazə və ya nöqtə təyini **xəritədə göstərilməməli** (`isPointInsideAzDisplay`), nə də **yaddaşa/bazaya yazılmamalıdır** (`assertInsideAzerbaijan`). Sürüşdürmə (`endDrag`) zamanı da bloklanıb əvvəlki koordinata qaytarılır.
4. **4 Rejimin Tam İzolyasiyası:** `Status`, `Sahə` (İcra + Nöqtə Təyini), `Optikçi`, `HOME` bir-birinə qarışmamalıdır.
5. **Rəng ahəngi:** 🎨 tema palitrası (5 tema) **yalnız Status** rejimində; HOME / Sahə / Optikçi həmişə tünd Impeccable. ☀️ Günəş rejimi **yalnız Sahə + Optikçi** üçündür (HOME-da yoxdur) və yuxarı zolağı da ağ edir.
6. **Dizayn Standartı ([DESIGN.md](DESIGN.md)):** *Impeccable Enterprise GIS* — təmiz Obsidian tonları, `tabular-nums`, sol `3px` status zolaqlı kartlar, **Günəş rejimi (`body.saha-sun-mode`)** tam dəstəyi. Xəritə üstündəki panellərə ağır `backdrop-filter: blur()` qoymayın (WebGL xəritəni dondurur!).

---

## 3. RBAC: 5 İstifadəçi Rolu & User Verilməsi
Rəsmi rollar ([js/app.js](js/app.js) `window.BCG_RBAC` + [index.html](index.html) `#newUserPerm`):

| Rol | Admin Dropdown | Kimə verilir & Nə görür |
|---|---|---|
| `admin` | **👑 GIS Admin** | **Turan Bağırov** / Rəhbərlik: `Status` + `HOME` (tam nəzarət, Baza redaktə/silmə, Təsdiq, User paneli, Maşınlar GPS, KMZ). |
| `pmo` | **📊 PMO Excel** | PMO operatoru: `Status` (Google Sheets yazmaq/redaktə/geri almaq) + `HOME` (baxış + `🚗 Maşınlar GPS`). |
| `field` | **👷 Sahə Mühəndisi** | Sahə mühəndisləri: Yalnız `Sahə` (`1) İcra` + `2) Nöqtə Təyini`) + `HOME → Nöqtə Təyini (Baxış)`. Öz yaratdıqlarını təsdiqə (`map_ok`) qədər düzəldə bilir. |
| `optic` | **🔧 Optikçi** | Optikçilər: Yalnız `Sahə` daxilində **Optikçi sol-qovluq rejimi** (RM filtri aktiv). Gözləyən muftanı vurur (`Hazırdır`), svarka sxemi yazır, `🔴 Qəza bildir` göndərir (max 2 redaktə limiti). |
| `survey` | **📍 Nöqtə Təyini** | Regional rəhbərlər (və ayrıca şəxslər): yalnız `Sahə → 2) Nöqtə Təyini` (İcra, Status, HOME, optikçi bağlı). Daxildə `field` kimi işləyir, `BCG_RBAC.isSurveyOnly()` = true. |
| `view` | **👁️ Yalnız Baxış** | Müşahidəçilər: `Status` + `HOME` (yalnız oxuma). |

---

## 4. Rəsmi Optikçi Heyəti & RM (Regional Mərkəz) Bölgüsü
> [rm_F.json](rm_F.json) faylında tarixən `Aran RM` yazılan poliqon sistemdə avtomatik **`Cənub RM`** kimi tanınır ([js/az-border.js](js/az-border.js)). İstifadəçi yaradanda **Ad və Soyad** və ya **email** hissəsində aşağıdakı adın olması kifayətdir (`BCG_OPTIC_RM.getUserRmLabel`):

| Ad / Soyad | Rol | Təyin olunmuş RM | Görünüş |
|---|---|---|---|
| **Rəhim Ağamirzəyev** | `optic` | **🌐 Ümumi** (`null`) | Bütün Azərbaycan RM-ləri |
| **Elizamin Həbillahov** | `optic` | **🌐 Ümumi** (`null`) | Bütün Azərbaycan RM-ləri |
| **Elmir Bayramov** | `optic` | **📍 Bakı RM1, Bakı RM2** | Yalnız Bakı RM1 & Bakı RM2 |
| **Teymur Hüseynov** | `optic` | **📍 Bakı RM1, Bakı RM2** | Yalnız Bakı RM1 & Bakı RM2 |
| **Şakir Muxtarov** | `optic` | **📍 Qərb RM** | Yalnız Qərb RM |
| **Turan Məmmədov** | `optic` | **📍 Şimal Qərb RM** | Yalnız Şimal Qərb RM |
| **Emil Bağırov** | `optic` | **📍 Şimal RM** | Yalnız Şimal RM |
| **İsmayıl Ağamalıyev** | `optic` | **📍 Cənub RM** | Yalnız Cənub RM |
| **Nicat** | `optic` | **📍 Qarabağ RM** | Yalnız Qarabağ RM |
| **Xəyyam** | `optic` | **📍 Qarabağ RM** | Yalnız Qarabağ RM |

---

## 5. Hər Rejimin Dəqiq Qaydaları (Qırılmamalı olan davranışlar!)

### A) Status Rejimi ([js/app.js](js/app.js) + [js/tools.js](js/tools.js))
- **4 Fiber Qovluğu (`#sideCatTabs`):** `🏢 BCG`, `🚦 NİİM` (işıqfor/kontroller), `🌐 Azərconnect` (xətlər), `🗂️ Digər` (köməkçi, qeyri-admin import bura düşür). `1x klik` aktiv/deaktiv, `2x klik` hamısını söndürür; **Fiber Qövs Çarxı** (`#rollerModeBtn`) və 5 status filtri (`bitmis` `#22C55E`, `icrada` `#F59E0B`, `tehvil` `#3B82F6`, `layihe` `#EF4444`, `lif_goturulen` `#94A3B8`).
- **PMO Google Sheets Canlı Sinxronizasiya & 2x Klik Parçalanma:** Status yalnız **A sütunundan** oxunur; rayon nöqtəsinə **2x klik** (`Parçala`/`Birləşdir`) TŞ alt-nöqtələrini öz koordinatına açır (`15.3 Təmir-Bərpa` RM-i rayonlara paylayır). `pmo` və `admin` üçün 25 addımlıq `Ctrl+Z` Undo + Apps Script geri yazma (`pmoWebhookUrl`) + Canlı Bildiriş zəngi (`#pmoNotifModal`: 100% bitənlər, yeni layihələr, standart xətaları). `pmoLiveTimer` `optic` rolunda **işləmir** (donmaya qarşı).
- **Altlıqlar & Alətlər:** **Google Hybrid (`lyrs=y&hl=az`, Adlar ON)**, **Google Satellite (`lyrs=s`, Adlar OFF)**, Google Street (`lyrs=m`), ESRI Dark — **maxZoom `21–23`** (ESRI transport/places Peyk üstünə vurulmur!). `💡 Fokus işıqlandırma`, Google Earth siçan jestləri (sağ düymə zoom, orta düymə 3D tilt), **Ölçmə/Çəkmə (`js/tools.js`)** (`Alt`/`Shift`/`F8` snap), **Alt Cədvəl (`#drawer`)**, **KMZ/KML/GeoJSON İmport**, **PDF/KMZ İxrac**, **Paylaşım Linkləri**, **5 Tema (`light/dark/ocean/forest/graphite`)** və **AZ/EN/RU**.

### B) Sahə — 1) İcra & 2) Nöqtə Təyini ([js/saha-unified.js](js/saha-unified.js))
- **Alt panel:** Koordinat (kopyalama + konuma get) **solda**, `Cancel` / `−` / `+` / `OK` **sağda**.
- **Sağ kənar 1-klik seçici (`dock-right`):**
  - `+` basıb **Nöqtə** seçəndə yalnız **sağda** panel açılır; nöqtə növünə **1 klik** edən kimi birbaşa OK kimi xəritəyə düşür və pəncərə bağlanır.
  - **Xətti** `+` ilə çəkib **OK** basanda **sağda** xətt seçicisi açılır; növə **1 klik** edən kimi yaddaşa düşüb bağlanır (Nöqtə Təyinində `☑ Çoxlu seçim` ilə birdən çox material seçmək olur).
- **Görünmə qaydası:** Yeni nöqtə/xətt əlavə olunanda qovluq avtomatik `visible=true` olur. Sönülü qovluqlarda artıq mavi PMO hədəf nöqtələri görünmür (yalnız konkret `activeSubId` seçiləndə 1 yaşıl hədəf görünür).
- **`📁+` Yeni Qovluq & Çox Mühəndis:** Mühəndis istənilən vaxt yeni qovluq yarada bilir; eyni layihədə işləyən müxtəlif mühəndislər göndərəndə bazada eyni layihə adı altında toplanır.
- **Nöqtə Təyini 51-material kataloqu ([js/survey-excel-catalog.js](js/survey-excel-catalog.js)):** 5 qrup (`fundament`, `elektrik`, `fo`, `boru`, `qazinti`), `−`/`+` stepper düymələri, `||SMAT||` packing, `Optik/Elektrik mənbə` sahələri çıxarılıb, Excel `Sheet2` CSV + KMZ ixracı var.

### C) Optikçi Rejimi ([js/saha-unified.js](js/saha-unified.js))
- **HOME tipli ÜST TAB ZOLAĞI (`#opticTopBar`, 2026-12-04 Turan bəyin qərarı ilə — əvvəlki "sol qovluq, üst bar yoxdur" qaydasını əvəz edir):** Bölmələr yuxarıda tab kimidir; **aktiv tab = xəritədə görünür + altdakı siyahı panelində (`#sahaSide`, drawer) açılır**, eyni anda 2–3 tab seçmək olar (`store.opticVis`):
  - `☰` (siyahı paneli) | `📍 RM nişanı` | `Tapşırıq` | `Təmir-Bərpa` | `FO Çəkildi` | `Aktiv Qəza` | `İcrada mufta` (`Layihə → FO-12/24/48`) | `İcra olunan` | `Arxiv` (default sönülü) | `🔍` `☀️` `🔔` `🔄`.
  - Sağda xəritə düymələri üçün 58px boş qalır; dar ekranda zolaq üfüqi sürüşür.
- **Redaktə limitləri (hər mufta üçün AYRI-AYRI):** optikçi **2 yer dəyişmə** (xəritədə sürüşdürmə, `moveCount`) + **2 məlumat düzəlişi** (ad/növ/svarka, `editCount`). Saylar mufta qeydinin meta-sında (`||MFT||`) bazaya yazılır — cihaz dəyişəndə sıfırlanmır; yalnız həqiqətən yer dəyişəndə sayılır. Öz muftası = yaradan / yerini qoyan / vuran optikçi. Admin limitsizdir. Kiçik pəncərədə "📍 Yerini dəyiş (qalan N/2)".
- **🧵 Vizual svarka sxemi** (`mountSpliceEditor`): yeni mufta, "Hazırdır" və redaktə pəncərələrində; FO-12/24/48 lif şəbəkəsi, TIA-598 rəngləri, 12-lik modullar. Format: `meta.splices = [{ range, target, state }]`.
- **Mufta kiçik pəncərəsi** (`showMuftaPopup`): istənilən rol xəritədə muftaya klik edəndə — status, marka, qidalanan nöqtələr, svarka (hara nə gedir), "Ətraflı" düyməsi.
- **2 Mərhələli Qəza:** `🔴 Qəza` → sahə FO çəkəndə `🟠 FO çəkildi` → optikçi muftanı vuranda `🟢 Hazırdır` (+ avtomatik `✅ İcra olunan muftalar`-a düşür + HOME-da `ahGreenBlink` yaşıl bildiriş).

### D) HOME (Ofis / Admin)
- **Üst tablar (eyni anda 2–3-ü seçilə bilir):** `Baza` (əvvəl *İnventar*), `Təsdiq`, `Qəza / Gündəlik`, `Nöqtə Təyini`, + sol paneldən ayrı müstəqil pəncərə düymələri: `Tapşırıq`, `İcazə`, `Təmir-Bərpa` (üçü də açanda əvvəl siyahı, altda `+` düyməsi), `🚗 Maşınlar` (`admin`/`pmo`), `🔍` (`Ctrl+K`), `☀️`, `🔔`, `🔄`.
- **Baza = Google Earth tipli 2 bölmə** ([js/gis-library.js](js/gis-library.js), HOME açıq rəngdədir):
  - **🌍 Mənim Xəritəm** (daimi, Supabase `gis_library` — [docs/gis-library.sql](docs/gis-library.sql); oxu hamı, yazı admin). İçində **"Ərazidən gələnlər"** sistem qovluğu: təsdiqli sahə layihələri, İcrada/İcra olunan muftalar, FO xətlər **CANLI qovluq** kimi (`style.link`, obyektlər `window.BCG_SAHA_BRIDGE` ilə field_inventory-dən oxunur). Yeni təsdiqlənən layihə avtomatik bura düşür. Canlı qovluğu istənilən qovluğa sürüşdürmək, adını dəyişmək (sahə layihəsinin adı da dəyişir), "Xəritədə redaktə et", silmək (sahə bazasından da) olar; Kopyala → redaktə oluna bilən adi surət.
  - **🕒 Müvəqqəti Yerlər** (yalnız bu brauzer, bazaya getmir): KMZ/KML idxal bura düşür; lazım olanı Mənim Xəritəmə sürüşdür / "Mənim Xəritəmə köçür".
  - Sağ klik / uzun basma menyusu, Ctrl+C/X/V · Del · F2, dartıb at, KMZ ixrac (canlı qovluqlar da). Köhnə "Ümumi Baza" və "Ərazidən gələn layihələr" bölmələri YOXDUR. Sərhəddən kənar obyektlər atılır.
  - **v142:** Baza açıq olanda sol pəncərə bağlanmır (`collapseHomeDrawer`, mobil istisna). Canlı qovluqda obyektlər alt qovluqlara bölünür: (TŞ) → növ (`Dirək 6 m`) → obyektlər; boz qovluqlar, böyük ▶/▼, nazik qırıq ağac xətləri. "FO xətlər" canlı qovluğu silindi. Sahə obyektinə sağ klik → Xüsusiyyətlər (uzunluq/sahə/koordinat, ad, fərdi rəng `meta.color` qeyddə `||MFT||` ilə, qeyd), Adını dəyiş, Xəritədə redaktə, Sil. Mufta `tsh_no`-ya `fedPoints` yazılmır (yeni "nöqtə" yaranmasın); mufta popup-ında `📍 Nöqtə` + `Svarka sxemi əlavə et` (optikçi mövcud muftaya da, 2 düzəliş limiti).
  - **v144:** Bütün muftalar 1 canlı qovluqda (`Muftalar` → İcrada olan / İcra olunan → növ). Sol panel 268px, tab zolağının altından başlayır (`--ah-top-bottom`), tablar 1 sətir (dar ekranda yalnız ikon), üst app-bar HOME-da tünd (#243142). SVG qovluq ikonu. **Çəkmə alət zolağı** (Nişan / Xətt / Poliqon / Xətkeş) + **həndəsə redaktəsi** (təpəni dart, ara nöqtədən yeni təpə, sağ klik — sil, Ctrl+Z) — HUD xəritənin yuxarı-ortasında; çəkmə zamanı digər klik-handlerlər `BCG_GIS_LIB.isBusy()` ilə bloklanır. **Axtarış:** koordinat, öz obyektlər, yerlər (OSM Nominatim, `countrycodes=az`, 650ms debounce) → qırmızı nişan → "Yerlərimə əlavə et". Qovluq menyusunda "Burada çək" və "A–Z sırala".
  - **v145:** Xətkeş Baza-dan çıxarıldı → HOME-da Status-un ölçmə qrupu (`#toolDock` measure) göstərilir. Axtarış qutusu yenidən yaradılmır (`#glHead` bir dəfə, `#glBody` yenilənir). Nişan/Xətt/Poliqon → xəritənin sol kənarında `#glMapTools`; Nişan: sarı sürüşdürülən pin + HUD-da ad + OK → seçilmiş qovluğa. İdxal/İxrac/Yeni qovluq bölmə başlığında kiçik ikonlar. Qovluğa 1 klik = aç/bağla. "Muftalar" (sys qovluq) → canlı "İcrada olan muftalar" + "Bitmiş muftalar". Canlı qovluqda yaşıl dairə. Xəritədə obyektə klik → qovluq açılır və yanıb-sönür (`revealField`, `revealInTree(id,true)`). Sahə obyektlərinin (bitmiş mufta da) yeri/təpələri HOME-da `startEditField` ilə dəyişir (`bridge.updateItem({coords})`). HOME üst zolaq: 3 xətt və BCG gizli, alətlər ⋮ menyuda, ad + rol çipi (`#ahUserChip`). Digər HOME pəncərələri `treeifyHomeBody()` ilə eyni ağac görünüşündə.
  - **v146:** HOME üst zolaq: loqo + ad görünür, köməkçi alətlər loqoya klikdə açılır/bağlanır (`bindBrandMenu`), ⋮ yoxdur. Xəritə alətləri SAĞ-yuxarıda, yalnız ikon (Nişan/Xətt/Poliqon + müstəqil HOME Xətkeşi — Status-a düşmür, Status `#toolDock` HOME-da gizli). Nişan əlavə edərkən HUD-da Google Earth ikon cədvəli (`ICON_CATALOG`: sancaqlar, A–Z/1–10, rəngli fiqurlu nişanlar, simvollar). Aktiv qəza varsa "Qəza / Gündəlik" tabı qırmızı yanıb-sönür (`ah-alarm`); canlı qovluq dairəsi yanıb-sönür. Sol panel `position:fixed` olduğu üçün görünmə `getComputedStyle` ilə yoxlanır (offsetParent deyil).
  - **v147:** Xəritədə obyektə klik → yalnız aid olduğu layihə qovluğu yanıb-sönür (alt qovluqlar açılmır). Nişan/Xətt/Poliqon sağdakı köməkçi alət sütununda (`#glToolGroup` → `.toolbar-main`). HOME xətkeşi = Status-un ölçmə aləti, amma ayrı yaddaş (`tools.setScope("home")`). Status-da sağ-aşağı "+" (`#mapMarkerDock`) ləğv edildi. İkon ölçüsü rəqəmlə (standart 1), yeni nişan standart ağ. Xətt/poliqon adı xəttin ortasında (`gl-llbl`). Redaktədə **+ / − təpə** rejimləri. Qəza kartları kompakt (ad bir sətir). Sağdakı 🔍/🔔/🔄 kvadrat qrup.
  - **v148:** HOME-un öz **peşəkar Xətkeşi** (`gis-library` → `rulerStart/rulerStop`, `#glRulerPanel`): 4 rejim (Düz xətt+azimut / Marşrut / Sahə / Dairə), canlı lastik xətt + kursor etiketi, hər seqmentin ortasında aralıq məsafə, son nöqtədə "Ümumi", snap (saha-/gl- nöqtələrinə), təpə sürüşdürmə, m/km, Geri al (Backspace/sağ klik), Təmizlə, Kopyala, Esc/X bağla; rəng palitrası (7 + picker), qalınlıq 2/3.5/5, bütöv/qırıq, dolğu 0–40% — `bcg.glruler.style.v1`-də yadda qalır. Xətkeş aktivkən popup-lar açılmır (`isBusy`). Status ölçmə aləti HOME-da yenə gizli. HOME mətn/ikonları kiçildildi (GE ölçüsü). 🔍 düyməsi HOME-da yoxdur. **Tapşırıq** və **İcazə** sol paneldə (`data-ahtab="tasks"/"permits"`, başlıqda ＋), xəritədə nöqtəyə klik də paneli açır.
  - **v149:** İstifadəçi istəyi ilə HOME xətkeşi yenə **Status-un ölçmə/çəkmə aləti** (`#toolDock` + `.tool-area`, `tools.setScope("home")` — Status-a düşmür); gis-library xətkeş düyməsi götürüldü. **Rejim düymələri (Status/Sahə/HOME) sol sütundan yuxarı zolağa, loqonun yanına köçürülüb** (`body.rail-in-bar`, ≥861px; yalnız ikon) — sol 56px sütun yoxdur, `.admin-home-top/.saha-side` `left:0`. HOME sol paneli küncə yapışıq, 244px.
  - **v150:** XƏTA: HOME-da xətkeş xətti görünmürdü — `applyModeLayerVisibility` `draw-*` qatlarını HOME-da gizlədirdi; indi Status və HOME-da görünür. HOME tabları: **Baza** solda əsas düymə, qalanları sağda köməkçi (şəffaf). Xüsusiyyətlər pəncərəsi Google Earth kimi: Ad + tablar (Təsvir / Stil, Rəng / Ölçü); Rəng = ağ kvadrat qutu → klikdə 42 rəngli cədvəl + "Digər rəng"; Qalınlıq və Şəffaflıq rəqəmlə (`style.opacity`, poliqonda `fillColor`). Yeni xətt/poliqon standart ağ, qalınlıq 2. Çəkəndə və seçiləndə təpələr kiçik qırmızı nöqtələr (`gl-selv`).
  - **v151:** HOME üst zolaqda rejim düymələri loqonun dərhal yanında (mərkəzdə deyil). Köməkçi tablar Baza-nın yanında ayrı qrupda (ayırıcı xətt), ağ fon + çərçivə, aktiv = tünd mavi. Təpələr xəritədə yalnız REDAKTƏ zamanı (seçiləndə yox). Çəkmə zamanı kursorda "+" nişangah (`#glCross`, `body.gl-drawing`). İkonlar 2× (128px, `pixelRatio:4`) — kəskin; Google Earth tipli sarı sancaq (rəng ağ = təbii sarı).
  - **v152:** HOME tabları Google Maps "chip" üslubunda (dəyirmi, ağ, kölgəli, ikon + ad; aktiv = #d3e3fd). Üst zolağın sağında 9 nöqtəli alətlər düyməsi (`#ahAppsBtn` → `#topActions` menyusu) + istifadəçi (ad, rol, avatar).
  - **v153:** Sancaq ikonu DOLU və iri (qalın gövdə, iri baş, aydın kontur). Nişan əlavə et paneli Google Earth kimi: Ad + ikon düyməsi, En/Uzunluq xanaları (yazılanda nişan ora köçür), sarı seçim çərçivəsi. **Bütün pəncərələr** (`.gl-dlg`, `.saha-modal-card`) başlıqdan tutub sürüşdürülür və 4 kənar + 4 küncdən ölçüsü dəyişir (`windowEnhancer` — gis-library); `openModal` hər açılışda ölçü/yer sıfırlanır.
  - **v154:** Baza tabı solda sabit (mavi, chip deyil); köməkçi chip-lər kiçik və sağda. Loqo menyu açmır (alətlər yalnız sağdakı 9 nöqtədə). Sancaq (pushpin) ləğv edildi → standart **nişan = Google Maps tipli dolu damcı** (ağ = qırmızı #ea4335); köhnə pushpin-lər avtomatik nişana çevrilir. Nişan əlavə et panelində Təsvir + Stil (rəng qutusu, ölçü, şəffaflıq).
  - **Səhər hava xəbərdarlığı:** Edge Function `weather-alert` (Open-Meteo, 08–19 arası külək/ildırım/yağış/qar/isti/duman → "QADAĞANDIR" siyahısı ilə push; hava sabitdirsə göndərmir), `_shared/webpush.ts`, `docs/weather-alert.sql` (lat/lng sütunları + pg_cron 07:30 Bakı). Qoruma: `WEATHER_CRON_SECRET` (`x-cron-secret`). Sahə mühəndisi də push abunəsi edə bilir; abunədə telefonun yeri (lat/lng) yazılır.
  - **v155:** Geniş ekranda (>860px) köməkçi alətlər (Təsdiq, Qəza, Nöqtə Təyini, Tapşırıq, İcazə, Təmir-Bərpa, Maşınlar, 🔔, 🔄) yuxarı zolağa — loqo sətrinə daşınır (`placeHomeTools` → `#ahBarTools`), rəngli ikonlar, aktiv tab öz rəngi ilə dolu. `#ahTabs .ah-tab[data-ahtab]` seçiciləri `.ah-tab[data-ahtab]` oldu. ☰ + Baza sol panelin başlığıdır (244px, bitişik). Sol panel bütöv ağ; Google Earth tipli "▼ Axtarış" / "▼ Yerlər" bölmə başlıqları (`bcg.gislib.secs.v1`). Xəritədə obyektə klik → heç nə açılmadan ağacda görünən ən dərin yer yanıb-sönür (açıq sonuncu alt qovluq / obyektin özü; alt qovluq bağlıdırsa — qovluğun özü) — `showDeepest`. Hava xəbərdarlığı **10:00 və 13:00** (Bakı): 13:00-da yalnız YENİ risk varsa (`wx_sig`, `wx_date`); Sahə/Optikçinin yeri sayt açıq olduqca 30 dəq-dən bir yenilənir.
- **Təsdiq:** Təsdiqləmədən əvvəl **📍 Xəritədə Bax** və ya konkret **📍 Nöqtəyə** klikləyib xəritədə baxmaq olur.
- **Təmir-Bərpa:** Qəzadan ayrı rənglərlə (`🧵 Optik` = bənövşəyi `#a855f7`, `⚡ Enerji` = çəhrayı `#ec4899`) xəritədə göstərilir; **İcazə (`🚧`)** və **Tapşırıq (`📋`)** nöqtələri də xəritədə görünür.

---

## 6. Performans, Donmaya Qarşı Tədbirlər & İnteqrasiyalar
- `ensureMapLayers()` qatlar yarandıqdan sonra peyk şəkillərinin yüklənməsini gözləmir (əks halda yeni nöqtələr görünməyə bilərdi!).
- `ensureLabelImg()` eyni mətnlər üçün GPU teksturasını paylaşır; `applyModeLayerVisibility()` yalnız dəyişən qatları yeniləyir; `az-border.js` `rmCache` işlədir.
- `saveStore()` 250ms debounce + `pagehide`/`beforeunload` flush istifadə edir.
- `pullSupabaseFieldData()` signature fərqi yoxdursa DOM-u yeniləmir və `draggingVert` / `editingSurveyId` / `editingInventoryProjId` zamanı sürüşdürülən obyekti geri qaytarmır.
- **Edge Functions ([supabase/functions](supabase/functions)):** `gps-vehicles` (`baku.gps.az` API v3 `{ vehiclesIds }`) və `send-push` (Web Push RFC 8291/8292) — **Verify JWT = OFF**.
- **Tam texniki detallar:** Bax [docs/SYSTEM_BLUEPRINT.md](docs/SYSTEM_BLUEPRINT.md).

---

## 7. ⏳ GÖZLƏYƏN İŞLƏR (Turan bəyin qərarı ilə dayandırılıb — 2026-12-04)
- **RLS sərtləşdirməsi ([docs/security-hardening.sql](docs/security-hardening.sql) ADDIM 2) HƏLƏ İŞƏ SALINMAYIB.** Səbəb: reyestrdəki 4 istifadəçinin (`elmir@`, `salam@`, `Seadet@`, `Turan@bcg.az`) Supabase Auth hesabı yoxdur — onlar anonim (lokal ehtiyat) girişlə işləyir. ADDIM 2 indi işə salınsa, dördü də bazaya çıxışı itirər.
  - Lazım olan: Supabase → Authentication → Users → **Add user** (yeni parol + ✅ Auto Confirm) → Admin Panelində eyni yeni parolla yenidən saxla → ADDIM 0 hamısı `true` → ADDIM 2.
  - Auth-da reyestrdə olmayan `user@bcg.az` hesabı var — yoxlanmalı/silinməli.
  - Köhnə parollar açıq olub — Auth hesabları yaradılarkən hamısı dəyişdirilməli.
- **Bazada test qalıqları:** Dağıstandakı 6 qəza (`elmir`, 2026-12-02), sərhəddən kənar 3 `map_ok` nöqtə, "jghj" layihəsi.
- **Performans:** `get_shared_view` hər girişdə ~3.5 MB (seqment koordinatları) — yüngülləşdirilməli.
- **Digər:** `sw.js` oflayn keş yazmır; Status KMZ importu və `tools.js` sərhəd yoxlaması etmir; Sahə/Optikçi/HOME EN/RU tərcüməsi yoxdur; Nöqtə Təyini tabında İcra obyektləri görünür (qəsdəndirmi — soruşulmalı).
- **Fikir (yadda saxlanılıb, 2026-12-05 — hələ TƏTBİQ OLUNMAYIB):** Sahə → 2) Nöqtə Təyini rejimində mühəndis material yazmaq üçün mövcud kommunikasiyanı **yalnız baxış** kimi görsün: Mənim Xəritəmdəki **Muftalar** (İcrada + Bitmiş) və adında "Magistral" olan qovluq (HOME → Baza ☑ ilə idarə). Hazır kod variantı v160-da yazılıb, Turan bəyin qərarı ilə v161-də geri alınıb (`gis-library.js` → `setFieldView`, `saha-unified.js` → `isSurveyDraftMode` mufta baxışı).

- **v162 (2026-12-06):** Mühəndis `+` seçicisi (İcra + Nöqtə Təyini) planşetdə sol panel kimi açılır, düymələr 2 sütun, 44px toxunma. Optikçi telefonda üst zolaq sürüşmədən 2 sətir: (☰ | RM | 🔍 ☀️ 🔔 🔄) + 7 qovluq (ikon + say + qısa ad: Qəza, FO, İcrada, Tapşırıq, Təmir, Bitən, Arxiv).
- **v164 (2026-12-06):** Optikçi üst zolağı tam en (sağ kənara qədər), xəritə alətləri (`.toolbar`) zolağın altına düşür; ↶ Geri qaytar üzən düymə deyil, zolağın içindədir (Qızıl Qayda 1). Optikçi **icra olunmuş muftaya klik = birbaşa svarka redaktəsi** (2 düzəliş limiti qalır). XƏTA: Sahə rejimində `.maplibregl-popup` gizlədilirdi — mufta pəncərəsi (`.mft-pop`) indi görünür; telefonda mufta ortaya gətirilir ki, pəncərə kəsilməsin.
- **v165 (2026-12-06):** Optikçi sağ alətlərində `+` `−` və ✏️ yoxdur; 📍 Canlı məkan aşağı sağda, +📍 düyməsinin üstündə. Mühəndis `+` seçicisi **planşetdə (≥600px, portret və landşaft) SAĞDA SÜTUN** (300px; sağda xəritə düymələri, aşağıda Koordinat/OK açıq). HOME → Mənim Xəritəm: **"RM sərhədləri"** sistem qovluğu (Status → Digər → "RM-lər" poliqonlarından bir dəfə köçürülür, `style.sys = "rm"`, sərhəd yoxlamasından azad — sərhədin özüdür).
- **v166 (2026-12-06):** XƏTA DÜZƏLİŞİ — Status koordinatları `[lat, lng]` saxlanır; RM poliqonları Mənim Xəritəmə səhv sırada köçmüşdü (Ukrayna/Rusiyada görünürdü). İndi `[lng, lat]`-a çevrilir, köhnə səhv köçürmə avtomatik düzəlib bazaya yazılır. RM poliqonu yalnız MƏRKƏZİ Azərbaycan daxilindədirsə göstərilir (tam azadlıq ləğv edildi — Qızıl Qayda 3).
- **v167 (2026-12-06):** Mühəndis `+` seçicisi (planşet ≥600px) — **İNCƏ (236px) sağ sütun**, xəritə alətləri sütununa bitişik (sağda 62px), aşağı Koordinat/OK zolağının üstündə bitir; mətn 10px, 2 sütun düymə, siyahı bir pəncərəyə sığır (1280×800-də sürüşmə yoxdur). Xətt materiallarında checkbox və "(metr)" yalnız `☑ Çoxlu seçim`-də görünür; 1 klik = əlavə + bağlanır (köhnə davranış). Nöqtə/Xətt/Poliqon düymələri aşağı sağ küncdə.
- **v168–v169 (2026-12-06 gecə auditi):**
  - Sahə/Nöqtə Təyini xətlərinin ADI həmişə görünür: etiket xəttin uzunluğunun ORTASINDA, xəttə paralel (`saha-line-labels` → `symbol-placement: point` + `icon-rotate`; qısa xətlərdə də).
  - HOME → yuxarı menyu **İmport** artıq köhnə Status yaddaşına (Digər) yox, **Mənim Xəritəmə** (`scope: mine`, bazaya) yazır; KMZ/KML + **GeoJSON** (gis-library `geojsonToKml`).
  - Təmir-Bərpa da Tapşırıq/İcazə kimi **sol paneldə** açılır (`data-ahtab="repairs"`), xəritədəki Təmir-Bərpa nöqtəsinə klik paneli açır.
  - Qızıl Qayda 3: `tools.js` ölçü/nişan/qeyd sərhəddən kənarda yaddaşa yazılmır (sürüşdürmə də geri qaytarılır); Status KMZ/KML idxalında mərkəzi sərhəddən kənar obyektlər atılır; HOME qəza sayğacı sərhəddən kənar (test) qəzaları saymır.
  - Kiçik UI: Sahə sol paneli loqo zolağının altına girmir; yerləşdirmə zamanı miqyas yazısı gizlənir; "Təsdiq" tabı da dar ekranda yalnız ikon olur.
- **v170 (2026-12-06):** Canlı yoxlama — v168/169-un hamısı işləyir (xətt adları, HOME İmport → Mənim Xəritəm + GeoJSON, Təmir-Bərpa sol paneldə, qəza sayğacı 2, tools sərhəd kilidi, Sahə paneli/miqyas). Düzəliş: Google Sheets (gviz JSONP) gec cavabı `__gviz_cb_… is not defined` konsol xətası verirdi — callback indi boş funksiya ilə əvəzlənir.
- **v171 (2026-12-06):**
  - Mühəndis: obyekt redaktə pəncərəsində **Növ** siyahısı yenidir — Nöqtə Təyini obyektlərində seçicidəki kataloq adları (FO kabel, Elektrik, Boru, Qazıntı / Dirək, Quyu…, `excelKeys[0]` dəyişir, avtomatik ad da yenilənir), İcrada standart + istifadəçinin yaratdığı növlər.
  - HOME: xəritədə **istənilən obyektə klik** (Mənim Xəritəm, sahə nöqtə/xətt/poliqon, mufta) → bir məlumat pəncərəsi + bir **"✏️ Düzəliş et"** düyməsi: xüsusiyyətlər pəncərəsi sağda üzür (xəritə arxada işləyir) və eyni anda təpə nöqtələri/yer redaktə olunur; bir "Yadda saxla" hər ikisini saxlayır, "Ləğv" hər ikisini ləğv edir (`BCG_GIS_LIB.editOwn / editField`).
- **v172 (2026-12-06):** "Düzəliş et" tam BİR pəncərədir (ayrı HUD zolağı gizlənir, uzunluq pəncərənin içində). Siçan ilə redaktə: **təpəyə toxun** — seçilir (QIRMIZI, böyük), digərləri ağ; **dart** — yeri dəyişir; xəritəyə **SOL klik** — seçilmiş təpədən SONRA yeni təpə (yeni təpə seçilir); **SAĞ klik** — seçilmiş təpə silinir, ondan əvvəlki seçilir; Ctrl+Z — geri. Nöqtədə xəritəyə klik — nöqtə ora köçür. (`draw.act`)
- **v173 (2026-12-06):**
  - "Düzəliş et" pəncərəsində uzunluq yalnız BİR yerdə — aşağıdakı **Ölçü** tabında (redaktədə avtomatik açıq) və təpələr dəyişdikcə CANLI yenilənir (`#glMeasLive`).
  - **SAĞ klik** təpə silir: `app.js initMouseGestures` sağ düymə hadisəsini udurdu — indi `gis-library` xəritə konteynerində capture-fazada tutur (təpənin üstündə: o təpə; boş yerdə: seçilmiş qırmızı təpə). Sağ düymə ilə dartıb zoom etmək toxunulmayıb (>4px hərəkət = zoom).
  - **Ümumi sayt Ctrl+Z** (`app.js` router, `document.body.dataset.workspaceMode`): Status → Status geri alma; Sahə → Sahə geri alma; HOME → `window.BCG_UNDO` (Mənim Xəritəm dəyişiklikləri `persist()`-də əvvəlki halı ilə yazılır + sahə obyekti redaktəsi `BCG_SAHA_BRIDGE.updateItem` bazaya da geri yazılır). Ölçmə aləti/çəkmə redaktoru aktivdirsə öz geri alması işləyir (`e.defaultPrevented`). Qovluq açıb-bağlama və ☑ görünürlük geri almaya düşmür.
- **v174 (2026-12-06):** YENİ xətt/poliqon çəkəndə də redaktə ilə eyni siçan qaydası (`actMode()`): son/toxunulan təpə QIRMIZI seçilir; **SOL klik** — seçilmiş təpədən SONRA yeni təpə (rezin xətt də seçilmiş təpədən çıxır); **SAĞ klik** — seçilmiş təpə (və ya üstünə basılan təpə) silinir; Ctrl+Z — geri. Xətkeşə toxunulmayıb.
- **v175 (2026-12-06):** QIZIL QAYDA düzəlişi — "Xəritə növü" / Koordinat popover-i (`placePopover` in `app.js`) açılanda boş yerə yerləşir: Optikçi tablarının (`#opticTabs`) və HOME tablarının altına, sağ alət relsinin soluna, sol düymələrin (☰, geri) sağına; ekrana sığmırsa içində sürüşür. Açılanda alət çarxı (fly) bağlanır, çarx açılanda popover bağlanır. Telefonda sol panel (HOME `#adminHomeDrawer` / Sahə `#sahaSide`) yer saxlamırsa müvəqqəti yığılır, menyu bağlananda geri açılır. Telefon (optikçi), planşet (mühəndis), kompüter (Status/HOME) yoxlanıb.
- **v176 (2026-12-06):**
  - HOME sol paneldə (Baza → Muftalar və s.) siçan təkəri işləmirdi: `.gl-tree` `overflow:auto + overscroll-behavior:contain` idi, hündürlük limiti olmadığı üçün öz scroll-u yox idi və təkəri `#ahBody`-yə ötürmürdü → HOME-da `overflow-y:visible; overscroll-behavior:auto`.
  - **YENİ MUFTA VURULDU** bildirişi: optikçi muftanı "Hazırdır" edəndə (və ya hazır mufta əlavə edəndə) HOME-a səs + ekran/OS bildirişi gəlir (`showLiveOfficeAlert("mufta", …)`, `knownDoneMuftaIds`); kliklə HOME → Baza açılır və həmin muftaya uçub pəncərəsi açılır. Öz vurduğun muftaya bildiriş gəlmir.
- **v177 (2026-12-06):** HOME **🔔 Bildirişlər paneli** (`#ahNotifPermBtn` → `toggleNotifsPanel`, `activeAdminHomeTab = "notifs"`, sol panel): **🟢 Son vurulan muftalar** siyahısı (Bugün / 7 gün / 30 gün / Hamısı, ən yenisi yuxarıda; ad, FO-12/24/48, TŞ, layihə, vuran optikçi, vaxt) — karta klik → xəritədə muftaya uçur + pəncərəsi açılır. Zəngdə yaşıl say nişanı = görülməmiş yeni vurulan muftalar (`store.config.notifSeenAt`; öz vurduğun sayılmır), panel açılanda sıfırlanır, yenilər "YENİ" nişanı ilə. Push aktivləşdirmə/test düyməsi panelin başlığındadır. Canlı "YENİ MUFTA VURULDU" banerinə klik bu paneli açır.
- **v178 (2026-12-06):** HOME sol panel (Mənim Xəritəm):
  - Canlı qovluğun alt qovluqlarına (TŞ, "İcrada olan / Bitmiş muftalar", "Mufta 24" …) **sağ klik → Adını dəyiş / Standart ada qaytar** (`openVGroupMenu`; görünən ad link qovluğunun `style.alias[alt-açar]`-da saxlanır, sahə məlumatı dəyişmir). Adi qovluqlarda əvvəlki kimi sağ klik → Adını dəyiş (F2).
  - **☑ kaskad**: qovluğu yandırıb-söndürəndə bütün alt qovluq/obyektlər də; alt elementi yandıranda söndürülmüş üst qovluqlar da yanır (Google Earth kimi).
- **v179 (2026-12-07):**
  - `app.js toast(message, isError)` ikinci parametr kimi sətir qəbul edir: `"success"` → yaşıl, `"warn"` → narıncı, `true`/`"error"` → qırmızı. Əvvəl Sahə/HOME-un `notify(..., "success")` (məs. "Təsdiqləndi ✓") qırmızı çıxırdı.
  - Bütün interfeysdə yazı seçimi bağlıdır (`body { user-select:none }`); yalnız `input`, `textarea`, `select`, `contenteditable` seçilə bilir.
- **v180 (2026-12-07):** "Yer nişanı əlavə et" pəncərəsi (`#glDrawHud.gl-hud-pm`) artıq enli deyil — **340px**, xəritənin sağ sütununda (alət relsinin solunda) açılır. Bütün çəkmə pəncərələri (nişan / xətt / poliqon / xətkeş / redaktə) **başlıqdan (⋮⋮) tutub dartıla bilir**; dartılandan sonra avtomatik yerə qaytarılmır (`h.dataset.moved`).
- **v181 (2026-12-07):**
  - **☀️/🌙 tema düyməsi** sağ alət relsində (`#themeRailBtn`, HOME + Sahə + Optikçi; Status-da gizli). HOME: standart ☀️ açıq, klik → 🌙 qara (`body.bcg-moon` — panellər `filter: invert(.92) hue-rotate(180deg)`, xəritə toxunulmur; `localStorage bcg_home_moon`). Sahə/Optikçi: köhnə Günəş ↔ tünd keçidi (`toggleSunMode`).
  - **Ctrl+K** axtarış: hər şeyin üstündə (z 4300), üst paneldən aşağıda, blur yoxdur, ağ kart + aydın giriş xanası.
  - 🔔 zəng yenə **push bildirişləri** üçündür. **Son vurulan muftalar**: Mənim Xəritəm → **Muftalar** qovluğunun yanında **🕒** (yaşıl say = yeni) → ayrı sürüşdürülə bilən pəncərə (`#mftRecentWin`); canlı "YENİ MUFTA VURULDU" bildirişi də bu pəncərəni açır.
  - **Yer adları**: Google kafəlləri həmişə `scale=2` (bulanıq deyil). Xəritə **fırladılanda/əyiləndə** (bearing > 3° və ya pitch > 20°) Google adlı kafel adsıza keçir + **dik duran vektor adlar** (OpenFreeMap, `name:az`) — `applyUprightLabels()`; şimala qayıdanda yenə Google Hybrid. `glyphs` → `tiles.openfreemap.org/fonts`.
  - **HOME sol panel**: aktiv alətlər (Baza, Təsdiq, Qəza/Gündəlik, Nöqtə Təyini, Tapşırıq, İcazə, Təmir-Bərpa) **alt-alta bölmələr** (`renderAdminHome` → hər tab üçün `renderAdminHomeTab(sectionBody)`), hər biri öz başlığı + ✕ ilə; alət söndürüləndə bölmə yığışır; tək alət aktivdirsə əvvəlki kimi başlıqsız.
- **v182 (2026-12-07):** Ctrl+K — filtr düymələri sırası (`.bcg-search-chips`) flex-sütunda sıxılıb oxunmurdu → `flex: 0 0 auto`, düymələr 28px, aktiv düymə mavi.
- **v183 (2026-12-07):** Ctrl+K nəticəsinə klik → xəritədə obyekt aydın göstərilir (`showSearchFocus`): yanıb-sönən halqa + ad etiketi, xətt/poliqon sarı parıltı; qovluq sönülü olsa da görünür, 12 san. və ya xəritəyə klikdən sonra itir. Mufta seçiləndə mərkəzi modal yox, xəritədəki mufta pəncərəsi açılır; qəzada modal açılmır (yalnız koordinat yoxdursa).
- **v184 (2026-12-07) — TƏHLÜKƏSİZLİK:**
  - Problem: 8 cədvəl (`field_inventory`, `gis_library`, `optic_faults`, `audit_logs`, `site_surveys`, `work_permits`, `field_tasks`, `push_subscriptions`) giriş etmədən açıq idi; `gps-vehicles` 37 maşının yerini hamıya verirdi; `send-push` ilə hər kəs saxta bildiriş göndərə bilərdi; istifadəçi reyestri (parol hash-ləri) `get_shared_extras` ilə anon-a açıq idi.
  - Həll faylları: [supabase/security/00_yoxla.sql](supabase/security/00_yoxla.sql) (baxış), [01_rls_baglama.sql](supabase/security/01_rls_baglama.sql) (bağla), [99_geri_qaytar.sql](supabase/security/99_geri_qaytar.sql) (geri qaytar). Yeni `public.bcg_staff` (email → rol, active) + `bcg_is_staff()`; 8 cədvəldə yalnız `bcg staff full access` qaydası (authenticated + aktiv işçi). `bcg_add_staff` / `bcg_set_staff_active` (yalnız admin) — sayt user yaradanda/siləndə çağırır.
  - Edge Functions `gps-vehicles`, `send-push`: `requireStaff()` — Supabase istifadəçi tokeni + aktiv `bcg_staff` (Verify JWT OFF qalır, yoxlama kodun içindədir). `send-push`: link yalnız `bcg-gis.github.io`, başlıq/mətn uzunluğu məhdud. `sw.js`: bildirişdən kənar link açılmır.
  - **QAYDA:** Hər işçi Supabase hesabı (təsdiqlənmiş) ilə girməlidir; lokal (yalnız reyestr) giriş artıq məlumat görmür. Yeni işçi → Admin paneldən yarat (avtomatik `bcg_staff`-a düşür) və Supabase-də email təsdiqlənsin.
  - Lokal test: Postgres 16-da anon blok, staff/admin giriş, admin-olmayan `bcg_add_staff` rədd, geri qaytarma — hamısı keçdi.
- **v185 (2026-12-07):** Status / HOME düymələri (`#modeRail`) hər iki rejimdə loqonun dərhal yanında — Status-da `.brand { margin-right:auto }` onları sağa itələyirdi.
- **v186 (2026-12-07):** Kompüterdə (pointer:fine, en > 860) Google kafelləri (`googleSat`, `googleHybrid`, `osm`, `osmNoLbl`) `tileSize: 215` — bir az daha detallı səviyyə yüklənir, aralıq zoom-da şəkil böyüdülmür → yer adları Google Maps-dəki kimi iti və yığcam. Telefonda 256 (dəyişməyib).
- **v187 (2026-12-07):** **Status yuxarı zolağı = HOME zolağı** (ağ, sadə): HOME-un `.appbar`/`.top-actions`/`.ah-apps-btn`/`.ah-user-chip` qaydaları Status üçün də təkrarlandı (61 qayda, `/* v187 status=HOME zolaq */`). Status-da görünən: ☰ · BCG · Status/HOME · 🔔 Bildirişlər · İmport · Çap/Export (`#stBarTools`, `placeStatusTools`); qalanı (Bələdçi, Admin Paneli, PMO sinxron, Dil, Rol önizləmə, Çıxış…) sağdakı ⋮⋮⋮ menyusunda. 🎨 5 tema **ləğv** (`#themeBtn` gizli) → ⋮⋮⋮ menyusunda **☀️ Günəş / 🌙 Ay** (`#barThemeToggle`): Status açıq ↔ tünd (`applyTheme light/dark`), HOME açıq ↔ qara (`bcg_home_moon`). HOME-da sağ relsdəki günəş götürüldü (Sahə/Optikçidə qalır).
- **v188 (2026-12-07):** ⋮⋮⋮ menyusunda tema düyməsi (`#barThemeToggle`) yalnız ikon: ☀️ / 🌙 (izah mətni yoxdur, ipucu `title`-da).
- **v189 (2026-12-08):**
  - Nöqtə Təyini sol panel: qaralama obyektləri kataloqun **5 qrupu** üzrə qovluqlara düşür (Fundament · Elektrik · Fiber-Optik · Boru · Qazıntı), köhnə `resolveSubGroup` adları yalnız kataloqsuz obyektlərdə.
  - **QIZIL QAYDA — təpə redaktəsi bütün rejimlərdə eyni** (Sahə İcra / Nöqtə Təyini / HOME Nöqtə Təyini redaktəsi + Mənim Xəritəm): seçilmiş təpə QIRMIZI (böyük), digərləri ağ; **sol klik** = seçilmişdən sonra yeni təpə (`sahaVertexAdd`), **sağ klik** = seçilmiş / üstünə basılan təpəni sil (`sahaVertexDelete`, capture contextmenu), təpəyə toxunuş = seç; yeni xətt çəkilərkən sağ klik = son təpəni sil. Redaktə pəncərəsində "− Seçilmiş təpəni sil".
  - **Svarka sxemi YALNIZ optikçi** (2 düzəliş limiti) və admin (`canEditSpliceRole`); mühəndis muftanın yalnız yerini və adını düzəldir (popup düyməsi, ətraflı kart, mufta qoyma pəncərəsindəki svarka bölməsi gizli; modal özü də yoxlayır).
  - Supabase hesabı olmayan (lokal) istifadəçi daxil olanda xəbərdarlıq + aşağıda qırmızı zolaq (`warnIfNotDbAccount`) — RLS-dən sonra belə hesabların qəza/muftası bazaya getmir (növbədə qalır).
- **v190 (2026-12-08):** **Ardıcıl nöqtə qoyma** (Sahə İcra + Nöqtə Təyini + HOME N.Təyini redaktəsi): seçilən nöqtə növü yadda qalır (`rt.stickyPt`) — sonrakı hər **xəritəyə toxunuş** həmin yerə, **OK** isə mərkəz nişanına (xəritəni sürüşdürüb) yeni nöqtə əlavə edir; pəncərə açıq qalır (Cancel ilə çıxılır). Mufta (təhvil pəncərəsi) istisnadır. **Yuxarı pəncərə** `#mmPlaceHead`: [İcra ⇄ N.Təyini] · [📁 qovluq ▾ — yaddaşdakı qovluqlar + Yeni qovluq] · [növ ▾ — sağ seçicini açır]. Sol panel bağlı olanda ☰ yanında **▸** (`#sahaSideCaret`) paneli açıb-bağlayır.
- **v191 (2026-12-08):**
  - **Qəza → briqada üçün hazır mətn**: qəza pəncərəsində "📋 Briqada üçün kopyala" (+ telefonda 📤 Paylaş): TŞ, mərhələ, layihə, **rayon** (OpenStreetMap Nominatim, `bcg_rayon_cache`) + RM (`BCG_AZ_BORDER.findRm`), koordinat + Google Maps linki, material, trayektoriya, qeyd, vaxt, bildirən, foto linkləri (`buildFaultBrief`).
  - **Bildirişə toxunanda nöqtəyə yaxınlaşır**: push linkləri `?at=lng,lat&lbl=ad` daşıyır (`focusUrl`) — yeni qəza, FO çəkildi, qəza bərpa, yeni mufta yeri; tətbiq açıqdırsa SW mesajı, bağlıdırsa açılışda `applyFocusFromUrl()` → xəritə yaxınlaşır + yanıb-sönən işarə. Sayt daxilindəki canlı qəza banneri də eyni.
- **v192 (2026-12-08):**
  - Sahədə sol panel bağlı olanda **▸ dil** sol kənarın şaquli mərkəzində, narıncı, yanıb-sönən kölgə ilə (`#sahaSideCaret`, `position: fixed`).
  - Yuxarı pəncərənin **📁 qovluq ▾** menyusunda hər qovluğun altında onun **alt qovluqları** (sol paneldəki TŞ / nöqtə qrupları, `pointLabel`) + "Yeni alt qovluq…". Seçim `store.config.activePtLabel` (+ `activePtFor` imza; Layihə/Rayon/Nöqtə dəyişəndə öz-özünə sıfırlanır) — `curPtLabel()`.
  - **Növ ▾** yuxarıdan dəyişəndə nöqtə ATILMIR, yalnız növ dəyişir (`openRightPointPicker({changeOnly:true})`). Növ seçicisi açıq ikən xəritəyə toxunuş köhnə növü əlavə etmir — hədəfi ora aparır (`tapWhilePicking`); OK da gözləyir.
  - Çəkilmiş xətt/poliqon redaktəsində (Sahə + HOME N.Təyini) **− / +** düymələri: − seçilmiş qırmızı təpəni silir, + mərkəz nişanına seçilmişdən sonra yeni təpə qoyur; redaktə zamanı mərkəz nişanı görünür (`body.saha-vtx-edit`).
- **v193 (2026-12-08):** Yuxarı pəncərənin 📁 menyusu yığcam: 28px sətirlər, ~6 sətir hündürlük + sürüşdürmə, uzun adlar `…` ilə (tam ad `title`-da); alt qovluqlar yalnız aktiv qovluqda açıq, digərlərində `▸ N` ilə açılır.
- **v194 (2026-12-08):**
  - PMO fon toastları ("PMO Excel canlı yeniləndi", yeni layihə, 100% bitənlər, standart xətaları) **yalnız Status rejimində** göstərilir (`pmoToastAllowed()` [js/app.js](js/app.js)); bildiriş siyahısına yazılma davam edir.
  - Yuxarı pəncərənin 📁 menyusunda PMO layihəsinin **Rayon → TŞ nöqtələri** (yaşıl 📍; sahə obyekti olanlar 📁 və yuxarıda); seçəndə aktiv Rayon/TŞ təyin olunur və xəritə oraya uçur. 7+ sətirdə yuxarıda **🔍 axtarış**.
- **v195 (2026-12-08):**
  - Yeni rol **`survey` — 📍 Nöqtə Təyini** (regional rəhbərlər): `normalizeUserRole("survey") → "field"`, bayraq `state.surveyOnly` / `BCG_RBAC.isSurveyOnly()`; `body.bcg-survey-only` İcra keçidini, İcra göndərməsini, HOME N.Təyini keçidini gizlədir; `setSahaSubmode` həmişə `survey`. Admin "Rol kimi bax"-da önizləmə var. `bcg_staff.role = 'survey'` (RLS üçün fərq yoxdur).
  - **Tərəfdaş şirkət inteqrasiyası:** [noqte-teyini.html](noqte-teyini.html) → `./?survey=1&at=lng,lat&ref=&src=&prj=`. `captureSurveyLink()` (init) linki `sessionStorage`-ə yazır, girişdən sonra `applySurveyLink()` Sahə → N.Təyini açır, dirəyə uçur, `ref` alt qovluq + Nöqtə adı, `prj` Layihə adı olur. `at` tərs (lat,lng) gəlsə AZ üçün avtomatik düzəlir. Tərəfdaş üçün düymə kodu: [docs/BCG-Noqte-Teyini-duyme-kodu.md](docs/BCG-Noqte-Teyini-duyme-kodu.md).
