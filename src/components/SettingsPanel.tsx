import { useCallback, useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { useI18n } from '../lib/i18n'

export interface KeyEntry {
  id: string
  label: string
  masked: string
  source: 'env' | 'saved'
  active: boolean
  model?: string
  baseURL?: string
  format?: 'anthropic' | 'openai'
}

export interface ApiConfig {
  model: string
  baseURL: string
  format: 'anthropic' | 'openai'
  keySet: boolean
  keySource: string
  activeKeyId?: string
  keys?: KeyEntry[]
  presets: { label: string; baseURL: string; model: string; format: 'anthropic' | 'openai' }[]
}

/** Settings dialog: shows the active model and gateway, and lets them change. */
export default function SettingsPanel({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const [cfg, setCfg] = useState<ApiConfig | null>(null)
  const [model, setModel] = useState('')
  const [baseURL, setBaseURL] = useState('')
  const [format, setFormat] = useState<'anthropic' | 'openai'>('anthropic')
  const [apiKey, setApiKey] = useState('')
  const [addingKey, setAddingKey] = useState(false)
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null)
  const [newKeyLabel, setNewKeyLabel] = useState('')
  const [newKeyValue, setNewKeyValue] = useState('')
  const [newKeyModel, setNewKeyModel] = useState('')
  const [newKeyBaseURL, setNewKeyBaseURL] = useState('')
  const [newKeyFormat, setNewKeyFormat] = useState<'anthropic' | 'openai'>('openai')
  const [status, setStatus] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  const backdropDown = useRef(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch('./api/config')
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = (await res.json()) as ApiConfig
      setCfg(data)
      setModel(data.model)
      setBaseURL(data.baseURL)
      setFormat(data.format)
    } catch (e) {
      setStatus(String((e as Error).message || e))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const postConfig = async (payload: Record<string, unknown>) => {
    setBusy(true)
    setStatus(undefined)
    try {
      const res = await fetch('./api/config', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      setStatus(t('settings.saved'))
      await load()
      return true
    } catch (e) {
      setStatus(String((e as Error).message || e))
      return false
    } finally {
      setBusy(false)
    }
  }

  const save = async () => {
    if (await postConfig({ model, baseURL, format, ...(apiKey ? { apiKey } : {}) })) {
      setApiKey('')
    }
  }

  const switchKey = (keyId: string) => void postConfig({ keyId })
  const deleteKey = (keyId: string) => void postConfig({ deleteKeyId: keyId })
  const saveKeyForm = async () => {
    if (!editingKeyId && !newKeyValue.trim()) return
    const payload = editingKeyId
      ? {
          editKey: {
            id: editingKeyId,
            label: newKeyLabel.trim(),
            ...(newKeyValue.trim() ? { apiKey: newKeyValue.trim() } : {}),
            model: newKeyModel.trim(),
            baseURL: newKeyBaseURL.trim(),
            format: newKeyFormat,
          },
        }
      : {
          addKey: {
            label: newKeyLabel.trim(),
            apiKey: newKeyValue.trim(),
            model: newKeyModel.trim(),
            baseURL: newKeyBaseURL.trim(),
            format: newKeyFormat,
          },
        }
    if (await postConfig(payload)) {
      setNewKeyLabel('')
      setNewKeyValue('')
      setEditingKeyId(null)
      setAddingKey(false)
    }
  }

  const startEditKey = (k: KeyEntry) => {
    setEditingKeyId(k.id)
    setNewKeyLabel(k.label)
    setNewKeyValue('')
    setNewKeyModel(k.model || model)
    setNewKeyBaseURL(k.baseURL || baseURL)
    setNewKeyFormat(k.format || format)
    setAddingKey(true)
  }

  const test = async () => {
    setBusy(true)
    setStatus(t('settings.testing'))
    try {
      const res = await fetch('./api/test', { method: 'POST' })
      const data = await res.json()
      setStatus(data.ok ? `${t('settings.testOk')}: ${data.sample}` : `${t('settings.testFail')}: ${data.error}`)
    } catch (e) {
      setStatus(String((e as Error).message || e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="settings-backdrop"
      onMouseDown={(e) => {
        backdropDown.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        if (backdropDown.current && e.target === e.currentTarget) onClose()
        backdropDown.current = false
      }}
    >
      <div className="settings-panel">
        <header className="settings-head">
          <h2>{t('settings.title')}</h2>
          <button className="icon-button" onClick={onClose} aria-label={t('settings.close')}>
            <X size={16} />
          </button>
        </header>

        <div className="settings-row">
          <span className="settings-label">{t('settings.current')}</span>
          <code>
            {cfg ? `${cfg.model} · ${cfg.format} · ${cfg.baseURL}` : '…'}
          </code>
        </div>
        <div className="settings-row">
          <span className="settings-label">{t('settings.key')}</span>
          <span>
            {cfg ? (cfg.keySet ? `✓ ${cfg.keySource}` : t('settings.noKey')) : '…'}
          </span>
        </div>

        {cfg && (
          <div className="settings-row">
            <span className="settings-label">{t('settings.keys')}</span>
            <div className="settings-keys">
              {(cfg.keys ?? []).map((k) => (
                <span key={k.id} className={`settings-key-chip${k.active ? ' active' : ''}`}>
                  <button
                    type="button"
                    className="settings-key-pick"
                    disabled={busy}
                    onClick={() => switchKey(k.id)}
                    title={k.masked}
                  >
                    {k.active ? `✓ ${k.label}` : k.label} <span className="settings-key-mask">({k.masked})</span>
                  </button>
                  {k.source === 'saved' && (
                    <>
                      <button
                        type="button"
                        className="settings-key-del"
                        disabled={busy}
                        onClick={() => startEditKey(k)}
                        aria-label={t('settings.editKey')}
                        title={t('settings.editKey')}
                      >
                        ✎
                      </button>
                      <button
                        type="button"
                        className="settings-key-del"
                        disabled={busy}
                        onClick={() => deleteKey(k.id)}
                        aria-label={t('settings.deleteKey')}
                        title={t('settings.deleteKey')}
                      >
                        ×
                      </button>
                    </>
                  )}
                </span>
              ))}
              <button
                type="button"
                className="link-button"
                disabled={busy}
                onClick={() => {
                  if (addingKey && !editingKeyId) {
                    setAddingKey(false)
                  } else {
                    setEditingKeyId(null)
                    setNewKeyLabel('')
                    setNewKeyValue('')
                    setNewKeyModel(model)
                    setNewKeyBaseURL(baseURL)
                    setNewKeyFormat(format)
                    setAddingKey(true)
                  }
                }}
              >
                {t('settings.addKeyBtn')}
              </button>
            </div>
          </div>
        )}

        {addingKey && (
          <div className="settings-add-key">
            <input
              value={newKeyLabel}
              placeholder={t('settings.keyLabelPlaceholder')}
              onChange={(e) => setNewKeyLabel(e.target.value)}
            />
            <input
              type="password"
              autoComplete="new-password"
              value={newKeyValue}
              placeholder={editingKeyId ? t('settings.editKeyPlaceholder') : t('settings.keyValuePlaceholder')}
              onChange={(e) => setNewKeyValue(e.target.value)}
            />
            <input
              value={newKeyModel}
              placeholder={t('settings.model')}
              onChange={(e) => setNewKeyModel(e.target.value)}
              spellCheck={false}
            />
            <input
              value={newKeyBaseURL}
              placeholder={t('settings.baseURL')}
              onChange={(e) => setNewKeyBaseURL(e.target.value)}
              spellCheck={false}
              autoComplete="off"
            />
            <select value={newKeyFormat} onChange={(e) => setNewKeyFormat(e.target.value as 'anthropic' | 'openai')}>
              <option value="anthropic">anthropic</option>
              <option value="openai">openai</option>
            </select>
            <div className="settings-add-key-actions">
              <button
                type="button"
                className="topbar-action"
                onClick={() => {
                  setAddingKey(false)
                  setEditingKeyId(null)
                }}
                disabled={busy}
              >
                {t('settings.cancel')}
              </button>
              <button
                type="button"
                className="topbar-action primary"
                onClick={saveKeyForm}
                disabled={busy || (!editingKeyId && !newKeyValue.trim())}
              >
                {t('settings.saveKey')}
              </button>
            </div>
          </div>
        )}

        {cfg && (
          <div className="settings-row">
            <span className="settings-label">{t('settings.preset')}</span>
            <div className="settings-presets">
              {cfg.presets.map((p) => (
                <button
                  key={p.label}
                  className="link-button"
                  onClick={() => {
                    setModel(p.model)
                    setBaseURL(p.baseURL)
                    setFormat(p.format)
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <label className="settings-field">
          <span>{t('settings.model')}</span>
          <input value={model} onChange={(e) => setModel(e.target.value)} spellCheck={false} />
        </label>
        <label className="settings-field">
          <span>{t('settings.baseURL')}</span>
          <input value={baseURL} onChange={(e) => setBaseURL(e.target.value)} spellCheck={false} autoComplete="off" />
        </label>
        <label className="settings-field">
          <span>{t('settings.format')}</span>
          <select value={format} onChange={(e) => setFormat(e.target.value as 'anthropic' | 'openai')}>
            <option value="anthropic">anthropic</option>
            <option value="openai">openai</option>
          </select>
        </label>
        <label className="settings-field">
          <span>{t('settings.apiKey')}</span>
          <input
            type="password"
            autoComplete="new-password"
            value={apiKey}
            placeholder={t('settings.keyPlaceholder')}
            onChange={(e) => setApiKey(e.target.value)}
          />
        </label>

        {status && <p className="settings-status">{status}</p>}

        <footer className="settings-actions">
          <button className="topbar-action" onClick={test} disabled={busy}>
            {t('settings.test')}
          </button>
          <button className="topbar-action primary" onClick={save} disabled={busy}>
            {t('settings.save')}
          </button>
        </footer>
        <p className="settings-note">{t('settings.note')}</p>
      </div>
    </div>
  )
}
