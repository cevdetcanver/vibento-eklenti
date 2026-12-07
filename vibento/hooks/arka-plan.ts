// =====================================================================
// eklenti/vibento/hooks/arka-plan.ts — arka plan pencereler: sunucudan iş al, kapalı konuşmayı görünür pencere açmadan sürdür
// (sözleşme docs/sozlesme-arka-plan-pencere.md §4). Kurallar arka-plan-mantik.mjs'te; burada yalnız io bağlantısı.
//
// Kırmızı çizgi: hiçbir hata turu bozmaz; yoklama ve koşu kendi zamanlayıcısında, kancanın dönüşünü bekletmez. Açık pencereye
// dokunulmaz (makinedeki açık oturum kaydı + canlı süreç; emin olunamıyorsa dokunulmaz). Süre tavanı ayrı bir zamanlayıcıyla uygulanır
// ve süreci öldürür (çıktı turun sonunda geldiği için parça beklenmez). Çocuk süreç modül kapanınca ölür; iş kirası biter, sunucu bir
// kez daha verir.
//
// 0.1.34 (çok hesaplı bilgisayar; sözleşme docs/sozlesme-cok-hesap.md §3): aynı bilgisayarda her Claude hesabı ayrı bir ayar klasörüdür.
// "Pencere açık mı" BÜTÜN ayar klasörlerine bakar; arka plan sürecinin hesabı HEDEFE göre seçilir (işi alan pencereninki değil);
// varsayılan klasöre ait iş özel profildeki çalıştırıcıda koşmaz (`atlandi: baska_hesap`). Kurallar ayar-mantik.mjs'te.
// Öbür ayar klasörlerinden yalnız oturum kaydı (kimlik, süreç numarası), proje klasörü adı ve dosya zamanı okunur; konuşma içeriği,
// hesap dosyası ve giriş bilgisi hiçbir kolda açılmaz.
// =====================================================================

import type { Io, Surec } from './io.ts'
import type { Istek, SenkOzeti } from './senk.ts'
import {
  ES_ZAMANLI_TAVAN, IKILI_KLASORLERI, KAPALI_BEKLEME_MS, KAPALI_DOSYASI, KIRA_YENILEME_MS, OTURUM_ALT_KLASORU, PROJE_ALT_KLASORU, TUR_SURE_TAVANI_MS, YOKLAMA_MS,
  YOKLAYAN_DOSYASI, KIMLIK_KAYDI, acikOturumlar, anaOturumlar, argumanlar, bitisGovdesi, bitisKarari, ciktiEkle, ikiliAdaylari, isGecerli, istemSec, kimlikKaydiBudama,
  ortamEkleri, pidCanli, pidKomutu, silinecekMi, silmeKomutu, sonucAyristir, transkriptAdaylari, yerelIkililer, yoklayanKarari,
} from './arka-plan-mantik.mjs'
import {
  AYAR_BILINMIYOR_NEDENI, AYAR_KAYDI_DOSYASI, ayarKaydiCoz, ayarKlasorleri, hedefSec, kendiAyar, projeKlasoruBul,
} from './ayar-mantik.mjs'
import { BAGLANTI_ANAHTARI, SURUM } from './esleme-mantik.mjs'
import { klasorKarariVer, type KlasorKapisi } from './klasor.ts'
import { ARKA_PLAN_KAPALI_NEDENI } from './klasor-mantik.mjs'

type Is = { id: string; tur: string; klasor: string; dis_seans_id: string; ad: string; model: string; tur_usd: number; butce_usd: number; amac?: string | null; yeni_konusma?: boolean; ana_oturumlar?: string[] }
type Zamanlayici = { cancel(): void }
/** senk.ts `senkYap`: eşitlemeyi kendisi koşturur ve son ofseti döner (silme kanıtı). */
export type SenkYap = (io: Io, token: string, dosya: unknown, disSeansId: unknown, cwd: unknown, butceMs: number) => Promise<SenkOzeti>

type KendiAyar = NonNullable<ReturnType<typeof kendiAyar>>
type AyarKlasoru = ReturnType<typeof ayarKlasorleri>[number]
/** Bilgisayarın ayar klasörleri (§3.2); `kendi` null ise kendi klasörü bilinmiyor (açık say / koşma). */
type AyarBilgisi = { kendi: KendiAyar | null; klasorler: AyarKlasoru[] }
type YerelTranskript = { dosya: string; klasor: string; ayar: string }
/** Bir işin oturum kayıtları okuması (§4.2-6); `canli`: süreç numarası başına sorgu sonucu. */
type OturumOkumasi = { belirsiz: boolean; kayitlar: { sessionId: string; pid: number }[]; canli: Map<number, boolean>; windows: boolean | null }
type DizinGirdisi = { name: string; kind: string; mtimeMs?: number }

/**
 * Kendi ayar klasörü (`kendiAyar`): ortamdaki `CLAUDE_CONFIG_DIR` (boşsa `<ev>/.claude`). Ortam okuyucusu kurulmamış `io`'da değişken
 * yok sayılır (varsayılan; motorda arka plan yalnız `ortam` taşıyan iki kurulumla koşar). Okuma atarsa, değer geçersizse ya da ev
 * klasörü yoksa null (bilinmiyor). Hiç atmaz.
 */
async function kendiAyarOku(io: Io): Promise<KendiAyar | null> {
  try {
    const ev = await io.evKlasoru()
    return kendiAyar(ev, io.ortam ? await io.ortam('CLAUDE_CONFIG_DIR') : undefined)
  } catch {
    return null
  }
}

/**
 * §3.2 ayar klasörleri: ① kendi ② varsayılan ③ ortak kayıt (`~/.vibento/ayar-klasorleri.json`; okunamaz ya da bozuksa atlanır)
 * ④ ev klasörü taraması (yalnız ad listesi; okunamazsa atlanır). Kendi klasörü bilinmiyorsa boş liste. Hiç atmaz.
 */
async function ayarKlasorleriBul(io: Io): Promise<AyarBilgisi> {
  try {
    const ev = await io.evKlasoru()
    const kendi = await kendiAyarOku(io)
    if (!ev || !kendi) return { kendi: null, klasorler: [] }
    let kayit: { yol: string; at: number }[] = []
    try { kayit = ayarKaydiCoz(await io.dosyaOku(`${ev}/${AYAR_KAYDI_DOSYASI}`), await io.simdi()) } catch { kayit = [] }
    let evGirdileri: DizinGirdisi[] = []
    try { evGirdileri = await io.dizin(ev) } catch { evGirdileri = [] }
    return { kendi, klasorler: ayarKlasorleri({ ev, kendi, kayit, evGirdileri }) }
  } catch {
    return { kendi: null, klasorler: [] }
  }
}

/** Verilen ayar klasörlerinde kimliğin var olan transkriptleri; her aday hangi ayar klasöründen geldiğini taşır (`ayar`: klasörün yolu). */
async function transkriptleriBul(io: Io, klasorler: AyarKlasoru[], kimlik: string): Promise<YerelTranskript[]> {
  const out: YerelTranskript[] = []
  for (const k of klasorler) {
    let projeler: DizinGirdisi[] = []
    try { projeler = await io.dizin(`${k.yol}/${PROJE_ALT_KLASORU}`) } catch { continue }
    for (const aday of transkriptAdaylari(k.yol, projeler.filter((p) => p.kind !== 'file').map((p) => p.name), kimlik)) {
      if ((await io.dosyaBoyu(aday.dosya)) !== null) out.push({ ...aday, ayar: k.yol })
    }
  }
  return out
}

/**
 * Hafif kimliğin yerelde var olan transkriptleri, BÜTÜN ayar klasörlerinde (`<ayar>/projects/<klasör>/<kimlik>.jsonl`; çok hesap §3.6);
 * klasör adları diskten, kimlik UUID (transkriptAdaylari). Kendi ayar klasörü bilinmiyorsa boş (silme yapılmaz).
 */
export async function yerelTranskriptler(io: Io, kimlik: string): Promise<{ windows: boolean; var: YerelTranskript[] }> {
  const { klasorler } = await ayarKlasorleriBul(io)
  if (klasorler.length === 0) return { windows: false, var: [] }
  const windows = (await io.sistemKlasoru()) !== null
  return { windows, var: await transkriptleriBul(io, klasorler, kimlik) }
}

const sonlu = (m: unknown): number => (typeof m === 'number' && Number.isFinite(m) ? m : 0)

/**
 * §3.4 hedef adayları, §3.2 sırasıyla: her ayar klasöründe aranan kimliklerin transkript zamanı (`<yol>/projects/<k>/<kimlik>.jsonl`;
 * önce dosya boyu sorulur, varsa klasörün LİSTESİNDEN zamanı) ve işin klasörüne denk proje klasörünün son etkinliği (o klasördeki
 * `.jsonl` dosyalarının en büyük zamanı; dosya yoksa klasörün zamanı). Yalnız ad, tür ve zaman okunur; içerik açılmaz.
 */
async function hedefAdaylari(io: Io, klasorler: AyarKlasoru[], is: Is) {
  const kimlikler = is.tur === 'devam' ? [is.dis_seans_id] : is.tur === 'hafif' ? [is.dis_seans_id, ...anaOturumlar(is)] : []
  const adaylar: { klasor: AyarKlasoru; transkriptler: Record<string, number>; projeSonMs: number | null }[] = []
  for (const k of klasorler) {
    const transkriptler: Record<string, number> = {}
    let projeSonMs: number | null = null
    let projeler: DizinGirdisi[] = []
    try { projeler = await io.dizin(`${k.yol}/${PROJE_ALT_KLASORU}`) } catch { projeler = [] }
    const listeler = new Map<string, DizinGirdisi[] | null>()
    const listele = async (ad: string): Promise<DizinGirdisi[] | null> => {
      if (!listeler.has(ad)) {
        try { listeler.set(ad, await io.dizin(`${k.yol}/${PROJE_ALT_KLASORU}/${ad}`)) } catch { listeler.set(ad, null) }
      }
      return listeler.get(ad) ?? null
    }
    const adlar = projeler.filter((p) => p.kind !== 'file').map((p) => p.name)
    for (const kimlik of kimlikler) {
      for (const ad of adlar) {
        const aday = transkriptAdaylari(k.yol, [ad], kimlik)[0]
        if (!aday || (await io.dosyaBoyu(aday.dosya)) === null) continue
        const girdi = (await listele(ad))?.find((g) => g.kind === 'file' && g.name.toLowerCase() === `${kimlik}.jsonl`.toLowerCase())
        const ms = sonlu(girdi?.mtimeMs)
        if (!(kimlik in transkriptler) || ms > (transkriptler[kimlik] ?? 0)) transkriptler[kimlik] = ms
      }
    }
    const projeAdi = projeKlasoruBul(projeler, is.klasor)
    if (projeAdi) {
      const icerik = await listele(projeAdi)
      let enYeni: number | null = null
      for (const g of icerik ?? []) {
        if (g.kind !== 'file' || !g.name.endsWith('.jsonl')) continue
        const ms = sonlu(g.mtimeMs)
        if (enYeni === null || ms > enYeni) enYeni = ms
      }
      projeSonMs = enYeni ?? sonlu(projeler.find((p) => p.name === projeAdi)?.mtimeMs)
    }
    adaylar.push({ klasor: k, transkriptler, projeSonMs })
  }
  return adaylar
}

/**
 * D1 (0052, tarama 4): kendi açtığı hafif konuşmanın yerel transkriptini EŞİTLEME KANITINDAN sonra siler: önce eşitlemeyi kendisi koşturur (Stop kancası
 * beklemeden başlatır, süreç kapanınca kalan kısım gidemeyebilir), sunucu ofseti dosya boyuna eşitse dosya ve varsa `<kimlik>/` klasörü silinir. Kimlik
 * yalnız yerel kayıttaki (bizim) ve makinede açık olmayan; yol izin listesine uymazsa silinmez; silme kabuksuz argv; hata sessiz, dosya kalır.
 * Dönüş: silinen dosya sayısı.
 */
export async function transkriptSil(io: Io, senkYap: SenkYap | undefined, token: string, kimlik: string, klasor: string, bizim: boolean, acik: boolean): Promise<number> {
  let silinen = 0
  try {
    if (!senkYap || !bizim || acik) return 0
    const { windows, var: dosyalar } = await yerelTranskriptler(io, kimlik)
    for (const aday of dosyalar) {
      const ozet = await senkYap(io, token, aday.dosya, kimlik, klasor, 20_000)
      const boy = await io.dosyaBoyu(aday.dosya)
      if (ozet.hata !== null || !silinecekMi({ tur: 'hafif', bizim, acik, ofset: ozet.ofset, boy })) continue
      const dosyaKomutu = silmeKomutu(windows, aday.dosya, false)
      if (!dosyaKomutu) continue
      try { await io.komut(dosyaKomutu, 5_000) } catch { continue }
      if ((await io.dosyaBoyu(aday.dosya)) !== null) continue // silinemedi (VS Code dosyayı tutuyor olabilir): dosya kalır, sessiz
      silinen += 1
      let klasorVar = false
      try { await io.dizin(aday.klasor); klasorVar = true } catch { klasorVar = false }
      const klasorKomutu = klasorVar ? silmeKomutu(windows, aday.klasor, true) : null
      if (klasorKomutu) { try { await io.komut(klasorKomutu, 5_000) } catch { /* klasör kalır */ } }
    }
  } catch {
    // silme turu bozmaz
  }
  return silinen
}

/**
 * `kapi` (0.1.33, eşitlemenin kapsamı §3.2): arka plan pencereleri için ayrıcalık YOK. İşin klasörü (sunucu verir; bir iş kök yolunun
 * altında olmak zorunda değil) bu bilgisayarda AÇIK değilse iş başlatılmaz, sunucuya yalnız "klasör bağlı değil" bitişi gider (içerik yok).
 */
export function arkaPlanKur(istek: Istek, senkYap?: SenkYap, kapi: KlasorKapisi = klasorKarariVer) {
  let saat: Zamanlayici | null = null
  let aktif = false
  let kapaliyaKadar = 0
  const kosanlar = new Map<string, () => void>()

  /** Y-3 (0.1.19): jeton günde bir değişir ve eski jeton anında ölür; çalıştırıcı açılışta aldığı jetonu değil depodaki güncel jetonu kullanır. Depo okunamazsa açılıştaki. */
  async function jeton(io: Io, yedek: string): Promise<string> {
    try {
      const k = (await io.depoOku(BAGLANTI_ANAHTARI)) as { token?: unknown } | null
      return typeof k?.token === 'string' && k.token.length > 0 ? k.token : yedek
    } catch {
      return yedek
    }
  }

  const bitir = async (io: Io, token: string, govde: Record<string, unknown>) =>
    istek(io, await jeton(io, token), '/api/pencere-isi/bitir', 'POST', govde, 8_000)
  const kisaBitir = (io: Io, token: string, id: string, durum: string, hata: string | null) =>
    bitir(io, token, { id, durum, hata, toplam_usd: null, kullanim: null, model: null, sure_ms: null })

  /**
   * BÜTÜN ayar klasörlerinin oturum kayıtları, bir kez okunur (çok hesap §3.3, §4.2-6: bir iş içinde hedef ve ana oturumlar aynı okumayı
   * kullanır). `belirsiz`: emin olunamıyor → her soru AÇIK. Kendi klasörü bilinmiyorsa ya da bulunan klasörler arasında yoksa (§4.2-5),
   * kendi `sessions` listesi okunamazsa belirsiz; başka klasör listelenemiyorsa ya da `sessions` girdisi yoksa atlanır, `sessions` var
   * ama listelenemiyorsa belirsiz. Kayıt içeriğinden yalnız oturum kimliği ve süreç numarası alınır. Hiç atmaz.
   */
  async function oturumlariOku(io: Io, bilgi: AyarBilgisi): Promise<OturumOkumasi> {
    const belirsiz = (): OturumOkumasi => ({ belirsiz: true, kayitlar: [], canli: new Map(), windows: null })
    try {
      if (!bilgi.kendi || !bilgi.klasorler.some((k) => k.kendi)) return belirsiz()
      const kayitlar: { sessionId: string; pid: number }[] = []
      for (const k of bilgi.klasorler) {
        const klasor = `${k.yol}/${OTURUM_ALT_KLASORU}`
        let dosyalar: { name: string }[] = []
        if (k.kendi) {
          try { dosyalar = await io.dizin(klasor) } catch { return belirsiz() }
        } else {
          let ust: { name: string }[] = []
          try { ust = await io.dizin(k.yol) } catch { continue }
          if (!ust.some((g) => g.name === OTURUM_ALT_KLASORU)) continue
          try { dosyalar = await io.dizin(klasor) } catch { return belirsiz() }
        }
        const icerikler: string[] = []
        for (const d of dosyalar) {
          if (!d.name.endsWith('.json')) continue
          try { icerikler.push(await io.dosyaOku(`${klasor}/${d.name}`)) } catch { /* okunamayan kayıt */ }
        }
        kayitlar.push(...acikOturumlar(icerikler))
      }
      return { belirsiz: false, kayitlar, canli: new Map(), windows: null }
    } catch {
      return belirsiz()
    }
  }

  /**
   * Konuşma bu makinede açık mı: BÜTÜN ayar klasörlerinde oturum kaydı + canlı süreç. Emin olunamıyorsa açık sayılır (dokunulmaz).
   * Aynı kimliğin birden çok kaydı varsa HERHANGİ biri canlıysa AÇIK (§4.2-5). Süreç sorgusu numara başına bir kez (okuma içinde
   * saklanır); komut atarsa AÇIK. `okuma` verilmezse ayar klasörleri ve kayıtlar bu çağrıda okunur. Hiç atmaz.
   */
  async function acikMi(io: Io, disSeansId: string, okuma?: OturumOkumasi): Promise<boolean> {
    try {
      const o = okuma ?? await oturumlariOku(io, await ayarKlasorleriBul(io))
      if (o.belirsiz) return true
      const aranan = disSeansId.toLowerCase()
      for (const kayit of o.kayitlar) {
        if (String(kayit.sessionId).toLowerCase() !== aranan) continue
        let canli = o.canli.get(kayit.pid)
        if (canli === undefined) {
          if (o.windows === null) o.windows = (await io.sistemKlasoru()) !== null
          try {
            const r = await io.komut(pidKomutu(o.windows, kayit.pid), 5_000)
            canli = pidCanli(o.windows, kayit.pid, r.stdout)
          } catch {
            return true
          }
          o.canli.set(kayit.pid, canli)
        }
        if (canli) return true
      }
      return false
    } catch {
      return true
    }
  }

  /** Kendi açtığı hafif kimliklerin yerel kaydı (sahiplik kanıtı; tarama 4 bulgu 2). Okunamazsa boş: silme yapılmaz. */
  async function kimlikKaydiOku(io: Io): Promise<Record<string, number>> {
    try { return kimlikKaydiBudama(await io.depoOku(KIMLIK_KAYDI), await io.simdi()) } catch { return {} }
  }
  async function kimlikKaydet(io: Io, kimlik: string) {
    try { const k = await kimlikKaydiOku(io); k[kimlik] = await io.simdi(); await io.depoYaz(KIMLIK_KAYDI, k) } catch { /* kayıt yazılamazsa silme yapılmaz */ }
  }
  async function kimlikSil(io: Io, kimlik: string) {
    try { const k = await kimlikKaydiOku(io); delete k[kimlik]; await io.depoYaz(KIMLIK_KAYDI, k) } catch { /* kayıt kalır, 24 saatte düşer */ }
  }

  /** Claude ikilisi: önce ortam değişkeni; yoksa uzantı klasörleri (bu işletim sisteminin en yeni sürümü), sonra yerel kurulum. 5 Kas canlı
   *  deneme: Panel penceresinde `$.env.get('CLAUDE_CODE_EXECPATH')` boş döndü ve iş `ikili_yok` ile düştü; yol artık diskten bulunur. */
  async function ikiliBul(io: Io): Promise<string | null> {
    try { const e = await io.ortam?.('CLAUDE_CODE_EXECPATH'); if (typeof e === 'string' && e.length > 0) return e } catch { /* ortam okunamadı */ }
    const ev = await io.evKlasoru()
    if (!ev) return null
    const windows = (await io.sistemKlasoru()) !== null
    for (const k of IKILI_KLASORLERI) {
      let girdiler: { name: string }[] = []
      try { girdiler = await io.dizin(`${ev}/${k}`) } catch { continue }
      for (const yol of ikiliAdaylari(`${ev}/${k}`, girdiler, windows)) {
        if ((await io.dosyaBoyu(yol)) !== null) return yol
      }
    }
    for (const yol of yerelIkililer(ev, windows)) if ((await io.dosyaBoyu(yol)) !== null) return yol
    return null
  }

  async function kos(io: Io, token: string, is: Is) {
    const bas = await io.simdi()
    kosanlar.set(is.id, () => {})
    let kira: Zamanlayici | null = null
    let bekci: Zamanlayici | null = null
    try {
      // Klasör kapısı ilk adım: kapı atarsa da KAPALI sayılır (hiçbir hata kolu süreci başlatmaz).
      let klasorAcik = false
      try { klasorAcik = (await kapi(io, is.klasor, null)).durum === 'acik' } catch { klasorAcik = false }
      if (!klasorAcik) { await kisaBitir(io, token, is.id, 'atlandi', ARKA_PLAN_KAPALI_NEDENI); return }
      // 0.1.34 (çok hesap §3.2-§3.3): bilgisayarın ayar klasörleri bir kez bulunur; açık mı kontrolü ve hedef seçimi aynı listeyi kullanır.
      // §4.2-6: her klasörün oturum kayıtları da iş başına bir kez okunur (hedef ve ana oturumlar aynı okumayı kullanır).
      const ayar = await ayarKlasorleriBul(io)
      const oturumlar = await oturumlariOku(io, ayar)
      if (await acikMi(io, is.dis_seans_id, oturumlar)) { await kisaBitir(io, token, is.id, 'atlandi', 'acik'); return }
      // A1c: hafif iş yeni kimlikle açılır; bölümün ana penceresi bu makinede açıksa aynı mesajı o işler → iki oturum koşmaz.
      for (const ana of anaOturumlar(is)) {
        if (await acikMi(io, ana, oturumlar)) { await kisaBitir(io, token, is.id, 'atlandi', 'ana_acik'); return }
      }
      const ikili = await ikiliBul(io)
      if (!ikili || !io.surec) {
        await kisaBitir(io, token, is.id, 'hata', ikili ? 'surec_yok' : 'ikili_yok')
        if (!ikili) { try { io.bildir('Vibento: arka plan turu için Claude ikilisi bulunamadı (ortam değişkeni ve uzantı klasörü yok).') } catch { /* görünüm */ } }
        return
      }
      try { await io.dizin(is.klasor) } catch { await kisaBitir(io, token, is.id, 'hata', 'klasor_yok'); return }
      // D1 (0052, tarama 4): hafif kimliğin sahipliği yerel kayıtla kanıtlanır. Yerelde dosyası olan YABANCI kimlik koşulmaz ve asla silinmez (ele geçirilmiş
      // sunucu insanın konuşmasını hedef gösteremez); kendi dosyamız varsa (kira bitmiş yeniden koşu) --resume ile sürer.
      // 0.1.34: sahiplik BÜTÜN ayar klasörlerine bakar (çok hesap §3.6).
      let bizim = false
      let devamEt = false
      if (is.tur === 'hafif') {
        const kayit = await kimlikKaydiOku(io)
        bizim = Object.prototype.hasOwnProperty.call(kayit, is.dis_seans_id)
        const yerel = await transkriptleriBul(io, ayar.klasorler, is.dis_seans_id)
        if (yerel.length > 0 && !bizim) { await kisaBitir(io, token, is.id, 'hata', 'kimlik_dolu'); return }
        devamEt = yerel.length > 0
      }
      // 0.1.34 (çok hesap §3.4, §4.2-1): hedef ayar klasörü; adaylar yalnız hedef olabilen klasörler (kendi, varsayılan, ortak kayıt;
      // ev taramasıyla bulunan yedek olabilir). Hiçbir hata kolu süreci başlatmaz: kendi klasörü bilinmiyorsa ya da toplama atarsa
      // `atlandi: ayar_bilinmiyor`; varsayılan klasöre ait iş özel çalıştırıcıda `atlandi: baska_hesap`; transkripti hiçbir klasörde
      // olmayan devam işi `hata: transkript_yok`.
      let hedef: ReturnType<typeof hedefSec>
      try {
        hedef = ayar.kendi
          ? hedefSec({ is, devamEt, adaylar: await hedefAdaylari(io, ayar.klasorler.filter((k) => k.kendi || k.hedef), is) })
          : { tur: 'kosma', durum: 'atlandi', neden: AYAR_BILINMIYOR_NEDENI }
      } catch {
        hedef = { tur: 'kosma', durum: 'atlandi', neden: AYAR_BILINMIYOR_NEDENI }
      }
      if (hedef.tur === 'kosma') { await kisaBitir(io, token, is.id, hedef.durum, hedef.neden); return }
      // Sahiplik kaydı yalnız süreç başlayacaksa yazılır (koşmayan iş kimliği sahiplenmez).
      if (is.tur === 'hafif' && !bizim) { await kimlikKaydet(io, is.dis_seans_id); bizim = true }
      const akis: Surec = io.surec(argumanlar(is, ikili, istemSec(is), { devamEt }), is.klasor, ortamEkleri(hedef))
      const it = typeof akis[Symbol.asyncIterator] === 'function' ? (akis[Symbol.asyncIterator] as () => Surec)() : akis
      let kesildi = false
      const durdur = () => { kesildi = true; kira?.cancel(); kira = null; void it.return?.() }
      kosanlar.set(is.id, durdur)
      // Süre tavanı çıktıdan bağımsız: parça gelmese de dolunca süreç ölür, kira uzamaz.
      bekci = io.sonra(TUR_SURE_TAVANI_MS, durdur)
      kira = io.herBirde(KIRA_YENILEME_MS, () => { if (!kesildi) void jeton(io, token).then((t) => istek(io, t, '/api/pencere-isi/kira', 'POST', { id: is.id }, 8_000)) })
      let cikti = ''
      let kod: number | null = null
      for (;;) {
        const r = await it.next()
        if (r.done) { kod = r.value?.code ?? null; break }
        if (r.value?.stream === 'stdout') cikti = ciktiEkle(cikti, r.value.text)
      }
      const sonuc = sonucAyristir(cikti, is.model)
      const karar = bitisKarari({ kesildi, kod, sonuc })
      await bitir(io, token, bitisGovdesi(is.id, karar, sonuc, (await io.simdi()) - bas))
      // D1 (0052, tarama 4): hafif konuşma tek kullanımlık; eşitleme kendimiz koşturulup kanıtlanınca (ofset = boy) yerel transkript silinir, kayıt düşer.
      // Bu blok kendi başına korunur: silme hatası "başlatılamadı" bildirimine dönüşmez (tarama 4 bulgu 7).
      if (is.tur === 'hafif' && bizim) {
        try {
          const acik = await acikMi(io, is.dis_seans_id)
          const silinen = await transkriptSil(io, senkYap, await jeton(io, token), is.dis_seans_id, is.klasor, bizim, acik)
          if (silinen > 0) await kimlikSil(io, is.dis_seans_id)
        } catch { /* silme turu bozmaz */ }
      }
    } catch {
      try { await kisaBitir(io, token, is.id, 'hata', 'calistirici') } catch { /* ağ yok */ }
      try { io.bildir('Vibento: arka plan pencere başlatılamadı; sunucu bir kez daha dener.') } catch { /* görünüm */ }
    } finally {
      bekci?.cancel()
      kira?.cancel()
      kosanlar.delete(is.id)
    }
  }

  async function yokla(io: Io, token: string, oturum: string) {
    if (!aktif) return
    try {
      const simdi = await io.simdi()
      if (simdi < kapaliyaKadar) return
      const ev = await io.evKlasoru()
      if (!ev) return
      // Bilgisayar başına kapatma: dosya varsa bu makine hiç yoklamaz (hesap ayarından bağımsız).
      if ((await io.dosyaBoyu(`${ev}/${KAPALI_DOSYASI}`)) !== null) return
      const yol = `${ev}/${YOKLAYAN_DOSYASI}`
      let kayit: unknown = null
      try { kayit = JSON.parse(await io.dosyaOku(yol)) } catch { kayit = null }
      // 0.1.34 (çok hesap §3.5): eşit sürümde varsayılan profildeki pencere kilidi devralır. Kendi klasörü bilinmiyorsa en düşük öncelik
      // (`ozel`): böyle bir pencere iş alsa da koşamaz (açık mı kontrolü emin olamaz, iş `atlandi` biter).
      const kendi = await kendiAyarOku(io)
      const ayarTuru: 'varsayilan' | 'ozel' = kendi && !kendi.ozel ? 'varsayilan' : 'ozel'
      const karar = yoklayanKarari(kayit, oturum, simdi, SURUM, ayarTuru)
      if (!karar.yokla) return
      if (karar.yaz) { try { await io.dosyaYaz(yol, JSON.stringify({ oturum, at: new Date(simdi).toISOString(), surum: SURUM, ayar: ayarTuru })) } catch { /* yazılamazsa yine yoklar */ } }
      if (kosanlar.size >= ES_ZAMANLI_TAVAN) return
      // A4 (0.1.24): yoklayan sürümünü bildirir; sunucu bu bilgisayarda gördüğü en yüksek sürümden düşük olana iş vermez (`neden: eski_surum`).
      const y = await istek(io, await jeton(io, token), '/api/pencere-isi/yokla', 'POST', { dis_seans_id: oturum, turler: ['yeni', 'devam', 'hafif'], eklenti_surum: SURUM }, 8_000)
      if (!y.ok || y.govde?.ok !== true) return
      if (y.govde.acik === false) { kapaliyaKadar = simdi + KAPALI_BEKLEME_MS; return }
      // Bu pencere eski sürümle çalışıyor: yeniden yüklenene kadar iş alamaz, boşuna sormaz (yeniden yükleme modülü baştan kurar, bekleme sıfırlanır).
      if (y.govde.neden === 'eski_surum') { kapaliyaKadar = simdi + KAPALI_BEKLEME_MS; return }
      const is = y.govde.is
      if (!isGecerli(is)) {
        // Alınmış iş kilitli kalmasın (tarama 2 O-6): hemen hata ile kapat; kimlik bile yoksa sessiz.
        const kimlik = is && typeof (is as { id?: unknown }).id === 'string' ? String((is as { id: string }).id) : null
        if (kimlik) { try { await kisaBitir(io, token, kimlik, 'hata', 'gecersiz_is') } catch { /* ağ */ } }
        return
      }
      void kos(io, token, is as Is)
    } catch {
      // yoklama turu bozmaz; sonraki aralıkta yeniden
    }
  }

  return {
    /** Açılışta bir kez: arka plan oturumunun kendisi yoklamaz (özyineleme yok). */
    async basla(io: Io, token: string, oturum: unknown) {
      if (typeof oturum !== 'string' || aktif) return
      try { if (await io.ortam?.('VIBENTO_ARKA_PLAN')) return } catch { return }
      aktif = true
      saat = io.herBirde(YOKLAMA_MS, () => { void yokla(io, token, oturum) })
    },
    durdur() {
      aktif = false
      saat?.cancel()
      saat = null
      for (const d of kosanlar.values()) d()
      kosanlar.clear()
    },
  }
}
