import { t } from './taal'
export type FactuurStatus =
  | 'ontvangen'
  | 'te_controleren'
  | 'goedgekeurd'
  | 'in_bc'
  | 'geboekt'
  | 'afgewezen'
  | 'geen_factuur'

export const STATUS_LABEL: Record<FactuurStatus, string> = {
  get ontvangen() { return t('Ontvangen') },
  get te_controleren() { return t('Te controleren') },
  get goedgekeurd() { return t('Goedgekeurd') },
  get in_bc() { return t('In BC') },
  get geboekt() { return t('Geboekt') },
  get afgewezen() { return t('Afgewezen') },
  get geen_factuur() { return t('Geen factuur') },
}

export const STATUSSEN = Object.keys(STATUS_LABEL) as FactuurStatus[]

export type Rol = 'crediteuren' | 'lezen'

export interface Factuur {
  id: string
  document_id: string | null
  status: FactuurStatus
  bc_bedrijf: string | null
  leverancier_naam: string | null
  leverancier_btw: string | null
  leverancier_kvk: string | null
  leverancier_iban: string | null
  factuurnummer: string | null
  factuurdatum: string | null
  vervaldatum: string | null
  valuta: string | null
  is_creditnota: boolean
  totaal_excl: number | null
  totaal_btw: number | null
  totaal_incl: number | null
  zekerheid: number | null
  uitgelezen_met: string | null
  omschrijving: string | null
  betalingsconditie: string | null
  betalingswijze: string | null
  pakbonnummer: string | null
  inkoopordernummer: string | null
  /** keuze van de beoordelaar; null = automatisch uit inkoopordernummer + patroon van de administratie */
  via_inkooporder: boolean | null
  /** Gevuld als dit document is opgeknipt (Splitsen); de factuur staat dan op geen_factuur. */
  gesplitst_op: string | null
  opmerking: string | null
  rapportagedatum: string | null
  bc_crediteur_nr: string | null
  bc_document_nr: string | null
  bc_fout: string | null
  bc_document_id: string | null
  bc_omgeving: string | null
  bc_aangemaakt_op: string | null
  bc_bezig_sinds: string | null
  bc_info: string | null
  /** Boeken en blokkeren: verzoek van de app, wordt door n8n opgepakt (bc_boek_bezig_sinds = n8n bezig) */
  bc_boeken_verzoek_op: string | null
  bc_boek_bezig_sinds: string | null
  bc_boek_fout: string | null
  bc_geboekt_op: string | null
  /** Betaalstatus-sync: moment waarop de crediteurpost in BC gesloten (betaald) was; null = nog niet betaald */
  betaald_op: string | null
  betaalstatus_gecontroleerd_op: string | null
  /** waarde in het veld Afwachten (On Hold) van de geboekte post, bv. APP */
  bc_blokkade: string | null
  beoordeeld_door: string | null
  beoordeeld_op: string | null
  /** wie er na Verwerken aan zet is (code uit route_ontvangers) */
  ligt_bij: string | null
  /** de echte goedkeuring (actie Goedkeuren), niet de validatie */
  goedgekeurd_door: string | null
  goedgekeurd_op: string | null
  afwijsreden: string | null
  aangemaakt_op: string
  bijgewerkt_op: string
  /** IBAN-controle (door de database berekend): ok, geen_iban, geen_crediteur, nieuw, ongeldig, afwijkend of vrijgegeven */
  iban_status: IbanStatus | null
  /** het bekende IBAN van de leverancier waarmee vergeleken is */
  iban_referentie: string | null
  iban_vrijgegeven_op: string | null
  iban_gebeld_met: string | null
  iban_vrijgave_notitie: string | null
  /** Duplicaatcontrole (door de database berekend): geen, nummer (zelfde factuurnummer) of bijna */
  dubbel_status: DubbelStatus | null
  dubbel_van: string | null
  dubbel_info: string | null
  dubbel_vrijgegeven_op: string | null
  dubbel_vrijgave_reden: string | null
}

export type IbanStatus = 'ok' | 'geen_iban' | 'geen_crediteur' | 'nieuw' | 'ongeldig' | 'afwijkend' | 'vrijgegeven'
export type DubbelStatus = 'geen' | 'nummer' | 'bijna'

export type Regeltype = 'grootboek' | 'artikel' | 'resource' | 'vast_activum' | 'toeslag_artikel' | 'toewijzingsrekening' | 'opmerking'

export const REGELTYPE_LABEL: Record<Regeltype, string> = {
  get grootboek() { return t('Grootboekrekening') },
  get artikel() { return t('Artikel') },
  get resource() { return t('Resource') },
  get vast_activum() { return t('Vast activum') },
  get toeslag_artikel() { return t('Toeslag (artikel)') },
  get toewijzingsrekening() { return t('Toewijzingsrekening') },
  get opmerking() { return t('Opmerking') },
}

export interface Factuurregel {
  id: string
  factuur_id: string
  regelnr: number | null
  regeltype: Regeltype
  omschrijving: string | null
  aantal: number | null
  prijs: number | null
  /** kortingspercentage op de regel (0-100) */
  korting_pct: number | null
  /** code bij alle typen behalve grootboek en opmerking (artikel, resource, vast activum, …); alleen bij toeslag_artikel gaat de code (lineType Charge) naar BC */
  artikel_nr: string | null
  bedrag_excl: number | null
  btw_pct: number | null
  grootboekrekening: string | null
  kostenplaats: string | null
  bron_codering: 'ai' | 'historie' | 'mens' | null
  /** wat de codering-regels voorstelden (voor 'overgenomen / gecorrigeerd') */
  voorstel_grootboek: string | null
  voorstel_modus: 'voorstellen' | 'automatisch' | null
}

export interface Controle {
  id: string
  factuur_id: string
  naam: string
  ok: boolean
  detail: string | null
}

export interface Crediteur {
  bc_bedrijf: string
  bc_nr: string
  naam: string | null
  btw_nummer: string | null
  kvk: string | null
  iban: string | null
  plaats: string | null
  betalingsconditie: string | null
  betalingswijze: string | null
  valuta: string | null
  geblokkeerd: string | null
}

export interface Bedrijf {
  code: string
  naam: string
  mailbox: string | null
  volgorde: number
  /** naam van het bedrijf in BC, nodig voor de link 'Open factuur in BC' */
  bc_company_naam: string | null
  /** reguliere expressie waaraan een inkoopordernummer van deze administratie voldoet (bv. ^APO[0-9]{2}-[0-9]{4}$) */
  inkooporder_patroon: string | null
}

/** Eén stap in de historie van een factuur (functie facturen.historie). */
export interface HistorieRij {
  tijdstip: string
  actie: string
  door: string
  opmerking: string | null
  /** bij een route-actie: naar wie (code); anders null */
  naar: string | null
}

export type Zoekrechten = 'alle_alle' | 'alle_eigen' | 'eerder_eigen' | 'eigen_eigen' | 'eigen_inkooporder'

export const ZOEKRECHTEN_LABEL: Record<Zoekrechten, string> = {
  get alle_alle() { return t('Alle facturen zien en alle sturen') },
  get alle_eigen() { return t('Alle facturen zien en eigen sturen') },
  get eerder_eigen() { return t('Eerder gezien facturen zien en eigen sturen') },
  get eigen_eigen() { return t('Alleen eigen facturen zien en sturen') },
  get eigen_inkooporder() { return t('Eigen facturen en facturen met inkooporder zien') },
}

export type Notificatie = 'nooit' | 'dagelijks' | 'werkdagen'
export const NOTIFICATIE_LABEL: Record<Notificatie, string> = { get nooit() { return t('Nooit') }, get dagelijks() { return t('Dagelijks') }, get werkdagen() { return t('Werkdagen') } }

export type GebruikersRol = 'standaard' | 'beheerder' | 'valideren' | 'workflowbeheerder'
export const GEBRUIKERSROL_LABEL: Record<GebruikersRol, string> = {
  get standaard() { return t('Standaard gebruiker') },
  get beheerder() { return t('Beheerder') },
  get valideren() { return t('Valideren') },
  get workflowbeheerder() { return t('Workflowbeheerder') },
}

/** Gebruiker of groep (tabel facturen.route_ontvangers): naar wie je een factuur kunt opsturen en wat diegene mag. */
export interface RouteOntvanger {
  /** afkorting, bv. CvdT of Dir */
  code: string
  naam: string
  soort: 'persoon' | 'groep'
  /** gekoppeld inlogaccount; leeg tot de gebruiker voor het eerst inlogt */
  user_id: string | null
  actief: boolean
  volgorde: number
  voornaam: string | null
  achternaam: string | null
  email: string | null
  taal: string
  kiesbaar: boolean
  notificatie: Notificatie
  mag_aanpassen: boolean
  mag_verwijderen: boolean
  vertrouwelijk: boolean
  mag_zonder_herkend_bedrijf: boolean
  bijlagen_verwijderen: 'geen' | 'eigen' | 'alle'
  zoekrechten: Zoekrechten
  /** null = alle bedragen */
  goedkeurlimiet: number | null
  rollen: GebruikersRol[]
}

export interface Groepslid {
  groep_code: string
  lid_code: string
}

export interface Bedrijfsrecht {
  ontvanger_code: string
  bc_bedrijf: string
  controleren: boolean
  boeken: boolean
  goedkeuren: boolean
  valideren: boolean
}

export interface Betalingsconditie {
  bc_bedrijf: string
  code: string
  omschrijving: string | null
  vervaldatum_berekening: string | null
}

export interface Betalingswijze {
  bc_bedrijf: string
  code: string
  omschrijving: string | null
}

export interface Btwregel {
  id: string
  factuur_id: string
  regelnr: number
  btw_pct: number | null
  bedrag_excl: number
  btw_bedrag: number
  /** alleen in de app: nog niet opgeslagen */
  nieuw?: boolean
}

/** Regel van het concept in BC (momentopname in facturen.bc_regels, door n8n bijgewerkt). Alleen lezen. */
export interface BcRegel {
  id: string
  factuur_id: string
  volgorde: number
  /** BC lineType: Comment, Account, Item, Charge, Resource, Fixed Asset, ... */
  regeltype: string | null
  nummer: string | null
  omschrijving: string | null
  aantal: number | null
  prijs: number | null
  korting_pct: number | null
  bedrag_excl: number | null
  btw_pct: number | null
  btw_code: string | null
  bijgewerkt_op: string
}

export interface Document {
  id: string
  mail_id: string | null
  bestandsnaam: string | null
  type: string | null
  storage_pad: string | null
  /** Document waaruit dit deel is geknipt (Splitsen) en de gebruikte pagina's, bv. '1-2'. */
  gesplitst_van?: string | null
  paginas?: string | null
}

/** Code uit BC voor een regeltype anders dan grootboek (tabel facturen.bc_codes). */
export interface BcCode {
  bc_bedrijf: string
  soort: Regeltype
  code: string
  omschrijving: string | null
  geblokkeerd: boolean
}

export interface Grootboekrekening {
  bc_bedrijf: string
  nr: string
  naam: string | null
  categorie: string | null
  type: string | null
  direct_posting: boolean
  geblokkeerd: boolean
}

export type CodeerModus = 'uit' | 'voorstellen' | 'automatisch'

export interface Codeerregel {
  bc_bedrijf: string
  bc_crediteur_nr: string
  grootboekrekening: string | null
  modus: CodeerModus
  goedgekeurd_op: string
}

/** Rij uit de view facturen.codering_aanbevelingen. */
export interface Aanbeveling {
  bc_bedrijf: string
  bc_crediteur_nr: string
  crediteur_naam: string | null
  aanbevolen: string
  rekening_naam: string | null
  geldig: boolean
  aantal_top: number
  totaal: number
  aandeel: number
  aantal_rekeningen: number
  laatst_gebruikt: string | null
  zekerheid: 'zeker' | 'twijfel' | 'weinig' | 'negeren'
  ingesteld_modus: CodeerModus | null
  ingesteld_rekening: string | null
  goedgekeurd_op: string | null
  overgenomen: number
  gecorrigeerd: number
}
