import { t } from '../lib/taal'

/** Plaatsvervanger: hier komen later de autoroutes (acties die automatisch op facturen worden uitgevoerd). */
export default function Autoroutes() {
  return (
    <div className="instellingen">
      <h2>{t('Autoroutes')}</h2>
      <p className="stil">
        {t('Autoroutes: acties die automatisch op facturen worden uitgevoerd. Deze pagina is nog niet gebouwd.')}
      </p>
    </div>
  )
}
