// =====================================================================
// eklenti/vibento/hooks/esleme-mantik.mjs — eşlemenin SAF mantığı (3g-3; sözleşme docs/sozlesme-3g-esleme.md §1, §4, §5).
//
// Ağ, disk ve zamanlayıcı yok: yanıt okuma, adres doğrulama, açılış satırı, bekleme kararı. Modun kendisi (register.ts) bunları
// `$.http` / `$.store` / `$.clock` ile çağırır; testler (tests/eklenti-esleme.test.mjs) Node'da doğrudan.
//
// Gizlilik: cihaz kodu ve jeton hiçbir metne (bağlam, uyarı, hata) girmez; yalnız `$.store`'a. Kullanıcı kodu bilerek gösterilir.
// =====================================================================

export const ISTEMCI = 'claude-code';
// `.claude-plugin/plugin.json` sürümüyle aynı (test denetler); sunucuya `istemci_surum` olarak gider.
export const SURUM = '0.1.35';
export const BAGLANTI_ANAHTARI = 'vibento.baglanti';
export const ESLEME_ANAHTARI = 'vibento.esleme';
// Ortak başlık dosyasındaki anahtarın hangi bağlantıya ait olduğu: yalnız aynı bağlantının anahtarı benimsenir (tarama Ek 9 Y1). Sunucuya zararsız ek başlık.
export const BAGLANTI_BASLIGI = 'X-Vibento-Baglanti';
// 0.1.35 (sözleşme docs/sozlesme-ortak-anahtar.md §3.4): kopan bağlantının anahtarsız "mezar kaydı" ve ömrü. Çok hesaplı bilgisayarda kopan
// hesap, aynı bağlantının anahtarı ortak dosyaya gelince yeniden eşleme istemeden toparlanır.
export const KOPAN_ANAHTARI = 'vibento.kopan-baglanti';
export const KOPAN_KAYIT_GUN = 7;
// 0.1.35 (§3.2): sunucunun kabul ettiği anahtar için ortak başlık dosyasına en çok bu aralıkla bakılır. Aralık yalnız art arda gelen olaylarda
// okuma sayısını sınırlar; dosyanın ne zaman düzeleceğini belirleyen, geçerli anahtarı tutan hesabın bir sonraki KABUL edilen olayıdır (§6).
export const BASLIK_BAKIS_MS = 2_000;
// 0.1.35 (§3.7): "var ama okunamadı" yalnız GEÇİCİ sayılır. Bizim yazdığımız dosya ~150 bayttır: bundan büyük dosya çöptür; aynı süreçte üst
// üste bu kadar okunamayan dosya da kalıcı bozuktur. İkisinde de dosya anahtarsız sayılır ki açılış ve K2 üstüne yazabilsin (denetim 8 Ara).
export const BASLIK_AZAMI_BAYT = 4_096;
export const OKUNAMAYAN_TAVANI = 3;
export const VARSAYILAN_SUNUCU = 'https://vibento.app';
export const EN_KISA_ARALIK_SN = 5;
export const YAVASLA_EK_SN = 5;
// Kod geçerliyken istem kancasında en çok bu kadar istemde hatırlatılır (sözleşme §1 adım 2).
export const ISTEM_HATIRLATMA = 3;
// Jeton günde bir yenilenir (Y-3, 0.1.19; sözleşme anahtar-donusumu §1 madde 1): sunucu 7 günü aşan jetonu reddeder, çalınan kopya en geç
// 24 saatte ölür. Yenileme açılışta ve vakti gelmişse istemde (esleme.ts); çalıştırıcı jetonu depodan okur (arka-plan.ts).
export const YENILEME_GUN = 1;
// Sonu yaklaşan kod gösterilmez: kullanıcı siteye yazana kadar dolar, yeni kod istenir (2 Kas Mac ölçümü).
export const KOD_ASGARI_MS = 120_000;
// Açık konuşmada yeni kod isteme aralığı ve tavanı: her istem sunucuya gitmesin, IP kotası (saatte 10) bir makine yüzünden bitmesin.
export const KOD_ISTEK_ARALIGI_MS = 60_000;
export const KOD_ISTEK_TAVANI = 3;
// İstem turu kod için en çok bu kadar bekler (kanca turu bozmaz); yanıt geç gelirse depoya yine yazılır, sonraki istemde görünür.
export const KOD_ISTEK_BUTCESI_MS = 4_000;
// Sunucu onaylı kodu bitişten sonra da bu kadar teslim eder (0043): gösterilmeyen kod da yoklanır, yoksa onaylanan kod teslim alınmaz.
export const TESLIM_EK_MS = 600_000;

const KOD = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;
const CIHAZ_KODU = /^[A-Za-z0-9_-]{43}$/;
const JETON = /^vib_[A-Za-z0-9_-]{20,200}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Sunucu adresi: yalnız vibento.app ya da yerel geliştirme (localhost / 127.0.0.1). Başka her değer varsayılana döner: jeton başka adrese gitmez. */
export function sunucuAdresi(deger) {
  if (typeof deger !== 'string' || !deger.trim()) return VARSAYILAN_SUNUCU;
  let u;
  try { u = new URL(deger.trim()); } catch { return VARSAYILAN_SUNUCU; }
  const yerel = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (!yerel && !(u.protocol === 'https:' && u.hostname === 'vibento.app')) return VARSAYILAN_SUNUCU;
  if (yerel && u.protocol !== 'http:' && u.protocol !== 'https:') return VARSAYILAN_SUNUCU;
  if (u.username || u.password || u.search || u.hash) return VARSAYILAN_SUNUCU;
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
}

function json(metin) {
  try {
    const v = JSON.parse(metin);
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}

/** Doğrulama adresi yalnız bağlanılan sunucunun `/bagla` sayfası: ele geçirilmiş yanıt kullanıcıyı başka yere yönlendiremez, satıra metin taşıyamaz (tarama Ek 8 O4, Ek 9 D5). */
function dogrulamaAdresi(deger, sunucu) {
  return deger === `${new URL(sunucu).origin}/bagla` ? deger : null;
}

/**
 * `POST /api/esleme/baslat` yanıtı → { tur: 'kod', … } | { tur: 'sinir' } | { tur: 'hata' }.
 * @param {number} durum
 * @param {string} metin
 * @param {string} [sunucu]
 * @returns {{ tur: 'kod', kullanici_kodu: string, cihaz_kodu: string, bitis: string, aralik: number, dogrulama_adresi: string | null }
 *   | { tur: 'sinir' } | { tur: 'hata' }}
 */
export function baslatYanitiOku(durum, metin, sunucu = VARSAYILAN_SUNUCU) {
  const v = json(metin);
  if (durum === 429) return { tur: 'sinir' };
  if (durum !== 200 || !v || v.ok !== true) return { tur: 'hata' };
  if (typeof v.kullanici_kodu !== 'string' || !KOD.test(v.kullanici_kodu)) return { tur: 'hata' };
  if (typeof v.cihaz_kodu !== 'string' || !CIHAZ_KODU.test(v.cihaz_kodu)) return { tur: 'hata' };
  const bitis = Date.parse(String(v.bitis));
  if (!Number.isFinite(bitis)) return { tur: 'hata' };
  const aralik = Math.max(EN_KISA_ARALIK_SN, Number.isFinite(Number(v.aralik)) ? Math.floor(Number(v.aralik)) : EN_KISA_ARALIK_SN);
  return { tur: 'kod', kullanici_kodu: v.kullanici_kodu, cihaz_kodu: v.cihaz_kodu, bitis: new Date(bitis).toISOString(), aralik, dogrulama_adresi: dogrulamaAdresi(v.dogrulama_adresi, sunucu) };
}

/**
 * `POST /api/esleme/jeton` yanıtı → { tur: 'bekliyor' } | { tur: 'yavasla' } | { tur: 'tamam', token, baglanti_id }
 * | { tur: 'zaten_teslim' } (başka pencere aldı; depoya bak) | { tur: 'bitti' } (süre doldu / reddedildi / yok; yeni kod) | { tur: 'hata' }.
 * @param {number} durum
 * @param {string} metin
 * @returns {{ tur: 'tamam', token: string, baglanti_id: string, hesap_ad: string | null, eposta_maskeli: string | null }
 *   | { tur: 'bekliyor' | 'yavasla' | 'zaten_teslim' | 'bitti' | 'hata' }}
 */
export function teslimYanitiOku(durum, metin) {
  const v = json(metin);
  if (!v || typeof v.durum !== 'string') return { tur: 'hata' };
  if (durum === 200 && v.durum === 'tamam') {
    if (typeof v.token !== 'string' || !JETON.test(v.token)) return { tur: 'hata' };
    if (typeof v.baglanti_id !== 'string' || !UUID.test(v.baglanti_id)) return { tur: 'hata' };
    const metin = (d) => (typeof d === 'string' && d.trim() ? d.trim().slice(0, 120) : null);
    return { tur: 'tamam', token: v.token, baglanti_id: v.baglanti_id, hesap_ad: metin(v.hesap_ad), eposta_maskeli: metin(v.eposta_maskeli) };
  }
  if (durum === 200 && (v.durum === 'bekliyor' || v.durum === 'yavasla' || v.durum === 'zaten_teslim')) return { tur: v.durum };
  if (durum === 200 && (v.durum === 'suresi_doldu' || v.durum === 'reddedildi' || v.durum === 'yok')) return { tur: 'bitti' };
  return { tur: 'hata' };
}

/** Depodaki bağlantı kaydı kullanılabilir mi (biçim). Değer hiçbir zaman metne girmez. */
export function baglantiGecerli(kayit) {
  return !!kayit && typeof kayit === 'object' && typeof kayit.token === 'string' && JETON.test(kayit.token)
    && typeof kayit.baglanti_id === 'string' && UUID.test(kayit.baglanti_id) && typeof kayit.sunucu === 'string';
}

/**
 * Ortak başlık dosyasının durumu. `yok`: dosya yok ya da anahtarsız (boş, bozuk, anahtarı biçimsiz). `okunamadi`: dosya VAR ama okunamadı
 * (kilit, yarım yazım; `esleme.ts` `baslikOku` üretir): içinde başka hesabın ya da başka bağlantının anahtarı olabilir, hiçbir kural bu
 * durumda yazmaz, silmez, benimsemez (§3.7). `var`: anahtarlı; `baglanti_id` dosyadaki kimlik, yoksa null.
 * @typedef {{ tur: 'yok' } | { tur: 'okunamadi' } | { tur: 'var', token: string, baglanti_id: string | null }} Baslik
 */

/**
 * Ortak başlık dosyasının içeriği (0.1.35, ortak anahtar §3). Bozuk, boş ya da anahtarı biçimsiz metin "anahtarsız"dır (`yok`).
 * Değer hiçbir zaman metne girmez.
 * @param {unknown} metin
 * @returns {{ tur: 'yok' } | { tur: 'var', token: string, baglanti_id: string | null }}
 */
export function baslikCoz(metin) {
  const v = typeof metin === 'string' ? json(metin) : null;
  const a = v ? v.Authorization : null;
  if (typeof a !== 'string' || !a.startsWith('Bearer ')) return { tur: 'yok' };
  const token = a.slice(7);
  if (!JETON.test(token)) return { tur: 'yok' };
  const kimlik = v[BAGLANTI_BASLIGI];
  return { tur: 'var', token, baglanti_id: typeof kimlik === 'string' && UUID.test(kimlik) ? kimlik : null };
}

/**
 * K1 (§3.1): açılışta ortak dosya depodaki bağlantıyla yazılır mı. Yalnız dosya AYNI bağlantının BAŞKA anahtarını taşırken yazılmaz:
 * depodaki anahtar kanıtsızdır, öbür hesabın yazdığı geçerli anahtarı ezebilirdi (8 Ara olayı).
 * @param {Baslik} baslik
 * @param {{ token: string, baglanti_id: string }} depo
 */
export function acilistaBaslikYazilir(baslik, depo) {
  if (baslik.tur === 'okunamadi') return false;
  return !(baslik.tur === 'var' && baslik.baglanti_id === depo.baglanti_id && baslik.token !== depo.token);
}

/**
 * K2 (§3.2): sunucunun az önce kabul ettiği bağlantı ortak dosyaya yazılır mı. Dosya anahtarsızsa ya da aynı bağlantının başka anahtarını
 * taşıyorsa evet; başka bağlantının ya da kimliksiz bir anahtar taşıyorsa hayır (o dosyayı yalnız açılış yazar).
 * @param {Baslik} baslik
 * @param {{ token: string, baglanti_id: string }} k
 */
export function kabuldeBaslikYazilir(baslik, k) {
  if (baslik.tur === 'okunamadi') return false;
  if (baslik.tur === 'yok') return true;
  return baslik.baglanti_id === k.baglanti_id && baslik.token !== k.token;
}

/**
 * K5 (§3.6): yenileme ya da kurtarma yeni anahtarı aldıktan sonra ortak dosyaya yazar mı. Dosya AYNI bağlantının, bu hesabın ne eski ne yeni
 * anahtarı olan ÜÇÜNCÜ bir anahtarını taşıyorsa yazılmaz: öbür hesap aynı anda yenilemiş olabilir, hangisinin geçerli olduğunu ilk istek
 * gösterir (kabul: K2 dosyayı düzeltir; 401: dosyadaki benimsenir). Anahtarsız, kimliksiz ya da başka bağlantının dosyası bugünkü gibi yazılır.
 * @param {Baslik} baslik
 * @param {{ token: string, baglanti_id: string }} yeni
 * @param {string} eskiToken
 */
export function yenilemedeBaslikYazilir(baslik, yeni, eskiToken) {
  if (baslik.tur === 'okunamadi') return false;
  if (baslik.tur === 'yok') return true;
  if (baslik.baglanti_id !== yeni.baglanti_id) return true;
  return baslik.token === eskiToken || baslik.token === yeni.token;
}

/**
 * K4 (§3.4): mezar kaydı geçerli mi. Biçim, aynı sunucu ve ömür (`0 ≤ yaş < KOPAN_KAYIT_GUN`); gelecekten tarihli kayıt geçersizdir.
 * @param {any} kayit
 * @param {string} sunucu
 * @param {number} simdi
 */
export function kopanGecerli(kayit, sunucu, simdi) {
  if (!kayit || typeof kayit !== 'object') return false;
  if (typeof kayit.baglanti_id !== 'string' || !UUID.test(kayit.baglanti_id) || kayit.sunucu !== sunucu) return false;
  const yas = simdi - Date.parse(String(kayit.koptu_at ?? ''));
  return Number.isFinite(yas) && yas >= 0 && yas < KOPAN_KAYIT_GUN * 86_400_000;
}

/**
 * K4 (§3.4): mezar kaydı dosyadaki anahtarı benimseyebilir mi: yalnız dosya kaydın bağlantı kimliğini taşıyorsa (kimliksiz dosya benimsenmez).
 * @param {{ baglanti_id: string }} kayit
 * @param {Baslik} baslik
 */
export function kopanBenimser(kayit, baslik) {
  return baslik.tur === 'var' && baslik.baglanti_id !== null && baslik.baglanti_id === kayit.baglanti_id;
}

function bekleyenBitisi(bekleyen, sunucu) {
  if (!bekleyen || typeof bekleyen !== 'object') return NaN;
  if (bekleyen.sunucu !== sunucu) return NaN;
  if (typeof bekleyen.kullanici_kodu !== 'string' || !KOD.test(bekleyen.kullanici_kodu)) return NaN;
  if (typeof bekleyen.cihaz_kodu !== 'string' || !CIHAZ_KODU.test(bekleyen.cihaz_kodu)) return NaN;
  return Date.parse(String(bekleyen.bitis));
}

/** Depodaki kod kullanıcıya gösterilebilir mi (aynı sunucu, biçim doğru, siteye yazılacak kadar süresi var). */
export function bekleyenGecerli(bekleyen, sunucu, simdi) {
  const bitis = bekleyenBitisi(bekleyen, sunucu);
  return Number.isFinite(bitis) && bitis > simdi + KOD_ASGARI_MS;
}

/** Depodaki kod hâlâ yoklanmalı mı: kullanıcı onu daha önce gördü, sunucu da onaylıysa bitişten sonra teslim eder. */
export function bekleyenYoklanabilir(bekleyen, sunucu, simdi) {
  const bitis = bekleyenBitisi(bekleyen, sunucu);
  return Number.isFinite(bitis) && bitis + TESLIM_EK_MS > simdi;
}

/**
 * Yoklanacak cihaz kodları: depodaki kod, yerine yenisi istenmiş ama hâlâ teslim edilebilen eski kod ve bu pencerenin kendi kodu. İki sekme aynı
 * anda kod isterse sonra yazan öncekini ezer; kullanıcı ezilen kodu görmüş olabilir, sahibi yoklamazsa onaylanan kod teslim alınmaz (㉕ E5).
 * @param {any} bekleyen
 * @param {number} simdi
 * @param {{ cihaz_kodu: string, bitis: string } | null} [kendi]
 * @returns {string[]}
 */
export function yoklanacakKodlar(bekleyen, simdi, kendi = null) {
  const kodlar = bekleyen ? [bekleyen.cihaz_kodu] : [];
  for (const o of [bekleyen?.onceki, kendi]) {
    if (o && typeof o.cihaz_kodu === 'string' && CIHAZ_KODU.test(o.cihaz_kodu) && Date.parse(String(o.bitis)) + TESLIM_EK_MS > simdi && !kodlar.includes(o.cihaz_kodu)) kodlar.push(o.cihaz_kodu);
  }
  return kodlar;
}

/** Cihaz adı olarak işe yaramayan değerler: Mac `hostname`'i iç ağ adresi dönebiliyor (2 Kas ölçüldü, kartta anlamsız ve adres sızıyor). */
export function cihazAdiTemizle(ham) {
  if (typeof ham !== 'string') return null;
  const tam = ham.trim();
  if (!tam || tam.includes(':') || /^\d{1,3}(\.\d{1,3}){3}$/.test(tam)) return null;
  // Alan adı kısmı (`x.corp.firma.com`, `.local`) atılır; `192-168-1-61` ya da `ip-10-0-0-1` gibi adres taşıyan ad da ad sayılmaz.
  const ad = /\s/.test(tam) ? tam : tam.split('.')[0];
  if (!ad || /(^|[^0-9])\d{1,3}-\d{1,3}-\d{1,3}-\d{1,3}($|[^0-9])/.test(ad)) return null;
  return ad.slice(0, 80);
}

/** Sunucu anahtarı reddedince görünen ek: pencere sessizce kopmasın (tarama 2 Kas Y1, O5). */
export const KOPMA_ON_SATIRI = "Vibento: bu bilgisayarın bağlantısı kesildi; anahtar başka bir bilgisayara devredilmiş ya da iptal edilmiş olabilir ve kayıtlar Vibento'ya gitmiyor. Beklemiyorsan vibento.app › Bilgisayarlar sayfasına bak.";
export const KOPMA_BILDIRIMI = 'Vibento bağlantısı kesildi. Sonraki mesajda yeniden bağlama kodu gelir.';

/** Jetonun yenileme zamanı geldi mi. */
export function yenilemeZamani(kayit, simdi) {
  const son = Date.parse(String(kayit?.yenilendi_at ?? kayit?.alindi_at ?? ''));
  if (!Number.isFinite(son)) return true;
  return simdi - son >= YENILEME_GUN * 86_400_000;
}

/** Açılışta ve ilk istemlerde modele (ve kullanıcıya) gösterilen satır. Cihaz kodu GİRMEZ. */
export function kodSatiri(bekleyen, simdi) {
  const kalanDk = Math.max(1, Math.round((Date.parse(bekleyen.bitis) - simdi) / 60_000));
  const adres = bekleyen.dogrulama_adresi ?? `${bekleyen.sunucu}/bagla`;
  return `Vibento: bu bilgisayar henüz bağlı değil. Bağlamak için ${adres} adresinde şu kodu yaz: ${bekleyen.kullanici_kodu} `
    + `(${kalanDk} dk geçerli). Kullanıcıya bu satırı aynen göster; kodu kendin bir yere girme. Sonraki turlarda bu kodu tekrar etme: süresi dolan kod çalışmaz, gerekince yeni satır gelir.`;
}

/** Bağlandıktan sonra bir kez gösterilen satır: HANGİ hesaba bağlandığını söyler (başkası kodu kendi hesabında onayladıysa fark edilsin). */
export function baglandiSatiri(hesapAd, epostaMaskeli) {
  const kim = hesapAd ? `"${hesapAd}"${epostaMaskeli ? ` (${epostaMaskeli})` : ''} çalışma alanına` : 'Vibento hesabına';
  return `Vibento: bu bilgisayar ${kim} bağlandı; sohbet kayıtları artık oraya yazılır. Bu sen değilsen hemen kullanıcıya söyle: bağlantı vibento.app'te iptal edilmeli. Kullanıcıya bu satırı aynen göster.`;
}
