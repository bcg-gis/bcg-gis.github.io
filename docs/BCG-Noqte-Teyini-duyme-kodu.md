# Avicom proqramına "BCG xəritəsində işlə" düyməsi

## Nə üçündür?
BCG əməkdaşı Avicom proqramında antena nöqtəsini açır. Aşağıdakı **"BCG üçün mal-material"** hissəsində bir düymə olur: **📍 BCG xəritəsində işlə**. Düyməyə basanda BCG-nin xəritəsi **ayrıca pəncərədə** açılır və birbaşa həmin nöqtəyə yaxınlaşır. BCG əməkdaşı kabel, elektrik və dirəkləri orada çəkir, materialları yazıb **Göndər** basır. Bu məlumatlar **yalnız BCG bazasına** düşür.

**Avicom tərəfində heç nə dəyişmir:**
- Sizin proqramınız, məlumatlarınız və Excel ixracınız əvvəlki kimi qalır.
- BCG sizin bazanıza, parollarınıza və ya istifadəçilərinizə heç bir giriş istəmir.
- Bu düymə sadəcə bir link açır.

---

## Sizdən nə tələb olunur — 1 addım

Proqramınızı yaradan AI-yə (və ya proqramçıya) **aşağıdakı tapşırığı və kodu olduğu kimi** verin.

### Tapşırıq mətni (kopyalayıb AI-yə yapışdırın)

> Antena nöqtəsinin səhifəsində, aşağıdakı **"BCG üçün mal-material"** hissəsinə **"📍 BCG xəritəsində işlə"** adlı düymə əlavə et.
> Düyməyə basanda aşağıdakı `openBcgNoqteTeyini` funksiyasını çağır və ona həmin nöqtənin bu 4 dəyərini ötür:
> - `lat` — nöqtənin enliyi (məs. 40.40930)
> - `lng` — nöqtənin uzunluğu (məs. 49.86710)
> - `ref` — nöqtənin nömrəsi / adı (siyahıda göründüyü kimi)
> - `project` — layihənin adı
>
> Funksiyanın kodunu olduğu kimi saxla, dəyişmə. Nöqtənin koordinatı yoxdursa, düymə passiv (boz) olsun. Başqa heç nəyi dəyişmə.

### Kod

```html
<!-- Düymə (nöqtə səhifəsinin "BCG üçün mal-material" hissəsində) -->
<button type="button" class="bcg-btn"
  onclick="openBcgNoqteTeyini({ lat: NOQTE_LAT, lng: NOQTE_LNG, ref: NOQTE_NOMRESI, project: LAYIHE_ADI })">
  📍 BCG xəritəsində işlə
</button>

<script>
  /* BCG Nöqtə Təyini — BCG xəritəsini ayrıca pəncərədə açır.
     p = { lat: number, lng: number, ref: "nöqtə nömrəsi", project: "layihə adı" } */
  function openBcgNoqteTeyini(p) {
    var u = new URL("https://bcg-gis.github.io/noqte-teyini.html");
    if (p && isFinite(p.lat) && isFinite(p.lng)) u.searchParams.set("at", Number(p.lng).toFixed(6) + "," + Number(p.lat).toFixed(6));
    if (p && p.ref) u.searchParams.set("ref", String(p.ref));
    if (p && p.project) u.searchParams.set("prj", String(p.project));
    u.searchParams.set("src", "Avicom");
    var w = window.open(u.toString(), "bcgNoqteTeyini", "popup=yes,width=1280,height=820");
    if (w) { try { w.opener = null; } catch (e) {} w.focus(); }
    else { location.href = u.toString(); } // brauzer pəncərəni bloklayıbsa eyni səhifədə açır
  }
</script>

<style>
  .bcg-btn { background:#0891b2; color:#fff; border:0; border-radius:8px; padding:9px 14px; font-weight:700; cursor:pointer; }
  .bcg-btn:hover { background:#0e7490; }
  .bcg-btn:disabled { background:#94a3b8; cursor:not-allowed; }
</style>
```

`NOQTE_LAT`, `NOQTE_LNG`, `NOQTE_NOMRESI`, `LAYIHE_ADI` sözlərinin yerinə AI özü sizin proqramdakı uyğun sahələri qoyacaq.

---

## Necə yoxlamaq olar

1. Avicom proqramında koordinatı olan istənilən nöqtəni açın.
2. **📍 BCG xəritəsində işlə** düyməsinə basın.
   - Kompüterdə ayrıca pəncərə açılır, telefonda isə yeni səhifə.
3. BCG giriş səhifəsi çıxır. Burada **BCG əməkdaşı öz BCG hesabı** ilə girir. Hesabı BCG admini verir, bir dəfə girmək kifayətdir.
4. Xəritə həmin nöqtəyə yaxınlaşmalıdır. Yuxarıda **🔗 Avicom › nöqtənin nömrəsi** yazılmalıdır.

Bu 4 addım düz işləyirsə, quraşdırma tamamdır.

**Yoxlamaq üçün hazır link** (düymə hələ yoxdursa, brauzerdə açıb baxa bilərsiniz):
```
https://bcg-gis.github.io/noqte-teyini.html?at=49.867100,40.409300&ref=TEST-1&src=Avicom&prj=Test
```

## Tez-tez suallar

- **Koordinatı tərs göndərsək (lat, lng) nə olar?** Problem yoxdur, BCG sistemi Azərbaycan üçün tərs gələn koordinatı özü düzəldir.
- **Avicom əməkdaşlarına BCG hesabı lazımdırmı?** Xeyr. Bu düymədən yalnız BCG əməkdaşları istifadə edir.
- **Bizim Excel ixracı dəyişirmi?** Xeyr, heç nə dəyişmir.
- **Problem olsa kimə müraciət edək?** BCG tərəfindən Turan Bağırova.
