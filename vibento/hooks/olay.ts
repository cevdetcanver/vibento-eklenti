// =====================================================================
// eklenti/vibento/hooks/olay.ts — olayları `/api/hook`'a iletir (3g-3b; bugünkü kanca 01-bas.mjs gonder/kuyruk, 07 ana akış).
//
// Akış (olay başına): kuyruğu boşalt (en eski 20, ilk hatada dur) → gövde + teslim onayı → canlı gönderim (süre bütçeli) → 2xx'te yanıt,
// başka hatada kuyruğa. 401/403: jeton reddedildi (eşleme yeniden başlar). Hiçbir hata turu bozmaz (değişmez 1, 3).
// =====================================================================

import type { Io } from './io.ts'
import {
  KUYRUK_ANAHTARI, KUYRUK_BOSALTMA, govdeKur, kuyrugaEkle, yanitGovdesi, teslimAnahtari, teslimEkle, teslimKimlikleri,
} from './olay-mantik.mjs'
import { hataAnahtari, hataGonderilecek, hataKalan } from './hata-mantik.mjs'
import { kararKlasoru, klasorKarariVer, type KlasorKapisi } from './klasor.ts'

export type Gonderim = { kod: number; govde: Record<string, unknown> | null }

// Süre bütçeleri (01-bas.mjs): SessionStart 12 sn, istem 8 sn, öbürleri 3 sn.
export function butce(olay: string): number {
  if (olay === 'SessionStart') return 12_000
  if (olay === 'UserPromptSubmit') return 8_000
  return 3_000
}

function rastgeleKimlik(): string {
  return crypto.randomUUID()
}

export async function sureli<T>(io: Io, ms: number, is: Promise<T>): Promise<T | null> {
  let zaman: { cancel(): void } | null = null
  const zamanAsimi = new Promise<null>((coz) => { zaman = io.sonra(ms, () => coz(null)) })
  try {
    return await Promise.race([is, zamanAsimi])
  } finally {
    ;(zaman as { cancel(): void } | null)?.cancel()
  }
}

/** Kuyruk kaydının yerel alanı: penceresinin karar klasörü (sunucuya gitmez). */
export const KARAR_KLASORU_ALANI = 'karar_klasoru'

/**
 * `kapi` (0.1.33, eşitlemenin kapsamı §3.3, §3.12-1): kuyruğa giren kayıt, penceresinin KARAR klasörünü (açıldığı klasör) yerel bir
 * alanda taşır (`karar_klasoru`; sunucuya gitmez). Boşaltılırken her kayıt O klasörle yeniden sınanır; AÇIK değilse (bağlı değil, `sorma`,
 * okunamadı, karar klasörü olmayan eski biçimli kayıt) gönderilmez ve kuyruktan ATILIR. Varsayılan: verilen klasör için ağsız depo kararı.
 * KAPALI pencere kuyruğa hiç yazmaz: kancalar `ilet`'i yalnız AÇIK pencerede çağırır (register.ts).
 */
export function olayKur(sunucu: string, kapi: KlasorKapisi = klasorKarariVer) {
  async function istek(io: Io, token: string, govde: Record<string, unknown>, ms: number): Promise<Gonderim> {
    try {
      const y = await sureli(io, ms, io.istek(`${sunucu}/api/hook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(govde),
      }))
      if (!y) return { kod: 0, govde: null }
      return { kod: y.status, govde: y.status >= 200 && y.status < 300 ? yanitGovdesi(y.text) : null }
    } catch {
      return { kod: 0, govde: null }
    }
  }

  // O7: kuyruk bağlantıya bağlı; bilgisayar başka hesaba eşlenirse eski bağlantının olayları yeni hesaba GİTMEZ.
  const anahtar = (baglantiId: string) => `${KUYRUK_ANAHTARI}.${baglantiId}`

  async function kuyruguBosalt(io: Io, token: string, baglantiId: string): Promise<'devam' | 'reddedildi'> {
    try {
      let kuyruk = (await io.depoOku(anahtar(baglantiId))) as Record<string, unknown>[] | undefined
      if (!Array.isArray(kuyruk) || kuyruk.length === 0) return 'devam'
      for (let i = 0; i < KUYRUK_BOSALTMA && kuyruk.length > 0; i += 1) {
        const kayit = kuyruk[0] as Record<string, unknown>
        // Klasör kapısı kayıt başına, ağdan ÖNCE: kapı atarsa da KAPALI sayılır (hiçbir hata kolu göndermez).
        let durum: Awaited<ReturnType<KlasorKapisi>> | null = null
        const kararKlasoru = kayit && typeof kayit === 'object' ? kayit[KARAR_KLASORU_ALANI] : undefined
        try { durum = typeof kararKlasoru === 'string' ? await kapi(io, kararKlasoru, kayit?.dis_seans_id) : null } catch { durum = null }
        if (!durum || durum.durum !== 'acik') {
          kuyruk = kuyruk.slice(1)
          await io.depoYaz(anahtar(baglantiId), kuyruk)
          continue
        }
        // Yerel alan sunucuya gitmez.
        const { [KARAR_KLASORU_ALANI]: _yerel, ...gidecek } = kayit
        const r = await istek(io, token, { ...gidecek, klasor_karari: durum.kaynak }, 3_000)
        if (r.kod === 401 || r.kod === 403) return 'reddedildi'
        if (r.kod < 200 || r.kod >= 300) break
        kuyruk = kuyruk.slice(1)
        await io.depoYaz(anahtar(baglantiId), kuyruk)
      }
      return 'devam'
    } catch {
      return 'devam'
    }
  }

  return {
    /**
     * Bir olayı iletir. `ekAlanlar` gövdeye eklenir (ad kapısı / onay kararı, 3g-3b-2). Dönüş: sunucunun yanıtı (2xx'te gövde), ya da
     * `reddedildi` (jeton geçersiz; çağıran eşlemeyi sıfırlar).
     */
    async ilet(io: Io, k: { token: string; baglanti_id: string }, olay: Record<string, unknown>, ekAlanlar: Record<string, unknown> = {}):
      Promise<Gonderim | 'reddedildi'> {
      const token = k.token
      if ((await kuyruguBosalt(io, token, k.baglanti_id)) === 'reddedildi') return 'reddedildi'
      const govde: Record<string, unknown> = {
        ...govdeKur(olay, { zaman: new Date(await io.simdi()).toISOString(), olay_kimligi: rastgeleKimlik() }),
        ...ekAlanlar,
      }
      const tAnahtar = teslimAnahtari(olay.session_id)
      const bekleyenTeslim = tAnahtar ? teslimKimlikleri(await io.depoOku(tAnahtar)) : []
      if (bekleyenTeslim.length > 0) govde.teslim_alindi = bekleyenTeslim
      // 0.1.28 (sözleşme kanca-hatasi §2.3): motorun atladığı kancaların kayıtları (yalnız tür, sınıf, uzunluk; metin yok) bu oturumun
      // sıradaki olayıyla gider; sunucu aldığını söyleyince depodan düşer. Okunamazsa gövde kayıtsız gider, tur bozulmaz.
      const hAnahtar = hataAnahtari(olay.session_id)
      let bekleyenHata: ReturnType<typeof hataGonderilecek> = []
      try { bekleyenHata = hAnahtar ? hataGonderilecek(await io.depoOku(hAnahtar)) : [] } catch { bekleyenHata = [] }
      if (bekleyenHata.length > 0) govde.kanca_hatalari = bekleyenHata
      const r = await istek(io, token, govde, butce(String(govde.olay)))
      if (r.kod === 401 || r.kod === 403) return 'reddedildi'
      if (r.kod >= 200 && r.kod < 300) {
        if (tAnahtar && bekleyenTeslim.length > 0 && r.govde?.ok === true) {
          const kalan = teslimKimlikleri(await io.depoOku(tAnahtar)).filter((k) => !bekleyenTeslim.includes(k))
          await io.depoYaz(tAnahtar, kalan)
        }
        if (hAnahtar && bekleyenHata.length > 0 && r.govde?.ok === true) {
          try {
            const kalan = hataKalan(await io.depoOku(hAnahtar), bekleyenHata)
            if (kalan.length > 0) await io.depoYaz(hAnahtar, kalan)
            else await io.depoSil(hAnahtar)
          } catch { /* silinemezse kayıt bir kez daha gider; sunucu aynı kaydı iki olayda görür, tur bozulmaz */ }
        }
        return r
      }
      try {
        // Kayıt penceresinin karar klasörünü taşır (§3.12-1): saklı değer, yoksa olayın klasörü. Boşaltmada bu klasörle sınanır.
        const kararKlasoruDegeri = await kararKlasoru(io, olay.cwd, olay.session_id)
        const kuyruga = kararKlasoruDegeri ? { ...govde, [KARAR_KLASORU_ALANI]: kararKlasoruDegeri } : govde
        await io.depoYaz(anahtar(k.baglanti_id), kuyrugaEkle(await io.depoOku(anahtar(k.baglanti_id)), kuyruga))
      } catch {
        // depo dolu: olay kaybolur, tur bozulmaz
      }
      return r
    },

    /** Basılan pencere mesajlarının kimlikleri: sonraki istekte `teslim_alindi` olarak gider (sözleşme pencere-mesaj Ek 3). */
    async teslimKaydet(io: Io, seansId: unknown, idler: unknown) {
      const tAnahtar = teslimAnahtari(seansId)
      const yeni = teslimKimlikleri(idler)
      if (!tAnahtar || yeni.length === 0) return
      try {
        await io.depoYaz(tAnahtar, teslimEkle(teslimKimlikleri(await io.depoOku(tAnahtar)), yeni))
      } catch {
        // onay gidemezse mesaj yine gelir (kayıp yok, tekrar olur)
      }
    },
  }
}
