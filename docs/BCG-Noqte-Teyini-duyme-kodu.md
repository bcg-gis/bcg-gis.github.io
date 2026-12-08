# Avicom proqramına "BCG xəritəsində işlə" düyməsi (v2 — Avicom girişi ilə)

## Nə üçündür?
BCG əməkdaşı Avicom proqramında antena nöqtəsini açır. Aşağıdakı **"BCG üçün mal-material"** hissəsində **📍 BCG xəritəsində işlə** düyməsi olur. Basanda BCG-nin xəritəsi **ayrıca pəncərədə** açılır və həmin nöqtəyə yaxınlaşır. Kabel, elektrik və dirəklər orada çəkilir, **Göndər** basılanda məlumat **yalnız BCG bazasına** düşür.

**Ayrıca parol lazım deyil:** Avicom-a hansı hesabla girilibsə, BCG xəritəsinə də həmin hesabla avtomatik girilir. BCG düymədən gələn girişi Avicom-un öz Supabase serverində yoxlayır.

**Avicom tərəfində heç nə dəyişmir.** Proqramınız, bazanız və Excel ixracınız əvvəlki kimi qalır. BCG sizin parollarınızı görmür və bazanıza yazmır.

---

## Sizdən nə tələb olunur

Proqramınızı yaradan AI-yə **aşağıdakı tapşırığı və kodu olduğu kimi** verin.

### Tapşırıq mətni (kopyalayıb AI-yə yapışdırın)

> Antena nöqtəsinin səhifəsində, aşağıdakı **"BCG üçün mal-material"** hissəsinə **"📍 BCG xəritəsində işlə"** adlı düymə əlavə et.
> Düyməyə basanda aşağıdakı `openBcgNoqteTeyini` funksiyasını çağır və ona həmin nöqtənin bu dəyərlərini ötür:
> - `lat` — enlik, `lng` — uzunluq
> - `ref` — nöqtənin nömrəsi / adı (siyahıda göründüyü kimi)
> - `project` — layihənin adı
>
> Həmçinin aşağıdakı `message` dinləyicisini proqrama **bir dəfə** (bütün səhifələr üçün) əlavə et. Orada `supabase` əvəzinə proqramın **mövcud Supabase client** dəyişənini işlət.
> Kodun məntiqini dəyişmə: token yalnız `https://bcg-gis.github.io` ünvanına göndərilməlidir. Nöqtənin koordinatı yoxdursa, düymə passiv (boz) olsun.

### Kod

```html
<!-- 1) Düymə — nöqtə səhifəsinin "BCG üçün mal-material" hissəsində -->
<button type="button" class="bcg-btn"
  onclick="openBcgNoqteTeyini({ lat: NOQTE_LAT, lng: NOQTE_LNG, ref: NOQTE_NOMRESI, project: LAYIHE_ADI })">
  📍 BCG xəritəsində işlə
</button>

<script>
  var BCG_ORIGIN = "https://bcg-gis.github.io";

  /* 2) BCG xəritəsini ayrıca pəncərədə açır */
  function openBcgNoqteTeyini(p) {
    var u = new URL(BCG_ORIGIN + "/noqte-teyini.html");
    if (p && isFinite(p.lat) && isFinite(p.lng)) u.searchParams.set("at", Number(p.lng).toFixed(6) + "," + Number(p.lat).toFixed(6));
    if (p && p.ref) u.searchParams.set("ref", String(p.ref));
    if (p && p.project) u.searchParams.set("prj", String(p.project));
    u.searchParams.set("src", "Avicom");
    var w = window.open(u.toString(), "bcgNoqteTeyini", "popup=yes,width=1280,height=820");
    if (w) w.focus();
    else alert("Brauzer pəncərəni blokladı — bu sayt üçün açılan pəncərələrə icazə verin.");
  }

  /* 3) BCG pəncərəsi soruşanda — giriş etmiş istifadəçinin tokenini YALNIZ BCG saytına göndərir */
  window.addEventListener("message", async function (e) {
    if (e.origin !== BCG_ORIGIN || !e.data || e.data.type !== "BCG_AUTH_REQUEST") return;
    var res = await supabase.auth.getSession(); // ← proqramın mövcud Supabase client-i
    var token = res && res.data && res.data.session ? res.data.session.access_token : null;
    e.source.postMessage({ type: "BCG_AUTH", token: token }, BCG_ORIGIN);
  });
</script>

<style>
  .bcg-btn { background:#0891b2; color:#fff; border:0; border-radius:8px; padding:9px 14px; font-weight:700; cursor:pointer; }
  .bcg-btn:hover { background:#0e7490; }
  .bcg-btn:disabled { background:#94a3b8; cursor:not-allowed; }
</style>
```

`NOQTE_LAT`, `NOQTE_LNG`, `NOQTE_NOMRESI`, `LAYIHE_ADI` sözlərinin yerinə AI özü proqramdakı uyğun sahələri qoyacaq.

**Təhlükəsizlik:** token yalnız `https://bcg-gis.github.io` saytına və yalnız o sayt soruşanda göndərilir. BCG tokeni sizin parolunuzla yox, Avicom-un serverində yoxlayır və heç yerdə saxlamır.

---

## BCG-yə nə lazımdır (bir dəfə)

BCG adminlərinə bunları verin:
1. **Avicom Supabase layihəsinin URL-i**, məsələn `https://xxxx.supabase.co`.
2. **Avicom-un publishable (anon) açarı.** Bu, saytınızın kodunda onsuz da açıq görünən açardır.
   ⚠️ **service_role** açarını VERMƏYİN, o lazım deyil.
3. **BCG əməkdaşlarına hansı emaillərlə hesab açdığınız**, məsələn hamısı `@bcg.az` ilə bitir, ya da email siyahısı. BCG-yə yalnız bu hesablar buraxılacaq.

## Necə yoxlamaq olar

1. Avicom-a BCG əməkdaşının hesabı ilə girin. Koordinatı olan nöqtəni açıb **📍 BCG xəritəsində işlə** basın.
2. Ayrıca pəncərədə qısa müddət **"🔗 Avicom hesabı ilə giriş yoxlanılır…"** yazısı görünür, sonra BCG xəritəsi parolsuz açılır.
3. Xəritə nöqtəyə yaxınlaşır, yuxarıda **🔗 Avicom › nöqtənin nömrəsi** yazılır.

Problem olsa, BCG tərəfindən Turan Bağırova müraciət edin.
