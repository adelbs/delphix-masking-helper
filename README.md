# Delphix Masking Helper

**English** · [Português (BR)](README.pt-BR.md) · [Español](README.es.md)

📘 **[User manual](https://adelbs.github.io/delphix-masking-helper/manual.html)** · 📖 **[Framework reference](https://adelbs.github.io/delphix-masking-helper/frameworks.html)**

A utility that helps you set up masking projects with Delphix. It helps you:

- understand how each of the 31 masking frameworks works;
- test algorithms against real values, without running a masking job;
- test classifiers before putting them in Delphix;
- configure complex algorithms with the help of AI, in plain language;
- develop and test hooks.

It also ships a collection of masking policies for several countries, ready to use (see the
[list below](#masking-policy-collection)). How to use each screen is in the
[user manual](https://adelbs.github.io/delphix-masking-helper/manual.html).

![A Regex Decompose algorithm masking an e-mail typed in, and a classifier tested against a column described on screen](docs/demo.gif)

> ### Independent project, and it needs an active Delphix licence
>
> **No affiliation with Delphix.** This is an independent open source project. It is not built,
> endorsed, reviewed or supported by Delphix or its owners, and nothing here is an official
> product. Delphix and the product names used here are trademarks of their respective owners.
>
> **An active Delphix licence is required.** The masking frameworks live in Delphix product jars,
> which are licensed and are **not** distributed here — this project neither ships nor replaces
> them. You must already be entitled to them and able to obtain the Masking Devkit (SDK) from
> Delphix, normally through an active licence and your account team. Drop fifteen jars into
> `lib/` — see [How it works](#how-it-works) below.
> Reference: [Compliance Algorithm SDK](https://portal.perforce.com/s/article/Compliance-Algorithm-SDK-for-Guidewire-1728062704114).

## Framework guide

📖 **[Browse the framework reference online](https://adelbs.github.io/delphix-masking-helper/frameworks.html)** — the same content as the PDFs, in three languages.

Or read the PDF documentation, in three languages:

| Language | File |
|---|---|
| English | [`docs/delphix-frameworks-guide.en.pdf`](docs/delphix-frameworks-guide.en.pdf) |
| Português (BR) | [`docs/delphix-frameworks-guide.pt-BR.pdf`](docs/delphix-frameworks-guide.pt-BR.pdf) |
| Español | [`docs/delphix-frameworks-guide.es.pdf`](docs/delphix-frameworks-guide.es.pdf) |

## How it works

The tool runs the real frameworks out of the Delphix masking plugin, so it needs a handful of jars
from the Delphix product. **They are not distributed with this repository** — they are licensed
Delphix files. You supply them yourself, once.

1. Request the **Masking Devkit (SDK)** for your Continuous Compliance Engine version from Delphix, through
   your account team or the support portal. Delphix documents the SDK here:
   [Compliance Algorithm SDK](https://portal.perforce.com/s/article/Compliance-Algorithm-SDK-for-Guidewire-1728062704114).
2. Unpack it and copy these fifteen jars from `sdkTools/lib/` into [`lib/`](lib/):

| Jar | Jar |
|---|---|
| `delphix-algorithm-plugin-*.jar` | `masking-extensibility-api-*.jar` |
| `jackson-annotations-*.jar` | `jackson-core-*.jar` |
| `jackson-databind-*.jar` | `jackson-datatype-jdk8-*.jar` |
| `jackson-datatype-jsr310-*.jar` | `jackson-module-jsonSchema-*.jar` |
| `guava-*.jar` | `failureaccess-*.jar` |
| `ant-*.jar` | `commons-codec-*.jar` |
| `commons-compiler-*.jar` | `commons-lang-*.jar` |
| `janino-*.jar` | |

See [`lib/README.md`](lib/README.md) for what each jar is for.

## Install or update

> **Prerequisites:** Node.js 22+ and Java 11+ installed, and the Delphix jars (see
> [How it works](#how-it-works)). The script checks the first two but does not install them; the
> jars go into `lib/` after installing — the app shows which are missing and where they go.

**macOS / Linux**

```bash
curl -fsSL https://adelbs.github.io/delphix-masking-helper/install.sh | bash
```

**Windows** — in PowerShell, not the Command Prompt: `irm` is a PowerShell command, and
`cmd.exe` answers `'irm' is not recognized`.

```powershell
irm https://adelbs.github.io/delphix-masking-helper/install.ps1 | iex
```

If that fails with `Could not create SSL/TLS secure channel`, PowerShell is negotiating TLS 1.0,
which GitHub no longer accepts — older Windows, Server 2016 among them. Run this first, in the
same window, and then the line above:

```powershell
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
```

Prefer to read it first? That is the same thing in two steps:

```bash
curl -fsSL https://adelbs.github.io/delphix-masking-helper/install.sh -o install.sh
less install.sh && bash install.sh
```

| Command | What it does |
|---|---|
| `dlpx-helper` | starts it and opens the browser |
| `dlpx-helper stop` | stops it |
| `dlpx-helper status` | says whether it is running |
| `dlpx-helper version` | shows the installed version |
| `dlpx-helper logs` | follows the log |
| `dlpx-helper update` | moves to the newest release |
| `dlpx-helper uninstall` | removes it (asks first) |

> The install is pinned to a release, not to the tip of `main`. So whenever you need to update,
> run `dlpx-helper update`.

## Masking policy collection

| Discovery policy | Law | Data classes | Classifiers | Algorithms | Documentation |
|---|---|---|---|---|---|
| [Argentina](presets/argentina-ley-25326/) | Ley 25.326 | 84 | 150 | 130 | [en](presets/argentina-ley-25326/doc.en.pdf) · [pt-BR](presets/argentina-ley-25326/doc.pt-BR.pdf) · [es](presets/argentina-ley-25326/doc.es.pdf) |
| [Belize](presets/belize-dpa-2021/) | Data Protection Act, 2021 | 72 | 126 | 84 | [en](presets/belize-dpa-2021/doc.en.pdf) · [pt-BR](presets/belize-dpa-2021/doc.pt-BR.pdf) · [es](presets/belize-dpa-2021/doc.es.pdf) |
| [Brazil](presets/brazil-lgpd/) | LGPD (Lei 13.709/2018) | 84 | 150 | 156 | [en](presets/brazil-lgpd/doc.en.pdf) · [pt-BR](presets/brazil-lgpd/doc.pt-BR.pdf) · [es](presets/brazil-lgpd/doc.es.pdf) |
| [Chile](presets/chile-ley-21719/) | Ley 21.719 | 73 | 134 | 97 | [en](presets/chile-ley-21719/doc.en.pdf) · [pt-BR](presets/chile-ley-21719/doc.pt-BR.pdf) · [es](presets/chile-ley-21719/doc.es.pdf) |
| [Colombia](presets/colombia-ley-1581/) | Ley 1581 de 2012 | 82 | 145 | 140 | [en](presets/colombia-ley-1581/doc.en.pdf) · [pt-BR](presets/colombia-ley-1581/doc.pt-BR.pdf) · [es](presets/colombia-ley-1581/doc.es.pdf) |
| [Costa Rica](presets/costarica-ley-8968/) | Ley 8968 | 81 | 143 | 168 | [en](presets/costarica-ley-8968/doc.en.pdf) · [pt-BR](presets/costarica-ley-8968/doc.pt-BR.pdf) · [es](presets/costarica-ley-8968/doc.es.pdf) |
| [Dominican Republic](presets/dominicana-ley-172-13/) | Ley 172-13 | 88 | 149 | 116 | [en](presets/dominicana-ley-172-13/doc.en.pdf) · [pt-BR](presets/dominicana-ley-172-13/doc.pt-BR.pdf) · [es](presets/dominicana-ley-172-13/doc.es.pdf) |
| [Ecuador](presets/ecuador-lopdp/) | LOPDP (2021) | 82 | 143 | 107 | [en](presets/ecuador-lopdp/doc.en.pdf) · [pt-BR](presets/ecuador-lopdp/doc.pt-BR.pdf) · [es](presets/ecuador-lopdp/doc.es.pdf) |
| [El Salvador](presets/elsalvador-ley-144/) | Decreto 144 (2024) | 85 | 145 | 105 | [en](presets/elsalvador-ley-144/doc.en.pdf) · [pt-BR](presets/elsalvador-ley-144/doc.pt-BR.pdf) · [es](presets/elsalvador-ley-144/doc.es.pdf) |
| [Guatemala](presets/guatemala-decreto-57-2008/) | LAIP (Decreto 57-2008) | 88 | 149 | 150 | [en](presets/guatemala-decreto-57-2008/doc.en.pdf) · [pt-BR](presets/guatemala-decreto-57-2008/doc.pt-BR.pdf) · [es](presets/guatemala-decreto-57-2008/doc.es.pdf) |
| [Jamaica](presets/jamaica-dpa-2020/) | Data Protection Act, 2020 | 74 | 129 | 83 | [en](presets/jamaica-dpa-2020/doc.en.pdf) · [pt-BR](presets/jamaica-dpa-2020/doc.pt-BR.pdf) · [es](presets/jamaica-dpa-2020/doc.es.pdf) |
| [Mexico](presets/mexico-lfpdppp/) | LFPDPPP (2025) | 83 | 155 | 148 | [en](presets/mexico-lfpdppp/doc.en.pdf) · [pt-BR](presets/mexico-lfpdppp/doc.pt-BR.pdf) · [es](presets/mexico-lfpdppp/doc.es.pdf) |
| [Nicaragua](presets/nicaragua-ley-787/) | Ley 787 | 89 | 152 | 157 | [en](presets/nicaragua-ley-787/doc.en.pdf) · [pt-BR](presets/nicaragua-ley-787/doc.pt-BR.pdf) · [es](presets/nicaragua-ley-787/doc.es.pdf) |
| [Panama](presets/panama-ley-81/) | Ley 81 de 2019 | 76 | 137 | 138 | [en](presets/panama-ley-81/doc.en.pdf) · [pt-BR](presets/panama-ley-81/doc.pt-BR.pdf) · [es](presets/panama-ley-81/doc.es.pdf) |
| [Peru](presets/peru-ley-29733/) | Ley 29733 | 85 | 146 | 119 | [en](presets/peru-ley-29733/doc.en.pdf) · [pt-BR](presets/peru-ley-29733/doc.pt-BR.pdf) · [es](presets/peru-ley-29733/doc.es.pdf) |
| [Portugal](presets/portugal-lei-58-2019/) | GDPR + Lei 58/2019 | 87 | 155 | 299 | [en](presets/portugal-lei-58-2019/doc.en.pdf) · [pt-BR](presets/portugal-lei-58-2019/doc.pt-BR.pdf) · [es](presets/portugal-lei-58-2019/doc.es.pdf) |
| [Spain](presets/spain-lopdgdd/) | GDPR + LOPDGDD | 83 | 149 | 341 | [en](presets/spain-lopdgdd/doc.en.pdf) · [pt-BR](presets/spain-lopdgdd/doc.pt-BR.pdf) · [es](presets/spain-lopdgdd/doc.es.pdf) |
| [United Kingdom](presets/uk-gdpr-dpa-2018/) | UK GDPR + DPA 2018 | 73 | 130 | 105 | [en](presets/uk-gdpr-dpa-2018/doc.en.pdf) · [pt-BR](presets/uk-gdpr-dpa-2018/doc.pt-BR.pdf) · [es](presets/uk-gdpr-dpa-2018/doc.es.pdf) |
| [Uruguay](presets/uruguay-ley-18331/) | Ley 18.331 | 83 | 143 | 111 | [en](presets/uruguay-ley-18331/doc.en.pdf) · [pt-BR](presets/uruguay-ley-18331/doc.pt-BR.pdf) · [es](presets/uruguay-ley-18331/doc.es.pdf) |

## Building locally

### Clone and run

Prerequisites: Node.js 22+ (the server uses the built-in `node:sqlite`), Java 11+ and the Delphix
jars in `lib/`.

```bash
git clone https://github.com/adelbs/delphix-masking-helper.git
cd delphix-masking-helper
npm install
npm install --prefix frontend
```

```bash
# Development: Express (port 3000) + Vite (port 5173) with hot-reload
npm run dev        # http://localhost:5173

# Production: builds the frontend and starts Express
npm start          # http://localhost:3000

# Build the frontend only
npm run build

# Types, lint, the policy catalog and the build — run it before opening a PR
npm run check
```

The Node server exposes a REST API and hands every masking operation to `AlgorithmRunner.jar`. The
React frontend is served by Vite in development and by Express in production.

### AlgorithmRunner

`java-runner/AlgorithmRunner.java` is a short-lived Java process (one per request) that:

1. reads JSON from stdin with `command`, `framework`, `config`, `input` and `key`;
2. instantiates the framework class through reflection;
3. applies the configuration via `ComponentConfigurator.applyConfiguration`;
4. builds a minimal `ComponentService`, with a `CryptoService` derived from the key;
5. calls `setup()` recursively, then `validate()`, then `mask(input)`;
6. returns the result as JSON on stdout.

To rebuild it after changing `AlgorithmRunner.java`:

```bash
cd java-runner
javac --release 11 -cp "$(ls ../lib/*.jar | tr '\n' ':')" AlgorithmRunner.java
jar cfe AlgorithmRunner.jar AlgorithmRunner *.class
```

`--release 11` matters: the jar is committed and nothing rebuilds it on the machine that installs
the tool, so this bytecode is what every user runs. Without the flag, anyone on an older Java than
yours hits `UnsupportedClassVersionError` on their first masking operation.

### Documentation

| What | Source | How to build it |
|---|---|---|
| Framework guide (PDF) | `docs/src/guide.<locale>.html` | `./docs/build.sh` (all) or `./docs/build.sh pt-BR es` |
| Website, with the user manual | `docs/site-content.mjs`, `docs/src/manual.<locale>.html` | `node docs/build-site.mjs` (`build.sh` runs it too) |
| Manual screenshots | the running app, on a database with nothing of yours | `MANUAL_URL=http://localhost:3100 node docs/capture-manual.mjs` |
| `demo.gif` | the running app | `node docs/record-demo.mjs` |

The PDFs are built with headless Chrome and macOS fonts (Iowan Old Style, Seravek, Menlo) — build
them on a Mac to keep the typography. The website's HTML is generated: edit the sources, never the
pages. The comments at the top of `capture-manual.mjs` and `record-demo.mjs` say what each expects
to find in the app.

### Masking policies

Each policy lives in `presets/<id>/`, generated by a `build.mjs` and checked by a `verify.mjs`.
`presets/verify-all.sh` checks all of them, or the ones you pick, and `npm run presets:catalog`
regenerates the catalog after any change. [`presets/README.md`](presets/README.md) explains the
format and how to write a new policy.

## Contributing

Contributions are welcome — fixes, interface improvements, documentation and policies for other
countries.

1. **Open an [issue](https://github.com/adelbs/delphix-masking-helper/issues)** to report a bug or
   to discuss an idea before a large piece of work. For a bug, give the version
   (`dlpx-helper version`), the operating system and what you expected to see.
2. **Fork, create a branch and open a pull request** against `main`, explaining what changes and
   why. Run `npm run check` first.
3. **Keep the three languages.** The interface, the READMEs, the framework guide and the manual
   exist in English, Portuguese and Spanish, with the same content. A new interface message goes
   into the three catalogs in `frontend/src/lib/i18n/messages/`.
4. **Nothing from Delphix in the repository.** The product jars are licensed and stay out of git;
   do not include files taken from them or from the product.
5. **New policies** follow the checklist in [`presets/README.md`](presets/README.md) and come with
   their documentation in the three languages.

By contributing, you agree to license your contribution under the project's license.

## License

[Mozilla Public License 2.0](LICENSE). Modifications to this project's files stay open; you can
combine it with code under other licenses. The Delphix jars it loads at runtime are not covered by
this license and are not distributed here.

**Trademarks and affiliation.** Delphix, Delphix Continuous Compliance and any other product names
referenced here are trademarks of their respective owners. This project is independent: it is not
affiliated with, endorsed by or supported by them, and using it does not grant any right to the
Delphix software it loads.
