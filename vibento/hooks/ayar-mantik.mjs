// =====================================================================
// eklenti/vibento/hooks/ayar-mantik.mjs — çok hesaplı bilgisayar: Claude ayar klasörlerinin saf kuralları (eklenti 0.1.34;
// sözleşme docs/sozlesme-cok-hesap.md §3.2, §3.4, §3.7, §4).
//
// Ağ, dosya ve süreç yok: motor bağlantısı arka-plan.ts ve register.ts. Her hesap ayrı bir ayar klasörüdür (`CLAUDE_CONFIG_DIR`; boşsa
// `<ev>/.claude`). Varsayılan klasör için değişken hiçbir zaman açıkça verilmez (ev klasöründeki hesap dosyası; §1 tuzak).
// Hiçbir fonksiyon atmaz; biçimsiz girdi boş ya da null döner (güvenli yön: emin değilse kendi klasörü / koşma).
// =====================================================================

import { anaOturumlar } from './arka-plan-mantik.mjs';

export const AYAR_KAYDI_DOSYASI = '.vibento/ayar-klasorleri.json';
export const AYAR_KAYDI_SURUMU = 1;
export const AYAR_KLASORU_TAVANI = 12;
export const AYAR_KAYDI_OMRU_MS = 90 * 86_400_000;
export const AYAR_KAYDI_TAZE_MS = 86_400_000;
export const BASKA_HESAP_NEDENI = 'baska_hesap';
export const TRANSKRIPT_YOK_NEDENI = 'transkript_yok';
export const AYAR_BILINMIYOR_NEDENI = 'ayar_bilinmiyor';

/** @typedef {{ yol: string, anahtar: string, ozel: boolean }} KendiAyar */
/**
 * `hedef` (§4.2-1): alt sürece verilebilir mi — kendi, varsayılan ve ortak kayıttaki klasör true; yalnız ev taramasıyla bulunan false
 * (yedek olabilir: kopyalama dosya zamanlarını yeniler).
 * @typedef {{ yol: string, anahtar: string, varsayilan: boolean, kendi: boolean, hedef: boolean }} AyarKlasoru
 */
/** @typedef {{ klasor: AyarKlasoru, transkriptler: Record<string, number>, projeSonMs: number | null }} HedefAdayi */
/**
 * @typedef {{ tur: 'kendi' }
 *   | { tur: 'baska', yol: string, anahtar: string }
 *   | { tur: 'kosma', durum: 'atlandi' | 'hata', neden: string }} HedefKarari
 */

const YOL_TAVANI = 400;
/** §4.2-3: `at`'ı şimdiden bu kadar ileri olan kayıt girdisi atılır (ileri tarihli girdi kaydı kilitlemesin). */
const ILERI_TAVAN_MS = 60_000;
const MUTLAK = /^(?:\/|[A-Za-z]:[\\/])/;
// §4.2-2: başında iki ayraç (ağ paylaşımı, aygıt yolu: `//x`, `\\x`, `/\x`).
const CIFT_AYRAC = /^[\\/]{2}/;
const SURUCU = /^[A-Za-z]:/;
const EV_ADAYI = /^\.claude-[A-Za-z0-9._-]{1,40}$/;
// Denetim, biçim, vekil, özel kullanım, atanmamış karakterler ve satır / paragraf ayırıcıları; düz boşluk dışındaki her boşluk.
const DENETIM = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u;
const BOSLUK = /(?! )\s/u;
// Boş görünen harfler (Hangul dolgu, Braille boşluğu): kaynakta kaçış dizisi yerine kod noktasından kurulur.
const BOS_HARFLER = [0x115f, 0x1160, 0x3164, 0xffa0, 0x2800].map((k) => String.fromCharCode(k));

/** Ayraç: yol ters bölü içeriyorsa ters bölü, değilse eğik çizgi (§3.2). @param {string} yol */
const ayracOf = (yol) => (yol.includes('\\') ? '\\' : '/');

/**
 * §3.7 "geçerli yol": dizge, 1-400 karakter, mutlak (`/…`, `X:\…`, `X:/…`), denetim ya da görünmez karakter yok, `..` parçası yok.
 * §4.2-2: başında iki ayraç olan yol, `.` parçası ve iç boş parça (`a//b`, `C://a`) da geçersiz; sondaki ayraç(lar) serbest.
 * @param {unknown} yol
 * @returns {yol is string}
 */
export function ayarYoluGecerli(yol) {
  if (typeof yol !== 'string' || yol.length === 0 || yol.length > YOL_TAVANI) return false;
  if (!MUTLAK.test(yol) || CIFT_AYRAC.test(yol)) return false;
  if (DENETIM.test(yol) || BOSLUK.test(yol) || BOS_HARFLER.some((h) => yol.includes(h))) return false;
  const parcalar = yol.split(/[\\/]/);
  // İlk parça (POSIX kökünün boşu ya da sürücü) ve sondaki boş parçalar dışında boş parça yok.
  let son = parcalar.length;
  while (son > 1 && parcalar[son - 1] === '') son -= 1;
  for (let i = 0; i < son; i += 1) {
    const p = parcalar[i];
    if (p === '.' || p === '..') return false;
    if (i > 0 && p === '') return false;
  }
  return true;
}

/**
 * Karşılaştırma anahtarı (§3.2): ters bölüler eğik çizgiye, sondaki eğik çizgiler atılır; `X:` ile başlıyorsa tamamı küçük harf.
 * Geçersiz yolda null.
 * @param {unknown} yol
 * @returns {string | null}
 */
export function ayarAnahtari(yol) {
  if (!ayarYoluGecerli(yol)) return null;
  let a = yol.split('\\').join('/').replace(/\/+$/, '');
  if (a.length === 0) a = '/';
  return SURUCU.test(a) ? a.toLowerCase() : a;
}

/**
 * Varsayılan ayar klasörünün yolu: `<ev><ayraç>.claude` (evin sonundaki ayraçlar atılır). `ev` yoksa null.
 * @param {unknown} ev
 * @returns {string | null}
 */
function varsayilanYol(ev) {
  if (typeof ev !== 'string' || ev.length === 0) return null;
  return `${ev.replace(/[\\/]+$/, '')}${ayracOf(ev)}.claude`;
}

/**
 * Kendi ayar klasörü: `ortam` (CLAUDE_CONFIG_DIR değeri) dolu ve geçerliyse { yol: ortam, anahtar, ozel: true }; boş / undefined /
 * null ise { yol: <ev><ayraç>.claude, anahtar, ozel: false }; `ortam` dolu ama geçersizse ya da `ev` yoksa null.
 * @param {unknown} ev
 * @param {unknown} ortam
 * @returns {KendiAyar | null}
 */
export function kendiAyar(ev, ortam) {
  try {
    if (typeof ev !== 'string' || ev.length === 0) return null;
    if (ortam !== undefined && ortam !== null && ortam !== '') {
      const anahtar = ayarAnahtari(ortam);
      return anahtar && typeof ortam === 'string' ? { yol: ortam, anahtar, ozel: true } : null;
    }
    const yol = varsayilanYol(ev);
    const anahtar = ayarAnahtari(yol);
    return yol && anahtar ? { yol, anahtar, ozel: false } : null;
  } catch {
    return null;
  }
}

/**
 * Ev klasörü girdilerinden (`{ name, kind }[]`) aday yollar (§3.2 ④): dosya olmayan ve adı `.claude-<ad>` kalıbına uyan girdiler.
 * @param {unknown} ev
 * @param {unknown} girdiler
 * @returns {string[]}
 */
export function evAdaylari(ev, girdiler) {
  if (typeof ev !== 'string' || ev.length === 0 || !Array.isArray(girdiler)) return [];
  const kok = ev.replace(/[\\/]+$/, '');
  const a = ayracOf(ev);
  const out = [];
  for (const g of girdiler) {
    const ad = g && typeof g === 'object' && typeof g.name === 'string' ? g.name : '';
    if (!EV_ADAYI.test(ad) || g.kind === 'file') continue;
    const yol = `${kok}${a}${ad}`;
    if (ayarYoluGecerli(yol)) out.push(yol);
  }
  return out;
}

/**
 * Ortak kaydın geçerli girdileri, en yeni önce: `{ yol, at }[]` (`at` milisaniye). Sürüm 1 değilse, dizi değilse ya da ayrışmıyorsa
 * boş; geçersiz `yol`'lu ya da okunamayan `at`'li girdi atılır; 90 günden eski ve şimdiden 60 saniyeden ileri (§4.2-3) girdi atılır;
 * aynı anahtardan en yenisi kalır; en çok 12.
 * @param {unknown} ham dosya metni (ya da ayrıştırılmış nesne)
 * @param {number} simdi
 * @returns {{ yol: string, at: number }[]}
 */
export function ayarKaydiCoz(ham, simdi) {
  try {
    const j = typeof ham === 'string' ? JSON.parse(ham) : ham;
    if (!j || typeof j !== 'object' || j.surum !== AYAR_KAYDI_SURUMU || !Array.isArray(j.klasorler)) return [];
    /** @type {Map<string, { yol: string, at: number }>} */
    const enYeni = new Map();
    for (const g of j.klasorler) {
      const yol = g && typeof g === 'object' ? g.yol : null;
      const anahtar = ayarAnahtari(yol);
      const at = Date.parse(g && typeof g === 'object' && typeof g.at === 'string' ? g.at : '');
      if (!anahtar || typeof yol !== 'string' || !Number.isFinite(at)) continue;
      if (typeof simdi === 'number' && Number.isFinite(simdi) && (simdi - at > AYAR_KAYDI_OMRU_MS || at - simdi > ILERI_TAVAN_MS)) continue;
      const eski = enYeni.get(anahtar);
      if (!eski || at > eski.at) enYeni.set(anahtar, { yol, at });
    }
    return [...enYeni.values()].sort((x, y) => y.at - x.at).slice(0, AYAR_KLASORU_TAVANI);
  } catch {
    return [];
  }
}

/**
 * Kayda `yol` eklenmiş yeni içerik (dosyaya yazılacak metin); yazmaya gerek yoksa (aynı anahtar AYAR_KAYDI_TAZE_MS'ten taze) null.
 * `yol` geçersizse null. Aynı anahtarlı girdi yenilenirken `yol` da şimdiki değerle (ortamdaki değer aynen) değişir, `at` şimdi olur
 * (§4.2-3). İleri tarihli girdiler okumada atıldığı için yazılan içerikte de yer almaz.
 * @param {unknown} ham
 * @param {unknown} yol
 * @param {number} simdi
 * @returns {string | null}
 */
export function ayarKaydiEkle(ham, yol, simdi) {
  try {
    const anahtar = ayarAnahtari(yol);
    if (!anahtar || typeof yol !== 'string' || typeof simdi !== 'number' || !Number.isFinite(simdi)) return null;
    const girdiler = ayarKaydiCoz(ham, simdi);
    const ayni = girdiler.find((g) => ayarAnahtari(g.yol) === anahtar);
    if (ayni && simdi - ayni.at < AYAR_KAYDI_TAZE_MS) return null;
    const yeni = [{ yol, at: simdi }, ...girdiler.filter((g) => ayarAnahtari(g.yol) !== anahtar)]
      .sort((x, y) => y.at - x.at)
      .slice(0, AYAR_KLASORU_TAVANI);
    return JSON.stringify({
      surum: AYAR_KAYDI_SURUMU,
      klasorler: yeni.map((g) => ({ yol: g.yol, at: new Date(g.at).toISOString() })),
    });
  } catch {
    return null;
  }
}

/**
 * §3.2 birleşimi: ① kendi ② varsayılan ③ ortak kayıt ④ ev taraması; anahtara göre tekil (ilk gelen kazanır), en çok 12.
 * `hedef` (§4.2-1): ①②③ kaynaklı girdide true, yalnız ④ ile bulunanda false.
 * `kendi`: `kendiAyar` sonucu (null olamaz; verilmezse ① atlanır). `kayit`: `ayarKaydiCoz` çıktısı.
 * @param {{ ev: unknown, kendi: KendiAyar | null, kayit?: unknown, evGirdileri?: unknown }} g
 * @returns {AyarKlasoru[]}
 */
export function ayarKlasorleri({ ev, kendi, kayit, evGirdileri }) {
  try {
    const varsayilan = varsayilanYol(ev);
    const varsayilanAnahtar = ayarAnahtari(varsayilan);
    const kendiAnahtar = kendi && typeof kendi === 'object' ? ayarAnahtari(kendi.yol) : null;
    /** @type {{ yol: unknown, hedef: boolean }[]} */
    const adaylar = [
      { yol: kendiAnahtar && kendi ? kendi.yol : null, hedef: true },
      { yol: varsayilan, hedef: true },
      ...(Array.isArray(kayit) ? kayit.map((k) => ({ yol: typeof k === 'string' ? k : k && typeof k === 'object' ? k.yol : null, hedef: true })) : []),
      ...evAdaylari(ev, evGirdileri).map((yol) => ({ yol, hedef: false })),
    ];
    /** @type {AyarKlasoru[]} */
    const out = [];
    const gorulen = new Set();
    for (const { yol, hedef } of adaylar) {
      if (out.length >= AYAR_KLASORU_TAVANI) break;
      const anahtar = ayarAnahtari(yol);
      if (!anahtar || typeof yol !== 'string' || gorulen.has(anahtar)) continue;
      gorulen.add(anahtar);
      out.push({ yol, anahtar, varsayilan: anahtar === varsayilanAnahtar, kendi: anahtar === kendiAnahtar, hedef });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Proje klasörü adı: harf ve rakam (ASCII) dışındaki her karakter tire; dizge değilse ya da boşsa null.
 * @param {unknown} klasor
 * @returns {string | null}
 */
export function projeKlasoruAdi(klasor) {
  if (typeof klasor !== 'string' || klasor.length === 0) return null;
  return klasor.replace(/[^A-Za-z0-9]/g, '-');
}

/**
 * `projeler` (`{ name, kind }[]`) içinde `klasor`'e denk proje klasörünün adı (harf duyarsız; dosya olmayan girdi); yoksa null.
 * @param {unknown} projeler
 * @param {unknown} klasor
 * @returns {string | null}
 */
export function projeKlasoruBul(projeler, klasor) {
  const ad = projeKlasoruAdi(klasor);
  if (!ad || !Array.isArray(projeler)) return null;
  const aranan = ad.toLowerCase();
  for (const g of projeler) {
    if (!g || typeof g !== 'object' || typeof g.name !== 'string' || g.kind === 'file') continue;
    if (g.name.toLowerCase() === aranan) return g.name;
  }
  return null;
}

/** Transkript zamanı (kimlik harf duyarsız); yoksa null. @param {unknown} t @param {string} kimlik @returns {number | null} */
function transkriptMs(t, kimlik) {
  if (!t || typeof t !== 'object') return null;
  const k = kimlik.toLowerCase();
  let enYeni = null;
  for (const [ad, ms] of Object.entries(t)) {
    if (ad.toLowerCase() !== k || typeof ms !== 'number' || !Number.isFinite(ms)) continue;
    if (enYeni === null || ms > enYeni) enYeni = ms;
  }
  return enYeni;
}

/**
 * Skoru en büyük aday; eşitlikte kendi klasörü, sonra verilen sıra. Skoru olmayan aday yarışmaz; hiçbiri yoksa null.
 * @param {HedefAdayi[]} adaylar
 * @param {(a: HedefAdayi) => number | null} skor
 * @returns {HedefAdayi | null}
 */
function enYeniAday(adaylar, skor) {
  /** @type {HedefAdayi | null} */
  let secilen = null;
  let enIyi = Number.NEGATIVE_INFINITY;
  for (const a of adaylar) {
    const s = skor(a);
    if (typeof s !== 'number' || !Number.isFinite(s)) continue;
    if (secilen === null || s > enIyi || (s === enIyi && a.klasor.kendi && !secilen.klasor.kendi)) {
      secilen = a;
      enIyi = s;
    }
  }
  return secilen;
}

/**
 * §3.4 hedef ayar klasörü. `adaylar`: `{ klasor: <ayarKlasorleri öğesi>, transkriptler: Record<kimlik, mtimeMs>, projeSonMs: number | null }[]`
 * (§3.2 sırasıyla). Dönüş: `{ tur: 'kendi' }` | `{ tur: 'baska', yol, anahtar }` | `{ tur: 'kosma', durum: 'atlandi' | 'hata', neden }`.
 * K1 devam (ya da kendi dosyası olan hafif) → K2 hafifin ana oturumları → K3 proje klasörünün son etkinliği → K4 kendi klasörü.
 * @param {{ is: unknown, devamEt?: boolean, adaylar: unknown }} g
 * @returns {HedefKarari}
 */
export function hedefSec({ is, devamEt, adaylar }) {
  try {
    // §4.2-1/7: yalnız hedef olabilen klasör yarışır (`klasor.hedef !== true` olan yarışmaz); kendi klasörü her zaman adaydır.
    const liste = /** @type {HedefAdayi[]} */ ((Array.isArray(adaylar) ? adaylar : [])
      .filter((a) => a && typeof a === 'object' && a.klasor && typeof a.klasor === 'object'
        && (a.klasor.kendi === true || a.klasor.hedef === true)));
    const kendi = liste.find((a) => a.klasor.kendi === true);
    if (!kendi) return { tur: 'kosma', durum: 'atlandi', neden: AYAR_BILINMIYOR_NEDENI };
    const i = /** @type {{ tur?: unknown, dis_seans_id?: unknown }} */ (is && typeof is === 'object' ? is : {});
    const kimlik = typeof i.dis_seans_id === 'string' ? i.dis_seans_id : '';
    /** @type {HedefAdayi | null} */
    let secilen = null;
    // K1: devam işi ya da kendi dosyası olan hafif iş: işin transkripti en yeni olan klasör.
    if (i.tur === 'devam' || (i.tur === 'hafif' && devamEt === true)) {
      secilen = kimlik ? enYeniAday(liste, (a) => transkriptMs(a.transkriptler, kimlik)) : null;
      if (!secilen && i.tur === 'devam') return { tur: 'kosma', durum: 'hata', neden: TRANSKRIPT_YOK_NEDENI };
    }
    // K2: hafif işin ana oturumlarından birinin transkripti olan klasörler.
    if (!secilen && i.tur === 'hafif') {
      const analar = anaOturumlar(is);
      if (analar.length > 0) {
        secilen = enYeniAday(liste, (a) => {
          let m = null;
          for (const k of analar) {
            const t = transkriptMs(a.transkriptler, k);
            if (t !== null && (m === null || t > m)) m = t;
          }
          return m;
        });
      }
    }
    // K3: işin klasörüne denk proje klasörünün son etkinliği. K4: kendi klasörü.
    if (!secilen) secilen = enYeniAday(liste, (a) => (typeof a.projeSonMs === 'number' ? a.projeSonMs : null));
    if (!secilen) secilen = kendi;
    if (secilen.klasor.kendi === true) return { tur: 'kendi' };
    if (secilen.klasor.varsayilan === true) return { tur: 'kosma', durum: 'atlandi', neden: BASKA_HESAP_NEDENI };
    const anahtar = ayarAnahtari(secilen.klasor.yol);
    if (!anahtar) return { tur: 'kosma', durum: 'atlandi', neden: AYAR_BILINMIYOR_NEDENI };
    return { tur: 'baska', yol: secilen.klasor.yol, anahtar };
  } catch {
    return { tur: 'kosma', durum: 'atlandi', neden: AYAR_BILINMIYOR_NEDENI };
  }
}
