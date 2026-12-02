import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { formatBedrag, leesBedrag } from './format'
import { t } from './taal'

export type Niveau = 'fout' | 'let_op'
export interface Melding {
  niveau: Niveau
  tekst: string
}

/** Eén rij in het formulier: label links, invoer rechts, rood/oranje bij een melding (zoals Blue10). */
export function Veld({
  label,
  melding,
  children,
  extra,
}: {
  label: string
  melding?: Melding | null
  children: ReactNode
  extra?: ReactNode
}) {
  return (
    <div className={`veld ${melding ? `veld-${melding.niveau}` : ''}`}>
      <span className="veld-label">{label}</span>
      <div className="veld-invoer">
        <div className="veld-regel">
          {children}
          {melding && (
            <span className="veld-teken" title={melding.tekst} aria-hidden>
              !
            </span>
          )}
          {extra}
        </div>
        {melding && <div className="veld-melding">{melding.tekst}</div>}
      </div>
    </div>
  )
}

/** Bedragveld met Nederlandse notatie; toont geformatteerd zolang het niet in focus is. */
export function BedragInvoer({
  waarde,
  onChange,
  disabled,
  label,
  className,
}: {
  waarde: number | null
  onChange: (n: number | null) => void
  disabled?: boolean
  label: string
  className?: string
}) {
  const [focus, setFocus] = useState(false)
  const [tekst, setTekst] = useState(formatBedrag(waarde))

  useEffect(() => {
    if (!focus) setTekst(formatBedrag(waarde))
  }, [waarde, focus])

  return (
    <input
      className={`getal ${className ?? ''}`}
      inputMode="decimal"
      aria-label={label}
      disabled={disabled}
      value={tekst}
      onFocus={() => setFocus(true)}
      onChange={(e) => setTekst(e.target.value)}
      onBlur={() => {
        setFocus(false)
        const n = leesBedrag(tekst)
        onChange(n)
        setTekst(formatBedrag(n))
      }}
    />
  )
}

export interface Optie {
  waarde: string
  label: string
  sub?: string
}

/** Doorzoekbare keuzelijst (combobox), voor bv. ruim 700 crediteuren. */
export function Zoeklijst({
  opties,
  waarde,
  onChange,
  disabled,
  placeholder,
  label,
  vrijeInvoer,
}: {
  opties: Optie[]
  waarde: string | null
  onChange: (waarde: string | null) => void
  disabled?: boolean
  placeholder?: string
  label: string
  /** Staat toe een waarde te typen die niet in de lijst staat (bv. een nieuwe code die nog niet is gesynchroniseerd). */
  vrijeInvoer?: boolean
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [zoek, setZoek] = useState('')
  const [actief, setActief] = useState(0)
  const lijstRef = useRef<HTMLUListElement>(null)

  const gekozen = opties.find((o) => o.waarde === waarde)

  const gefilterd = useMemo(() => {
    const z = zoek.trim().toLowerCase()
    const lijst = z
      ? opties.filter((o) => o.label.toLowerCase().includes(z) || (o.sub ?? '').toLowerCase().includes(z))
      : opties
    // wat met de zoekterm begint (bv. rekeningnummer 44…) komt bovenaan
    if (z) {
      const begint = (o: Optie) => (o.label.toLowerCase().startsWith(z) ? 0 : 1)
      return [...lijst].sort((a, b) => begint(a) - begint(b)).slice(0, 80)
    }
    return lijst.slice(0, 80)
  }, [opties, zoek])

  const getypt = zoek.trim()
  const vrij = !!vrijeInvoer && getypt !== '' && !opties.some((o) => o.waarde.toLowerCase() === getypt.toLowerCase())

  useEffect(() => {
    lijstRef.current?.children[actief]?.scrollIntoView({ block: 'nearest' })
  }, [actief])

  function kies(o: Optie | undefined) {
    if (!o) return
    onChange(o.waarde)
    setOpen(false)
    setZoek('')
  }

  return (
    <div className="zoeklijst">
      <input
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={`${id}-lijst`}
        aria-autocomplete="list"
        disabled={disabled}
        placeholder={gekozen ? undefined : placeholder}
        value={open ? zoek : gekozen?.label ?? ''}
        onFocus={() => {
          setOpen(true)
          setActief(0)
        }}
        onBlur={() =>
          setTimeout(() => {
            // Getypte code zonder treffer in de lijst: overnemen als vrije invoer.
            if (vrij && gefilterd.length === 0) kies({ waarde: getypt, label: getypt })
            setOpen(false)
          }, 150)
        }
        onChange={(e) => {
          setZoek(e.target.value)
          setActief(0)
          setOpen(true)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setActief((a) => Math.min(a + 1, gefilterd.length - 1))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setActief((a) => Math.max(a - 1, 0))
          } else if (e.key === 'Enter') {
            e.preventDefault()
            kies(gefilterd[actief] ?? (vrij ? { waarde: getypt, label: getypt } : undefined))
          } else if (e.key === 'Escape') {
            setOpen(false)
            setZoek('')
          }
        }}
      />
      <span className="zoeklijst-pijl" aria-hidden>▾</span>
      {open && !disabled && (
        <ul id={`${id}-lijst`} role="listbox" ref={lijstRef} className="zoeklijst-lijst">
          {gefilterd.length === 0 && !vrij && <li className="stil">{t('Geen resultaten')}</li>}
          {gefilterd.map((o, i) => (
            <li
              key={o.waarde}
              role="option"
              aria-selected={i === actief}
              className={i === actief ? 'actief' : ''}
              onMouseDown={(e) => {
                e.preventDefault()
                kies(o)
              }}
              onMouseEnter={() => setActief(i)}
            >
              <span>{o.label}</span>
              {o.sub && <span className="stil"> · {o.sub}</span>}
            </li>
          ))}
          {vrij && (
            <li
              role="option"
              aria-selected={gefilterd.length === 0}
              className={gefilterd.length === 0 ? 'actief' : ''}
              onMouseDown={(e) => {
                e.preventDefault()
                kies({ waarde: getypt, label: getypt })
              }}
            >
              <span>{t('Gebruik “')}{getypt}”</span>
              <span className="stil"> {t('· staat (nog) niet in de lijst uit BC')}</span>
            </li>
          )}
        </ul>
      )}
    </div>
  )
}
