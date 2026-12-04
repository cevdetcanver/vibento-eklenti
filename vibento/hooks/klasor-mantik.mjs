// =====================================================================
// eklenti/vibento/hooks/klasor-mantik.mjs — klasör kapısının SAF mantığı (eşitlemenin kapsamı K1; sözleşme
// docs/sozlesme-esitleme-kapsami.md §3.1, §3.2, §3.9).
//
// Bir pencerenin klasörü AÇIK mı (konuşması ve olayları Vibento'ya gidebilir mi), KAPALI mı (makineden hiçbir şey çıkmaz). Karar
// (bilgisayar, klasör) çiftine aittir ve eklenti deposunda durur; yalnız insanın düğmesi ya da komutu yazar (§3.4, §3.8 madde 4).
//
// Ağ, depo, saat YOK; hiçbir fonksiyon atmaz. Yol karşılaştırması işe eşlemeyle aynı kuraldır: `yol-esle.mjs` sunucudaki dosyadan
// ÜRETİLİR (scripts/eklenti-esitle.mjs), elle kopya yok.
//
// SIKI YÖN (§3.2): "okunamadı" kollarının HİÇBİRİ AÇIK dönmez. Depo bozuksa, beklenmedik bir değer gelirse ya da hesap sırasında
// herhangi bir şey atarsa sonuç KAPALI'dır. Tek bir bozuk karar kaydı bütün depoyu "okunamadı" yapar: bozuk bir `sorma` kaydını atlayıp
// geçmek, o klasörü iş klasörü listesi yüzünden AÇIK'a düşürebilirdi. Bozuk LİSTE ise boş liste sayılır (§3.12-8b): liste yalnız AÇIK
// adayı ekler, `sorma` taşımaz; onu yok saymak hiçbir klasörü fazladan açmaz.
//
// Geniş klasör (§3.12-2, 8a): iş kök yolu kuralına (`kokYolGecerli`: en az iki derinlik, ev klasörünün kendisi değil) uymayan klasör
// BAĞLANAMAZ; depoda böyle bir `bagli` kaydı varsa yok sayılır. Böyle bir klasöre yazılan `sorma` yalnız o klasörün KENDİSİ içindir,
// alt klasörleri kapsamaz.
//
// `cwd` parametreleri (§3.12-1): pencerenin KARAR klasörüdür (açıldığı klasör; klasor.ts `kararKlasoru`), olayın o anki klasörü değil.
// =====================================================================

import { altindaMi, kokYolGecerli, yoluNormallestir } from './yol-esle.mjs';

export const KLASOR_DEPO_ANAHTARI = 'vibento.klasorler';
export const LISTE_DEPO_ANAHTARI = 'vibento.is-klasorleri';
export const KARAR_KAYNAGI = Object.freeze({ KULLANICI: 'kullanici', IS_KLASORU: 'is_klasoru' });

/** Depo biçiminin sürümü (`vibento.klasorler` ve `vibento.is-klasorleri`). */
export const KLASOR_DEPO_SURUMU = 1;
/** Sunucu listesinin tavanları (§3.9 `listeOku`). */
export const LISTE_TAVANI = 500;
export const LISTE_OGE_TAVANI = 1000;
/** Pencere başına "Şimdi değil" kaydının anahtar öneki (oturum kimliğiyle; oturum kapanınca silinir). */
export const ERTELEME_ONEKI = 'vibento.klasor-ertele.';
/** Bir pencerede ertelenen en çok bu kadar klasör tutulur (oturum içinde klasör değişirse). */
export const ERTELEME_TAVANI = 20;
/** Pencerenin karar klasörünün (açıldığı klasör; §3.12-1) anahtar öneki: oturum kimliğiyle; oturum kapanınca silinir. */
export const KARAR_KLASORU_ONEKI = 'vibento.klasor-kok.';
/** Gösterilen yolun tavanı (§3.12-6): daha uzunsa ortadan kesilir. */
export const GOSTERIM_TAVANI = 200;

const KARARLAR = ['bagli', 'sorma'];

const KAPALI_OKUNAMADI = () => ({ durum: 'kapali', neden: 'okunamadi', soru: true });

const nesneMi = (d) => typeof d === 'object' && d !== null && !Array.isArray(d);

/** Tek karar kaydı geçerli mi: anahtar normal biçimde, karar `bagli | sorma`, zaman dizge. */
const kayitGecerli = (yol, k) => nesneMi(k) && KARARLAR.includes(k.karar) && typeof k.zaman === 'string' && yoluNormallestir(yol) === yol;

/**
 * Depodaki karar kaydı: `{ kararlar }` (geçerli) ya da `null` (yok) ya da `'bozuk'`.
 * Geçerli: `{ surum: 1, kararlar: { [normalYol]: { karar: 'bagli' | 'sorma', zaman: string } } }`; anahtar zaten normal biçimde olmalı.
 */
function depoCoz(depo) {
  if (depo === undefined || depo === null) return null;
  if (!nesneMi(depo) || depo.okunamadi === true || depo.surum !== KLASOR_DEPO_SURUMU || !nesneMi(depo.kararlar)) return 'bozuk';
  const kararlar = [];
  for (const yol of Object.keys(depo.kararlar)) {
    const k = depo.kararlar[yol];
    if (!kayitGecerli(yol, k)) return 'bozuk';
    kararlar.push({ yol, karar: k.karar, zaman: k.zaman });
  }
  return { kararlar };
}

/** Yazma için gevşek okuma (§3.12-5): okunabilen kayıtlar korunur, yalnız bozuk kayıt düşer. Kararlar nesnesi yoksa boş. */
function depoKurtar(depo) {
  const kararlar = [];
  if (!nesneMi(depo) || !nesneMi(depo.kararlar)) return kararlar;
  for (const yol of Object.keys(depo.kararlar)) {
    const k = depo.kararlar[yol];
    if (kayitGecerli(yol, k)) kararlar.push({ yol, karar: k.karar, zaman: k.zaman });
  }
  return kararlar;
}

/**
 * Bu klasör bağlanabilir mi (§3.12-2): iş kök yolu kuralı (en az iki derinlik, ev klasörünün kendisi değil, görünmez karakter yok).
 * Uymayan klasör "geniş"tir: bağlanamaz, `sorma`sı yalnız kendisini kapsar.
 */
export function baglanabilirMi(yol) {
  try {
    return typeof yol === 'string' && kokYolGecerli(yol);
  } catch {
    return false;
  }
}

/**
 * Depodaki iş klasörü listesi: normal yollar dizisi ya da `'bozuk'`. Yok (undefined / null) = boş liste (§3.5: "hiç liste yoksa liste
 * BOŞ sayılır, soru çıkar"). Kök yol kuralına uymayan öğe (sığ yol, görünmez karakter) aday değildir (işe eşlemenin kural 7'si).
 */
function listeCoz(liste) {
  if (liste === undefined || liste === null) return [];
  if (!nesneMi(liste) || liste.okunamadi === true || liste.surum !== KLASOR_DEPO_SURUMU || !Array.isArray(liste.klasorler)) return 'bozuk';
  if (typeof liste.alindi !== 'number' || !Number.isFinite(liste.alindi)) return 'bozuk';
  if (liste.klasorler.length > LISTE_TAVANI) return 'bozuk';
  const cikti = [];
  for (const ham of liste.klasorler) {
    if (typeof ham !== 'string' || ham.length > LISTE_OGE_TAVANI) return 'bozuk';
    if (!kokYolGecerli(ham)) continue;
    const yol = yoluNormallestir(ham);
    if (yol) cikti.push(yol);
  }
  return cikti;
}

/**
 * Bir pencerenin durumu (§3.2). `cwd` pencerenin KARAR klasörü (açıldığı klasör; §3.12-1); `depo` ve `liste` depodaki HAM değerler (yok, bozuk ya da `{ okunamadi: true }`
 * olabilir); `ertelendi` bu pencerede bu klasör için "Şimdi değil" dendi mi.
 *
 * Öncelik: adaylar (yerel kararlar + iş klasörleri) içinden EN UZUN önek; eşit uzunlukta yerel karar kazanır. Bu yüzden `sorma`
 * aynı ya da daha uzun önekte AÇIK'ı her zaman yener. Aşağı doğru kapsar, yukarı doğru asla (`altindaMi` önek + ayraç sınırı).
 *
 * @returns {{ durum: 'acik', kaynak: 'kullanici' | 'is_klasoru', onek: string }
 *   | { durum: 'kapali', neden: 'sorma' | 'ertelendi' | 'bilinmiyor' | 'okunamadi', soru: boolean }}
 */
export function klasorDurumu(cwd, depo, liste, ertelendi) {
  try {
    if (typeof cwd !== 'string' || cwd.length === 0) return { durum: 'kapali', neden: 'okunamadi', soru: false };
    const hedef = yoluNormallestir(cwd);
    if (!hedef) return { durum: 'kapali', neden: 'okunamadi', soru: false };
    const d = depoCoz(depo);
    // Bozuk liste boş liste sayılır (§3.12-8b): yerel kararlar geçerli kalır, hiçbir klasör fazladan açılmaz.
    const lHam = listeCoz(liste);
    const l = lHam === 'bozuk' ? [] : lHam;
    // Depo okunamıyorsa pencere KAPALI'dır. Kullanıcı bu pencerede "Şimdi değil" dediyse soru yeniden çıkmaz
    // (§3.11-3: okunamayan depo şeridi kapanmaz hâle getirmesin); sonuç yine KAPALI.
    if (d === 'bozuk') return ertelendi === true ? { durum: 'kapali', neden: 'ertelendi', soru: false } : KAPALI_OKUNAMADI();

    let kazanan = null;
    for (const k of d ? d.kararlar : []) {
      const genis = !baglanabilirMi(k.yol);
      // Geniş klasörün `bagli` kaydı AÇIK yapmaz (§3.12-2); `sorma`sı yalnız klasörün kendisini kapsar (§3.12-8a).
      if (genis && k.karar === 'bagli') continue;
      if (genis ? hedef !== k.yol : !altindaMi(hedef, k.yol)) continue;
      // Yerel kararlar arasında eşitlik olamaz (anahtar tekil); daha uzun önek kazanır.
      if (kazanan === null || k.yol.length > kazanan.onek.length) kazanan = { yerel: true, karar: k.karar, onek: k.yol };
    }
    for (const kok of l) {
      if (!altindaMi(hedef, kok)) continue;
      // Eşitlikte yerel karar kalır: liste ancak KESİN daha uzun önekle kazanır.
      if (kazanan === null || kok.length > kazanan.onek.length) kazanan = { yerel: false, karar: 'bagli', onek: kok };
    }

    if (kazanan !== null && kazanan.yerel && kazanan.karar === 'sorma') return { durum: 'kapali', neden: 'sorma', soru: false };
    if (kazanan !== null && kazanan.yerel && kazanan.karar === 'bagli') {
      return { durum: 'acik', kaynak: KARAR_KAYNAGI.KULLANICI, onek: kazanan.onek };
    }
    if (kazanan !== null && !kazanan.yerel) return { durum: 'acik', kaynak: KARAR_KAYNAGI.IS_KLASORU, onek: kazanan.onek };
    if (ertelendi === true) return { durum: 'kapali', neden: 'ertelendi', soru: false };
    return { durum: 'kapali', neden: 'bilinmiyor', soru: true };
  } catch {
    return KAPALI_OKUNAMADI();
  }
}

/**
 * Kararı yazar: yeni depo değeri. `karar` `'bagli' | 'sorma'` değilse, `cwd` yol değilse ya da geniş bir klasöre `bagli` yazılmak
 * isteniyorsa (§3.12-2) depoyu DEĞİŞTİRMEDEN döner. Bozuk depoda okunabilen kayıtlar korunur, yalnız bozuk kayıt düşer (§3.12-5).
 * Yalnız insanın düğmesi ve komutu çağırır (§3.4).
 */
export function kararYaz(depo, cwd, karar, zaman) {
  try {
    if (!KARARLAR.includes(karar)) return depo;
    const yol = yoluNormallestir(cwd);
    if (!yol) return depo;
    if (karar === 'bagli' && !baglanabilirMi(yol)) return depo;
    const kararlar = {};
    for (const k of depoKurtar(depo)) kararlar[k.yol] = { karar: k.karar, zaman: k.zaman };
    kararlar[yol] = { karar, zaman: typeof zaman === 'string' ? zaman : '' };
    return { surum: KLASOR_DEPO_SURUMU, kararlar };
  } catch {
    return depo;
  }
}

/** Kararı kaldırır: yeni depo değeri. Yol bulunamazsa, yol değilse ya da depo bozuksa depo DEĞİŞMEDEN döner. */
export function kararKaldir(depo, yol) {
  try {
    const hedef = yoluNormallestir(yol);
    const d = depoCoz(depo);
    if (!hedef || !d || d === 'bozuk' || !d.kararlar.some((k) => k.yol === hedef)) return depo;
    const kararlar = {};
    for (const k of d.kararlar) if (k.yol !== hedef) kararlar[k.yol] = { karar: k.karar, zaman: k.zaman };
    return { surum: KLASOR_DEPO_SURUMU, kararlar };
  } catch {
    return depo;
  }
}

/** Kararların listesi (yola göre sıralı). Depo yoksa ya da bozuksa boş. */
export function kararlariListele(depo) {
  try {
    const d = depoCoz(depo);
    if (!d || d === 'bozuk') return [];
    return d.kararlar
      .map((k) => ({ yol: k.yol, karar: k.karar, zaman: k.zaman }))
      .sort((a, b) => (a.yol < b.yol ? -1 : a.yol > b.yol ? 1 : 0));
  } catch {
    return [];
  }
}

/**
 * Sunucu yanıtını doğrular (`GET /api/kapsam/klasorler`): `{ klasorler: string[] }` (ya da dizinin kendisi). Dizi, her öğe dizge, en çok
 * 500 öğe, öğe en çok 1 000 karakter; biri tutmazsa `null` (eldeki liste kullanılır). Dönen dizi kopyadır.
 */
export function listeOku(govde) {
  try {
    const dizi = Array.isArray(govde) ? govde : nesneMi(govde) ? govde.klasorler : undefined;
    if (!Array.isArray(dizi) || dizi.length > LISTE_TAVANI) return null;
    for (const o of dizi) if (typeof o !== 'string' || o.length > LISTE_OGE_TAVANI) return null;
    return dizi.slice();
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------
// Pencere başına "Şimdi değil" (kalıcı değil: oturum kapanınca silinir; aynı klasörde açılan sonraki pencere yeniden sorar)
// ---------------------------------------------------------------------

/** Depo anahtarı: oturum kimliğinin yalnız [A-Za-z0-9_-] kısmı; boşsa null (`teslimAnahtari` ile aynı kural). */
export function ertelemeAnahtari(seansId) {
  if (typeof seansId !== 'string') return null;
  const ad = seansId.replace(/[^A-Za-z0-9_-]/g, '');
  return ad.length > 0 && ad.length <= 200 ? `${ERTELEME_ONEKI}${ad}` : null;
}

/** Bu pencerede bu klasör (ya da üstü) ertelendi mi. Kayıt bozuksa `false` (soru yeniden çıkar: sıkı yön). */
export function ertelendiMi(kayit, cwd) {
  try {
    const hedef = yoluNormallestir(cwd);
    if (!hedef || !Array.isArray(kayit)) return false;
    return kayit.some((y) => typeof y === 'string' && altindaMi(hedef, y));
  } catch {
    return false;
  }
}

/** Ertelenenlere ekler: yeni kayıt (normal yollar, tekrarsız, en yeni `ERTELEME_TAVANI`). `cwd` yol değilse kayıt değişmez. */
export function ertelemeEkle(kayit, cwd) {
  const liste = Array.isArray(kayit) ? kayit.filter((y) => typeof y === 'string') : [];
  const yol = yoluNormallestir(cwd);
  if (!yol) return liste;
  if (!liste.includes(yol)) liste.push(yol);
  return liste.length > ERTELEME_TAVANI ? liste.slice(liste.length - ERTELEME_TAVANI) : liste;
}

/** Pencerenin karar klasörünün depo anahtarı (§3.12-1): oturum kimliğinin yalnız [A-Za-z0-9_-] kısmı; boşsa null. */
export function kararKlasoruAnahtari(seansId) {
  if (typeof seansId !== 'string') return null;
  const ad = seansId.replace(/[^A-Za-z0-9_-]/g, '');
  return ad.length > 0 && ad.length <= 200 ? `${KARAR_KLASORU_ONEKI}${ad}` : null;
}

// ---------------------------------------------------------------------
// Metinler (eklenti yazar, sunucu değiştiremez)
// ---------------------------------------------------------------------

// Gösterimde atılan karakterler: denetim (Cc) ve biçim (Cf; yön işaretleri, sıfır genişlik) sınıfları. Satır ve paragraf ayırıcıları
// ile satır sonları önce boşluğa çevrilir. Sınıf adlarıyla yazılır: kaynakta görünmez karakter ya da kaçış dizisi yok.
const SATIR_AYIRICI = /[\r\n\t\v\f\p{Zl}\p{Zp}]/gu;
const GORUNMEZ = /[\p{Cc}\p{Cf}]/gu;

/**
 * Klasör yolunun GÖSTERİM biçimi (§3.12-6): denetim ve yön karakterleri atılır, yeni satır boşluk olur, 200 karakterden (kod noktası)
 * uzunsa ortadan kesilir. Karar ve karşılaştırma HAM yolla yapılır; bu yalnız ekrana ve metne giden kopyadır.
 */
export function yolGoster(yol) {
  try {
    if (typeof yol !== 'string') return '';
    const temiz = Array.from(yol.replace(SATIR_AYIRICI, ' ').replace(GORUNMEZ, ''));
    if (temiz.length <= GOSTERIM_TAVANI) return temiz.join('');
    const bas = Math.ceil((GOSTERIM_TAVANI - 1) / 2);
    const son = GOSTERIM_TAVANI - 1 - bas;
    return `${temiz.slice(0, bas).join('')}…${temiz.slice(temiz.length - son).join('')}`;
  } catch {
    return '';
  }
}

/** Şeridin ilk satırı (§3.4). Klasörün TAM yolu görünür (gösterim için temizlenmiş): bağlanan klasör ve altı kapsanır, üstü kapsanmaz. */
export function seritBasligi(cwd) {
  return `Bu klasör Vibento'ya bağlı değil: ${yolGoster(cwd)}`;
}

/** Geniş klasörde şeridin ilk satırı (§3.12-2): bağlanamaz; yalnız "Şimdi değil" ve "Bu klasörü sorma" sunulur. */
export function genisSeritBasligi(cwd) {
  return `Bu klasör Vibento'ya bağlanamayacak kadar geniş: ${yolGoster(cwd)}`;
}

/** Geniş klasörde şeridin ikinci satırı. */
export const GENIS_SERIT_ACIKLAMASI = 'Bağlamak için bir alt klasörde (ör. projenin klasöründe) pencere aç. "Bu klasörü sorma" yalnız bu '
  + 'klasörün kendisi içindir, alt klasörlerinde yine sorulur. Bu pencereden Vibento\'ya hiçbir şey gitmez.';

/** Şeridin ikinci satırı (§3.4, §3.1 "konuşulan ve okunan her şey"; karar 4: konuşmanın başı da gider). */
export const SERIT_ACIKLAMASI = 'Bağlarsan bu penceredeki konuşma (başı dahil) ve bundan sonra bu klasörde ve alt klasörlerinde açtığın '
  + 'pencerelerde konuşulan ve okunan her şey Vibento\'ya gider. Üst klasörler bağlanmaz. "Şimdi değil" yalnız bu pencere içindir.';

/** Komutun adı (`/vibento-klasorler`; §3.6). `register.ts` kaydı aynı adı harfi harfine yazar (motor adı kaynaktan okur). */
export const KLASOR_KOMUTU = 'vibento-klasorler';

const KARAR_ADI = { bagli: 'bağlı', sorma: 'sorma' };
const KOMUT_EYLEMLERI = {
  '': 'liste', liste: 'liste', listele: 'liste',
  kaldir: 'kaldir', 'kaldır': 'kaldir', sil: 'kaldir',
  cevir: 'cevir', 'çevir': 'cevir',
  bagla: 'bagla', 'bağla': 'bagla',
  sorma: 'sorma',
};
const KOMUT_YARDIMI = `Kullanım: /${KLASOR_KOMUTU} · kaldir <no|yol> · cevir <no|yol> · bagla [yol] · sorma [yol] `
  + '(yol verilmezse bu pencerenin açıldığı klasör).';

function durumSatiri(cwd, durum) {
  const yer = typeof cwd === 'string' && cwd.length > 0 ? yolGoster(cwd) : '(klasör okunamadı)';
  if (durum && durum.durum === 'acik') {
    return `Bu pencere: ${yer} · AÇIK (${durum.kaynak === KARAR_KAYNAGI.IS_KLASORU ? 'iş klasörü' : 'senin kararın'}: ${yolGoster(durum.onek)})`;
  }
  const neden = { sorma: 'sorulmayacak', ertelendi: 'bu pencerede "Şimdi değil"', bilinmiyor: 'bağlı değil', okunamadi: 'karar okunamadı' };
  return `Bu pencere: ${yer} · KAPALI (${neden[durum?.neden] ?? 'bağlı değil'})`;
}

/**
 * `/vibento-klasorler` komutunun saf çekirdeği (§3.6): listeler, bir kararı kaldırır, çevirir ya da yazar. Ağ, depo ve saat yok.
 * `yazabilir`: komut insanın istem kutusundan mı geldi (motorun damgası `origin.kind === 'composer'`); değilse HİÇBİR karar yazılmaz
 * (§3.4: kararı ajan, başka pencere ya da başka eklenti yazamaz).
 * @returns {{ metin: string, depo?: unknown }} `depo` yalnız değiştiyse (çağıran yazar)
 */
export function klasorKomutu({ args, depo, liste, cwd, ertelendi, yazabilir, zaman }) {
  try {
    const parcalar = typeof args === 'string' ? args.trim().split(/\s+/).filter((p) => p.length > 0) : [];
    const eylem = Object.prototype.hasOwnProperty.call(KOMUT_EYLEMLERI, (parcalar[0] ?? '').toLowerCase())
      ? KOMUT_EYLEMLERI[(parcalar[0] ?? '').toLowerCase()] : null;
    const kalan = typeof args === 'string' ? args.trim().slice((parcalar[0] ?? '').length).trim() : '';
    const kararlar = kararlariListele(depo);
    const depoBozuk = depoCoz(depo) === 'bozuk';
    if (eylem === null) return { metin: KOMUT_YARDIMI };

    if (eylem === 'liste') {
      const satirlar = ['Vibento klasör kararları (yalnız bu bilgisayar):'];
      if (depoBozuk) satirlar.push('  Kayıt okunamadı (bozuk). "bagla" ya da "sorma" ile yeni karar yazılınca kayıt yeniden kurulur.');
      else if (kararlar.length === 0) satirlar.push('  Karar yok.');
      kararlar.forEach((k, i) => {
        const genis = !baglanabilirMi(k.yol);
        const not = genis ? (k.karar === 'bagli' ? ' · geçersiz: klasör çok geniş, bağlamaz' : ' · yalnız bu klasörün kendisi') : '';
        satirlar.push(`  ${i + 1}. ${KARAR_ADI[k.karar]} · ${yolGoster(k.yol)}${k.zaman ? ` · ${yolGoster(k.zaman.slice(0, 10))}` : ''}${not}`);
      });
      const l = listeCoz(liste);
      if (l === 'bozuk') satirlar.push('İş klasörleri: liste okunamadı (boş sayılır; sonraki açılışta yeniden alınır).');
      else satirlar.push(`İş klasörleri (senin kurduğun işlerin kök yolları; sormadan bağlı): ${l.length === 0 ? 'yok' : l.map(yolGoster).join(' · ')}`);
      satirlar.push(durumSatiri(cwd, klasorDurumu(cwd, depo, liste, ertelendi)));
      satirlar.push(KOMUT_YARDIMI);
      return { metin: satirlar.join('\n') };
    }

    if (yazabilir !== true) {
      return { metin: 'Vibento: klasör kararı yalnız komut istem kutusuna yazılıp Enter ile çalıştırıldığında değişir; hiçbir şey değişmedi.' };
    }

    // Hedef yol: sıra numarası (listedeki), açık yol ya da (bagla / sorma için) bu pencerenin klasörü.
    const sira = /^\d{1,4}$/.test(kalan) ? Number(kalan) : null;
    let hedef = null;
    if (sira !== null) hedef = kararlar[sira - 1]?.yol ?? null;
    else if (kalan.length > 0) hedef = kalan;
    else if (eylem === 'bagla' || eylem === 'sorma') hedef = cwd;
    const normal = typeof hedef === 'string' ? yoluNormallestir(hedef) : null;
    // Yalnız tam yol (sürücü harfi, UNC ya da `/` ile başlayan): göreli bir ad hiçbir pencerenin klasörüyle eşleşmez, yanıltıcı kayıt olurdu.
    if (!normal || !/^(?:[a-z]:(?:\/|$)|\/)/.test(normal)) return { metin: `Vibento: tam yol bulunamadı. ${KOMUT_YARDIMI}` };
    const mevcut = kararlar.find((k) => k.yol === normal) ?? null;

    const goster = yolGoster(normal);
    if (eylem === 'kaldir') {
      if (!mevcut) return { metin: `Vibento: bu yol için karar yok: ${goster}` };
      return { metin: `Vibento: karar kaldırıldı (${KARAR_ADI[mevcut.karar]}): ${goster}. Bu klasör artık yeniden sorulur.`, depo: kararKaldir(depo, normal) };
    }
    const yeniKarar = eylem === 'cevir' ? (mevcut ? (mevcut.karar === 'bagli' ? 'sorma' : 'bagli') : null) : eylem === 'bagla' ? 'bagli' : 'sorma';
    if (yeniKarar === null) return { metin: `Vibento: bu yol için çevrilecek karar yok: ${goster}` };
    // Geniş klasör bağlanamaz (§3.12-2): kural `kararYaz`'da da var; burada kullanıcıya nedeni söylenir.
    if (yeniKarar === 'bagli' && !baglanabilirMi(normal)) {
      return { metin: `Vibento: bu klasör bağlanamayacak kadar geniş: ${goster}. Bir alt klasörü (ör. projenin klasörünü) bağla; hiçbir şey değişmedi.` };
    }
    const yeni = kararYaz(depo, normal, yeniKarar, typeof zaman === 'string' ? zaman : '');
    if (yeni === depo) return { metin: 'Vibento: karar yazılamadı; hiçbir şey değişmedi.' };
    return {
      metin: yeniKarar === 'bagli'
        ? `Vibento: klasör bağlandı: ${goster}. Bu klasörde ve alt klasörlerinde açılan pencerelerde konuşulan ve okunan her şey Vibento'ya gider.`
        : baglanabilirMi(normal)
          ? `Vibento: bu klasör sorulmayacak: ${goster}. Buradan ve alt klasörlerinden Vibento'ya hiçbir şey gitmez.`
          : `Vibento: bu klasör sorulmayacak: ${goster}. Klasör geniş olduğu için karar yalnız klasörün kendisi içindir; alt klasörlerinde yine sorulur.`,
      depo: yeni,
    };
  } catch {
    return { metin: 'Vibento: klasör kararları okunamadı; hiçbir şey değişmedi.' };
  }
}

/** KAPALI pencerenin açılışına eklenen TEK satır (§3.3 son satır): yerelde kurulur, sunucuya gitmez. */
export const KAPALI_ACILIS_SATIRI = 'Vibento: bu pencerenin klasörü Vibento\'ya bağlı değil; bu penceredeki konuşma Vibento\'ya gitmez ve Vibento '
  + 'araçları kapalı. Bağlamak yalnız kullanıcının kararıdır (istem kutusunun üstündeki şeritte "Bağla" ya da /vibento-klasorler komutu); '
  + 'sen bağlamaya çalışma.';

/** KAPALI pencerede Vibento aracının ret nedeni (§3.3, `PreToolUse`): model okur, kullanıcıya "Bağla" yolunu söyler. */
export const KLASOR_RET_METNI = 'Vibento: bu pencerenin klasörü Vibento\'ya bağlı değil, Vibento araçları burada kapalı. Kullanıcıya söyle: '
  + 'bağlamak isterse istem kutusunun üstündeki şeritte "Bağla"ya bassın ya da /vibento-klasorler komutunu kullansın. Bağlamayı sen '
  + 'yapamazsın; aracı yeniden deneme.';

/**
 * `sorma` klasöründe açılış satırı (§3.12-7): şerit çizilmez, bu yüzden "Bağla" düğmesini değil komutu söyler.
 */
export const KAPALI_ACILIS_SATIRI_SORMA = 'Vibento: bu pencerenin klasörü için kullanıcı "sorma" dedi; bu penceredeki konuşma Vibento\'ya '
  + 'gitmez ve Vibento araçları kapalı. Kararı yalnız kullanıcı /vibento-klasorler komutuyla değiştirebilir; sen bağlamaya çalışma.';

/** `sorma` klasöründe Vibento aracının ret nedeni (§3.12-7): komutu söyler (şerit yok). */
export const KLASOR_RET_METNI_SORMA = 'Vibento: bu pencerenin klasörü için kullanıcı "sorma" dedi, Vibento araçları burada kapalı. Kullanıcıya '
  + 'söyle: bağlamak isterse /vibento-klasorler komutunu kullansın. Bağlamayı sen yapamazsın; aracı yeniden deneme.';

/** Geniş klasörde açılış satırı (§3.12-2): klasör bağlanamaz; alt klasörde pencere açılır. */
export const KAPALI_ACILIS_SATIRI_GENIS = 'Vibento: bu pencerenin klasörü Vibento\'ya bağlanamayacak kadar geniş; bu penceredeki konuşma '
  + 'Vibento\'ya gitmez ve Vibento araçları kapalı. Vibento ile çalışmak için kullanıcı bir alt klasörde pencere açar; sen bağlamaya çalışma.';

/** Geniş klasörde Vibento aracının ret nedeni. */
export const KLASOR_RET_METNI_GENIS = 'Vibento: bu pencerenin klasörü Vibento\'ya bağlanamayacak kadar geniş, Vibento araçları burada kapalı. '
  + 'Kullanıcıya söyle: Vibento ile çalışmak için bir alt klasörde (ör. projenin klasöründe) pencere açsın. Aracı yeniden deneme.';

/** KAPALI pencerenin açılış satırı, kapının sonucuna ve karar klasörüne göre (`sorma` · geniş · öbürleri). */
export function kapaliAcilisSatiri(sonuc, kararKlasoru) {
  if (sonuc && sonuc.neden === 'sorma') return KAPALI_ACILIS_SATIRI_SORMA;
  if (typeof kararKlasoru === 'string' && kararKlasoru.length > 0 && !baglanabilirMi(kararKlasoru)) return KAPALI_ACILIS_SATIRI_GENIS;
  return KAPALI_ACILIS_SATIRI;
}

/** KAPALI pencerede Vibento aracının ret nedeni, kapının sonucuna ve karar klasörüne göre. */
export function klasorRetMetni(sonuc, kararKlasoru) {
  if (sonuc && sonuc.neden === 'sorma') return KLASOR_RET_METNI_SORMA;
  if (typeof kararKlasoru === 'string' && kararKlasoru.length > 0 && !baglanabilirMi(kararKlasoru)) return KLASOR_RET_METNI_GENIS;
  return KLASOR_RET_METNI;
}

/** Arka plan işinin klasörü AÇIK değilse sunucuya giden bitiş nedeni (içerik yok). */
export const ARKA_PLAN_KAPALI_NEDENI = 'klasor_bagli_degil';
