import type {
  Algorithm, AiStatus, AppConfig, ChatHandlers, ChatMessage, Classifier, ClassifierCatalog,
  ClassifierFrameworkName, ClassifierReview, ClassifierTestField, ClassifierTestResult,
  PresetConflict, PresetLeftover, PresetPack, ProfileSet, ProfileSetPreset,
  BuiltinReferences, Domain, EngineReferences, Framework, Hook, HookRuntime, HookShell, HookVariable, HookWizardOptions, JsonSchema, MaskResult, ServerFile, VersionInfo,
} from '@/types'
import type {
  AlgorithmExportResult, ClassifierExportResult, DomainExportResult, EngineImportResult, ImportProgress,
  ProfileSetExportResult, SyncExportResult, SyncJobResult,
} from '@/lib/engine-sync'
import type { SyncJobKind, SyncJobTarget } from '@/lib/sync-job'

const json = (body: unknown): RequestInit => ({
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

/**
 * Every endpoint behind this helper answers with JSON. When one doesn't — the API server is
 * down and Vite's proxy answers 502 with an empty body, or something returns an HTML error
 * page — report that, rather than letting `res.json()` fail with "Unexpected end of JSON
 * input", which names neither the cause nor the fix.
 */
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, init)
  } catch {
    throw new Error(`Cannot reach ${location.host}. Is the app still running?`)
  }

  const body = await res.text()

  if (!body.trim()) {
    throw new Error(
      res.status >= 502 && res.status <= 504
        ? 'The API server is not responding. Start it with `npm run dev` — Express listens on port 3000.'
        : `The server returned an empty response (HTTP ${res.status}).`
    )
  }

  let data: unknown
  try {
    data = JSON.parse(body)
  } catch {
    throw new Error(`The server returned a non-JSON response (HTTP ${res.status}): ${body.slice(0, 200)}`)
  }

  const { error, code } = data as { error?: unknown; code?: unknown }
  if (!res.ok && typeof error === 'string') {
    const err = new Error(error) as Error & { code?: string; issues?: unknown[]; files?: unknown[]; conflicts?: unknown[] }
    // Some failures are states the UI can word better in the user's own language.
    if (typeof code === 'string') err.code = code
    // A refused configuration comes with its problems, so the form can point at each one.
    const { issues, files, conflicts } = data as { issues?: unknown; files?: unknown; conflicts?: unknown }
    if (Array.isArray(issues)) err.issues = issues
    if (Array.isArray(files)) err.files = files
    // A refused preset load names what it would overwrite, for the user to confirm.
    if (Array.isArray(conflicts)) err.conflicts = conflicts
    throw err
  }
  return data as T
}

/**
 * Reads a server-sent event stream to its end, handing each frame to `handle`.
 *
 * Shared by the chat and the imports: both answer with `event:` + `data:` frames, and both need
 * the reply to arrive in pieces rather than at the end.
 */
async function readEvents(body: ReadableStream<Uint8Array>, handle: (event: string, payload: any) => void) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let event = ''

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let nl: number
    // SSE frames are separated by blank lines; each frame is `event:` + `data:`.
    while ((nl = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, nl).replace(/\r$/, '')
      buffer = buffer.slice(nl + 1)
      if (line.startsWith('event:')) { event = line.slice(6).trim(); continue }
      if (!line.startsWith('data:')) continue
      handle(event, JSON.parse(line.slice(5).trim()))
    }
  }
}

/** What a sync job's stream tells on the way: which job it is, and each item it takes up. */
export interface SyncJobEvents {
  onJob?: (kind: SyncJobKind, target: SyncJobTarget | null) => void
  onProgress: (p: ImportProgress) => void
}

/**
 * Follows a long job as it goes — one just started, or one already running on the server.
 *
 * The result is the reply the job ends with; what the stream adds is that `onProgress` hears
 * about each item on the way, so the screen can show a bar instead of freezing. A refusal raised
 * before the stream begins — no engine configured, a sync already running — still arrives as
 * JSON, and is thrown the way every other request throws it. A successful JSON answer means there
 * was no job to follow, and gives null.
 */
async function streamJob<T>(url: string, init: RequestInit, events: SyncJobEvents): Promise<T | null> {
  let res: Response
  try {
    res = await fetch(url, init)
  } catch {
    throw new Error(`Cannot reach ${location.host}. Is the app still running?`)
  }

  if (!res.body || !res.headers.get('content-type')?.includes('text/event-stream')) {
    if (res.ok) return null
    const data = await res.json().catch(() => ({})) as { error?: string; code?: string }
    const err = new Error(data.error ?? `The server returned HTTP ${res.status}.`) as Error & { code?: string }
    if (data.code) err.code = data.code
    throw err
  }

  let result: T | null = null
  let failure: { message: string; code?: string; domain?: string; conflicts?: FrameworkConflict[] } | null = null
  await readEvents(res.body, (event, payload) => {
    if (event === 'job') events.onJob?.(payload.kind as SyncJobKind, payload.target ?? null)
    if (event === 'progress') events.onProgress(payload as ImportProgress)
    if (event === 'done') result = payload as T
    if (event === 'error') failure = payload
  })
  if (failure) {
    // Same shape as a refusal before the stream: the code lets the UI word it in the user's language.
    const { message, code, domain, conflicts } = failure as { message: string; code?: string; domain?: string; conflicts?: FrameworkConflict[] }
    throw Object.assign(new Error(message), code ? { code } : {}, domain ? { domain } : {}, conflicts ? { conflicts } : {})
  }
  // The stream ended without either event: the server died, or something cut the connection.
  if (!result) throw new Error('The job stopped before it finished.')
  return result
}

/**
 * An algorithm a push would update that is on Delphix under another framework, which Delphix
 * refuses to change. `from` is null when only the engine's refusal said so.
 */
export type FrameworkConflict = { name: string; from: string | null; to: string; usedBy: string[] }

/** Where the integration points: one Continuous Compliance engine, or Data Control Tower. */
export type DelphixTarget = 'engine' | 'dct'

export const api = {
  /** Which build this is. Read from the git tag on the server, never from the network. */
  getVersion: () =>
    request<VersionInfo>('/api/version'),

  /** Whether the Delphix libraries are present; the app is unusable without them. */
  getSetup: () =>
    request<{ ready: boolean; missing: string[]; libDir: string; required: number; found: number }>(
      '/api/setup'),

  /** The masking frameworks the plugin provides. */
  getFrameworks: () =>
    request<Framework[]>('/api/frameworks'),

  getSchema: (className: string) =>
    request<{ schema: JsonSchema }>(`/api/frameworks/${encodeURIComponent(className)}/schema`),

  mask: (payload: { framework: string; config: unknown; input: string; mode?: string; additionalAlgorithms?: Array<{ name: string; className: string; config: unknown }> }) =>
    request<MaskResult>('/api/mask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  /** The saved algorithms, optionally only those built on one framework. */
  getAlgorithms: (framework?: string) => {
    const qs = framework ? `?framework=${encodeURIComponent(framework)}` : ''
    return request<Algorithm[]>(`/api/algorithms${qs}`)
  },

  saveAlgorithm: (algo: Omit<Algorithm, 'id' | 'created_at' | 'updated_at' | 'key_value'>) =>
    request<Algorithm>('/api/algorithms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(algo),
    }),

  /** Copies a saved algorithm under a new name. Replaces renaming: on the engine the name is
   *  identity, so a copy is the only thing a new name can mean. */
  duplicateAlgorithm: (id: number, name: string) =>
    request<Algorithm>(`/api/algorithms/${id}/duplicate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }),

  updateAlgorithm: (id: number, patch: { input?: string; config?: string; output?: string }) =>
    request<Algorithm>(`/api/algorithms/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),

  deleteAlgorithm: (id: number) =>
    request<{ ok: boolean }>(`/api/algorithms/${id}`, { method: 'DELETE' }),

  getConfig: () =>
    request<AppConfig>('/api/config'),

  updateConfig: (config: Partial<AppConfig>) =>
    request<AppConfig>('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
    }),

  getFiles: () =>
    request<ServerFile[]>('/api/files'),

  createFile: (payload: { name: string; content: string }) =>
    request<ServerFile>('/api/files', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  getFileContent: (name: string) =>
    fetch(`/api/files/${encodeURIComponent(name)}`).then(r => r.text()),

  updateFile: (name: string, content: string) =>
    request<ServerFile>(`/api/files/${encodeURIComponent(name)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content }),
    }),

  deleteFile: (name: string) =>
    request<{ ok: boolean }>(`/api/files/${encodeURIComponent(name)}`, { method: 'DELETE' }),

  maskBatch: (payload: { framework: string; config: unknown; inputs: string[]; additionalAlgorithms?: Array<{ name: string; className: string; config: unknown }> }) =>
    request<{ results: Array<{ output?: string; error?: string }> }>('/api/mask-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  maskMultiColumn: (payload: {
    framework: string;
    config: unknown;
    columns: Array<{ name: string; value: string | null; type: string }>;
    additionalAlgorithms?: Array<{ name: string; className: string; config: unknown }>;
  }) =>
    request<{ columns?: Record<string, string | null>; error?: string; errorType?: string }>('/api/mask-multicolumn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  // ── Domains ────────────────────────────────────────────────────────────────
  getDomains: () =>
    request<Domain[]>('/api/domains'),

  createDomain: (body: { name: string; defaultAlgorithm?: string; defaultTokenization?: string }) =>
    request<Domain>('/api/domains', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  /** The name is identity and is not accepted here, mirroring the engine's own rule. */
  updateDomain: (id: number, patch: { defaultAlgorithm?: string; defaultTokenization?: string }) =>
    request<Domain>(`/api/domains/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),

  deleteDomain: (id: number) =>
    request<{ ok: boolean }>(`/api/domains/${id}`, { method: 'DELETE' }),
  /** Sends the domain and, first, the algorithms (and their files) it names that this machine holds. */
  /** Sends the domain after the algorithms it names. Streamed as the app's sync job. */
  delphixExportDomain: (id: number, events: SyncJobEvents) =>
    streamJob<DomainExportResult>(`/api/delphix/domains/export/${id}`, { method: 'POST' }, events),

  // ── Classifiers ────────────────────────────────────────────────────────────
  /** The frameworks' settings and the SQL types a test column can have. */
  getClassifierCatalog: () =>
    request<ClassifierCatalog>('/api/classifier-frameworks'),

  /** What Delphix would refuse, what cannot be tested here, and what is probably a slip. */
  reviewClassifier: (framework: ClassifierFrameworkName, config: Record<string, unknown>) =>
    request<ClassifierReview>('/api/classifiers/check', { method: 'POST', ...json({ framework, config }) }),

  getClassifiers: () =>
    request<Classifier[]>('/api/classifiers'),

  createClassifier: (body: {
    name: string; framework: ClassifierFrameworkName; domain: string; description?: string; config: Record<string, unknown>
  }) =>
    request<Classifier>('/api/classifiers', { method: 'POST', ...json(body) }),

  /** The framework is not accepted: the engine will not change it on an existing classifier. */
  updateClassifier: (id: number, patch: { name?: string; domain?: string; description?: string; config?: Record<string, unknown> }) =>
    request<Classifier>(`/api/classifiers/${id}`, { method: 'PUT', ...json(patch) }),

  deleteClassifier: (id: number) =>
    request<{ ok: boolean }>(`/api/classifiers/${id}`, { method: 'DELETE' }),

  /** Profiles one column with this classifier and the other saved classifiers of its domain. */
  testClassifier: (body: {
    classifier: { id?: number; name: string; framework: ClassifierFrameworkName; domain: string; config: Record<string, unknown> }
    field: ClassifierTestField
    threshold: number
  }) =>
    request<ClassifierTestResult>('/api/classifiers/test', { method: 'POST', ...json(body) }),

  // ── Profile sets ───────────────────────────────────────────────────────────

  getProfileSets: () =>
    request<ProfileSet[]>('/api/profile-sets'),

  createProfileSet: (body: { name: string; description?: string; threshold: number; classifierIds: number[] }) =>
    request<ProfileSet>('/api/profile-sets', { method: 'POST', ...json(body) }),

  updateProfileSet: (id: number, patch: { name?: string; description?: string; threshold?: number; classifierIds?: number[] }) =>
    request<ProfileSet>(`/api/profile-sets/${id}`, { method: 'PUT', ...json(patch) }),

  deleteProfileSet: (id: number) =>
    request<{ ok: boolean }>(`/api/profile-sets/${id}`, { method: 'DELETE' }),
  /**
   * Sends every classifier in the set, then the set itself naming them by their engine ids. Runs
   * as the app's sync job — it takes minutes for a preset's set — so it streams its progress.
   */
  delphixExportProfileSet: (id: number, events: SyncJobEvents) =>
    streamJob<ProfileSetExportResult>(`/api/delphix/profile-sets/export/${id}`, { method: 'POST' }, events),
  // ── Hooks ──────────────────────────────────────────────────────────────────

  getHooks: () => request<Hook[]>('/api/hooks'),

  getHookRuntime: () => request<HookRuntime>('/api/hooks/runtime'),

  createHook: (body: Partial<Hook> & { name: string }) =>
    request<Hook>('/api/hooks', { method: 'POST', ...json(body) }),

  updateHook: (id: number, patch: Partial<Hook>) =>
    request<Hook>(`/api/hooks/${id}`, { method: 'PUT', ...json(patch) }),

  deleteHook: (id: number) =>
    request<{ ok: boolean }>(`/api/hooks/${id}`, { method: 'DELETE' }),

  /** Sends one hook to Data Control Tower as a hook template. */
  delphixExportHook: (id: number) =>
    request<{ mode: 'created' | 'updated'; name: string; id: string }>(`/api/delphix/hooks/export/${id}`, { method: 'POST' }),

  /**
   * Runs a script on this machine and streams what it prints. Aborting the signal stops it — the
   * server kills the run when the page stops listening.
   */
  runHook: async (
    body: { shell: HookShell; command: string; env: HookVariable[]; timeoutSec?: number },
    on: {
      start?: (p: { interpreter: string }) => void
      out: (p: { stream: 'stdout' | 'stderr'; text: string }) => void
      exit: (p: { code: number | null; signal: string | null; ms: number; timedOut: boolean; truncated: boolean }) => void
      error: (p: { code: string; shell?: string; message?: string }) => void
    },
    signal?: AbortSignal,
  ) => {
    const res = await fetch('/api/hooks/run', { method: 'POST', signal, ...json(body) })
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
    await readEvents(res.body, (event, payload) => {
      if (event === 'start') on.start?.(payload)
      else if (event === 'out') on.out(payload)
      else if (event === 'exit') on.exit(payload)
      else if (event === 'error') on.error(payload)
    })
  },

  /** What the hook wizard picks from: the DCT the integration points at, its policies and orchestrators. */
  getHookWizardOptions: () => request<HookWizardOptions>('/api/hooks/wizard-options'),

  /** Asks the assistant about the hook on screen; the reply streams in pieces. */
  streamHookAssist: async (
    body: { messages: ChatMessage[]; hook: Pick<Hook, 'name' | 'description' | 'shell' | 'command' | 'credentials'> },
    onDelta: (delta: string) => void,
    signal: AbortSignal,
  ) => {
    const res = await fetch('/api/hooks/assist', { method: 'POST', signal, ...json(body) })
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
    let failure: string | null = null
    await readEvents(res.body, (event, payload) => {
      if (event === 'delta') onDelta(payload.delta)
      else if (event === 'error') failure = String(payload.message ?? '')
    })
    if (failure !== null) throw new Error(failure || 'The AI provider did not answer.')
  },

  // ── Pre-configured profile sets ────────────────────────────────────────────

  getPresets: () =>
    request<ProfileSetPreset[]>('/api/presets'),

  /**
   * Creates one pack of the preset, or resets it when loaded before — removing what the pack does
   * not carry. A 409 carries `conflicts`; `overwrite` confirms them.
   */
  loadPreset: (id: string, pack: PresetPack, overwrite = false) =>
    request<{
      mode: 'loaded' | 'reset' | 'switched'
      pack: PresetPack
      profileSetId: number
      files: string[]
      removed: PresetConflict[]
      /** Items the pack no longer carries that something else here still uses. */
      kept: PresetConflict[]
    }>(`/api/presets/${encodeURIComponent(id)}/load`, { method: 'POST', ...json({ overwrite, pack }) }),

  /** Removes what the preset brought, except what something else here still uses. */
  /** Takes a preset's zip copied here by hand (its data or its package, from the release). */
  importPresetPackage: (file: Blob) =>
    request<{ id: string; files: number }>('/api/presets/import', {
      method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: file,
    }),

  /** What the preset left on Delphix: sent from here, no longer here. Reads Delphix; deletes nothing. */
  getPresetLeftovers: (id: string) =>
    request<{ items: PresetLeftover[]; jobsChecked: boolean }>(`/api/presets/${encodeURIComponent(id)}/delphix-leftovers`),

  /** Deletes the picked leftovers on Delphix; each result says whether it went, and why not. */
  deletePresetLeftovers: (id: string, items: Array<Pick<PresetLeftover, 'kind' | 'ref'>>) =>
    request<{ results: Array<{ kind: PresetLeftover['kind']; ref: string; name: string; deleted: boolean; skipped?: boolean; error?: string }> }>(
      `/api/presets/${encodeURIComponent(id)}/delphix-leftovers/delete`, { method: 'POST', ...json({ items }) }),

  unloadPreset: (id: string) =>
    request<{ removed: PresetConflict[]; kept: PresetConflict[] }>(
      `/api/presets/${encodeURIComponent(id)}/unload`, { method: 'POST' }),

  /** A link rather than a request: the browser downloads the PDF itself. */
  presetDocUrl: (id: string, locale: string) =>
    `/api/presets/${encodeURIComponent(id)}/doc?locale=${encodeURIComponent(locale)}`,

  /** The zip that loads the preset into Delphix without this tool: docs, import scripts and data. */
  presetBundleUrl: (id: string) => `/api/presets/${encodeURIComponent(id)}/bundle`,

  /** Sends the classifier and, first, its domain (with the domain's algorithms) and its list files. */
  delphixExportClassifier: (id: number, events: SyncJobEvents) =>
    streamJob<ClassifierExportResult>(`/api/delphix/classifiers/export/${id}`, { method: 'POST' }, events),

  // ── Reference names ────────────────────────────────────────────────────────
  /** The plugin's built-in algorithms, named the way a reference names them, and which can tokenize. */
  getBuiltinAlgorithms: () =>
    request<BuiltinReferences>('/api/reference/builtins'),

  /** Algorithm and domain names on the configured engine. `refresh` skips the server's cache. */
  getEngineReferences: (refresh = false) =>
    request<EngineReferences>(`/api/reference/engine${refresh ? '?refresh=1' : ''}`),

  // ── Delphix engine ─────────────────────────────────────────────────────────
  delphixStatus: () =>
    request<{ configured: boolean; ok: boolean; error?: string; apiRoot?: string }>('/api/delphix/status'),

  /** Probes credentials straight from the form, before they are saved. */
  delphixTest: (body: {
    target: DelphixTarget; baseUrl: string; username: string; password: string; apiKey: string; allowSelfSigned: boolean
  }) =>
    request<{ configured: boolean; ok: boolean; error?: string; apiRoot?: string }>('/api/delphix/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  // ── The integration as a whole ─────────────────────────────────────────────

  /** Brings the entire engine down: every profile set, classifier, domain and algorithm on it. */
  delphixSyncImport: (events: SyncJobEvents) =>
    streamJob<EngineImportResult>('/api/delphix/sync/import', { method: 'POST', ...json({}) }, events),

  /** Sends everything held here up, in dependency order. */
  delphixSyncExport: (events: SyncJobEvents) =>
    streamJob<SyncExportResult>('/api/delphix/sync/export', { method: 'POST', ...json({}) }, events),

  /**
   * Follows the sync the server is running now, from wherever it has got to. Null when none is;
   * otherwise `onJob` names the kind first, which says what the reply is.
   */
  delphixSyncCurrent: (events: SyncJobEvents) =>
    streamJob<SyncJobResult>('/api/delphix/sync/current', {}, events),

  /** Forgets the connection and deletes every row linked to that engine. */
  deleteDelphixIntegration: () =>
    request<{ ok: boolean; engine: string | null; removed: Record<string, number> }>(
      '/api/delphix/integration', { method: 'DELETE' }),

  /**
   * Sends the algorithm after the algorithms it references, uploading the files the engine lacks.
   * Streamed as the app's sync job: a chain of check digits can be dozens of algorithms.
   */
  delphixExport: (id: number, events: SyncJobEvents) =>
    streamJob<AlgorithmExportResult>(`/api/delphix/export/${id}`, { method: 'POST', ...json({}) }, events),

  getAiStatus: () =>
    request<AiStatus>('/api/ai/status'),

  /** POSTs the conversation and streams the reply back as server-sent events. */
  streamChat: async (messages: ChatMessage[], handlers: ChatHandlers, signal: AbortSignal) => {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages }),
      signal,
    })
    if (!res.body) throw new Error('No response body')

    await readEvents(res.body, (event, payload) => {
      switch (event) {
        case 'delta': handlers.onDelta(payload.delta); break
        case 'replace': handlers.onReplace(payload.text); break
        case 'saved': handlers.onSaved(payload); break
        case 'save-error': handlers.onSaveError(payload.message); break
        case 'warn': handlers.onSaveError(payload.message); break
        case 'error': handlers.onError(payload.message); break
      }
    })
  },

  ensureSampleFile: (name: string) =>
    request<{ name: string; uri: string }>('/api/files/ensure-sample', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }),
}
