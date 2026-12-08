// =====================================================================
// eklenti/vibento/hooks/esleme.ts — eşleme akışı (3g-3; sözleşme docs/sozlesme-3g-esleme.md §1, §4, §5).
//
// Jeton yoksa: kod iste (bekleyen varsa onu kullan) → açılışta ve ilk istemlerde kullanıcı kodunu göster → arka planda yokla → `tamam`da
// jetonu `$.store`'a koy. Jeton varsa: günde bir yenile (Y-3; açılışta ve vakti gelmişse istemde). Her hata sessiz (kırmızı çizgi "hook turu asla bozmaz"): tur hiç beklemez,
// ağ hatası bir sonraki olayda yeniden denenir. Cihaz kodu ve jeton hiçbir metne, uyarıya ya da günlüğe girmez.
// =====================================================================

import type { Io } from './io.ts'
import {
  ISTEMCI, SURUM, BAGLANTI_ANAHTARI, ESLEME_ANAHTARI, YAVASLA_EK_SN, EN_KISA_ARALIK_SN, ISTEM_HATIRLATMA, baglandiSatiri,
  baslatYanitiOku, teslimYanitiOku, baglantiGecerli, bekleyenGecerli, yenilemeZamani, kodSatiri,
  cihazAdiTemizle, bekleyenYoklanabilir, yoklanacakKodlar,
  KOD_ISTEK_ARALIGI_MS, KOD_ISTEK_BUTCESI_MS, KOD_ISTEK_TAVANI, KOPMA_BILDIRIMI, KOPMA_ON_SATIRI,
  BAGLANTI_BASLIGI, KOPAN_ANAHTARI, BASLIK_BAKIS_MS, BASLIK_AZAMI_BAYT, OKUNAMAYAN_TAVANI,
  baslikCoz, acilistaBaslikYazilir, kabuldeBaslikYazilir, yenilemedeBaslikYazilir, kopanGecerli, kopanBenimser,
} from './esleme-mantik.mjs'
import { sistemKomutu } from './senk-mantik.mjs'
import { sureli } from './olay.ts'

export type Baglanti = { token: string; baglanti_id: string; sunucu: string; alindi_at: string; yenilendi_at?: string }
/** Ortak başlık dosyasının durumu (`esleme-mantik.mjs` `Baslik` ile aynı): yok / var ama okunamadı / anahtarlı. */
type Baslik = { tur: 'yok' } | { tur: 'okunamadi' } | { tur: 'var'; token: string; baglanti_id: string | null }
type Bekleyen = {
  sunucu: string; kullanici_kodu: string; cihaz_kodu: string; bitis: string; aralik: number; dogrulama_adresi: string | null
  /** Yerine yenisi istenmiş ama kullanıcının görmüş olabileceği kod: onaylanırsa teslim alınsın. */
  onceki?: { cihaz_kodu: string; bitis: string }
}

const JSON_BASLIK = { 'content-type': 'application/json' }
const YENILEME_KILIDI = 'vibento.yenileme-kilidi'
const YARIS_BEKLEME_MS = 3_000
// A3: kurtarma denemesi pencereler arasında tek (yaklaşık kilit) ve sunucunun önceki jetonu tanıdığı süreyle sınırlı (göç 0055: 10 dakika).
const KURTARMA_KILIDI = 'vibento.kurtarma-kilidi'
const KURTARMA_KILIT_MS = 20_000
const KURTARMA_PENCERESI_MS = 600_000
// Eşleme uçlarının üst süresi: `$.http.fetch`'in belgeli zaman aşımı yok, ağ kara deliğinde açılış ve yoklama asılı kalmasın (tarama Ek 9 O6).
const AG_BUTCESI_MS = 6_000

export function eslemeKur(sunucu: string) {
  let yoklayici: { cancel(): void } | null = null
  let mesgul = false
  let bekle = 0
  let istemSayaci = 0
  let baglandiDuyur: string | null = null
  let kopmaDuyur = false
  let sonKodIstegi = 0
  let kodIstekSayisi = 0
  let kendiKod: { cihaz_kodu: string; bitis: string } | null = null
  // A3: kurtarması sonuçlanmamış (yanıt yok / başka pencere deniyor) reddedilmiş jeton ve ilk reddin zamanı; süre dolana kadar silinmez.
  let belirsiz: { token: string; ilk: number } | null = null
  // 0.1.35 (ortak anahtar §3.2): bu süreç ortak başlık dosyasına bu anahtar için en son ne zaman baktı ya da onu yazdı.
  let baslikBakisi: { token: string; at: number } | null = null
  // 0.1.35 (§3.4): bu süreçte son kola düşmüş (sunucunun reddettiği) anahtarlar; dosyada dursalar da yeniden benimsenmezler.
  const olu = new Set<string>()
  // 0.1.35 (§3.7): ortak dosyanın bu süreçte üst üste kaç kez "var ama okunamadı" çıktığı; başarılı okuma sıfırlar.
  let okunamayan = 0

  async function baglantiOku(io: Io): Promise<Baglanti | null> {
    const k = await io.depoOku(BAGLANTI_ANAHTARI)
    return baglantiGecerli(k) && (k as Baglanti).sunucu === sunucu ? (k as Baglanti) : null
  }

  async function bekleyenOku(io: Io): Promise<Bekleyen | null> {
    const b = await io.depoOku(ESLEME_ANAHTARI)
    return bekleyenGecerli(b, sunucu, Date.now()) ? (b as Bekleyen) : null
  }

  async function cihazAdi(io: Io): Promise<string | null> {
    const oku = async (komut: string[]) => {
      try {
        const r = await io.komut(komut, 3_000)
        return r.exitCode === 0 ? cihazAdiTemizle(r.stdout) : null
      } catch {
        return null
      }
    }
    // Mac'te `hostname` iç ağ adresi dönebiliyor: o zaman bilgisayarın kendi adı (yoksa adsız, kart "Adı bildirilmemiş cihaz" der).
    const kok = await io.sistemKlasoru().catch(() => null)
    return (await oku([sistemKomutu(kok, 'hostname.exe', 'hostname')])) ?? (kok ? null : await oku(['scutil', '--get', 'ComputerName']))
  }

  async function kodIste(io: Io): Promise<Bekleyen | null> {
    const y = await sureli(io, AG_BUTCESI_MS, io.istek(`${sunucu}/api/esleme/baslat`, {
      method: 'POST',
      headers: JSON_BASLIK,
      body: JSON.stringify({ istemci: ISTEMCI, surum: SURUM, cihaz_adi: await cihazAdi(io) }),
    }))
    if (!y) return null
    const r = baslatYanitiOku(y.status, y.text, sunucu)
    if (r.tur !== 'kod') return null
    const eski = await io.depoOku(ESLEME_ANAHTARI)
    const b: Bekleyen = {
      sunucu, kullanici_kodu: r.kullanici_kodu, cihaz_kodu: r.cihaz_kodu, bitis: r.bitis, aralik: r.aralik, dogrulama_adresi: r.dogrulama_adresi,
      ...(bekleyenYoklanabilir(eski, sunucu, Date.now()) ? { onceki: { cihaz_kodu: (eski as Bekleyen).cihaz_kodu, bitis: (eski as Bekleyen).bitis } } : {}),
    }
    await io.depoYaz(ESLEME_ANAHTARI, b)
    kendiKod = { cihaz_kodu: b.cihaz_kodu, bitis: b.bitis }
    return b
  }

  // MCP araçlarının kimliği (DECISIONS 2 Kas ③ Ek 2): `headersHelper` komutu bu dosyayı basar; jeton değişince dosya da değişir, araçlar kopmaz.
  // Yol sabit (`~/.vibento/`): eklentinin kök klasörü güncellemede değişir, kullanıcı düzeyi MCP tanımı da aynı dosyayı okur. Jeton yoksa `{}`.
  // Değer yalnız bu dosyaya gider (bugünkü `~/.vibento/baglanti.json` ile aynı duruş); hiçbir metne ya da günlüğe girmez. Hata sessiz.
  async function baslikYaz(io: Io, k: { token: string; baglanti_id: string } | null) {
    try {
      const ev = await io.evKlasoru()
      if (!ev) return
      const a = ev.includes('\\') ? '\\' : '/'
      const yol = `${ev}${a}.vibento${a}mcp-baslik.json`
      await io.dosyaYaz(yol, JSON.stringify(k ? { Authorization: `Bearer ${k.token}`, [BAGLANTI_BASLIGI]: k.baglanti_id } : {}))
      if (a === '/') await io.komut(['chmod', '600', yol], 3_000).catch(() => null)
    } catch {
      // araçlar bir sonraki açılışa kalır; tur bozulmaz
    }
  }

  // 0.1.35 (ortak anahtar §3): ortak başlık dosyasının bugünkü içeriği. Dosya ev klasöründe TEK, depo hesap (ayar klasörü) başına: aynı
  // bilgisayardaki öbür Claude hesapları da bu dosyayı yazar. Dosya VAR ama okunamadıysa (kilit, yarım yazım) `okunamadi` döner: içinde başka
  // hesabın ya da başka bağlantının anahtarı olabilir, hiçbir kural o durumda yazmaz, silmez, benimsemez (§3.7). Dosya yoksa `yok`.
  // `okunamadi` yalnız GEÇİCİ sayılır: dosya bizim yazdığımızdan büyükse (çöp; motor 4 MiB üstünü hiç okumaz) ya da bu süreçte üst üste
  // OKUNAMAYAN_TAVANI kez okunamadıysa "anahtarsız" döner ki açılış ve K2 üstüne yazabilsin (kalıcı bozuk durum kalmasın; denetim 8 Ara).
  async function baslikOku(io: Io): Promise<Baslik> {
    let yol: string | null = null
    try {
      const ev = await io.evKlasoru()
      if (!ev) return { tur: 'yok' }
      const a = ev.includes('\\') ? '\\' : '/'
      yol = `${ev}${a}.vibento${a}mcp-baslik.json`
      const baslik = baslikCoz(await io.dosyaOku(yol))
      okunamayan = 0
      return baslik
    } catch {
      try {
        const boy = yol ? await io.dosyaBoyu(yol) : null
        if (boy !== null && boy <= BASLIK_AZAMI_BAYT) {
          okunamayan += 1
          if (okunamayan < OKUNAMAYAN_TAVANI) return { tur: 'okunamadi' }
        }
      } catch { /* boyu da okunamadı: yok say */ }
      return { tur: 'yok' }
    }
  }

  // K4 (0.1.35, ortak anahtar §3.4): depoda bağlantı YOKKEN çağrılır. Bu hesap daha önce koptuysa (mezar kaydı: yalnız bağlantı kimliği, anahtar
  // yok) ve ortak dosya AYNI bağlantının anahtarını taşıyorsa (öbür hesap yeniledi ya da yeniden eşlendi) onu benimser: kod istenmez. Kimliksiz
  // ya da başka bağlantının anahtarı benimsenmez (kayıtlar başka hesaba akardı); bu süreçte reddedilmiş anahtar da (döngü olmasın).
  async function kopanToparla(io: Io): Promise<Baglanti | null> {
    try {
      const kayit = (await io.depoOku(KOPAN_ANAHTARI)) as { baglanti_id: string } | null | undefined
      if (!kayit || !kopanGecerli(kayit, sunucu, await io.simdi())) return null
      const b = await baslikOku(io)
      if (b.tur !== 'var' || !kopanBenimser(kayit, b) || olu.has(b.token)) return null
      const yeni: Baglanti = { token: b.token, baglanti_id: kayit.baglanti_id, sunucu, alindi_at: new Date(await io.simdi()).toISOString() }
      if (!baglantiGecerli(yeni)) return null
      await io.depoYaz(BAGLANTI_ANAHTARI, yeni)
      await io.depoSil(KOPAN_ANAHTARI)
      kopmaDuyur = false
      baglandiDuyur = baglandiSatiri(null, null)
      // Kendi eşlemesindeki gibi: araç bağlantısı denenir ve bağlandığı duyurulur (kullanıcı hesabın kendiliğinden döndüğünü görsün). Motor,
      // oturum başında BAŞARISIZ olmuş sunucuyu yeniden aramaz (§6); çağrı o durumda etkisizdir. BEKLENMEZ: toparlanma açılış ve istem
      // kancasında da koşar, araç sunucusunun bağlanma süresi turu bekletmesin (denetim 8 Ara).
      try { void io.mcpBagla().catch(() => {}) } catch { /* sonraki açılışta bağlanır */ }
      try { io.bildir(baglandiDuyur) } catch { /* satır sonraki istemde gelir */ }
      return yeni
    } catch {
      return null
    }
  }

  // K2 (0.1.35, ortak anahtar §3.2): sunucu `k` ile gelen olayı az önce kabul etti. Ortak dosya bu anahtarı taşımıyorsa (boşaltılmış, ya da aynı
  // bağlantının bayat anahtarıyla ezilmiş) yazılır: geçerli anahtarı tutan hesap onu dosyada tutar, araçlar ve öbür hesaplar oradan alır. Başka
  // bağlantının dosyasına dokunulmaz. Aynı anahtar için dosyaya en çok BASLIK_BAKIS_MS arayla bakılır; aralık yalnız TAMAMLANMIŞ bakıştan
  // (dosya okundu, gerekiyorsa yazıldı) sonra başlar. Olağan yolda bir depo ve bir dosya okumasıdır; yazım enderdir. Hata sessiz.
  async function kabulEdildi(io: Io, k: { token: string; baglanti_id: string }): Promise<void> {
    try {
      const simdi = await io.simdi()
      if (baslikBakisi?.token === k.token && simdi - baslikBakisi.at >= 0 && simdi - baslikBakisi.at < BASLIK_BAKIS_MS) return
      const depo = await baglantiOku(io)
      if (!depo || depo.token !== k.token || depo.baglanti_id !== k.baglanti_id) return
      const baslik = await baslikOku(io)
      if (baslik.tur === 'okunamadi') return
      if (kabuldeBaslikYazilir(baslik, depo)) await baslikYaz(io, depo)
      baslikBakisi = { token: k.token, at: simdi }
    } catch {
      // bir sonraki kabulde yeniden
    }
  }

  // Reddedilen jeton hâlâ depodaki mi? Başka pencere yenilediyse başlık dosyasında daha yeni jeton vardır: onu benimse, silme. Depo süreç içinde
  // önbellekli olabilir (ölçülmedi); dosya her zaman tazedir. Dosya ev klasöründe tek, depo ayar klasöründe: başka profilin ya da yabancı bir jeton
  // benimsenmez, kayıtlar başka hesaba akardı (tarama Ek 9 Y1).
  async function yeniJeton(io: Io, reddedilen: string): Promise<string | null> {
    try {
      const depo = await baglantiOku(io)
      if (depo && depo.token !== reddedilen) return depo.token
      const ev = await io.evKlasoru()
      if (ev && depo) {
        const a = ev.includes('\\') ? '\\' : '/'
        const m = await io.dosyaOku(`${ev}${a}.vibento${a}mcp-baslik.json`).catch(() => null)
        const baslik = m ? (JSON.parse(m) as Record<string, unknown>) : null
        const dosya = baslik?.Authorization
        const yeni = typeof dosya === 'string' && dosya.startsWith('Bearer ') ? dosya.slice(7) : null
        // 0.1.35: bu süreçte sunucunun reddettiği anahtar dosyada dursa da benimsenmez (ortak anahtar §3.4).
        if (yeni && yeni !== reddedilen && !olu.has(yeni) && baslik?.[BAGLANTI_BASLIGI] === depo.baglanti_id && baglantiGecerli({ ...depo, token: yeni })) {
          await io.depoYaz(BAGLANTI_ANAHTARI, { ...depo, token: yeni, yenilendi_at: new Date().toISOString() })
          return yeni
        }
      }
    } catch {
      // okunamadı: silme yoluna düşer
    }
    return null
  }

  // A3 (0.1.23; sunucu göç 0055): yenileme yanıtı kaybolduysa yeni jeton hiçbir yerde yoktur, eldeki jeton 401 alır. Sunucu önceki jetonu
  // 10 dakika, yalnız yenileme ucunda ve yeni jeton hiç kullanılmadıysa tanır: silmeden önce bir kez o uçtan yeni jeton istenir.
  // 'red': sunucu tanımadı (gerçek iptal ya da süre doldu) → silinir. 'belirsiz': yanıt yok, sunucu hatası ya da başka pencere deniyor → silinmez.
  async function kurtar(io: Io, reddedilen: string): Promise<{ tur: 'tamam'; token: string } | { tur: 'red' } | { tur: 'belirsiz' }> {
    try {
      const depo = await baglantiOku(io)
      if (!depo) return { tur: 'red' }
      // İki okuma arasında başka pencere yazdı: onun jetonu benimsenir, silinmez.
      if (depo.token !== reddedilen) return { tur: 'tamam', token: depo.token }
      const kilit = Number(await io.depoOku(KURTARMA_KILIDI))
      if (Number.isFinite(kilit) && Date.now() - kilit < KURTARMA_KILIT_MS) return { tur: 'belirsiz' }
      await io.depoYaz(KURTARMA_KILIDI, Date.now())
      const y = await sureli(io, AG_BUTCESI_MS, io.istek(`${sunucu}/api/esleme/yenile`, {
        method: 'POST', headers: { ...JSON_BASLIK, authorization: `Bearer ${reddedilen}` }, body: '{}',
      }))
      if (!y) return { tur: 'belirsiz' }
      if (y.status === 401) return { tur: 'red' }
      if (!y.ok) return { tur: 'belirsiz' }
      const v = JSON.parse(y.text) as { ok?: boolean; token?: unknown }
      const yeni = { ...depo, token: String(v.token ?? ''), yenilendi_at: new Date().toISOString() }
      if (v.ok !== true || !baglantiGecerli(yeni) || yeni.token === reddedilen) return { tur: 'belirsiz' }
      await io.depoYaz(BAGLANTI_ANAHTARI, yeni)
      // K5 (0.1.35, ortak anahtar §3.6): dosyada aynı bağlantının ÜÇÜNCÜ bir anahtarı varsa (öbür hesap aynı anda yeniledi) ezilmez.
      if (yenilemedeBaslikYazilir(await baslikOku(io), yeni, reddedilen)) await baslikYaz(io, yeni)
      return { tur: 'tamam', token: yeni.token }
    } catch {
      return { tur: 'belirsiz' }
    }
  }

  // Dönüş: geçerli yeni jeton, ya da null (bağlantı silindi ya da kurtarma belirsiz kaldı; çağıran ikisinde de bu olayı bırakır). 401 dört sebepten
  // gelir: iptal, hareketsizlik, başka pencerenin yenilemesi, kaybolan yenileme yanıtı (A3). Kazanan pencere yanıtını henüz yazmamış olabilir (kilit
  // tam atomik değil, ㉕ E1): önce bak, yoksa bekle, yine bak; sonra sunucudan kurtarmayı dene (`kurtarmaDene`; yenileme ucunun kendi 401'inde
  // denenmez, aynı uç az önce reddetti); ancak o zaman sil.
  async function reddedildi(io: Io, reddedilen: string, kurtarmaDene = true): Promise<string | null> {
    const hemen = await yeniJeton(io, reddedilen)
    if (hemen) return hemen
    // Belirsiz kalan jetonda her olay yeniden 3 sn beklemez: yarış beklemesi jeton başına bir kez.
    const bekleyen = belirsiz?.token === reddedilen ? belirsiz : null
    if (!bekleyen) {
      await new Promise<void>((bitti) => { io.sonra(YARIS_BEKLEME_MS, bitti) })
      const sonra = await yeniJeton(io, reddedilen)
      if (sonra) return sonra
    }
    if (kurtarmaDene) {
      const k = await kurtar(io, reddedilen)
      if (k.tur === 'tamam') { belirsiz = null; return k.token }
      if (k.tur === 'belirsiz') {
        // Sunucunun tanıma süresi kadar beklenir; o süre dolduysa kurtarma artık geçmez, bağlantı silinir.
        const ilk = bekleyen?.ilk ?? Date.now()
        if (Date.now() - ilk < KURTARMA_PENCERESI_MS) { belirsiz = { token: reddedilen, ilk }; return null }
      }
    }
    belirsiz = null
    // Kurtarma sürerken (≤ 6 sn) başka pencere geçerli bir jeton yazmış olabilir: silmeden önce son kez bak (tarama 10 Kas bulgu 3).
    const sonBakis = await yeniJeton(io, reddedilen)
    if (sonBakis) return sonBakis
    olu.add(reddedilen)
    // K4 (0.1.35, ortak anahtar §3.4): bağlantı silinirken kimliği (anahtarsız) saklanır; aynı bağlantının anahtarı ortak dosyaya gelince
    // bu hesap kod istemeden toparlanır (kopanToparla).
    const giden = await baglantiOku(io).catch(() => null)
    await io.depoSil(BAGLANTI_ANAHTARI)
    if (giden) {
      try {
        await io.depoYaz(KOPAN_ANAHTARI, { baglanti_id: giden.baglanti_id, sunucu, koptu_at: new Date(await io.simdi()).toISOString() })
      } catch { /* mezar kaydı yazılamazsa bu hesap bugünkü gibi yeniden eşlenir */ }
    }
    // K3 (0.1.35, §3.3): ortak dosya yalnız reddedilen anahtarı taşıyorsa boşaltılır. Başka anahtar öbür hesabın (ya da başka bağlantının)
    // geçerli anahtarı olabilir; onu silmek bütün hesapların araçlarını keserdi (8 Ara olayı).
    const baslik = await baslikOku(io)
    if (baslik.tur === 'var' && baslik.token === reddedilen) await baslikYaz(io, null)
    kopmaDuyur = true
    try { io.bildir(KOPMA_BILDIRIMI) } catch { /* bildirim yoksa sonraki istemde satır gelir */ }
    return null
  }

  function durdur() {
    yoklayici?.cancel()
    yoklayici = null
    bekle = 0
  }

  async function yokla(io: Io) {
    if (mesgul) return
    if (bekle > 0) { bekle -= 1; return }
    mesgul = true
    try {
      // K4 (0.1.35): kod beklerken öbür hesap ortak dosyaya aynı bağlantının anahtarını yazdıysa bu hesap onu benimser, kod gerekmez.
      if ((await baglantiOku(io)) ?? (await kopanToparla(io))) { durdur(); kendiKod = null; baglandiDuyur = baglandiSatiri(null, null); return }
      // Gösterilmeyen kod da yoklanır: kullanıcı son dakikada yazdıysa sunucu onaylı kodu bitişten sonra da teslim eder.
      const ham = await io.depoOku(ESLEME_ANAHTARI)
      const b = bekleyenYoklanabilir(ham, sunucu, Date.now()) ? (ham as Bekleyen) : null
      const kodlar = yoklanacakKodlar(b, Date.now(), kendiKod)
      if (kodlar.length === 0) { durdur(); return }
      for (const cihazKodu of kodlar) {
        const asil = cihazKodu === b?.cihaz_kodu
        const y = await sureli(io, AG_BUTCESI_MS, io.istek(`${sunucu}/api/esleme/jeton`, {
          method: 'POST', headers: JSON_BASLIK, body: JSON.stringify({ cihaz_kodu: cihazKodu }),
        }))
        if (!y) return
        const r = teslimYanitiOku(y.status, y.text)
        if (r.tur === 'tamam') {
          const simdi = new Date().toISOString()
          await io.depoYaz(BAGLANTI_ANAHTARI, { token: r.token, baglanti_id: r.baglanti_id, sunucu, alindi_at: simdi } satisfies Baglanti)
          await io.depoSil(ESLEME_ANAHTARI)
          // K4 (0.1.35): kendi eşlemesi tamamlandı; eski bağlantının mezar kaydı artık geçersiz.
          try { await io.depoSil(KOPAN_ANAHTARI) } catch { /* ömrü dolunca düşer */ }
          kendiKod = null
          await baslikYaz(io, { token: r.token, baglanti_id: r.baglanti_id })
          try { await io.mcpBagla() } catch { /* sonraki açılışta bağlanır */ }
          durdur()
          baglandiDuyur = baglandiSatiri(r.hesap_ad, r.eposta_maskeli)
          io.bildir(baglandiDuyur)
          return
        }
        if (r.tur === 'yavasla') {
          bekle = Math.ceil(YAVASLA_EK_SN / Math.max(1, b?.aralik ?? EN_KISA_ARALIK_SN))
        } else if (r.tur === 'bitti' || (r.tur === 'zaten_teslim' && !(await baglantiOku(io)))) {
          // Bu kod artık alınamaz. Yalnız o kod düşer: eski kodun sonucu depodaki canlı kodu silmez (tarama Ek 9 D3). `zaten_teslim` ve depo doluysa
          // jetonu başka pencere aldı; depo bir sonraki yoklamada okunur.
          if (cihazKodu === kendiKod?.cihaz_kodu) kendiKod = null
          if (asil) {
            await io.depoSil(ESLEME_ANAHTARI)
            if (!kendiKod) { durdur(); return }
          } else if (b && cihazKodu === b.onceki?.cihaz_kodu) {
            const { onceki: _onceki, ...kalan } = b
            await io.depoYaz(ESLEME_ANAHTARI, kalan)
          }
        }
      }
    } catch {
      // ağ yok: bir sonraki periyotta yeniden
    } finally {
      mesgul = false
    }
  }

  function yoklamaBaslat(io: Io, b: Bekleyen) {
    if (yoklayici) return
    yoklayici = io.herBirde(b.aralik * 1000, () => { void yokla(io) })
  }

  // Y4 (tarama 2 Kas): birkaç pencere aynı anda açılınca aynı eski jetonla yenileyebilir; kazanan dışındakiler 401 alır. Kilit yenilemeyi tek
  // pencereye indirir; 401 yalnız depodaki jeton HÂLÂ reddedilen jetonsa silme sayılır (jetonReddedildi).
  async function jetonYenile(io: Io, k: Baglanti) {
    if (!yenilemeZamani(k, Date.now())) return
    try {
      const kilit = Number(await io.depoOku(YENILEME_KILIDI))
      if (Number.isFinite(kilit) && Date.now() - kilit < 120_000) return
      // Başka pencere aynı jetonu kurtarıyorsa araya ikinci bir döndürme sokma (tarama 10 Kas bulgu 3).
      const kurtarma = Number(await io.depoOku(KURTARMA_KILIDI))
      if (Number.isFinite(kurtarma) && Date.now() - kurtarma < KURTARMA_KILIT_MS) return
      await io.depoYaz(YENILEME_KILIDI, Date.now())
      const y = await sureli(io, AG_BUTCESI_MS, io.istek(`${sunucu}/api/esleme/yenile`, {
        method: 'POST', headers: { ...JSON_BASLIK, authorization: `Bearer ${k.token}` }, body: '{}',
      }))
      if (!y) return
      if (y.status === 401) {
        await reddedildi(io, k.token, false)
        return
      }
      if (!y.ok) return
      const v = JSON.parse(y.text) as { ok?: boolean; token?: unknown }
      const yeni = { ...k, token: String(v.token ?? ''), yenilendi_at: new Date().toISOString() }
      if (v.ok === true && baglantiGecerli(yeni)) {
        await io.depoYaz(BAGLANTI_ANAHTARI, yeni)
        // K5 (0.1.35, ortak anahtar §3.6): iki hesap aynı anda yenilerse yanıtı geç gelen, öbürünün dosyaya yazdığı anahtarı EZMEZ (kendi yeni
        // anahtarı o sırada ölmüş olabilir). Hangisi geçerli, ilk istek gösterir: kabul → K2 dosyayı düzeltir; 401 → dosyadaki benimsenir.
        if (yenilemedeBaslikYazilir(await baslikOku(io), yeni, k.token)) await baslikYaz(io, yeni)
      }
    } catch {
      // sonraki açılışta yeniden
    }
  }

  return {
    baglantiOku,

    /** Açılış: bağlıysa jetonu gerekiyorsa yeniler ve null döner; değilse kodu hazırlar, yoklamayı başlatır, gösterilecek satırı döner. */
    async acilis(io: Io): Promise<string | null> {
      try {
        // K4 (0.1.35, ortak anahtar §3.4): kopmuş hesap, ortak dosyada aynı bağlantının anahtarı varsa kod istemeden toparlanır.
        const k = (await baglantiOku(io)) ?? (await kopanToparla(io))
        if (k) {
          // K1 (0.1.35, §3.1): depodaki anahtar kanıtsızdır. Ortak dosya AYNI bağlantının BAŞKA anahtarını taşıyorsa (öbür hesap yeniledi ya da
          // yeniden eşlendi) ezilmez; hangisinin geçerli olduğunu ilk istek gösterir (401: dosyadaki benimsenir; kabul: K2 dosyayı düzeltir).
          if (acilistaBaslikYazilir(await baslikOku(io), k)) {
            await baslikYaz(io, k)
            baslikBakisi = { token: k.token, at: await io.simdi() }
          }
          await jetonYenile(io, k)
          if (await baglantiOku(io)) return null
          // Yenileme ucu 401 verdi, bağlantı silindi: neden ve kod bu açılışta.
          return await this.istem(io)
        }
        const b = (await bekleyenOku(io)) ?? (await kodIste(io))
        if (!b) return null
        yoklamaBaslat(io, b)
        istemSayaci = 0
        return kodSatiri(b, Date.now())
      } catch {
        return null
      }
    },

    /**
     * İstem: bağlandıysa bir kez "bağlandı"; bağlı değilse kod satırı. Kod yoksa ya da süresi dolduysa açık konuşmada da yeni kod istenir
     * (2 Kas: eski kod aynı konuşmada döngüye giriyordu). Bağlantı koptuysa başına bir kez neden yazılır.
     */
    async istem(io: Io): Promise<string | null> {
      try {
        if (baglandiDuyur) { const s = baglandiDuyur; baglandiDuyur = null; return s }
        let bagli = await baglantiOku(io)
        // K4 (0.1.35, ortak anahtar §3.4): kopmuş hesap kod istemeden toparlandıysa bu istem "bağlandı" satırını döner.
        if (!bagli && (bagli = await kopanToparla(io))) { const s = baglandiDuyur; baglandiDuyur = null; return s }
        if (bagli) {
          // Y-3: pencere günlerce açık kalabilir; günlük yenileme yalnız açılışa bağlı kalmaz, vakti gelmişse istemde de yapılır (kilitli, ≤ 6 sn, günde bir).
          if (!yenilemeZamani(bagli, Date.now())) return null
          await jetonYenile(io, bagli)
          if (await baglantiOku(io)) return null
          // Yenileme ucu 401 verdi, bağlantı silindi: aşağıda kod istenir.
        }
        let b = await bekleyenOku(io)
        const simdi = await io.simdi()
        if (!b && kodIstekSayisi < KOD_ISTEK_TAVANI && simdi - sonKodIstegi >= KOD_ISTEK_ARALIGI_MS) {
          sonKodIstegi = simdi
          kodIstekSayisi += 1
          // Tur beklemez: yanıt geç gelirse depoya yine yazılır, sonraki istemde görünür.
          b = await sureli(io, KOD_ISTEK_BUTCESI_MS, kodIste(io))
          if (b) istemSayaci = 0
        }
        const kopma = kopmaDuyur ? KOPMA_ON_SATIRI : null
        kopmaDuyur = false
        if (!b) return kopma
        yoklamaBaslat(io, b)
        istemSayaci += 1
        const satir = istemSayaci <= ISTEM_HATIRLATMA ? kodSatiri(b, Date.now()) : null
        return [kopma, satir].filter(Boolean).join(' ') || null
      } catch {
        return null
      }
    },

    /** Sunucu jetonu reddetti (401): başka pencere yenilemediyse sil, kopmayı duyur; sonraki istem (ya da bu açılış) yeni kod ister. */
    jetonReddedildi: (io: Io, reddedilen: string) => reddedildi(io, reddedilen),

    /** Sunucu bu bağlantının olayını kabul etti (2xx): ortak başlık dosyası bu anahtarı taşımıyorsa yazılır (0.1.35, ortak anahtar §3.2). */
    jetonKabulEdildi: (io: Io, k: { token: string; baglanti_id: string }) => kabulEdildi(io, k),

    durdur,
  }
}
