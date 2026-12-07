// =====================================================================
// eklenti/vibento/hooks/kart.tsx — pencere kartlarının çizimi (docs/sozlesme-pencere-kartlari.md).
//
// Yalnız görünüm: kayıt değişmez. Anahtar kapalıysa, çizilecek bir şey yoksa ya da herhangi bir hatada satıra dokunulmaz.
// Bant kimden geldiğini (iş rengi), kırmızı senden bir şey istendiğini söyler. Kart hiçbir şeyi onaylamaz; Vibento onayı sitede kalır.
// Sunucunun teslim ettiği mesajla eşleşmeyen etiket "doğrulanmamış" çizilir: bant, kırmızı ve düğme almaz.
// Seçim düğmesi yalnız gerçek tıklamayla, kişinin yazması gibi gider; yalnız seçim gider, soru metni gitmez; yalnız son yanıtta (kart-mantik dugmeIzni).
// =====================================================================

import { atom, memberOf, read, update } from 'claude-code'
import type { On } from 'claude-code'
import { KART_DEPO_ANAHTARI, KAYNAK_ETIKETLERI, NEDEN_BICIM, ROZET_TAVANI, ajanGoster, bantRengi, dugmeIzni, dugmeYokNedeni, duzMetin, kartAnahtari, kartDugmeIzni, kartPlani, kaynakBul, metinBol, rozetBloklari, soruGirisi, temizGoster, toplamCevap } from './kart-mantik.mjs'
import { uyandirmaMetniMi } from './olay-mantik.mjs'
import { BAGLANTI_ANAHTARI, sunucuAdresi } from './esleme-mantik.mjs'
import { altinSonucu, hataYaz } from './hata.ts'
import {
  GENIS_SERIT_ACIKLAMASI, KLASOR_DEPO_ANAHTARI, LISTE_DEPO_ANAHTARI, SERIT_ACIKLAMASI, baglanabilirMi, ertelemeAnahtari, ertelemeEkle, genisSeritBasligi, kararYaz,
  seritBasligi,
} from './klasor-mantik.mjs'
import { listeDenendi, listeyiDene, pencereKapisi, type ListeIo } from './klasor.ts'

const ISTEK_ZEMINI = 'diffRemovedDimmed'
const BANT_YAZISI = '#10241c'

const ayrintiAcik = atom({ plugin: 'vibento', key: 'ayrintiAcik' } as const, false)
const verilenCevap = atom({ plugin: 'vibento', key: 'verilenCevap' } as const, '')
const secimler = atom({ plugin: 'vibento', key: 'secimler' } as const, {})
const kartPencere = atom({ plugin: 'vibento', key: 'kartPencere' } as const, null)
const sonSoru = atom({ plugin: 'vibento', key: 'sonSoru' } as const, '')
const mesajliTur = atom({ plugin: 'vibento', key: 'mesajliTur' } as const, false)
const sonKartlar = atom({ plugin: 'vibento', key: 'sonKartlar' } as const, [])
// Bir kimliğe tek cevap: model bekleyen kartı sonraki yanıtta yineleyince eski ve yeni satır ikisi de düğmeli oluyordu (4 Kas gerçek deneme, tarama Ek 14 D1).
const cevaplananlar = atom({ plugin: 'vibento', key: 'cevaplananlar' } as const, [])
const acikSoruDurumu = atom({ plugin: 'vibento', key: 'acikSoruDurumu' } as const, { acikSoru: '', soruMesajli: '' })
const CEVAP_TAVANI = 100
// Bunu geçen soru tek satıra sığmaz: yazı tam genişlikte, düğmeler altında (4 Kas gerçek kullanım).
const YAN_YANA_SORU = 60
const ONAY_ADRESI = `${sunucuAdresi(undefined)}/onaylar`
// Rozet yalnız bilinen tema anahtarlarından birini alır (docs/sozlesme-kaynak-rozeti.md §3.1); başka değer bozuk dönüş sayılır.
const ROZET_RENKLERI = new Set<string>(KAYNAK_ETIKETLERI.map((k) => k.renk))
const GIRINTI_TAVANI = 8

// Çift basış ve çizim arası: aynı kart ikinci kez göndermez.
const gonderilen = new Set<string>()
// Yeniden çizimden önce başka satırdan aynı kimliğe ikinci cevap gitmesin (tarama Ek 15 D1). Yalnız gönderim süresince; kalıcı kayıt cevaplananlar.
const kilitliKimlik = new Set<string>()

export const kartKaydet = (on: On) => {
  // Uyandırma satırı yalnız görünümde kısalır; kayıt ve modele giden metin aynı.
  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    try {
      // Yalnız kendi sabit metnimiz ve kısa görünüm: tam görünümde gerçek metin görünür (tarama Ek 15 O2, O3).
      if (e.props.isExpanded) return next(e)
      const kaynak = e.props.origin
      if (kaynak?.kind !== 'plugin' || kaynak.name !== 'vibento' || !uyandirmaMetniMi(e.props.text)) return next(e)
      const durum = await $.store.get(KART_DEPO_ANAHTARI) as { acik?: unknown } | undefined
      if (durum?.acik !== true) return next(e)
      const { Text } = $.ui.resolve(e)
      return <Text dimColor>Başka pencereden mesaj geldi.</Text>
    } catch {
      return next(e)
    }
  }).catch(async ($, e, next) => {
    // 0.1.28 (`docs/sozlesme-kanca-hatasi.md`): çizim kancası uçuştayken işçi kaybolursa eklenti boşaltılmasın; satırı motor çizer.
    await hataYaz({ depoOku: (k) => $.store.get(k), depoYaz: (k, v) => $.store.set(k, v) }, await $.session.id().catch(() => null), 'ui.render.UserMessage', next.error, next.called)
    return altinSonucu(() => next(e))
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    try {
      // Özet satırının motor işareti kendi ağacımızda taşınmaz; özete dokunulmaz.
      if (e.props.isSummary) return next(e)
      const durum = await $.store.get(KART_DEPO_ANAHTARI) as { acik?: unknown; kaynaklar?: unknown; onay_bekleyen?: unknown } | undefined
      if (durum?.acik !== true) return next(e)
      const plan = kartPlani(e.props.text) as ReturnType<typeof kartPlani>
      if (!plan) return next(e)

      const { Box, Text, Button, Code, Link, Markdown } = $.ui.resolve(e)
      const kapanis = plan.kapanis
      // Etiket talep demek değil: kart sitede gerçekten bekleyen talep varsa oraya yollar (4 Kas gerçek deneme).
      const onaySatiri = () => {
        const sayi = durum.onay_bekleyen
        // Sayı kişi geneli, bu isteğe ait olduğunu söylemez; adım başka penceredeyse onay orada verilir (tarama Ek 17 O1, O5).
        if (sayi === 0) return <Text dimColor>Sitede bekleyen talep görünmüyor; onayı, adımı yapacak pencerede yazarak ver.</Text>
        return typeof sayi === 'number'
          ? <Text dimColor>Sitede {sayi} bekleyen var: <Link href={ONAY_ADRESI}>Onaylar</Link>; bu istek orada yoksa adımı yapacak pencerede yazarak ver.</Text>
          : <Text dimColor>Sitede talep varsa <Link href={ONAY_ADRESI}>Onaylar</Link>; yoksa adımı yapacak pencerede yazarak ver.</Text>
      }
      let kodSayaci = 0
      // Kod bloğu: motorun kopyalama düğmesi kartlı satırda yok, kutu ve düğme burada (ölçüm 5-7).
      // `wrap` açıkça verilir: varsayılanı panelde kırmadı (ölçüm 6). Dolgu iç kutuda: genişliği %100 kutuda satırı taşırıyor, kayma çıkıyor (ölçüm 7). En küçük genişlik sıfır ve taşan gizli: dar panelde de sağ kenar ve son kelime görünüyor (ölçüm 9).
      const kodKutusu = (kaynak: string, dil: string) => {
        kodSayaci += 1
        const anahtar = `kod${kodSayaci}`
        return (
          <Box key={`${anahtar}k`} flexDirection="column" width="100%" minWidth={0} overflow="hidden" borderStyle="single" borderColor="subtle">
            <Box flexDirection="column" minWidth={0} paddingLeft={1} paddingRight={1}>
            <Code source={kaynak} language={/^[\w+#.-]{1,30}$/.test(dil) ? dil : 'text'} wrap="wrap" />
            <Box flexDirection="row">
              <Button
                key={anahtar}
                variant="secondary"
                label="Kopyala"
                onPress={async (press) => {
                  try {
                    const sonuc = await $.ui.copy({ text: kaynak, surface: press.surface })
                    await $.ui.toast(sonuc.isCopied ? 'Panoya alındı.' : 'Panoya alınamadı, elle seç.')
                  } catch {
                    await $.ui.toast('Panoya alınamadı, elle seç.')
                  }
                }}
              />
            </Box>
            </Box>
          </Box>
        )
      }
      // Kaynak etiketi rozetleri (docs/sozlesme-kaynak-rozeti.md §3.6): yalnız `yazı` parçasında; rozet hakkı yanıt boyunca paylaşılır.
      // Beklenmedik dönüş ya da çizimde hata: o parça bugünkü tek Markdown ile çizilir (üst belge karar 7).
      let kalanRozet = ROZET_TAVANI
      const bozuk = (): never => { throw new Error('rozet') }
      const dizge = (x: unknown): string => (typeof x === 'string' ? x : bozuk())
      const parcaCiz = (p: unknown, anahtar: string) => {
        const q = p as { tur?: unknown, metin?: unknown, adres?: unknown, ad?: unknown, renk?: unknown } | null
        switch (q?.tur) {
          case 'duz': return dizge(q.metin)
          case 'kalin': return <Text key={anahtar} bold>{dizge(q.metin)}</Text>
          case 'kod': return <Text key={anahtar} mono>{dizge(q.metin)}</Text>
          case 'baglanti': return <Link key={anahtar} href={dizge(q.adres)}>{dizge(q.metin)}</Link>
          case 'rozet': {
            // Rozetin adı her zaman yazılı: renk tek bilgi taşıyıcı değil.
            const renk = dizge(q.renk)
            const ad = dizge(q.ad)
            if (!ROZET_RENKLERI.has(renk) || ad.length === 0) return bozuk()
            return <Text key={anahtar} color={renk} inverse>{` ${ad} `}</Text>
          }
          default: return bozuk()
        }
      }
      const satirlarCiz = (satirlar: unknown, anahtar: string) => {
        if (!Array.isArray(satirlar) || satirlar.length === 0) return bozuk()
        return (
          <Box key={anahtar} flexDirection="column">
            {satirlar.map((s: unknown, si) => {
              const satir = s as { girinti?: unknown, isaret?: unknown, parcalar?: unknown } | null
              if (!satir || !Array.isArray(satir.parcalar)) return bozuk()
              const girinti = typeof satir.girinti === 'number' && Number.isFinite(satir.girinti) ? satir.girinti : bozuk()
              const isaret = satir.isaret === null ? null : dizge(satir.isaret)
              const sa = `${anahtar}s${si}`
              const parcalar = satir.parcalar.map((p: unknown, pi) => parcaCiz(p, `${sa}p${pi}`))
              const yazi = <Text key={sa}>{isaret ? [`${isaret} `, ...parcalar] : parcalar}</Text>
              return girinti > 0
                ? <Box key={`${sa}g`} paddingLeft={Math.min(GIRINTI_TAVANI, Math.ceil(girinti / 2))}>{yazi}</Box>
                : yazi
            })}
          </Box>
        )
      }
      const yaziCiz = (metin: string, anahtar: string) => {
        try {
          const sonuc = rozetBloklari(metin, { kalanRozet }) as unknown as { bloklar?: unknown, rozetSayisi?: unknown } | null
          if (!sonuc || !Array.isArray(sonuc.bloklar) || sonuc.bloklar.length === 0 || typeof sonuc.rozetSayisi !== 'number' || !Number.isInteger(sonuc.rozetSayisi) || sonuc.rozetSayisi < 0) {
            return [<Markdown key={anahtar} text={metin} />]
          }
          // Belirteçsiz parça tek Markdown bloğudur, anahtarı bugünküyle aynı: ağaç değişmez.
          const cizim = sonuc.bloklar.map((b: unknown, bi) => {
            const blok = b as { tur?: unknown, metin?: unknown, satirlar?: unknown } | null
            const k = bi === 0 ? anahtar : `${anahtar}b${bi}`
            if (blok?.tur === 'markdown') return <Markdown key={k} text={dizge(blok.metin)} />
            if (blok?.tur === 'satirlar') return satirlarCiz(blok.satirlar, k)
            return bozuk()
          })
          kalanRozet -= sonuc.rozetSayisi
          return cizim
        } catch {
          return [<Markdown key={anahtar} text={metin} />]
        }
      }
      const uye = memberOf(ayrintiAcik, e)
      const cevapUye = memberOf(verilenCevap, e)
      const secimUye = memberOf(secimler, e)
      const kartParcalari = plan.parcalar.flatMap((p, i) => (p.tur === 'kart' ? [{ p, i }] : []))
      const sonK = kartParcalari.length > 0 ? await read($, sonKartlar) : []
      const cevaplanan = await read($, cevaplananlar)
      const dugmeliKartlar = kartParcalari.filter(({ p }) => !cevaplanan.includes(p.kimlik ?? '') && kartDugmeIzni(p, kaynakBul(durum.kaynaklar, p.pencere, p.kimlik, p.ajan), sonK))
      const secimVar = kapanis !== null || kartParcalari.length > 0
      const acik = kapanis ? (await read($, uye)) === true : false
      const verilen = secimVar ? await read($, cevapUye) : ''
      const secili = secimVar ? await read($, secimUye) : {}
      const ben = kapanis ? await read($, kartPencere) : null
      const kaynak = kapanis?.kaynak ?? null
      const kaynakBilgi = kaynak ? kaynakBul(durum.kaynaklar, kaynak.pencere, kaynak.kimlik, kaynak.ajan) : null
      // Kapanışın cevap anahtarı: başka pencerenin sorusunda kimliği, kendi sorusunda metni. Model yineleyince aynı soruya ikinci cevap gitmesin.
      const kapanisAnahtari = kaynak?.kimlik ?? kapanis?.soru ?? ''
      const sonSoruDegeri = kapanis ? await read($, sonSoru) : ''
      // Eski satır yalnız bir değere abone kalır: tur başına gereksiz yeniden çizim olmasın (tarama Ek 20 D4).
      const sonYanit = kapanis !== null && sonSoruDegeri === kapanis.tam
      const mesajliDeger = sonYanit ? await read($, mesajliTur) : false
      const acikSoruDegeri = sonYanit ? (await read($, acikSoruDurumu)).acikSoru : ''
      const dugme = kapanis?.sorular && !cevaplanan.includes(kapanisAnahtari)
        ? dugmeIzni(kapanis, kaynakBilgi, sonSoruDegeri, mesajliDeger, acikSoruDegeri)
        : false
      const dugmeNedeni = kapanis && !verilen && !cevaplanan.includes(kapanisAnahtari)
        ? dugmeYokNedeni(kapanis, kaynakBilgi, sonSoruDegeri, mesajliDeger, acikSoruDegeri)
        : null
      const dogrulanmamis = kaynak !== null && kaynakBilgi?.dogrulandi !== true
      const kapanisSorulari = dugme && kapanis?.sorular ? kapanis.sorular : []
      const kartAnahtar = (i: number) => `k${i}`
      const seciliSoru = kapanisSorulari.map((_, si) => secili[String(si)] ?? [])
      const seciliKart = dugmeliKartlar.flatMap(({ p, i }) => {
        const secim = secili[kartAnahtar(i)] ?? []
        return secim.length > 0 ? [{ kimlik: p.kimlik ?? '', secim }] : []
      })
      const dugmeliSorular = kapanisSorulari.flatMap((s, si) => (s.secenekler.length > 0 ? [{ s, si }] : []))
      const kapanisTam = dugmeliSorular.length > 0 && dugmeliSorular.every(({ si }) => (seciliSoru[si] ?? []).length > 0)
      const kapanisBos = seciliSoru.every((s) => s.length === 0)
      const toplamSoru = dugmeliKartlar.length + dugmeliSorular.length
      // Tek soru tek seçimse basınca gider; gerisi işaretlenir, tek Gönder. Kartlardan yalnız bazısına cevap verilebilir, kapanış sorusu yarım gitmez.
      const hemenGider = toplamSoru === 1 && seciliKart.length === 0 && kapanisBos && !(dugmeliKartlar[0]?.p.sorular?.[0]?.coklu ?? dugmeliSorular[0]?.s.coklu ?? false)
      const gonderHazir = !hemenGider && (kapanisTam || (seciliKart.length > 0 && kapanisBos))

      const gonder = async (metin: string, kimlikler: string[]) => {
        if (gonderilen.has(e.requestId) || kimlikler.some((k) => kilitliKimlik.has(k))) return
        gonderilen.add(e.requestId)
        for (const k of kimlikler) kilitliKimlik.add(k)
        try {
          const onceki = await read($, cevaplananlar)
          if (kimlikler.some((k) => onceki.includes(k))) {
            gonderilen.delete(e.requestId)
            return
          }
          await update($, cevapUye, () => metin)
          await update($, cevaplananlar, (eski) => [...eski, ...kimlikler].slice(-CEVAP_TAVANI))
          const sonuc = await $.prompt.submit({ text: metin, asUser: true })
          // Motor istemi düşürürse cevap modele gitmemiştir (tarama Ek 15 O1).
          if (sonuc.drop !== undefined) throw new Error('dustu')
        } catch {
          gonderilen.delete(e.requestId)
          await update($, cevaplananlar, (eski) => eski.filter((k) => !kimlikler.includes(k)))
          await update($, cevapUye, () => '')
          await $.ui.toast('Cevap gönderilemedi, yazarak ver.')
        } finally {
          for (const k of kimlikler) kilitliKimlik.delete(k)
        }
      }

      const secenekDugmeleri = (anahtar: string, onEk: string, s: { secenekler: string[], coklu: boolean }, hemen: (etiket: string) => string, kimlikler: string[]) => s.secenekler.map((etiket, oi) => {
        const sec = secili[anahtar] ?? []
        const isaretli = sec.includes(etiket)
        return (
          <Button
            key={`${onEk}o${oi}`}
            variant={isaretli || oi === 0 ? 'primary' : 'secondary'}
            label={isaretli ? `✓ ${etiket}` : etiket}
            onPress={() => {
              if (hemenGider) return gonder(hemen(etiket), kimlikler)
              return update($, secimUye, (eski) => {
                const mevcut = eski[anahtar] ?? []
                const yeni = s.coklu
                  ? (mevcut.includes(etiket) ? mevcut.filter((x) => x !== etiket) : [...mevcut, etiket])
                  : [etiket]
                return { ...eski, [anahtar]: yeni }
              })
            }}
          />
        )
      })
      const soruSatiri = (anahtar: string, yazi: string, dugmeler: ReturnType<typeof secenekDugmeleri>) => (
        yazi.length > YAN_YANA_SORU && dugmeler.length > 0
          ? (
            <Box key={anahtar} flexDirection="column" gap={1}>
              <Text>{yazi}</Text>
              <Box flexDirection="row" flexWrap="wrap" gap={1} alignItems="center">{dugmeler}</Box>
            </Box>
          )
          : (
            <Box key={anahtar} flexDirection="row" flexWrap="wrap" gap={1} alignItems="center">
              {yazi ? <Text>{yazi}</Text> : null}
              {dugmeler}
            </Box>
          )
      )
      const gonderDugmesi = gonderHazir && !verilen
        ? <Button key="gonder" variant="primary" label="Gönder" onPress={() => gonder(toplamCevap(seciliKart, kapanisTam ? seciliSoru : null, kaynak?.kimlik ?? null), [...seciliKart.map((k) => k.kimlik), ...(kapanisTam ? [kapanisAnahtari] : [])])} />
        : null

      const bant = (ad: string, ajan: string | null, ek: string, ham: string | null, dogru: boolean) => {
        const renk = bantRengi(ham)
        return (
        <Box flexDirection="row" backgroundColor={renk ?? undefined} paddingLeft={1} paddingRight={1}>
          {renk ? null : <Text dimColor>● </Text>}
          <Text bold={dogru} dimColor={!dogru} color={renk ? BANT_YAZISI : undefined}>{ad}</Text>
          <Text dimColor={!renk} color={renk ? BANT_YAZISI : undefined}>{ajan ? ` · ${ajan}` : ''}{ek ? ` · ${ek}` : ''}</Text>
        </Box>
        )
      }

      return (
        <Box flexDirection="column" gap={1} width="100%">
          {plan.parcalar.map((p, i) => {
            if (p.tur === 'metin') {
              return metinBol(p.metin).flatMap((b, j) => (b.tur === 'kod' ? [kodKutusu(b.kaynak, b.dil)] : yaziCiz(b.metin, `m${i}y${j}`)))
            }
            const k = kaynakBul(durum.kaynaklar, p.pencere, p.kimlik, p.ajan)
            const istek = p.etiket !== 'BİLGİ' && k.dogrulandi
            const ajan = ajanGoster(p.pencere, p.ajan)
            const ek = k.dogrulandi ? p.etiket : `${p.etiket} · doğrulanmamış`
            const kartSoru = !verilen && dugmeliKartlar.some((d) => d.i === i) ? p.sorular?.[0] : undefined
            return (
              <Box
                key={`k${i}`}
                flexDirection="column"
                width="100%"
                borderStyle="single"
                borderColor={istek ? 'error' : (k.dogrulandi && k.renk ? bantRengi(k.renk) : 'subtle')}
                backgroundColor={istek ? ISTEK_ZEMINI : undefined}
              >
                {bant(p.pencere, ajan, ek, k.dogrulandi ? k.renk : null, k.dogrulandi)}
                <Box flexDirection="column" paddingLeft={1} paddingRight={1}>
                  {kartSoru
                    ? soruSatiri(`ks${i}`, duzMetin(temizGoster(kartSoru.metin)), secenekDugmeleri(kartAnahtar(i), `k${i}`, kartSoru, (etiket) => toplamCevap([{ kimlik: p.kimlik ?? '', secim: [etiket] }], null), p.kimlik ? [p.kimlik] : []))
                    : <Markdown text={temizGoster(p.metin)} />}
                  {p.etiket === 'ONAY İSTİYOR' && k.dogrulandi ? onaySatiri() : null}
                  {!verilen && p.etiket === 'SORU' && p.kimlik && cevaplanan.includes(p.kimlik)
                    ? <Text dimColor>Bu soruya cevap verildi; yeni soruysa yazarak cevapla.</Text>
                    : null}
                  {!verilen && p.etiket === 'SORU' && k.dogrulandi && !p.sorular && !cevaplanan.includes(p.kimlik ?? '') && sonK.includes(kartAnahtari(p))
                    ? <Text dimColor>{NEDEN_BICIM}</Text>
                    : null}
                </Box>
              </Box>
            )
          })}
          {kapanis
            ? (
              <Box
                flexDirection="column"
                width="100%"
                borderStyle="single"
                borderColor={dogrulanmamis ? 'subtle' : 'error'}
                backgroundColor={dogrulanmamis ? undefined : ISTEK_ZEMINI}
              >
                {kaynak
                  ? bant(kaynak.pencere, ajanGoster(kaynak.pencere, kaynak.ajan), dogrulanmamis ? 'doğrulanmamış' : '', kaynakBilgi?.renk ?? null, !dogrulanmamis)
                  : ben
                    ? bant(ben.ad, ben.ajan, 'bu pencere', ben.renk, true)
                    : null}
                <Box flexDirection="column" paddingLeft={1} paddingRight={1}>
                  <Text color={dogrulanmamis ? undefined : 'error'} dimColor={dogrulanmamis} bold size="heading">Senden istediğim</Text>
                  {dugme && !verilen && kapanis.sorular
                    ? (soruGirisi(kapanis.soru, kapanis.sorular) ? <Text>{duzMetin(temizGoster(soruGirisi(kapanis.soru, kapanis.sorular)))}</Text> : null)
                    : <Markdown text={temizGoster(kapanis.soru)} />}
                  {!verilen && kaynak?.etiket !== 'ONAY İSTİYOR' && cevaplanan.includes(kapanisAnahtari)
                    ? <Text dimColor>Bu soruya cevap verildi; yeni soruysa yazarak cevapla.</Text>
                    : null}
                  {dugmeNedeni ? <Text dimColor>{dugmeNedeni}</Text> : null}
                  {dugme && !verilen && kapanis.sorular
                    ? kapanis.sorular.map((s, si) => soruSatiri(
                      `s${si}`,
                      `${(kapanis.sorular?.length ?? 0) > 1 ? `${si + 1}. ` : ''}${duzMetin(temizGoster(s.metin))}`,
                      secenekDugmeleri(String(si), `s${si}`, s, (etiket) => toplamCevap([], (kapanis.sorular ?? []).map((_, sj) => (sj === si ? [etiket] : []))), [kapanisAnahtari]),
                    ))
                    : null}
                  {kapanis.gorunur ? <Markdown dimColor text={temizGoster(kapanis.gorunur)} /> : null}
                  {kaynak?.etiket === 'ONAY İSTİYOR' && !dogrulanmamis ? onaySatiri() : null}
                  <Box flexDirection="row" gap={1}>
                    {gonderDugmesi}
                    {verilen ? <Text dimColor>Cevabın: {verilen}</Text> : null}
                    <Button key="ayrinti" variant="secondary" label={acik ? 'Ayrıntıyı kapat' : 'Ayrıntı'} onPress={() => update($, uye, (v) => !v)} />
                  </Box>
                  {acik ? <Markdown dimColor text={temizGoster(kapanis.ayrinti)} /> : null}
                </Box>
              </Box>
            )
            : (dugmeliKartlar.length > 0 || verilen
              ? (
                <Box flexDirection="row" gap={1}>
                  {gonderDugmesi}
                  {verilen ? <Text dimColor>Cevabın: {verilen}</Text> : null}
                </Box>
              )
              : null)}
        </Box>
      )
    } catch {
      return next(e)
    }
  }).catch(async ($, e, next) => {
    await hataYaz({ depoOku: (k) => $.store.get(k), depoYaz: (k, v) => $.store.set(k, v) }, await $.session.id().catch(() => null), 'ui.render.AssistantMessage', next.error, next.called)
    return altinSonucu(() => next(e))
  })
}

// =====================================================================
// Klasör şeridi (0.1.33; eşitlemenin kapsamı §3.4, §3.9): istem kutusunun üstünde, yalnız bağlantı varsa ve pencerenin klasör durumu
// `soru: true` ise (bağlı değil ya da karar okunamadı). Soruyu eklenti sorar, model değil: token harcamaz, yazmayı engellemez.
// Düğmeler YALNIZ yerel karar yazar (ağ yok): "Bağla" ve "Bu klasörü sorma" kalıcı kararı (`kararYaz`), "Şimdi değil" yalnız bu
// pencerenin ertelemesini. Kararı ajanın, başka pencerenin ya da sunucunun yazabileceği bir yol yoktur: tek yazıcı insanın basışıdır
// (ve `/vibento-klasorler`, yalnız istem kutusundan). Herhangi bir hatada şerit çizilmez; pencere KAPALI kalır (kancalar kendi kapısına bakar).
// 0.1.34 (çok hesap §3.8; eşitlemenin kapsamı §3.15 bulgu 1): depoda iş klasörü listesi HİÇ yokken ve bu süreçte liste isteği henüz
// tamamlanmadıysa şerit çizilmez; istek arkada başlar (beklenmez), bitince çizim yenilenir. Kapı kararı değişmez.
// `secenek`: liste denemesinin iki fonksiyonu (verilmezse klasor.ts'tekiler).
// =====================================================================
export type SeritSecenegi = {
  listeDenendi?: () => boolean
  listeyiDene?: (io: ListeIo, oturumKimligi: unknown) => Promise<void>
}
export const seritKaydet = (on: On, secenek: SeritSecenegi = {}) => {
  const denendiMi = secenek.listeDenendi ?? listeDenendi
  const dene = secenek.listeyiDene ?? listeyiDene
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    try {
      // Anket şeridi tutuyorsa yol verilir.
      if (e.props.hasSurvey) return next(e)
      const baglanti = await $.store.get(BAGLANTI_ANAHTARI) as { token?: unknown } | undefined
      if (typeof baglanti?.token !== 'string' || baglanti.token.length === 0) return next(e)
      // Karar ve gösterim pencerenin KARAR klasörüyle (açıldığı klasör; §3.12-1); okunamazsa şerit çizilmez, pencere KAPALI kalır.
      const pencere = await pencereKapisi({ depoOku: (k) => $.store.get(k), kok: () => $.session.root(), cwd: () => $.session.cwd(), oturum: () => $.session.id() })
      const cwd = pencere.klasor
      const oturum = pencere.oturum
      const durum = pencere.sonuc
      if (cwd === null || durum.durum !== 'kapali' || !durum.soru) return next(e)
      // Liste hiç yokken ve henüz denenmediyse şerit yok: istek arkada, bitince yeniden çizim (§3.8). Pencere KAPALI kalır.
      const liste = await $.store.get(LISTE_DEPO_ANAHTARI)
      if ((liste === undefined || liste === null) && !denendiMi()) {
        void dene({
          simdi: () => $.clock.now(), depoOku: (k) => $.store.get(k), depoYaz: (k, v) => $.store.set(k, v),
          istek: (u, s) => $.http.fetch(u, s), sonra: (ms, fn) => $.clock.after(ms, fn),
        }, oturum).catch(() => {}).then(() => {
          // §4.2-4: yalnız "denendi" olduysa yeniden çiz (deneme denendi yapmadıysa sonsuz çizim döngüsü olmasın).
          try { if (denendiMi()) $.ui.invalidate('ui.render') } catch { /* görünüm */ }
        })
        return next(e)
      }
      // Geniş klasör bağlanamaz (§3.12-2): ayrı metin, yalnız "Şimdi değil" ve "Bu klasörü sorma".
      const genis = !baglanabilirMi(cwd)
      const { Box, Text, Button } = $.ui.resolve(e)

      const kararVer = async (karar: 'bagli' | 'sorma') => {
        try {
          const depo = await $.store.get(KLASOR_DEPO_ANAHTARI)
          const yeni = kararYaz(depo, cwd, karar, new Date(await $.clock.now()).toISOString())
          if (yeni === depo) throw new Error('karar')
          await $.store.set(KLASOR_DEPO_ANAHTARI, yeni)
          $.ui.invalidate('ui.render')
          await $.ui.toast(karar === 'bagli'
            ? 'Vibento: klasör bağlandı. Bu pencere bir sonraki adımdan itibaren gönderir.'
            : genis
              ? 'Vibento: bu klasör sorulmayacak (yalnız klasörün kendisi; alt klasörlerinde yine sorulur).'
              : 'Vibento: bu klasör sorulmayacak; buradan Vibento\'ya hiçbir şey gitmez.')
        } catch {
          await $.ui.toast('Vibento: karar yazılamadı; yeniden dene ya da /vibento-klasorler komutunu kullan.')
        }
      }
      const ertele = async () => {
        try {
          const anahtar = ertelemeAnahtari(oturum)
          if (!anahtar) throw new Error('oturum')
          await $.store.set(anahtar, ertelemeEkle(await $.store.get(anahtar), cwd))
          $.ui.invalidate('ui.render')
        } catch {
          await $.ui.toast('Vibento: şerit kapatılamadı; pencere yine de bağlı değil, hiçbir şey gitmez.')
        }
      }

      return (
        <Box flexDirection="column" width="100%" minWidth={0} paddingLeft={1} paddingRight={1}>
          <Text bold wrap="wrap">{genis ? genisSeritBasligi(cwd) : seritBasligi(cwd)}</Text>
          <Text dimColor wrap="wrap">{genis ? GENIS_SERIT_ACIKLAMASI : SERIT_ACIKLAMASI}</Text>
          <Box flexDirection="row" flexWrap="wrap" gap={1}>
            {genis ? null : <Button key="bagla" variant="primary" label="Bağla" onPress={() => kararVer('bagli')} />}
            <Button key="simdi" variant="secondary" label="Şimdi değil" onPress={() => ertele()} />
            <Button key="sorma" variant="secondary" label="Bu klasörü sorma" onPress={() => kararVer('sorma')} />
          </Box>
        </Box>
      )
    } catch {
      return next(e)
    }
  }).catch(async ($, e, next) => {
    await hataYaz({ depoOku: (k) => $.store.get(k), depoYaz: (k, v) => $.store.set(k, v) }, await $.session.id().catch(() => null), 'ui.render.AbovePrompt', next.error, next.called)
    return altinSonucu(() => next(e))
  })
}
