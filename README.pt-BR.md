# Delphix Masking Helper

[English](README.md) · **Português (BR)** · [Español](README.es.md)

📘 **[Manual do usuário](https://adelbs.github.io/delphix-masking-helper/manual.pt-BR.html)** · 📖 **[Referência dos frameworks](https://adelbs.github.io/delphix-masking-helper/frameworks.pt-BR.html)**

Um utilitário para ajudar na configuração de projetos de mascaramento com o Delphix. Ele ajuda a:

- entender o funcionamento de cada um dos 31 frameworks de mascaramento;
- testar algoritmos contra valores reais, sem precisar rodar um job de mascaramento;
- testar classifiers antes de implementá-los no Delphix;
- configurar algoritmos complexos com apoio de IA, em linguagem natural;
- desenvolver e testar hooks.

Além disso, traz uma coleção de políticas de mascaramento de vários países, prontas para usar
(veja a [lista abaixo](#coleção-de-políticas-de-mascaramento)). Como usar cada tela está no
[manual do usuário](https://adelbs.github.io/delphix-masking-helper/manual.pt-BR.html).

![Um algoritmo Regex Decompose mascarando um e-mail digitado, e um classifier testado contra uma coluna descrita na tela](docs/demo.gif)

> ### Projeto independente, e exige licença Delphix ativa
>
> **Sem qualquer relação com a Delphix.** Este é um projeto open source independente. Não é feito,
> endossado, revisado nem suportado pela Delphix ou por seus detentores, e nada aqui é produto
> oficial. Delphix e os nomes de produto citados são marcas de seus respectivos donos.
>
> **É necessária uma licença Delphix ativa.** Os frameworks de mascaramento vivem em jars
> licenciados do produto Delphix, que **não** são distribuídos aqui — este projeto não os
> entrega nem os substitui. Você já precisa ter direito a eles e conseguir o Masking Devkit (SDK)
> com a Delphix, normalmente por meio de uma licença ativa e do seu time de conta. Coloque quinze
> jars em `lib/` — veja [Como funciona](#como-funciona) abaixo. Referência: [Compliance Algorithm SDK](https://portal.perforce.com/s/article/Compliance-Algorithm-SDK-for-Guidewire-1728062704114).

## Guia dos frameworks

📖 **[Ler a referência dos frameworks online](https://adelbs.github.io/delphix-masking-helper/frameworks.pt-BR.html)** — o mesmo conteúdo dos PDFs, em três idiomas.

Ou consulte a documentação em PDF, em três idiomas:

| Idioma | Arquivo |
|---|---|
| Português (BR) | [`docs/delphix-frameworks-guide.pt-BR.pdf`](docs/delphix-frameworks-guide.pt-BR.pdf) |
| English | [`docs/delphix-frameworks-guide.en.pdf`](docs/delphix-frameworks-guide.en.pdf) |
| Español | [`docs/delphix-frameworks-guide.es.pdf`](docs/delphix-frameworks-guide.es.pdf) |

## Como funciona

A ferramenta executa os algoritmos de verdade do plugin de mascaramento do Delphix, então precisa
de alguns jars do produto. **Eles não são distribuídos neste repositório** — são arquivos
licenciados da Delphix. Você os fornece uma vez, na sua máquina.

1. Solicite à Delphix o **Masking Devkit (SDK)** correspondente à sua versão do Continuous Compliance Engine,
   pelo seu time de conta ou pelo portal de suporte. A Delphix documenta o SDK aqui:
   [Compliance Algorithm SDK](https://portal.perforce.com/s/article/Compliance-Algorithm-SDK-for-Guidewire-1728062704114).
2. Descompacte e copie estes quinze jars de `sdkTools/lib/` para [`lib/`](lib/):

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

Veja [`lib/README.md`](lib/README.md) para saber a função de cada jar.

## Instalação ou atualização

> **Pré-requisitos:** Node.js 22+ e Java 11+ instalados, e os jars do Delphix (veja
> [Como funciona](#como-funciona)). O script confere os dois primeiros, mas não os instala; os
> jars vão em `lib/` depois da instalação — o app mostra quais faltam e onde colocá-los.

**macOS / Linux**

```bash
curl -fsSL https://adelbs.github.io/delphix-masking-helper/install.sh | bash
```

**Windows** — no PowerShell, não no Prompt de Comando: `irm` é um comando do PowerShell, e o
`cmd.exe` responde `'irm' is not recognized`.

```powershell
irm https://adelbs.github.io/delphix-masking-helper/install.ps1 | iex
```

Se aparecer `Could not create SSL/TLS secure channel`, o PowerShell está negociando TLS 1.0, que
o GitHub não aceita mais — Windows mais antigos, o Server 2016 entre eles. Rode isto antes, na
mesma janela, e depois a linha acima:

```powershell
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
```

Prefere ler antes de executar? É a mesma coisa em dois passos:

```bash
curl -fsSL https://adelbs.github.io/delphix-masking-helper/install.sh -o install.sh
less install.sh && bash install.sh
```

| Comando | O que faz |
|---|---|
| `dlpx-helper` | sobe e abre o navegador |
| `dlpx-helper stop` | derruba |
| `dlpx-helper status` | diz se está rodando |
| `dlpx-helper version` | mostra a versão instalada |
| `dlpx-helper logs` | acompanha o log |
| `dlpx-helper update` | vai para a release mais nova |
| `dlpx-helper uninstall` | remove (pergunta antes) |

> A instalação fica presa a uma release, não à ponta da `main`. Então, sempre que precisar
> atualizar, rode `dlpx-helper update`.

## Coleção de políticas de mascaramento

| Política de descoberta | Lei | Classes de dados | Classifiers | Algoritmos | Documentação |
|---|---|---|---|---|---|
| [Argentina](presets/argentina-ley-25326/) | Ley 25.326 | 84 | 150 | 130 | [pt-BR](presets/argentina-ley-25326/doc.pt-BR.pdf) · [en](presets/argentina-ley-25326/doc.en.pdf) · [es](presets/argentina-ley-25326/doc.es.pdf) |
| [Belize](presets/belize-dpa-2021/) | Data Protection Act, 2021 | 72 | 126 | 84 | [pt-BR](presets/belize-dpa-2021/doc.pt-BR.pdf) · [en](presets/belize-dpa-2021/doc.en.pdf) · [es](presets/belize-dpa-2021/doc.es.pdf) |
| [Brasil](presets/brazil-lgpd/) | LGPD (Lei 13.709/2018) | 84 | 150 | 156 | [pt-BR](presets/brazil-lgpd/doc.pt-BR.pdf) · [en](presets/brazil-lgpd/doc.en.pdf) · [es](presets/brazil-lgpd/doc.es.pdf) |
| [Chile](presets/chile-ley-21719/) | Ley 21.719 | 73 | 134 | 97 | [pt-BR](presets/chile-ley-21719/doc.pt-BR.pdf) · [en](presets/chile-ley-21719/doc.en.pdf) · [es](presets/chile-ley-21719/doc.es.pdf) |
| [Colômbia](presets/colombia-ley-1581/) | Ley 1581 de 2012 | 82 | 145 | 140 | [pt-BR](presets/colombia-ley-1581/doc.pt-BR.pdf) · [en](presets/colombia-ley-1581/doc.en.pdf) · [es](presets/colombia-ley-1581/doc.es.pdf) |
| [Costa Rica](presets/costarica-ley-8968/) | Ley 8968 | 81 | 143 | 168 | [pt-BR](presets/costarica-ley-8968/doc.pt-BR.pdf) · [en](presets/costarica-ley-8968/doc.en.pdf) · [es](presets/costarica-ley-8968/doc.es.pdf) |
| [El Salvador](presets/elsalvador-ley-144/) | Decreto 144 (2024) | 85 | 145 | 105 | [pt-BR](presets/elsalvador-ley-144/doc.pt-BR.pdf) · [en](presets/elsalvador-ley-144/doc.en.pdf) · [es](presets/elsalvador-ley-144/doc.es.pdf) |
| [Equador](presets/ecuador-lopdp/) | LOPDP (2021) | 82 | 143 | 107 | [pt-BR](presets/ecuador-lopdp/doc.pt-BR.pdf) · [en](presets/ecuador-lopdp/doc.en.pdf) · [es](presets/ecuador-lopdp/doc.es.pdf) |
| [Espanha](presets/spain-lopdgdd/) | RGPD + LOPDGDD | 83 | 149 | 341 | [pt-BR](presets/spain-lopdgdd/doc.pt-BR.pdf) · [en](presets/spain-lopdgdd/doc.en.pdf) · [es](presets/spain-lopdgdd/doc.es.pdf) |
| [Guatemala](presets/guatemala-decreto-57-2008/) | LAIP (Decreto 57-2008) | 88 | 149 | 150 | [pt-BR](presets/guatemala-decreto-57-2008/doc.pt-BR.pdf) · [en](presets/guatemala-decreto-57-2008/doc.en.pdf) · [es](presets/guatemala-decreto-57-2008/doc.es.pdf) |
| [Jamaica](presets/jamaica-dpa-2020/) | Data Protection Act, 2020 | 74 | 129 | 83 | [pt-BR](presets/jamaica-dpa-2020/doc.pt-BR.pdf) · [en](presets/jamaica-dpa-2020/doc.en.pdf) · [es](presets/jamaica-dpa-2020/doc.es.pdf) |
| [México](presets/mexico-lfpdppp/) | LFPDPPP (2025) | 83 | 155 | 148 | [pt-BR](presets/mexico-lfpdppp/doc.pt-BR.pdf) · [en](presets/mexico-lfpdppp/doc.en.pdf) · [es](presets/mexico-lfpdppp/doc.es.pdf) |
| [Nicarágua](presets/nicaragua-ley-787/) | Ley 787 | 89 | 152 | 157 | [pt-BR](presets/nicaragua-ley-787/doc.pt-BR.pdf) · [en](presets/nicaragua-ley-787/doc.en.pdf) · [es](presets/nicaragua-ley-787/doc.es.pdf) |
| [Panamá](presets/panama-ley-81/) | Ley 81 de 2019 | 76 | 137 | 138 | [pt-BR](presets/panama-ley-81/doc.pt-BR.pdf) · [en](presets/panama-ley-81/doc.en.pdf) · [es](presets/panama-ley-81/doc.es.pdf) |
| [Peru](presets/peru-ley-29733/) | Ley 29733 | 85 | 146 | 119 | [pt-BR](presets/peru-ley-29733/doc.pt-BR.pdf) · [en](presets/peru-ley-29733/doc.en.pdf) · [es](presets/peru-ley-29733/doc.es.pdf) |
| [Portugal](presets/portugal-lei-58-2019/) | RGPD + Lei 58/2019 | 87 | 155 | 299 | [pt-BR](presets/portugal-lei-58-2019/doc.pt-BR.pdf) · [en](presets/portugal-lei-58-2019/doc.en.pdf) · [es](presets/portugal-lei-58-2019/doc.es.pdf) |
| [Reino Unido](presets/uk-gdpr-dpa-2018/) | UK GDPR + DPA 2018 | 73 | 130 | 105 | [pt-BR](presets/uk-gdpr-dpa-2018/doc.pt-BR.pdf) · [en](presets/uk-gdpr-dpa-2018/doc.en.pdf) · [es](presets/uk-gdpr-dpa-2018/doc.es.pdf) |
| [República Dominicana](presets/dominicana-ley-172-13/) | Ley 172-13 | 88 | 149 | 116 | [pt-BR](presets/dominicana-ley-172-13/doc.pt-BR.pdf) · [en](presets/dominicana-ley-172-13/doc.en.pdf) · [es](presets/dominicana-ley-172-13/doc.es.pdf) |
| [Uruguai](presets/uruguay-ley-18331/) | Ley 18.331 | 83 | 143 | 111 | [pt-BR](presets/uruguay-ley-18331/doc.pt-BR.pdf) · [en](presets/uruguay-ley-18331/doc.en.pdf) · [es](presets/uruguay-ley-18331/doc.es.pdf) |

## Compilar localmente

### Clonar e rodar

Pré-requisitos: Node.js 22+ (o servidor usa o `node:sqlite` nativo), Java 11+ e os jars do Delphix
em `lib/`.

```bash
git clone https://github.com/adelbs/delphix-masking-helper.git
cd delphix-masking-helper
npm install
npm install --prefix frontend
```

```bash
# Desenvolvimento: Express (porta 3000) + Vite (porta 5173) com hot-reload
npm run dev        # http://localhost:5173

# Produção: compila o frontend e sobe o Express
npm start          # http://localhost:3000

# Só compilar o frontend
npm run build

# Tipos, lint, catálogo das políticas e build — rode antes de abrir um PR
npm run check
```

O servidor Node expõe uma API REST e delega toda operação de mascaramento ao `AlgorithmRunner.jar`.
O frontend React é servido pelo Vite em desenvolvimento e pelo Express em produção.

### AlgorithmRunner

O `java-runner/AlgorithmRunner.java` é um processo Java de vida curta (um por requisição) que:

1. recebe JSON via stdin com `command`, `framework`, `config`, `input` e `key`;
2. instancia a classe do framework via reflection;
3. aplica a configuração via `ComponentConfigurator.applyConfiguration`;
4. constrói um `ComponentService` mínimo, com um `CryptoService` baseado na chave;
5. chama `setup()` recursivamente, depois `validate()`, depois `mask(input)`;
6. devolve o resultado como JSON via stdout.

Para recompilá-lo depois de alterar o `AlgorithmRunner.java`:

```bash
cd java-runner
javac --release 11 -cp "$(ls ../lib/*.jar | tr '\n' ':')" AlgorithmRunner.java
jar cfe AlgorithmRunner.jar AlgorithmRunner *.class
```

O `--release 11` importa: o jar é commitado e nada o recompila na máquina de quem instala, então
este bytecode é o que todo usuário executa. Sem a flag, quem estiver num Java mais antigo que o
seu bate em `UnsupportedClassVersionError` na primeira operação de mascaramento.

### Documentação

| O quê | Fonte | Como gerar |
|---|---|---|
| Guia dos frameworks (PDF) | `docs/src/guide.<idioma>.html` | `./docs/build.sh` (todos) ou `./docs/build.sh pt-BR es` |
| Site, com o manual do usuário | `docs/site-content.mjs`, `docs/src/manual.<idioma>.html` | `node docs/build-site.mjs` (o `build.sh` também o roda) |
| Prints do manual | o app rodando, num banco sem dados seus | `MANUAL_URL=http://localhost:3100 node docs/capture-manual.mjs` |
| `demo.gif` | o app rodando | `node docs/record-demo.mjs` |

Os PDFs são gerados com Chrome headless e fontes do macOS (Iowan Old Style, Seravek, Menlo) — gere
num Mac para manter a tipografia. Os HTML do site são gerados: edite as fontes, nunca as páginas.
Os comentários no topo de `capture-manual.mjs` e `record-demo.mjs` dizem o que cada um espera
encontrar no app.

### Políticas de mascaramento

Cada política vive em `presets/<id>/`, gerada por um `build.mjs` e conferida por um `verify.mjs`.
`presets/verify-all.sh` confere todas, ou as que você escolher, e `npm run presets:catalog` regera o
catálogo depois de qualquer ajuste. O [`presets/README.md`](presets/README.md) explica o formato e
como escrever uma política nova.

## Como contribuir

Contribuições são bem-vindas — correções, melhorias na interface, documentação e políticas para
outros países.

1. **Abra uma [issue](https://github.com/adelbs/delphix-masking-helper/issues)** para relatar um
   bug ou discutir uma ideia antes de um trabalho grande. Num bug, diga a versão
   (`dlpx-helper version`), o sistema e o que esperava ver.
2. **Faça um fork, crie um branch e abra um pull request** contra a `main`, explicando o que muda e
   por quê. Rode `npm run check` antes.
3. **Mantenha os três idiomas.** A interface, os READMEs, o guia dos frameworks e o manual existem
   em inglês, português e espanhol, com o mesmo conteúdo. Uma mensagem nova da interface entra nos
   três catálogos de `frontend/src/lib/i18n/messages/`.
4. **Nada da Delphix no repositório.** Os jars do produto são licenciados e ficam fora do git; não
   inclua arquivos tirados deles nem do produto.
5. **Políticas novas** seguem o checklist de [`presets/README.md`](presets/README.md) e trazem a
   documentação nos três idiomas.

Ao contribuir, você concorda em licenciar a sua contribuição sob a mesma licença do projeto.

## Licença

[Mozilla Public License 2.0](LICENSE). Modificações nos arquivos deste projeto continuam abertas;
você pode combiná-lo com código sob outras licenças. Os jars do Delphix carregados em runtime não
são cobertos por esta licença e não são distribuídos aqui.

**Marcas e vínculo.** Delphix, Delphix Continuous Compliance e os demais nomes de produto citados
aqui são marcas de seus respectivos donos. Este projeto é independente: não tem vínculo com eles,
não é endossado nem suportado por eles, e usá-lo não concede qualquer direito sobre o software da
Delphix que ele carrega.
