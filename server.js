const express = require('express');
const { spawn, execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const ai = require('./ai');
const delphix = require('./delphix');
const dct = require('./dct');
const { presetBundle } = require('./preset-bundle');
const mountHooks = require('./hooks');

const app = express();
app.use(express.json());
const DIST = path.join(__dirname, 'frontend', 'dist');
app.use(express.static(DIST));

// ── Version ───────────────────────────────────────────────────────────────────

/**
 * What version this is, resolved once at startup.
 *
 * The git tag is the authority, not package.json: the installer checks out
 * `--depth 1 --branch vX.Y.Z` detached and `update` fetches the tag by name, so an installed
 * tree always carries the exact tag it was installed from. package.json has to be bumped by
 * hand and has already drifted once, so it is only the fallback — for a zip download, or a
 * fork that has never tagged.
 *
 * Nothing here touches the network. The version shown is the one on disk; there is no check
 * for a newer release, deliberately — the tool does not call home.
 */
function detectVersion() {
  const pkgVersion = (() => {
    try {
      return JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version || null;
    } catch { return null; }
  })();

  // An install made from a release archive has no .git: release.json says what it is.
  try {
    const release = JSON.parse(fs.readFileSync(path.join(__dirname, 'release.json'), 'utf8'));
    if (release.tag) return { display: release.tag, commit: String(release.commit ?? '').slice(0, 7) || null, channel: 'release' };
  } catch { /* a checkout */ }

  const git = (...args) => execFileSync('git', ['-C', __dirname, ...args],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }).trim();

  try {
    const commit = git('rev-parse', '--short', 'HEAD');

    // On a release tag exactly: that tag is the version. --dirty still matters here — a tree
    // sitting on the tag with edits on top is not that release, and claiming it is would send
    // a bug report chasing code the reporter does not actually have.
    try {
      const tag = git('describe', '--tags', '--exact-match', '--dirty');
      if (!tag.endsWith('-dirty')) return { display: tag, commit, channel: 'release' };
      return { display: tag, commit, channel: 'dev' };
    } catch { /* not sitting on a tag — fall through to the development form */ }

    // Otherwise the nearest tag plus the distance from it, which says "ahead of v1.0.3"
    // rather than pretending to be a release. --always keeps this working before the first tag.
    let described = null;
    try { described = git('describe', '--tags', '--always', '--dirty'); } catch { /* no tags at all */ }
    return { display: described || commit, commit, channel: 'dev' };
  } catch {
    // No git, or not a checkout: a zip download, or git missing from PATH at runtime.
    return { display: pkgVersion, commit: null, channel: 'unknown' };
  }
}

const VERSION = detectVersion();

/** Never fails and never blocks: VERSION was resolved at startup. */
app.get('/api/version', (req, res) => res.json(VERSION));

// ── Config ────────────────────────────────────────────────────────────────────

// The masking key is a project constant, not a setting: it is deliberately not exposed
// through /api/config and cannot be changed from the UI. Every deterministic algorithm
// derives its output from it, so changing it changes every masked value the tool produces
// — including the pairs printed in the reference guide. See the internal repository's
// documentation for what this key is and why it is fixed.
const MASKING_KEY = 'delphix-default-key';

const DEFAULT_CONFIG = {
  filesDir: path.join(__dirname, 'test-files'),
  // 'auto' | 'en' | 'pt-BR' | 'es' — 'auto' lets the browser language decide.
  locale: 'auto',
  ...ai.DEFAULTS,
  ...delphix.DEFAULTS,
};

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// ── Paths ─────────────────────────────────────────────────────────────────────

const LIB_DIR = path.join(__dirname, 'lib');
const RUNNER_JAR = path.join(__dirname, 'java-runner', 'AlgorithmRunner.jar');

// The jars are NOT distributed with this repository — they are Delphix product files.
// Ask Delphix for the Masking Devkit (SDK) and copy these into lib/. Matching is by
// prefix, so any SDK version works; see the "Delphix libraries" section in the README.
const REQUIRED_JARS = [
  'delphix-algorithm-plugin', 'masking-extensibility-api',
  'jackson-annotations', 'jackson-core', 'jackson-databind',
  'jackson-datatype-jdk8', 'jackson-datatype-jsr310', 'jackson-module-jsonSchema',
  'guava', 'failureaccess', 'ant-', 'commons-codec', 'commons-compiler',
  'commons-lang-', 'janino',
];

function listJars() {
  if (!fs.existsSync(LIB_DIR)) return [];
  return fs.readdirSync(LIB_DIR).filter(f => f.endsWith('.jar')).sort();
}

/** Required jar prefixes with nothing in lib/ matching them. */
function missingJars() {
  const jars = listJars();
  return REQUIRED_JARS.filter(prefix => !jars.some(j => j.startsWith(prefix)));
}

/** The plugin jar is whichever delphix-algorithm-plugin-*.jar was dropped in lib/. */
function findPluginJar() {
  if (process.env.DLPX_PLUGIN_JAR) return process.env.DLPX_PLUGIN_JAR;
  const jar = listJars().find(f => f.startsWith('delphix-algorithm-plugin'));
  return jar ? path.join(LIB_DIR, jar) : null;
}

const SETUP_HINT =
  'The Delphix jars are missing from lib/. They are not distributed with this repository: '
  + 'request the Masking Devkit (SDK) from Delphix and copy the jars listed in the README '
  + '("Delphix libraries") into lib/.';

function buildClasspath() {
  const jars = listJars().map(f => path.join(LIB_DIR, f));
  // path.delimiter, never a literal ':' — Windows separates classpath entries with ';' and
  // reads a ':' joined path as one bogus entry, so every command fails with the runner class
  // not found.
  return [RUNNER_JAR, ...jars].join(path.delimiter);
}

// ── Java runner ───────────────────────────────────────────────────────────────

function runJava(request) {
  return new Promise((resolve, reject) => {
    const pluginJar = findPluginJar();
    if (!pluginJar) return reject(new Error(SETUP_HINT));

    const cp = buildClasspath();
    const proc = spawn('java', [
      `-Dplugin.jar=${pluginJar}`,
      // Where the runner looks for a lookup file whose configuration names one held by a
      // Masking Engine — an imported algorithm carries the reference, never the contents.
      `-Dfiles.dir=${path.resolve(__dirname, readConfig().filesDir)}`,
      '-cp', cp,
      'AlgorithmRunner'
    ]);

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', d => stdout += d);
    proc.stderr.on('data', d => stderr += d);

    proc.on('close', code => {
      if (!stdout.trim()) {
        return reject(new Error(stderr.trim() || `Java process exited with code ${code}`));
      }
      try {
        resolve(JSON.parse(stdout.trim()));
      } catch {
        reject(new Error(`Invalid JSON from runner: ${stdout.trim()}`));
      }
    });

    proc.on('error', err => reject(new Error(`Failed to start Java: ${err.message}`)));

    proc.stdin.write(JSON.stringify(request));
    proc.stdin.end();
  });
}

// ── Database ──────────────────────────────────────────────────────────────────

const DB_PATH = path.join(__dirname, 'db', 'algorithms.db');
const LEGACY_DB_PATH = path.join(__dirname, 'db', 'tests.db');
ensureDir(path.dirname(DB_PATH));

// The file used to be tests.db, from when a saved configuration was called a test. Aligning the
// vocabulary with Delphix — a framework is configured into an algorithm — renamed it. An existing
// install is moved rather than left behind, which would silently start it with an empty list.
if (!fs.existsSync(DB_PATH) && fs.existsSync(LEGACY_DB_PATH)) {
  fs.renameSync(LEGACY_DB_PATH, DB_PATH);
  console.log('  ↻  db/tests.db renamed to db/algorithms.db');
}

const db = new DatabaseSync(DB_PATH);

// Same rename, one level down: the table and the column that names the plugin class.
// ALTER TABLE keeps the rows, so nothing has to be re-imported from the engine.
const tableNames = db.prepare(
  `SELECT name FROM sqlite_master WHERE type = 'table'`).all().map((r) => r.name);
if (tableNames.includes('saved_tests') && !tableNames.includes('saved_algorithms')) {
  db.exec('ALTER TABLE saved_tests RENAME TO saved_algorithms');
  const cols = db.prepare(`SELECT name FROM pragma_table_info('saved_algorithms')`)
    .all().map((r) => r.name);
  if (cols.includes('algorithm') && !cols.includes('framework')) {
    db.exec('ALTER TABLE saved_algorithms RENAME COLUMN algorithm TO framework');
  }
  console.log('  ↻  saved_tests migrated to saved_algorithms');
}

// The database holds the engine password and the AI keys in the clear, so it must not be
// readable by other accounts on the machine. This is the protection that actually applies to
// a local tool — the same posture as ~/.aws/credentials or ~/.npmrc. Encrypting the file with
// a key that lives beside it would obscure the values without protecting them.
try {
  fs.chmodSync(DB_PATH, 0o600);
} catch (err) {
  console.warn(`  ⚠  Could not restrict permissions on ${DB_PATH}: ${err.message}`);
}

db.exec(`
  CREATE TABLE IF NOT EXISTS config (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS domains (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    -- The identity, as on the engine, where it travels in the URL path and cannot be renamed.
    name      TEXT NOT NULL UNIQUE,
    -- Both are algorithmName values, exactly as the engine stores them: a domain is a name
    -- and two references. Kept as text, not a foreign key, because a domain may point at a
    -- built-in the engine has and this machine does not.
    default_algorithm    TEXT NOT NULL DEFAULT '',
    default_tokenization TEXT NOT NULL DEFAULT '',
    delphix_origin       TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS classifiers (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    -- Unique, as on the engine — but not identity there: the engine renames a classifier in
    -- place and identifies it by delphix_id.
    name        TEXT NOT NULL UNIQUE,
    -- PATH | TYPE | REGEX | LIST. Fixed once created, as the engine keeps it.
    framework   TEXT NOT NULL,
    -- The domain the classifier votes for, by name; text for the same reason a domain's
    -- algorithm is text: it may exist only on the engine.
    domain_name TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    config      TEXT NOT NULL DEFAULT '{}',
    delphix_id     INTEGER,
    delphix_origin TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS profile_sets (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    -- Unique here and on the engine; like a classifier, the engine renames it in place and
    -- identifies it by delphix_id.
    name        TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    -- The confidence a domain must reach, 1-100, for a profiling job to assign it. The engine
    -- falls back to its own asdd/DefaultAssignmentThreshold when a set carries none.
    assignment_threshold INTEGER NOT NULL DEFAULT 80,
    delphix_id     INTEGER,
    delphix_origin TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  -- Which classifiers a set runs. The engine holds the same thing as classifierIds[]; here it is
  -- a table so deleting a classifier cannot leave an id behind that points at nothing.
  CREATE TABLE IF NOT EXISTS profile_set_classifiers (
    profile_set_id INTEGER NOT NULL,
    classifier_id  INTEGER NOT NULL,
    PRIMARY KEY (profile_set_id, classifier_id)
  );
  CREATE TABLE IF NOT EXISTS saved_algorithms (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    name      TEXT NOT NULL,
    framework TEXT NOT NULL,
    display_name TEXT NOT NULL,
    config    TEXT NOT NULL DEFAULT '{}',
    input     TEXT NOT NULL DEFAULT '',
    key_value TEXT NOT NULL DEFAULT '',
    output    TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )
`);

// Where this algorithm lives on a Delphix engine, when it came from one or was pushed to one.
// Kept as its own migration so existing databases gain the columns without being recreated.
for (const [col, decl] of [
  ['delphix_name', 'TEXT'],       // algorithmName on the engine — exporting again updates it
  ['delphix_origin', 'TEXT'],     // the engine's API root, so a name is not reused across engines
]) {
  const has = db.prepare(`SELECT COUNT(*) AS n FROM pragma_table_info('saved_algorithms') WHERE name = ?`).get(col);
  if (!has.n) db.exec(`ALTER TABLE saved_algorithms ADD COLUMN ${col} ${decl}`);
}

// The files this tool has put in each engine's upload store, by content, so sending the same file
// again reuses its address instead of piling up copies there. Only a shortcut: an entry is used
// after the engine confirms the address still resolves.
// Every upload, by address. engine_uploads keeps one address per content and name, which is all
// an engine needs (it lets any object name any upload); DCT ties an upload to the object that
// named it, so two classifiers reading one list hold two addresses, and each must find its own.
db.exec(`
  CREATE TABLE IF NOT EXISTS upload_refs (
    origin     TEXT NOT NULL,
    reference  TEXT NOT NULL,
    sha256     TEXT NOT NULL,
    name       TEXT NOT NULL,
    PRIMARY KEY (origin, reference)
  )
`);
// What a preset sent to each Delphix destination, kept after the row here is gone. Loading a new
// version, switching packs or unloading deletes rows here, and the link to Delphix with them; this
// is how the cleanup still knows what the preset left there (issue #20). `ref` is how Delphix
// knows the object: the name of an algorithm or data class, the id of a classifier or policy.
db.exec(`
  CREATE TABLE IF NOT EXISTS delphix_sent (
    origin      TEXT NOT NULL,
    kind        TEXT NOT NULL,
    ref         TEXT NOT NULL,
    name        TEXT NOT NULL,
    preset_id   TEXT NOT NULL,
    preset_item TEXT,
    sent_at     TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (origin, kind, ref)
  )
`);

/** Notes that a preset's row went to Delphix as `ref`. Rows that are not a preset's are the user's: not noted. */
function recordSent(origin, kind, ref, name, row) {
  if (!row?.preset_id || ref == null || ref === '') return;
  db.prepare(`
    INSERT INTO delphix_sent (origin, kind, ref, name, preset_id, preset_item) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(origin, kind, ref) DO UPDATE SET name = excluded.name, preset_id = excluded.preset_id,
      preset_item = excluded.preset_item, sent_at = datetime('now')
  `).run(origin, kind, String(ref), name, row.preset_id, row.preset_item ?? null);
}

db.exec(`
  CREATE TABLE IF NOT EXISTS engine_uploads (
    origin     TEXT NOT NULL,
    sha256     TEXT NOT NULL,
    name       TEXT NOT NULL,
    reference  TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (origin, sha256, name)
  )
`);

// ── Config helpers (DB-backed) ────────────────────────────────────────────────

// A secret may come from the environment instead of the database, for anyone who would rather
// not have it on disk at all. The names are namespaced so nothing is adopted by accident.
const SECRET_ENV = {
  'delphix.password': 'DLPX_ENGINE_PASSWORD',
  'delphix.apiKey': 'DLPX_DCT_API_KEY',
  'ai.anthropic.apiKey': 'DLPX_AI_ANTHROPIC_KEY',
  'ai.gemini.apiKey': 'DLPX_AI_GEMINI_KEY',
  'ai.openai.apiKey': 'DLPX_AI_OPENAI_KEY',
  'ai.copilot.apiKey': 'DLPX_AI_COPILOT_KEY',
};

/** Which secrets the environment is currently supplying. */
function fromEnv() {
  const out = {};
  for (const [key, name] of Object.entries(SECRET_ENV)) {
    if (process.env[name]) out[key] = process.env[name];
  }
  return out;
}

/** Config as it is on disk — no environment overlay. This is what may be written back. */
function readStoredConfig() {
  const rows = db.prepare('SELECT key, value FROM config').all();
  const stored = Object.fromEntries(rows.map(r => [r.key, r.value]));
  delete stored.globalKey;   // left over from when the key was editable; the constant wins
  return { ...DEFAULT_CONFIG, ...stored };
}

/**
 * Config as the app should use it. The environment wins over the database, which is how a
 * secret is kept off disk entirely — so this must never be the basis of a write, or the
 * value it was meant to keep out of the file would be saved straight into it.
 */
function readConfig() {
  return { ...readStoredConfig(), ...fromEnv() };
}

function writeConfig(config) {
  const stmt = db.prepare('INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(config)) stmt.run(k, String(v));
}

// The key used to be an editable setting; drop any value older installs stored.
db.prepare("DELETE FROM config WHERE key = 'globalKey'").run();

ensureDir(path.resolve(__dirname, readConfig().filesDir));

// ── API Routes ────────────────────────────────────────────────────────────────

// Config
const KEY_MASK = '\u2022'.repeat(8);
const isApiKey = (k) =>
  (k.startsWith('ai.') && k.endsWith('.apiKey')) || k === 'delphix.password' || k === 'delphix.apiKey';

/** Replaces stored API keys with a mask, plus a `<key>.set` flag so the UI can show state. */
function publicConfig(config) {
  const env = fromEnv();
  const out = {};
  for (const [k, v] of Object.entries(config)) {
    if (isApiKey(k)) {
      out[k] = v ? KEY_MASK : '';
      out[`${k}.set`] = Boolean(v);
      // Saving over an environment-provided secret would have no effect; the UI says so.
      if (env[k]) out[`${k}.fromEnv`] = SECRET_ENV[k];
    } else {
      out[k] = v;
    }
  }
  return out;
}

app.get('/api/config', (req, res) => {
  res.json(publicConfig(readConfig()));
});

app.put('/api/config', (req, res) => {
  const current = readStoredConfig();   // never readConfig(): env secrets must not be persisted
  const patch = {};
  for (const [k, v] of Object.entries(req.body)) {
    if (k === 'globalKey') continue;               // constant, never settable
    if (k.endsWith('.set') || k.endsWith('.fromEnv')) continue;   // read-only UI flags
    if (SECRET_ENV[k] && process.env[SECRET_ENV[k]]) continue;    // the environment owns it
    if (isApiKey(k) && v === KEY_MASK) continue;   // untouched masked field
    patch[k] = v;
  }
  const updated = { ...current, ...patch };
  const warmKeys = ['aiProvider', 'ai.ollama.model', 'ai.ollama.baseUrl', 'ai.ollama.numCtx'];
  // keepAlive is deliberately not here: it changes how long the model lingers, not the prompt.
  const rewarm = warmKeys.some((k) => k in patch && patch[k] !== current[k]);
  writeConfig(updated);
  ensureDir(path.resolve(__dirname, updated.filesDir));
  // A model the user just switched to is cold, and the wait is the same minutes it is at
  // startup. Start it now so the chat's indicator has something true to show.
  if (rewarm) buildCatalogCached().then(warmProvider, () => {});
  res.json(publicConfig(readConfig()));
});

// ── AI assistant ─────────────────────────────────────────────────────────────

// The catalog needs one JVM fork per framework, so it is built once and reused.
// Warmed in the background at startup so the first chat message isn't slow.
const buildCatalogCached = () => ai.buildCatalog(runJava);

// Local models are not given the algorithm-writing button — see buildSystemPrompt. This lives in
// one place because the warm-up and the chat must build a byte-identical prompt: a prefix that
// differs by one character is a cache miss, and a cache miss here costs minutes.
const canSaveWith = (cfg) => cfg.id !== 'ollama';
const systemFor = (cfg, catalog) => ai.buildSystemPrompt(catalog, { canSave: canSaveWith(cfg) });
buildCatalogCached().then(
  (c) => {
    console.log(`AI: framework catalog ready (${(c.length / 1024).toFixed(0)} KB)`);
    warmProvider(c);
  },
  (err) => console.warn(`AI: could not build the framework catalog — ${err.message}`)
);

// What the warm-up is doing right now, so the UI can say so. Minutes of silence before the
// first answer look exactly like a hung app, and the user has no way to tell the difference
// from the outside - this is what lets the chat say "loading the model", not "…".
const warmth = {
  state: 'idle', model: null, startedAt: null, ms: null, promptTokens: null, error: null,
  // What is being warmed, not just which model: num_ctx and the endpoint decide the cache as
  // much as the name does, so a change to either has to start over. Kept with the controller
  // that cancels the run it belongs to.
  key: null, controller: null,
};

/** Everything that invalidates Ollama's cached prefix, as one comparable string. */
const warmKeyOf = (cfg) => `${cfg.baseUrl}|${cfg.model}|${cfg.numCtx}`;

/**
 * Reads the system prompt into a local model before anyone asks a question. On a machine
 * without a GPU that pass costs minutes - the catalog is ~12k tokens - and it is paid once
 * per loaded model rather than once per question, so paying it here means the first question
 * is answered at the same speed as the tenth. Best effort by design: Ollama may not be
 * running, and that is the status card's job to report, not a reason to hold up the server.
 */
function warmProvider(catalog) {
  const cfg = ai.providerSettings(readConfig(), readConfig().aiProvider);
  if (cfg.id !== 'ollama') {
    Object.assign(warmth, { state: 'idle', model: null, startedAt: null, error: null });
    return;
  }
  const key = warmKeyOf(cfg);
  if (warmth.state === 'warming' && warmth.key === key) return;
  // A warm-up already running for different settings is now heating the wrong thing, and it
  // would hold a core for minutes doing it. Drop it.
  if (warmth.state === 'warming') warmth.controller?.abort();
  const controller = new AbortController();
  Object.assign(warmth, {
    state: 'warming', model: cfg.model, startedAt: Date.now(), ms: null, promptTokens: null,
    error: null, key, controller,
  });
  console.log(`AI: warming ${cfg.model} …`);
  ai.warmOllama({ cfg, system: systemFor(cfg, catalog), signal: controller.signal }).then(
    ({ ms, promptTokens }) => {
      if (warmth.key !== key) return;   // superseded by a newer warm-up
      Object.assign(warmth, { state: 'ready', ms, promptTokens });
      console.log(`AI: ${cfg.model} warm in ${(ms / 1000).toFixed(1)}s`
        + `${promptTokens ? ` (${promptTokens} prompt tokens cached)` : ''}`);
    },
    (err) => {
      if (warmth.key !== key) return;   // cancelled on purpose, or superseded
      Object.assign(warmth, { state: 'failed', error: err.message });
      console.warn(`AI: could not warm ${cfg.model} — ${err.message}`);
    }
  );
}

/** The warm-up as the UI needs it: state, which model, and how long it has been going. */
function warmStatus() {
  return {
    state: warmth.state,
    model: warmth.model,
    elapsedSec: warmth.state === 'warming' && warmth.startedAt
      ? Math.round((Date.now() - warmth.startedAt) / 1000)
      : null,
    seconds: warmth.ms != null ? Math.round(warmth.ms / 1000) : null,
    error: warmth.error,
  };
}

app.get('/api/ai/status', async (req, res) => {
  const config = readConfig();
  const cfg = ai.providerSettings(config, config.aiProvider);
  const status = await ai.probe(cfg);
  res.json({ provider: cfg.id, model: cfg.model, baseUrl: cfg.baseUrl, ...status, warm: warmStatus() });
});

/** Runs the algorithm the model proposed; only a configuration that actually masks gets saved. */
async function validateAndSave(spec) {
  if (!spec || typeof spec !== 'object') return { error: 'Malformed algorithm block.' };
  const { name, className, config, testInput } = spec;
  if (!name || !className) return { error: 'The algorithm block is missing name or className.' };

  const list = await runJava({ command: 'list' });
  const fw = list.find((f) => f.className === className)
    || list.find((f) => f.className.split('.').pop() === String(className).split('.').pop());
  if (!fw) return { error: `Unknown framework: ${className}` };

  // Without a value to mask there is no validation: every framework "runs" on an empty string,
  // so a configuration that solves nothing would be saved as if the runner had approved it.
  // A model that omits testInput has skipped the only step that can tell right from plausible.
  const input = typeof testInput === 'string' ? testInput.trim() : '';
  if (!input) {
    return { error: 'The algorithm block has no testInput, so the configuration could not be '
      + 'validated. Ask the assistant again, requesting a sample value to test with.' };
  }
  let result;
  try {
    result = await runJava({ command: 'mask', framework: fw.className, config: config || {}, input, key: MASKING_KEY });
  } catch (err) {
    return { error: `The configuration failed to run: ${err.message}` };
  }
  if (result.error) return { error: `The configuration failed to run: ${result.error}` };

  const stmt = db.prepare(`
    INSERT INTO saved_algorithms (name, framework, display_name, config, input, key_value, output)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const info = stmt.run(name, fw.className, fw.displayName,
    JSON.stringify(config || {}), input, MASKING_KEY, result.output ?? null);
  return {
    saved: {
      id: Number(info.lastInsertRowid), name, className: fw.className,
      displayName: fw.displayName, input, output: result.output ?? null,
    },
  };
}

/**
 * Asks the model for the configuration again, this time with the framework's schema constraining
 * what it is able to emit. Returns a new spec, or null when there is nothing better to try.
 */
async function repairSpec(spec, error, messages, cfg, signal) {
  const list = await runJava({ command: 'list' });
  const fw = list.find((f) => f.className === spec.className);
  if (!fw) return null;   // an unknown className is not a configuration problem
  let schema;
  try {
    ({ schema } = await runJava({ command: 'schema', framework: fw.className }));
  } catch {
    return null;
  }
  const lastUser = [...messages].reverse().find((m) => m.role === 'user');
  const config = await ai.repairConfig({
    cfg, schema, framework: fw.displayName,
    request: lastUser ? lastUser.content : '',
    badConfig: spec.config || {}, error, signal,
  });
  return config ? { ...spec, config } : null;
}

app.post('/api/chat', async (req, res) => {
  const config = readConfig();
  const cfg = ai.providerSettings(config, config.aiProvider);
  const messages = Array.isArray(req.body.messages) ? req.body.messages : [];

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  // Abort on client disconnect. This must listen on the response: on the request,
  // 'close' fires as soon as the POST body has been consumed.
  const controller = new AbortController();
  res.on('close', () => controller.abort());

  try {
    const catalog = await buildCatalogCached();
    const full = await ai.streamChat({
      cfg,
      system: systemFor(cfg, catalog),
      messages: messages.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content ?? '') })),
      onDelta: (delta) => send('delta', { delta }),
      signal: controller.signal,
    });

    const { spec, text, parseError } = ai.extractSaveBlock(full);
    if (text !== full) send('replace', { text });
    if (parseError) send('warn', { message: 'The assistant emitted an algorithm block that was not valid JSON.' });
    if (spec && !canSaveWith(cfg)) {
      // The prompt never taught it this, but a model that emits the block anyway must not reach
      // the database. The text has already had the block stripped out of it by extractSaveBlock.
      send('warn', { message: 'This assistant recommends a configuration but does not create it. '
        + 'Pick the algorithm in the sidebar and fill in the values it gave you.' });
    } else if (spec) {
      let outcome = await validateAndSave(spec);
      // One retry, and only for a local model: the runner's rejection plus the algorithm's own
      // schema as a decoding grammar is a far better brief than the catalog was. Costs nothing
      // when the first configuration already runs.
      if (outcome.error && cfg.id === 'ollama') {
        const repaired = await repairSpec(spec, outcome.error, messages, cfg, controller.signal);
        if (repaired) {
          send('warn', { message: 'The first configuration did not run; retried it against the algorithm schema.' });
          outcome = await validateAndSave(repaired);
        }
      }
      send(outcome.error ? 'save-error' : 'saved', outcome.error ? { message: outcome.error } : outcome.saved);
    }
    send('done', {});
  } catch (err) {
    if (!controller.signal.aborted) send('error', { message: err.message });
  }
  res.end();
});

/**
 * Whether the Delphix libraries are in place. Without them nothing in the app works — no
 * framework list, no masking, no assistant — so the UI blocks on this rather than rendering an
 * empty sidebar and leaving the user to guess.
 */
app.get('/api/setup', (req, res) => {
  const missing = missingJars();
  res.json({
    ready: missing.length === 0,
    missing,
    libDir: LIB_DIR,
    required: REQUIRED_JARS.length,
    found: listJars().length,
  });
});

// ── Delphix engine ────────────────────────────────────────────────────────────

/** Tolerates rows saved before and after the double-serialisation fix, like the frontend does. */
function parseStoredConfig(raw) {
  try {
    const first = JSON.parse(raw || '{}');
    return typeof first === 'string' ? JSON.parse(first) : (first ?? {});
  } catch {
    return {};
  }
}


const delphixCfg = () => delphix.settings(readConfig());

const hooks = mountHooks(app, { db, delphix, delphixCfg, ai, readConfig });

/** Reports whether the configured engine is reachable and the credentials work. */
app.get('/api/delphix/status', async (req, res) => {
  const cfg = delphixCfg();
  res.json({ configured: delphix.isConfigured(cfg), ...(await delphix.probe(cfg)) });
});

/**
 * Tries credentials that have not been saved yet, so "test connection" answers about what is
 * on screen. A blank password means "keep the stored one" — the form shows a mask, never the
 * real value, so it has nothing to send back.
 */
app.post('/api/delphix/test', async (req, res) => {
  const stored = readConfig();
  const cfg = delphix.settings({
    ...stored,
    'delphix.target': req.body.target ?? stored['delphix.target'],
    'delphix.apiKey': req.body.apiKey || stored['delphix.apiKey'],
    'delphix.baseUrl': req.body.baseUrl ?? stored['delphix.baseUrl'],
    'delphix.username': req.body.username ?? stored['delphix.username'],
    'delphix.password': req.body.password || stored['delphix.password'],
    'delphix.allowSelfSigned': String(req.body.allowSelfSigned ?? stored['delphix.allowSelfSigned']),
  });
  res.json({ configured: delphix.isConfigured(cfg), ...(await delphix.probe(cfg)) });
});

/**
 * The saved algorithms a push starting at these rows reaches: the algorithms themselves, the two
 * of each domain (a classifier's included) and, through every one, what its configuration names.
 */
function algorithmsReached({ algorithms = [], domains = [], classifiers = [] }) {
  const algorithmNamed = db.prepare('SELECT * FROM saved_algorithms WHERE name = ?');
  const domainNamed = db.prepare('SELECT * FROM domains WHERE name = ?');
  const seen = new Map();
  const visit = (row) => {
    if (!row || seen.has(row.id)) return;
    seen.set(row.id, row);
    for (const name of delphix.algorithmReferenceNames(parseStoredConfig(row.config))) visit(algorithmNamed.get(name));
  };
  const visitDomain = (row) => {
    if (!row) return;
    for (const field of ['default_algorithm', 'default_tokenization']) {
      const name = String(row[field] ?? '').trim();
      if (name) visit(algorithmNamed.get(name));
    }
  };
  for (const row of classifiers) visitDomain(domainNamed.get(row.domain_name));
  for (const row of domains) visitDomain(row);
  for (const row of algorithms) visit(row);
  return [...seen.values()];
}

/**
 * Stops a push before it sends anything when an algorithm it would update is on the other side
 * under another framework — a preset version that rebuilt one (`AR_CODIGO_GEOGRAFICO`, Data
 * Cleansing → Regex Decompose). The engine refuses a new framework on update, and by then the
 * push would have sent half of what it carries. The error names each algorithm, both frameworks
 * and what uses it there; the way out (repoint, delete there, send again) is the user's call.
 *
 * `fresh` is a row being sent under a new name, which creates instead of updating.
 */
async function checkFrameworks(ctx, rows, { fresh = null } = {}) {
  const engine = await ctx.engineAlgorithms();
  const conflicts = [];
  for (const row of rows) {
    const linked = row.delphix_origin === ctx.origin ? row.delphix_name : null;
    if (!linked || row.id === fresh) continue;
    const remote = engine.get(linked);
    const to = delphix.frameworkNameFor(row.framework);
    if (remote?.createdBy && remote.frameworkName && to && remote.frameworkName !== to) {
      conflicts.push({ name: linked, from: remote.frameworkName, to, usedBy: [] });
    }
  }
  if (!conflicts.length) return;

  // What uses each one there. Rule sets may too, but reading every inventory is not worth it here.
  const domains = await delphix.listDomains(ctx.cfg).catch(() => []);
  const remoteAlgorithms = [...new Set(engine.values())].filter((a) => a.createdBy);
  for (const c of conflicts) {
    c.usedBy = [
      ...domains.filter((d) => d.defaultAlgorithmCode === c.name || d.defaultTokenizationCode === c.name)
        .map((d) => d.domainName),
      ...remoteAlgorithms.filter((a) => a.algorithmName !== c.name
        && delphix.algorithmReferenceNames(a.config ?? {}).includes(c.name)).map((a) => a.algorithmName),
    ];
  }
  const [first] = conflicts;
  const err = new Error(`Nothing was sent: "${first.name}" is a ${first.from} algorithm on Delphix and a `
    + `${first.to} algorithm here, and Delphix does not change the framework of an existing algorithm.`
    + (conflicts.length > 1 ? ` ${conflicts.length - 1} more have the same problem.` : ''));
  err.code = 'framework-changed';
  err.conflicts = conflicts;
  throw err;
}

/**
 * Pushes one saved algorithm row to the engine and records where it landed.
 *
 * What it references goes first: every algorithm its configuration names that is this machine's
 * to send, and every file the engine could not otherwise open. The configuration that reaches the
 * engine names them as they end up there; the local row keeps its own addresses, which are the
 * ones that run here.
 *
 * Shared with the domain and classifier exports and with sending everything. Returns what
 * `delphix.saveAlgorithm` returned plus `renamedLocally`.
 */
async function pushAlgorithmRow(ctx, row, { asked = null, description } = {}) {
  if (ctx.done.has(row.id)) return ctx.done.get(row.id);
  if (ctx.visiting.has(row.id)) {
    const err = new Error(`"${row.name}" ends up referencing itself, so there is no order to send it in.`);
    err.code = 'reference-cycle';
    throw err;
  }
  ctx.visiting.add(row.id);
  ctx.onStep?.('algorithm', row.name);
  try {
    const stored = parseStoredConfig(row.config);
    const linked = row.delphix_origin === ctx.origin ? row.delphix_name : null;
    const existingName = asked && asked !== linked ? null : linked;
    const name = asked || linked || String(row.name).trim();
    const renamedLocally = Boolean(existingName && !asked && String(row.name).trim() !== existingName);

    const renames = {};
    for (const reference of delphix.algorithmReferenceNames(stored)) {
      const target = await pushReference(ctx, reference, row.name);
      if (target !== reference) renames[reference] = target;
    }
    const engine = await ctx.engineAlgorithms();
    const current = existingName ? engine.get(existingName)?.config : null;
    const config = await engineReadyFiles(ctx, delphix.rewriteConfig(stored, { algorithms: renames }), current);

    const out = await delphix.saveAlgorithm(ctx.cfg, {
      name, className: row.framework, config, description, existingName,
    });
    db.prepare(`UPDATE saved_algorithms SET delphix_name = ?, delphix_origin = ?,
                updated_at = datetime('now') WHERE id = ?`).run(out.name, ctx.origin, row.id);
    recordSent(ctx.origin, 'algorithm', out.name, out.name, row);
    // Sent from here, so it is the user's — DCT has no username in the settings to say so.
    engine.set(out.name, { algorithmName: out.name, createdBy: ctx.cfg.username || 'helper', config });
    const result = { ...out, renamedLocally };
    ctx.done.set(row.id, result);
    return result;
  } finally {
    ctx.visiting.delete(row.id);
  }
}

app.post('/api/delphix/export/:id', async (req, res) => {
  const cfg = delphixCfg();
  if (!delphix.isConfigured(cfg)) {
    return res.status(400).json({ code: 'not-configured', error: 'No Delphix integration is configured.' });
  }
  const row = db.prepare('SELECT * FROM saved_algorithms WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Saved algorithm not found' });

  // Only update in place when the row came from *this* engine; the same name on a different
  // engine is a different algorithm. The engine refuses a changed algorithmName on update, so
  // a rename can only ever mean a new algorithm: asking for a name different from the linked
  // one is a deliberate "save a copy under this name", and with no name given the linked
  // algorithm is updated and the local rename reported back instead of silently dropped.
  const asked = req.body.name ? String(req.body.name).trim() : null;

  await exportJob(res, cfg, 'algorithm', { id: row.id, name: row.name }, async (ctx) => {
    const linked = row.delphix_origin === ctx.origin ? row.delphix_name : null;
    await checkFrameworks(ctx, algorithmsReached({ algorithms: [row] }),
      { fresh: asked && asked !== linked ? row.id : null });
    const out = await pushAlgorithmRow(ctx, row, { asked, description: req.body.description });
    return {
      mode: out.mode, name: out.name, engine: ctx.origin,
      renamed: Boolean(out.renamed) || out.renamedLocally,
      sent: ctx.sent, skipped: ctx.skipped, uploaded: ctx.uploaded,
    };
  });
});

/** The names currently in filesDir — what an imported algorithm's file references can resolve to. */
function localFileNames() {
  const dir = path.resolve(__dirname, readConfig().filesDir);
  if (!fs.existsSync(dir)) return new Set();
  return new Set(fs.readdirSync(dir).filter((f) => !f.startsWith('.')));
}

/**
 * The engine-held files this configuration needs and filesDir does not have.
 *
 * An algorithm imported from an engine references its uploaded files by an address only the
 * engine can resolve, so the import brings down a configuration that cannot run until a copy
 * of each file exists locally. Reporting it at import time beats letting the first mask fail.
 *
 * `local` is passed in by callers that check a whole list, so one engine listing reads the
 * directory once instead of once per algorithm.
 */
function missingEngineFiles(config, local = localFileNames()) {
  return delphix.engineFileNames(config).filter((name) => !local.has(name));
}

// ── What travels together ─────────────────────────────────────────────────────
//
// Nothing moves between this machine and an engine without what it points at. A classifier
// brings its domain, a domain its two algorithms, an algorithm the algorithms and files its
// configuration names — on the way down as on the way up. The plugin's own instances are the
// exception both ways: the engine and this tool's plugin each already hold them.

const filesDirPath = () => path.resolve(__dirname, readConfig().filesDir);

/** Whether the engine will hand over an algorithm's file: only a Secure Lookup's single list. */
const canDownloadLookup = (a) =>
  a.frameworkName === 'Secure Lookup' && a.frameworkPlugin === 'dlpx-core'
  && delphix.engineFileNames(a.config).length === 1;

/**
 * Copies engine objects down together with everything they reference.
 *
 * What was picked is followed outwards — a classifier's domain, a domain's algorithms, an
 * algorithm's sub-algorithms — and each lands once however many paths reach it. Files come too,
 * into filesDir under their own names: a LIST classifier's lists and a Secure Lookup's lookup
 * file. What cannot come is reported rather than lost: a framework this tool cannot run, a name
 * the engine does not have, a file the engine offers no way to download.
 */
async function importFromEngine(cfg, { algorithms = [], domains = [], classifiers = [], profileSets = [], onProgress = null }) {
  const origin = delphix.origin(cfg);
  const out = { profileSets: [], classifiers: [], domains: [], algorithms: [], skipped: [], downloaded: [], needsFiles: [] };

  // Progress, for the dialog to show. The work is discovered as it goes — a classifier drags its
  // domain, a domain its algorithms — so the total is never known up front: it is always what is
  // finished plus what is still queued, and it grows. `step` is called as an item is taken up,
  // whatever becomes of it, so the count reaches the total even when items are skipped.
  let done = 0;
  const step = (kind, name, queued) => {
    done += 1;
    if (onProgress) onProgress({ kind, name, done, total: done + queued });
  };
  if (onProgress) onProgress({ kind: 'reading', name: null, done: 0, total: 0 });

  const [remoteAlgorithms, remoteDomains, runnable] = await Promise.all([
    delphix.listAlgorithms(cfg), delphix.listDomains(cfg), runJava({ command: 'list' }),
  ]);
  const algorithmByName = new Map(remoteAlgorithms.map((a) => [a.algorithmName, a]));
  const domainByName = new Map(remoteDomains.map((d) => [d.domainName, d]));
  const displayName = new Map(runnable.map((a) => [a.className, a.displayName]));
  const dir = filesDirPath();
  ensureDir(dir);
  const local = localFileNames();

  // Writes each engine file the owner reads that is not here yet, when `fetchFiles` can get it.
  const bringFiles = async (owner, config, fetchFiles) => {
    const missing = [...new Set(delphix.configStrings(config).filter((value) => {
      const name = delphix.engineFileName(value);
      return name && !local.has(path.basename(name));
    }))];
    if (!missing.length) return;
    const fetched = fetchFiles
      ? await fetchFiles().catch((err) => { console.warn(`  ⚠  Could not download the files of "${owner}": ${err.message}`); return []; })
      : [];
    const still = [];
    for (const reference of missing) {
      const name = path.basename(delphix.engineFileName(reference));
      if (local.has(name)) continue;   // two addresses with one file name: the first copy serves both
      const hit = fetched.find((f) => f.reference === reference);
      if (!hit) { still.push(name); continue; }
      fs.writeFileSync(path.join(dir, name), hit.content);
      local.add(name);
      out.downloaded.push(name);
    }
    if (still.length) out.needsFiles.push({ name: owner, files: still });
  };

  const pendingDomains = new Set(domains);
  const pendingAlgorithms = algorithms.map((name) => ({ name, asked: true }));
  // Engine ids are numbers and DCT ids are UUIDs; both are compared as text.
  const pendingClassifiers = new Set(classifiers.map(String));
  // Which engine classifier ids each imported set holds. Resolved to local rows only after the
  // classifiers themselves are in, because that is when they have local ids to point at.
  const memberships = [];

  if (profileSets.length) {
    const sets = await delphix.listProfileSets(cfg);
    const wanted = new Set(profileSets.map(String));
    const picked = sets.filter((s) => wanted.has(String(s.profileSetId)));
    for (const [i, s] of picked.entries()) {
      step('profileSet', s.profileSetName, (picked.length - 1 - i)
        + pendingClassifiers.size + pendingDomains.size + pendingAlgorithms.length);
      const threshold = Number(s.assignmentThreshold) || THRESHOLD_DEFAULT;
      // By the engine id first, since a set renamed there is still the one that was imported.
      const existing = db.prepare('SELECT id, description FROM profile_sets WHERE delphix_id = ? AND delphix_origin = ?').get(s.profileSetId, origin)
        ?? db.prepare('SELECT id, description FROM profile_sets WHERE name = ?').get(s.profileSetName);
      // The engine holds only the first 50 characters. What comes back cut from the text here is
      // the same description, and the whole of it stays; anything else was edited there and wins.
      const description = existing && delphix.engineSetDescription(existing.description) === (s.description ?? '')
        ? existing.description
        : delphix.fromEngineText(s.description);
      let localId;
      try {
        if (existing) {
          db.prepare(`
            UPDATE profile_sets SET name = ?, description = ?, assignment_threshold = ?,
                   delphix_id = ?, delphix_origin = ?, updated_at = datetime('now')
            WHERE id = ?
          `).run(s.profileSetName, description, threshold, s.profileSetId, origin, existing.id);
          localId = existing.id;
        } else {
          localId = db.prepare(`
            INSERT INTO profile_sets (name, description, assignment_threshold, delphix_id, delphix_origin)
            VALUES (?, ?, ?, ?, ?)
          `).run(s.profileSetName, description, threshold, s.profileSetId, origin).lastInsertRowid;
        }
      } catch {
        // Renamed on the engine onto a name another local set holds.
        out.skipped.push({ kind: 'profileSet', name: s.profileSetName, reason: 'name-taken' });
        continue;
      }
      const members = (s.classifierIds ?? []).map(String);
      for (const id of members) pendingClassifiers.add(id);
      memberships.push({ localId, members });
      out.profileSets.push(s.profileSetName);
    }
  }

  if (pendingClassifiers.size) {
    const [list, frameworks] = await Promise.all([delphix.listClassifiers(cfg), delphix.classifierFrameworks(cfg)]);
    const frameworkOf = Object.fromEntries(Object.entries(frameworks).map(([name, id]) => [id, name]));
    const picked = list.filter((c) => pendingClassifiers.has(String(c.classifierId)));
    for (const [i, c] of picked.entries()) {
      step('classifier', c.classifierName, (picked.length - 1 - i) + pendingDomains.size + pendingAlgorithms.length);
      const framework = frameworkOf[c.frameworkId];
      if (!classifierKit.isFramework(framework)) {
        out.skipped.push({ kind: 'classifier', name: c.classifierName, reason: 'unsupported-framework' });
        continue;
      }
      const config = c.classifierConfiguration ?? {};
      // Matched by the engine id first, since a classifier renamed there is still the same one.
      const existing = db.prepare('SELECT id FROM classifiers WHERE delphix_id = ? AND delphix_origin = ?').get(c.classifierId, origin)
        ?? db.prepare('SELECT id FROM classifiers WHERE name = ?').get(c.classifierName);
      try {
        if (existing) {
          db.prepare(`
            UPDATE classifiers SET name = ?, framework = ?, domain_name = ?, description = ?, config = ?,
                   delphix_id = ?, delphix_origin = ?, updated_at = datetime('now')
            WHERE id = ?
          `).run(c.classifierName, framework, c.domainName ?? '', delphix.fromEngineText(c.description), JSON.stringify(config), c.classifierId, origin, existing.id);
        } else {
          db.prepare(`
            INSERT INTO classifiers (name, framework, domain_name, description, config, delphix_id, delphix_origin)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `).run(c.classifierName, framework, c.domainName ?? '', delphix.fromEngineText(c.description), JSON.stringify(config), c.classifierId, origin);
        }
      } catch {
        // Renamed on the engine onto a name another local classifier holds.
        out.skipped.push({ kind: 'classifier', name: c.classifierName, reason: 'name-taken' });
        continue;
      }
      out.classifiers.push(c.classifierName);
      if (c.domainName) pendingDomains.add(c.domainName);
      await bringFiles(c.classifierName, config, () => delphix.classifierFiles(cfg, c.classifierId, config));
    }
  }

  // The sets can only be filled in now: a member is an engine id, and the row it names here has
  // just been created or updated. An id the engine holds but this machine could not take (an
  // unsupported framework) is simply not in the set — and is already named in `skipped`.
  const localByEngineId = new Map(
    db.prepare('SELECT id, delphix_id FROM classifiers WHERE delphix_origin = ? AND delphix_id IS NOT NULL')
      .all(origin).map((r) => [String(r.delphix_id), r.id])
  );
  for (const { localId, members } of memberships) {
    setMembers(localId, members.map((id) => localByEngineId.get(id)).filter((id) => id != null));
  }

  const domainQueue = [...pendingDomains];
  for (const [i, name] of domainQueue.entries()) {
    step('domain', name, (domainQueue.length - 1 - i) + pendingAlgorithms.length);
    const d = domainByName.get(name);
    if (!d) { out.skipped.push({ kind: 'domain', name, reason: 'not-found' }); continue; }
    if (db.prepare('SELECT id FROM domains WHERE name = ?').get(name)) {
      db.prepare(`
        UPDATE domains SET default_algorithm = ?, default_tokenization = ?, delphix_origin = ?, updated_at = datetime('now')
        WHERE name = ?
      `).run(d.defaultAlgorithmCode, d.defaultTokenizationCode, origin, name);
    } else {
      db.prepare(`
        INSERT INTO domains (name, default_algorithm, default_tokenization, delphix_origin) VALUES (?, ?, ?, ?)
      `).run(name, d.defaultAlgorithmCode, d.defaultTokenizationCode, origin);
    }
    out.domains.push(name);
    for (const reference of [d.defaultAlgorithmCode, d.defaultTokenizationCode]) {
      if (reference) pendingAlgorithms.push({ name: reference, asked: false });
    }
  }

  const seen = new Set();
  while (pendingAlgorithms.length) {
    const { name, asked } = pendingAlgorithms.shift();
    if (seen.has(name)) continue;
    seen.add(name);
    step('algorithm', name, pendingAlgorithms.length);
    const a = algorithmByName.get(name);
    if (!a) { out.skipped.push({ kind: 'algorithm', name, reason: 'not-found' }); continue; }
    // A plugin instance reached through a reference is already here, in this tool's plugin.
    if (!asked && !a.createdBy) continue;
    if (!a.className || !displayName.has(a.className)) {
      // Importing it would create a row that can never be tested, so it is named instead.
      out.skipped.push({ kind: 'algorithm', name, reason: 'unsupported-framework', framework: a.frameworkName });
      continue;
    }
    const config = JSON.stringify(a.config ?? {});
    const existing = db.prepare('SELECT id FROM saved_algorithms WHERE delphix_name = ? AND delphix_origin = ?').get(name, origin);
    if (existing) {
      db.prepare(`
        UPDATE saved_algorithms SET name = ?, framework = ?, display_name = ?, config = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(name, a.className, displayName.get(a.className), config, existing.id);
    } else {
      db.prepare(`
        INSERT INTO saved_algorithms (name, framework, display_name, config, input, key_value, output, delphix_name, delphix_origin)
        VALUES (?, ?, ?, ?, '', ?, NULL, ?, ?)
      `).run(name, a.className, displayName.get(a.className), config, MASKING_KEY, name, origin);
    }
    out.algorithms.push(name);
    for (const reference of delphix.algorithmReferenceNames(a.config)) {
      pendingAlgorithms.push({ name: reference, asked: false });
    }
    await bringFiles(name, a.config, canDownloadLookup(a)
      ? async () => {
        const [reference] = delphix.configStrings(a.config).filter((value) => delphix.engineFileName(value));
        return [{ reference, content: await delphix.lookupFile(cfg, name) }];
      }
      : null);
  }
  return out;
}

/** One reply for every import: what was asked for, what came along with it, what could not come. */
function importReply(out, kind, imported) {
  // `all` is the whole engine at once: nothing "came along", because everything was asked for.
  const along = (list, own) => (kind === 'all' || kind === own
    ? list.filter((name) => !imported.includes(name))
    : list);
  return {
    imported,
    related: {
      domains: along(out.domains, 'domains'),
      algorithms: along(out.algorithms, 'algorithms'),
      classifiers: along(out.classifiers, 'classifiers'),
    },
    skipped: out.skipped,
    downloaded: out.downloaded,
    needsFiles: out.needsFiles,
  };
}

/**
 * The sync with the engine running now — bringing everything down, sending everything up, or
 * sending one profile set — or null.
 *
 * Either takes minutes, and neither depends on the request that started it: close the tab and the
 * server carries on. So the job is held here, not in the response, and anyone may follow it —
 * the page that started it, and the same page after a reload, which would otherwise come back to
 * idle buttons over a job still running. Holding one also answers whether a second may start:
 * it may not, since two syncs writing the same rows at once would leave either picture half-true.
 *
 * Events go to every follower as server-sent events: `job` first (which kind, so a follower that
 * did not start it knows what the final reply means), the last `progress` seen, then each new one,
 * and at the end `done` or `error`. A failure has to travel that way: by the time the first item
 * is read the status code is long gone.
 */
let syncJob = null;

function startSyncJob(kind, target = null) {
  const job = { kind, target, progress: null, followers: new Set() };
  job.emit = (event, data) => {
    if (event === 'progress') job.progress = data;
    for (const f of job.followers) f.send(event, data);
  };
  job.finish = (event, data) => {
    if (syncJob === job) syncJob = null;
    for (const f of job.followers) { f.send(event, data); f.res.end(); }
    job.followers.clear();
  };
  syncJob = job;
  return job;
}

/** Opens `res` as an event stream on `job`, caught up to where it is. */
function followSyncJob(job, res) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  send('job', { kind: job.kind, target: job.target });
  if (job.progress) send('progress', job.progress);
  const follower = { send, res };
  job.followers.add(follower);
  // A follower that left — a reload, a closed tab — stops being written to; the job goes on.
  res.on('close', () => job.followers.delete(follower));
}

/** The refusal for a sync asked for while another is running. */
function refuseConcurrentSync(res) {
  return res.status(409).json({ code: 'sync-running', error: 'A sync with Delphix is already running.' });
}

/**
 * Sends one object — a domain, a classifier, a profile set — as the app's sync job.
 *
 * Even one object is rarely one request: a domain brings the algorithms it names, and those their
 * own, so a CURP domain is 29 algorithms and a preset's set is hundreds of objects. Every object
 * taken up is announced by name (`ctx.onStep`), counted against `progress.total` where the caller
 * knows one; without a total the bar just shows what is going up now. `work` returns the reply the
 * editor gets as `done`. Refusals the editor can word itself travel with their code.
 */
async function exportJob(res, cfg, kind, target, work) {
  if (syncJob) return refuseConcurrentSync(res);
  const job = startSyncJob(kind, target);
  followSyncJob(job, res);
  const ctx = exportContext(cfg);
  const progress = { done: 0, total: 0 };
  ctx.onStep = (step, name) => job.emit('progress', { kind: step, name, ...progress });
  try {
    job.finish('done', await work(ctx, progress));
  } catch (err) {
    job.finish('error', {
      message: err.message,
      ...(err.code ? { code: err.code } : {}),
      ...(err.domain ? { domain: err.domain } : {}),
      ...(err.file ? { file: err.file } : {}),
      ...(err.conflicts ? { conflicts: err.conflicts } : {}),
    });
  }
}

/**
 * The state of one push to the engine, so everything it drags along goes once: the engine's
 * algorithms and upload store (each read once, on first need) and what has been sent so far.
 */
function exportContext(cfg) {
  let engineAlgorithms = null;
  let uploadStore = null;
  return {
    cfg,
    origin: delphix.origin(cfg),
    sent: [],        // referenced algorithms pushed along, in order
    skipped: [],     // referenced names left as they are, and why
    uploaded: [],    // files put in the upload store
    done: new Map(),
    // Domains and classifiers already sent in this push, by row id. Sending everything means the
    // same domain is reached by dozens of classifiers; without this each one would PUT it again.
    domainsDone: new Map(),
    classifiersDone: new Map(),
    visiting: new Set(),
    uploads: new Map(),
    // Told of each object as it is taken up, dragged-along ones included — they are most of the
    // time a push takes (a CURP domain brings 29 algorithms), so a bar that named only what was
    // asked for would sit still through the slow part.
    onStep: null,
    // Delphix names some built-ins differently from the plugin ("CreditCard" for "Credit Card",
    // on an engine as on DCT), so a built-in is also found by its alias — see remoteIndex().
    engineAlgorithms: () => (engineAlgorithms ??= delphix.listAlgorithms(cfg).then(remoteIndex)),
    uploadStore: () => (uploadStore ??= delphix.uploadedFiles(cfg)),
  };
}

/**
 * Sends the algorithm a reference names, when it is this machine's to send, and returns the name
 * to reference on the engine.
 *
 * Left as they are: a plugin instance on the engine (read-only there — `PUT` is refused — and
 * already correct), and a name only the engine holds. A name neither side holds stops the push:
 * the engine would refuse what references it, with an error about the wrong object.
 */
async function pushReference(ctx, name, owner) {
  // A built-in is referenced by the name it has there, which may not be the name written here
  // (`dlpx-core:Credit Card` is `CreditCard` on an engine).
  const skip = (reason, target = name) => {
    if (!ctx.skipped.some((s) => s.name === name)) ctx.skipped.push({ name, reason });
    return target;
  };
  const engine = await ctx.engineAlgorithms();
  const row = db.prepare('SELECT * FROM saved_algorithms WHERE name = ?').get(name);
  // By alias only what is written as a built-in, or what this machine does not hold: an
  // algorithm of the user's that happens to look like a built-in ("Credit_Card") is still sent.
  const remote = engine.get(name)
    ?? (!row || isBuiltinName(name) ? remoteBuiltin(engine, name) : undefined);
  if (remote && !remote.createdBy) return skip('engine-owned', remote.algorithmName);
  if (!row) {
    if (remote) return skip('not-local');
    const err = new Error(`"${owner}" references the algorithm "${name}", which neither this machine nor Delphix has.`);
    err.code = 'reference-missing';
    throw err;
  }
  const already = ctx.done.has(row.id);
  try {
    const out = await pushAlgorithmRow(ctx, row);
    if (!already) ctx.sent.push({ name: out.name, mode: out.mode });
    return out.name;
  } catch (err) {
    if (err.code) throw err;
    const failure = new Error(`"${owner}" was not sent: "${name}", which it references, could not be. ${err.message}`);
    failure.code = 'reference-failed';
    throw failure;
  }
}

/**
 * The algorithms on the other side, by name, and their built-ins also by alias: the name compared
 * without the `dlpx-core:` prefix, spaces or case. An engine lists no aliases of its own, and
 * names some built-ins its own way — `CreditCard` for the plugin's `dlpx-core:Credit Card`.
 * Built-ins without "Legacy" claim an alias first, and an alias never displaces another.
 */
function remoteIndex(list) {
  const index = new Map(list.map((a) => [a.algorithmName, a]));
  const builtins = list.filter((a) => !a.createdBy)
    .sort((a, b) => /^(dlpx-core:)?legacy\s/i.test(a.algorithmName) - /^(dlpx-core:)?legacy\s/i.test(b.algorithmName));
  for (const a of builtins) {
    for (const alias of new Set([dct.builtinKey(a.algorithmName), ...(a.aliases ?? [])])) {
      if (!index.has(`alias:${alias}`)) index.set(`alias:${alias}`, a);
    }
  }
  return index;
}

const isBuiltinName = (name) => /^dlpx-core:/i.test(String(name).trim());

/** The built-in on the other side a name means, found by its alias. */
function remoteBuiltin(engine, name) {
  return engine.get(`alias:${dct.builtinKey(name)}`);
}

/** A file address the engine may not be able to open as it is, with where the copy here lives. */
function fileToSend(value) {
  const text = String(value).trim();
  if (/^delphix-file:\/\/upload\//i.test(text)) {
    const name = path.basename(delphix.engineFileName(text) ?? '');
    return name ? { onEngine: true, name, path: path.join(filesDirPath(), name) } : null;
  }
  if (/^file:\/\//i.test(text)) {
    let full = null;
    try {
      full = /^file:\/\/\//i.test(text)
        ? fileURLToPath(text)
        : path.join(filesDirPath(), path.basename(decodeURIComponent(text.slice('file://'.length).split(/[?#]/)[0])));
    } catch { /* not a usable path */ }
    return { onEngine: false, name: full ? path.basename(full) : text, path: full };
  }
  return null;   // jar:// ships inside the plugin; http(s) and mounts are the engine's own business
}

/**
 * The configuration as the engine must receive it: every file it names reachable there.
 *
 * An address the object already has on the engine stays — the engine keeps honouring files its
 * objects own, even after they leave the upload store — and so does an upload still in the store.
 * Anything else is uploaded from this machine (a `file://` path, or filesDir's copy of an engine
 * file) and the configuration pointed at the new address. Without a copy here the push stops.
 */
async function engineReadyFiles(ctx, config, current) {
  const owned = new Set(current ? delphix.configStrings(current) : []);
  const files = {};
  for (const value of new Set(delphix.configStrings(config))) {
    const file = fileToSend(value);
    if (!file || owned.has(value)) continue;
    // An upload still in the store may be named again — on an engine. DCT ties an upload to the
    // one algorithm that named it first, so there a new owner gets its own.
    if (file.onEngine && delphix.sharesUploads(ctx.cfg) && (await ctx.uploadStore()).has(value)) continue;
    if (!file.path || !fs.existsSync(file.path)) {
      const err = new Error(`"${file.name}" is not on this machine, so it could not go to Delphix. Add it under Files and send again.`);
      err.code = 'file-missing';
      err.file = file.name;
      throw err;
    }
    files[value] = await uploadOnce(ctx, file.path, owned);
  }
  return delphix.rewriteConfig(config, { files });
}

/** Uploads a file unless this engine already holds the same content under the same name. */
async function uploadOnce(ctx, full, owned) {
  const content = fs.readFileSync(full);
  const name = path.basename(full);
  const sha256 = crypto.createHash('sha256').update(content).digest('hex');
  const key = `${sha256}/${name}`;
  const shares = delphix.sharesUploads(ctx.cfg);
  if (shares && ctx.uploads.has(key)) return ctx.uploads.get(key);

  const known = db.prepare('SELECT reference FROM engine_uploads WHERE origin = ? AND sha256 = ? AND name = ?')
    .get(ctx.origin, sha256, name);
  let reference = known && (owned.has(known.reference) || (shares && (await ctx.uploadStore()).has(known.reference)))
    ? known.reference : null;
  // The object may already own an upload of this very file under another address.
  reference ??= db.prepare('SELECT reference FROM upload_refs WHERE origin = ? AND sha256 = ? AND name = ?')
    .all(ctx.origin, sha256, name).map((r) => r.reference).find((r) => owned.has(r)) ?? null;
  if (!reference) {
    reference = await delphix.uploadFile(ctx.cfg, name, content);
    db.prepare('INSERT OR REPLACE INTO engine_uploads (origin, sha256, name, reference) VALUES (?, ?, ?, ?)')
      .run(ctx.origin, sha256, name, reference);
    db.prepare('INSERT OR REPLACE INTO upload_refs (origin, reference, sha256, name) VALUES (?, ?, ?, ?)')
      .run(ctx.origin, reference, sha256, name);
    (await ctx.uploadStore()).add(reference);
    ctx.uploaded.push(name);
  }
  if (shares) ctx.uploads.set(key, reference);
  return reference;
}

// File management
app.get('/api/files', (req, res) => {
  const dir = path.resolve(__dirname, readConfig().filesDir);
  ensureDir(dir);
  const files = fs.readdirSync(dir)
    .filter(f => !f.startsWith('.'))
    .map(name => {
      const full = path.join(dir, name);
      const stat = fs.statSync(full);
      return { name, uri: pathToFileURL(full).href, size: stat.size, updatedAt: stat.mtime.toISOString() };
    });
  res.json(files);
});

const SAMPLE_FILES = {
  'firstnames.txt': [
    'Ana','Carlos','Maria','João','Lucas','Fernanda','Pedro','Beatriz',
    'Rafael','Juliana','Bruno','Camila','Diego','Larissa','Felipe',
    'Mariana','Thiago','Isabela','Rodrigo','Amanda',
  ].join('\n'),
  'lastnames.txt': [
    'Silva','Santos','Oliveira','Souza','Lima','Pereira','Costa','Ferreira',
    'Alves','Rodrigues','Nascimento','Carvalho','Gomes','Martins','Araújo',
    'Ribeiro','Almeida','Cavalcante','Barbosa','Monteiro',
  ].join('\n'),
  'mapping.csv': [
    'SP,São Paulo',
    'RJ,Rio de Janeiro',
    'MG,Minas Gerais',
    'RS,Rio Grande do Sul',
    'BA,Bahia',
    'PR,Paraná',
    'SC,Santa Catarina',
    'GO,Goiás',
    'PE,Pernambuco',
    'CE,Ceará',
  ].join('\n'),

  // Locale variants: the UI examples point at the file matching the active
  // interface language (see `example.sampleFiles` in the framework-text.*.ts files).
  'firstnames.en.txt': [
    'James','Mary','John','Patricia','Robert','Jennifer','Michael','Linda',
    'William','Elizabeth','David','Barbara','Richard','Susan','Joseph',
    'Jessica','Thomas','Sarah','Charles','Karen',
  ].join('\n'),
  'lastnames.en.txt': [
    'Smith','Johnson','Williams','Brown','Jones','Garcia','Miller','Davis',
    'Wilson','Anderson','Taylor','Thomas','Moore','Jackson','Martin',
    'Lee','Thompson','White','Harris','Clark',
  ].join('\n'),
  'mapping.en.csv': [
    'CA,California',
    'NY,New York',
    'TX,Texas',
    'FL,Florida',
    'IL,Illinois',
    'PA,Pennsylvania',
    'OH,Ohio',
    'GA,Georgia',
    'NC,North Carolina',
    'MI,Michigan',
  ].join('\n'),

  'firstnames.es.txt': [
    'Ana','Carlos','María','Juan','Lucía','Fernando','Pedro','Beatriz',
    'Rafael','Julia','Bruno','Camila','Diego','Laura','Felipe',
    'Mariana','Santiago','Isabel','Rodrigo','Amanda',
  ].join('\n'),
  'lastnames.es.txt': [
    'García','Rodríguez','González','Fernández','López','Martínez','Sánchez','Pérez',
    'Gómez','Martín','Jiménez','Ruiz','Hernández','Díaz','Moreno',
    'Álvarez','Muñoz','Romero','Alonso','Gutiérrez',
  ].join('\n'),
  'mapping.es.csv': [
    'MAD,Madrid',
    'BCN,Barcelona',
    'VLC,Valencia',
    'SEV,Sevilla',
    'ZGZ,Zaragoza',
    'MLG,Málaga',
    'BIO,Bilbao',
    'ALC,Alicante',
    'MUR,Murcia',
    'VLL,Valladolid',
  ].join('\n'),
};

// Ensures a named sample file exists in filesDir and returns its info.
// Creates it with built-in content only if the file doesn't already exist.
app.post('/api/files/ensure-sample', (req, res) => {
  const name = path.basename(req.body.name || '');
  if (!name || !SAMPLE_FILES[name]) return res.status(400).json({ error: `Unknown sample file: ${name}` });
  const dir = path.resolve(__dirname, readConfig().filesDir);
  ensureDir(dir);
  const full = path.join(dir, name);
  if (!fs.existsSync(full)) fs.writeFileSync(full, SAMPLE_FILES[name], 'utf8');
  const stat = fs.statSync(full);
  res.json({ name, uri: pathToFileURL(full).href, size: stat.size, updatedAt: stat.mtime.toISOString() });
});

app.post('/api/files', (req, res) => {
  const dir = path.resolve(__dirname, readConfig().filesDir);
  ensureDir(dir);
  const name = path.basename(req.body.name || '');
  if (!name) return res.status(400).json({ error: 'name is required' });
  const full = path.join(dir, name);
  fs.writeFileSync(full, req.body.content ?? '', 'utf8');
  const stat = fs.statSync(full);
  res.status(201).json({ name, uri: pathToFileURL(full).href, size: stat.size, updatedAt: stat.mtime.toISOString() });
});

app.get('/api/files/:name', (req, res) => {
  const dir = path.resolve(__dirname, readConfig().filesDir);
  const full = path.join(dir, path.basename(req.params.name));
  if (!fs.existsSync(full)) return res.status(404).json({ error: 'File not found' });
  res.type('text/plain').send(fs.readFileSync(full, 'utf8'));
});

app.put('/api/files/:name', (req, res) => {
  const dir = path.resolve(__dirname, readConfig().filesDir);
  const full = path.join(dir, path.basename(req.params.name));
  fs.writeFileSync(full, req.body.content ?? '', 'utf8');
  const stat = fs.statSync(full);
  res.json({ name: path.basename(full), uri: pathToFileURL(full).href, size: stat.size, updatedAt: stat.mtime.toISOString() });
});

app.delete('/api/files/:name', (req, res) => {
  const dir = path.resolve(__dirname, readConfig().filesDir);
  const full = path.join(dir, path.basename(req.params.name));
  if (!fs.existsSync(full)) return res.status(404).json({ error: 'File not found' });
  fs.unlinkSync(full);
  res.json({ ok: true });
});

// List the masking frameworks
app.get('/api/frameworks', async (req, res) => {
  try {
    const result = await runJava({ command: 'list' });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get the JSON schema for a framework
app.get('/api/frameworks/:className/schema', async (req, res) => {
  try {
    const result = await runJava({
      command: 'schema',
      framework: req.params.className
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Execute multi-column masking (for GenericDataRow frameworks like MultiColumnCondition)
app.post('/api/mask-multicolumn', async (req, res) => {
  const { framework, config, columns, additionalAlgorithms } = req.body;
  if (!framework || !Array.isArray(columns)) {
    return res.status(400).json({ error: 'framework and columns[] are required' });
  }
  try {
    // A `key` in the request body is ignored on purpose — the key is a constant.
    const result = await runJava({ command: 'mask_multicolumn', framework, config, columns, key: MASKING_KEY, additionalAlgorithms });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Execute batch masking (for frameworks like Shuffle that require multiple values)
app.post('/api/mask-batch', async (req, res) => {
  const { framework, config, inputs, additionalAlgorithms } = req.body;
  if (!framework || !Array.isArray(inputs)) {
    return res.status(400).json({ error: 'framework and inputs[] are required' });
  }
  try {
    const result = await runJava({ command: 'mask_batch', framework, config, inputs, key: MASKING_KEY, additionalAlgorithms });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Execute masking
app.post('/api/mask', async (req, res) => {
  const { framework, config, input, mode, additionalAlgorithms } = req.body;
  if (!framework || input === undefined) {
    return res.status(400).json({ error: 'framework and input are required' });
  }
  try {
    const result = await runJava({ command: 'mask', framework, config, input, key: MASKING_KEY, mode, additionalAlgorithms });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// List saved algorithms
app.get('/api/algorithms', (req, res) => {
  const { framework } = req.query;
  let stmt;
  if (framework) {
    stmt = db.prepare('SELECT * FROM saved_algorithms WHERE framework = ? ORDER BY updated_at DESC');
    res.json(stmt.all(framework));
  } else {
    stmt = db.prepare('SELECT * FROM saved_algorithms ORDER BY updated_at DESC');
    res.json(stmt.all());
  }
});

// Save an algorithm
app.post('/api/algorithms', (req, res) => {
  const { name, framework, display_name, config, input, output } = req.body;
  if (!name || !framework) {
    return res.status(400).json({ error: 'name and framework are required' });
  }
  const stmt = db.prepare(`
    INSERT INTO saved_algorithms (name, framework, display_name, config, input, key_value, output)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const configStr = typeof config === 'string' ? config : JSON.stringify(config || {});
  const result = stmt.run(
    name, framework, display_name || framework,
    configStr, input || '', MASKING_KEY, output || null
  );
  const row = db.prepare('SELECT * FROM saved_algorithms WHERE id = ?').get(result.lastInsertRowid);
  res.status(201).json(row);
});

// Update an algorithm
app.put('/api/algorithms/:id', (req, res) => {
  const { config, input, output } = req.body;
  // The name is identity, mirroring the engine: it is set on create or on duplicate, never
  // edited. Accepting a new one here would let a local copy drift from the algorithm it tracks.
  const current = db.prepare('SELECT * FROM saved_algorithms WHERE id = ?').get(req.params.id);
  if (!current) return res.status(404).json({ error: 'Saved algorithm not found' });

  // Only what the caller sent is changed. Defaulting an absent field would let an update of,
  // say, just the input silently erase the configuration.
  const configStr = config === undefined
    ? current.config
    : (typeof config === 'string' ? config : JSON.stringify(config ?? {}));

  db.prepare(`
    UPDATE saved_algorithms
    SET config=?, input=?, key_value=?, output=?, updated_at=datetime('now')
    WHERE id=?
  `).run(
    configStr,
    input === undefined ? current.input : input,
    MASKING_KEY,
    output === undefined ? current.output : (output || null),
    req.params.id,
  );
  const row = db.prepare('SELECT * FROM saved_algorithms WHERE id = ?').get(req.params.id);
  res.json(row);
});

/**
 * Copies a saved algorithm under a new name.
 *
 * This replaces renaming. On a Masking Engine the algorithm name is its identity — `PUT` answers
 * "Cannot update 'algorithmName' field" — so a rename could never travel, while a copy under a
 * new name is exactly what the engine does support. The copy starts unlinked: it is a new
 * algorithm, not another view of the one already on the engine.
 */
app.post('/api/algorithms/:id/duplicate', (req, res) => {
  const row = db.prepare('SELECT * FROM saved_algorithms WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Saved algorithm not found' });

  const name = String(req.body.name ?? '').trim();
  if (!name) return res.status(400).json({ code: 'name-required', error: 'A name is required.' });

  const clash = db.prepare('SELECT id FROM saved_algorithms WHERE name = ?').get(name);
  if (clash) return res.status(409).json({ code: 'name-taken', error: `"${name}" already exists.` });

  const info = db.prepare(`
    INSERT INTO saved_algorithms (name, framework, display_name, config, input, key_value, output)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(name, row.framework, row.display_name, row.config, row.input, MASKING_KEY, row.output);
  res.status(201).json(db.prepare('SELECT * FROM saved_algorithms WHERE id = ?').get(info.lastInsertRowid));
});

// Delete an algorithm
app.delete('/api/algorithms/:id', (req, res) => {
  db.prepare('DELETE FROM saved_algorithms WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ── Domains ───────────────────────────────────────────────────────────────────
//
// A domain is a name plus two algorithm references, which is the whole of the engine's own
// Domain object. Nothing is derived or validated against the local algorithm list here: the
// engine accepts any algorithmName it knows, including built-ins this tool cannot run, and
// refusing those locally would make the tool unable to describe its own engine.

app.get('/api/domains', (req, res) => {
  res.json(db.prepare('SELECT * FROM domains ORDER BY name COLLATE NOCASE').all());
});

app.post('/api/domains', (req, res) => {
  const name = String(req.body.name ?? '').trim();
  if (!name) return res.status(400).json({ code: 'name-required', error: 'A name is required.' });
  if (name.length > 100) {
    return res.status(400).json({ code: 'name-too-long', error: 'Delphix caps a data class name at 100 characters.' });
  }
  const clash = db.prepare('SELECT id FROM domains WHERE name = ?').get(name);
  if (clash) return res.status(409).json({ code: 'name-taken', error: `"${name}" already exists.` });

  const info = db.prepare(`
    INSERT INTO domains (name, default_algorithm, default_tokenization) VALUES (?, ?, ?)
  `).run(name, String(req.body.defaultAlgorithm ?? ''), String(req.body.defaultTokenization ?? ''));
  res.status(201).json(db.prepare('SELECT * FROM domains WHERE id = ?').get(info.lastInsertRowid));
});

/** Name is identity and is never updated — same rule the engine enforces on the path. */
app.put('/api/domains/:id', (req, res) => {
  const current = db.prepare('SELECT * FROM domains WHERE id = ?').get(req.params.id);
  if (!current) return res.status(404).json({ error: 'Data class not found' });

  db.prepare(`
    UPDATE domains SET default_algorithm = ?, default_tokenization = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(
    req.body.defaultAlgorithm === undefined ? current.default_algorithm : String(req.body.defaultAlgorithm),
    req.body.defaultTokenization === undefined ? current.default_tokenization : String(req.body.defaultTokenization),
    req.params.id,
  );
  res.json(db.prepare('SELECT * FROM domains WHERE id = ?').get(req.params.id));
});

app.delete('/api/domains/:id', (req, res) => {
  db.prepare('DELETE FROM domains WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

/**
 * Pushes one local domain to the engine, with the algorithms it names.
 *
 * **The algorithms go first, and that is not a nicety.** The engine validates the reference:
 * posting a domain whose `defaultAlgorithmCode` it does not know answers
 * `404 Could not find Algorithm '<name>'`. A domain built on an algorithm that only exists
 * here would simply fail, and the fix — "go and send the algorithm first" — is something the
 * tool can do itself (`pushReference`, which also leaves the engine's read-only plugin
 * instances alone: a stock engine's domains point at those constantly).
 *
 * A failure to send an algorithm stops the whole push. Continuing would post a domain whose
 * reference is missing, which fails anyway — with an error about the domain, pointing away
 * from the algorithm that actually went wrong.
 *
 * Memoised by row id in `ctx.domainsDone`: sending everything reaches the same domain through
 * dozens of classifiers, and each would otherwise PUT it again.
 */
async function pushDomainRow(ctx, row) {
  const already = ctx.domainsDone.get(row.id);
  if (already) return already;
  ctx.onStep?.('domain', row.name);
  // What the domain will reference is the name the algorithm ends up with *there* — a legacy
  // row whose local name drifted from its delphix_name would otherwise point at a name the
  // engine does not have.
  const reference = {};
  for (const field of ['default_algorithm', 'default_tokenization']) {
    const name = String(row[field] ?? '').trim();
    reference[field] = name ? await pushReference(ctx, name, row.name) : '';
  }

  const out = await delphix.saveDomain(ctx.cfg, {
    name: row.name,
    defaultAlgorithm: reference.default_algorithm,
    defaultTokenization: reference.default_tokenization,
  });
  db.prepare(`UPDATE domains SET delphix_origin = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(ctx.origin, row.id);
  recordSent(ctx.origin, 'domain', out.name, out.name, row);
  const result = { mode: out.mode, name: out.name };
  ctx.domainsDone.set(row.id, result);
  return result;
}

app.post('/api/delphix/domains/export/:id', async (req, res) => {
  const cfg = delphixCfg();
  if (!delphix.isConfigured(cfg)) {
    return res.status(400).json({ code: 'not-configured', error: 'No Delphix integration configured yet.' });
  }
  const row = db.prepare('SELECT * FROM domains WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Data class not found' });

  await exportJob(res, cfg, 'domain', { id: row.id, name: row.name }, async (ctx) => {
    await checkFrameworks(ctx, algorithmsReached({ domains: [row] }));
    const out = await pushDomainRow(ctx, row);
    return { ...out, engine: ctx.origin, sent: ctx.sent, skipped: ctx.skipped, uploaded: ctx.uploaded };
  });
});

// ── Reference names ───────────────────────────────────────────────────────────
//
// Fields that name an algorithm or a domain offer what can actually be referenced: the saved
// algorithms (the client already has those), the plugin's built-in algorithms, and whatever the
// configured engine holds. A name outside all of them is still accepted — the field warns.

// Built-ins this project deliberately does not offer (a maintainers' decision).
const hiddenReference = (name) => /\bjapan/i.test(String(name));

let builtinReferences = null;

app.get('/api/reference/builtins', async (req, res) => {
  try {
    builtinReferences ??= runJava({ command: 'builtins' })
      .then((out) => {
        if (!Array.isArray(out?.instances)) throw new Error(out?.error || 'The runner did not list its built-in algorithms.');
        const offered = out.instances
          .map((item) => ({ ...item, name: String(item.name) }))
          .filter((item) => !hiddenReference(item.name))
          .map((item) => ({ ...item, name: item.name.includes(':') ? item.name : `dlpx-core:${item.name}` }));
        return {
          algorithms: offered.map((item) => item.name),
          tokenization: offered.filter((item) => item.tokenization).map((item) => item.name),
          tokenizationFrameworks: Array.isArray(out.tokenizationFrameworks) ? out.tokenizationFrameworks : [],
          // The framework behind each built-in. A domain names an algorithm and most of them name
          // one of these, which is never a saved row here — the plugin already holds it — so this
          // is the only way the sidebar can tell what kind of thing such a domain masks.
          frameworkOf: Object.fromEntries(offered.map((item) => [item.name, String(item.framework ?? '')])),
        };
      })
      .catch((err) => { builtinReferences = null; throw err; });
    res.json(await builtinReferences);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Listing an engine is slow and it may be down, so one answer is reused for a minute.
let engineReferences = { key: null, at: 0, promise: null };

app.get('/api/reference/engine', async (req, res) => {
  const cfg = delphixCfg();
  if (!delphix.isConfigured(cfg)) return res.json({ state: 'not-configured', algorithms: [], tokenization: [], domains: [] });
  const key = `${delphix.origin(cfg)}|${cfg.username}`;
  const stale = engineReferences.key !== key || Date.now() - engineReferences.at > 60000;
  if (stale || req.query.refresh) {
    engineReferences = {
      key,
      at: Date.now(),
      promise: Promise.all([delphix.listAlgorithms(cfg), delphix.listDomains(cfg)])
        .then(([algorithms, domains]) => ({
          state: 'ready',
          algorithms: algorithms.map((a) => a.algorithmName).filter((name) => name && !hiddenReference(name)),
          tokenization: algorithms.filter((a) => a.tokenizationSupported).map((a) => a.algorithmName)
            .filter((name) => name && !hiddenReference(name)),
          domains: domains.map((d) => d.domainName).filter(Boolean),
        }))
        .catch((err) => ({ state: 'unavailable', error: err.message, algorithms: [], tokenization: [], domains: [] })),
    };
  }
  res.json(await engineReferences.promise);
});

// ── Classifiers ───────────────────────────────────────────────────────────────
//
// A classifier is one framework's configuration voting for one domain during profiling. Unlike
// a domain or an algorithm, its identity on the engine is a numeric id: the name is unique but
// can be changed. classifiers/ evaluates classifiers locally, so a configuration can be tried
// before it is sent.

const classifierKit = require('./classifiers');
const { fileURLToPath } = require('url');

const classifierRow = (r) => r && ({ ...r, config: parseStoredConfig(r.config) });

/** A refusal the editor can explain field by field: a code, the issues, and a plain summary. */
const configRefusal = (code, issues) => ({ code, issues, error: issues.map((i) => i.message).join(' ') });

const unknownFramework = (framework) => ({ code: 'framework-invalid', error: `"${framework}" is not a classifier framework.` });

/**
 * Where a LIST classifier's file is read from on this machine.
 *
 * A `file:///absolute/path` is read where it points. Any other address — an engine upload
 * (`delphix-file://upload/<id>/<name>`), `file://<name>`, a URL — is looked up by file name in
 * filesDir, the same convention algorithms follow for the engine's files.
 */
function resolveClassifierFile(ref) {
  const value = String(ref ?? '').trim();
  if (/^file:\/\/\//i.test(value)) {
    try {
      const full = fileURLToPath(value);
      return fs.existsSync(full) ? full : null;
    } catch {
      return null;
    }
  }
  const relative = /^file:\/\/([^/?#]+)/i.exec(value);
  let name = relative ? relative[1] : delphix.engineFileName(value);
  if (!name) return null;
  try { name = decodeURIComponent(name); } catch { /* keep it literal */ }
  const full = path.join(path.resolve(__dirname, readConfig().filesDir), path.basename(name));
  return fs.existsSync(full) ? full : null;
}

function classifierFilesMissing(framework, config) {
  if (framework !== 'LIST' || !Array.isArray(config?.valueLists)) return [];
  return config.valueLists.map((l) => l?.file).filter((f) => typeof f === 'string' && !resolveClassifierFile(f));
}

function readClassifierFile(ref) {
  const full = resolveClassifierFile(ref);
  if (!full) {
    const err = new Error(`No copy of ${ref} on this machine.`);
    err.code = 'file-missing';
    err.file = ref;
    throw err;
  }
  return fs.readFileSync(full, 'utf8');
}

app.get('/api/classifier-frameworks', (req, res) => {
  res.json(classifierKit.catalog());
});

/** What Delphix would refuse, what cannot be tested here, and what is probably a slip. */
app.post('/api/classifiers/check', (req, res) => {
  const framework = String(req.body.framework ?? '');
  if (!classifierKit.isFramework(framework)) return res.status(400).json(unknownFramework(framework));
  const { errors, limitations, hints } = classifierKit.reviewClassifier(framework, req.body.config ?? {});
  res.json({ errors, limitations, hints });
});

app.get('/api/classifiers', (req, res) => {
  res.json(db.prepare('SELECT * FROM classifiers ORDER BY name COLLATE NOCASE').all().map(classifierRow));
});

function classifierNameProblem(name, exceptId = null) {
  if (!name) return { code: 'name-required', error: 'Give the classifier a name.' };
  if (name.length > 100) return { code: 'name-too-long', error: 'Classifier names are limited to 100 characters.' };
  const clash = db.prepare('SELECT id FROM classifiers WHERE name = ?').get(name);
  if (clash && clash.id !== exceptId) return { code: 'name-taken', error: `Another classifier is already called "${name}".`, status: 409 };
  return null;
}

app.post('/api/classifiers', (req, res) => {
  const name = String(req.body.name ?? '').trim();
  const framework = String(req.body.framework ?? '');
  const domain = String(req.body.domain ?? '').trim();
  const config = req.body.config ?? {};

  const nameProblem = classifierNameProblem(name);
  if (nameProblem) return res.status(nameProblem.status ?? 400).json(nameProblem);
  if (!classifierKit.isFramework(framework)) return res.status(400).json(unknownFramework(framework));
  // A classifier without a domain has nothing to vote for, and the engine will not store one.
  if (!domain) return res.status(400).json({ code: 'domain-required', error: 'Choose the data class this classifier votes for.' });
  const { errors } = classifierKit.reviewClassifier(framework, config);
  if (errors.length) return res.status(400).json(configRefusal('invalid-config', errors));

  const info = db.prepare(`
    INSERT INTO classifiers (name, framework, domain_name, description, config) VALUES (?, ?, ?, ?, ?)
  `).run(name, framework, domain, String(req.body.description ?? ''), JSON.stringify(config));
  res.status(201).json(classifierRow(db.prepare('SELECT * FROM classifiers WHERE id = ?').get(info.lastInsertRowid)));
});

/** Name, domain, description and configuration can change; the framework cannot. */
app.put('/api/classifiers/:id', (req, res) => {
  const current = db.prepare('SELECT * FROM classifiers WHERE id = ?').get(req.params.id);
  if (!current) return res.status(404).json({ error: 'Classifier not found' });

  const name = req.body.name === undefined ? current.name : String(req.body.name).trim();
  const domain = req.body.domain === undefined ? current.domain_name : String(req.body.domain).trim();
  const description = req.body.description === undefined ? current.description : String(req.body.description);
  const config = req.body.config === undefined ? parseStoredConfig(current.config) : req.body.config;

  const nameProblem = classifierNameProblem(name, current.id);
  if (nameProblem) return res.status(nameProblem.status ?? 400).json(nameProblem);
  if (!domain) return res.status(400).json({ code: 'domain-required', error: 'Choose the data class this classifier votes for.' });
  const { errors } = classifierKit.reviewClassifier(current.framework, config);
  if (errors.length) return res.status(400).json(configRefusal('invalid-config', errors));

  db.prepare(`
    UPDATE classifiers SET name = ?, domain_name = ?, description = ?, config = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(name, domain, description, JSON.stringify(config), current.id);
  res.json(classifierRow(db.prepare('SELECT * FROM classifiers WHERE id = ?').get(current.id)));
});

app.delete('/api/classifiers/:id', (req, res) => {
  // The membership goes with it: a profile set holding a dangling id would send that id to the
  // engine, which answers 404 for a classifier nobody can name any more.
  db.prepare('DELETE FROM profile_set_classifiers WHERE classifier_id = ?').run(req.params.id);
  db.prepare('DELETE FROM classifiers WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

/**
 * Profiles one column with a classifier — saved or not — together with the other saved
 * classifiers of its domain.
 *
 * A saved classifier that cannot take part (Delphix would refuse it, it uses something not
 * testable here, or its list file is missing) is left out and named in `skipped`, rather than
 * failing the test of the one being edited.
 */
app.post('/api/classifiers/test', (req, res) => {
  const c = req.body.classifier ?? {};
  const framework = String(c.framework ?? '');
  const domain = String(c.domain ?? '').trim();
  const editedId = c.id == null ? null : Number(c.id);
  if (!classifierKit.isFramework(framework)) return res.status(400).json(unknownFramework(framework));

  const edited = { id: editedId ?? 'unsaved', name: String(c.name ?? '').trim() || '(unsaved)', domain, framework, config: c.config ?? {} };
  const review = classifierKit.reviewClassifier(framework, edited.config);
  if (review.errors.length) return res.status(400).json(configRefusal('invalid-config', review.errors));
  if (review.limitations.length) return res.status(400).json(configRefusal('cannot-evaluate', review.limitations));
  const missing = classifierFilesMissing(framework, edited.config);
  if (missing.length) {
    return res.status(400).json({ code: 'file-missing', files: missing, error: `No copy of ${missing.join(', ')} on this machine.` });
  }

  const participants = [];
  const skipped = [];
  let placed = false;
  const peers = domain ? db.prepare('SELECT * FROM classifiers WHERE domain_name = ? ORDER BY id').all(domain) : [];
  for (const row of peers) {
    if (row.id === editedId) { participants.push(edited); placed = true; continue; }
    const config = parseStoredConfig(row.config);
    const peerReview = classifierKit.reviewClassifier(row.framework, config);
    const blocking = [...peerReview.errors, ...peerReview.limitations];
    const files = classifierFilesMissing(row.framework, config);
    if (blocking.length) { skipped.push({ name: row.name, error: blocking[0].message }); continue; }
    if (files.length) { skipped.push({ name: row.name, error: `No copy of ${files.join(', ')} on this machine.` }); continue; }
    participants.push({ id: row.id, name: row.name, domain, framework: row.framework, config });
  }
  if (!placed) participants.push(edited);

  const f = req.body.field ?? {};
  const field = {
    name: String(f.name ?? ''),
    parent: f.parent ? String(f.parent) : null,
    sqlType: f.sqlType == null || f.sqlType === '' ? 12 : Number(f.sqlType),
    length: f.length == null || f.length === '' ? null : Number(f.length),
    autoIncrement: Boolean(f.autoIncrement),
    values: Array.isArray(f.values) ? f.values.map((v) => String(v ?? '')) : [],
  };
  const threshold = Number.isFinite(Number(req.body.threshold)) ? Number(req.body.threshold) : 1;

  try {
    const result = classifierKit.evaluateField({ classifiers: participants, field, threshold, readFile: readClassifierFile });
    res.json({ ...result, skipped });
  } catch (err) {
    if (err instanceof classifierKit.EvaluationStopped) return res.json({ failure: err.message, skipped });
    if (err instanceof classifierKit.NotEvaluable) return res.status(400).json(configRefusal('cannot-evaluate', err.issues));
    if (err.code === 'file-missing') return res.status(400).json({ code: err.code, files: [err.file], error: err.message });
    res.status(500).json({ error: err.message });
  }
});

// ── Profile sets ──────────────────────────────────────────────────────────────
//
// A profile set is what a profiling job runs: the classifiers it should try, and the confidence a
// domain has to reach before the job assigns it. Everything else about profiling — how a
// classifier scores, how the scores of a domain combine — belongs to the classifiers, where it is
// configured and tested. So a set is a register: which ones, and how sure is sure enough.

const THRESHOLD_DEFAULT = 80;

/** A set with the classifiers it holds, ordered the way the sidebar and the editor show them. */
function profileSetRow(r) {
  if (!r) return null;
  const members = db.prepare(`
    SELECT c.* FROM profile_set_classifiers m
      JOIN classifiers c ON c.id = m.classifier_id
     WHERE m.profile_set_id = ?
     ORDER BY c.name COLLATE NOCASE
  `).all(r.id);
  return {
    ...r,
    classifier_ids: members.map((c) => c.id),
    // Enough of each member for the list to read without a second request.
    classifiers: members.map((c) => ({ id: c.id, name: c.name, framework: c.framework, domain_name: c.domain_name })),
  };
}

function profileSetNameProblem(name, exceptId = null) {
  if (!name) return { code: 'name-required', error: 'Give the discovery policy a name.' };
  if (name.length > 100) return { code: 'name-too-long', error: 'Discovery policy names are limited to 100 characters.' };
  const clash = db.prepare('SELECT id FROM profile_sets WHERE name = ?').get(name);
  if (clash && clash.id !== exceptId) return { code: 'name-taken', error: `Another discovery policy is already called "${name}".`, status: 409 };
  return null;
}

/** 1-100, as the engine requires. Anything else is refused rather than quietly clamped. */
function thresholdProblem(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 100) {
    return { code: 'threshold-invalid', error: 'The assignment threshold is a whole number from 1 to 100.' };
  }
  return null;
}

/** Replaces a set's membership, keeping only ids that name a classifier held here. */
function setMembers(profileSetId, ids) {
  const known = new Set(db.prepare('SELECT id FROM classifiers').all().map((r) => r.id));
  const wanted = [...new Set((Array.isArray(ids) ? ids : []).map(Number))].filter((id) => known.has(id));
  db.prepare('DELETE FROM profile_set_classifiers WHERE profile_set_id = ?').run(profileSetId);
  const add = db.prepare('INSERT OR IGNORE INTO profile_set_classifiers (profile_set_id, classifier_id) VALUES (?, ?)');
  for (const id of wanted) add.run(profileSetId, id);
  return wanted;
}

app.get('/api/profile-sets', (req, res) => {
  res.json(db.prepare('SELECT * FROM profile_sets ORDER BY name COLLATE NOCASE').all().map(profileSetRow));
});

app.post('/api/profile-sets', (req, res) => {
  const name = String(req.body.name ?? '').trim();
  const threshold = req.body.threshold ?? THRESHOLD_DEFAULT;

  const nameProblem = profileSetNameProblem(name);
  if (nameProblem) return res.status(nameProblem.status ?? 400).json(nameProblem);
  const bad = thresholdProblem(threshold);
  if (bad) return res.status(400).json(bad);

  const info = db.prepare(`
    INSERT INTO profile_sets (name, description, assignment_threshold) VALUES (?, ?, ?)
  `).run(name, String(req.body.description ?? ''), Number(threshold));
  setMembers(info.lastInsertRowid, req.body.classifierIds);
  res.status(201).json(profileSetRow(db.prepare('SELECT * FROM profile_sets WHERE id = ?').get(info.lastInsertRowid)));
});

app.put('/api/profile-sets/:id', (req, res) => {
  const current = db.prepare('SELECT * FROM profile_sets WHERE id = ?').get(req.params.id);
  if (!current) return res.status(404).json({ error: 'Discovery policy not found' });

  const name = req.body.name === undefined ? current.name : String(req.body.name).trim();
  const description = req.body.description === undefined ? current.description : String(req.body.description);
  const threshold = req.body.threshold === undefined ? current.assignment_threshold : req.body.threshold;

  const nameProblem = profileSetNameProblem(name, current.id);
  if (nameProblem) return res.status(nameProblem.status ?? 400).json(nameProblem);
  const bad = thresholdProblem(threshold);
  if (bad) return res.status(400).json(bad);

  db.prepare(`
    UPDATE profile_sets SET name = ?, description = ?, assignment_threshold = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(name, description, Number(threshold), current.id);
  if (req.body.classifierIds !== undefined) setMembers(current.id, req.body.classifierIds);
  res.json(profileSetRow(db.prepare('SELECT * FROM profile_sets WHERE id = ?').get(current.id)));
});

app.delete('/api/profile-sets/:id', (req, res) => {
  db.prepare('DELETE FROM profile_set_classifiers WHERE profile_set_id = ?').run(req.params.id);
  db.prepare('DELETE FROM profile_sets WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});
/**
 * Pushes one classifier, after its domain.
 *
 * Returns what `delphix.saveClassifier` returned plus the domain that went ahead of it, if one
 * did. Shared with the profile set export, which has to send every member before it can name them.
 */
async function pushClassifierRow(ctx, row) {
  const already = ctx.classifiersDone.get(row.id);
  if (already) return already;
  ctx.onStep?.('classifier', row.name);
  const config = parseStoredConfig(row.config);
  let domain = null;
  const domainRow = db.prepare('SELECT * FROM domains WHERE name = ?').get(row.domain_name);
  if (domainRow) {
    domain = await pushDomainRow(ctx, domainRow);
  } else {
    const exists = await delphix.getDomain(ctx.cfg, row.domain_name).then(() => true).catch((err) => {
      if (err.status === 404) return false;
      throw err;
    });
    if (!exists) {
      const err = new Error(`Neither this machine nor Delphix has a data class called "${row.domain_name}".`);
      err.code = 'domain-missing';
      err.domain = row.domain_name;
      throw err;
    }
  }

  const out = await delphix.saveClassifier(ctx.cfg, {
    name: row.name,
    framework: row.framework,
    domain: row.domain_name,
    config,
    description: row.description,
    existingId: row.delphix_origin === ctx.origin ? row.delphix_id : null,
    prepareConfig: (current) => engineReadyFiles(ctx, config, current),
  });
  db.prepare(`UPDATE classifiers SET delphix_id = ?, delphix_origin = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(out.id, ctx.origin, row.id);
  recordSent(ctx.origin, 'classifier', out.id, out.name ?? row.name, row);
  const result = { ...out, domain: domain && { mode: domain.mode, name: domain.name } };
  ctx.classifiersDone.set(row.id, result);
  return result;
}

app.post('/api/delphix/classifiers/export/:id', async (req, res) => {
  const cfg = delphixCfg();
  if (!delphix.isConfigured(cfg)) {
    return res.status(400).json({ code: 'not-configured', error: 'No Delphix integration configured yet.' });
  }
  const row = db.prepare('SELECT * FROM classifiers WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Classifier not found' });
  const { errors } = classifierKit.reviewClassifier(row.framework, parseStoredConfig(row.config));
  if (errors.length) return res.status(400).json(configRefusal('invalid-config', errors));

  await exportJob(res, cfg, 'classifier', { id: row.id, name: row.name }, async (ctx) => {
    await checkFrameworks(ctx, algorithmsReached({ classifiers: [row] }));
    const out = await pushClassifierRow(ctx, row);
    return {
      mode: out.mode, name: out.name, engine: ctx.origin, domain: out.domain,
      sent: ctx.sent, skipped: ctx.skipped, uploaded: ctx.uploaded,
    };
  });
});

// ── Profile sets on the engine ────────────────────────────────────────────────
/**
 * Sends the set after every classifier in it, and names them there by the ids it gets back.
 *
 * A set of a preset is 150 classifiers dragging 90 domains and 180 algorithms: minutes of work.
 * So it runs as the app's sync job, streamed like the whole-engine ones, with a bar that survives
 * leaving the screen or reloading the page. The reply the editor used to get as JSON is `done`.
 */
app.post('/api/delphix/profile-sets/export/:id', async (req, res) => {
  const cfg = delphixCfg();
  if (!delphix.isConfigured(cfg)) {
    return res.status(400).json({ code: 'not-configured', error: 'No Delphix integration configured yet.' });
  }
  const row = db.prepare('SELECT * FROM profile_sets WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Discovery policy not found' });
  const members = db.prepare(`
    SELECT c.* FROM profile_set_classifiers m
      JOIN classifiers c ON c.id = m.classifier_id
     WHERE m.profile_set_id = ? ORDER BY c.name COLLATE NOCASE
  `).all(row.id);
  if (!members.length) {
    return res.status(400).json({ code: 'no-members', error: 'A discovery policy with no classifier has nothing to send.' });
  }
  await exportJob(res, cfg, 'profileSet', { id: row.id, name: row.name }, async (ctx, progress) => {
    await checkFrameworks(ctx, algorithmsReached({ classifiers: members }));
    // Counted by member, the one thing known up front; the name is whatever is being written now.
    progress.total = members.length + 1;
    // Every member first: the engine stores classifierIds, so a set can only be posted once each
    // of them has an id there. A member that fails stops the push — posting the set without it
    // would silently create a set that profiles for less than it was built to.
    const classifierIds = [];
    const sent = [];
    for (const member of members) {
      const out = await pushClassifierRow(ctx, member);
      if (out.id == null) {
        throw new Error(`Delphix accepted "${member.name}" but returned no id, so the policy cannot name it.`);
      }
      classifierIds.push(out.id);
      sent.push({ name: out.name, mode: out.mode });
      progress.done += 1;
    }

    ctx.onStep('profileSet', row.name);
    const out = await delphix.saveProfileSet(cfg, {
      name: row.name,
      description: row.description,
      threshold: row.assignment_threshold,
      classifierIds,
      existingId: row.delphix_origin === ctx.origin ? row.delphix_id : null,
    });
    db.prepare(`UPDATE profile_sets SET delphix_id = ?, delphix_origin = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(out.id, ctx.origin, row.id);
    recordSent(ctx.origin, 'profileSet', out.id, out.name, row);

    return {
      mode: out.mode, name: out.name, engine: ctx.origin,
      classifiers: sent, descriptionCut: out.descriptionCut ? [out.name] : [],
      sent: ctx.sent, skipped: ctx.skipped, uploaded: ctx.uploaded,
    };
  });
});

// ── The integration as a whole ────────────────────────────────────────────────
//
// One engine, and everything on it. Picking objects one by one was the old shape; what a user
// actually wants is their instance mirrored here, brought up to date on demand, and put back
// when they are done. So there are three buttons — bring it all down, send it all up, and drop
// the integration — and no per-object import anywhere.

/** Copies the whole engine down: every profile set, classifier, domain and algorithm on it. */
app.post('/api/delphix/sync/import', async (req, res) => {
  const cfg = delphixCfg();
  if (!delphix.isConfigured(cfg)) {
    return res.status(400).json({ code: 'not-configured', error: 'No Delphix integration configured yet.' });
  }

  if (syncJob) return refuseConcurrentSync(res);
  const job = startSyncJob('import');
  followSyncJob(job, res);

  let selection;
  try {
    const [sets, classifiers, domains, algorithms] = await Promise.all([
      delphix.listProfileSets(cfg), delphix.listClassifiers(cfg),
      delphix.listDomains(cfg), delphix.listAlgorithms(cfg),
    ]);
    // DCT's built-in data classes, classifiers and policies are read-only there and ship with
    // every DCT, like an engine's plugin instances: what is the user's is what comes down. A
    // built-in data class a user classifier votes for still comes, along with the classifier.
    const own = (item) => !item.builtIn;
    selection = {
      profileSets: sets.filter(own).map((s) => s.profileSetId),
      classifiers: classifiers.filter(own).map((c) => c.classifierId),
      domains: domains.filter((d) => cfg.target !== 'dct' || d.createdBy).map((d) => d.domainName),
      // The engine's own plugin instances are left out. This tool holds the same plugin, so a
      // saved copy of one would be a row that answers to nothing and cannot be sent back.
      algorithms: algorithms.filter((a) => a.createdBy).map((a) => a.algorithmName),
    };
  } catch (err) {
    return job.finish('error', { message: err.message });
  }

  // Hook templates live in DCT; an engine has none. They reference nothing else, so they come
  // first and on their own: a failure in the rest does not keep them from coming, nor the reverse.
  let hookNames = [];
  let hookError = null;
  if (cfg.target === 'dct') {
    try { hookNames = await hooks.importHooks(cfg); } catch (err) { hookError = err.message; }
  }
  try {
    const out = await importFromEngine(cfg, { ...selection, onProgress: (p) => job.emit('progress', p) });
    job.finish('done', { ...importReply(out, 'all',
      [...out.profileSets, ...out.classifiers, ...out.domains, ...out.algorithms, ...hookNames]), hooks: hookNames, hookError });
  } catch (err) {
    job.finish('error', { message: hookNames.length ? `${err.message} (${hookNames.length} hook template(s) came down before it)` : err.message });
  }
});

/**
 * Follows the sync running now, if there is one: the page asks on load, so a reload in the middle
 * of a sync finds its bar again. With nothing running the answer is plain JSON.
 */
app.get('/api/delphix/sync/current', (req, res) => {
  if (!syncJob) return res.json({ running: false });
  followSyncJob(syncJob, res);
});

/**
 * Sends everything held here to the engine.
 *
 * In dependency order — algorithms, then the domains that name them, then the classifiers that
 * vote for those, then the sets that run the classifiers — so nothing is ever posted before what
 * it references. One export context throughout, which is what keeps a domain reached by three
 * hundred classifiers from being written three hundred times.
 *
 * A failure stops the run and says where it got to. Continuing past one would leave the engine
 * holding a half-sent picture that looks complete.
 */
app.post('/api/delphix/sync/export', async (req, res) => {
  const cfg = delphixCfg();
  if (!delphix.isConfigured(cfg)) {
    return res.status(400).json({ code: 'not-configured', error: 'No Delphix integration configured yet.' });
  }

  if (syncJob) return refuseConcurrentSync(res);

  const algorithms = db.prepare('SELECT * FROM saved_algorithms ORDER BY name COLLATE NOCASE').all();
  const domains = db.prepare('SELECT * FROM domains ORDER BY name COLLATE NOCASE').all();
  const classifiers = db.prepare('SELECT * FROM classifiers ORDER BY name COLLATE NOCASE').all();
  const sets = db.prepare('SELECT * FROM profile_sets ORDER BY name COLLATE NOCASE').all();
  const total = algorithms.length + domains.length + classifiers.length + sets.length;

  const ctx = exportContext(cfg);
  const out = { algorithms: [], domains: [], classifiers: [], profileSets: [], skipped: [] };
  let done = 0;
  // Everything above is synchronous, so nothing can have started a sync since the check; and
  // nothing between here and the `try` can throw and leave the job held forever.
  const job = startSyncJob('export');
  followSyncJob(job, res);
  const step = (kind, name) => { done += 1; job.emit('progress', { kind, name, done, total }); };
  // What each step drags along is named on the bar too, without counting towards the total.
  ctx.onStep = (kind, name) => job.emit('progress', { kind, name, done, total });
  const descriptionCut = [];

  try {
    await checkFrameworks(ctx, algorithms);
    for (const row of algorithms) {
      step('algorithm', row.name);
      const sent = await pushAlgorithmRow(ctx, row, { description: row.display_name });
      out.algorithms.push(sent.name);
    }
    for (const row of domains) {
      step('domain', row.name);
      await pushDomainRow(ctx, row);
      out.domains.push(row.name);
    }
    for (const row of classifiers) {
      step('classifier', row.name);
      const { errors } = classifierKit.reviewClassifier(row.framework, parseStoredConfig(row.config));
      if (errors.length) {
        // Delphix would refuse it anyway; naming it beats failing the other three hundred.
        out.skipped.push({ kind: 'classifier', name: row.name, reason: 'invalid-config' });
        continue;
      }
      await pushClassifierRow(ctx, row);
      out.classifiers.push(row.name);
    }
    for (const row of sets) {
      step('profileSet', row.name);
      const members = db.prepare(`
        SELECT c.* FROM profile_set_classifiers m
          JOIN classifiers c ON c.id = m.classifier_id
         WHERE m.profile_set_id = ? ORDER BY c.name COLLATE NOCASE
      `).all(row.id);
      if (!members.length) {
        out.skipped.push({ kind: 'profileSet', name: row.name, reason: 'no-members' });
        continue;
      }
      const classifierIds = [];
      for (const member of members) {
        const pushed = await pushClassifierRow(ctx, member);
        if (pushed.id != null) classifierIds.push(pushed.id);
      }
      const saved = await delphix.saveProfileSet(cfg, {
        name: row.name, description: row.description, threshold: row.assignment_threshold,
        classifierIds, existingId: row.delphix_origin === ctx.origin ? row.delphix_id : null,
      });
      db.prepare(`UPDATE profile_sets SET delphix_id = ?, delphix_origin = ?, updated_at = datetime('now') WHERE id = ?`)
        .run(saved.id, ctx.origin, row.id);
      recordSent(ctx.origin, 'profileSet', saved.id, saved.name, row);
      out.profileSets.push(saved.name);
      if (saved.descriptionCut) descriptionCut.push(saved.name);
    }

    if (cfg.target === 'dct') {
      job.emit('progress', { kind: 'hook', name: null, done, total });
      out.hooks = await hooks.exportHooks(cfg);
    }
    job.finish('done', { ...out, engine: ctx.origin, uploaded: ctx.uploaded, references: ctx.skipped, descriptionCut });
  } catch (err) {
    job.finish('error', {
      message: err.message, done, total,
      ...(err.code ? { code: err.code } : {}),
      ...(err.conflicts ? { conflicts: err.conflicts } : {}),
    });
  }
});

/**
 * Drops the integration: the stored connection, and every row linked to that engine.
 *
 * "Linked" is `delphix_origin`, which is the only record there is of where a row came from — and
 * it is also set on anything *sent* to that engine. So a locally built algorithm that was pushed
 * once is deleted too. That is said plainly in the dialog rather than worked around, because the
 * alternative is a second flag that would lie the moment a row is both.
 *
 * Downloaded files stay in filesDir. They are addressed by name and may well be a copy someone
 * put there by hand; deleting a file nobody can get back to punish a forgotten reference is the
 * wrong trade.
 */
app.delete('/api/delphix/integration', (req, res) => {
  const cfg = delphixCfg();
  const origin = delphix.isConfigured(cfg) ? delphix.origin(cfg) : null;

  const removed = { profileSets: 0, classifiers: 0, domains: 0, algorithms: 0, hooks: 0 };
  if (origin) {
    const setIds = db.prepare('SELECT id FROM profile_sets WHERE delphix_origin = ?').all(origin).map((r) => r.id);
    for (const id of setIds) db.prepare('DELETE FROM profile_set_classifiers WHERE profile_set_id = ?').run(id);
    removed.profileSets = db.prepare('DELETE FROM profile_sets WHERE delphix_origin = ?').run(origin).changes;

    const classifierIds = db.prepare('SELECT id FROM classifiers WHERE delphix_origin = ?').all(origin).map((r) => r.id);
    for (const id of classifierIds) db.prepare('DELETE FROM profile_set_classifiers WHERE classifier_id = ?').run(id);
    removed.classifiers = db.prepare('DELETE FROM classifiers WHERE delphix_origin = ?').run(origin).changes;

    removed.domains = db.prepare('DELETE FROM domains WHERE delphix_origin = ?').run(origin).changes;
    removed.algorithms = db.prepare('DELETE FROM saved_algorithms WHERE delphix_origin = ?').run(origin).changes;
    removed.hooks = hooks.dropIntegration(origin);
    db.prepare('DELETE FROM engine_uploads WHERE origin = ?').run(origin);
    db.prepare('DELETE FROM upload_refs WHERE origin = ?').run(origin);
    db.prepare('DELETE FROM delphix_sent WHERE origin = ?').run(origin);
  }

  for (const key of ['delphix.target', 'delphix.baseUrl', 'delphix.username', 'delphix.password', 'delphix.apiKey', 'delphix.allowSelfSigned']) {
    db.prepare('DELETE FROM config WHERE key = ?').run(key);
  }
  res.json({ ok: true, engine: origin, removed });
});

// ── Pre-configured profile sets ───────────────────────────────────────────────
//
// A preset is a profile set shipped with the tool together with everything it leans on: the
// classifiers it runs, their domains, those domains' algorithms and the files any of them read.
// Each lives in presets/<id>/ — the format is described in presets/README.md.
//
// Loading writes all of it in one transaction, and tags every row with the preset it came from.
// That tag is what makes loading twice a reset rather than a second copy: the rows are found
// again — a classifier or set even after being renamed here — and put back the way they ship.
// It is also what lets a preset be unloaded: the tagged rows are the ones it brought.
//
// A preset loads as one of two packs. The extended pack is everything in it; the essential pack is
// the domains the manifest lists under packs.essential, with only what those lean on.

// The files of a preset come down from GitHub when first used; preset-catalog.js says how.
const presetCatalog = require('./preset-catalog');
const {
  PRESET_LOCALES, listOf, mapStrings, presetFileName, presetFileRefs, presetPackIds, presetPack, presetCounts,
} = presetCatalog;

const PRESET_TABLES = {
  algorithm: 'saved_algorithms',
  domain: 'domains',
  classifier: 'classifiers',
  profileSet: 'profile_sets',
};

for (const table of Object.values(PRESET_TABLES)) {
  for (const col of ['preset_id', 'preset_item']) {
    const has = db.prepare(`SELECT COUNT(*) AS n FROM pragma_table_info('${table}') WHERE name = ?`).get(col);
    if (!has.n) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} TEXT`);
  }
}
// A preset's rows already linked to Delphix — sent before the record existed — go into it, so the
// cleanup knows them once a new version or an unload takes the rows away. Idempotent: each start.
db.exec(`
  INSERT OR IGNORE INTO delphix_sent (origin, kind, ref, name, preset_id, preset_item)
    SELECT delphix_origin, 'algorithm', delphix_name, delphix_name, preset_id, preset_item FROM saved_algorithms
     WHERE preset_id IS NOT NULL AND delphix_origin IS NOT NULL AND delphix_name IS NOT NULL;
  INSERT OR IGNORE INTO delphix_sent (origin, kind, ref, name, preset_id, preset_item)
    SELECT delphix_origin, 'domain', name, name, preset_id, preset_item FROM domains
     WHERE preset_id IS NOT NULL AND delphix_origin IS NOT NULL;
  INSERT OR IGNORE INTO delphix_sent (origin, kind, ref, name, preset_id, preset_item)
    SELECT delphix_origin, 'classifier', CAST(delphix_id AS TEXT), name, preset_id, preset_item FROM classifiers
     WHERE preset_id IS NOT NULL AND delphix_origin IS NOT NULL AND delphix_id IS NOT NULL;
  INSERT OR IGNORE INTO delphix_sent (origin, kind, ref, name, preset_id, preset_item)
    SELECT delphix_origin, 'profileSet', CAST(delphix_id AS TEXT), name, preset_id, preset_item FROM profile_sets
     WHERE preset_id IS NOT NULL AND delphix_origin IS NOT NULL AND delphix_id IS NOT NULL;
`);
db.exec(`
  CREATE TABLE IF NOT EXISTS preset_loads (
    preset_id TEXT PRIMARY KEY,
    version   INTEGER NOT NULL,
    loaded_at TEXT NOT NULL DEFAULT (datetime('now'))
  )
`);
// Loads from before the packs were the whole preset: a null pack reads as extended.
if (!db.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('preset_loads') WHERE name = 'pack'").get().n) {
  db.exec('ALTER TABLE preset_loads ADD COLUMN pack TEXT');
}

/** The configuration as it is stored here: each `preset-file://` pointing at the copy in filesDir. */
const resolvePresetFiles = (config, dir) => mapStrings(config ?? {}, (s) => {
  const name = presetFileName(s);
  return name ? pathToFileURL(path.join(dir, name)).href : s;
});

/** A real day written YYYY-MM-DD — "2026-02-30" is not one, and "2026-13-01" does not even parse. */
const isCalendarDate = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(day.getTime()) && day.toISOString().startsWith(value);
};

/** A preset read from the folder its files are in. */
function readPreset(id, dir) {
  let manifest = null;
  let unreadable = null;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(dir, 'preset.json'), 'utf8'));
  } catch (err) {
    unreadable = `preset.json: ${err.message}`;
  }
  const preset = {
    id,
    dir,
    version: manifest?.version ?? null,
    versionDate: manifest?.versionDate ?? null,
    // Where the law applies, for grouping the list. Optional: a hand-made preset without them lands
    // under "other".
    region: manifest?.region ?? null,
    country: manifest?.country ?? null,
    name: manifest?.name ?? {},
    summary: manifest?.summary ?? {},
    profileSet: manifest?.profileSet ?? {},
    packs: manifest?.packs ?? {},
    classifiers: listOf(manifest?.classifiers),
    domains: listOf(manifest?.domains),
    algorithms: listOf(manifest?.algorithms),
    files: listOf(manifest?.files),
    docs: PRESET_LOCALES.filter((locale) => fs.existsSync(path.join(dir, `doc.${locale}.pdf`))),
  };
  preset.problems = manifest ? presetProblems(preset) : [unreadable];
  return preset;
}

/** The regions the list of presets is grouped by, in the order it shows them. */
const PRESET_REGIONS = ['north-america', 'central-america', 'caribbean', 'south-america', 'europe', 'africa', 'asia', 'oceania'];

/**
 * Every preset, for the list: read from its folder when this checkout has one, else as the catalog
 * describes it — a preset not downloaded yet is listed all the same.
 */
function readPresets() {
  return presetCatalog.presetIds().map((id) => {
    if (presetCatalog.isLocal(id)) return { ...readPreset(id, presetCatalog.presetDir(id)), download: presetCatalog.downloadState(id) };
    const entry = presetCatalog.catalogEntryOf(id);
    return { ...entry, catalog: true, problems: [], download: presetCatalog.downloadState(id) };
  });
}

/**
 * One preset with the files `wanted` needs here, downloading them first when they are missing —
 * 'load' (the manifest and what it reads), a documentation locale, or 'all'. Null when there is no
 * such preset; a failed download throws a PresetDownloadError.
 */
async function presetWith(id, wanted) {
  if (!presetCatalog.presetIds().includes(id)) return null;
  const dir = await presetCatalog.ensurePreset(id, wanted);
  return dir ? readPreset(id, dir) : null;
}

/** The answer for a preset that could not come down. */
function presetDownloadFailed(res, err) {
  if (!(err instanceof presetCatalog.PresetDownloadError)) return res.status(500).json({ error: err.message });
  return res.status(502).json({ code: 'preset-download', error: err.message });
}

/**
 * What stops a preset from loading. Checked when listing, so a broken one says why on screen
 * instead of failing halfway through a load. The framework classes of the algorithms are the one
 * thing left to the load itself: only the plugin knows them, and asking costs a JVM.
 */
function presetProblems(p) {
  const out = [];
  if (!/^[a-z0-9][a-z0-9-]*$/.test(p.id)) out.push(`The folder name "${p.id}" is not a valid id: use lower-case letters, digits and hyphens.`);
  if (!Number.isInteger(p.version) || p.version < 1) out.push('version must be a whole number from 1 up.');
  // Optional, so a hand-made preset without one still loads; the ones shipped here all carry it.
  if (p.versionDate !== null && !isCalendarDate(p.versionDate)) out.push('versionDate must be a date written YYYY-MM-DD.');
  if (!p.name.en) out.push('name.en is required.');
  if (p.region !== null && !PRESET_REGIONS.includes(p.region)) out.push(`region must be one of ${PRESET_REGIONS.join(', ')}.`);
  if (p.country !== null && !/^[A-Z]{2}$/.test(String(p.country))) out.push('country must be an ISO 3166 code of two capital letters.');

  const names = (kind, list) => {
    const seen = new Set();
    for (const item of list) {
      const name = typeof item?.name === 'string' ? item.name.trim() : '';
      if (!name || name.length > 100) out.push(`Every ${kind} needs a name of up to 100 characters.`);
      else if (seen.has(name)) out.push(`Two ${kind}s are called "${name}".`);
      seen.add(name);
    }
    return seen;
  };
  const classifierNames = names('classifier', p.classifiers);
  const domainNames = names('domain', p.domains);
  names('algorithm', p.algorithms);

  const set = p.profileSet;
  if (typeof set.name !== 'string' || !set.name.trim() || set.name.length > 100) out.push('profileSet.name is required, up to 100 characters.');
  if (thresholdProblem(set.threshold ?? THRESHOLD_DEFAULT)) out.push('profileSet.threshold must be a whole number from 1 to 100.');
  const members = listOf(set.classifiers);
  if (!members.length) out.push('profileSet.classifiers must name at least one classifier.');
  for (const name of members) {
    if (!classifierNames.has(name)) out.push(`profileSet.classifiers names "${name}", which is not among the classifiers.`);
  }

  for (const file of p.files) {
    if (typeof file !== 'string' || !file || path.basename(file) !== file) out.push(`files: "${file}" must be a plain file name.`);
    else if (!fs.existsSync(path.join(p.dir, 'files', file))) out.push(`files: ${file} is not in the files/ folder.`);
  }
  const declared = new Set(p.files);
  const undeclared = (kind, item) => {
    for (const ref of presetFileRefs(item.config)) {
      if (!declared.has(ref)) out.push(`${kind} "${item.name}" reads ${ref}, which files does not list.`);
    }
  };

  for (const c of p.classifiers) {
    if (!classifierKit.isFramework(c.framework)) { out.push(`classifier "${c.name}": "${c.framework}" is not a classifier framework.`); continue; }
    // Everything the set leans on ships with it, the same rule the engine sync follows.
    if (!domainNames.has(c.domain)) out.push(`classifier "${c.name}" votes for "${c.domain}", which is not among the domains.`);
    undeclared('classifier', c);
    const { errors } = classifierKit.reviewClassifier(c.framework, resolvePresetFiles(c.config, filesDirPath()));
    for (const e of errors) out.push(`classifier "${c.name}": ${e.message}`);
  }
  for (const a of p.algorithms) {
    if (typeof a.framework !== 'string' || !a.framework) out.push(`algorithm "${a.name}" has no framework.`);
    undeclared('algorithm', a);
  }

  if (!p.packs || typeof p.packs !== 'object' || Array.isArray(p.packs)) {
    out.push('packs must be an object.');
  } else {
    for (const key of Object.keys(p.packs)) {
      if (key !== 'essential') out.push(`packs.${key}: the only pack a preset declares is essential; extended is everything.`);
    }
    const essential = p.packs.essential;
    if (essential !== undefined) {
      const listed = listOf(essential?.domains);
      if (!listed.length) out.push('packs.essential.domains must name at least one domain.');
      for (const name of listed) {
        if (!domainNames.has(name)) out.push(`packs.essential.domains names "${name}", which is not among the domains.`);
      }
      if (listed.length && !members.some((m) => p.classifiers.some((c) => c.name === m && listed.includes(c.domain)))) {
        out.push('packs.essential leaves the profile set with no classifier.');
      }
    }
  }
  return out;
}

const presetLoad = (id) => db.prepare(`
  SELECT version, COALESCE(pack, 'extended') AS pack, loaded_at FROM preset_loads WHERE preset_id = ?
`).get(id) ?? null;

/** What the settings tab lists. */
function presetListing(p) {
  // A broken manifest may not hold the shapes a pack is cut from; its counts are all it can show.
  const packs = p.catalog ? Object.keys(p.packs) : p.problems.length ? ['extended'] : presetPackIds(p);
  const size = (p.files ?? []).length && p.catalog ? p.files.reduce((n, f) => n + f.size, 0) : null;
  return {
    id: p.id,
    version: p.version,
    versionDate: p.versionDate,
    region: p.region,
    country: p.country,
    name: p.name,
    summary: p.summary,
    profileSet: { name: p.profileSet.name ?? '' },
    packs: p.catalog ? p.packs : Object.fromEntries(packs.map((pack) => [pack, presetCounts(presetPack(p, pack))])),
    docs: p.docs,
    loaded: presetLoad(p.id),
    problems: p.problems,
    // Whether its files are here, and how much a load would still bring down (bytes).
    download: { ...p.download, total: size },
    // How many of its objects went to the Delphix configured now: the cleanup has something to look at.
    sentHere: sentToCurrent(p.id),
  };
}

/** How many objects of a preset are recorded as sent to the configured destination. */
function sentToCurrent(presetId) {
  const cfg = delphixCfg();
  if (!delphix.isConfigured(cfg)) return 0;
  return db.prepare('SELECT COUNT(*) AS n FROM delphix_sent WHERE origin = ? AND preset_id = ?')
    .get(delphix.origin(cfg), presetId).n;
}

/**
 * Where each item of one pack of a preset goes, and what is in the way.
 *
 * The row a load writes is the one tagged with this preset and item — found even if a classifier
 * or set was renamed here — or else the one holding the name. Anything holding the name that is
 * not that row, or a row holding it that did not come from this preset, is a conflict: loading
 * would overwrite or remove something the user made, so it is refused unless confirmed.
 *
 * The profile set is found by the preset alone: there is one per preset, and its name carries the
 * version, so the name it was loaded under is not the one it ships with now.
 */
function planPreset(p, pack) {
  const view = presetPack(p, pack);
  const plan = { view, targets: new Map(), clashes: [], conflicts: [] };
  const items = [
    ...view.algorithms.map((item) => ['algorithm', item]),
    ...view.domains.map((item) => ['domain', item]),
    ...view.classifiers.map((item) => ['classifier', item]),
    ['profileSet', view.profileSet],
  ];
  for (const [kind, item] of items) {
    const table = PRESET_TABLES[kind];
    const name = item.name.trim();
    const tagged = kind === 'profileSet'
      ? db.prepare('SELECT * FROM profile_sets WHERE preset_id = ? ORDER BY id').get(p.id)
      : db.prepare(`SELECT * FROM ${table} WHERE preset_id = ? AND preset_item = ?`).get(p.id, name);
    const holders = db.prepare(`SELECT * FROM ${table} WHERE name = ?`).all(name);
    const target = tagged ?? holders[0] ?? null;
    plan.targets.set(`${kind}:${name}`, target);
    if (target && target.preset_id !== p.id) plan.conflicts.push({ kind, name });
    for (const row of holders.filter((r) => r.id !== target?.id)) {
      plan.clashes.push({ kind, row });
      plan.conflicts.push({ kind, name });
    }
  }

  // A file is in the way only when this preset did not put it there: after the first load of a
  // pack, resetting means overwriting its files. A file only the other pack reads was never copied.
  const loaded = presetLoad(p.id);
  const copied = presetCopiedFiles(p, loaded);
  for (const file of view.files) {
    if (copied.has(file)) continue;
    const dest = path.join(filesDirPath(), file);
    if (fs.existsSync(dest) && !fs.readFileSync(dest).equals(fs.readFileSync(path.join(p.dir, 'files', file)))) {
      plan.conflicts.push({ kind: 'file', name: file });
    }
  }
  plan.loaded = loaded;
  plan.copied = copied;
  return plan;
}

/**
 * The files the last load of a preset copied: the ones its pack reads. Only those are the preset's
 * to overwrite or remove — a file of the same name it never copied belongs to someone else.
 */
function presetCopiedFiles(p, loaded) {
  if (!loaded) return new Set();
  return new Set(presetPack(p, presetPackIds(p).includes(loaded.pack) ? loaded.pack : 'extended').files);
}

function removePresetClash(kind, id) {
  if (kind === 'classifier') db.prepare('DELETE FROM profile_set_classifiers WHERE classifier_id = ?').run(id);
  if (kind === 'profileSet') db.prepare('DELETE FROM profile_set_classifiers WHERE profile_set_id = ?').run(id);
  db.prepare(`DELETE FROM ${PRESET_TABLES[kind]} WHERE id = ?`).run(id);
}

/** The rows tagged with a preset, as `{kind, row}`. */
const presetRows = (presetId) => Object.entries(PRESET_TABLES).flatMap(([kind, table]) => (
  db.prepare(`SELECT * FROM ${table} WHERE preset_id = ?`).all(presetId).map((row) => ({ kind, row }))));

/** A stored configuration; one that does not parse references nothing. */
function storedConfig(text) {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

/**
 * Removes rows a preset brought. What something else still leans on stays — a saved algorithm of
 * the user's inside a chain, a domain another classifier votes for, a classifier in another set —
 * and, since it stays, so does what it leans on in turn. What stays loses the tag: it is no longer
 * the preset's to reset or remove.
 */
function removePresetRows(doomed) {
  const key = (kind, id) => `${kind}:${id}`;
  const going = new Set(doomed.map(({ kind, row }) => key(kind, row.id)));
  const staying = (kind, row) => !going.has(key(kind, row.id));

  const algorithms = db.prepare('SELECT id, name, config FROM saved_algorithms').all()
    .map((row) => ({ ...row, refs: delphix.algorithmReferenceNames(storedConfig(row.config)) }));
  const domains = db.prepare('SELECT id, name, default_algorithm, default_tokenization FROM domains').all();
  const classifiers = db.prepare('SELECT id, domain_name FROM classifiers').all();
  const memberships = db.prepare('SELECT profile_set_id, classifier_id FROM profile_set_classifiers').all();

  const spare = (kind, isUsed) => {
    let changed = false;
    for (const { kind: k, row } of doomed) {
      if (k === kind && going.has(key(kind, row.id)) && isUsed(row)) { going.delete(key(kind, row.id)); changed = true; }
    }
    return changed;
  };
  for (let changed = true; changed;) {
    const algorithmsUsed = new Set([
      ...algorithms.filter((a) => staying('algorithm', a)).flatMap((a) => a.refs),
      ...domains.filter((d) => staying('domain', d)).flatMap((d) => [d.default_algorithm, d.default_tokenization]),
    ]);
    const domainsUsed = new Set(classifiers.filter((c) => staying('classifier', c)).map((c) => c.domain_name));
    const classifiersUsed = new Set(memberships.filter((m) => staying('profileSet', { id: m.profile_set_id })).map((m) => m.classifier_id));
    changed = [
      spare('algorithm', (row) => algorithmsUsed.has(row.name)),
      spare('domain', (row) => domainsUsed.has(row.name)),
      spare('classifier', (row) => classifiersUsed.has(row.id)),
    ].some(Boolean);
  }

  const removed = [];
  const kept = [];
  for (const { kind, row } of doomed) {
    if (going.has(key(kind, row.id))) {
      removePresetClash(kind, row.id);
      removed.push({ kind, name: row.name });
    } else {
      db.prepare(`UPDATE ${PRESET_TABLES[kind]} SET preset_id = NULL, preset_item = NULL WHERE id = ?`).run(row.id);
      kept.push({ kind, name: row.name });
    }
  }
  return { removed, kept };
}

/**
 * Deletes the preset's files that a load or unload left without a reader. A file stays when any
 * configuration here still points at it, or when its content is no longer what the preset ships —
 * an edit made in the files tab is the user's.
 */
function removePresetFiles(p, names) {
  const dir = filesDirPath();
  const read = new Set([
    ...db.prepare('SELECT config FROM saved_algorithms').all(),
    ...db.prepare('SELECT config FROM classifiers').all(),
  ].flatMap((row) => delphix.configStrings(storedConfig(row.config))));
  const removed = [];
  const kept = [];
  for (const name of names) {
    const dest = path.join(dir, name);
    if (!fs.existsSync(dest)) continue;
    const shipped = path.join(p.dir, 'files', name);
    if (read.has(pathToFileURL(dest).href) || !fs.existsSync(shipped) || !fs.readFileSync(dest).equals(fs.readFileSync(shipped))) {
      kept.push({ kind: 'file', name });
      continue;
    }
    fs.unlinkSync(dest);
    removed.push({ kind: 'file', name });
  }
  return { removed, kept };
}

/**
 * Writes a planned pack. The engine link of a row it lands on is kept, so sending the set to
 * Delphix after a reset updates what is there instead of creating a copy.
 *
 * What the preset brought before and this pack does not carry — the other pack's items, or items a
 * newer version dropped — is removed, unless something else still uses it.
 */
function applyPreset(p, plan, displayName) {
  const { view } = plan;
  const dir = filesDirPath();
  const target = (kind, name) => plan.targets.get(`${kind}:${name.trim()}`);
  const classifierIds = new Map();
  // `kind:id` of every row this load writes; what else carries the tag is what the pack dropped.
  const written = new Set();
  const wrote = (kind, id) => { written.add(`${kind}:${id}`); return id; };
  let setId;
  let leftovers;

  db.exec('BEGIN');
  try {
    for (const { kind, row } of plan.clashes) removePresetClash(kind, row.id);

    for (const a of view.algorithms) {
      const name = a.name.trim();
      const config = JSON.stringify(resolvePresetFiles(a.config, dir));
      const row = target('algorithm', name);
      if (row) {
        db.prepare(`
          UPDATE saved_algorithms SET name = ?, framework = ?, display_name = ?, config = ?, input = ?, output = NULL,
            preset_id = ?, preset_item = ?, updated_at = datetime('now')
          WHERE id = ?
        `).run(name, a.framework, displayName.get(a.framework), config, String(a.input ?? ''), p.id, name, wrote('algorithm', row.id));
      } else {
        wrote('algorithm', Number(db.prepare(`
          INSERT INTO saved_algorithms (name, framework, display_name, config, input, key_value, output, preset_id, preset_item)
          VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)
        `).run(name, a.framework, displayName.get(a.framework), config, String(a.input ?? ''), MASKING_KEY, p.id, name).lastInsertRowid));
      }
    }

    for (const d of view.domains) {
      const name = d.name.trim();
      const row = target('domain', name);
      const algorithm = String(d.algorithm ?? '');
      const tokenization = String(d.tokenization ?? '');
      if (row) {
        db.prepare(`
          UPDATE domains SET default_algorithm = ?, default_tokenization = ?, preset_id = ?, preset_item = ?, updated_at = datetime('now')
          WHERE id = ?
        `).run(algorithm, tokenization, p.id, name, wrote('domain', row.id));
      } else {
        wrote('domain', Number(db.prepare(`
          INSERT INTO domains (name, default_algorithm, default_tokenization, preset_id, preset_item) VALUES (?, ?, ?, ?, ?)
        `).run(name, algorithm, tokenization, p.id, name).lastInsertRowid));
      }
    }

    for (const c of view.classifiers) {
      const name = c.name.trim();
      const row = target('classifier', name);
      const config = JSON.stringify(resolvePresetFiles(c.config, dir));
      if (row) {
        // The engine will not change a classifier's framework, so a row that had another one is
        // no longer the engine's classifier: it loses the link, and sending it creates a new one.
        const keepLink = row.framework === c.framework;
        db.prepare(`
          UPDATE classifiers SET name = ?, framework = ?, domain_name = ?, description = ?, config = ?,
            delphix_id = ?, delphix_origin = ?, preset_id = ?, preset_item = ?, updated_at = datetime('now')
          WHERE id = ?
        `).run(name, c.framework, c.domain, String(c.description ?? ''), config,
          keepLink ? row.delphix_id : null, keepLink ? row.delphix_origin : null, p.id, name, row.id);
        classifierIds.set(name, row.id);
      } else {
        const info = db.prepare(`
          INSERT INTO classifiers (name, framework, domain_name, description, config, preset_id, preset_item)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(name, c.framework, c.domain, String(c.description ?? ''), config, p.id, name);
        classifierIds.set(name, Number(info.lastInsertRowid));
      }
    }

    const set = view.profileSet;
    const setName = set.name.trim();
    const setRow = target('profileSet', setName);
    const threshold = Number(set.threshold ?? THRESHOLD_DEFAULT);
    if (setRow) {
      db.prepare(`
        UPDATE profile_sets SET name = ?, description = ?, assignment_threshold = ?, preset_id = ?, preset_item = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(setName, String(set.description ?? ''), threshold, p.id, setName, setRow.id);
      setId = setRow.id;
    } else {
      setId = Number(db.prepare(`
        INSERT INTO profile_sets (name, description, assignment_threshold, preset_id, preset_item) VALUES (?, ?, ?, ?, ?)
      `).run(setName, String(set.description ?? ''), threshold, p.id, setName).lastInsertRowid);
    }
    setMembers(setId, listOf(set.classifiers).map((name) => classifierIds.get(name.trim())));

    wrote('profileSet', setId);
    for (const id of classifierIds.values()) wrote('classifier', id);
    leftovers = removePresetRows(presetRows(p.id).filter(({ kind, row }) => !written.has(`${kind}:${row.id}`)));

    db.prepare(`
      INSERT INTO preset_loads (preset_id, version, pack, loaded_at) VALUES (?, ?, ?, datetime('now'))
      ON CONFLICT(preset_id) DO UPDATE SET version = excluded.version, pack = excluded.pack, loaded_at = excluded.loaded_at
    `).run(p.id, p.version, view.pack);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  ensureDir(dir);
  for (const file of view.files) fs.copyFileSync(path.join(p.dir, 'files', file), path.join(dir, file));
  const carried = new Set(view.files);
  const files = removePresetFiles(p, [...plan.copied].filter((file) => !carried.has(file)));
  return {
    mode: !plan.loaded ? 'loaded' : plan.loaded.pack === view.pack ? 'reset' : 'switched',
    pack: view.pack,
    profileSetId: setId,
    files: view.files,
    removed: [...leftovers.removed, ...files.removed],
    kept: [...leftovers.kept, ...files.kept],
  };
}

app.get('/api/presets', (req, res) => {
  res.json(readPresets().map(presetListing));
});

/** The documentation PDF, in the requested language when there is one, else English, else any. */
app.get('/api/presets/:id/doc', async (req, res) => {
  const listed = readPresets().find((x) => x.id === req.params.id);
  if (!listed) return res.status(404).json({ error: 'No pre-configured discovery policy by that id.' });
  const locale = [req.query.locale, 'en', ...listed.docs].find((l) => listed.docs.includes(l));
  if (!locale) return res.status(404).json({ code: 'no-doc', error: 'This discovery policy has no documentation yet.' });
  // Only the PDF asked for comes down, not the other languages.
  let dir;
  try { dir = await presetCatalog.ensurePreset(listed.id, locale); } catch (err) { return presetDownloadFailed(res, err); }
  res.download(path.join(dir, `doc.${locale}.pdf`), `${listed.id}.${locale}.pdf`);
});

/**
 * The preset as a zip that loads it into Delphix without this tool: its documentation, an import
 * script for bash and one for PowerShell, and every object already shaped for the engine's API and
 * for Data Control Tower's. See preset-bundle.js.
 */
app.get('/api/presets/:id/bundle', async (req, res) => {
  let p;
  try { p = await presetWith(req.params.id, 'all'); } catch (err) { return presetDownloadFailed(res, err); }
  if (!p) return res.status(404).json({ error: 'No pre-configured discovery policy by that id.' });
  if (p.problems.length) {
    return res.status(400).json({ code: 'preset-invalid', problems: p.problems, error: p.problems.join(' ') });
  }
  try {
    const zip = presetBundle(p, presetPack);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${p.id}-v${p.version}.zip"`);
    res.send(zip);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Takes a preset's zip copied here by hand — its data or its package, from the release — for a
 * machine that cannot reach GitHub. The body is the zip itself.
 */
app.post('/api/presets/import', express.raw({ type: () => true, limit: '200mb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Send the zip as the request body.' });
  try {
    res.json(await presetCatalog.importPackage(req.body));
  } catch (err) {
    if (err instanceof presetCatalog.PresetDownloadError) return res.status(400).json({ code: 'preset-package', error: err.message });
    res.status(500).json({ error: err.message });
  }
});

/**
 * Creates one pack of the preset — `pack` is essential or extended, extended when left out. When
 * the preset was loaded before, every row goes back the way it ships, and what the chosen pack does
 * not carry is removed. Answers 409 with `conflicts` when that would overwrite something that did
 * not come from it; sending `overwrite: true` is the confirmation.
 */
app.post('/api/presets/:id/load', async (req, res) => {
  let p;
  try { p = await presetWith(req.params.id, 'load'); } catch (err) { return presetDownloadFailed(res, err); }
  if (!p) return res.status(404).json({ error: 'No pre-configured discovery policy by that id.' });
  if (p.problems.length) {
    return res.status(400).json({ code: 'preset-invalid', problems: p.problems, error: p.problems.join(' ') });
  }
  const pack = req.body?.pack ?? 'extended';
  if (!presetPackIds(p).includes(pack)) {
    return res.status(400).json({ code: 'preset-pack', error: `This discovery policy has no ${String(pack)} pack.` });
  }

  let displayName;
  try {
    displayName = new Map((await runJava({ command: 'list' })).map((a) => [a.className, a.displayName]));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
  const plan = planPreset(p, pack);
  const unknown = plan.view.algorithms.filter((a) => !displayName.has(a.framework));
  if (unknown.length) {
    const problems = unknown.map((a) => `algorithm "${a.name}": the plugin has no framework ${a.framework}.`);
    return res.status(400).json({ code: 'preset-invalid', problems, error: problems.join(' ') });
  }

  if (plan.conflicts.length && req.body?.overwrite !== true) {
    return res.status(409).json({
      code: 'preset-conflict',
      conflicts: plan.conflicts,
      error: `Already on this machine, and not from this discovery policy: ${plan.conflicts.map((c) => c.name).join(', ')}.`,
    });
  }
  try {
    res.json(applyPreset(p, plan, displayName));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Removes what the preset brought: every row tagged with it, and the files it copied that nothing
 * reads any more. What something else here still uses is kept and named in `kept`. The engine is
 * not touched — what was sent to Delphix stays there.
 */
app.post('/api/presets/:id/unload', async (req, res) => {
  // What it brought is found by its tag; the files are compared with the ones it ships, so those
  // come down if they are not here.
  let p;
  try { p = await presetWith(req.params.id, 'load'); } catch (err) { return presetDownloadFailed(res, err); }
  if (!p) return res.status(404).json({ error: 'No pre-configured discovery policy by that id.' });

  const copied = presetCopiedFiles(p, presetLoad(p.id));
  let rows;
  db.exec('BEGIN');
  try {
    rows = removePresetRows(presetRows(p.id));
    db.prepare('DELETE FROM preset_loads WHERE preset_id = ?').run(p.id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    return res.status(500).json({ error: err.message });
  }
  const files = removePresetFiles(p, [...copied]);
  // Unloaded, its download is only taking room: it comes down again if it is used again.
  presetCatalog.dropDownload(p.id);
  res.json({ removed: [...rows.removed, ...files.removed], kept: [...rows.kept, ...files.kept] });
});

// ── A preset's leftovers on Delphix ───────────────────────────────────────────
//
// A new version, another pack or an unload takes rows away here, never there: what the preset sent
// stays on Delphix, unused or, worse, still run by a job (issue #20). `delphix_sent` remembers what
// went; whatever this machine no longer has is a leftover. Only a preset's own objects, recorded as
// sent from here, are ever offered — the user's, and anything made on Delphix, never. Nothing goes
// without the user picking it, and each object comes with what still uses it there.

const CLEANUP_ORDER = ['profileSet', 'classifier', 'domain', 'algorithm'];
const NAME_FIELD = { algorithm: 'algorithmName', domain: 'domainName', classifier: 'classifierName', profileSet: 'profileSetName' };

/**
 * What the preset left on the configured destination: each object still there, recorded as sent
 * from here, that no row here is anymore — with what uses it there besides the other leftovers.
 * Records of objects Delphix no longer has are dropped.
 */
async function presetLeftovers(cfg, presetId) {
  const origin = delphix.origin(cfg);
  const sent = db.prepare('SELECT * FROM delphix_sent WHERE origin = ? AND preset_id = ?').all(origin, presetId);
  if (!sent.length) return { origin, items: [], jobsChecked: true };

  // Still here: a row of the kind with the name, or linked to the object there.
  const linked = (table) => db.prepare(`SELECT name, delphix_origin, ${table === 'saved_algorithms' ? 'delphix_name' : 'delphix_id'} AS ref FROM ${table}`).all();
  const here = { algorithm: new Set(), domain: new Set(), classifier: new Set(), profileSet: new Set() };
  for (const r of linked('saved_algorithms')) { here.algorithm.add(`name:${r.name}`); if (r.delphix_origin === origin && r.ref) here.algorithm.add(`ref:${r.ref}`); }
  for (const r of db.prepare('SELECT name FROM domains').all()) { here.domain.add(`name:${r.name}`); here.domain.add(`ref:${r.name}`); }
  for (const [kind, table] of [['classifier', 'classifiers'], ['profileSet', 'profile_sets']]) {
    for (const r of linked(table)) { here[kind].add(`name:${r.name}`); if (r.delphix_origin === origin && r.ref != null) here[kind].add(`ref:${r.ref}`); }
  }
  const gone = sent.filter((s) => !here[s.kind].has(`ref:${s.ref}`) && !here[s.kind].has(`name:${s.name}`));
  if (!gone.length) return { origin, items: [], jobsChecked: true };

  const [algorithms, domains, classifiers, profileSets, jobs] = await Promise.all([
    delphix.listAlgorithms(cfg), delphix.listDomains(cfg), delphix.listClassifiers(cfg), delphix.listProfileSets(cfg),
    delphix.listProfileJobs(cfg).catch(() => null),
  ]);
  const remote = {
    algorithm: new Map(algorithms.filter((a) => a.createdBy).map((a) => [a.algorithmName, a])),
    domain: new Map(domains.filter((d) => d.createdBy !== null).map((d) => [d.domainName, d])),
    classifier: new Map(classifiers.filter((c) => !c.builtIn).map((c) => [String(c.classifierId), c])),
    profileSet: new Map(profileSets.filter((p) => !p.builtIn).map((p) => [String(p.profileSetId), p])),
  };
  const drop = db.prepare('DELETE FROM delphix_sent WHERE origin = ? AND kind = ? AND ref = ?');
  const items = [];
  for (const s of gone) {
    const there = remote[s.kind].get(s.ref);
    if (!there) { drop.run(origin, s.kind, s.ref); continue; }
    const name = there[NAME_FIELD[s.kind]] ?? s.name;
    items.push({ kind: s.kind, ref: s.ref, name });
  }

  // What uses each one there. Another leftover is kept apart, in `heldBy`: it can go first, in the
  // same cleanup, and only while it stays does this one have to.
  const leaving = new Set(items.map((i) => `${i.kind}:${i.ref}`));
  for (const item of items) {
    const used = [];
    const held = [];
    const user = (kind, ref, name) => (leaving.has(`${kind}:${ref}`) ? held.push(`${kind}:${ref}`) : used.push({ kind, name }));
    if (item.kind === 'algorithm') {
      for (const d of domains) {
        if (d.defaultAlgorithmCode === item.ref || d.defaultTokenizationCode === item.ref) user('domain', d.domainName, d.domainName);
      }
      for (const a of algorithms) {
        if (a.algorithmName !== item.ref && delphix.algorithmReferenceNames(a.config ?? {}).includes(item.ref)) {
          user('algorithm', a.algorithmName, a.algorithmName);
        }
      }
    } else if (item.kind === 'domain') {
      for (const c of classifiers) if (c.domainName === item.ref) user('classifier', String(c.classifierId), c.classifierName);
    } else if (item.kind === 'classifier') {
      for (const p of profileSets) {
        if ((p.classifierIds ?? []).map(String).includes(item.ref)) user('profileSet', String(p.profileSetId), p.profileSetName);
      }
    } else {
      for (const j of jobs ?? []) if (String(j.profileSetId) === item.ref) used.push({ kind: 'profileJob', name: j.name });
    }
    item.usedBy = used;
    item.heldBy = held;
  }
  items.sort((a, b) => CLEANUP_ORDER.indexOf(a.kind) - CLEANUP_ORDER.indexOf(b.kind) || a.name.localeCompare(b.name));
  return { origin, items, jobsChecked: jobs !== null };
}

app.get('/api/presets/:id/delphix-leftovers', async (req, res) => {
  const cfg = delphixCfg();
  if (!delphix.isConfigured(cfg)) return res.status(400).json({ code: 'not-configured', error: 'No Delphix integration configured yet.' });
  try {
    res.json(await presetLeftovers(cfg, req.params.id));
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

/**
 * Deletes the leftovers the user picked, in an order Delphix accepts: policies, classifiers, data
 * classes, then algorithms — one that another picked algorithm references after it. Only what the
 * list above offers can go, whatever the request names. A refusal is reported and the rest goes on.
 */
app.post('/api/presets/:id/delphix-leftovers/delete', async (req, res) => {
  const cfg = delphixCfg();
  if (!delphix.isConfigured(cfg)) return res.status(400).json({ code: 'not-configured', error: 'No Delphix integration configured yet.' });
  if (syncJob) return refuseConcurrentSync(res);
  const asked = new Set((Array.isArray(req.body?.items) ? req.body.items : []).map((i) => `${i?.kind}:${i?.ref}`));
  let plan;
  try {
    plan = await presetLeftovers(cfg, req.params.id);
  } catch (err) {
    return res.status(502).json({ error: err.message });
  }
  const picked = plan.items.filter((i) => asked.has(`${i.kind}:${i.ref}`));

  // Algorithms that reference another picked one go before it.
  const algorithms = picked.filter((i) => i.kind === 'algorithm');
  const config = new Map((await delphix.listAlgorithms(cfg).catch(() => [])).map((a) => [a.algorithmName, a.config ?? {}]));
  const ordered = [];
  for (let left = [...algorithms]; left.length;) {
    const free = left.filter((i) => !left.some((o) => o !== i && delphix.algorithmReferenceNames(config.get(o.ref) ?? {}).includes(i.ref)));
    const next = free.length ? free : left;   // a cycle: Delphix will say which it refuses
    ordered.push(...next);
    left = left.filter((i) => !next.includes(i));
  }
  const queue = [...picked.filter((i) => i.kind !== 'algorithm'), ...ordered];

  const remove = {
    profileSet: (ref) => delphix.deleteProfileSet(cfg, ref),
    classifier: (ref) => delphix.deleteClassifier(cfg, ref),
    domain: (ref) => delphix.deleteDomain(cfg, ref),
    algorithm: (ref) => delphix.deleteAlgorithm(cfg, ref),
  };
  // What uses it and is not going (unpicked, or refused just now) keeps it: no point asking Delphix.
  const going = new Set(picked.map((i) => `${i.kind}:${i.ref}`));
  const results = [];
  for (const item of queue) {
    if (item.heldBy.some((h) => !going.has(h))) {
      going.delete(`${item.kind}:${item.ref}`);
      results.push({ kind: item.kind, ref: item.ref, name: item.name, deleted: false, skipped: true });
      continue;
    }
    try {
      await remove[item.kind](item.ref);
      db.prepare('DELETE FROM delphix_sent WHERE origin = ? AND kind = ? AND ref = ?').run(plan.origin, item.kind, item.ref);
      results.push({ kind: item.kind, ref: item.ref, name: item.name, deleted: true });
    } catch (err) {
      going.delete(`${item.kind}:${item.ref}`);
      results.push({ kind: item.kind, ref: item.ref, name: item.name, deleted: false, error: err.message });
    }
  }
  res.json({ results });
});

// SPA fallback
app.get('*', (req, res) => {
  res.sendFile(path.join(DIST, 'index.html'));
});

// ── Start ─────────────────────────────────────────────────────────────────────

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  const v = VERSION.display ? ` ${VERSION.display}` : '';
  console.log(`Delphix Masking Helper${v} running at http://localhost:${PORT}`);
  const missing = missingJars();
  if (missing.length) {
    console.warn(`\n  ⚠  ${SETUP_HINT}`);
    console.warn(`     Nothing found for: ${missing.join(', ')}\n`);
  }
});
