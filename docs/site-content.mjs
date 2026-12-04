/**
 * Copy for the GitHub Pages site, in the three languages the project supports.
 *
 * The landing page is deliberately non-technical: it says what the tool is for and who it
 * helps, and sends anyone who wants jars, ports and build steps to the repository README.
 * The framework pages carry the reference content, generated from docs/src/guide.<locale>.html.
 * The manual pages say how to use the tool, screen by screen, from docs/src/manual.<locale>.html.
 */

export const REPO = 'https://github.com/adelbs/delphix-masking-helper'
/** Where the site is served from — the installers are fetched from here. */
export const SITE = 'https://adelbs.github.io/delphix-masking-helper'

export const LANG_NAMES = { 'en': 'English', 'pt-BR': 'Português', 'es': 'Español' }
export const LANG_ABBR  = { 'en': 'EN', 'pt-BR': 'PT', 'es': 'ES' }

/** File names on the site. English is the site root; the others sit beside it. */
export const PAGES = {
  'en':    { home: 'index.html',       frameworks: 'frameworks.html',       manual: 'manual.html',       htmlLang: 'en' },
  'pt-BR': { home: 'index.pt-BR.html', frameworks: 'frameworks.pt-BR.html', manual: 'manual.pt-BR.html', htmlLang: 'pt-BR' },
  'es':    { home: 'index.es.html',    frameworks: 'frameworks.es.html',    manual: 'manual.es.html',    htmlLang: 'es' },
}

/** Pages the reference used to live at, kept as redirects so shared links keep working. */
export const LEGACY_REDIRECTS = {
  'algorithms.html': 'frameworks.html',
  'algorithms.pt-BR.html': 'frameworks.pt-BR.html',
  'algorithms.es.html': 'frameworks.es.html',
}

export const T = {
  'en': {
    title: 'Delphix Masking Helper',
    tagline: 'A utility that helps you set up masking projects with Delphix.',
    lede: 'Understand the 31 masking frameworks, test algorithms and classifiers without running a job in Delphix, configure complex algorithms with the help of AI, and develop and test hooks.',
    ctaRepo: 'View on GitHub',
    ctaFrameworks: 'Browse the frameworks',
    demoAlt: 'A Regex Decompose algorithm masking an e-mail typed in, and a classifier tested against a column described on screen',

    noticeTitle: 'An independent project — and what you need to use it',
    noticeIndependent: '<strong>No affiliation with Delphix.</strong> This is an independent open source project. It is not built, endorsed, reviewed or supported by Delphix or its owners, and nothing here is an official product. Delphix and the product names used on this site are trademarks of their respective owners.',
    noticeLicense: '<strong>An active Delphix licence is required.</strong> The masking frameworks live in Delphix product libraries, which this project does not distribute and cannot replace. To run the tool you must already be entitled to those libraries and able to obtain the Masking Devkit (SDK) from Delphix — normally through an active licence and your account team.',
    ctaInstall: 'Install it',
    installTitle: 'Install it',
    installMac: 'macOS and Linux',
    installWin: 'Windows (PowerShell)',
    installCopy: 'Copy',
    installCopied: 'Copied',
    installAfterTitle: 'Then one step only you can do',
    installAfter: 'Copy the jars from your Masking Devkit (SDK) into the <code>lib</code> folder it created. The app opens on a screen listing exactly which files it needs and where they go.',
    installCmds: 'Once installed: <code>dlpx-helper</code> starts it and opens the browser, <code>dlpx-helper stop</code> stops it, <code>dlpx-helper update</code> brings the latest version. Updating never touches your saved algorithms.',
    installManual: 'Updating, versions and installing without the script',
    ctaManual: 'Read the manual',
    manualTitle: 'User manual',
    manualLede: 'How to use Delphix Masking Helper, screen by screen: testing frameworks and algorithms, the AI assistant, sensitive data discovery, the pre-configured policies, syncing with Delphix and hooks.',

    presetsTitle: 'Ready-made for eighteen data protection laws',
    presetsDoc: 'Documentation (PDF)',
    presets: [
      { country: 'Argentina', law: 'Ley 25.326', id: 'argentina-ley-25326' },
      { country: 'Belize', law: 'Data Protection Act, 2021', id: 'belize-dpa-2021' },
      { country: 'Brazil', law: 'LGPD (Lei 13.709/2018)', id: 'brazil-lgpd' },
      { country: 'Chile', law: 'Ley 21.719', id: 'chile-ley-21719' },
      { country: 'Colombia', law: 'Ley 1581 de 2012', id: 'colombia-ley-1581' },
      { country: 'Costa Rica', law: 'Ley 8968', id: 'costarica-ley-8968' },
      { country: 'Dominican Republic', law: 'Ley 172-13', id: 'dominicana-ley-172-13' },
      { country: 'Ecuador', law: 'LOPDP (2021)', id: 'ecuador-lopdp' },
      { country: 'El Salvador', law: 'Decreto 144 (2024)', id: 'elsalvador-ley-144' },
      { country: 'Guatemala', law: 'LAIP (Decreto 57-2008)', id: 'guatemala-decreto-57-2008' },
      { country: 'Jamaica', law: 'Data Protection Act, 2020', id: 'jamaica-dpa-2020' },
      { country: 'Mexico', law: 'LFPDPPP (2025)', id: 'mexico-lfpdppp' },
      { country: 'Nicaragua', law: 'Ley 787', id: 'nicaragua-ley-787' },
      { country: 'Panama', law: 'Ley 81 de 2019', id: 'panama-ley-81' },
      { country: 'Peru', law: 'Ley 29733', id: 'peru-ley-29733' },
      { country: 'Portugal', law: 'GDPR + Lei 58/2019', id: 'portugal-lei-58-2019' },
      { country: 'Spain', law: 'GDPR + LOPDGDD', id: 'spain-lopdgdd' },
      { country: 'United Kingdom', law: 'UK GDPR + DPA 2018', id: 'uk-gdpr-dpa-2018' },
      { country: 'Uruguay', law: 'Ley 18.331', id: 'uruguay-ley-18331' },
    ],

    frameworksTitle: 'Framework reference',
    frameworksLede: 'All 31 masking frameworks in the Delphix plugin. Configure one and you get an algorithm. Every input → output pair on this page came from actually running the framework. Part 10 covers the classifiers the profiler uses to find the sensitive data in the first place.',
    frameworksPdf: 'Prefer a PDF? Download the same reference, one file per language:',
    backHome: 'Home',
    onThisPage: 'On this page',
    footerRepo: 'Source and technical documentation on GitHub',
    footerLicense: 'Mozilla Public License 2.0. An independent open source project, not affiliated with or endorsed by Delphix; Delphix product libraries are not distributed with it, and an active Delphix licence is required to use it. Trademarks belong to their respective owners.',
  },

  'pt-BR': {
    title: 'Delphix Masking Helper',
    tagline: 'Um utilitário para ajudar na configuração de projetos de mascaramento com o Delphix.',
    lede: 'Entenda os 31 frameworks de mascaramento, teste algoritmos e classifiers sem rodar um job no Delphix, configure algoritmos complexos com apoio de IA e desenvolva e teste hooks.',
    ctaRepo: 'Ver no GitHub',
    ctaFrameworks: 'Conhecer os frameworks',
    demoAlt: 'Um algoritmo Regex Decompose mascarando um e-mail digitado, e um classifier testado contra uma coluna descrita na tela',

    noticeTitle: 'Um projeto independente — e o que você precisa para usar',
    noticeIndependent: '<strong>Sem qualquer relação com a Delphix.</strong> Este é um projeto open source independente. Não é feito, endossado, revisado nem suportado pela Delphix ou por seus detentores, e nada aqui é produto oficial. Delphix e os nomes de produto citados neste site são marcas de seus respectivos donos.',
    noticeLicense: '<strong>É necessária uma licença Delphix ativa.</strong> Os frameworks de mascaramento vivem em bibliotecas do produto Delphix, que este projeto não distribui e não substitui. Para rodar a ferramenta você já precisa ter direito a essas bibliotecas e conseguir o Masking Devkit (SDK) com a Delphix — normalmente por meio de uma licença ativa e do seu time de conta.',
    ctaInstall: 'Instalar',
    installTitle: 'Instalar',
    installMac: 'macOS e Linux',
    installWin: 'Windows (PowerShell)',
    installCopy: 'Copiar',
    installCopied: 'Copiado',
    installAfterTitle: 'Depois, um passo que só você pode dar',
    installAfter: 'Copie os jars do seu Masking Devkit (SDK) para a pasta <code>lib</code> que ele criou. O app abre numa tela listando exatamente quais arquivos faltam e onde vão.',
    installCmds: 'Depois de instalado: <code>dlpx-helper</code> sobe e abre o navegador, <code>dlpx-helper stop</code> derruba, <code>dlpx-helper update</code> traz a versão mais nova. Atualizar nunca mexe nos seus algoritmos salvos.',
    installManual: 'Atualizar, versões e instalar sem o script',
    ctaManual: 'Ler o manual',
    manualTitle: 'Manual do usuário',
    manualLede: 'Como usar o Delphix Masking Helper, tela a tela: testar frameworks e algoritmos, o assistente de IA, a descoberta de dados sensíveis, as políticas pré-configuradas, a sincronização com o Delphix e os hooks.',

    presetsTitle: 'Pronto para dezoito leis de proteção de dados',
    presetsDoc: 'Documentação (PDF)',
    presets: [
      { country: 'Argentina', law: 'Ley 25.326', id: 'argentina-ley-25326' },
      { country: 'Belize', law: 'Data Protection Act, 2021', id: 'belize-dpa-2021' },
      { country: 'Brasil', law: 'LGPD (Lei 13.709/2018)', id: 'brazil-lgpd' },
      { country: 'Chile', law: 'Ley 21.719', id: 'chile-ley-21719' },
      { country: 'Colômbia', law: 'Ley 1581 de 2012', id: 'colombia-ley-1581' },
      { country: 'Costa Rica', law: 'Ley 8968', id: 'costarica-ley-8968' },
      { country: 'El Salvador', law: 'Decreto 144 (2024)', id: 'elsalvador-ley-144' },
      { country: 'Equador', law: 'LOPDP (2021)', id: 'ecuador-lopdp' },
      { country: 'Espanha', law: 'RGPD + LOPDGDD', id: 'spain-lopdgdd' },
      { country: 'Guatemala', law: 'LAIP (Decreto 57-2008)', id: 'guatemala-decreto-57-2008' },
      { country: 'Jamaica', law: 'Data Protection Act, 2020', id: 'jamaica-dpa-2020' },
      { country: 'México', law: 'LFPDPPP (2025)', id: 'mexico-lfpdppp' },
      { country: 'Nicarágua', law: 'Ley 787', id: 'nicaragua-ley-787' },
      { country: 'Panamá', law: 'Ley 81 de 2019', id: 'panama-ley-81' },
      { country: 'Peru', law: 'Ley 29733', id: 'peru-ley-29733' },
      { country: 'Portugal', law: 'RGPD + Lei 58/2019', id: 'portugal-lei-58-2019' },
      { country: 'Reino Unido', law: 'UK GDPR + DPA 2018', id: 'uk-gdpr-dpa-2018' },
      { country: 'República Dominicana', law: 'Ley 172-13', id: 'dominicana-ley-172-13' },
      { country: 'Uruguai', law: 'Ley 18.331', id: 'uruguay-ley-18331' },
    ],

    frameworksTitle: 'Referência dos frameworks',
    frameworksLede: 'Os 31 frameworks de mascaramento do plugin Delphix. Configure um e você tem um algoritmo. Cada par entrada → saída desta página veio de executar o framework de verdade. A Parte 10 cobre os classifiers que o profiler usa para encontrar o dado sensível.',
    frameworksPdf: 'Prefere em PDF? Baixe a mesma referência, um arquivo por idioma:',
    backHome: 'Início',
    onThisPage: 'Nesta página',
    footerRepo: 'Código e documentação técnica no GitHub',
    footerLicense: 'Mozilla Public License 2.0. Projeto open source independente, sem relação com a Delphix nem endosso dela; as bibliotecas do produto Delphix não são distribuídas junto, e é preciso licença Delphix ativa para usar. As marcas pertencem a seus respectivos donos.',
  },

  'es': {
    title: 'Delphix Masking Helper',
    tagline: 'Una utilidad para ayudar a configurar proyectos de enmascaramiento con Delphix.',
    lede: 'Entiende los 31 frameworks de enmascaramiento, prueba algoritmos y classifiers sin ejecutar un job en Delphix, configura algoritmos complejos con apoyo de IA y desarrolla y prueba hooks.',
    ctaRepo: 'Ver en GitHub',
    ctaFrameworks: 'Conocer los frameworks',
    demoAlt: 'Un algoritmo Regex Decompose enmascarando un correo escrito, y un classifier probado con una columna descrita en pantalla',

    noticeTitle: 'Un proyecto independiente — y lo que necesitas para usarlo',
    noticeIndependent: '<strong>Sin ninguna relación con Delphix.</strong> Este es un proyecto open source independiente. No está hecho, respaldado, revisado ni soportado por Delphix ni por sus titulares, y nada aquí es un producto oficial. Delphix y los nombres de producto usados en este sitio son marcas de sus respectivos dueños.',
    noticeLicense: '<strong>Se requiere una licencia Delphix activa.</strong> Los frameworks de enmascaramiento viven en bibliotecas del producto Delphix, que este proyecto no distribuye ni sustituye. Para ejecutar la herramienta ya debes tener derecho a esas bibliotecas y poder obtener el Masking Devkit (SDK) de Delphix — normalmente mediante una licencia activa y tu equipo de cuenta.',
    ctaInstall: 'Instalar',
    installTitle: 'Instalar',
    installMac: 'macOS y Linux',
    installWin: 'Windows (PowerShell)',
    installCopy: 'Copiar',
    installCopied: 'Copiado',
    installAfterTitle: 'Después, un paso que solo tú puedes dar',
    installAfter: 'Copia los jars de tu Masking Devkit (SDK) a la carpeta <code>lib</code> que creó. La app abre en una pantalla que lista exactamente qué archivos faltan y dónde van.',
    installCmds: 'Una vez instalado: <code>dlpx-helper</code> arranca y abre el navegador, <code>dlpx-helper stop</code> lo detiene, <code>dlpx-helper update</code> trae la última versión. Actualizar nunca toca tus algoritmos guardados.',
    installManual: 'Actualizar, versiones e instalar sin el script',
    ctaManual: 'Leer el manual',
    manualTitle: 'Manual de usuario',
    manualLede: 'Cómo usar Delphix Masking Helper, pantalla por pantalla: probar frameworks y algoritmos, el asistente de IA, el descubrimiento de datos sensibles, las políticas preconfiguradas, la sincronización con Delphix y los hooks.',

    presetsTitle: 'Listo para dieciocho leyes de protección de datos',
    presetsDoc: 'Documentación (PDF)',
    presets: [
      { country: 'Argentina', law: 'Ley 25.326', id: 'argentina-ley-25326' },
      { country: 'Belice', law: 'Data Protection Act, 2021', id: 'belize-dpa-2021' },
      { country: 'Brasil', law: 'LGPD (Ley 13.709/2018)', id: 'brazil-lgpd' },
      { country: 'Chile', law: 'Ley 21.719', id: 'chile-ley-21719' },
      { country: 'Colombia', law: 'Ley 1581 de 2012', id: 'colombia-ley-1581' },
      { country: 'Costa Rica', law: 'Ley 8968', id: 'costarica-ley-8968' },
      { country: 'Ecuador', law: 'LOPDP (2021)', id: 'ecuador-lopdp' },
      { country: 'El Salvador', law: 'Decreto 144 (2024)', id: 'elsalvador-ley-144' },
      { country: 'España', law: 'RGPD + LOPDGDD', id: 'spain-lopdgdd' },
      { country: 'Guatemala', law: 'LAIP (Decreto 57-2008)', id: 'guatemala-decreto-57-2008' },
      { country: 'Jamaica', law: 'Data Protection Act, 2020', id: 'jamaica-dpa-2020' },
      { country: 'México', law: 'LFPDPPP (2025)', id: 'mexico-lfpdppp' },
      { country: 'Nicaragua', law: 'Ley 787', id: 'nicaragua-ley-787' },
      { country: 'Panamá', law: 'Ley 81 de 2019', id: 'panama-ley-81' },
      { country: 'Perú', law: 'Ley 29733', id: 'peru-ley-29733' },
      { country: 'Portugal', law: 'RGPD + Lei 58/2019', id: 'portugal-lei-58-2019' },
      { country: 'Reino Unido', law: 'UK GDPR + DPA 2018', id: 'uk-gdpr-dpa-2018' },
      { country: 'República Dominicana', law: 'Ley 172-13', id: 'dominicana-ley-172-13' },
      { country: 'Uruguay', law: 'Ley 18.331', id: 'uruguay-ley-18331' },
    ],

    frameworksTitle: 'Referencia de los frameworks',
    frameworksLede: 'Los 31 frameworks de enmascaramiento del plugin de Delphix. Configura uno y tienes un algoritmo. Cada par entrada → salida de esta página vino de ejecutar el framework de verdad. La Parte 10 cubre los classifiers que el profiler usa para encontrar el dato sensible.',
    frameworksPdf: '¿Prefieres un PDF? Descarga la misma referencia, un archivo por idioma:',
    backHome: 'Inicio',
    onThisPage: 'En esta página',
    footerRepo: 'Código y documentación técnica en GitHub',
    footerLicense: 'Mozilla Public License 2.0. Proyecto open source independiente, sin relación con Delphix ni respaldo suyo; las bibliotecas del producto Delphix no se distribuyen con él, y se requiere una licencia Delphix activa para usarlo. Las marcas pertenecen a sus respectivos dueños.',
  },
}
