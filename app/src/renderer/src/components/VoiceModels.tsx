import { useCallback, useEffect, useState } from 'react'
import { AudioLines } from 'lucide-react'
import { VOICE_MODELS, type VoiceModelState } from '../../../shared/voiceModels'
import { autonym } from '../../../shared/spoken'
import { t } from '../../../shared/i18n'

/** Settings: the speech models that can be downloaded for Hindi and Marathi */
export function VoiceModels() {
  const [states, setStates] = useState<VoiceModelState[]>([])
  const reload = useCallback(() => { void window.yogurt.voiceModels.list().then(setStates) }, [])
  useEffect(() => { reload(); return window.yogurt.voiceModels.onChange(reload) }, [reload])
  const api = window.yogurt.voiceModels

  return (
    <>
      <h2 className="settings-section-heading">{t('Voice models')}</h2>
      <p className="settings-description">{t('Extra models for Hindi and Marathi. Each downloads once, then runs on this computer.')}</p>
      <ul data-testid="settings-voice-models" className="settings-group">
        <li className="settings-row">
          <span className="settings-permission-icon"><AudioLines size={17} strokeWidth={1.75} aria-hidden="true" /></span>
          <div className="settings-row-copy">
            <p className="settings-label">Whisper large-v3-turbo</p>
            <p className="settings-description">{t('Standard model, for every other language')}</p>
          </div>
        </li>
        {VOICE_MODELS.map((m) => {
          const s = states.find((x) => x.id === m.id)
          const busy = s?.progress !== undefined
          return (
            <li key={m.id} data-testid="voice-model" data-model={m.id} className="settings-row">
              <span className="settings-permission-icon"><AudioLines size={17} strokeWidth={1.75} aria-hidden="true" /></span>
              <div className="settings-row-copy">
                <p className="settings-label">{m.codes.map(autonym).join(' + ')}</p>
                <p className="settings-description">
                  {`${m.sizeGB} GB`}
                  {busy && ` · ${t('Downloading {percent}', { percent: `${Math.floor((s.progress ?? 0) * 100)}%` })}`}
                  {s?.installed && ` · ${t('Installed')}`}
                  {s?.failed && ` · ${t('Download failed. Try again.')}`}
                </p>
              </div>
              <button type="button" data-testid="voice-model-action" disabled={!s}
                onClick={() => void (busy ? api.cancel(m.id) : s?.installed ? api.remove(m.id) : api.download(m.id))}
                className={`workspace-button settings-action${!busy && !s?.installed ? ' primary' : ''}`}>
                <span>{busy ? t('Cancel') : s?.installed ? t('Remove') : t('Download')}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </>
  )
}
