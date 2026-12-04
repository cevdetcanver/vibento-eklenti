// =====================================================================
// eklenti/vibento/hooks/kart-mantik.mjs — pencere kartlarının saf mantığı (docs/sozlesme-pencere-kartlari.md).
//
// Yanıt metnini parçalara ayırır: düz metin, kart satırları (`**Pencere · Ajan · SORU · kimlik:** metin`), kapanış. Çizim kart.tsx'te; burada motor yok, atmaz.
// Kuşkuda null döner: satıra dokunulmaz, çünkü motora dokunan her satır eklenti çerçevesi alır.
// Değişmez: dolu hiçbir satır kaybolmaz. Katlanan yalnız bilinen, zararsız kapanış satırıdır; gerisi görünür kalır (tarama Ek 11 O2).
// =====================================================================

export const KART_DEPO_ANAHTARI = 'vibento.kart';
const KAYNAK_TAVANI = 100;
const AD_TAVANI = 200;
// Motor bir çizimde 100 000 karakter çizer ve kapanış en sonda; yaklaşan yanıta dokunulmaz, istek düşmesin (tarama Ek 11 D9).
const METIN_TAVANI = 90_000;
const KATLANAN_TAVAN = 300;

const ETIKET_SATIRI = /^\*\*([^*·\n]{1,200}?) · ([^*·\n]{1,120}?) · (SORU|ONAY İSTİYOR|BİLGİ)(?: · ([0-9a-f]{6}))?:\*\*[ \t]*(.*)$/u;
// Kit biçimi "**Senden istediğim:** …"; model bağlam daraltmasından sonra kalınlığı bazen düşürüyor ya da iki noktayı kalının dışına koyuyor
// (7 Kas, Panel › Linkedin gerçek yanıtı: birkaç yanıt boyunca düğme çıkmadı). Üç yazım da satırdır: kalın, kalınsız, "**Senden istediğim**:".
// Baştaki boşluk da tolere edilir; satır içinde geçen söz yine satır değildir. Sunucu tarafı (`onaylar/soru-okuma.ts`) zaten böyle okuyordu.
const SENDEN = /^[ \t]*(?:\*\*)?Senden istediğim(?:\*\*)?:(?:\*\*)?[ \t]*(.*)$/u;
// "Senden istediğim" başka pencereden geliyorsa onun etiketiyle başlar (docs/sozlesme-pencere-kartlari.md karar 9).
// Model satırın içinde kalın işaretini bazen yazmıyor (4 Kas gerçek deneme): iki biçim de etikettir, doğrulama yine ad ve kimlikte.
const SORU_ETIKETI = /^(?:\*\*)?([^*·\n]{1,200}?) · ([^*·\n]{1,120}?) · (SORU|ONAY İSTİYOR|BİLGİ)(?: · ([0-9a-f]{6}))?:(?:\*\*)?[ \t]*/u;
const GORUNMEZ = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u;
// Emojinin kendi birleştiricileri içerik saklamaz (5 Kas gerçek yanıt): yalnız geçerli emoji dizisinin içinde görünmez sayılmaz; art arda bağ ya da sonda bağ bilgi taşıyabilir, kapıda kalır (tarama Ek 21 D2).
const EMOJI_DIZISI = /\p{Extended_Pictographic}\p{Emoji_Modifier}?\uFE0F?(?:\u200D\p{Extended_Pictographic}\p{Emoji_Modifier}?\uFE0F?)*/gu;
const EMOJI_BAGI = /[\uFE0F\u200D]/gu;
const gorunmezVar = (s) => GORUNMEZ.test(s.replace(EMOJI_DIZISI, (d) => d.replace(EMOJI_BAGI, '')));
const GORUNMEZ_HEPSI = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
const SORU_YASAK = /[<>`~]/;
// Dosya adı çoğunlukla ters tırnakla yazılıyor (4 Kas gerçek yanıt). Satır içi çift içeriği gizlemez; içi yine denetlenir, çift olmayan tırnak yasak.
const TIRNAK_CIFTI = /`([^`\n]{1,200})`/g;
const tirnaksiz = (s) => s.replace(TIRNAK_CIFTI, '$1');
const soruYasakMi = (s) => SORU_YASAK.test(tirnaksiz(s));
// Türkçe ek apostrofla yazılıyor ("Google'u bekleyelim", 4 Kas gerçek yanıt).
const SECENEK_ETIKETI = /^[\p{L}\p{N} '\u2019-]{1,40}$/u;
const SECENEK_SATIRI = /^(.{1,400}?)\s*\[([^[\]]{1,300})\]\s*[.?!]?\s*$/u;
const NUMARA = /^\d{1,2}[.)]\s+/u;
// Basınca "7A9Z ret" giderse kanca onu onay kararı okur: etiket karar kalıbı taşımaz (tarama Ek 21 D5).
const ETIKET_KARAR = /^\S{4}\s+(?:onay|ret)(?:\s|$)/iu;
// Metinde harf yoksa düğmenin sorusu yoktur (tarama Ek 21 O1).
const EN_AZ_METIN = /\p{L}/u;

const EVET_HAYIR = /\bevet\s*(?:\/|ya da|veya)\s*hayır\s*[.?!]?\s*$/iu;
// Soru ile İz arasında yalnız bilinen Park satırı ayrılır (4 Kas gerçek yanıt). İzin listesi: serbest etikette asıl içerik düğmenin dışına kaçar (tarama Ek 18 O1).
const PARK_SATIRI = /^(?:\*\*)?Park(?: \(konuşulacak\))?:(?:\*\*)?/u;
const PARK_TAVANI = 3;
const SINIF_ADI = /ONAY|SORU|BİLGİ/u;
// & yalnız karakter kodu biçimindeyken yasak ("Kişiler & Jargonlar" düz yazıdır, &#63; soru işaretini saklar).
const ARA_YASAK = /&(?:#|[\p{L}\p{N}]+;?)|[\[\uFF3B\uFF3D\p{Zl}\p{Zp}]|evet|hay[ıI]r/iu;
const EN_COK_SORU = 6;
const EN_COK_SECENEK = 6;
// "**İz:**", "**İz**:" ve kalınsız "İz:" (7 Kas; SENDEN ile aynı tolerans).
const IZ = /^[ \t]*(?:\*\*)?İz(?:\*\*)?:(?:\*\*)?/u;
const KAPANIS_BASI = /^(\*\*)?(Güven:|Kural hatırlatması:|Dayanak:|Hesap defteri:|Hatırlatma:|Beklerken:)/u;
const KOD_ACILIS = /^([ \t]*)(`{3,}|~{3,})([^`\n]*)$/;
const KOD_KAPANIS = /^[ \t]*(`{3,}|~{3,})[ \t]*$/;
const KOD_KUTU_TAVANI = 200;
const SORU_SATIR_TAVANI = 400;
// Bunu geçen metin soru işareti taşımak zorunda: soru işaretsiz uzun metin emirdir, tek tıkla evet verilmez (tarama Ek 20 O1).
const UZUN_METIN = 200;
const ETIKET_ICI = /· (?:SORU|ONAY İSTİYOR|BİLGİ)(?: · [0-9a-f]{6})?:/u;
const SORU_ISARETI = /[?\uFF1F\u061F\uFE56\uFE16\u2047-\u2049\u037E\u055E\u1367\uA60F\u2753\u2754\u2E2E\u00BF]/g;
const KOD_TEMIZLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}]|[^\P{Cc}\t\n]/gu;

/** Çit kapanıyor mu: aynı karakter, en az açılış kadar uzun. Kart ve kod kutusu aynı kuralı izler (tarama D1). */
const citKapanirMi = (satir, cit) => {
  const k = KOD_KAPANIS.exec(satir);
  return k !== null && k[1][0] === cit[0] && k[1].length >= cit.length;
};
const soruSayisi = (metin) => (metin.match(SORU_ISARETI) ?? []).length;

const anahtar = (ad) => String(ad).normalize('NFKC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr');

/** "yok", "yok; bitince sorarım" istek değil; soru işareti varsa istektir ("yok, ama çıkayım mı?"). */
const istekYok = (metin) => {
  const m = metin.trim();
  if (m.length === 0) return true;
  return /^yok(?:\b|[.;,:])/iu.test(m) && !m.includes('?');
};

/** Katlanabilir mi: yalnız içeriği bilinen kısa satırlar. Dolu Hesap defteri, dolu Hatırlatma, Beklerken ve sıra dışı Güven görünür kalır. */
function katlanirMi(satir) {
  const s = satir.trim();
  if (s.length > KATLANAN_TAVAN || s.includes('?')) return false;
  if (/^(\*\*)?Güven:(\*\*)?\s*%?\d{1,3}%?\s*$/u.test(s)) return true;
  if (/^(\*\*)?Dayanak:/u.test(s)) return true;
  if (/^(\*\*)?Kural hatırlatması:/u.test(s)) return true;
  if (/^\*\*(Hesap defteri|Hatırlatma):\*\*\s*yok\.?\s*$/iu.test(s)) return true;
  return false;
}

/**
 * Soruyu izleyen satırlarda sondan Park satırlarını ayırır: soruya karışınca düğme bütün soru için kapanıyordu.
 * Sorudaki kapılar burada da geçerli, uzunluk düzenli ifadelerden önce (tarama Ek 18 O3, O4). Soru ya da seçenek taşıyan satır ayrılmaz: ekrandaki soru sayısı düğmeyle tutsun (Ek 13 O1).
 * @param {string[]} satirlar
 * @returns {number} soruya kalan satır sayısı
 */
function araSatirKes(satirlar) {
  let kes = satirlar.length;
  let park = 0;
  for (let i = satirlar.length - 1; i >= 0; i -= 1) {
    const s = satirlar[i].trim();
    if (s === '') continue;
    if (park === PARK_TAVANI) break;
    if (s.length > SORU_SATIR_TAVANI || !PARK_SATIRI.test(s) || gorunmezVar(s) || soruYasakMi(s) || soruSayisi(s) > 0 || ARA_YASAK.test(s) || SINIF_ADI.test(s)) break;
    park += 1;
    kes = i;
  }
  return kes;
}

/**
 * Kapanış bloğunu ayırır. Blok ancak yanıtın sonunda, `**İz:**` son dolu satırken geçerlidir; yazılırken (akış) ya da biçim dışıysa null.
 * @param {string[]} satirlar
 * @returns {{ bas: number, soru: string, gorunur: string, ayrinti: string } | null} istek yoksa da null
 */
function kapanisBul(satirlar) {
  let son = satirlar.length - 1;
  while (son >= 0 && satirlar[son].trim() === '') son -= 1;
  if (son < 0 || !IZ.test(satirlar[son])) return null;
  let senden = -1;
  for (let i = son - 1; i >= 0; i -= 1) {
    if (SENDEN.test(satirlar[i])) { senden = i; break; }
  }
  if (senden < 0) return null;
  const ilk = SENDEN.exec(satirlar[senden])?.[1] ?? '';
  const ara = satirlar.slice(senden + 1, son);
  // Düğme kalan soruya çıkmıyorsa ayırmanın faydası yok, satır soruda kalır: istek kırmızıdan çıkmasın (tarama Ek 18 O6).
  const aday = araSatirKes(ara);
  const kisa = [ilk, ...ara.slice(0, aday)].join('\n').trim();
  const kisaEtiket = SORU_ETIKETI.exec(kisa);
  const kisaGovde = kisaEtiket && temizAd(kisaEtiket[1]) && temizAd(kisaEtiket[2]) ? kisa.slice(kisaEtiket[0].length).trim() : kisa;
  const kes = aday < ara.length && secenekCoz(kisaGovde) ? aday : ara.length;
  const soru = [ilk, ...ara.slice(0, kes)].join('\n').trim();
  // Eşitlik anahtarı ara satırı da görür: aynı soru başka ara satırla yeni sorudur (tarama Ek 18 O5).
  const tam = [ilk, ...ara].join('\n').trim();
  if (istekYok(soru)) return null;
  let bas = senden;
  for (let i = senden - 1; i >= 0; i -= 1) {
    if (satirlar[i].trim() === '') continue;
    if (!KAPANIS_BASI.test(satirlar[i])) break;
    bas = i;
  }
  const blok = satirlar.slice(bas, senden).filter((s) => s.trim() !== '');
  const gorunur = [...blok.filter((s) => !katlanirMi(s)), ...ara.slice(kes).filter((s) => s.trim() !== '')].join('\n');
  const ayrinti = [...blok.filter(katlanirMi), satirlar[son]].join('\n');
  const e = SORU_ETIKETI.exec(soru);
  const pencere = e ? temizAd(e[1]) : '';
  const ajan = e ? temizAd(e[2]) : '';
  const govdeSoru = e ? soru.slice(e[0].length).trim() : soru;
  if (e && pencere && ajan && govdeSoru) {
    return { bas, soru: govdeSoru, tam, gorunur, ayrinti, kaynak: { pencere, ajan, etiket: e[3], kimlik: e[4] ?? null } };
  }
  return { bas, soru, tam, gorunur, ayrinti, kaynak: null };
}

/**
 * Sorudan düğmeler. Düğme yalnız açık biçimde çıkar, tahmin edilmez; kuşkuda null, cevap yazılır (tarama Ek 12).
 * Tek satır `... evet/hayır`; ya da her soru kendi satırında `[A | B]` tek seçim, `[A + B]` çoklu seçim. En çok bir giriş satırı.
 * Etiket kişinin sözü olarak gideceği için kısa ve düz yazı olmak zorunda. Görünmez karakter ya da biçimlendirme taşıyan soruda düğme yok: görünen ile okunan ayrılmasın.
 * @param {unknown} soru
 * Numaralı karışık soruda biçim dışı satır düğmesiz kalır (`secenekler` boş), öbürleri numarasıyla düğme alır; en az bir düğmeli satır gerekir (5 Kas gerçek yanıt: dışa dokunan adım düz sorulurken yanındaki seçim de düğmesiz kalıyordu).
 * @returns {{ metin: string, secenekler: string[], coklu: boolean }[] | null}
 */
export function secenekCoz(soru) {
  if (typeof soru !== 'string' || soru.length === 0) return null;
  const satirlar = soru.split('\n').map((s) => s.trim()).filter((s) => s.length > 0);
  if (satirlar.some((s) => s.length > SORU_SATIR_TAVANI || gorunmezVar(s) || soruYasakMi(s))) return null;
  // Ters tırnak düz çizilir: numara, pencere etiketi ve evet/hayır tırnak ardına saklanıp kapılardan geçmesin (tarama Ek 18 ek tur N1-N3).
  const duzSatirlar = satirlar.map(tirnaksiz);
  if (duzSatirlar.some((s, i) => SORU_ETIKETI.test(s) || ETIKET_ICI.test(s) || (/^\d{1,2}[.)]\s/.test(s) && !/^\d{1,2}[.)]\s/.test(satirlar[i])))) return null;
  if (satirlar.length === 1 && EVET_HAYIR.test(satirlar[0]) && !/^\d{1,2}[.)]\s/.test(satirlar[0])) {
    const metin = satirlar[0].replace(EVET_HAYIR, '').trim();
    if (metin.length === 0 || soruSayisi(metin) > 1 || (metin.length > UZUN_METIN && soruSayisi(metin) === 0)) return null;
    return [{ metin, secenekler: ['Evet', 'Hayır'], coklu: false }];
  }
  const govde = satirlar.length > 1 && !SECENEK_SATIRI.test(satirlar[0]) && !/^\d{1,2}[.)]\s/.test(satirlar[0]) ? satirlar.slice(1) : satirlar;
  if (govde.length === 0 || govde.length > EN_COK_SORU) return null;
  // Atılan giriş satırı soru taşıyorsa ekrandaki soru sayısı düğmeyle tutmaz: tek tık başka soruya evet sayılabilir (tarama O1).
  if (govde.length < satirlar.length && (soruSayisi(satirlar[0]) > 0 || satirlar[0].includes('[') || EVET_HAYIR.test(duzSatirlar[0]))) return null;
  // Düğme satırı 1, 2 diye gider: yazılı numara başka olursa cevap yanlış soruya okunur (tarama O2).
  const numaralar = govde.map((s) => /^(\d{1,2})[.)]\s+/u.exec(s));
  if (numaralar.some((n) => n !== null) && numaralar.some((n, i) => n === null || Number(n[1]) !== i + 1)) return null;
  const sorular = [];
  for (const [i, s] of govde.entries()) {
    // Numaralı satırda evet/hayır da sorudur (4 Kas gerçek yanıt: "2. ... evet/hayır" bütün soruyu düğmesiz bırakmıştı).
    const numara = numaralar[i];
    if (numara && EVET_HAYIR.test(s)) {
      const metin = s.slice(numara[0].length).replace(EVET_HAYIR, '').trim();
      if (metin.length === 0 || soruSayisi(metin) > 1 || (metin.length > UZUN_METIN && soruSayisi(metin) === 0)) return null;
      sorular.push({ metin, secenekler: ['Evet', 'Hayır'], coklu: false });
      continue;
    }
    const e = SECENEK_SATIRI.exec(numara ? s.slice(numara[0].length) : s);
    const coklu = e ? e[2].includes(' + ') : false;
    const secenekler = e ? e[2].split(coklu ? ' + ' : ' | ').map((x) => x.trim()) : [];
    const gecerli = e !== null && EN_AZ_METIN.test(e[1]) && soruSayisi(e[1]) <= 1 && !(e[1].length > UZUN_METIN && soruSayisi(e[1]) === 0)
      && secenekler.length >= 2 && secenekler.length <= EN_COK_SECENEK && secenekler.every((x) => SECENEK_ETIKETI.test(x) && !ETIKET_KARAR.test(x))
      && new Set(secenekler.map(anahtar)).size === secenekler.length;
    if (gecerli) { sorular.push({ metin: e[1].trim(), secenekler, coklu }); continue; }
    // Yalnız numaralı listede: satır yazı olarak kalır, numarası korunur. Uzun satır emir sayılır, liste düğme almaz (tarama Ek 21 O1).
    if (!numara || s.length - numara[0].length > UZUN_METIN) return null;
    sorular.push({ metin: s.slice(numara[0].length).trim(), secenekler: [], coklu: false });
  }
  const dugmeli = sorular.filter((q) => q.secenekler.length > 0);
  if (dugmeli.length === 0) return null;
  // Yanında düz satır varsa düğme kendi sorusunu taşımalı: düğme düz satırın cevabı sanılmasın (tarama Ek 21 O1).
  if (dugmeli.length < sorular.length && dugmeli.some((q) => soruSayisi(q.metin) === 0)) return null;
  return sorular;
}

/**
 * Düğmeler çizilince soru satır satır çizilir; `secenekCoz`un atladığı giriş satırı burada kalır, dolu hiçbir satır kaybolmaz.
 * @param {unknown} soru
 * @param {unknown[] | null} sorular
 * @returns {string}
 */
export function soruGirisi(soru, sorular) {
  if (!sorular) return '';
  const satirlar = String(soru ?? '').split('\n').map((s) => s.trim()).filter((s) => s.length > 0);
  return satirlar.length > sorular.length ? satirlar[0] : '';
}

/**
 * Düğmeyle giden metin: yalnız seçim. Soru metni gitmez, model onu zaten biliyor; soru kişinin sözü olarak geri dönerse başka pencerenin yazdığı talimat kişinin sözü olurdu (tarama Ek 12 Y1).
 * @param {string[][]} secimler soru başına seçilen etiketler
 * @returns {string}
 */
export function cevapMetni(secimler) {
  if (secimler.length === 1) return `${secimler[0].join(', ')}.`;
  // Düğmesiz satırın seçimi boş: yazılmaz, öbürlerinin numarası kaymaz.
  return `${secimler.flatMap((s, i) => (s.length > 0 ? [`${i + 1}: ${s.join(', ')}`] : [])).join('; ')}.`;
}

/** Tek soru ve tek seçimde basınca hemen gider; gerisi işaretlenir, "Gönder"le gider. */
/**
 * Düğme bu kartta çıkar mı. Yalnız son yanıt (`sonSoru`: Stop yazar, yeni istem siler; yeniden yüklemede boş). Başka pencereden geliyorsa doğrulanmış olmalı ve onay istemi olmamalı:
 * onay yalnız sitede. Mesaj gelen turda etiketsiz soruya düğme yok: pencere mesajı kendi sorusu gibi görünmesin (tarama Ek 12 Y2).
 * @param {{ tam: string, kaynak: { etiket: string } | null }} kapanis ara satırı da gören eşitlik anahtarı `tam`: sonSoru ve açık soru onu tutar
 * @param {{ dogrulandi: boolean } | null} kaynakBilgi
 * @param {string} sonSoru
 * @param {boolean} mesajliTur
 * @param {string} [acikSoru] mesaj geldiği anda açık olan, kişinin turunda sorulmuş soru: model aynen yineleyince düğme kalır (4 Kas gerçek deneme, tarama Ek 16 Y1)
 * @returns {boolean}
 */
export function dugmeIzni(kapanis, kaynakBilgi, sonSoru, mesajliTur, acikSoru = '') {
  if (!sonSoru || sonSoru !== kapanis.tam) return false;
  if (kapanis.kaynak) return kaynakBilgi?.dogrulandi === true && kapanis.kaynak.etiket !== 'ONAY İSTİYOR';
  return !mesajliTur || (acikSoru !== '' && acikSoru === kapanis.tam);
}

export const NEDEN_BICIM = 'Düğme biçiminde değil; yazarak cevapla.';
// "Yeniden sordur" denmez: soru kişinin turuna geçince kaynak işareti kaybolur, koruma kişinin eliyle kalkar (tarama Ek 20 D2).
export const NEDEN_MESAJ = 'Bu turda başka pencereden mesaj geldi, düğme yok; yazarak cevapla.';
// "Yazarak cevapla" denmez: kaynağı belli olmayan isteğe cevabı ürünün sesiyle önermek olur (tarama Ek 20 O2).
export const NEDEN_KISMI = 'Düğme yalnız kendi satırına; düğmesiz satırı yazarak cevapla.';
export const NEDEN_KAYNAK = 'Kaynak doğrulanamadı: bunu kimin yazdığı belli değil, düğme yok.';

/**
 * Düğme neden yok: kart söylemezse aynı pencerede rastgele görünür (4 Kas gerçek kullanım). Yalnız son yanıtta; eski satır ve akış sessiz.
 * Onay isteğinin kendi satırı var, burada söylenmez.
 * @param {{ tam: string, sorular: { secenekler?: string[] }[] | null, kaynak: { etiket: string } | null }} kapanis
 * @param {{ dogrulandi: boolean } | null} kaynakBilgi
 * @param {string} sonSoru
 * @param {boolean} mesajliTur
 * @param {string} [acikSoru]
 * @returns {string | null}
 */
export function dugmeYokNedeni(kapanis, kaynakBilgi, sonSoru, mesajliTur, acikSoru = '') {
  if (!sonSoru || sonSoru !== kapanis.tam) return null;
  if (kapanis.kaynak) {
    if (kapanis.kaynak.etiket === 'ONAY İSTİYOR' || kapanis.kaynak.etiket === 'BİLGİ') return null;
    if (kaynakBilgi?.dogrulandi !== true) return NEDEN_KAYNAK;
  } else if (mesajliTur && (acikSoru === '' || acikSoru !== kapanis.tam)) {
    // Biçimden önce: mesajlı turda asıl uyarı budur (tarama Ek 20 D1).
    return NEDEN_MESAJ;
  }
  if (!kapanis.sorular) return NEDEN_BICIM;
  return kapanis.sorular.some((q) => q.secenekler?.length === 0) ? NEDEN_KISMI : null;
}

/**
 * Stop'ta açık soru. Liste değil tek soru: eski bir metni yazdırarak düğme alınmasın (tarama Ek 16 Y1). Kişinin yeni istemi de siler (register).
 * Mesajlı turda başka soru açığı kapatır; mesajlı turun sorusu kişinin turunda yinelense de açık olmaz (Ek 16 O1).
 * @param {{ acikSoru?: string, soruMesajli?: string }} durum
 * @param {string} soru bu yanıtın etiketsiz kapanış sorusu, yoksa boş
 * @param {boolean} mesajli
 * @returns {{ acikSoru: string, soruMesajli: string }}
 */
export function acikSoruGuncelle(durum, soru, mesajli) {
  const acikSoru = durum?.acikSoru ?? '';
  const soruMesajli = durum?.soruMesajli ?? '';
  // Sorusuz biten mesajlı tur açık soruyu kapatmaz: kişi hâlâ o soruyu bekliyor, yeni bir şey sorulmadı (Ek 16 N4).
  if (mesajli) return !soru || soru === acikSoru ? { acikSoru, soruMesajli } : { acikSoru: '', soruMesajli: soru };
  return { acikSoru: soru && soru !== soruMesajli ? soru : '', soruMesajli };
}

/** Son yanıttaki kartı tanır: eski yanıtın düğmesi kalkar (Stop yazar, yeni istem siler). */
export const kartAnahtari = (p) => `${p.kimlik ?? ''}|${p.metin}`;

/**
 * @param {{ parcalar?: any[] } | null | undefined} plan
 * @returns {string[]}
 */
export function sonKartlarOku(plan) {
  return (plan?.parcalar ?? []).filter((p) => p.tur === 'kart' && p.etiket === 'SORU').map(kartAnahtari);
}

/**
 * Pencere kartında düğme: yalnız SORU, sunucunun teslim ettiği kaynakla eşleşen, son yanıttaki, tek sorulu kart.
 * ONAY İSTİYOR düğme almaz: onay isteyen pencere yalnız kendi talebinin kararını ya da kendi sohbetindeki sözü kabul eder.
 * @param {any} p
 * @param {{ dogrulandi?: boolean } | null | undefined} kaynakBilgi
 * @param {unknown} sonKartlar
 * @returns {boolean}
 */
export function kartDugmeIzni(p, kaynakBilgi, sonKartlar) {
  if (p.etiket !== 'SORU' || kaynakBilgi?.dogrulandi !== true) return false;
  if (!Array.isArray(p.sorular) || p.sorular.length !== 1 || !p.kimlik) return false;
  return Array.isArray(sonKartlar) && sonKartlar.includes(kartAnahtari(p));
}

/**
 * Kart ve kapanış cevapları tek mesajda. Yalnız kimlik ve seçim gider: soru metni de pencere adı da kişinin sözü olmaz, ad serbest metindir (tarama Ek 12 Y1, Ek 14 Y1).
 * @param {{ kimlik: string, secim: string[] }[]} kartlar
 * @param {string[][] | null} kapanis
 * @param {string | null} [kapanisKimlik] kapanış başka pencerenin sorusuysa onun kimliği
 * @returns {string}
 */
export function toplamCevap(kartlar, kapanis, kapanisKimlik = null) {
  if (kartlar.length === 0) return cevapMetni(kapanis ?? []);
  const parca = kartlar.map((k) => `${k.kimlik}: ${k.secim.join(', ')}`);
  if (kapanis && kapanis.length > 0) parca.push(`${kapanisKimlik ?? 'Bu pencere'}: ${cevapMetni(kapanis).replace(/\.$/, '')}`);
  return `${parca.join('; ')}.`;
}

/** Düz çizilen satırı saran kalın işareti ve satır içi ters tırnak çiftini atar; satır içindeki yıldızlara dokunmaz. */
export const duzMetin = (metin) => String(metin ?? '').replace(/^\*\*(.+)\*\*$/u, '$1').replace(TIRNAK_CIFTI, '$1');

/** Karta çizilen soruda görünmez ve yön karakteri kalmaz: görünen, okunanla aynı olsun. */
export const temizGoster = (metin) => String(metin ?? '').replace(GORUNMEZ_HEPSI, '');

/**
 * Metin parçasını yazı ve kod kutularına ayırır. Kartlı yanıtta Markdown kod bloğunda kopyalama ve kayma yok (4 Kas ölçümü), kutuyu kart çizer.
 * Kapanmamış ya da boş çit yazı kalır. Görünmez karakter ve denetim karakteri düşer: görünen ile kopyalanan aynı olsun.
 * @param {string} metin
 * @returns {({ tur: 'yazi', metin: string } | { tur: 'kod', kaynak: string, dil: string })[]}
 */
export function metinBol(metin) {
  const satirlar = String(metin ?? '').split('\n');
  /** @type {any[]} */
  const cikti = [];
  let yazi = [];
  let kutu = 0;
  // Kapanmayan çit bir kez aranır: aynı karakterde en az o kadar uzun çit de kapanmaz, tarama karesel olmaz (tarama O3).
  /** @type {Record<string, number>} */
  const kapanmayan = {};
  const yaziBosalt = () => {
    const m = yazi.join('\n').trimEnd().replace(/^\n+/, '');
    if (m) cikti.push({ tur: 'yazi', metin: m });
    yazi = [];
  };
  for (let i = 0; i < satirlar.length; i++) {
    const ac = KOD_ACILIS.exec(satirlar[i]);
    if (!ac || kutu >= KOD_KUTU_TAVANI) { yazi.push(satirlar[i]); continue; }
    const [, girinti, cit, dil] = ac;
    if (cit.length >= (kapanmayan[cit[0]] ?? Infinity)) { yazi.push(satirlar[i]); continue; }
    let son = -1;
    for (let j = i + 1; j < satirlar.length; j++) {
      if (citKapanirMi(satirlar[j], cit)) { son = j; break; }
    }
    if (son < 0) { kapanmayan[cit[0]] = cit.length; yazi.push(satirlar[i]); continue; }
    const kaynak = satirlar.slice(i + 1, son)
      .map((s) => {
        // Yalnız çitin girintisi kadar boşluk gider; satırın kendi girintisi kalır (tarama D2).
        let n = 0;
        while (n < girinti.length && (s[n] === ' ' || s[n] === '\t')) n += 1;
        return s.slice(n);
      })
      .join('\n')
      .replace(KOD_TEMIZLE, '');
    if (kaynak.trim().length === 0) { yazi.push(...satirlar.slice(i, son + 1)); i = son; continue; }
    yaziBosalt();
    kutu += 1;
    cikti.push({ tur: 'kod', kaynak, dil: dil.trim() });
    i = son;
  }
  yaziBosalt();
  return cikti;
}

// ---------------------------------------------------------------------
// Kaynak etiketi rozetleri (docs/sozlesme-kaynak-rozeti.md). Yalnız kartlı yanıtın `yazı` parçasında; çizim kart.tsx'te.
// Kuşkuda blok bugünkü gibi Markdown'a gider ve belirteç düz kalır. Tarama tek geçiş: geri izlemeli düzenli ifade yok (§3.5).
// ---------------------------------------------------------------------

/** Belirteçler tek yerde (§3.1). `renk` motorun tema anahtarı: kişinin temasını izler, ham renk kodu yok. */
export const KAYNAK_ETIKETLERI = [
  { belirtec: '[ölçüldü]', ad: 'ölçüldü', renk: 'success' },
  { belirtec: '[çıkarım]', ad: 'çıkarım', renk: 'warning' },
  { belirtec: '[doğrulanmadı]', ad: 'doğrulanmadı', renk: 'error' },
];
/** Yanıt başına en çok rozet (§3.3); kart.tsx yanıt genelindeki kalan hakkı bununla başlatır. */
export const ROZET_TAVANI = 200;
const BLOK_SATIR_TAVANI = 200;
const SATIR_KOD_NOKTASI_TAVANI = 2_000;
const SEKME_GIRINTI = 4;
// Motorun `Link` adres sınırı 2 048; bunu aşan adres bağlantı olmaz, düz kalır (Ek 1 E1.7). UTF-16 birimi sayılır: vekil çift iki.
const ADRES_TAVANI = 2_000;
const HTTP = 'http://';
const HTTPS = 'https://';

/**
 * @typedef {{ tur: 'duz' | 'kalin' | 'kod', metin: string } | { tur: 'baglanti', metin: string, adres: string } | { tur: 'rozet', ad: string, renk: string }} Parca
 * @typedef {{ girinti: number, isaret: string | null, parcalar: Parca[] }} Satir
 * @typedef {{ tur: 'markdown', metin: string } | { tur: 'satirlar', satirlar: Satir[] }} Blok
 */

/** Markdown'ın boş satırı: yalnız boşluk ve sekme. */
const bosSatirMi = (s) => {
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (c !== ' ' && c !== '\t' && c !== '\r') return false;
  }
  return true;
};

/** Satır kod noktası tavanını aşıyor mu; kısa ya da çok uzun satırda saymadan karar verir. */
const kodNoktasiAsar = (s) => {
  if (s.length <= SATIR_KOD_NOKTASI_TAVANI) return false;
  if (s.length > SATIR_KOD_NOKTASI_TAVANI * 2) return true;
  let sayi = 0;
  for (let i = 0; i < s.length; i += 1) {
    const k = s.charCodeAt(i);
    // Vekil çiftin ikinci yarısı ayrı sayılmaz.
    if (k < 0xdc00 || k > 0xdfff) sayi += 1;
  }
  return sayi > SATIR_KOD_NOKTASI_TAVANI;
};

/**
 * Satırın başı Markdown'ın düz paragraf ya da liste dışında bir yapısı mı (§3.3 koşul 2): başlık, tablo, alıntı, HTML, çit, yatay çizgi.
 * Yalnız `=` ya da yalnız `-` taşıyan satır da (alt çizgili başlık) yapı sayılır: üstteki satır Markdown'da başlık olur.
 * @param {string} g baştaki boşluklardan sonraki metin
 */
const yapiSatiriMi = (g) => {
  const c = g[0];
  if (c === undefined) return false;
  if (c === '#' || c === '|' || c === '>' || c === '<') return true;
  if (g.startsWith('```') || g.startsWith('~~~')) return true;
  if (c === '-' || c === '*' || c === '_' || c === '=') {
    // Yatay çizgi: aynı karakterden en az üç, arada yalnız boşluk. Alt çizgili başlık: aynı karakter bitişik, sonda boşluk.
    let sayi = 0;
    let bosluktanSonra = false;
    let bitisik = true;
    for (let i = 0; i < g.length; i += 1) {
      const d = g[i];
      if (d === c) { sayi += 1; if (bosluktanSonra) bitisik = false; continue; }
      if (d === ' ' || d === '\t' || d === '\r') { bosluktanSonra = true; continue; }
      return false;
    }
    if (c !== '=' && sayi >= 3) return true;
    return (c === '=' || c === '-') && bitisik;
  }
  return false;
};

/**
 * Satırı girinti, liste işareti ve içerik diye ayırır (§3.4 baş). Düz türde değilse null: blok dönüştürülmez (§3.3 koşul 2).
 * @param {string} satir
 * @returns {{ girinti: number, isaret: string | null, icerik: string } | null}
 */
function satirAyir(satir) {
  let girinti = 0;
  let i = 0;
  while (i < satir.length && (satir[i] === ' ' || satir[i] === '\t')) {
    girinti += satir[i] === '\t' ? SEKME_GIRINTI : 1;
    i += 1;
  }
  const govde = satir.slice(i);
  if (yapiSatiriMi(govde)) return null;
  const c = govde[0];
  if ((c === '-' || c === '*' || c === '+' || c === '•') && govde[1] === ' ') {
    const icerik = govde.slice(2);
    // İşaretin ardındaki yapı da (`- # başlık`, `- > alıntı`, liste içinde çit) Markdown'da biçimlenir: kuşkuda dokunulmaz.
    return yapiSatiriMi(icerik) ? null : { girinti, isaret: '•', icerik };
  }
  let r = 0;
  while (r < govde.length && r < 10 && govde[r] >= '0' && govde[r] <= '9') r += 1;
  if (r >= 1 && r <= 9 && (govde[r] === '.' || govde[r] === ')') && govde[r + 1] === ' ') {
    const icerik = govde.slice(r + 2);
    return yapiSatiriMi(icerik) ? null : { girinti, isaret: govde.slice(0, r + 1), icerik };
  }
  // Liste işareti taşımayan dört boşluk ya da sekme girintisi Markdown'da kod bloğudur.
  if (girinti >= 4) return null;
  return { girinti, isaret: null, icerik: govde };
}

/** `i`'den başlayarak boşluk ve sekmeleri atlar. */
const bosluguAtla = (s, i) => {
  let k = i;
  while (k < s.length && (s[k] === ' ' || s[k] === '\t')) k += 1;
  return k;
};
const kesiciBasMi = (s, i) => s.startsWith('```', i) || s.startsWith('~~~', i) || s[i] === '<';

/**
 * Çit satırı ya da HTML bloğu mu (Ek 2 E2.1): satır başında, ya da liste işaretinden sonra, üç ters tırnak, üç tilde ya da `<`.
 * Yazı parçasında kalan çit kapanmamıştır (`metinBol` kapanmışı ayırır), `<!--` gibi HTML de kapanışı uzakta olabilir:
 * sonrası Markdown'da kod ya da gizli metindir. Kapanış aranmaz. İşaretten sonraki fazla boşluk da atlanır (temkinli yön).
 * @param {string} satir
 */
const kesiciSatirMi = (satir) => {
  const i = bosluguAtla(satir, 0);
  if (kesiciBasMi(satir, i)) return true;
  const c = satir[i];
  if ((c === '-' || c === '*' || c === '+' || c === '•') && satir[i + 1] === ' ') return kesiciBasMi(satir, bosluguAtla(satir, i + 2));
  let r = i;
  while (r < satir.length && r - i < 10 && satir[r] >= '0' && satir[r] <= '9') r += 1;
  if (r - i >= 1 && r - i <= 9 && (satir[r] === '.' || satir[r] === ')') && satir[r + 1] === ' ') return kesiciBasMi(satir, bosluguAtla(satir, r + 2));
  return false;
};

/** `i` konumunda belirteç başlıyorsa onun kaydı. Harfi harfine karşılaştırma (§3.1). */
const belirtecBul = (s, i) => {
  for (const e of KAYNAK_ETIKETLERI) if (s.startsWith(e.belirtec, i)) return e;
  return null;
};

/** `[bas, son)` aralığı TAM olarak bir belirteçse onun kaydı: uzunluk eşit, harfi harfine aynı (Ek 3 E3.1). */
const tamBelirtec = (s, bas, son) => {
  for (const e of KAYNAK_ETIKETLERI) if (son - bas === e.belirtec.length && s.startsWith(e.belirtec, bas)) return e;
  return null;
};

const boslukMu = (c) => c.trim() === '';
// Yalnız tek karakter sınıfı, niceleyici yok: doğrusallık bozulmaz (Ek 2 E2.2).
const BICIM_KARAKTERI = /\p{Cf}/u;
/** Adreste olamayacak karakter: U+0020 ve altı, U+007F-U+009F ya da biçim karakteri (sıfır genişlikli, yön değiştiren). */
// En küçük biçim karakteri U+00AD: altındakiler için sınıf sınanmaz.
const adresYasakMi = (kod) => kod <= 0x20 || (kod >= 0x7f && kod <= 0x9f) || (kod >= 0xad && BICIM_KARAKTERI.test(String.fromCodePoint(kod)));

/**
 * Satır içi çözümleme (§3.4): kod, rozet, kalın, bağlantı, düz. Tek geçiş: sonraki işaret konumları sağdan sola bir kez çıkarılır,
 * köşeli parantez eşleri bir yığınla bir kez bulunur; her konuma sabit iş düşer. Hiçbir karakter kaybolmaz ya da çoğalmaz
 * (yalnız işaretler düşer); dengesiz işaret düz kalır.
 * @param {string} s
 * @returns {Parca[]}
 */
function satirIciCoz(s) {
  const n = s.length;
  const tablo = () => new Int32Array(n + 1).fill(-1);
  const tirnak = tablo();
  const parKapa = tablo();
  const parAc = tablo();
  const bosluk = tablo();
  const yildiz = tablo();
  const yasak = tablo();
  for (let k = n - 1; k >= 0; k -= 1) {
    const c = s[k];
    tirnak[k] = c === '`' ? k : tirnak[k + 1];
    parKapa[k] = c === ')' ? k : parKapa[k + 1];
    parAc[k] = c === '(' ? k : parAc[k + 1];
    bosluk[k] = boslukMu(c) ? k : bosluk[k + 1];
    yildiz[k] = c === '*' && s[k + 1] === '*' ? k : yildiz[k + 1];
    // Vekil çift ilk yarısında bütün kod noktasıyla sınanır (etiket karakterleri U+E0020-U+E007F de `Cf`).
    yasak[k] = adresYasakMi(/** @type {number} */ (s.codePointAt(k))) ? k : yasak[k + 1];
  }
  // Bağlantı metni iç içe köşeli parantez taşıyabilir (`[bak [ölçüldü]](adres)`): eşler dengeli sayılır.
  const es = tablo();
  /** @type {number[]} */
  const yigin = [];
  for (let k = 0; k < n; k += 1) {
    if (s[k] === '[') yigin.push(k);
    else if (s[k] === ']' && yigin.length > 0) es[/** @type {number} */ (yigin.pop())] = k;
  }

  /** @type {Parca[]} */
  const parcalar = [];
  let tampon = '';
  let kalin = false;
  let kalinBas = -1;
  const bosalt = () => {
    if (tampon) parcalar.push({ tur: kalin ? 'kalin' : 'duz', metin: tampon });
    tampon = '';
  };
  /** `[metin](adres)` bağlantısı `i`'de başlıyorsa bitişinin bir ötesi, yoksa -1. Adres yalnız http(s), boşluksuz (§3.4). */
  const baglantiBul = (i) => {
    // Resim işareti biçimlenmez (§3.4 düz).
    if (i > 0 && s[i - 1] === '!') return null;
    const j = es[i];
    if (j <= i + 1 || s[j + 1] !== '(') return null;
    const k = parKapa[j + 2];
    if (k < 0) return null;
    if (bosluk[j + 2] >= 0 && bosluk[j + 2] < k) return null;
    // Adres içinde açılan parantez eşlenmez: yarım adresle bağlantı kurulmasın.
    if (parAc[j + 2] >= 0 && parAc[j + 2] < k) return null;
    if (k - (j + 2) > ADRES_TAVANI) return null;
    // Denetim ya da biçim karakteri taşıyan adres Link'e gitmez (Ek 2 E2.2).
    if (yasak[j + 2] >= 0 && yasak[j + 2] < k) return null;
    // Önek yerinde sınanır, adres yalnız bağlantı kurulunca kesilir: başarısız denemeler adresi yeniden kopyalamaz.
    const onEk = s.startsWith(HTTPS, j + 2) ? HTTPS : s.startsWith(HTTP, j + 2) ? HTTP : null;
    if (onEk === null || k - (j + 2) === onEk.length) return null;
    return { metin: s.slice(i + 1, j), adres: s.slice(j + 2, k), son: k + 1 };
  };

  // Satırda çoklu ters tırnak (yan yana iki ya da daha çok) var mı: varsa Ek 3 E3.1 bu satırda hiç uygulanmaz.
  const ciftTirnakVar = s.includes('``');
  let i = 0;
  while (i < n) {
    const c = s[i];
    if (c === '`') {
      // Tek ters tırnak çifti; içi boş olamaz, içinde hiçbir şey aranmaz. Kapanmayan tırnak düz.
      const j = tirnak[i + 1];
      if (j > i + 1) {
        bosalt();
        // Ek 3 E3.1: çiftin içi HARFİ HARFİNE tek bir belirteçse rozet çizilir (yanıtların çoğu belirteci böyle yazıyor; 4 Ara sayımı).
        // İki durumda dal kapalıdır ve çift 0.1.31'deki gibi kod kalır: satırın herhangi bir yerinde yan yana iki ters tırnak varsa
        // (çoklu ters tırnak çitinde tekli eşleme kayar, kuşkuda rozet yok) ya da açan tırnağın hemen solunda ters bölü varsa.
        const e = ciftTirnakVar || (i > 0 && s[i - 1] === '\\') ? null : tamBelirtec(s, i + 1, j);
        if (e) parcalar.push({ tur: 'rozet', ad: e.ad, renk: e.renk });
        else parcalar.push({ tur: 'kod', metin: s.slice(i + 1, j) });
        i = j + 1;
        continue;
      }
      tampon += c;
      i += 1;
      continue;
    }
    // Hemen önünde ters bölü olan `[` ne rozet ne bağlantı başlatır, yazıldığı gibi kalır (Ek 1 E1.6, Ek 2 E2.3). Yalnız en yakın
    // karaktere bakılır: çift ters bölü de başlatmaz. Başka kaçış çözülmez; ters bölü düz metinde kalır.
    if (c === '[' && !(i > 0 && s[i - 1] === '\\')) {
      // Bağlantı önce: Markdown `[ölçüldü](adres)` satırını bağlantı çizer; bağlantı metninde rozet aranmaz.
      const b = baglantiBul(i);
      if (b) {
        bosalt();
        parcalar.push({ tur: 'baglanti', metin: b.metin, adres: b.adres });
        i = b.son;
        continue;
      }
      const e = belirtecBul(s, i);
      if (e) {
        bosalt();
        parcalar.push({ tur: 'rozet', ad: e.ad, renk: e.renk });
        i += e.belirtec.length;
        continue;
      }
      tampon += c;
      i += 1;
      continue;
    }
    if (c === '*' && s[i + 1] === '*') {
      if (kalin && tampon === '' && parcalar.length === kalinBas + 1) {
        // Boş kalın (`****x`): iki işaret de düz kalır, karakter kaybolmasın.
        kalin = false;
        kalinBas = -1;
        tampon = '**';
        i += 2;
        continue;
      }
      if (kalin) {
        bosalt();
        // Açılış yer tutucusu düşer; arası kalın kalır.
        parcalar.splice(kalinBas, 1);
        kalin = false;
        kalinBas = -1;
        i += 2;
        continue;
      }
      // Kalın ancak ileride içi boş olmayan bir kapanış varsa açılır; yoksa işaret düz kalır.
      if (i + 3 <= n && yildiz[i + 3] >= 0) {
        bosalt();
        kalinBas = parcalar.length;
        parcalar.push({ tur: 'duz', metin: '**' });
        kalin = true;
        i += 2;
        continue;
      }
      tampon += '**';
      i += 2;
      continue;
    }
    tampon += c;
    i += 1;
  }
  bosalt();
  if (kalin) {
    // Kapanmadı (kapanış kod ya da bağlantı içinde kaldı): yer tutucu düz `**` olarak kalır, arası düz.
    for (let k = kalinBas; k < parcalar.length; k += 1) {
      const p = parcalar[k];
      if (p && p.tur === 'kalin') parcalar[k] = { tur: 'duz', metin: p.metin };
    }
  }
  // Yan yana aynı türden yazı parçaları birleşir.
  /** @type {Parca[]} */
  const cikti = [];
  for (const p of parcalar) {
    const son = cikti[cikti.length - 1];
    if (son && (p.tur === 'duz' || p.tur === 'kalin') && son.tur === p.tur) cikti[cikti.length - 1] = { tur: p.tur, metin: son.metin + p.metin };
    else cikti.push(p);
  }
  return cikti;
}

/**
 * Bloğu satırlara çevirir; üç koşuldan biri tutmazsa null (§3.3).
 * @param {string[]} satirlar
 * @param {number} bas
 * @param {number} son dahil değil
 * @param {number} kalan
 * @returns {{ satirlar: Satir[], rozet: number } | null}
 */
function blokDonustur(satirlar, bas, son, kalan) {
  if (kalan <= 0 || son - bas > BLOK_SATIR_TAVANI) return null;
  let belirtecVar = false;
  for (let i = bas; i < son && !belirtecVar; i += 1) {
    const s = /** @type {string} */ (satirlar[i]);
    belirtecVar = KAYNAK_ETIKETLERI.some((e) => s.includes(e.belirtec));
  }
  if (!belirtecVar) return null;
  /** @type {{ girinti: number, isaret: string | null, icerik: string }[]} */
  const ayrik = [];
  for (let i = bas; i < son; i += 1) {
    const s = /** @type {string} */ (satirlar[i]);
    if (kodNoktasiAsar(s)) return null;
    const a = satirAyir(s);
    if (!a) return null;
    ayrik.push(a);
  }
  let rozet = 0;
  /** @type {Satir[]} */
  const cikti = [];
  for (const a of ayrik) {
    const parcalar = satirIciCoz(a.icerik);
    for (const p of parcalar) if (p.tur === 'rozet') rozet += 1;
    cikti.push({ girinti: a.girinti, isaret: a.isaret, parcalar });
  }
  // Belirteç yalnız kodda ya da bağlantı metnindeyse çizilecek rozet yok: blok dokunulmadan kalır.
  if (rozet === 0 || rozet > kalan) return null;
  return { satirlar: cikti, rozet };
}

/**
 * Kalan rozet hakkı: verilmezse tavan; tavanın üstü (sonsuz dahil) tavan; NaN, negatif, eksi sonsuz ve sayı olmayan sıfır
 * (kuşkuda rozet yok; Ek 2 E2.4). Ondalık aşağı yuvarlanır.
 */
const kalanRozetOku = (secenek) => {
  const k = secenek && typeof secenek === 'object' ? secenek.kalanRozet : undefined;
  if (k === undefined || k === null) return ROZET_TAVANI;
  if (typeof k !== 'number' || Number.isNaN(k) || k <= 0) return 0;
  return k >= ROZET_TAVANI ? ROZET_TAVANI : Math.floor(k);
};

/**
 * `yazı` parçasını Markdown bloklarına ve rozetli satır bloklarına ayırır (§3.3-§3.5). Atmaz; süre girdi uzunluğuyla doğrusal.
 * Dönüştürülmeyen ardışık bloklar aralarındaki boş satırlarla tek `markdown` parçasında, girdideki hâliyle kalır.
 * @param {string} yazi  metinBol'un `yazı` parçasının metni
 * @param {{ kalanRozet?: number }} [secenek]  yanıt genelindeki kalan rozet hakkı (varsayılan 200)
 * @returns {{ bloklar: Blok[], rozetSayisi: number }}
 *   Blok = { tur: 'markdown', metin: string }
 *        | { tur: 'satirlar', satirlar: Satir[] }
 *   Satir = { girinti: number, isaret: string | null, parcalar: Parca[] }
 *   Parca = { tur: 'duz' | 'kalin' | 'kod', metin: string }
 *         | { tur: 'baglanti', metin: string, adres: string }
 *         | { tur: 'rozet', ad: string, renk: string }
 */
export function rozetBloklari(yazi, secenek) {
  if (typeof yazi !== 'string' || yazi.length === 0) return { bloklar: [], rozetSayisi: 0 };
  /** @returns {{ bloklar: Blok[], rozetSayisi: number }} */
  const dokunma = () => ({ bloklar: [{ tur: 'markdown', metin: yazi }], rozetSayisi: 0 });
  try {
    if (!KAYNAK_ETIKETLERI.some((e) => yazi.includes(e.belirtec))) return dokunma();
    let kalan = kalanRozetOku(secenek);
    if (kalan <= 0) return dokunma();
    const satirlar = yazi.split('\n');
    /** @type {Blok[]} */
    const bloklar = [];
    let rozetSayisi = 0;
    // Dönüştürülmeyen satır aralığı [mdBas, mdSon): blokların girdideki metni, aradaki boş satırlarla.
    let mdBas = -1;
    let mdSon = -1;
    const mdBosalt = () => {
      if (mdBas >= 0) bloklar.push({ tur: 'markdown', metin: satirlar.slice(mdBas, mdSon).join('\n') });
      mdBas = -1;
    };
    // Çit ya da HTML bloğu görülünce bu bloktan sonrası Markdown'da kalır (Ek 2 E2.1); önceki bloklar etkilenmez.
    let kesildi = false;
    let i = 0;
    while (i < satirlar.length) {
      if (bosSatirMi(/** @type {string} */ (satirlar[i]))) { i += 1; continue; }
      let j = i;
      while (j < satirlar.length && !bosSatirMi(/** @type {string} */ (satirlar[j]))) j += 1;
      if (!kesildi) for (let k = i; k < j && !kesildi; k += 1) kesildi = kesiciSatirMi(/** @type {string} */ (satirlar[k]));
      const d = kesildi ? null : blokDonustur(satirlar, i, j, kalan);
      if (d) {
        mdBosalt();
        bloklar.push({ tur: 'satirlar', satirlar: d.satirlar });
        kalan -= d.rozet;
        rozetSayisi += d.rozet;
      } else {
        if (mdBas < 0) mdBas = i;
        mdSon = j;
      }
      i = j;
    }
    if (rozetSayisi === 0) return dokunma();
    mdBosalt();
    return { bloklar, rozetSayisi };
  } catch {
    return dokunma();
  }
}

/**
 * Bant rengi kırmızıya yakınsa açılır: kırmızı "senden bir şey isteniyor" demek, iş rengi onunla karışmasın (4 Kas gerçek deneme).
 * Yalnız kartta; sitedeki iş rengi değişmez.
 * @template T
 * @param {T} renk
 * @returns {T | string}
 */
export function bantRengi(renk) {
  const e = typeof renk === 'string' ? /^#([0-9A-Fa-f]{2})([0-9A-Fa-f]{2})([0-9A-Fa-f]{2})$/.exec(renk) : null;
  if (!e) return renk;
  const [k, y, m] = [e[1], e[2], e[3]].map((x) => parseInt(x, 16));
  const ust = Math.max(k, y, m);
  const fark = ust - Math.min(k, y, m);
  if (ust !== k || fark === 0) return renk;
  const ton = (60 * ((y - m) / fark) + 360) % 360;
  if (ton > 15 && ton < 320) return renk;
  const ac = (d) => Math.round(d + (255 - d) * 0.45).toString(16).padStart(2, '0');
  return `#${ac(k)}${ac(y)}${ac(m)}`.toUpperCase();
}

/** Ajan adı pencere adının son parçasıyla aynıysa iki kez yazılmaz. */
export function ajanGoster(pencere, ajan) {
  const son = String(pencere).split(/ › | \/ /).pop();
  return anahtar(son) === anahtar(ajan) ? null : ajan;
}

const temizAd = (ad) => ad.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();

/**
 * Yanıt metni → çizim planı. Çizilecek bir şey yoksa null: satıra dokunulmaz.
 * @param {unknown} metin
 * @returns {{ parcalar: ({ tur: 'metin', metin: string } | { tur: 'kart', pencere: string, ajan: string, etiket: 'SORU' | 'ONAY İSTİYOR' | 'BİLGİ', kimlik: string | null, metin: string, sorular: { metin: string, secenekler: string[], coklu: boolean }[] | null })[], kapanis: { soru: string, tam: string, gorunur: string, ayrinti: string, kaynak: { pencere: string, ajan: string, etiket: 'SORU' | 'ONAY İSTİYOR' | 'BİLGİ', kimlik: string | null } | null, sorular: { metin: string, secenekler: string[], coklu: boolean }[] | null } | null } | null}
 */
export function kartPlani(metin) {
  if (typeof metin !== 'string' || metin.length === 0 || metin.length > METIN_TAVANI) return null;
  const satirlar = metin.replace(/\r\n/g, '\n').split('\n');
  const k = kapanisBul(satirlar);
  const govde = k ? satirlar.slice(0, k.bas) : satirlar;
  /** @type {any[]} */
  const parcalar = [];
  let birikim = [];
  let kartVar = false;
  /** @type {string | null} */
  let cit = null;
  const bosalt = () => {
    const m = birikim.join('\n').trimEnd().replace(/^\n+/, '');
    if (m) parcalar.push({ tur: 'metin', metin: m });
    birikim = [];
  };
  for (const s of govde) {
    if (cit !== null) {
      if (citKapanirMi(s, cit)) cit = null;
      birikim.push(s);
      continue;
    }
    const ac = KOD_ACILIS.exec(s);
    if (ac) { cit = ac[2]; birikim.push(s); continue; }
    const e = ETIKET_SATIRI.exec(s);
    const pencere = e ? temizAd(e[1]) : '';
    const ajan = e ? temizAd(e[2]) : '';
    if (!e || !pencere || !ajan) { birikim.push(s); continue; }
    bosalt();
    kartVar = true;
    const kartMetni = e[5].trim();
    parcalar.push({ tur: 'kart', pencere, ajan, etiket: e[3], kimlik: e[4] ?? null, metin: kartMetni, sorular: e[3] === 'SORU' ? secenekCoz(kartMetni) : null });
  }
  bosalt();
  if (!kartVar && !k) return null;
  // Aynı kimlik birden çok yerdeyse cevap hangi soruya ait ayrışmaz, onay sınırı da dolanılır: düğme yok (tarama Ek 14 O1).
  /** @type {Map<string, number>} */
  const kimlikSayisi = new Map();
  const say = (kimlik) => { if (kimlik) kimlikSayisi.set(kimlik, (kimlikSayisi.get(kimlik) ?? 0) + 1); };
  for (const p of parcalar) if (p.tur === 'kart') say(p.kimlik);
  say(k?.kaynak?.kimlik);
  const tekrar = (kimlik) => Boolean(kimlik) && (kimlikSayisi.get(kimlik) ?? 0) > 1;
  for (const p of parcalar) if (p.tur === 'kart' && tekrar(p.kimlik)) p.sorular = null;
  return { parcalar, kapanis: k ? { soru: k.soru, tam: k.tam, gorunur: k.gorunur, ayrinti: k.ayrinti, kaynak: k.kaynak, sorular: tekrar(k.kaynak?.kimlik) ? null : secenekCoz(k.soru) } : null };
}

const renkGecerli = (r) => typeof r === 'string' && /^#[0-9A-Fa-f]{6}$/.test(r);

/**
 * Etiket sunucunun bu pencereye teslim ettiği bir mesaja mı ait: ad ve kimlik birlikte eşleşmeli (tarama Ek 11 O3).
 * Sahte etiket gerçek pencerenin rengini ve kırmızısını alamaz; başka mesajın kimliğini kopyalasa da ad tutmaz.
 * @param {unknown} kaynaklar
 * @param {string} pencere
 * @param {string | null} kimlik
 * @param {string} [ajan]
 * @returns {{ dogrulandi: boolean, renk: string | null }}
 */
export function kaynakBul(kaynaklar, pencere, kimlik, ajan) {
  if (!Array.isArray(kaynaklar) || !kimlik) return { dogrulandi: false, renk: null };
  const a = anahtar(pencere);
  for (const k of kaynaklar) {
    if (k && k.kimlik === kimlik && typeof k.ad === 'string' && anahtar(k.ad) === a && (typeof k.ajan !== 'string' || ajan === undefined || anahtar(k.ajan) === anahtar(ajan))) {
      return { dogrulandi: true, renk: renkGecerli(k.renk) ? k.renk : null };
    }
  }
  return { dogrulandi: false, renk: null };
}

/**
 * Sunucu yanıtından depoya yazılacak yeni durum; değişiklik yoksa null (her istemde depo yazılmasın). Başka bağlantının kaydı taşınmaz (tarama Ek 11 D12).
 * @param {unknown} eski
 * @param {unknown} govde
 * @param {string | null | undefined} baglantiId
 * @returns {{ baglanti_id: string | null, acik: boolean, kaynaklar: { ad: string, kimlik: string, renk: string | null, ajan?: string }[] } | null}
 */
export function kartDurumu(eski, govde, baglantiId) {
  if (!govde || typeof govde !== 'object') return null;
  const id = typeof baglantiId === 'string' ? baglantiId : null;
  const e = eski && typeof eski === 'object' ? eski : {};
  const ayni = e.baglanti_id === id;
  const eskiAcik = ayni && e.acik === true;
  const eskiKaynak = ayni && Array.isArray(e.kaynaklar) ? e.kaynaklar : [];
  const gelenOnay = Number.isInteger(govde.kart_onay_bekleyen) && govde.kart_onay_bekleyen >= 0 ? govde.kart_onay_bekleyen : undefined;
  // Sunucu sayıyı denedi ama okuyamadıysa (kart_acik true, sayı yok) eski değerle kesin konuşulmaz (tarama Ek 17 O4).
  const onayBekleyen = gelenOnay ?? (ayni && govde.kart_acik !== true && Number.isInteger(e.onay_bekleyen) ? e.onay_bekleyen : undefined);
  const alanVar = typeof govde.kart_acik === 'boolean' || Array.isArray(govde.kart_kaynaklari);
  if (!alanVar) return null;
  const acik = typeof govde.kart_acik === 'boolean' ? govde.kart_acik : eskiAcik;
  const gelen = (Array.isArray(govde.kart_kaynaklari) ? govde.kart_kaynaklari : [])
    .filter((k) => k && typeof k.ad === 'string' && k.ad.length > 0 && k.ad.length <= AD_TAVANI && typeof k.kimlik === 'string' && /^[0-9a-f]{6}$/.test(k.kimlik))
    .map((k) => ({ ad: k.ad, kimlik: k.kimlik, renk: renkGecerli(k.renk) ? k.renk : null, ...(typeof k.ajan === 'string' ? { ajan: k.ajan } : {}) }));
  const yeni = new Set(gelen.map((k) => k.kimlik));
  const kaynaklar = [...gelen, ...eskiKaynak.filter((k) => k && !yeni.has(k.kimlik))].slice(0, KAYNAK_TAVANI);
  if (ayni && acik === eskiAcik && onayBekleyen === e.onay_bekleyen && JSON.stringify(kaynaklar) === JSON.stringify(eskiKaynak)) return null;
  return { baglanti_id: id, acik, kaynaklar, ...(onayBekleyen === undefined ? {} : { onay_bekleyen: onayBekleyen }) };
}

/**
 * Bu pencerenin kimliği (yalnız çok bölümlü işte ya da koordinatörde sunucu gönderir): kapanış kartının başlığı. Biçim dışıysa null.
 * @param {unknown} govde
 * @returns {{ ad: string, ajan: string | null, renk: string | null } | null}
 */
export function kartPencereOku(govde) {
  const k = govde && typeof govde === 'object' ? govde.kart_pencere : null;
  if (!k || typeof k !== 'object' || typeof k.ad !== 'string' || k.ad.length === 0 || k.ad.length > AD_TAVANI) return null;
  return { ad: temizAd(k.ad), ajan: typeof k.ajan === 'string' && k.ajan ? temizAd(k.ajan) : null, renk: renkGecerli(k.renk) ? k.renk : null };
}
