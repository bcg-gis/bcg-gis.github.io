# BCG Nöqtə Təyini — Avicom proqramı üçün düymə

Bu düymə antena dirəyinin yanında durur. Basılanda **BCG-nin Nöqtə Təyini xəritəsi ayrıca pəncərədə** açılır, xəritə həmin dirəyə yaxınlaşır. Kabel, elektrik və mal-material BCG sistemində yazılır və **BCG bazasına** düşür. Sizin proqramınızın məlumatları və Excel ixracı dəyişmir.

- İstifadəçi BCG hesabı ilə bir dəfə girir (hesabları BCG admini açır).
- Kompüterdə ayrıca pəncərə, telefonda yeni səhifə kimi açılır.
- Saytınızın bazasına, parollarına və ya başqa məlumatına heç bir giriş lazım deyil.

---

## 1) AI-yə veriləcək tapşırıq (olduğu kimi kopyalayın)

> Antena nöqtəsinin səhifəsində, aşağıdakı **BCG üçün mal-material** hissəsinə **"📍 BCG xəritəsində işlə"** adlı düymə əlavə et. Düyməyə basanda aşağıdakı `openBcgNoqteTeyini` funksiyasını çağır və ona dirəyin **enlik (lat)**, **uzunluq (lng)**, **dirək nömrəsi/adı** və **layihə adı** dəyərlərini ötür. Funksiyanı olduğu kimi saxla, başqa heç nəyi dəyişmə. Düymə yalnız dirəyin koordinatı olanda aktiv olsun.

## 2) Kod

```html
<!-- Düymə nümunəsi (dirək kartının içində) -->
<button type="button" class="bcg-btn"
  onclick="openBcgNoqteTeyini({ lat: 40.40930, lng: 49.86710, ref: 'AD-125', project: 'Bakı 5G' })">
  📍 BCG xəritəsində işlə
</button>

<script>
  /* BCG Nöqtə Təyini — ayrıca xəritə pəncərəsində açır.
     p = { lat: number, lng: number, ref: "dirək nömrəsi", project: "layihə adı" } */
  function openBcgNoqteTeyini(p) {
    var SIRKET = "Avicom";
    var u = new URL("https://bcg-gis.github.io/noqte-teyini.html");
    if (p && isFinite(p.lat) && isFinite(p.lng)) u.searchParams.set("at", Number(p.lng).toFixed(6) + "," + Number(p.lat).toFixed(6));
    if (p && p.ref) u.searchParams.set("ref", String(p.ref));
    if (p && p.project) u.searchParams.set("prj", String(p.project));
    u.searchParams.set("src", SIRKET);
    var w = window.open(u.toString(), "bcgNoqteTeyini", "popup=yes,width=1280,height=820");
    if (w) { try { w.opener = null; } catch (e) {} w.focus(); }
    else { location.href = u.toString(); } // popup bloklanıbsa eyni səhifədə aç
  }
</script>

<style>
  .bcg-btn { background:#0891b2; color:#fff; border:0; border-radius:8px; padding:8px 12px; font-weight:700; cursor:pointer; }
  .bcg-btn:hover { background:#0e7490; }
</style>
```

## 3) Linkin quruluşu (məlumat üçün)

```
https://bcg-gis.github.io/noqte-teyini.html?at=49.867100,40.409300&ref=AD-125&src=Avicom&prj=Bakı%205G
```

| Parametr | Mənası | Məcburi? |
|---|---|---|
| `at` | `uzunluq,enlik` (lng,lat). Tərs göndərilsə də BCG Azərbaycan üçün avtomatik düzəldir | Bəli |
| `ref` | Dirəyin nömrəsi / adı — BCG-də alt qovluq adı olur | Tövsiyə |
| `src` | Şirkət adı | Tövsiyə |
| `prj` | Layihə adı | Xeyr |

## 4) Yoxlama

Düyməyə basın → ayrıca pəncərədə BCG açılır → BCG hesabı ilə girin → xəritə dirəyə yaxınlaşır, yuxarıda "dirək AD-125 açıldı" yazılır → **+** ilə nöqtə/xətt əlavə edib **"Nöqtə təyinini bazaya göndər"** basın.
