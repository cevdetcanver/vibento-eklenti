// ÜRETİLDİ: scripts/eklenti-esitle.mjs (kaynak src/server/yol-esle.mjs). Elle düzenleme.
// Eklentinin klasör kapısı (klasor-mantik.mjs) yolu işe eşlemeyle aynı kuralla karşılaştırır.
// =====================================================================
// src/server/yol-esle.mjs — cwd → iş eşlemesi (saf mantık, G/Ç yok).
//
// Claude Code hook'u `cwd` gönderir; iş kaydında `kok_yollar[]` var.
// Hangi işte olduğumuzu bu iki şeyi karşılaştırarak buluruz.
//
// Kurallar (hepsinin testi `tests/is-esleme.test.mjs`):
//   1. Ters bölü → bölü. Windows'ta `C:\kod\x`, kayıtta `C:/kod/x` olabilir.
//   2. Sondaki bölü atılır (`/srv/x/` = `/srv/x`), kök (`/`) hariç.
//   3. Windows yolları (sürücü harfiyle ya da UNC) küçük harfe indirilir;
//      posix yolları İNDİRİLMEZ — orada `/srv/X` ile `/srv/x` iki ayrı
//      klasördür ve öyle davranmak zorundayız.
//   4. Eşleşme ÖNEK eşleşmesidir ve sınır bölüde biter: `/srv/xyz`,
//      `/srv/x` işine ait DEĞİLDİR.
//   5. Birden çok iş eşleşirse EN UZUN önek kazanır (alt klasör, üst
//      klasörün işini ezer — `C:/kod/a/altmodul` ayrı bir işse o kazanır).
//   6. Hiçbiri eşleşmezse null → "Genel".
//   7. KÖK YOL KURALINA (`kokYolGecerli`) UYMAYAN KÖK ADAY DEĞİLDİR (yetki
//      borcu ⑮, sözleşme Ek 3): veritabanına kısıttan önce yazılmış ya da
//      kısıtı bir biçimde aşmış bir kök (`/`, `C:/`, görünmez karakterli
//      `/`) eşleyiciyi "her klasörün öneki" diye kandıramaz.
//   8. Kırpma YALNIZ ASCII boşluktur (U+0020, U+0009–U+000D), baş ve son.
//      JS `trim()` Unicode boşluklarını da (U+FEFF, U+00A0 …) kırpıyordu;
//      SQL kırpmadığı için iki yanı U+FEFF'li `/` veritabanında geçerli bir
//      yol, eşleyicide `/` oluyordu (K1, bağımsız okuma 12 Eki).
//
// ⚠ KÖK YOL KURALININ TEK KAYNAĞI BU DOSYADIR (⑤b · ⑭ · ⑮). `src/lib/kok-yol.ts`
//   bunu yeniden dışa aktarır (site eylemleri oradan çağırır); kural iki
//   dosyada iki kez yazılmaz. Neden burada: `.ts` → `.mjs` içe aktarma bu
//   depoda yerleşik yön (`is-esleme.ts`, `eylemler.ts`); tersini (`.mjs` →
//   `.ts`) hem `tsc` hem paketleyici ayrı ayar isterdi. Veritabanı aynası
//   `kok_yol_gecerli(text)` (0016) — karar tablosu `tests/kok-yol.test.mjs`.
//
// Neden `.mjs` ve tipsiz: `token.mjs` ile aynı gerekçe — testi
// derleyicisiz koşar, canlıda koşan dosyanın kendisi ölçülür.
// =====================================================================

// ---------------------------------------------------------------------
// Kök yol kuralı — tek kaynak
// ---------------------------------------------------------------------

/** Kırpılan karakterler: YALNIZ ASCII boşluk (U+0020, U+0009–U+000D). */
const ASCII_BOSLUK = new Set([0x20, 0x09, 0x0a, 0x0b, 0x0c, 0x0d]);

/**
 * Kırpılmış kök yolda BULUNAMAYACAK kod noktaları, kapalı aralıklar. SQL
 * `kok_yol_gecerli` ile aynı liste (sözleşme Ek 3 ⑭). Kaynakta görünmez
 * karakter ya da kaçış dizisi olmasın diye sayı olarak yazılır.
 */
export const KOK_YOL_YASAK_ARALIKLAR = Object.freeze([
  [0x0000, 0x001f], // C0 denetim (iç sekme ve satır sonu dahil; kırpma yalnız baş/son)
  [0x007f, 0x009f], // DEL + C1 denetim (U+0085 satır sonu dahil)
  [0x00a0, 0x00a0], // bölünmez boşluk
  [0x1680, 0x1680], // Ogham boşluk
  [0x180e, 0x180e], // Moğolca ünlü ayırıcı
  [0x2000, 0x200f], // genişlikli boşluklar, sıfır genişlik, yön işaretleri
  [0x2028, 0x202f], // satır/paragraf ayırıcı, yön gömme/geçersiz kılma, dar bölünmez boşluk
  [0x205f, 0x2064], // orta matematik boşluk, sözcük birleştirici, görünmez işleçler
  [0x3000, 0x3000], // ideografik boşluk
  [0xfeff, 0xfeff], // BOM / sıfır genişlik bölünmez boşluk
]);

/** Ev klasörlerinin üst klasörleri: `[bu, X]` tek başına geçerli kök yol değildir. */
const EV_USTLERI = new Set(["users", "home"]);

const SURUCU_HARFI = /^[A-Za-z]:$/;

/**
 * Baştan ve sondan YALNIZ ASCII boşluk kırpar (JS `trim()` DEĞİL).
 * @param {unknown} p
 * @returns {string} dizge değilse boş dizge
 */
export function kokYolKirp(p) {
  if (typeof p !== "string") return "";
  let bas = 0;
  let son = p.length;
  while (bas < son && ASCII_BOSLUK.has(p.charCodeAt(bas))) bas += 1;
  while (son > bas && ASCII_BOSLUK.has(p.charCodeAt(son - 1))) son -= 1;
  return p.slice(bas, son);
}

/**
 * Metinde yasak kod noktası var mı? (Site eylemleri ret cümlesini seçmek için
 * de kullanır: `kok-yol.ts` `kokYolHataCumlesi`.)
 * @param {string} metin
 * @returns {boolean}
 */
export function kokYolYasakKarakterVar(metin) {
  for (const harf of metin) {
    const kod = /** @type {number} */ (harf.codePointAt(0));
    for (const [alt, ust] of KOK_YOL_YASAK_ARALIKLAR) {
      if (kod >= alt && kod <= ust) return true;
    }
  }
  return false;
}

/**
 * Yolun klasör parçaları (sürücü harfi hariç): ASCII kırp · ters bölü → `/` ·
 * ardışık `/` teke · sondaki `/` at · `/` ile böl, boşları at · ilk parça
 * sürücü harfiyse çıkar.
 * @param {unknown} p
 * @returns {string[]}
 */
export function kokYolParcalari(p) {
  const normal = kokYolKirp(p)
    .split("\\")
    .join("/")
    .replace(/\/{2,}/g, "/")
    .replace(/\/$/, "");
  const parcalar = normal.split("/").filter((parca) => parca.length > 0);
  if (parcalar.length > 0 && SURUCU_HARFI.test(parcalar[0])) parcalar.shift();
  return parcalar;
}

/**
 * Kök yol olarak kabul edilir mi? Kırpılmış metinde yasak karakter yok; en
 * az iki klasör derinliği (sürücü harfi sayılmaz); ev klasörünün kendisi değil.
 * @param {unknown} p
 * @returns {boolean}
 */
export function kokYolGecerli(p) {
  if (typeof p !== "string") return false;
  const kirpilmis = kokYolKirp(p);
  if (kokYolYasakKarakterVar(kirpilmis)) return false;
  const parcalar = kokYolParcalari(kirpilmis);
  if (parcalar.length < 2) return false;
  if (parcalar.length === 2 && EV_USTLERI.has(parcalar[0].toLowerCase())) return false;
  return true;
}

// ---------------------------------------------------------------------
// Eşleme
// ---------------------------------------------------------------------

/**
 * Bir yolu karşılaştırılabilir biçime indirir. Kırpma ASCII'dir (kural 8):
 * görünmez bir karakter kırpılıp yol başka bir yola dönüşmez.
 * @param {unknown} yol
 * @returns {string | null} normalleştirilmiş yol ya da null
 */
export function yoluNormallestir(yol) {
  if (typeof yol !== "string") return null;
  let d = kokYolKirp(yol);
  if (d.length === 0) return null;

  d = d.split("\\").join("/");

  // Sondaki bölü(ler) atılır; tek karakterlik kök korunur.
  while (d.length > 1 && d.endsWith("/")) d = d.slice(0, -1);
  if (d.length === 0) return null;

  // Windows: sürücü harfi (`C:/…`) ya da UNC (`//sunucu/pay`).
  const windowsMu = /^[a-zA-Z]:\//.test(d) || /^[a-zA-Z]:$/.test(d) || d.startsWith("//");
  if (windowsMu) d = d.toLowerCase();

  return d;
}

/**
 * `cwd` verilen kökün altında mı (ya da kökün kendisi mi)?
 * @param {string} cwd normalleştirilmiş çalışma dizini
 * @param {string} kok normalleştirilmiş kök yol
 * @returns {boolean}
 */
export function altindaMi(cwd, kok) {
  if (cwd === kok) return true;
  const sinir = kok.endsWith("/") ? kok : `${kok}/`;
  return cwd.startsWith(sinir);
}

/**
 * @typedef {{ id: string, ad?: string | null, kok_yollar?: unknown }} KokTasiyan
 */

/**
 * Verilen `cwd` için en uzun önek eşleşmesini bulur.
 * @param {string | null | undefined} cwd
 * @param {KokTasiyan[]} isler
 * @returns {{ is: KokTasiyan, kok: string } | null}
 */
export function enIyiEslesme(cwd, isler) {
  const hedef = yoluNormallestir(cwd);
  if (!hedef) return null;

  let kazanan = null;
  for (const is of Array.isArray(isler) ? isler : []) {
    if (!is || typeof is.id !== "string") continue;
    const yollar = Array.isArray(is.kok_yollar) ? is.kok_yollar : [];
    for (const ham of yollar) {
      // Kural 7: kurala uymayan kök aday değildir (veritabanı kısıtından
      // bağımsız ikinci hat).
      if (!kokYolGecerli(ham)) continue;
      const kok = yoluNormallestir(ham);
      if (!kok) continue;
      if (!altindaMi(hedef, kok)) continue;
      // En uzun önek kazanır. Eşitlikte ilk gelen kalır: sıra çağıranın
      // sorgusundan gelir ve orada deterministiktir (id'ye göre sıralı).
      if (kazanan === null || kok.length > kazanan.kok.length) {
        kazanan = { is, kok };
      }
    }
  }
  return kazanan;
}
