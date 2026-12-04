# BCG GIS — Tam Sistem Arxitekturası və Texniki İzah (Blueprint)

> Bu sənəd `CLAUDE.md` ilə birlikdə **BCG Fiber-Optik GIS** veb-tətbiqinin bütün modullarını, məlumat strukturlarını, rollarını, verilənlər bazasını, xəritə qatlarını və istifadəçi axınlarını tam dəqiqliklə izah edir.

---

## 1. Ümumi Texnologiya Yığını (Zero-Build Static PWA)
- **Ön tərəf (Frontend):** Saf HTML/CSS/Vanilla JS (heç bir Webpack/Vite/React build tələb etmir — fayllar birbaşa GitHub Pages üzərindən işləyir: `https://github.com/bcg-gis/bcg-gis.github.io.git`).
- **Xəritə mühərriki:** MapLibre GL JS (raster altlıqlar: Google Hybrid `lyrs=y&hl=az`, Google Satellite `lyrs=s`, Google Street `lyrs=m`, ESRI Dark Gray `Canvas/World_Dark_Gray_Base`, Blank; maxZoom `21–23`).
- **Arxa tərəf (Backend):** Supabase (PostgreSQL + RLS + Storage `field-photos` + Realtime + 2 Edge Function: `gps-vehicles`, `send-push`) + Google Sheets (PMO Excel canlı oxuma + gələcəkdə Nöqtə Təyini Apps Script).
- **PWA & Keş:** [sw.js](sw.js) (`CACHE_NAME = "bcg-gis-pwa-v130"`, Web Push RFC 8291/8292 arxa plan bildirişləri). Hər JS/CSS dəyişikliyindən sonra [index.html](index.html)-də `?v=...` və [sw.js](sw.js)-də `CACHE_NAME` nömrəsi artırılmalıdır!
- **Canlıya çıxarış:** İstifadəçi [Sayti-Yenile-GitHub.cmd](Sayti-Yenile-GitHub.cmd) faylını işə salaraq (`git add -A && git commit && git push origin main`) saytı yeniləyir.

---

## 2. Fayllar və Məsuliyyət Bölgüsü

| Fayl | Rolu |
|---|---|
| [index.html](index.html) | Bütün modalların HTML skeleti (`usersModal`, `importModal`, `quickGuideModal` 4 rejimli bələdçi ilə), CDN kitabxanalar (MapLibre, JSZip, SheetJS, FontAwesome), skript yüklənmə sırası (`config.js` → `api.js` → `i18n.js` → `app.js` → `tools.js` → `az-border.js` → `gps-vehicles.js` → `survey-excel-catalog.js` → `saha-unified.js`). |
| [DESIGN.md](DESIGN.md) | *Impeccable Enterprise GIS* dizayn standartı: Tinted Obsidian rəng tokenləri, `tabular-nums`, Anti-Nested-Card qaydası (`3px` sol status zolağı), `cubic-bezier(0.2, 0, 0, 1)`, Günəş rejimi pariteti. |
| [css/styles.css](css/styles.css) | Əsas tətbiq və Status rejimi stilləri. |
| [css/saha-unified.css](css/saha-unified.css) | Sahə / Optikçi / HOME təcrid qaydaları (`body[data-workspace-mode]`, `body[data-user-role]`), sağ/sol kənar modallar (`dock-right` / `dock-left`), Günəş rejimi (`body.saha-sun-mode`), *Impeccable* CSS qatı, ağır WebGL `backdrop-filter`-siz sürətli Obsidian panellər. |
| [js/config.js](js/config.js) | İctimai `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `VAPID_PUBLIC_KEY`. (Məxfi `service_role` və VAPID private key-lər YALNIZ Supabase Secrets-dədir). |
| [js/api.js](js/api.js) | Supabase SDK müştərisi (`window.bcgApi`): Auth, bulud istifadəçi reyestri (`share_links` + `CLOUD_SYNC_TOKEN = 00000000-0000-4000-8000-00000000bc60`), `projects`/`segments`/`materials`/`contractors`/`notes`, + Sahə/Optikçi/HOME metodları (`field_inventory`, `optic_faults`, `site_surveys`, `push_subscriptions`, `audit_logs`, `field_tasks`, `work_permits`, `field-photos` yükləmə, `triggerWebPush`). |
| [js/app.js](js/app.js) | MapLibre init, 4 əsas xəritə altlığı (`satellite`/`street`/`dark`/`blank`), Google Earth siçan jestləri (sağ düymə zoom, orta düymə tilt/rotate), 5-rollu RBAC (`window.BCG_RBAC`), İstifadəçilər paneli (`renderUsersModal`), PMO Excel canlı parser (`applyStructuredPmoWorkbook`, `applyPmoDataToMap`, `pmoLiveTimer`), Status layihələri, Rayon parçalama, RM adlarının normallaşdırılması (`canonicalRmDisplayName`). |
| [js/pmo-seed-data.js](js/pmo-seed-data.js) | İnternet olmayanda PMO Status fallback seed məlumatları. |
| [js/tools.js](js/tools.js) | Status rejimində ölçü (`distance`, `area`, `circle`, `coord`) və çəkmə (`pin`, `draw`, `note`, `text`) alətləri, snap (`Alt`/`Shift`/`F8`), per-user `localStorage` yaddaşı. |
| [js/az-border.js](js/az-border.js) | `rm_F.json` əsasında Azərbaycan sərhədi yoxlayıcısı (`window.BCG_AZ_BORDER`), 8 RM poliqon keşi (`rmCache`), `Aran RM → Cənub RM` çevirməsi, + Optikçi RM marşrut cədvəli (`window.BCG_OPTIC_RM`: 10 nəfərlik rəsmi heyət). |
| [rm_F.json](rm_F.json) | 8 RM sərhəd poliqonu GeoJSON (`Bakı RM1`, `Bakı RM2`, `Şimal RM`, `Qərb RM`, `Şimal Qərb RM`, `Qarabağ RM`, `Aran RM` [= `Cənub RM`], `Naxçıvan RM`). |
| [js/survey-excel-catalog.js](js/survey-excel-catalog.js) | [Nöqtə təyini (nümunə).xlsx](Nöqtə%20təyini%20(nümunə).xlsx) əsasında **51 material bəndi** (`GROUPS`, `POINT_GROUPS`, `ITEMS`, `METER_ITEMS`, `POINT_ITEMS`, `BY_KEY`, `computeAutoMaterials`, `||SMAT||` packing/unpacking). |
| [js/gps-vehicles.js](js/gps-vehicles.js) | HOME-da yalnız `admin` & `pmo` üçün **🚗 Maşınlar** canlı GPS qatı (`CLUSTER_PX = 54`, `UNCLUSTER_ZOOM = 15.2`, `POLL_MS = 8000`, `detectVehicleKind`: Səbət/Atego, Qazel, Pikap/Navara, Doblo/Furqon, Niva/SUV, Cobalt/Sedan). |
| [js/saha-unified.js](js/saha-unified.js) | Sahə (`1) İcra`, `2) Nöqtə Təyini`), Optikçi və HOME (`Baza`, `Təsdiq`, `Qəza / Gündəlik`, `Nöqtə Təyini`, `Tapşırıq`, `İcazə`, `Təmir-Bərpa`) tam idarəetmə modulu. |
| [docs/supabase-field-optic.sql](docs/supabase-field-optic.sql) | Bütün Supabase cədvəlləri, indekslər, RLS siyasətləri və `field-photos` storage bucket-i. |
| [docs/saha-apps-script.gs](docs/saha-apps-script.gs) | Google Sheets Apps Script şablonu (`Sahə_Jurnal`, kumulyativ icra yenilənməsi, düstur qorunması). |
| [supabase/functions/gps-vehicles/index.ts](supabase/functions/gps-vehicles/index.ts) | `baku.gps.az` GLONASSSoft API v3 proksisi (`POST /api/v3/auth/login` → `find` → `getlastdata { vehiclesIds }`, fallback `terminalMessages`, 5s keş, 20 dəq auth keşi). **Verify JWT = OFF**. |
| [supabase/functions/send-push/index.ts](supabase/functions/send-push/index.ts) | Native Web Crypto (ECDSA P-256 VAPID + ECDH AES-128-GCM RFC 8291/8292) Web Push göndəricisi. **Verify JWT = OFF**. |

---

## 3. Supabase Verilənlər Bazası & Bulud Məntiqi

### İctimai Cədvəllər (`docs/supabase-field-optic.sql` + `api.js`)
1. **`field_inventory`**: Sahə mühəndisi və Optikçi obyektləri (`id`, `project_id`, `project_title`, `region`, `tsh_no`, `geom_type` [`point|line|polygon`], `kind`, `owner` [`bcg|other`], `subfolder`, `label`, `coords` JSONB, `length_m`, `handed_to`, `note` [muftalarda `||MFT||` JSON], `photo_urls` JSONB, `source_role` [`field|optic|admin`], `work_date`, `work_state` [`partial|done`], `approval_status` [`pending|map_ok|archived`], `created_by`, `created_by_name`).
2. **`optic_faults`**: Optik qəzalar (`id`, `project_id`, `tsh_no`, `lat`, `lng`, `needed_material`, `note` [stage & xətt koordinatları packed], `before_photos`, `status` [`active|resolved`], `reported_by`, `reported_by_name`, `reported_at`, `resolved_by`, `resolved_by_name`, `resolved_at`, `used_material`, `resolve_note`, `after_photos`).
3. **`site_surveys`**: Nöqtə Təyini (İlkin Baxış — İcradan TAM AYRI!): `id`, `project_id`, `project_title`, `region`, `point_name`, `lat`, `lng`, `note` (`||SMAT||` ilə 51-material JSON-u da burada saxlanır), `photo_urls`, `items` JSONB (çəkilən obyektlər + `excelKeys`), `created_by`, `created_by_name`.
4. **`push_subscriptions`**: `endpoint` (PK), `p256dh`, `auth`, `user_email`, `user_name`, `user_role`, `updated_at`.
5. **`audit_logs`**: `id`, `action`, `entity_type`, `entity_id`, `summary`, `actor_email`, `actor_name`, `actor_role`, `details`, `created_at`.
6. **`field_tasks`**:
   - Standart tapşırıqlar: `target_role = 'field' | 'optic'`, `priority`, `due_date`, `status = 'open' | 'done'`, `lat`, `lng`, `completed_by`, `complete_note`.
   - **Təmir-Bərpa gündəlik nöqtələr** (əlavə SQL miqrasiyası olmadan!): `target_role = 'repair'`, `title = Ünvan`, `point_name = Nöqtə növü`, `due_date = Aşkarlanma tarixi`, `description = "<Qeyd> ||REP|| { ptType, probType: 'Optik'|'Enerji', detectedDate, reason }"`.
7. **`work_permits`**: İcazə & Qazıntı müddətləri (`project_title`, `point_name`, `authority` [Bələdiyyə/Azərişıq/AAYDA/İcra/Digər], `permit_type`, `permit_no`, `status` [`waiting|approved|closed`], `expiry_date`, `lat`, `lng`, `note`).
8. **Əsas (`app.js` / `api.js`) cədvəlləri:** `projects`, `segments` (`||BCGMETA||`), `contractors`, `materials`, `notes`, `share_links` (həm paylaşım linkləri, həm də `CLOUD_SYNC_TOKEN` ilə bulud istifadəçi reyestri `adminUsers` + `deletedUsers` + overrides).
9. **Storage Bucket:** `field-photos` (public oxuma/yazma).

### Təhlükəsizlik & Performans Qaydaları (2026-12-04)
- **Parollar:** istifadəçi reyestrində (`share_links.view.adminUsers`) və brauzerdə **açıq parol saxlanmır** — yalnız `passHash` (PBKDF2-SHA256, 120k iterasiya, fərdi duz). Köhnə açıq parollar admin sinxronlaşdıranda (`syncCloudRegistry`) avtomatik hash-ə çevrilir. Parolsuz (OTP) istifadəçi lokal ehtiyat girişlə açılmır; yeni istifadəçiyə parol məcburidir (min. 6).
- **admin.html:** girişsiz / admin olmayan istifadəçini `index.html`-ə qaytarır; kilid yalnız admin rolunun öz parolu ilə açılır (sabit parol yoxdur).
- **RLS:** [docs/security-hardening.sql](security-hardening.sql) — sahə cədvəlləri yalnız `authenticated` üçün (ADDIM 0 yoxlaması ilə).
- **Bulud reyestri yükü:** `view.snapshot`-a layihələr yazılmır (yalnız materials/notes/users); `startLiveSync` ehtiyat yoxlaması 60 san (Realtime ani xəbər verir).
- **Admin "👁️ Rol kimi bax":** `sessionStorage` `bcg.rbac.preview.v1`; yalnız həqiqi admin; önizləmədə bütün yazma əməliyyatları bloklanır.

### Edge Functions & Supabase Secrets
- **`gps-vehicles`** — Secrets: `GPS_AZ_BASE_URL` (default `https://baku.gps.az`), `GPS_AZ_LOGIN`, `GPS_AZ_PASSWORD`.
- **`send-push`** — Secrets: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.
- **VACİB:** Brauzer yerli istifadəçi sessiyaları ilə də çağırış etdiyi üçün hər iki Edge Function-da **Verify JWT = OFF** qalmalıdır.

---

## 4. 5 İstifadəçi Rolu & Admin Paneldə User Yaradılması
`js/app.js` → `window.BCG_RBAC`:
- `admin` (**GIS Admin**): `Status` + `HOME` (tam icazə: `verifyMap`, `editMap`, `editSurvey`, `adminPanel`, `kmzManage`).
- `pmo` (**PMO Excel**): `Status` (yalnız PMO Excel redaktə/yazma/geri alma) + `HOME` (baxış, `🚗 Maşınlar GPS`).
- `field` (**Sahə Mühəndisi**): Yalnız `Sahə` (`1) İcra` + `2) Nöqtə Təyini`) + `HOME → Nöqtə Təyini (Baxış)`. Öz yaratdığı obyektləri təsdiqlənənə (`map_ok`) qədər redaktə edə bilir.
- `optic` (**Optikçi**): Yalnız `Sahə` içində Optikçi sol-qovluq paneli. Gözləyən muftanı `✓ Hazırdır (Vuruldu)` edir, svarka sxemi yazır, `🔴 Qəza bildir` göndərir. Öz obyektini maksimum 2 dəfə redaktə edə bilər (`incItemEditCount`).
- `view` (**Baxış**): `Status` + `HOME` (yalnız oxuma).

### İstifadəçi yaratma axını (`#usersModal`):
1. `index.html`-də `#newUserPerm` bütün 5 rolu təqdim edir (`view`, `field`, `optic`, `pmo`, `admin`).
2. `optikçi` yaradılarkən **Ad və Soyad** və ya **email** hissəsində `BCG_OPTIC_RM.ROSTER` açar sözlərindən biri olarsa, `renderUsersModal` dərhal həmin şəxsin RM nişanını (`📍 Bakı RM1, Bakı RM2`, `🌐 Ümumi` və s.) göstərir.
3. Yaranan istifadəçi `share_links` (`CLOUD_SYNC_TOKEN`) üzərindən buluda sinxronlaşdırılır — şifrə varsa parol ilə, boşdursa email OTP ilə telefonda/kompüterdə açılır.

---

## 5. Daxili Saxlama (`store` — `bcg.saha.store.v3`) & Real-Time Sinxronizasiya
`js/saha-unified.js`:
- **`store` strukturu:** `projects`, `items`, `surveys`, `surveyDraftItems`, `faults`, `opticFaultArchive`, `seenResolvedFaultIds`, `tasks` (Tapşırıq + `target_role="repair"`), `permits`, `auditLogs`, `customTypes`, `opticEditCounts`, `offlineQueue`, `homeOpen`, `homeVis`, `opticOpen`, `opticVis`, `surveyOpen`, `surveyVis`, `config` (`activePmoProjId`, `activeRayonId`, `activeSubId`, `bazaProjectOrder`).
- **Sinxronizasiya & Kilid Qorunması (`pullSupabaseFieldData`):**
  - `saveStore()` 250ms debounce (`flushSaveStore` `pagehide`/`beforeunload`-da işləyir).
  - Polling: jitter-li `18–22 san` (yalnız `visibilityState === "visible"` olanda) + Supabase Realtime (`field_inventory`, `optic_faults`, `site_surveys`, `field_tasks`, `work_permits`).
  - `lastPullSig` dəyişməyibsə DOM yenidən çəkilmir.
  - Xəritədə nöqtə/xətt sürüşdürüləndə (`rt.draggingVert`, `rt.editingId`, `rt.editingSurveyId`, `rt.editingInventoryProjId`) `pullSupabaseFieldData` həmin obyektin koordinatını geri qaytarmır!
- **Xəritə Performansı:**
  - `ensureMapLayers()` qatlar artıq mövcuddursa peyk tile yüklənməsini gözləmir.
  - `ensureLabelImg(id, text)` eyni yazılar üçün vahid WebGL tekstura keşi (`saha3-txt-${clean}`) paylaşır.
  - `applyModeLayerVisibility()` yalnız görünüşü dəyişən qatlara toxunur.
  - `az-border.js` → `findRm()` `rmCache` (max 4000 koordinat) ilə O(1) işləyir.

---

## 6. Status Paneli — Tam Detallı İzah ([js/app.js](js/app.js) + [js/tools.js](js/tools.js))

Status rejimi (`data-workspace-mode="status"`) **PMO, Rəhbərlik (`admin`) və Baxış (`view`)** istifadəçiləri üçün nəzərdə tutulub (Optikçi və Sahə mühəndisi üçün bağlıdır).

### 6.1 Sol Panel: Fiber-Optik En Kəsiyi & 4 Kateqoriya Qovluğu (`#sideCatTabs`)
- Sol yuxarıda interaktiv **Fiber-Optik Kabelin En Kəsiyi SVG** qrafikası və ondan çıxan 4 rəngli lif qovluğu var:
  1. **`🏢 BCG`** (`project`, `#38bdf8`) — Magistral, Antena, 239 Region, Radar, Kamera, 15.3 Təmir-Bərpa və s.
  2. **`🚦 NİİM`** (`nim`, `#f59e0b`) — Svetofor / kəsişmə nöqtələri, `İşıqfor / Kontroller` mərhələləri (`NIM_CTRL_LABELS`) və statusları.
  3. **`🌐 Azərconnect`** (`azconnect`, `#06b6d4`) — Yalnız xətlər / marşrutlar.
  4. **`🗂️ Digər`** (`other`, `#a855f7`) — Köməkçi qatlar (xəritədə yalnız ad `Name` göstərilir; qeyri-admin istifadəçilərin yüklədiyi fayllar avtomatik bura düşür).
- **Klik davranışı:**
  - **1x sol klik:** Qovluğu aktiv/deaktiv edir (`state.activeFolders`, eyni anda bir neçə qovluq açıla bilər).
  - **2x sol klik:** Bütün layihələri söndürür.
- **Fiber Qövs Çarxı (`#rollerModeBtn` / `refreshProjectRoller`):** Layihə siyahısını həm klassik siyahı, həm də qövs çarxı (`↑`/`↓` HUD + yan indikator) rejimində gəzmək olur.
- **KPI & Status Filtrləri (`#kpis`, `#totalProgress`, `#statusChips`):**
  - 5 rəsmi status və rəngi (`STATUS_COLORS`):
    - `bitmis` (`#22C55E` — Yaşıl): Bitmiş / 100%
    - `icrada` (`#F59E0B` — Sarı/Narıncı): İcrada
    - `tehvil` (`#3B82F6` — Mavi): Təhvil verilib
    - `layihe` (`#EF4444` — Qırmızı): Layihə mərhələsində
    - `lif_goturulen` (`#94A3B8` — Boz): Lif götürülən
  - `Hamısını göstər` / `Hamısını gizlət` (`#showAllBtn`, `#hideAllBtn`) + Layihə adı təmizləmə (`cleanProjectName` — `10.`, `15.1.1`, `16.1` kimi nömrə prefikslərini vizualdan silir, unikal ikon seçir `getProjectIconHtml`).

### 6.2 PMO Google Sheets Canlı Sinxronizasiya & Parçalanma (`Parçala` / `Birləşdir`)
- **Mənbə (`#pmoExcelModal` / `applyStructuredPmoWorkbook` / `applyPmoDataToMap`):**
  - Google Sheets / Daxili Domen URL-dən canlı oxuma (`pmoPollInterval`: 20 san / 30 san / 1 dəq / 5 dəq / əl ilə) + `🔄` dərhal yoxla düyməsi (`#pmoQuickSyncBtn`) + internet olmayanda `js/pmo-seed-data.js` fallback.
  - **Qızıl Qayda:** Status yalnız Excel/Sheets **A sütunundan** oxunur!
  - **Geri Yazma & Geri Alma (`pmoWebhookUrl` + `Ctrl+Z`):** `pmo` və `admin` xəritədən redaktə edəndə Google Apps Script webhook-u ilə cədvələ yaza bilir; **25 addımlıq `Ctrl+Z` (`undoStack`)** dəstəyi var.
- **2x Kliklə Parçalanma (`Parçala` ↔ `Birləşdir`):**
  - **Standart PMO (D1 / D2) layihələri:** Xəritədə rayon xülasə nöqtəsinə/kartına **2x klik** (və ya info-kartda `Parçala` düyməsi) edəndə həmin rayonun içindəki bütün **TŞ alt-nöqtələri** öz real koordinatlarına parçalanır (A sütunu status rəngi, dirək/kabel, iş icraçıları, qoşulma tipi ilə). `Birləşdir` yenidən rayon xülasəsinə yığır.
  - **15.3 Təmir-Bərpa xidməti (Vərəq `15.3`):** `I` = Regional mərkəz (RM), `J` = Regional rəhbər, `K` = Rayon. RM kartına 2x klik edəndə RM daxilindəki rayonlara paylanır, fərqli həndəsi fiqurlarla göstərilir.
- **Canlı Bildirişlər (`#pmoNotifBtn` / `#pmoNotifModal`):**
  - 3 filtrli zəng paneli: `🟢 Bitən nöqtələr (100%)`, `🆕 Yeni layihələr`, `⚠️ Xətalı məlumatlar` (koordinat / format / standart xətaları) + `Oxunmuş et` / `Təmizlə`.

### 6.3 Xəritə İdarəetməsi, Fokus, Altlıqlar & Google Earth Jestləri
- **Sağ/Üst Xəritə Alət Paneli (`.toolbar`):**
  - `+` / `−` zoom, **`💡 Fokus işıqlandırma` (`#focusToggleBtn`):** aktiv seçilmiş layihəni parlaq saxlayır, digər layihələri solğunlaşdırır (`dim`).
  - `Mənim konumum` (`#myLocationBtn`), Görünüş menyusu (`Azərbaycana qaytar`, `Şimala düzəlt`, `Tam ekran`), Qatlar menyusu (`Altlıq seçimi`: Google Hybrid / Google Sat / Google Street / ESRI Dark / Boş; `🏷️ Adlar ON/OFF` [`#namesBtn`]; `🔍 Koordinat kopyala & Koordinata get` [`#coordPopover`]).
- **Google Earth Siçan Jestləri:** Sağ düyməni sıxıb yuxarı/aşağı dartmaqla hamar zoom, orta düymə (təkər klik) ilə 3D əyilmə (tilt) və fırlatma (rotate).

### 6.4 Ölçmə və Çəkmə Alətləri ([js/tools.js](js/tools.js) — `#toolDock`)
- **Ölçmə qrupu (`measure`):** `Məsafə` (`distance` — m/km), `Sahə` (`area` — m²/ha/km² + perimetr), `Dairə` (`circle` — radius + sahə), `Koordinat` (`coord` — 6 onluq dərəcə).
- **Çəkmə qrupu (`draw`):** `Nöqtə/Pin` (`pin`), `Sərbəst xətt` (`draw`), `Qeyd vərəqi` (`note`), `Mətn` (`text`).
- **Stil & Dəqiqlik:** 8 rəng, 3 qalınlıq, düz/qırıq/nöqtəli xətt, 3 dolğu şəffaflığı, **Snap (yapışma)**: `Alt` müvəqqəti söndürür, `Shift` 45° bucaq addımı, `F8` 90° ortoqonal rejim. 50 addımlıq Undo tarixçəsi.
- **Yaddaş & Paylaşım:** Çizgilər hər istifadəçi üçün ayrıca `localStorage` açarında saxlanır (`bcg.drawings.<user>`) və **Paylaşım linki** yaradanda linkə daxil edilir.

### 6.5 Alt Cədvəl (`#drawer`), İmport, İxrac, Paylaşım, Qeydlər & Sistem Alətləri
- **Alt Açılan Cədvəl (`#drawer`):** 3 tab — `Layihələr`, `Seqmentlər` (yekun cəm sətri ilə), `Podratçılar` (`contractors`) + sağda canlı **kursor koordinatı (`#cursorCoords`)**.
- **İmport (`#importModal` — `.kmz`, `.kml`, `.geojson`, `.json`):**
  - Admin 4 kateqoriyadan birini (`BCG`, `NİİM`, `Azərconnect`, `Digər`) seçir; qeyri-admin istifadəçilər yalnız `Digər` bölməsinə yükləyir.
  - Seçimlər: Layihə növü (`Avtomatik` / `Magistral Xətt` / `Nöqtə-Antena`) və Poliqon görünüşü (`Fayldakı kimi` / `İçi dolu` / `İçi boş — yalnız sərhəd xətti`).
- **Çap & İxrac (`#printBtn` / `#saveMenu`):** Xəritənin **PDF** və **KMZ** ixracı.
- **Paylaşım Linkləri (`#shareModal`):** 7 gün / 30 gün / Müddətsiz müddətli, oxuma-rejimli paylaşım linkləri (çizgilərlə birlikdə `share_links` cədvəlində saxlanır).
- **Qeydlər (`#notesModal`), Redaktə (`#editModal`), Sürət & Yaddaş (`#storageModal`):** `localStorage` doluluğunu (5 MB limiti) göstərir və layihələri silmədən köhnə keş/jurnalları təmizləyir (`#cleanCacheBtn`).
- **5 Tema & 3 Dil:** `THEMES` (`light`, `dark`, `ocean`, `forest`, `graphite`) + `AZ / EN / RU` (`js/i18n.js`) + `Qısa İstifadə Bələdçisi` (`#quickGuideModal` — 4 rejimin hər biri üçün) + PWA quraşdırma düyməsi (`#installPwaBtn`).
