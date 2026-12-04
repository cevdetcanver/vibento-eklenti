// =====================================================================
// eklenti/vibento/hooks/klasor.ts — klasör kapısının depo ve ağ tarafı (eşitlemenin kapsamı K1; sözleşme
// docs/sozlesme-esitleme-kapsami.md §3.2, §3.5, §3.9, §3.12). Kural klasor-mantik.mjs'te (saf); burada yalnız okuma ve liste çekme.
//
// KARAR KLASÖRÜ (§3.12-1): karar pencerenin AÇILDIĞI klasöre göre verilir; oturum içinde klasör değişse de değişmez. Karar klasörü
// oturumun kökü (`$.session.root()`; okunamazsa olayın `cwd`'si) olarak pencerenin İLK kapısında saptanır ve oturum kimliğiyle depoya
// yazılır (`vibento.klasor-kok.<oturum>`); sonraki her kapı (beş kanca, eşitleme, alt ajan, yoklayıcılar, araç kancası, şerit) o değeri
// okur. Yeni pencere (açılış ya da sürdürme) değeri yeniler; oturum kapanınca silinir. Okunamazsa KAPALI.
//
// Girişler:
//   · `klasorKapisi(io, cwd, oturumKimligi, secenek?)`: beş klasik kanca çağırır (cwd = aday karar klasörü). Pencere açılışında, günde bir
//     ve depoda hiç liste yokken (en çok 30 sn'de bir) iş klasörü listesini çeker (`GET /api/kapsam/klasorler`; yalnız jeton, klasör
//     GİTMEZ), karar klasörünü saptar, depodan karar verir.
//   · `klasorKapisiYerel(io, cwd, oturumKimligi)`: AĞ YOK, YAZMA YOK. Karar klasörünü depodan okur (yoksa verilen `cwd`), karar verir.
//   · `klasorKarariVer(io, klasor, oturumKimligi)`: verilen klasör için karar (karar klasörü aranmaz): kuyruk kaydı ve arka plan işi.
//   · `pencereKapisi(kaynak)`: araç kancası, şerit ve komut için; `$` çağrılarını kendisi güvenle yapar, hiç atmaz.
//
// Her hata KAPALI'dır: hiçbir hata kolu AÇIK dönmez. Liste çekilemezse depodaki liste kullanılır; depo da yoksa liste boştur.
// =====================================================================

import type { Io } from './io.ts'
import { BAGLANTI_ANAHTARI, sunucuAdresi } from './esleme-mantik.mjs'
import {
  KLASOR_DEPO_ANAHTARI, KLASOR_DEPO_SURUMU, LISTE_DEPO_ANAHTARI, ertelemeAnahtari, ertelendiMi, kararKlasoruAnahtari, klasorDurumu,
  listeOku,
} from './klasor-mantik.mjs'

export type KlasorSonucu =
  | { durum: 'acik'; kaynak: 'kullanici' | 'is_klasoru'; onek: string }
  | { durum: 'kapali'; neden: 'sorma' | 'ertelendi' | 'bilinmiyor' | 'okunamadi'; soru: boolean }

/** Yerel kapının istediği tek yetenek: depo okuma (araç kancası tam `Io` kurmaz). */
export type DepoOkuyucu = { depoOku(anahtar: string): Promise<unknown> }

/** Kapı fonksiyonunun biçimi (olay kuyruğu, eşitleme ve arka plan bunu alır; testte sahtesi verilebilir). */
export type KlasorKapisi = (io: DepoOkuyucu, cwd: unknown, oturumKimligi: unknown) => Promise<KlasorSonucu>

/** İş klasörü listesi en geç bu kadar eskiyince yeniden çekilir (§3.5: günde bir). */
export const LISTE_YENILEME_MS = 24 * 60 * 60 * 1000
/** Liste isteğinin süresi: kanca turunu bekletmesin. */
export const LISTE_ISTEK_MS = 3_000
/** Liste VARKEN günlük yenileme çekilemezse en çok bu aralıkla yeniden denenir (eldeki liste kullanılır). */
export const LISTE_DENEME_ARALIGI_MS = 10 * 60 * 1000
/** Depoda hiç (okunabilir) liste YOKSA her olayda yeniden denenir, en çok bu aralıkla (§3.12-3). */
export const LISTE_YOK_DENEME_MS = 30_000

const okunamadi = (): KlasorSonucu => ({ durum: 'kapali', neden: 'okunamadi', soru: true })

let sunucu = sunucuAdresi(undefined)
/** Liste ucunun sunucusu: `register.ts` eklentinin ayarındaki adresle bir kez çağırır (yalnız vibento.app ya da yerel geliştirme). */
export function klasorSunucusu(adres: unknown) {
  sunucu = sunucuAdresi(adres)
}

// Bu modül kopyasının gördüğü oturumlar: bir oturumun ilk kapısı pencerenin açılışıdır (ya da eklentinin yeniden yüklenmesi) ve listeyi
// tazeler. Modül yeniden kurulunca küme boşalır; liste bir kez daha çekilir (zararsız).
const gorulenOturumlar = new Set<string>()
let sonDeneme = Number.NEGATIVE_INFINITY

/**
 * Pencerenin karar klasörü (§3.12-1): depoda bu oturum için saklı değer; yoksa `aday` (kancanın oturum kökü ya da olayın `cwd`'si).
 * `sabitle`: aday kullanılırsa depoya yazılır (yalnız klasik kancalar). `yenile`: saklı değer yok sayılır (yeni pencere). Saklı değer
 * okunamaz ya da bozuksa null (KAPALI). Hiç atmaz.
 */
export async function kararKlasoru(io: DepoOkuyucu & { depoYaz?: Io['depoYaz'] }, aday: unknown, oturumKimligi: unknown,
  secenek: { sabitle?: boolean; yenile?: boolean } = {}): Promise<string | null> {
  try {
    const anahtar = kararKlasoruAnahtari(oturumKimligi)
    if (anahtar && secenek.yenile !== true) {
      const sakli = await io.depoOku(anahtar)
      if (typeof sakli === 'string' && sakli.length > 0) return sakli
      // Bozuk saklı değer (dizge değil): pencerenin açıldığı klasör bilinmiyor, KAPALI.
      if (sakli !== undefined && sakli !== null) return null
    }
    const yol = typeof aday === 'string' && aday.length > 0 ? aday : null
    if (yol && anahtar && secenek.sabitle === true && io.depoYaz) {
      try { await io.depoYaz(anahtar, yol) } catch { /* yazılamazsa sonraki kapı yeniden saptar */ }
    }
    return yol
  } catch {
    return null
  }
}

/** Kancanın aday karar klasörü: oturumun kökü (`io.oturumKoku`), okunamazsa olayın `cwd`'si. Hiç atmaz. */
export async function adayKlasor(io: Io, cwd: unknown): Promise<unknown> {
  try {
    const kok = io.oturumKoku ? await io.oturumKoku() : null
    if (typeof kok === 'string' && kok.length > 0) return kok
  } catch { /* olayın klasörüne düşülür */ }
  return cwd
}

/** Verilen klasör için karar: kararı, listeyi ve bu pencerenin ertelemesini depodan okur. Karar klasörü ARANMAZ. Hiç atmaz. */
export async function klasorKarariVer(io: DepoOkuyucu, klasor: unknown, oturumKimligi: unknown): Promise<KlasorSonucu> {
  try {
    const depo = await io.depoOku(KLASOR_DEPO_ANAHTARI)
    // Liste okunamazsa boş liste (§3.12-8b): liste yalnız AÇIK adayı ekler.
    let liste: unknown
    try { liste = await io.depoOku(LISTE_DEPO_ANAHTARI) } catch { liste = undefined }
    const eAnahtar = ertelemeAnahtari(oturumKimligi)
    let ertelendi = false
    try { ertelendi = eAnahtar ? ertelendiMi(await io.depoOku(eAnahtar), klasor) : false } catch { ertelendi = false }
    return klasorDurumu(klasor, depo, liste, ertelendi) as KlasorSonucu
  } catch {
    return okunamadi()
  }
}

/** Ağsız ve yazmasız kapı: karar klasörünü depodan okur (yoksa verilen `cwd`), sonra karar verir. Hiç atmaz. */
export async function klasorKapisiYerel(io: DepoOkuyucu, cwd: unknown, oturumKimligi: unknown): Promise<KlasorSonucu> {
  try {
    return await klasorKarariVer(io, await kararKlasoru(io, cwd, oturumKimligi), oturumKimligi)
  } catch {
    return okunamadi()
  }
}

/**
 * Araç kancası, şerit ve komut için: `$` çağrıları kaynak fonksiyonlarla verilir (motor kuralı: `$` değer olarak geçirilmez), her biri
 * ayrı ayrı güvenle çağrılır. Karar klasörü: depodaki saklı değer, yoksa oturum kökü, o da yoksa oturumun klasörü. Yazma yok. Hiç atmaz.
 */
export async function pencereKapisi(kaynak: {
  depoOku: DepoOkuyucu['depoOku']; kok: () => Promise<unknown>; cwd: () => Promise<unknown>; oturum: () => Promise<unknown>
}): Promise<{ klasor: string | null; oturum: unknown; sonuc: KlasorSonucu }> {
  const guvenli = async (f: () => Promise<unknown>) => { try { return await f() } catch { return null } }
  try {
    const oturum = await guvenli(kaynak.oturum)
    const kok = await guvenli(kaynak.kok)
    const aday = typeof kok === 'string' && kok.length > 0 ? kok : await guvenli(kaynak.cwd)
    const klasor = await kararKlasoru({ depoOku: kaynak.depoOku }, aday, oturum)
    return { klasor, oturum, sonuc: await klasorKarariVer({ depoOku: kaynak.depoOku }, klasor, oturum) }
  } catch {
    return { klasor: null, oturum: null, sonuc: okunamadi() }
  }
}

/** `GET /api/kapsam/klasorler`: yalnız jetonla, gövdesiz. Dönüş yanıt metni ya da null (hata, süre aşımı, 2xx değil). Hiç atmaz. */
async function listeIste(io: Io, token: string): Promise<string | null> {
  let zaman: { cancel(): void } | null = null
  try {
    const y = await Promise.race([
      io.istek(`${sunucu}/api/kapsam/klasorler`, { method: 'GET', headers: { authorization: `Bearer ${token}` } }),
      new Promise<null>((coz) => { zaman = io.sonra(LISTE_ISTEK_MS, () => coz(null)) }),
    ])
    if (!y || !y.ok) return null
    return y.text
  } catch {
    return null
  } finally {
    ;(zaman as { cancel(): void } | null)?.cancel()
  }
}

/** Depodaki liste okunabilir biçimde mi (yoksa "hiç liste yok" sayılır ve 30 sn'de bir yeniden denenir). */
function listeVar(eski: unknown): eski is { alindi: number } {
  if (!eski || typeof eski !== 'object') return false
  const l = eski as { surum?: unknown; alindi?: unknown; klasorler?: unknown }
  return l.surum === KLASOR_DEPO_SURUMU && typeof l.alindi === 'number' && Number.isFinite(l.alindi) && Array.isArray(l.klasorler)
}

/**
 * İş klasörü listesini gerekirse tazeler: bu oturumun ilk kapısında (pencere açılışı); depoda okunabilir liste yoksa her kapıda, en çok
 * 30 sn'de bir (§3.12-3); liste 24 saatten eskiyse en çok 10 dakikada bir. Hata sessiz: depodaki liste kalır. Jeton yoksa istek yok.
 */
async function listeTazele(io: Io, oturumKimligi: unknown): Promise<void> {
  try {
    const simdi = await io.simdi()
    const ilk = typeof oturumKimligi === 'string' && oturumKimligi.length > 0 && !gorulenOturumlar.has(oturumKimligi)
    let eski: unknown
    try { eski = await io.depoOku(LISTE_DEPO_ANAHTARI) } catch { eski = undefined }
    const alindi = listeVar(eski) ? eski.alindi : null
    const var_ = alindi !== null
    const bayat = alindi === null || simdi - alindi >= LISTE_YENILEME_MS || alindi > simdi
    if (!ilk && !bayat) return
    if (!ilk && simdi - sonDeneme < (var_ ? LISTE_DENEME_ARALIGI_MS : LISTE_YOK_DENEME_MS)) return
    if (ilk) gorulenOturumlar.add(oturumKimligi as string)
    sonDeneme = simdi
    const k = (await io.depoOku(BAGLANTI_ANAHTARI)) as { token?: unknown } | null | undefined
    const token = typeof k?.token === 'string' && k.token.length > 0 ? k.token : null
    if (!token) return
    const metin = await listeIste(io, token)
    if (metin === null) return
    let govde: unknown = null
    try { govde = JSON.parse(metin) } catch { return }
    const klasorler = listeOku(govde)
    if (!klasorler) return
    await io.depoYaz(LISTE_DEPO_ANAHTARI, { surum: KLASOR_DEPO_SURUMU, alindi: simdi, klasorler })
  } catch {
    // liste tazelenemedi: depodaki liste kullanılır
  }
}

/**
 * Beş klasik kancanın kapısı (bağlantı okunduktan hemen sonra, ağdan ÖNCE). `cwd`: kancanın ADAY karar klasörü (`adayKlasor`: oturum
 * kökü, yoksa olayın `cwd`'si); pencerenin saklı karar klasörü varsa o kullanılır, yoksa aday saklanır. `yeniPencere`: açılış ya da
 * sürdürme; saklı değer adayla yenilenir. Gerekirse listeyi tazeler, sonra depodan karar verir. Her hata KAPALI.
 */
export async function klasorKapisi(io: Io, cwd: unknown, oturumKimligi: unknown,
  secenek: { yeniPencere?: boolean } = {}): Promise<KlasorSonucu> {
  try {
    await listeTazele(io, oturumKimligi)
    const klasor = await kararKlasoru(io, cwd, oturumKimligi, { sabitle: true, yenile: secenek.yeniPencere === true })
    return await klasorKarariVer(io, klasor, oturumKimligi)
  } catch {
    return okunamadi()
  }
}
