/** A masking framework the plugin provides — the technique, before any configuration. */
export interface Framework {
  className: string
  displayName: string
}

export interface JsonSchemaProperty {
  type?: string
  id?: string
  $ref?: string
  title?: string
  description?: string
  enum?: string[]
  properties?: Record<string, JsonSchemaProperty>
  additionalProperties?: boolean | JsonSchemaProperty
  items?: JsonSchemaProperty
  required?: string[]
  minimum?: number
  maximum?: number
}

export interface JsonSchema {
  type?: string
  properties?: Record<string, JsonSchemaProperty>
  required?: string[]
  description?: string
}

/** A framework configured and named — what Delphix calls an algorithm. */
export interface Algorithm {
  id: number
  name: string
  framework: string
  display_name: string
  config: string
  input: string
  key_value: string
  output: string | null
  created_at: string
  updated_at: string
}

export interface MaskResult {
  output?: string
  error?: string
}

export type View = 'welcome' | 'tester' | 'domain' | 'classifier' | 'profileSet' | 'hook' | 'settings'

export interface ServerFile {
  name: string
  uri: string
  size: number
  updatedAt: string
}

/**
 * A sensitive-data domain: a name and two algorithm references, which is the whole of the
 * engine's own Domain object. The two codes are algorithm *names*, and may name a built-in
 * the engine has and this machine does not.
 */
export interface Domain {
  id: number
  name: string
  default_algorithm: string
  default_tokenization: string
  delphix_origin: string | null
  created_at: string
  updated_at: string
}

export type ClassifierFrameworkName = 'PATH' | 'TYPE' | 'REGEX' | 'LIST'

/**
 * A classifier: one framework's configuration, voting for one domain. PATH and TYPE read a
 * column's metadata, REGEX and LIST a sample of its values. The name is unique but, unlike a
 * domain's, can be changed on the engine; the framework cannot.
 */
export interface Classifier {
  id: number
  name: string
  framework: ClassifierFrameworkName
  domain_name: string
  description: string
  config: Record<string, unknown>
  /** classifierId on the engine it came from or was sent to. */
  delphix_id: number | null
  delphix_origin: string | null
  created_at: string
  updated_at: string
}

/**
 * A profile set: the classifiers a profiling job should try, and how sure it has to be.
 *
 * It carries no logic of its own — a classifier scores, a domain's classifiers combine, and both
 * of those belong to the classifiers. A set adds the two things a job needs on top: which ones to
 * run, and the confidence a domain must reach before the job assigns it.
 */
export interface ProfileSet {
  id: number
  name: string
  description: string
  /** 1-100. The engine calls it assignmentThreshold. */
  assignment_threshold: number
  /** The classifiers it holds, by local id. */
  classifier_ids: number[]
  /** Enough of each member to list the set without a second request. */
  classifiers: Array<{ id: number; name: string; framework: ClassifierFrameworkName; domain_name: string }>
  /** profileSetId on the engine it came from or was sent to. */
  delphix_id: number | null
  delphix_origin: string | null
  created_at: string
  updated_at: string
}

/**
 * How much of a preset gets loaded: the essential pack is the minimum for its law (identity
 * documents, names, contact, address, birth date); the extended pack is all of it.
 */
export type PresetPack = 'essential' | 'extended'

export interface PresetCounts { classifiers: number; domains: number; algorithms: number; files: number }

/**
 * A profile set shipped with the tool, together with everything it leans on — its classifiers,
 * their domains, those domains' algorithms and the files they read. Loaded from Settings.
 */
/** The regions pre-configured discovery policies are grouped by, in display order. */
export const PRESET_REGIONS = ['north-america', 'central-america', 'caribbean', 'south-america', 'europe', 'africa', 'asia', 'oceania'] as const
export type PresetRegion = typeof PRESET_REGIONS[number]

export interface ProfileSetPreset {
  id: string
  version: number | null
  /** The day that version was built, `YYYY-MM-DD`; null for a preset that does not say. */
  versionDate: string | null
  /** Where the law applies, for grouping the list; null when the preset does not say. */
  region: PresetRegion | null
  /** ISO 3166 code of the country, when the preset says. */
  country: string | null
  /** By locale; `en` is always present. */
  name: Partial<Record<Locale, string>>
  summary: Partial<Record<Locale, string>>
  profileSet: { name: string }
  /** What each pack it can load as brings; `extended` is always there. */
  packs: Partial<Record<PresetPack, PresetCounts>> & { extended: PresetCounts }
  /** The locales it has a documentation PDF in. */
  docs: Locale[]
  /** When it was last loaded here, which version and which pack; null if never. */
  loaded: { version: number; pack: PresetPack; loaded_at: string } | null
  /** Why it cannot be loaded; empty when it can. */
  problems: string[]
  /**
   * Whether its files are on this machine. `local`: in the checkout; `downloaded`: brought down
   * already; `outdated`: an older version was; `remote`: not yet. `size` is what a load would still
   * download, `total` everything it has (PDFs included), in bytes; null where it is all local.
   */
  download: { state: 'local' | 'downloaded' | 'outdated' | 'remote'; size: number; total: number | null }
  /** How many of its objects were sent from here to the Delphix configured now; 0 without one. */
  sentHere: number
}

/**
 * An object a preset sent to Delphix that this machine no longer has — a version, pack or unload
 * took it away here. `ref` is how Delphix knows it; `usedBy`, what else still uses it there.
 */
export interface PresetLeftover {
  kind: 'algorithm' | 'domain' | 'classifier' | 'profileSet'
  ref: string
  name: string
  usedBy: Array<{ kind: 'algorithm' | 'domain' | 'classifier' | 'profileSet' | 'profileJob'; name: string }>
  /** Other leftovers that use it, as `kind:ref`: it can go only with them, after them. */
  heldBy: string[]
}

/** Something already here that loading a preset would overwrite or remove. */
export interface PresetConflict {
  kind: 'algorithm' | 'domain' | 'classifier' | 'profileSet' | 'file'
  name: string
}

/** One setting of a framework, as the configuration form renders it. */
export interface ClassifierField {
  key: string
  kind: 'text' | 'choice' | 'integer' | 'number' | 'flag' | 'file'
  required?: boolean
  fallback?: string | number | boolean
  options?: string[]
  /** Values outside `options` are kept — Delphix knows them — but cannot be evaluated here. */
  openEnded?: boolean
  min?: number
  max?: number
  maxChars?: number
}

export interface ClassifierFrameworkSpec {
  reads: 'metadata' | 'values'
  /** The repeated entries: paths, allowed types, patterns or value lists. */
  list: { key: string; fields: ClassifierField[] }
  /** Settings for the classifier as a whole. */
  settings: ClassifierField[]
}

export interface SqlTypeInfo {
  code: number
  name: string
  family: string
}

export interface ClassifierCatalog {
  frameworks: Record<ClassifierFrameworkName, ClassifierFrameworkSpec>
  sqlTypes: SqlTypeInfo[]
}

/** A problem in a configuration. `code` is translated; `message` is the English fallback. */
export interface ClassifierIssue {
  severity: 'error' | 'limitation' | 'hint'
  code: string
  where: { list?: string; index?: number; field?: string }
  params: Record<string, string | number>
  message: string
}

export interface ClassifierReview {
  /** Delphix would refuse the configuration. */
  errors: ClassifierIssue[]
  /** Delphix accepts it, but it cannot be tested here. */
  limitations: ClassifierIssue[]
  /** Accepted, but probably not what was meant. */
  hints: ClassifierIssue[]
}

/** A column as profiling meets it. */
export interface ClassifierTestField {
  name: string
  parent?: string
  sqlType?: number
  /** Length or precision; null when unknown. */
  length?: number | null
  autoIncrement?: boolean
  values: string[]
}

export type ClassifierOutcome =
  | 'counted' | 'merged' | 'duplicate' | 'weaker' | 'no-values' | 'ruled-out' | 'decided' | 'failed'

export interface ClassifierValueRow {
  value: string
  score: number
  pattern?: number | null
  checksumFailed?: number[]
  list?: number | null
  words?: Array<{ word: string; list: number | null }>
}

export interface ClassifierReport {
  id: number | string | null
  name: string
  domain: string
  framework: ClassifierFrameworkName
  reads: 'metadata' | 'values'
  outcome: ClassifierOutcome
  score: number | null
  hits: number
  explain?: {
    rule?: number | null
    accepted?: string
    rejected?: string
    rows?: ClassifierValueRow[]
  }
  lists?: Array<{ file: string; size: number }>
  problem?: string
}

export interface ClassifierDomainScore {
  domain: string
  score: number
  percent: number
  metadata: { classifier: string; score: number } | null
  values: { classifier: string; score: number; hits: number } | null
  /** Whether each kind counted — one within a thousandth of zero is left out of the blend. */
  counted: { metadata: boolean; values: boolean }
}

export interface ClassifierTestResult {
  column: {
    name: string
    parent: string | null
    sqlType: number
    family: string
    length: number
    autoIncrement: boolean
  }
  sampleSize: number
  valuesSkipped: 'decided-by-metadata' | 'no-values' | 'no-value-classifiers' | null
  decisiveDomain: string | null
  classifiers: ClassifierReport[]
  mergedTypes: Array<{ name: string; domain: string; from: string[]; score: number }>
  ranking: ClassifierDomainScore[]
  top: ClassifierDomainScore[]
  assigned: string
  threshold: number
  /** Saved classifiers of the domain left out because they cannot take part. */
  skipped: Array<{ name: string; error: string }>
  /** Set instead of a ranking when a classifier the column needs cannot be evaluated here. */
  failure?: string
}

/** Names the configured engine holds, offered by fields that reference an algorithm or domain. */
export interface EngineReferences {
  state: 'loading' | 'ready' | 'not-configured' | 'unavailable'
  algorithms: string[]
  /** The algorithms the engine reports as able to tokenize — all a domain's tokenization field takes. */
  tokenization: string[]
  domains: string[]
  error?: string
}

/** The plugin's built-in algorithms, as reference fields offer them. */
export interface BuiltinReferences {
  algorithms: string[]
  /** The built-ins able to tokenize and re-identify. */
  tokenization: string[]
  /** Framework classes whose algorithms can — how a saved algorithm is judged. */
  tokenizationFrameworks: string[]
  /** Built-in name → the framework class behind it, for naming what a reference points at. */
  frameworkOf: Record<string, string>
}

/** What build this is, resolved by the server at startup from the git tag. */
export interface VersionInfo {
  /** What to show: "v1.0.3", "v1.0.3-5-ga05aca3", or the package.json version with no git. */
  display: string | null
  commit: string | null
  channel: 'release' | 'dev' | 'unknown'
}

export type Locale = 'en' | 'pt-BR' | 'es'

/** What the user picked in Settings: an explicit locale, or browser detection. */
export type LocalePref = Locale | 'auto'

export interface AppConfig {
  filesDir: string
  locale: LocalePref
}

export interface AiStatus {
  provider: string
  model: string
  baseUrl: string
  ok: boolean
  error?: string
  models?: string[]
  /** The startup read of the catalog into a local model — minutes of silence, with a name. */
  warm?: {
    state: 'idle' | 'warming' | 'ready' | 'failed'
    model: string | null
    elapsedSec: number | null
    seconds: number | null
    error: string | null
  }
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

/** An algorithm the assistant built, validated by running it, and saved. */
export interface AssistantAlgorithm {
  id: number
  name: string
  className: string
  displayName: string
  input: string
  output: string | null
}

export interface ChatHandlers {
  onDelta: (delta: string) => void
  /** Final text with the save block stripped out. */
  onReplace: (text: string) => void
  onSaved: (saved: AssistantAlgorithm) => void
  onSaveError: (message: string) => void
  onError: (message: string) => void
}

/** The shells DCT runs a hook with: bash, sh, expect, PowerShell, delegated PowerShell. */
export type HookShell = 'bash' | 'shell' | 'expect' | 'ps' | 'psd'

/** A hook saved here: a script, what it is for, and how to try it. */
export interface Hook {
  id: number
  name: string
  description: string
  shell: HookShell
  command: string
  /** Base names of the credential variables DCT sets (<BASE>_USER, <BASE>_PASSWORD…). */
  credentials: string[]
  /** Test values for a run on this machine, credentials' included — kept here only, never sent to DCT. */
  variables: HookVariable[]
  /** The hook wizard's plan, as JSON, when the wizard wrote the script. */
  template: string | null
  delphix_id: string | null
  delphix_origin: string | null
  created_at: string
  updated_at: string
}

/** A test value for a run on this machine. */
export interface HookVariable {
  name: string
  value: string
  /** A credential's part (<BASE>_PASSWORD…): shown masked. */
  secret?: boolean
  /** Takes the API key of the Delphix integration when the hook runs, instead of a value. */
  fromSettings?: boolean
}

/** What the hook wizard fills its fields from. Lists are empty without a DCT integration. */
export interface HookWizardOptions {
  target: 'dct' | 'engine' | null
  dctUrl: string
  insecure: boolean
  policies: Array<{ id: string; name: string }>
  orchestrators: Array<{ id: string; name: string }>
  error?: string
}

/** Which interpreters this machine has, by shell; null where a shell cannot run here. */
export interface HookRuntime {
  platform: string
  native: HookShell
  shells: Record<HookShell, string | null>
}
