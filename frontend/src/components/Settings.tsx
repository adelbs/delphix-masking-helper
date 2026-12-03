import { useState, useEffect, useRef } from 'react'
import {
  PanelLeftOpen, Save, Plus, Upload, Pencil, Trash2, X, Check, RefreshCw, CheckCircle2,
  AlertTriangle, CloudUpload, Lock, Loader2, FileDown, Download, RotateCcw, Layers, ChevronDown, Search, Globe2, PackageOpen, CloudDownload, Eraser,
} from 'lucide-react'
import { toast } from 'sonner'
import { api, type DelphixTarget } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n'
import { useVersion } from '@/lib/version'
import { refreshAfterImport } from '@/lib/engine-sync'
import { ImportProgressBar } from '@/components/ImportProgressBar'
import { startSync, useSyncJob } from '@/lib/sync-job'
import { PRESET_REGIONS } from '@/types'
import type { AiStatus, Locale, PresetConflict, PresetLeftover, PresetPack, PresetRegion, ProfileSetPreset, ServerFile } from '@/types'

interface Props {
  filesDir: string
  onSave: (filesDir: string) => void
  onToggleSidebar: () => void
  initialTab?: 'profileSets'
}

type Tab = 'general' | 'ai' | 'delphix' | 'profileSets' | 'files'

export function Settings({ filesDir, onSave, onToggleSidebar, initialTab }: Props) {
  const { t } = useT()
  const [tab, setTab] = useState<Tab>(initialTab ?? 'general')

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-3 px-5 py-3.5 border-b border-slate-200 bg-white shrink-0">
        <button onClick={onToggleSidebar} className="text-slate-400 hover:text-slate-600 transition-colors md:hidden">
          <PanelLeftOpen size={18} />
        </button>
        <h2 className="text-sm font-semibold text-slate-800">{t('settings.title')}</h2>
      </div>

      <div className="flex gap-1 px-5 pt-4 shrink-0 border-b border-slate-200 bg-white overflow-x-auto">
        {(['general', 'ai', 'delphix', 'profileSets', 'files'] as Tab[]).map(id => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={cn(
              'px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap shrink-0',
              tab === id
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-slate-500 hover:text-slate-700'
            )}
          >
            {t(`settings.tab.${id}`)}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-auto p-5">
        {tab === 'general' && (
          <GeneralTab filesDir={filesDir} onSave={onSave} />
        )}
        {tab === 'ai' && (
          <AiTab />
        )}
        {tab === 'delphix' && (
          <DelphixTab />
        )}
        {tab === 'profileSets' && (
          <PresetsTab />
        )}
        {tab === 'files' && (
          <FilesTab />
        )}
      </div>
    </div>
  )
}

function GeneralTab({ filesDir, onSave }: Omit<Props, 'onToggleSidebar' | 'initialTab'>) {
  const { t } = useT()
  const [localDir, setLocalDir] = useState(filesDir)
  const [saving, setSaving] = useState(false)

  const save = async () => {
    setSaving(true)
    try {
      await api.updateConfig({ filesDir: localDir })
      onSave(localDir)
      toast.success(t('settings.saved'))
    } catch {
      toast.error(t('settings.saveError'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="max-w-lg space-y-5">
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 space-y-4">
        <div>
          <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">
            {t('settings.filesDir')}
          </label>
          <input
            type="text"
            value={localDir}
            onChange={e => setLocalDir(e.target.value)}
            placeholder={t('settings.filesDirPlaceholder')}
            className={fieldCls}
          />
          <p className="text-xs text-slate-400 mt-1">{t('settings.filesDirHint')}</p>
        </div>
        <button
          onClick={save}
          disabled={saving}
          className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm font-semibold rounded-lg hover:bg-blue-700 disabled:opacity-60 transition-colors"
        >
          <Save size={14} />
          {saving ? t('settings.saving') : t('settings.save')}
        </button>
      </div>

      <AboutCard />
    </div>
  )
}

/**
 * What build this is, and how to move to a newer one.
 *
 * There is no "check for updates" button on purpose: the tool makes no network call the user
 * did not ask for, which is the same promise the local-model default makes. The update command
 * is spelled out instead — running it is the check.
 */
function AboutCard() {
  const { t } = useT()
  const version = useVersion()
  if (!version?.display) return null

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 space-y-3">
      <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
        {t('settings.about')}
      </h3>

      <dl className="space-y-1.5 text-sm">
        <div className="flex items-baseline gap-3">
          <dt className="text-slate-500 w-20 shrink-0">{t('settings.version')}</dt>
          <dd className="font-mono text-slate-800 break-all">{version.display}</dd>
        </div>
        {version.commit && (
          <div className="flex items-baseline gap-3">
            <dt className="text-slate-500 w-20 shrink-0">{t('settings.commit')}</dt>
            <dd className="font-mono text-slate-800">{version.commit}</dd>
          </div>
        )}
      </dl>

      {version.channel !== 'release' && (
        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          {version.channel === 'dev' ? t('settings.versionDev') : t('settings.versionUnknown')}
        </p>
      )}

      <div>
        <p className="text-xs text-slate-400 mb-1.5">{t('settings.updateHint')}</p>
        <code className="block text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-700">
          dlpx-helper update
        </code>
      </div>
    </div>
  )
}

const PROVIDERS = [
  { id: 'ollama', label: 'Ollama (local)', needsKey: false, hint: 'settings.ai.ollamaHint' },
  { id: 'anthropic', label: 'Claude / Anthropic', needsKey: true, hint: null },
  { id: 'gemini', label: 'Google Gemini', needsKey: true, hint: null },
  { id: 'openai', label: 'OpenAI', needsKey: true, hint: 'settings.ai.openaiHint' },
  { id: 'copilot', label: 'GitHub Models (Copilot)', needsKey: true, hint: 'settings.ai.copilotHint' },
] as const

type ProviderId = (typeof PROVIDERS)[number]['id']

function AiTab() {
  const { t } = useT()
  const [cfg, setCfg] = useState<Record<string, string | boolean>>({})
  const [status, setStatus] = useState<AiStatus | null>(null)
  // Starts true: the first status probe is already in flight when the tab mounts.
  const [checking, setChecking] = useState(true)
  const [saving, setSaving] = useState(false)

  const load = () => { api.getConfig().then(c => setCfg(c as unknown as Record<string, string | boolean>)).catch(() => {}) }
  const check = () => {
    setChecking(true)
    api.getAiStatus().then(setStatus).catch(() => setStatus(null)).finally(() => setChecking(false))
  }

  // Inlined rather than calling check(), which raises the flag that already starts true.
  useEffect(() => {
    load()
    api.getAiStatus().then(setStatus).catch(() => setStatus(null)).finally(() => setChecking(false))
  }, [])

  const provider = (cfg.aiProvider as ProviderId) || 'ollama'
  const meta = PROVIDERS.find(p => p.id === provider) ?? PROVIDERS[0]
  const get = (suffix: string) => String(cfg[`ai.${provider}.${suffix}`] ?? '')
  const set = (key: string, value: string) => setCfg(c => ({ ...c, [key]: value }))

  const save = async () => {
    setSaving(true)
    try {
      // Only the AI keys are sent; the other tabs own the rest of the config.
      const patch = Object.fromEntries(
        Object.entries(cfg).filter(([k]) => k === 'aiProvider' || (k.startsWith('ai.') && !k.endsWith('.set')))
      )
      const updated = await api.updateConfig(patch as never)
      setCfg(updated as unknown as Record<string, string | boolean>)
      toast.success(t('settings.saved'))
      check()
    } catch {
      toast.error(t('settings.saveError'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="max-w-lg space-y-5">
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 space-y-4">
        <div>
          <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">
            {t('settings.ai.provider')}
          </label>
          <select
            value={provider}
            onChange={e => set('aiProvider', e.target.value)}
            className={fieldCls}
          >
            {PROVIDERS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
          {meta.hint && <p className="text-xs text-slate-400 mt-1">{t(meta.hint)}</p>}
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">
            {t('settings.ai.model')}
          </label>
          <input
            type="text"
            value={get('model')}
            onChange={e => set(`ai.${provider}.model`, e.target.value)}
            className={fieldCls}
          />
          {provider === 'ollama' && status?.ok && status.models && status.models.length > 0 && (
            <p className="text-xs text-slate-400 mt-1">
              {t('settings.ai.installedModels', { models: status.models.join(', ') })}
            </p>
          )}
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">
            {t('settings.ai.baseUrl')}
          </label>
          <input
            type="text"
            value={get('baseUrl')}
            onChange={e => set(`ai.${provider}.baseUrl`, e.target.value)}
            className={fieldCls}
          />
        </div>

        {provider === 'ollama' && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">
                {t('settings.ai.numCtx')}
              </label>
              <input
                type="number"
                min={2048}
                step={1024}
                value={get('numCtx')}
                onChange={e => set(`ai.${provider}.numCtx`, e.target.value)}
                className={fieldCls}
              />
              <p className="text-xs text-slate-400 mt-1">{t('settings.ai.numCtxHint')}</p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">
                {t('settings.ai.keepAlive')}
              </label>
              <input
                type="text"
                value={get('keepAlive')}
                onChange={e => set(`ai.${provider}.keepAlive`, e.target.value)}
                className={fieldCls}
              />
              <p className="text-xs text-slate-400 mt-1">{t('settings.ai.keepAliveHint')}</p>
            </div>
          </div>
        )}

        {meta.needsKey && (
          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">
              {t('settings.ai.apiKey')}
            </label>
            <input
              type="password"
              value={get('apiKey')}
              onChange={e => set(`ai.${provider}.apiKey`, e.target.value)}
              disabled={Boolean(cfg[`ai.${provider}.apiKey.fromEnv`])}
              className={cn(fieldCls, cfg[`ai.${provider}.apiKey.fromEnv`] && 'opacity-60')}
            />
            <p className="text-xs text-slate-400 mt-1">
              {cfg[`ai.${provider}.apiKey.fromEnv`]
                ? t('settings.secretFromEnv', { name: String(cfg[`ai.${provider}.apiKey.fromEnv`]) })
                : cfg[`ai.${provider}.apiKey.set`] ? t('settings.ai.apiKeySet') : t('settings.ai.apiKeyHint')}
            </p>
          </div>
        )}

        <button
          onClick={save}
          disabled={saving}
          className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm font-semibold rounded-lg hover:bg-blue-700 disabled:opacity-60 transition-colors"
        >
          <Save size={14} />
          {saving ? t('settings.saving') : t('settings.save')}
        </button>
      </div>

      <div className={cn(
        'rounded-xl border p-4 flex items-start gap-2.5 text-sm',
        status?.ok ? 'border-green-200 bg-green-50' : 'border-amber-200 bg-amber-50'
      )}>
        {status?.ok
          ? <CheckCircle2 size={16} className="text-green-600 shrink-0 mt-0.5" />
          : <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" />}
        <div className="flex-1 min-w-0">
          <p className={cn('font-medium', status?.ok ? 'text-green-800' : 'text-amber-800')}>
            {status?.ok ? t('settings.ai.statusOk') : t('settings.ai.statusDown')}
          </p>
          {status && !status.ok && status.error && (
            <p className="text-xs text-amber-700 mt-0.5 wrap-break-word">{status.error}</p>
          )}
        </div>
        <button
          onClick={check}
          disabled={checking}
          className="flex items-center gap-1 shrink-0 text-xs font-medium text-slate-600 hover:text-slate-800 transition-colors"
        >
          <RefreshCw size={12} className={cn(checking && 'animate-spin')} /> {t('settings.ai.recheck')}
        </button>
      </div>
    </div>
  )
}

/** SQLite's datetime('now') is UTC without a zone marker. */
const formatLoadedAt = (value: string, locale: Locale) =>
  new Date(`${value.replace(' ', 'T')}Z`).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })

/**
 * A preset's version date is a plain day: read it as UTC so it is not shown as the day before. A
 * value that does not parse is shown as it came, rather than as "Invalid Date".
 */
/** Bytes as megabytes, one decimal, in the reader's number format. */
const megabytes = (bytes: number, locale: Locale) =>
  `${(bytes / 1e6).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`

const formatVersionDate = (value: string | null, locale: Locale) => {
  if (!value) return '—'
  const day = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(day.getTime()) ? day.toLocaleDateString(locale, { dateStyle: 'medium', timeZone: 'UTC' }) : value
}

/**
 * Profile sets shipped with the tool.
 *
 * Loading one writes the set and everything it leans on, as one of two packs: essential, the
 * minimum for its law, or extended, all of it. Loading it again is a reset, not a copy: the server
 * finds the same rows and puts them back the way they ship, removing what the chosen pack does not
 * carry. What stands in the way — something of the user's under a name the preset uses — comes back
 * as conflicts to confirm. Unloading removes what it brought.
 */
/**
 * What a policy left on Delphix: objects sent from here that a version, a pack change or an unload
 * took away here. Ticked by default unless something on Delphix still uses them; deletes only on demand.
 */
function PresetCleanup({ preset, name, onClose }: { preset: ProfileSetPreset; name: string; onClose: () => void }) {
  const { t } = useT()
  const [plan, setPlan] = useState<{ items: PresetLeftover[]; jobsChecked: boolean } | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [deleting, setDeleting] = useState(false)
  const [results, setResults] = useState<Map<string, string | null> | null>(null)
  const keyOf = (item: Pick<PresetLeftover, 'kind' | 'ref'>) => `${item.kind}:${item.ref}`

  useEffect(() => {
    api.getPresetLeftovers(preset.id)
      .then(out => {
        setPlan(out)
        setPicked(new Set(out.items.filter(i => i.usedBy.length === 0).map(keyOf)))
      })
      .catch(e => setFailed((e as Error).message))
  }, [preset.id])

  const toggle = (key: string) => setPicked(prev => {
    const next = new Set(prev)
    if (next.has(key)) next.delete(key); else next.add(key)
    return next
  })

  // Gone, by this dialog: what used to hold something else back no longer does.
  const deleted = new Set([...(results ?? new Map())].filter(([, error]) => error === null).map(([key]) => key))
  const byKey = new Map((plan?.items ?? []).map(i => [keyOf(i), i]))
  // What still holds an item back: another leftover that uses it and is not going with it.
  const holders = (key: string, seen = new Set<string>()): string[] => {
    const item = byKey.get(key)
    if (!item || seen.has(key)) return []
    seen.add(key)
    return item.heldBy.filter(h => !deleted.has(h) && !(picked.has(h) && holders(h, new Set(seen)).length === 0))
  }
  const going = (item: PresetLeftover) => picked.has(keyOf(item)) && !deleted.has(keyOf(item)) && holders(keyOf(item)).length === 0

  const remove = async () => {
    if (!plan) return
    const items = plan.items.filter(going)
    if (!items.length || !confirm(t('presets.cleanupConfirm', { n: items.length }))) return
    setDeleting(true)
    try {
      const out = await api.deletePresetLeftovers(preset.id, items.map(i => ({ kind: i.kind, ref: i.ref })))
      setResults(prev => {
        const next = new Map(prev ?? [])
        // Skipped: what holds it back failed or stayed, and the list already says so.
        for (const r of out.results) {
          if (r.skipped) next.delete(keyOf(r)); else next.set(keyOf(r), r.deleted ? null : (r.error ?? ''))
        }
        return next
      })
      const gone = out.results.filter(r => r.deleted).length
      if (gone) toast.success(t('presets.cleanupDone', { n: gone }))
      setPicked(new Set())
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setDeleting(false)
    }
  }

  const kind = (k: PresetLeftover['usedBy'][number]['kind']) => t(`presets.kind.${k}`)
  const count = plan ? plan.items.filter(going).length : 0
  const nameOf = (key: string) => { const i = byKey.get(key); return i ? `${i.name} (${kind(i.kind)})` : key }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
         onMouseDown={e => { if (e.target === e.currentTarget && !deleting) onClose() }}>
      <div role="dialog" aria-modal="true" aria-labelledby="preset-cleanup-title"
           className="flex flex-col w-full max-w-2xl max-h-[88vh] bg-white rounded-xl shadow-2xl overflow-hidden">
        <div className="flex items-center gap-2 px-5 py-3 border-b border-slate-200">
          <Eraser size={16} className="text-slate-500" />
          <h2 id="preset-cleanup-title" className="flex-1 text-sm font-semibold text-slate-800">{t('presets.cleanupTitle', { name })}</h2>
          <button onClick={onClose} disabled={deleting} aria-label={t('presets.cleanupClose')}
                  className="p-1 text-slate-400 hover:text-slate-600 rounded disabled:opacity-50"><X size={16} /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3 text-sm">
          <p className="text-slate-600">{t('presets.cleanupIntro')}</p>
          {failed ? (
            <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{failed}</p>
          ) : plan === null ? (
            <p className="flex items-center gap-2 text-slate-400"><Loader2 size={14} className="animate-spin" /> {t('presets.cleanupLoading')}</p>
          ) : plan.items.length === 0 ? (
            <p className="text-slate-500 italic">{t('presets.cleanupNone')}</p>
          ) : (
            <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {plan.items.map(item => {
                const key = keyOf(item)
                const done = deleted.has(key)
                const error = results?.get(key)
                const held = done ? [] : holders(key)
                return (
                  <li key={key} className="px-3 py-2">
                    <label className={cn('flex items-start gap-2', done || held.length ? 'cursor-default' : 'cursor-pointer')}>
                      <input type="checkbox" className="mt-0.5" checked={picked.has(key) && !done && !held.length}
                             disabled={done || held.length > 0 || deleting} onChange={() => toggle(key)} />
                      <span className="flex-1 min-w-0">
                        <span className={cn('font-medium text-slate-800 break-all', done && 'line-through text-slate-400')}>{item.name}</span>
                        <span className="ml-2 text-xs text-slate-400">{kind(item.kind)}</span>
                        {item.usedBy.length > 0 && (
                          <span className="block text-xs text-amber-700 mt-0.5">
                            {t('presets.cleanupUsedBy', { names: item.usedBy.map(u => `${u.name} (${kind(u.kind)})`).join(', ') })}
                          </span>
                        )}
                        {held.length > 0 && (
                          <span className="block text-xs text-slate-500 mt-0.5">{t('presets.cleanupHeld', { names: held.map(nameOf).join(', ') })}</span>
                        )}
                        {!done && error != null && (
                          <span className="block text-xs text-red-700 mt-0.5">{t('presets.cleanupFailed')}: {error}</span>
                        )}
                      </span>
                      {done && <Check size={14} className="text-emerald-600 mt-0.5" />}
                    </label>
                  </li>
                )
              })}
            </ul>
          )}
          {plan && plan.items.length > 0 && (
            <div className="text-xs text-slate-500 space-y-1">
              <p>{t('presets.cleanupNotChecked')}</p>
              {!plan.jobsChecked && <p className="text-amber-700">{t('presets.cleanupJobsNotChecked')}</p>}
            </div>
          )}
        </div>
        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-slate-200 bg-slate-50">
          <button onClick={onClose} disabled={deleting}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg disabled:opacity-60">
            {t('presets.cleanupClose')}
          </button>
          {plan && plan.items.length > 0 && (
            <button onClick={remove} disabled={deleting || count === 0}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-60">
              {deleting ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
              {deleting ? t('presets.cleanupDeleting') : t('presets.cleanupDelete', { n: count })}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function PresetsTab() {
  const { t, locale } = useT()
  const [presets, setPresets] = useState<ProfileSetPreset[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<{ id: string; unloading: boolean } | null>(null)
  const [query, setQuery] = useState('')
  const [region, setRegion] = useState<PresetRegion | 'other' | 'all'>('all')
  const [onlyLoaded, setOnlyLoaded] = useState(false)
  const [importing, setImporting] = useState(false)
  const [cleaning, setCleaning] = useState<ProfileSetPreset | null>(null)
  const packageInput = useRef<HTMLInputElement>(null)

  /** A zip copied by hand, for a machine that cannot download from GitHub. */
  const importPackage = async (file: File) => {
    setImporting(true)
    try {
      const out = await api.importPresetPackage(file)
      const listed = presets?.find(p => p.id === out.id)
      toast.success(t('presets.imported', { name: listed ? text(listed.name) : out.id }))
      setPresets(await api.getPresets())
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setImporting(false)
      if (packageInput.current) packageInput.current.value = ''
    }
  }

  useEffect(() => {
    api.getPresets().then(setPresets).catch(() => { setFailed(true); setPresets([]) })
  }, [])

  const text = (byLocale: Partial<Record<Locale, string>>) => byLocale[locale] ?? byLocale.en ?? ''
  const packName = (pack: PresetPack) => t(`presets.pack.${pack}`)
  const announceKept = (kept: PresetConflict[]) => {
    if (!kept.length) return
    toast.info(t('presets.kept', { names: kept.map(c => `${c.name} (${t(`presets.kind.${c.kind}`)})`).join(', ') }))
  }
  const refresh = async () => {
    await refreshAfterImport()
    setPresets(await api.getPresets())
  }

  const run = async (preset: ProfileSetPreset, pack: PresetPack, overwrite: boolean): Promise<void> => {
    const name = text(preset.name)
    try {
      const out = await api.loadPreset(preset.id, pack, overwrite)
      const done = out.mode === 'reset' ? 'presets.resetDone' : out.mode === 'switched' ? 'presets.switched' : 'presets.loaded'
      toast.success(t(done, { name, pack: packName(out.pack) }))
      announceKept(out.kept)
      await refresh()
    } catch (e) {
      const err = e as Error & { code?: string; conflicts?: PresetConflict[] }
      if (err.code === 'preset-conflict' && err.conflicts) {
        const names = err.conflicts.map(c => `${c.name} (${t(`presets.kind.${c.kind}`)})`).join(', ')
        if (confirm(t('presets.conflictConfirm', { name, names }))) return run(preset, pack, true)
        return
      }
      toast.error(err.message)
    }
  }

  const load = async (preset: ProfileSetPreset, pack: PresetPack) => {
    const name = text(preset.name)
    if (preset.loaded) {
      const question = preset.loaded.pack === pack
        ? t('presets.resetConfirm', { name })
        : t('presets.switchConfirm', { name, pack: packName(pack) })
      if (!confirm(question)) return
    }
    setBusy({ id: preset.id, unloading: false })
    try { await run(preset, pack, false) } finally { setBusy(null) }
  }

  const unload = async (preset: ProfileSetPreset) => {
    const name = text(preset.name)
    if (!confirm(t('presets.unloadConfirm', { name }))) return
    setBusy({ id: preset.id, unloading: true })
    try {
      const out = await api.unloadPreset(preset.id)
      toast.success(t('presets.unloaded', { name, n: out.removed.length }))
      announceKept(out.kept)
      await refresh()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const renderPreset = (preset: ProfileSetPreset) => {
    const summary = text(preset.summary)
    const blocked = preset.problems.length > 0
    const working = busy?.id === preset.id
    return (
      <li key={preset.id} className="flex items-start gap-3 px-4 py-3.5">
        <CountryMark country={preset.country} />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-slate-800">{text(preset.name)}</p>
          {summary && <p className="text-xs text-slate-500 mt-0.5">{summary}</p>}
          <p className="text-xs text-slate-400 mt-1">
            {t('presets.counts', {
              version: preset.version ?? '—',
              date: formatVersionDate(preset.versionDate, locale),
              classifiers: preset.packs.extended.classifiers,
              domains: preset.packs.extended.domains,
              algorithms: preset.packs.extended.algorithms,
            })}
          </p>
          {preset.loaded && (
            <p className="flex items-center gap-1 text-xs text-emerald-700 mt-1">
              <CheckCircle2 size={12} />
              {t('presets.loadedAt', {
                pack: packName(preset.loaded.pack),
                date: formatLoadedAt(preset.loaded.loaded_at, locale),
              })}
            </p>
          )}
          {preset.loaded && preset.version !== null && preset.loaded.version !== preset.version && (
            <p className="text-xs text-amber-700 mt-1">{t('presets.newVersion', { version: preset.version, date: formatVersionDate(preset.versionDate, locale) })}</p>
          )}
          {(preset.download.state === 'remote' || preset.download.state === 'outdated') && (
            <p className="flex items-center gap-1 text-xs text-slate-400 mt-1">
              <CloudDownload size={12} />
              {t(preset.download.state === 'outdated' ? 'presets.downloadOutdated' : 'presets.downloadRemote', { size: megabytes(preset.download.size, locale) })}
            </p>
          )}
          {blocked && (
            <div className="mt-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              <p className="font-medium">{t('presets.invalid')}</p>
              <ul className="list-disc pl-4 mt-1 space-y-0.5">
                {preset.problems.map((problem, i) => <li key={i}>{problem}</li>)}
              </ul>
            </div>
          )}

        {/* Below the text rather than beside it: three buttons beside it left the text a sliver. */}
        <div className="flex flex-wrap items-center gap-2 mt-3">
          {preset.docs.length > 0 ? (
            <a
              href={api.presetDocUrl(preset.id, locale)}
              download
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors"
            >
              <FileDown size={13} /> {t('presets.doc')}
            </a>
          ) : (
            <span
              title={t('presets.noDoc')}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-300 border border-slate-100 rounded-lg cursor-not-allowed"
            >
              <FileDown size={13} /> {t('presets.doc')}
            </span>
          )}
          {blocked ? (
            <span
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-300 border border-slate-100 rounded-lg cursor-not-allowed"
            >
              <PackageOpen size={13} /> {t('presets.bundle')}
            </span>
          ) : (
            <a
              href={api.presetBundleUrl(preset.id)}
              download
              title={t('presets.bundleHint')}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors"
            >
              <PackageOpen size={13} /> {t('presets.bundle')}
            </a>
          )}
          <PackMenu
            preset={preset}
            disabled={blocked || busy !== null}
            onPick={pack => load(preset, pack)}
            className={cn(
              'flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors disabled:opacity-60',
              preset.loaded
                ? 'text-amber-700 bg-amber-50 border border-amber-200 hover:bg-amber-100'
                : 'text-white bg-blue-600 hover:bg-blue-700'
            )}
          >
            {working && !busy.unloading ? <Loader2 size={13} className="animate-spin" /> : preset.loaded ? <RotateCcw size={13} /> : <Download size={13} />}
            {working && !busy.unloading
              ? t(preset.download.state === 'remote' || preset.download.state === 'outdated' ? 'presets.downloading' : 'presets.working')
              : preset.loaded ? t('presets.reset') : t('presets.load')}
          </PackMenu>
          {preset.loaded && (
            <button
              onClick={() => unload(preset)}
              disabled={busy !== null}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-white hover:bg-red-50 border border-red-200 rounded-lg transition-colors disabled:opacity-60"
            >
              {working && busy.unloading ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
              {working && busy.unloading ? t('presets.unloading') : t('presets.unload')}
            </button>
          )}
          {preset.sentHere > 0 && (
            <button
              onClick={() => setCleaning(preset)}
              disabled={busy !== null}
              title={t('presets.cleanupHint', { n: preset.sentHere })}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors disabled:opacity-60"
            >
              <Eraser size={13} /> {t('presets.cleanup')}
            </button>
          )}
        </div>
        </div>
      </li>
    )
  }

  // Fifteen policies and counting: grouped by where the law applies, and narrowed by what is typed —
  // a country, a law, its number — and by whether it is loaded here.
  const fold = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const words = fold(query).split(/\s+/).filter(Boolean)
  const regionOf = (preset: ProfileSetPreset): PresetRegion | 'other' => preset.region ?? 'other'
  const matches = (preset: ProfileSetPreset) => {
    if (onlyLoaded && !preset.loaded) return false
    if (region !== 'all' && regionOf(preset) !== region) return false
    if (!words.length) return true
    const hay = fold([
      ...Object.values(preset.name), ...Object.values(preset.summary), preset.profileSet.name,
      preset.country ?? '', t(`presets.region.${regionOf(preset)}`), preset.id,
    ].join(' '))
    return words.every(w => hay.includes(w))
  }
  const regionOrder: Array<PresetRegion | 'other'> = [...PRESET_REGIONS, 'other']
  const present = regionOrder.filter(r => (presets ?? []).some(p => regionOf(p) === r))
  const shown = (presets ?? []).filter(matches)
  const groups = present
    .map(r => ({
      region: r,
      items: shown.filter(p => regionOf(p) === r)
        .sort((a, b) => text(a.name).localeCompare(text(b.name), locale)),
    }))
    .filter(g => g.items.length > 0)
  const filtering = words.length > 0 || region !== 'all' || onlyLoaded

  return (
    <div className="max-w-2xl space-y-4">
      {cleaning && (
        <PresetCleanup
          preset={cleaning}
          name={text(cleaning.name)}
          onClose={() => { setCleaning(null); void api.getPresets().then(setPresets).catch(() => {}) }}
        />
      )}
      <p className="text-sm text-slate-500">{t('presets.intro')}</p>
      <div className="flex items-start gap-3 text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
        <CloudDownload size={14} className="shrink-0 mt-0.5 text-slate-400" />
        <p className="flex-1">{t('presets.downloadIntro')}</p>
        <input ref={packageInput} type="file" accept=".zip,application/zip" className="hidden"
               onChange={e => { const f = e.target.files?.[0]; if (f) void importPackage(f) }} />
        <button type="button" onClick={() => packageInput.current?.click()} disabled={importing}
                title={t('presets.importHint')}
                className="shrink-0 flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-600 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg disabled:opacity-60">
          {importing ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />}
          {t('presets.import')}
        </button>
      </div>

      {presets !== null && !failed && presets.length > 0 && (
        <div className="space-y-2">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="search" value={query} onChange={e => setQuery(e.target.value)}
              placeholder={t('presets.filterPlaceholder')} aria-label={t('presets.filterPlaceholder')}
              className="w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('presets.filterRegion')}>
            {(['all', ...present] as Array<PresetRegion | 'other' | 'all'>).map(r => {
              const count = r === 'all' ? presets.length : presets.filter(p => regionOf(p) === r).length
              return (
                <button
                  key={r} type="button" onClick={() => setRegion(r)} aria-pressed={region === r}
                  className={cn(
                    'px-2.5 py-1 text-xs rounded-full border transition-colors',
                    region === r
                      ? 'bg-blue-600 border-blue-600 text-white'
                      : 'bg-white border-slate-200 text-slate-600 hover:border-blue-300'
                  )}
                >
                  {r === 'all' ? t('presets.filterAll') : t(`presets.region.${r}`)}
                  <span className={cn('ml-1.5', region === r ? 'text-blue-100' : 'text-slate-400')}>{count}</span>
                </button>
              )
            })}
            <label className="ml-auto flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
              <input type="checkbox" checked={onlyLoaded} onChange={e => setOnlyLoaded(e.target.checked)} />
              {t('presets.filterLoaded')}
            </label>
          </div>
          {filtering && (
            <p className="text-xs text-slate-400">
              {t('presets.filterShown', { n: shown.length, total: presets.length })}
              {' · '}
              <button type="button" className="underline hover:text-slate-600"
                      onClick={() => { setQuery(''); setRegion('all'); setOnlyLoaded(false) }}>
                {t('presets.filterClear')}
              </button>
            </p>
          )}
        </div>
      )}

      {presets === null ? (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs flex items-center gap-2 p-4 text-sm text-slate-400">
          <div className="w-4 h-4 rounded-full border-2 border-slate-300 border-t-blue-500 animate-spin" />
          {t('presets.loading')}
        </div>
      ) : failed ? (
        <p className="bg-white rounded-xl border border-slate-200 p-6 text-sm text-amber-700 text-center">{t('presets.listError')}</p>
      ) : presets.length === 0 ? (
        <p className="bg-white rounded-xl border border-slate-200 p-6 text-sm text-slate-400 text-center italic">{t('presets.empty')}</p>
      ) : groups.length === 0 ? (
        <p className="bg-white rounded-xl border border-slate-200 p-6 text-sm text-slate-400 text-center italic">{t('presets.filterNone')}</p>
      ) : (
        groups.map(g => (
          <section key={g.region} aria-labelledby={`preset-region-${g.region}`}>
            <h3 id={`preset-region-${g.region}`}
                className="flex items-center gap-2 text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5 px-1">
              <Globe2 size={13} className="text-slate-400" />
              {t(`presets.region.${g.region}`)}
              <span className="font-normal normal-case text-slate-400">{g.items.length}</span>
            </h3>
            <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
              <ul className="divide-y divide-slate-100">
                {g.items.map(renderPreset)}
              </ul>
            </div>
          </section>
        ))
      )}
    </div>
  )
}

/**
 * The country of a policy, as its flag. Flags are emoji built from the two letters of the ISO code;
 * where the system draws them as plain letters (Windows) the code still reads. Without a country,
 * the stack icon the list always had.
 */
function CountryMark({ country }: { country: string | null }) {
  if (!country || !/^[A-Z]{2}$/.test(country)) {
    return <Layers size={16} className="hidden sm:block text-slate-400 mt-0.5 shrink-0" />
  }
  const flag = String.fromCodePoint(...[...country].map(c => 0x1F1E6 + c.charCodeAt(0) - 65))
  return (
    <span className="hidden sm:block text-lg leading-none mt-0.5 shrink-0" title={country} aria-hidden="true">{flag}</span>
  )
}

/**
 * The load button, opening the choice of pack. Each pack says what it brings, and the one loaded
 * is marked. Drawn fixed for the reason the sidebar's menus are: positioned inside the settings
 * page, the panel would scroll with it and could end up past the visible edge. Scrolling closes it.
 */
function PackMenu({ preset, disabled, onPick, className, children }: {
  preset: ProfileSetPreset
  disabled: boolean
  onPick: (pack: PresetPack) => void
  className: string
  children: React.ReactNode
}) {
  const { t } = useT()
  const [at, setAt] = useState<{ top: number; right: number } | null>(null)
  const open = at !== null
  const box = useRef<HTMLDivElement>(null)
  const close = () => setAt(null)

  const toggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (open) { close(); return }
    const r = e.currentTarget.getBoundingClientRect()
    setAt({ top: r.bottom + 4, right: Math.max(8, window.innerWidth - r.right) })
  }

  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) close()
    }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    window.addEventListener('resize', close)
    document.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', esc)
      window.removeEventListener('resize', close)
      document.removeEventListener('scroll', close, true)
    }
  }, [open])

  const packs = (['essential', 'extended'] as const).filter(pack => preset.packs[pack])

  return (
    <div ref={box}>
      <button onClick={toggle} disabled={disabled} aria-haspopup="menu" aria-expanded={open} className={className}>
        {children}
        <ChevronDown size={12} />
      </button>
      {at && (
        <div
          role="menu"
          style={{ top: at.top, right: at.right }}
          className="fixed z-50 w-72 max-w-[calc(100vw-16px)] rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
        >
          {packs.map(pack => {
            const counts = preset.packs[pack]!
            return (
              <button
                key={pack}
                role="menuitem"
                onClick={() => { close(); onPick(pack) }}
                className="flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left hover:bg-slate-50 transition-colors"
              >
                <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  {t(`presets.pack.${pack}`)}
                  {preset.loaded?.pack === pack && (
                    <span className="flex items-center gap-0.5 text-[10px] font-medium text-emerald-700">
                      <Check size={11} /> {t('presets.pack.current')}
                    </span>
                  )}
                </span>
                <span className="text-xs text-slate-500">{t(`presets.pack.${pack}Hint`)}</span>
                <span className="text-[11px] text-slate-400">
                  {t('presets.pack.counts', { domains: counts.domains, classifiers: counts.classifiers, algorithms: counts.algorithms })}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

function FilesTab() {
  const { t } = useT()
  const [files, setFiles] = useState<ServerFile[]>([])
  const [loading, setLoading] = useState(true)
  const [editingFile, setEditingFile] = useState<{ name: string; content: string } | null>(null)
  const [isCreating, setIsCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [newContent, setNewContent] = useState('')
  const [saving, setSaving] = useState(false)
  const uploadRef = useRef<HTMLInputElement>(null)

  const load = () => {
    setLoading(true)
    api.getFiles()
      .then(setFiles)
      .catch(() => toast.error(t('files.listError')))
      .finally(() => setLoading(false))
  }

  // Runs once on mount. Inlined for the same reason as elsewhere: `load` raises a flag that
  // already starts true. It closes over `t`, but the file list is locale-independent.
  useEffect(() => {
    api.getFiles().then(setFiles).catch(() => {}).finally(() => setLoading(false))
  }, [])

  const startEdit = async (file: ServerFile) => {
    try {
      const content = await api.getFileContent(file.name)
      setEditingFile({ name: file.name, content })
      setIsCreating(false)
    } catch {
      toast.error(t('files.loadError'))
    }
  }

  const saveEdit = async () => {
    if (!editingFile) return
    setSaving(true)
    try {
      await api.updateFile(editingFile.name, editingFile.content)
      toast.success(t('files.savedOk'))
      setEditingFile(null)
      load()
    } catch {
      toast.error(t('files.saveError'))
    } finally {
      setSaving(false)
    }
  }

  const saveNew = async () => {
    if (!newName.trim()) { toast.warning(t('files.nameRequired')); return }
    setSaving(true)
    try {
      await api.createFile({ name: newName.trim(), content: newContent })
      toast.success(t('files.createdOk'))
      setIsCreating(false)
      setNewName('')
      setNewContent('')
      load()
    } catch {
      toast.error(t('files.createError'))
    } finally {
      setSaving(false)
    }
  }

  const deleteFile = async (name: string) => {
    if (!window.confirm(t('files.confirmDelete', { name }))) return
    try {
      await api.deleteFile(name)
      toast.success(t('files.deletedOk'))
      if (editingFile?.name === name) setEditingFile(null)
      load()
    } catch {
      toast.error(t('files.deleteError'))
    }
  }

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = async ev => {
      try {
        await api.createFile({ name: file.name, content: ev.target?.result as string })
        toast.success(t('files.uploadedOk', { name: file.name }))
        load()
      } catch {
        toast.error(t('files.uploadError'))
      }
    }
    reader.readAsText(file, 'utf-8')
    e.target.value = ''
  }

  const startCreate = () => {
    setIsCreating(true)
    setEditingFile(null)
    setNewName('')
    setNewContent('')
  }

  return (
    <div className="max-w-2xl space-y-4">
      <div className="flex gap-2">
        <button
          onClick={startCreate}
          className="flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors"
        >
          <Plus size={14} /> {t('files.new')}
        </button>
        <button
          onClick={() => uploadRef.current?.click()}
          className="flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-600 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors"
        >
          <Upload size={14} /> {t('files.upload')}
        </button>
        <input ref={uploadRef} type="file" accept="text/*,.txt,.csv" className="hidden" onChange={handleUpload} />
      </div>

      {isCreating && (
        <div className="bg-white rounded-xl border border-blue-200 shadow-xs p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-slate-700">{t('files.newFileTitle')}</span>
            <button onClick={() => setIsCreating(false)} className="text-slate-400 hover:text-slate-600"><X size={16} /></button>
          </div>
          <input
            type="text"
            value={newName}
            onChange={e => setNewName(e.target.value)}
            placeholder={t('files.namePlaceholder')}
            className={fieldCls}
          />
          <textarea
            value={newContent}
            onChange={e => setNewContent(e.target.value)}
            rows={8}
            placeholder={t('files.contentPlaceholder')}
            className={cn(fieldCls, 'resize-y font-mono text-xs')}
          />
          <div className="flex gap-2">
            <button onClick={saveNew} disabled={saving} className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors">
              <Check size={13} /> {t('files.save')}
            </button>
            <button onClick={() => setIsCreating(false)} className="px-3 py-1.5 text-sm text-slate-500 hover:text-slate-700 transition-colors">
              {t('files.cancel')}
            </button>
          </div>
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        {loading ? (
          <div className="flex items-center gap-2 p-4 text-sm text-slate-400">
            <div className="w-4 h-4 rounded-full border-2 border-slate-300 border-t-blue-500 animate-spin" />
            {t('files.loading')}
          </div>
        ) : files.length === 0 ? (
          <p className="p-6 text-sm text-slate-400 text-center italic">
            {t('files.empty')}
          </p>
        ) : (
          <ul className="divide-y divide-slate-50">
              {files.map(f => (
                <li key={f.name} className={cn('flex items-center justify-between px-4 py-2.5 hover:bg-slate-50 transition-colors', editingFile?.name === f.name && 'bg-blue-50')}>
                  <span className="font-mono text-xs text-slate-700">{f.name}</span>
                  <div className="flex gap-1">
                    <button onClick={() => startEdit(f)} className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-sm transition-colors" title={t('files.editTitle')}>
                      <Pencil size={13} />
                    </button>
                    <button onClick={() => deleteFile(f.name)} className="p-1.5 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-sm transition-colors" title={t('files.deleteTitle')}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                </li>
              ))}
          </ul>
        )}
      </div>

      {editingFile && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-slate-700 font-mono">{editingFile.name}</span>
            <button onClick={() => setEditingFile(null)} className="text-slate-400 hover:text-slate-600"><X size={16} /></button>
          </div>
          <textarea
            value={editingFile.content}
            onChange={e => setEditingFile({ ...editingFile, content: e.target.value })}
            rows={12}
            className={cn(fieldCls, 'resize-y font-mono text-xs')}
          />
          <div className="flex gap-2">
            <button onClick={saveEdit} disabled={saving} className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors">
              <Check size={13} /> {t('files.save')}
            </button>
            <button onClick={() => setEditingFile(null)} className="px-3 py-1.5 text-sm text-slate-500 hover:text-slate-700 transition-colors">
              {t('files.cancel')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}


/**
 * The connection to Delphix: one Continuous Compliance engine, or Data Control Tower.
 *
 * One or the other, never both. DCT now centralises Continuous Compliance — algorithms, data
 * classes, classifiers and discovery policies live there and run on its compliance nodes — but an
 * engine of its own is still a place many users work in. Both are mirrored the same way here.
 *
 * An integration, not a set of credentials: configuring it copies everything down at once, and
 * from then on the fields are locked. There is nothing useful about editing a URL under a mirror
 * of the instance that URL no longer names — changing instance (or switching between an engine
 * and DCT) means dropping this one, which takes what came with it, and setting up the other.
 */
function DelphixTab() {
  const { t } = useT()
  const [target, setTarget] = useState<DelphixTarget>('engine')
  const [baseUrl, setBaseUrl] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [selfSigned, setSelfSigned] = useState(false)
  // What the config returned for the secrets: a mask, never the real value. Comparing against it
  // tells us whether the user actually typed a new one.
  const [maskedPassword, setMaskedPassword] = useState('')
  const [maskedApiKey, setMaskedApiKey] = useState('')
  // Set when a secret comes from an environment variable: the field then has no effect.
  const [passwordEnv, setPasswordEnv] = useState<string | null>(null)
  const [apiKeyEnv, setApiKeyEnv] = useState<string | null>(null)
  /** Whether an instance is stored, which is what locks the fields. Null until the config arrives. */
  const [linked, setLinked] = useState<boolean | null>(null)
  const [saving, setSaving] = useState(false)
  const [removing, setRemoving] = useState(false)
  // Import and export live outside this screen, so leaving Settings mid-job and coming back finds
  // the bar where it was and the buttons still locked.
  const job = useSyncJob()
  const busy = job?.kind ?? (removing ? 'remove' : null)
  const [status, setStatus] = useState<{ configured?: boolean; ok?: boolean; error?: string; apiRoot?: string } | null>(null)
  const [checking, setChecking] = useState(false)
  const dct = target === 'dct'

  /** Puts the stored connection on screen. `linked` is what locks the fields. */
  const apply = (c: Record<string, string>) => {
    setTarget(c['delphix.target'] === 'dct' ? 'dct' : 'engine')
    setBaseUrl(c['delphix.baseUrl'] ?? '')
    setUsername(c['delphix.username'] ?? '')
    setPassword(c['delphix.password'] ?? '')
    setMaskedPassword(c['delphix.password'] ?? '')
    setPasswordEnv(c['delphix.password.fromEnv'] ?? null)
    setApiKey(c['delphix.apiKey'] ?? '')
    setMaskedApiKey(c['delphix.apiKey'] ?? '')
    setApiKeyEnv(c['delphix.apiKey.fromEnv'] ?? null)
    setSelfSigned(String(c['delphix.allowSelfSigned']) === 'true')
    setLinked(Boolean(c['delphix.baseUrl']))
  }

  const load = () => api.getConfig()
    .then(cfg => apply(cfg as unknown as Record<string, string>))
    .catch(() => {})

  useEffect(() => {
    api.getConfig().then(cfg => apply(cfg as unknown as Record<string, string>)).catch(() => {})
  }, [])

  // Tests what is on screen, so the button works before anything is saved. An untouched secret
  // field still holds the mask, so it is sent blank and the server uses the stored one.
  const onScreen = () => ({
    target,
    baseUrl,
    username: dct ? '' : username,
    password: dct || password === maskedPassword ? '' : password,
    apiKey: !dct || apiKey === maskedApiKey ? '' : apiKey,
    allowSelfSigned: selfSigned,
  })

  const check = async () => {
    setChecking(true)
    try {
      setStatus(await api.delphixTest(onScreen()))
    } catch (e) {
      setStatus({ ok: false, error: (e as Error).message })
    } finally { setChecking(false) }
  }

  /** Brings everything down. Shared by the first save and the Refresh button. */
  const pullEverything = () => startSync('import', t)

  /**
   * Saves the connection and, if it works, copies everything down straight away.
   *
   * The import is not a separate step someone has to know to take: an integration that is
   * configured but empty is a screen full of nothing, and the first thing anyone would do next.
   */
  const save = async () => {
    setSaving(true)
    try {
      // The other kind's credentials are cleared, so a stored engine password never lingers
      // under a DCT integration (or the other way round).
      await api.updateConfig({
        'delphix.target': target,
        'delphix.baseUrl': baseUrl,
        'delphix.username': dct ? '' : username,
        'delphix.password': dct ? '' : password,
        'delphix.apiKey': dct ? apiKey : '',
        'delphix.allowSelfSigned': String(selfSigned),
      } as unknown as Record<string, string>)
      const probe = await api.delphixTest({ ...onScreen(), password: '', apiKey: '' })
      setStatus(probe)
      if (!probe.ok) { toast.error(t('settings.dlpxFail')); return }
      await load()
      toast.success(t('settings.saved'))
      await pullEverything()
    } catch { toast.error(t('settings.saveError')) }
    finally { setSaving(false) }
  }

  const sendEverything = () => startSync('export', t)

  const removeIntegration = async () => {
    if (!confirm(t('settings.dlpxRemoveConfirm'))) return
    setRemoving(true)
    try {
      const out = await api.deleteDelphixIntegration()
      toast.success(t('settings.dlpxRemoved', {
        sets: out.removed.profileSets, classifiers: out.removed.classifiers,
        domains: out.removed.domains, algorithms: out.removed.algorithms,
      }))
      setStatus(null)
      await load()
      await refreshAfterImport()
    } catch (e) {
      toast.error((e as Error).message)
    } finally { setRemoving(false) }
  }

  const working = saving || busy !== null
  const locked = linked === true
  const targetName = t(dct ? 'settings.dlpxTarget.dct' : 'settings.dlpxTarget.engine')
  const canConnect = baseUrl.trim() !== '' && (dct ? apiKey.trim() !== '' || Boolean(apiKeyEnv) : true)

  return (
    <div className="max-w-lg space-y-5">
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 space-y-4">
        {locked && (
          <p className="flex gap-2 text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-3">
            <Lock size={14} className="shrink-0 mt-0.5 text-slate-400" />
            <span>
              <span className="block font-semibold text-slate-600">{t('settings.dlpxLinkedTo', { target: targetName })}</span>
              {t('settings.dlpxLocked')}
            </span>
          </p>
        )}
        <fieldset disabled={locked}>
          <legend className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">
            {t('settings.dlpxTarget')}
          </legend>
          <div role="radiogroup" className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {(['dct', 'engine'] as DelphixTarget[]).map(id => (
              <label key={id}
                     className={cn('flex gap-2 rounded-lg border p-3 text-sm transition-colors',
                       target === id ? 'border-blue-500 bg-blue-50 text-slate-800' : 'border-slate-200 text-slate-600',
                       locked ? 'opacity-60' : 'cursor-pointer hover:border-blue-300')}>
                <input type="radio" name="delphix-target" value={id} checked={target === id}
                       onChange={() => { setTarget(id); setStatus(null) }} className="mt-1" />
                <span>
                  <span className="block font-medium">{t(`settings.dlpxTarget.${id}`)}</span>
                  <span className="block text-xs text-slate-500 mt-0.5">{t(`settings.dlpxTarget.${id}Hint`)}</span>
                </span>
              </label>
            ))}
          </div>
          <p className="text-xs text-slate-400 mt-1">{t('settings.dlpxTargetOnly')}</p>
        </fieldset>
        <div>
          <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">
            {t('settings.dlpxUrl')}
          </label>
          <input type="text" value={baseUrl} onChange={e => setBaseUrl(e.target.value)}
                 disabled={locked} placeholder={dct ? 'dct.example.com' : 'masking.example.com'}
                 className={cn(fieldCls, locked && 'opacity-60')} />
          <p className="text-xs text-slate-400 mt-1">{t(dct ? 'settings.dlpxDctUrlHint' : 'settings.dlpxEngineUrlHint')}</p>
        </div>
        {dct ? (
          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">
              {t('settings.dlpxApiKey')}
            </label>
            <input type="password" value={apiKey} onChange={e => setApiKey(e.target.value)}
                   autoComplete="new-password" disabled={locked || Boolean(apiKeyEnv)}
                   className={cn(fieldCls, (locked || apiKeyEnv) && 'opacity-60')} />
            <p className="text-xs text-slate-400 mt-1">
              {apiKeyEnv
                ? t('settings.secretFromEnv', { name: apiKeyEnv })
                : t('settings.dlpxApiKeyHint')}
            </p>
          </div>
        ) : (
          <>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">
                {t('settings.dlpxUser')}
              </label>
              <input type="text" value={username} onChange={e => setUsername(e.target.value)}
                     disabled={locked} autoComplete="off"
                     className={cn(fieldCls, locked && 'opacity-60')} />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">
                {t('settings.dlpxPassword')}
              </label>
              <input type="password" value={password} onChange={e => setPassword(e.target.value)}
                     autoComplete="new-password" disabled={locked || Boolean(passwordEnv)}
                     className={cn(fieldCls, (locked || passwordEnv) && 'opacity-60')} />
              <p className="text-xs text-slate-400 mt-1">
                {passwordEnv
                  ? t('settings.secretFromEnv', { name: passwordEnv })
                  : t('settings.dlpxPasswordHint')}
              </p>
            </div>
          </>
        )}
        <label className={cn('flex items-start gap-2 text-sm text-slate-700', locked && 'opacity-60')}>
          <input type="checkbox" checked={selfSigned} onChange={e => setSelfSigned(e.target.checked)}
                 disabled={locked} className="mt-1" />
          <span>
            {t('settings.dlpxSelfSigned')}
            <span className="block text-xs text-slate-400">{t('settings.dlpxSelfSignedHint')}</span>
          </span>
        </label>

        {locked ? (
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={pullEverything} disabled={working}
                    className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm font-semibold rounded-lg hover:bg-blue-700 disabled:opacity-60 transition-colors">
              {busy === 'import' ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
              {busy === 'import' ? t('settings.dlpxRefreshing') : t('settings.dlpxRefresh')}
            </button>
            <button onClick={sendEverything} disabled={working}
                    className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-60 transition-colors">
              {busy === 'export' ? <Loader2 size={14} className="animate-spin" /> : <CloudUpload size={14} />}
              {busy === 'export' ? t('settings.dlpxSendingAll') : t('settings.dlpxSendAll')}
            </button>
            <button onClick={check} disabled={working || checking}
                    className="px-4 py-2 text-sm font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-60 transition-colors">
              {checking ? t('settings.dlpxTesting') : t('settings.dlpxTest')}
            </button>
            <button onClick={removeIntegration} disabled={working}
                    className="ml-auto flex items-center gap-2 px-4 py-2 text-sm font-medium text-red-600 border border-red-200 rounded-lg hover:bg-red-50 disabled:opacity-60 transition-colors">
              <Trash2 size={14} />{t('settings.dlpxRemove')}
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <button onClick={save} disabled={working || !canConnect}
                    className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm font-semibold rounded-lg hover:bg-blue-700 disabled:opacity-60 transition-colors">
              <Save size={14} />{saving ? t('settings.saving') : t('settings.dlpxConnect')}
            </button>
            <button onClick={check} disabled={checking}
                    className="px-4 py-2 text-sm font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-60 transition-colors">
              {checking ? t('settings.dlpxTesting') : t('settings.dlpxTest')}
            </button>
          </div>
        )}

        {job?.progress && <ImportProgressBar progress={job.progress} />}
        {!locked && <p className="text-xs text-slate-400">{t('settings.dlpxConnectHint')}</p>}
        {dct && <p className="text-xs text-slate-400">{t('settings.dlpxDctScope')}</p>}
      </div>

      {status && (
        <div className={cn('rounded-xl border p-4 text-sm',
          status.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-amber-50 border-amber-200 text-amber-900')}>
          {status.ok
            ? <>{t('settings.dlpxOk')} <span className="font-mono text-xs">{status.apiRoot}</span></>
            : <>{t('settings.dlpxFail')} {status.error === 'not-configured' ? t('settings.dlpxNotSet') : status.error}</>}
        </div>
      )}
    </div>
  )
}

const fieldCls = 'w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-shadow'
