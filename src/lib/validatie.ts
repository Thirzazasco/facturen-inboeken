import type { Betalingsconditie, Btwregel, Crediteur, Factuur, Factuurregel } from './types'
import { gaatNaarBc } from './regelrekenen'
import type { Melding } from './invoer'

export type Veldnaam =
  | 'administratie'
  | 'leverancier'
  | 'factuurnummer'
  | 'omschrijving'
  | 'factuurdatum'
  | 'betalingsconditie'
  | 'betalingswijze'
  | 'rapportagedatum'
  | 'valuta'
  | 'btw'
  | 'totaal'
  | 'regels'
  | 'iban'
  | 'dubbel'

export type Meldingen = Partial<Record<Veldnaam, Melding>>

const fout = (tekst: string): Melding => ({ niveau: 'fout', tekst })
const letOp = (tekst: string): Melding => ({ niveau: 'let_op', tekst })
const r2 = (n: number) => Math.round(n * 100) / 100

export function somBtw(regels: Btwregel[]) {
  const excl = r2(regels.reduce((s, r) => s + (Number(r.bedrag_excl) || 0), 0))
  const btw = r2(regels.reduce((s, r) => s + (Number(r.btw_bedrag) || 0), 0))
  return { excl, btw, incl: r2(excl + btw) }
}

/** Vervaldatum uit een BC-berekening als '30D' of '14D'. Andere formules (CM+30D e.d.) laten we aan BC. */
export function berekenVervaldatum(factuurdatum: string | null, conditie: Betalingsconditie | undefined) {
  const m = conditie?.vervaldatum_berekening?.trim().match(/^(\d+)D$/i)
  if (!factuurdatum || !m) return null
  const d = new Date(`${factuurdatum}T12:00:00`)
  d.setDate(d.getDate() + Number(m[1]))
  return d.toISOString().slice(0, 10)
}

/**
 * Alle veldcontroles van het valideerscherm, in code (geen LLM).
 * 'fout' blokkeert Verwerken; 'let_op' is een waarschuwing.
 */
export function valideer(
  f: Factuur,
  btwregels: Btwregel[],
  ctx: {
    crediteuren: Crediteur[]
    condities: Betalingsconditie[]
    veiligheid?: Record<string, boolean>
    vandaag?: Date
    /** Regels van de factuur; alleen meegeven als de regels in de app staan (niet bij Coderen in BC: dan maakt de inkoopadministratie de regels in BC) */
    regels?: Factuurregel[]
  },
): Meldingen {
  const m: Meldingen = {}
  const vandaag = ctx.vandaag ?? new Date()
  const crediteur = ctx.crediteuren.find((c) => c.bc_nr === f.bc_crediteur_nr)

  if (!f.bc_bedrijf) m.administratie = fout('Kies een administratie')

  if (!f.bc_crediteur_nr) {
    m.leverancier = fout(
      f.leverancier_naam ? `Kies een leverancier (op de factuur: ${f.leverancier_naam})` : 'Kies een leverancier',
    )
  } else if (!crediteur) {
    m.leverancier = letOp(`Crediteur ${f.bc_crediteur_nr} niet gevonden in deze administratie`)
  } else if (crediteur.geblokkeerd === 'All') {
    m.leverancier = fout('Leverancier is volledig geblokkeerd in BC')
  } else if (crediteur.geblokkeerd) {
    m.leverancier = letOp(`Leverancier is geblokkeerd in BC (${crediteur.geblokkeerd})`)
  }

  // IBAN- en duplicaatcontrole: de database berekent de uitkomst, de schakelaars staan onder Veiligheid.
  const aan = (sleutel: string) => ctx.veiligheid?.[sleutel] !== false
  if (aan('iban_controle')) {
    if (f.iban_status === 'afwijkend')
      m.iban = fout('IBAN wijkt af van het bekende IBAN van deze leverancier: bevestig telefonisch en geef de wijziging vrij')
    else if (f.iban_status === 'ongeldig') m.iban = fout('Het IBAN op de factuur is ongeldig')
    else if (f.iban_status === 'vrijgegeven') m.iban = letOp('IBAN-wijziging is vrijgegeven')
  }
  if (f.dubbel_status === 'nummer' && aan('duplicaat_nummer')) {
    m.dubbel = f.dubbel_vrijgegeven_op
      ? letOp('Dubbele factuur is vrijgegeven')
      : fout(f.dubbel_info ?? 'Dit factuurnummer bestaat al voor deze leverancier')
  } else if (f.dubbel_status === 'bijna' && aan('duplicaat_bijna')) {
    m.dubbel = letOp(f.dubbel_info ?? 'Lijkt op een andere factuur van deze leverancier')
  }

  if (!f.factuurnummer?.trim()) m.factuurnummer = fout('Factuurnummer ontbreekt')

  if (!f.omschrijving?.trim()) m.omschrijving = fout('Omschrijving ontbreekt')

  if (!f.factuurdatum) {
    m.factuurdatum = fout('Factuurdatum ontbreekt')
  } else {
    const d = new Date(`${f.factuurdatum}T12:00:00`)
    const dagen = (vandaag.getTime() - d.getTime()) / 864e5
    if (dagen < -1) m.factuurdatum = letOp('Factuurdatum ligt in de toekomst')
    else if (dagen > 90) m.factuurdatum = letOp('Factuurdatum is ouder dan 3 maanden')
  }

  if (!f.betalingsconditie) m.betalingsconditie = fout('Kies een betalingsconditie')
  else if (ctx.condities.length && !ctx.condities.some((c) => c.code === f.betalingsconditie))
    m.betalingsconditie = fout(`Onbekende betalingsconditie "${f.betalingsconditie}"`)
  else if (crediteur?.betalingsconditie && crediteur.betalingsconditie !== f.betalingsconditie)
    m.betalingsconditie = letOp(`Afwijkend van de standaard van de leverancier (${crediteur.betalingsconditie})`)

  if (!f.rapportagedatum) {
    m.rapportagedatum = letOp('Rapportagedatum ontbreekt; BC gebruikt dan de factuurdatum')
  } else {
    const eersteVanMaand = new Date(vandaag.getFullYear(), vandaag.getMonth(), 1)
    if (new Date(`${f.rapportagedatum}T12:00:00`) < eersteVanMaand)
      m.rapportagedatum = letOp('Valt in een eerdere periode; controleer of die nog open staat')
  }

  const valutaLev = crediteur?.valuta || 'EUR'
  if (crediteur && (f.valuta || 'EUR') !== valutaLev)
    m.valuta = letOp(`Leverancier staat in BC op ${valutaLev}`)

  // Regels: alles wat naar BC gaat heeft een grootboekrekening (of toeslagcode) nodig. Zonder regels vink je Coderen in BC aan.
  if (ctx.regels) {
    const echt = ctx.regels.filter((r) => r.regeltype !== 'opmerking')
    const zonder = echt.filter((r) => !gaatNaarBc(r)).length
    if (echt.length === 0) {
      m.regels = fout('Geen regels: voeg regels met een grootboekrekening toe, of vink Coderen in BC aan')
    } else if (zonder > 0) {
      m.regels = fout(
        zonder === 1
          ? '1 regel heeft geen grootboekrekening of toeslagcode: vul die in of verwijder de regel'
          : `${zonder} regels hebben geen grootboekrekening of toeslagcode: vul die in of verwijder de regels`,
      )
    }
  }

  const som = somBtw(btwregels)
  const regelFout = btwregels.find(
    (r) => r.btw_pct != null && Math.abs(r2((Number(r.bedrag_excl) * Number(r.btw_pct)) / 100) - Number(r.btw_bedrag)) > 0.05,
  )
  if (btwregels.length === 0) m.btw = fout('Voeg minimaal één btw-regel toe')
  else if (regelFout) m.btw = letOp(`Btw-bedrag past niet bij ${regelFout.btw_pct}% van het bedrag excl.`)

  if (f.totaal_incl == null) m.totaal = fout('Totaalbedrag ontbreekt')
  else if (Math.abs(som.incl - Number(f.totaal_incl)) > 0.01)
    m.totaal = fout(`Btw-regels (${som.incl.toFixed(2).replace('.', ',')}) sluiten niet aan op het totaal`)

  return m
}

export const heeftFouten = (m: Meldingen) => Object.values(m).some((x) => x?.niveau === 'fout')
