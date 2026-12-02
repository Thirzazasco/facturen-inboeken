import { t } from './taal'

/**
 * Klein knopje naast een veld: zet de tekst die in de PDF is geselecteerd in dit veld.
 * Shift-klik voegt de selectie toe aan wat er al staat. De muisklik haalt de selectie in de PDF niet weg.
 */
export function SelectieKnop({
  selectie,
  disabled,
  onKies,
  voorbeeld,
  label,
}: {
  selectie: string
  disabled?: boolean
  onKies: (tekst: string, toevoegen: boolean) => void
  /** wat er in het veld komt als dat anders is dan de selectie zelf (bv. de omgezette datum of het bedrag) */
  voorbeeld?: string
  label: string
}) {
  if (!selectie || disabled) return null
  const wat = voorbeeld ?? selectie
  return (
    <button
      type="button"
      className="selectieknop"
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => onKies(selectie, e.shiftKey)}
      title={t('Selectie uit de PDF overnemen: “{tekst}” (shift-klik: toevoegen)', { tekst: wat })}
      aria-label={t('Selectie overnemen in {veld}', { veld: label })}
    >
      ←
    </button>
  )
}
