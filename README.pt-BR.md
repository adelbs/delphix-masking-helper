# Delphix Masking Helper

[English](README.md) · **Português (BR)** · [Español](README.es.md)

🌐 **[Site](https://adelbs.github.io/delphix-masking-helper/index.pt-BR.html)** — o que a ferramenta faz, e a referência completa dos frameworks, em três idiomas.

Um companheiro local para o plugin de mascaramento do Delphix, cobrindo a vida inteira de um
algoritmo. Ajuda a **entender** como cada um dos 31 frameworks de mascaramento se comporta,
**testar** um algoritmo contra valores reais, **construir** um algoritmo já configurado a partir
de um problema descrito em linguagem natural e **sincronizar** com o Delphix — o **Data Control Tower**
ou um **Continuous Compliance Engine**, um ou outro — trazendo os algoritmos de lá para trabalhar e
devolvendo os seus. Tudo sem precisar criar um Rule Set nem
executar um masking job.

Cobre também a descoberta de dado sensível: as **classes de dados** a que uma coluna pode pertencer, os
**classifiers** que decidem isso — cada um testável contra uma coluna que você descreve — e as
**políticas de descoberta** que um job de descoberta roda. Políticas de descoberta prontas para as leis de proteção de
dados do **Chile, México, Panamá, Belize, Brasil, Colômbia, Argentina, El Salvador, Peru, Equador, Uruguai, Costa Rica, Espanha, Jamaica, Reino Unido, Portugal, Guatemala e República Dominicana** vêm com a ferramenta, cada uma carregada com um clique
e documentada em PDF.

> **A nomenclatura segue a da Delphix, e a do Data Control Tower.** Um **framework** é uma técnica
> de mascaramento que o plugin oferece — Secure Lookup, Character Mapping, Date Shift. Configurar
> um produz um **algoritmo**: com nome, salvo e pronto para usar. A barra lateral lista
> frameworks; o que você salva é um algoritmo. Na descoberta, os nomes são os do DCT: **classe de
> dados** (*data class*) e **política de descoberta** (*discovery policy*) — num Continuous
> Compliance Engine usado sozinho, os mesmos objetos se chamam domínio e profile set.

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
> jars em `lib/` — veja [Bibliotecas do Delphix](#bibliotecas-do-delphix) abaixo. Referência: [Compliance Algorithm SDK](https://portal.perforce.com/s/article/Compliance-Algorithm-SDK-for-Guidewire-1728062704114).

![Um algoritmo sendo testado, um classifier testado contra uma coluna descrita, as políticas de descoberta que vêm com a ferramenta, e uma instância Delphix conectada](docs/demo.gif)

<sub>Quatro coisas, nesta ordem: executar um algoritmo com um valor real; testar um classifier
contra uma coluna descrita na tela e ver qual classe de dados a descoberta atribuiria; as políticas de descoberta que
vêm com a ferramenta; e a integração com uma instância Delphix, com um algoritmo que veio dela.
Todos os valores mascarados são saída real do plugin, toda pontuação vem do avaliador local de
classifiers, e a instância é real.</sub>

## Como funciona

O servidor Node expõe uma API REST que delega cada operação para o `AlgorithmRunner.jar`, que carrega e executa os frameworks via reflection. O frontend React é servido pelo Vite em desenvolvimento (com hot-reload) e pelo Express em produção.

## Guia dos frameworks

📖 **[Ler a referência dos frameworks online](https://adelbs.github.io/delphix-masking-helper/frameworks.pt-BR.html)** — o mesmo conteúdo dos PDFs, em três idiomas.

Cada framework abre com duas abas: **Testar** e **Documentação**. A aba de documentação mostra a
seção daquele framework no guia de referência, no idioma da interface — o mesmo conteúdo dos PDFs
abaixo, lido da mesma fonte, então os dois nunca divergem.

A tela de classifiers tem a mesma aba **Documentação**: ela abre com como a descoberta decide uma
classe de dados, seguida da seção do framework de classifier em questão.

O diretório [`docs/`](docs/) contém um guia de referência dos 31 frameworks do plugin, em três idiomas:

| Idioma | Arquivo |
|---|---|
| Português (BR) | [`docs/delphix-frameworks-guide.pt-BR.pdf`](docs/delphix-frameworks-guide.pt-BR.pdf) |
| English | [`docs/delphix-frameworks-guide.en.pdf`](docs/delphix-frameworks-guide.en.pdf) |
| Español | [`docs/delphix-frameworks-guide.es.pdf`](docs/delphix-frameworks-guide.es.pdf) |

Para cada framework o guia traz o que ele faz, exemplos de entrada → saída, e a explicação de todos os parâmetros de configuração. Os frameworks são agrupados pelas mesmas categorias da barra lateral da UI. A Parte 10 trata da descoberta de dado sensível: como uma classe de dados é decidida, e os frameworks de classifier `PATH`, `TYPE`, `REGEX` e `LIST`. Há ainda três apêndices: conceitos transversais (determinismo, papel da chave, frameworks que podem não mascarar nada), o catálogo dos 59 algoritmos `dlpx-core:` embutidos no plugin, e as limitações do runner standalone.

Todos os pares entrada → saída foram gerados executando os frameworks no `AlgorithmRunner` — não são ilustrativos.

### Regerar os PDFs

Os fontes ficam em `docs/src/` (um HTML por idioma + `guide.css` compartilhado). Após editar, recompile:

```bash
./docs/build.sh            # todos os idiomas
./docs/build.sh pt-BR es   # apenas os idiomas informados
```

O build usa Chrome headless e fontes instaladas no macOS (Iowan Old Style, Seravek, Menlo), então os PDFs devem ser regerados em um Mac para manter a tipografia.

## Bibliotecas do Delphix

O tester executa os algoritmos de verdade do plugin de mascaramento do Delphix, então precisa de
alguns jars do produto. **Eles não são distribuídos neste repositório** — são arquivos
licenciados da Delphix. Você fornece uma vez, na sua máquina.

1. Solicite à Delphix o **Masking Devkit (SDK)** correspondente à sua versão do Continuous Compliance Engine,
   pelo seu time de conta ou pelo portal de suporte. A Delphix documenta o SDK aqui:
   [Compliance Algorithm SDK](https://portal.perforce.com/s/article/Compliance-Algorithm-SDK-for-Guidewire-1728062704114).
2. Descompacte e copie estes quinze jars de `sdkTools/lib/` para [`lib/`](lib/):

| | |
|---|---|
| `delphix-algorithm-plugin-*.jar` | `masking-extensibility-api-*.jar` |
| `jackson-annotations-*.jar` | `jackson-core-*.jar` |
| `jackson-databind-*.jar` | `jackson-datatype-jdk8-*.jar` |
| `jackson-datatype-jsr310-*.jar` | `jackson-module-jsonSchema-*.jar` |
| `guava-*.jar` | `failureaccess-*.jar` |
| `ant-*.jar` | `commons-codec-*.jar` |
| `commons-compiler-*.jar` | `commons-lang-*.jar` |
| `janino-*.jar` | |

As versões não precisam ser específicas — o servidor casa por prefixo do nome do arquivo, então
o que vier no seu SDK serve. O resto de `sdkTools/lib/` pertence ao CLI do próprio SDK e não é
necessário; copiar tudo também funciona, só infla o classpath.

Se faltar algum jar, o servidor avisa na subida dizendo o que não encontrou, e a UI mostra a
mesma mensagem em vez de falhar em silêncio. Para apontar para um plugin fora de `lib/`, defina
`DLPX_PLUGIN_JAR` com o caminho completo.

Veja [`lib/README.md`](lib/README.md) para saber a função de cada jar.

## Instalação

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

O script pergunta onde instalar, confere se Node e Java estão presentes — ele nunca os instala,
apenas avisa o que falta —, baixa a release mais nova (o app já compilado, uns 5 MB, conferido
contra o `SHA256SUMS` da release) e coloca o comando `dlpx-helper` no seu PATH. O git não é
necessário: só uma release publicada sem esse arquivo, ou seguir o branch padrão, recai em clonar e
compilar, e aí usa o git. Atualizar troca os arquivos do app e nunca toca em `db/` — o que você
salvou, as políticas baixadas — nem nos JARs de `lib/`; uma instalação feita com git passa para os
arquivos de release na primeira atualização, liberando o `.git`. `DLPX_RELEASES_URL` aponta o script
para um espelho das releases em vez do GitHub.

| | |
|---|---|
| `dlpx-helper` | sobe e abre o navegador |
| `dlpx-helper stop` | derruba |
| `dlpx-helper status` | está rodando? |
| `dlpx-helper version` | qual versão está instalada |
| `dlpx-helper logs` | acompanha o log |
| `dlpx-helper update` | vai para a release mais nova |
| `dlpx-helper uninstall` | remove (pergunta antes) |

### Em que versão eu estou?

Três lugares dizem, e nenhum deles acessa a rede:

- o **rodapé da barra lateral**, embaixo das bandeiras de idioma;
- **Configurações → Geral → Sobre**, com o commit e o comando de atualização;
- `dlpx-helper version` no terminal, mais a linha que o servidor imprime ao subir.

Uma instalação feita pelo arquivo da release diz a release que é, pelo `release.json` que ela
trouxe. Um checkout git diz a tag dele — `v1.0.3` numa release, `v1.0.3-5-gabc1234` quando o código
está à frente da última tag, e com `-dirty` no fim quando há alterações não commitadas. Sem nenhum
dos dois, cai para a versão declarada no `package.json`, que pode estar atrasada.

**Não há verificação de atualização.** A ferramenta diz o que você tem, nunca o que existe em
outro lugar; `dlpx-helper update` é como você descobre — rodando. Isso mantém a mesma promessa do
modelo local padrão: nada sai da sua máquina sem você pedir.

**A instalação fica presa a uma release, não à ponta da `main`.** O script pergunta ao remoto
qual a tag `vX.Y.Z` mais nova e faz checkout dela, então um commit enviado depois da última
release não chega até você; tags de pré-lançamento como `v2.0.0-rc1` também são ignoradas. Para
sobrescrever, use `DLPX_REF` — `DLPX_REF=v1.0.0` fixa uma release anterior, e um nome de branch
faz seguir aquele branch. Se o repositório não tiver tag de release nenhuma, o script cai no
branch padrão e avisa.

Rodar o script de novo numa máquina que já tem instalação oferece **atualizar** ou **remover**.
Atualizar nunca toca em `db/`, onde ficam seus algoritmos salvos e configurações. Desinstalar
apaga tudo, por isso avisa antes — copie a pasta `db/` para outro lugar se quiser guardar o que
está nela.

### Ou faça na mão

O script não faz nada que você não possa fazer sozinho. Pela release: baixe
`delphix-masking-helper-<versão>.tar.gz` (ou `.zip`) na
[página de releases](https://github.com/adelbs/delphix-masking-helper/releases), confira contra o
`SHA256SUMS`, descompacte e rode `node server.js`. Pelo código:

```bash
git clone https://github.com/adelbs/delphix-masking-helper.git
cd delphix-masking-helper
npm install && npm install --prefix frontend
npm run build
npm start          # http://localhost:3000
```

De um jeito ou de outro, o último passo é o mesmo e só você pode dar: copiar os jars do seu
Masking Devkit para `lib/`. O app lista exatamente quais ao abrir.

## Pré-requisitos

- Node.js 22+ (usa `node:sqlite` nativo)
- Java 11+
- Os jars do Delphix acima, em `lib/`

## Iniciar

```bash
# Instalar dependências (root + frontend)
npm install
npm install --prefix frontend

# Desenvolvimento: Express (porta 3000) + Vite (porta 5173) em paralelo
npm run dev
# Acesse: http://localhost:5173

# Produção: compila o frontend e sobe o Express
npm start
# Acesse: http://localhost:3000

# Só compilar o frontend
npm run build
```

## Assistente de IA

A tela inicial tem um chat que ajuda de duas formas: explicando como um framework funciona e qual
se encaixa em cada situação, e **construindo um algoritmo pronto para uso** a partir de um
problema descrito em linguagem natural. Você não precisa saber qual framework usar — é isso que
ele resolve. Construir exige um provedor hospedado — Claude, Gemini, OpenAI ou GitHub Models; um modelo
local só aconselha (veja [Um modelo local aconselha](#um-modelo-local-aconselha)).

Por exemplo:

> Preciso criar um algoritmo para mascarar um campo numérico em coluna char, ou seja, completa
> com zeros à esquerda. O tamanho da coluna é 15 caracteres, e preciso que gere um número
> aleatório mantendo a mesma quantidade de zeros à esquerda do valor original.

O assistente escolhe o Character Mapping com `preserveLeadingZeros`, configura e salva em
**Algoritmos** na barra lateral, pronto para executar.

Antes de salvar, o servidor **executa o algoritmo de verdade** com a configuração que o modelo
produziu. Se o runner recusar — parâmetro inventado, combinação inválida — nada é salvo e o erro
aparece no chat. Uma configuração alucinada nunca vira um algoritmo salvo.

O assistente conhece os 31 frameworks: o system prompt é montado com as mesmas descrições que a
UI mostra, mais o JSON Schema real de cada framework lido do plugin.

### Como configurar

Vá em **Configurações → IA**, escolha o provedor e preencha os campos. O card de status embaixo
mostra se o provedor está acessível.

| Provedor | Endpoint | Credencial | Modelo de exemplo |
|---|---|---|---|
| **Ollama (local)** — padrão | `http://localhost:11434` | nenhuma | `llama3.1` |
| Claude / Anthropic | — (SDK oficial) | chave de API do [console.anthropic.com](https://console.anthropic.com) | `claude-opus-5` |
| Google Gemini | `https://generativelanguage.googleapis.com` | chave de API do Google AI Studio | `gemini-2.5-pro` |
| OpenAI | `https://api.openai.com/v1` | chave de API de [platform.openai.com](https://platform.openai.com) | `gpt-5.6-sol` |
| GitHub Models (Copilot) | `https://models.github.ai/inference` | token do GitHub com escopo `models:read` | `gpt-4o` |

O padrão é o Ollama, que roda inteiramente na sua máquina — nada sai dela. Para usar:

```bash
brew install ollama     # ou baixe em ollama.com
ollama serve
ollama pull llama3.1
```

As chaves de API ficam em `db/algorithms.db` e nunca voltam para o navegador: depois de salva, o campo
mostra uma máscara e você troca a chave digitando uma nova.

"GitHub Models (Copilot)" é o endpoint compatível com OpenAI que vem com a conta do GitHub. O
GitHub Copilot em si não expõe API de chat para aplicações de terceiros.

### Um modelo local aconselha

Com o Ollama, o assistente explica o catálogo e recomenda um framework e os valores dos
parâmetros, mas nunca salva um algoritmo: você escolhe o framework na barra lateral e preenche o
que ele sugeriu. O chat avisa isso num banner enquanto um modelo local estiver selecionado.

É uma decisão medida. Testados o `llama3.2:3b` e o `llama3.1:8b`, nenhum dos dois respondeu
"nenhum framework faz isso" — nem nas perguntas em que essa era a única resposta certa. O que
produziram foi uma configuração que roda e não resolve o problema: o runner aceita, e você só
descobre muito depois. Um modelo que não sabe dizer não fica sem o botão que grava nos seus
algoritmos salvos. Para algoritmos construídos e validados para você, configure um provedor
hospedado.

O catálogo de frameworks também ocupa cerca de 12k tokens de contexto. É folgado para Claude e
Gemini, mas apertado para modelos locais pequenos — um com janela de 8k vai truncar o catálogo e
errar a escolha do framework. Prefira um modelo com contexto grande.

## Achar as coisas na barra lateral

Dois filtros, e eles estreitam juntos. A **caixa de texto** alcança todas as sessões de uma vez —
um nome é achado sem precisar saber em qual delas ele mora — e os resultados saem em lista plana,
para que um acerto nunca fique escondido atrás de um cabeçalho que você teria de abrir antes. A
**caixa de política de descoberta** deixa só o que uma política alcança, seguido para fora do jeito que a
sincronização segue: os classifiers dela, as classes de dados em que eles votam, os algoritmos dessas
classes de dados e os frameworks por trás deles. Escolher uma política transforma a barra inteira no conjunto de
trabalho de uma regra de conformidade.

O `⋯` de cada sessão também escolhe como ela organiza os itens, e a escolha é lembrada:

| Sessão | Agrupar por |
|---|---|
| Frameworks | categoria, ou nada |
| Algoritmos | categoria do framework, classe de dados, política de descoberta, ou nada |
| Classes de dados | categoria do framework, política de descoberta, ou nada |
| Classifiers | classe de dados, framework do algoritmo da classe de dados, framework do classifier, política de descoberta, ou nada |

Agrupar é uma visão, não uma classificação. Um item pode aparecer sob mais de um cabeçalho — um
classifier pertence a toda política de descoberta que o roda — e o que não cai em nenhum fica em **Outros**,
que é uma resposta de verdade, não um erro.

## Sincronizar com o Delphix

**Data Control Tower ou um engine — um ou outro.** Em *Configurações → Delphix* você escolhe com o
que integrar:

- **Data Control Tower (DCT)** — onde a Delphix passou a centralizar o Continuous Compliance:
  algoritmos, classes de dados, classifiers e políticas de descoberta ficam no DCT e rodam nos
  compliance nodes dele. A ferramenta fala com a API `/dct/v3` e autentica com uma chave de API.
- **Continuous Compliance Engine** — um engine sozinho, pela Masking API dele, com usuário e senha.
  Lá os mesmos objetos se chamam domínios e profile sets.

Nunca os dois ao mesmo tempo: o que fica guardado aqui espelha uma instância só. A nomenclatura da
ferramenta é a do DCT nos dois casos.

**Uma instância, espelhada.** Conectar traz tudo de uma vez — todas as políticas de descoberta,
classifiers, classes de dados e algoritmos — e os campos da conexão então travam. Não há nada de útil
em editar uma URL debaixo de um espelho da instância que aquela URL não nomeia mais, então trocar de
instância, ou de engine para o DCT, é excluir a integração e configurar a outra.

Três botões mantêm o espelho em dia:

- **Atualizar do Delphix** traz tudo de novo, atualizando o que já está aqui.
- **Enviar tudo para o Delphix** empurra no sentido contrário, em ordem de dependência —
  algoritmos, depois as classes de dados que os nomeiam, depois os classifiers que votam nelas,
  depois as políticas que rodam os classifiers. Cada objeto continua com o seu **Enviar ao Delphix**
  no editor.
- **Excluir integração** esquece a conexão e apaga toda linha vinculada àquela instância.
  "Vinculada" inclui o que você criou aqui e enviou para lá, e o diálogo diz isso com todas as
  letras: `delphix_origin` é o único registro da ligação, e os dois sentidos o gravam. Os arquivos
  já baixados continuam na pasta de arquivos.

Os algoritmos de fábrica do plugin (`dlpx-core:`) não descem. Esta ferramenta tem o mesmo plugin,
então uma cópia salva de um deles seria uma linha que não responde por nada. No DCT, os objetos de
fábrica — algoritmos, classes de dados, classifiers e a política ASDD Standard — também ficam de fora
e nunca são alterados; o DCT os lista sem o prefixo (`CM Digits`, `CreditCard`), e a ferramenta casa
um nome com o outro.

**O que muda com o DCT.**

- Só vai e vem o que o DCT gerencia. Os objetos que o DCT apenas espelha dos engines conectados ficam
  de fora — eles pertencem ao engine, e se integram pelo engine.
- No DCT a identidade de todo objeto é um id, e o nome pode repetir. A ferramenta atualiza o objeto
  seu com aquele nome em vez de criar outro ao lado.
- Uma configuração do DCT nomeia outro algoritmo pelo id dele. A ferramenta traduz nos dois
  sentidos, e a linha daqui continua com nomes — que é o que roda localmente.
- Um arquivo enviado ao DCT pertence ao algoritmo que o nomeou, então cada algoritmo leva o seu.
- O DCT não oferece download de arquivos enviados: ao importar, arquivos de lookup e listas vêm só
  como referência e aparecem no resumo do que falta; o objeto é importado do mesmo jeito.
- O DCT aceita qualquer caractere em nomes e descrições, e guarda a descrição inteira de uma
  política; um engine recusa alguns caracteres e corta essa descrição em 50.
- Reenviar um objeto que já está igual lá não o reescreve. O DCT responde HTTP 500 a qualquer
  atualização de um algoritmo Checkdigit, então um Checkdigit que mudou precisa ser apagado no DCT e
  enviado de novo — a mensagem de erro diz isso.

Aponte a ferramenta para o Delphix em **Configurações → Delphix** e clique em **Testar conexão**; ele
responde antes de você salvar qualquer coisa. Para não guardar o segredo em disco, defina
`DLPX_DCT_API_KEY` (DCT) ou `DLPX_ENGINE_PASSWORD` (engine) no ambiente — eles têm precedência e o
campo passa a aparecer somente leitura.

### Classes de dados

A sessão **Classes de dados** da barra lateral guarda as classes de dados sensíveis — uma classe de
dados é um nome e duas referências a algoritmo, a padrão e a de tokenização, e é exatamente isso que
fica guardado aqui. Crie uma em *Classes de dados → ⋯ → Nova classe de dados*; cada uma tem o botão
**Enviar ao Delphix**, que cria lá, ou atualiza quando o nome já existe.

Enviar uma classe de dados **envia antes os algoritmos para os quais ela aponta** — o Delphix recusa
uma classe de dados cujo algoritmo ele não conhece. Algoritmos que já são do Delphix, como os de
fábrica `dlpx-core:`, não são tocados: lá eles são somente leitura e já estão certos. Se um algoritmo
não puder ser enviado, a classe de dados também não vai, e a mensagem diz qual algoritmo falhou.

As classes de dados são agrupadas pelo framework do algoritmo para o qual apontam, nas mesmas
categorias do resto. Entre uma classe de dados e sua categoria há duas buscas, e qualquer uma pode
falhar — o algoritmo pode ser um de fábrica que esta máquina não tem, e nem todo algoritmo de uma
instância é baseado em framework. Essas caem em **Outros**, que num engine padrão é cerca de um
quinto.

### Classifiers

Classifiers são o que a descoberta usa para decidir a que classe de dados uma coluna ou campo
pertence. Cada um é construído sobre um de quatro frameworks — **PATH** (o nome do campo e da sua
tabela ou arquivo), **TYPE** (o tipo e o tamanho; *Data type* no DCT), **REGEX** e **LIST** (uma
amostra dos valores) — e vota em uma classe de dados. A sessão **Classifiers** da barra lateral os
lista por classe de dados; crie um em *Classifiers → ⋯ → Novo classifier*.

O editor explica cada parâmetro do framework escolhido, e o painel **Teste** descreve um campo —
nome, tabela, tipo SQL, tamanho, valores de amostra — e mostra o que a descoberta concluiria: a
confiança deste classifier (qual caminho, tipo, padrão ou lista decidiu, valor a valor) e a da classe
de dados, pesada junto com os outros classifiers salvos para ela, contra o limiar da política de
descoberta. Ele testa o que está na tela, então dá para experimentar uma mudança antes de salvar.
Nada roda no Delphix: a ferramenta avalia os classifiers localmente, lendo as expressões regulares
como o Java lê. As poucas construções Java que ela não reproduz com exatidão são avisadas em vez de
aproximadas.

**Enviar ao Delphix** cria o classifier lá ou o atualiza; renomear não é problema, porque o Delphix
renomeia classifiers no lugar. O que um classifier usa vai junto: o Delphix recusa um classifier cuja
classe de dados ele não tem, então a classe de dados vai antes quando esta máquina a tem — junto com
os algoritmos dela — e os arquivos de valores de um classifier LIST são enviados quando o Delphix
não os tem. Importar faz o mesmo no sentido inverso: o classifier vem com a classe de dados, os
algoritmos dela e os arquivos de valores.

### Políticas de descoberta

Uma política de descoberta é o que um job de descoberta de fato roda: os classifiers que ele deve
tentar e o **limiar de atribuição** — a confiança que uma classe de dados precisa alcançar para o job
atribuí-la. A sessão **Políticas de descoberta** da barra lateral as lista com o tamanho e o limiar;
crie uma em *Políticas de descoberta → ⋯ → Nova política de descoberta*.

O editor escolhe os membros entre os classifiers guardados aqui, filtrando por nome ou classe de
dados. Não há o que testar numa política: quem decide a classe de dados são os classifiers, e eles
são configurados e testados no editor deles.

Tudo em que uma política se apoia viaja junto com ela. Importar uma traz os classifiers que ela nomeia
e, através deles, as classes de dados, os algoritmos dessas classes e os arquivos de valores.
**Enviar ao Delphix** faz o inverso: cada membro vai primeiro, e a política é então criada ou
atualizada nomeando-os pelos ids que o Delphix devolveu — uma política só pode referenciar
classifiers que o Delphix já tem.

**Políticas de descoberta pré-configuradas.** *Configurações → Políticas de descoberta* lista as
políticas que já vêm com a ferramenta, cada uma com a documentação em PDF e tudo de que precisa.
**Carregar** pergunta o pacote: o **pacote essencial** é o mínimo para a lei — documentos de
identidade, nomes, contato, endereço e data de nascimento — e o **pacote estendido** é a política
completa. Qualquer um cria de uma vez a política de descoberta, os classifiers, as classes de dados,
os algoritmos e os arquivos. Carregar de novo não duplica nada: o botão vira **Resetar**, que devolve
cada item ao estado original e descarta as alterações feitas nele, e escolher ali o outro pacote
troca um pelo outro, removendo o que o novo pacote não inclui. **Descarregar** remove o que a
política trouxe, exceto o que algo seu ainda usa; o que foi enviado ao Delphix continua lá. Se um
nome usado pela política já pertence a algo que não veio dela, a ferramenta lista o que seria
substituído e pergunta antes. A política leva o país, a lei e a versão no nome
(`CL - Ley 21.719 - v3`), e o cartão mostra a versão que vem com a ferramenta **e a data em que essa
versão foi gerada**, para dar para ver se uma política está velha sem precisar abri-la. O formato
está em `presets/README.md`.

A lista é agrupada por região — América do Norte, América Central, Caribe, América do Sul, Europa —
e estreitada por uma caixa de filtro (país, lei, número; acentos são ignorados), pelos botões de
região e por *Só as carregadas aqui*.

**Baixadas quando usadas.** A instalação não traz os arquivos das políticas: são dezoito, cada
uma com dezenas de megabytes, e você vai usar uma ou duas. A lista vem de um catálogo pequeno, e os
arquivos de uma política descem da release instalada no GitHub — um zip, `preset-<id>.zip` — na
primeira vez que ela é carregada (0,3 a 4 MB); cada PDF da documentação desce quando é aberto, um
idioma por vez, e *Baixar pacote* traz o que o pacote leva. Cada arquivo é conferido contra o
catálogo. Entre releases, ou numa release publicada sem esses arquivos, eles vêm um a um do
repositório. O cartão diz quando a política ainda não está nesta máquina e quanto carregar vai
baixar; descarregar apaga o que foi baixado. **Sem acesso ao GitHub**, leve à máquina o zip da
política, da página da release — `preset-<id>.zip`, ou o pacote `<id>-v<N>.zip` — e use **Importar
pacote…** no topo da aba: ela carrega sem baixar nada, e um zip de outra versão é recusado.

**Baixar pacote.** Cada política também pode ser baixada como um `.zip` que a carrega no Delphix
sem esta ferramenta: a documentação nos três idiomas, `import.sh` (Linux e macOS: bash, curl, jq) e
`import.ps1` (Windows PowerShell 5.1, que vem com o Windows, ou PowerShell 7), e cada objeto já no
formato da API do Data Control Tower e da Masking API de um engine, com os arquivos de lookup e de
listas. O script pergunta primeiro o idioma das mensagens, depois DCT ou engine, o endereço e as
credenciais, se aceita certificado autoassinado, e o pacote. Antes de alterar qualquer coisa ele
lista os objetos que já existem lá com os mesmos nomes e pede confirmação: esses são apagados antes
da importação, e o que o Delphix se recusar a apagar — porque algo mais o usa — é atualizado em vez
disso. Cada passo vai para `import-<data>.log` ao lado do script; segredos, nunca. Rodar de novo
retoma de onde parou.

Hoje são dezoito, uma por país, todas com limiar de 60. Os números abaixo são do pacote
estendido; cada pacote essencial tem de 11 a 14 classes de dados:

| Política de descoberta | Lei | Classes de dados | Classifiers | Algoritmos | Documentação |
|---|---|---|---|---|---|
| [Chile](presets/chile-ley-21719/) | Ley 21.719 | 73 | 134 | 97 | [pt-BR](presets/chile-ley-21719/doc.pt-BR.pdf) · [en](presets/chile-ley-21719/doc.en.pdf) · [es](presets/chile-ley-21719/doc.es.pdf) |
| [México](presets/mexico-lfpdppp/) | LFPDPPP (2025) | 83 | 155 | 148 | [pt-BR](presets/mexico-lfpdppp/doc.pt-BR.pdf) · [en](presets/mexico-lfpdppp/doc.en.pdf) · [es](presets/mexico-lfpdppp/doc.es.pdf) |
| [Panamá](presets/panama-ley-81/) | Ley 81 de 2019 | 76 | 137 | 138 | [pt-BR](presets/panama-ley-81/doc.pt-BR.pdf) · [en](presets/panama-ley-81/doc.en.pdf) · [es](presets/panama-ley-81/doc.es.pdf) |
| [Belize](presets/belize-dpa-2021/) | Data Protection Act, 2021 | 72 | 126 | 84 | [pt-BR](presets/belize-dpa-2021/doc.pt-BR.pdf) · [en](presets/belize-dpa-2021/doc.en.pdf) · [es](presets/belize-dpa-2021/doc.es.pdf) |
| [Brasil](presets/brazil-lgpd/) | LGPD (Lei 13.709/2018) | 84 | 150 | 156 | [pt-BR](presets/brazil-lgpd/doc.pt-BR.pdf) · [en](presets/brazil-lgpd/doc.en.pdf) · [es](presets/brazil-lgpd/doc.es.pdf) |
| [Colômbia](presets/colombia-ley-1581/) | Ley 1581 de 2012 | 82 | 145 | 140 | [pt-BR](presets/colombia-ley-1581/doc.pt-BR.pdf) · [en](presets/colombia-ley-1581/doc.en.pdf) · [es](presets/colombia-ley-1581/doc.es.pdf) |
| [Argentina](presets/argentina-ley-25326/) | Ley 25.326 | 83 | 150 | 116 | [pt-BR](presets/argentina-ley-25326/doc.pt-BR.pdf) · [en](presets/argentina-ley-25326/doc.en.pdf) · [es](presets/argentina-ley-25326/doc.es.pdf) |
| [El Salvador](presets/elsalvador-ley-144/) | Decreto 144 (2024) | 85 | 145 | 105 | [pt-BR](presets/elsalvador-ley-144/doc.pt-BR.pdf) · [en](presets/elsalvador-ley-144/doc.en.pdf) · [es](presets/elsalvador-ley-144/doc.es.pdf) |
| [Peru](presets/peru-ley-29733/) | Ley 29733 | 85 | 146 | 119 | [pt-BR](presets/peru-ley-29733/doc.pt-BR.pdf) · [en](presets/peru-ley-29733/doc.en.pdf) · [es](presets/peru-ley-29733/doc.es.pdf) |
| [Equador](presets/ecuador-lopdp/) | LOPDP (2021) | 82 | 143 | 107 | [pt-BR](presets/ecuador-lopdp/doc.pt-BR.pdf) · [en](presets/ecuador-lopdp/doc.en.pdf) · [es](presets/ecuador-lopdp/doc.es.pdf) |
| [Uruguai](presets/uruguay-ley-18331/) | Ley 18.331 | 83 | 143 | 111 | [pt-BR](presets/uruguay-ley-18331/doc.pt-BR.pdf) · [en](presets/uruguay-ley-18331/doc.en.pdf) · [es](presets/uruguay-ley-18331/doc.es.pdf) |
| [Costa Rica](presets/costarica-ley-8968/) | Ley 8968 | 81 | 143 | 168 | [pt-BR](presets/costarica-ley-8968/doc.pt-BR.pdf) · [en](presets/costarica-ley-8968/doc.en.pdf) · [es](presets/costarica-ley-8968/doc.es.pdf) |
| [Espanha](presets/spain-lopdgdd/) | RGPD + LOPDGDD | 83 | 149 | 341 | [pt-BR](presets/spain-lopdgdd/doc.pt-BR.pdf) · [en](presets/spain-lopdgdd/doc.en.pdf) · [es](presets/spain-lopdgdd/doc.es.pdf) |
| [Jamaica](presets/jamaica-dpa-2020/) | Data Protection Act, 2020 | 74 | 129 | 83 | [pt-BR](presets/jamaica-dpa-2020/doc.pt-BR.pdf) · [en](presets/jamaica-dpa-2020/doc.en.pdf) · [es](presets/jamaica-dpa-2020/doc.es.pdf) |
| [Reino Unido](presets/uk-gdpr-dpa-2018/) | UK GDPR + DPA 2018 | 73 | 130 | 105 | [pt-BR](presets/uk-gdpr-dpa-2018/doc.pt-BR.pdf) · [en](presets/uk-gdpr-dpa-2018/doc.en.pdf) · [es](presets/uk-gdpr-dpa-2018/doc.es.pdf) |
| [Portugal](presets/portugal-lei-58-2019/) | RGPD + Lei 58/2019 | 87 | 155 | 299 | [pt-BR](presets/portugal-lei-58-2019/doc.pt-BR.pdf) · [en](presets/portugal-lei-58-2019/doc.en.pdf) · [es](presets/portugal-lei-58-2019/doc.es.pdf) |
| [Guatemala](presets/guatemala-decreto-57-2008/) | LAIP (Decreto 57-2008) | 88 | 149 | 150 | [pt-BR](presets/guatemala-decreto-57-2008/doc.pt-BR.pdf) · [en](presets/guatemala-decreto-57-2008/doc.en.pdf) · [es](presets/guatemala-decreto-57-2008/doc.es.pdf) |
| [República Dominicana](presets/dominicana-ley-172-13/) | Ley 172-13 | 88 | 149 | 116 | [pt-BR](presets/dominicana-ley-172-13/doc.pt-BR.pdf) · [en](presets/dominicana-ley-172-13/doc.en.pdf) · [es](presets/dominicana-ley-172-13/doc.es.pdf) |

A descoberta não depende só do nome da coluna. Bancos de dados completam os valores — uma coluna CHAR
os preenche com espaços, um código guardado como texto muitas vezes vem com zeros à esquerda — e a
descoberta os testa como chegam; por isso toda política tira o preenchimento antes de comparar, e o
mascaramento o mantém no lugar: `0012345678` vira `00` seguido do que `12345678` vira. Quando o nome
da coluna não diz nada — `CAMPO1`, `FLD_07`, os nomes curtos de sistemas empacotados — os valores
sozinhos encontram o dado sempre que o formato deles é distintivo: documentos com dígito verificador,
e-mails, telefones, cartões, lugares, nomes.

Cada uma agrupa as classes de dados em identificadores diretos, quase-identificadores e os dados sensíveis
que a sua lei nomeia, e mascara os identificadores nacionais com dígito verificador válido onde o
número tem um — o RUT do Chile, o CURP e o RFC do México, o RUC de pessoa natural no Panamá, o CPF, o CNPJ (inclusive o alfanumérico), o PIS, o título de eleitor e o CNS no Brasil, o NIT na Colômbia, o CUIT, o CUIL, o CBU e o CVU na Argentina, o DUI e o NIT em El Salvador, o CUI e o NIT na Guatemala, a cédula e o RNC na República Dominicana, o DNI e o RUC no Peru, a cédula e o RUC no Equador, a cédula de identidad e o RUT no Uruguai, e os dois dígitos de controle do IBAN costarriquenho — o único número da Costa Rica que tem algum —, e na Espanha a letra do DNI e do NIE, o número da Seguridad Social, os dígitos da conta e do IBAN, a referencia catastral e o CUPS. O
README de cada pasta explica o desenho e os limites; o PDF lista cada classe de dados, classifier,
algoritmo e arquivo, com exemplos mascarados.

Onde o Delphix já tem um algoritmo que faz o trabalho, as políticas usam o dele em vez de trazer
um próprio: CM Numeric para valores, Credit Card para números de cartão, BloodType SL para grupos
sanguíneos e Brazil CPF. `presets/verify-all.sh` confere todas as políticas — ou as que você escolher —
pela linha de comando e guarda um log; o `presets/README.md` o explica, e também o que um preset novo
deve reaproveitar.

**Importar.** Não há importação por objeto: conectar a integração traz a instância inteira, e
**Atualizar do Delphix** traz de novo. Um algoritmo sobre um framework que a ferramenta não
consegue executar não é copiado — assim você nunca fica com um algoritmo salvo que não dá para
testar — e aparece no resumo do que ficou de fora. O que um objeto referencia vem junto: os
algoritmos que uma configuração nomeia, o arquivo de lookup, os algoritmos de uma classe de dados, os
classifiers de uma política.

**Arquivos de lookup.** Um arquivo enviado para a instância fica no armazenamento dela: o
algoritmo carrega só uma referência (`delphix-file://upload/…/NOMES.txt`). Importar baixa o arquivo
para **Arquivos** sempre que a instância permite — o arquivo de lookup de um Secure Lookup e os
arquivos de valores de um classifier LIST. Para outros frameworks a instância não oferece download:
a janela de importação diz quais são esses arquivos, e o algoritmo é importado do mesmo jeito —
adicione uma cópia em **Arquivos**, mantendo o nome do arquivo da instância, e ele roda sem
nenhuma alteração.

Qualquer lista com o formato certo já serve para ver o algoritmo funcionando. Para reproduzir o que
a instância produz, o arquivo precisa bater linha a linha: um algoritmo que escolhe o substituto
pelo hash da entrada seleciona por posição, então lista diferente é resultado diferente.

**Exportar.** Cada algoritmo salvo tem o botão **Enviar ao Delphix**. O que veio da instância é
atualizado lá; o que você construiu aqui é criado. A ferramenta lembra de onde cada algoritmo veio,
então exportar duas vezes nunca deixa uma duplicata. Os algoritmos que ele referencia vão antes, e
qualquer arquivo que a instância não conseguiria abrir — um caminho desta máquina, ou um arquivo da
instância que ela já não guarda para um algoritmo novo — é enviado a partir de **Arquivos**, com a
configuração apontando para ele. Um arquivo que falta nesta máquina interrompe o envio, e a
mensagem diz qual.

**Ida e volta.** Testar um algoritmo importado com um arquivo local não muda o que volta para a
instância: a referência fica guardada como a instância escreveu, e a cópia local só é resolvida na
hora de executar aqui. Ajuste qualquer parâmetro, mande de volta, e a instância continua lendo o
arquivo dela. O único jeito de quebrar isso é escolher outro arquivo no formulário de configuração
— isso substitui a referência. O formulário mostra um arquivo da instância como *nome (na
instância)*, para que nunca seja confundido com campo vazio; um caminho desta máquina escolhido ali
é enviado junto quando o algoritmo vai para a instância.

**Nomes.** Na instância o nome do algoritmo é a identidade dele e não pode ser alterado, então a
ferramenta segue a mesma regra: nomes não são editáveis. Para trabalhar com outro nome, use
**Duplicar** e dê o nome à cópia — a cópia não fica vinculada, então enviá-la cria um algoritmo novo.

Se o plugin de mascaramento da instância for mais antigo que o de `lib/`, alguns frameworks não
existirão lá; exportar um algoritmo desses falha com uma mensagem explicando.

## Hooks

A sessão **Hooks** da barra lateral é para os scripts que o Delphix roda em pontos da vida de um
dataset — Configure Clone, Pre-/Post-refresh, Pre-/Post-snapshot, Pre-/Post-start… —, que o Data
Control Tower guarda como **hook templates**. Um hook aqui tem nome, uma **descrição** do que ele
faz, um shell (bash, sh, expect, PowerShell ou PowerShell delegado), o script e os nomes base das
variáveis de credencial que o DCT entrega a ele (`<BASE>_USER`, `<BASE>_PASSWORD`).

- **Hook wizard** (no menu de Hooks) pergunta, página a página, o que um hook deve fazer numa VDB e
  o escreve — em bash, sh, expect, PowerShell ou PowerShell delegado — chamando o Data Control
  Tower: apontar uma **conexão de mascaramento** para a VDB (procurada pelo nome, atualizada, ou
  criada; uma com esse nome para outro banco faz o hook falhar), **esperar o banco** aceitar
  conexões, preencher um **rule set** com todas as tabelas que a conexão enxerga, criar ou atualizar
  o **discovery job** (com a política de descoberta e *Clear previous auto data class assignment*
  marcado) e o **masking job**, deixar uma **job collection** com exatamente esses jobs, **rodar** um
  discovery job, um masking job ou uma collection (os de cima ou outros, pelo nome ou id) e esperar,
  fazer **refresh das VDBs filhas** (depois de um snapshot, esperando ou não) e gravar um **arquivo
  de log** para investigar problemas. Os nomes aceitam tokens da VDB — `Masking - [VDB_NAME]` — ou
  qualquer `[VARIÁVEL]` do ambiente. A VDB é achada no DCT pelas variáveis que o Delphix define para
  o hook, então um hook template serve a qualquer VDB. Os scripts sh só precisam de curl, grep e sed;
  os de PowerShell ficam no Windows PowerShell 5.1. Um hook escrito pelo wizard reabre nele, e
  trocar o shell o reescreve na outra linguagem. No passo dos nomes, a barra de tokens fica fixa no
  topo e cada token, clicado, entra no cursor do campo em que se estava. O endereço do DCT vem da
  integração das Configurações, e o hook novo abre em **Rodar aqui** com as variáveis que o script
  lê.
- **Ao lado do script**, cinco abas: o **assistente** (o provedor de IA das Configurações, que lê o
  script da tela e responde com um que vai para o editor com um clique), **o que um hook pode ler**
  (as variáveis de ambiente que o Delphix documenta para hooks, inseridas no cursor — e, se pedido,
  também acrescentadas aos valores de teste), **snippets** (cada pedaço dos scripts do wizard,
  inserido no cursor com as funções auxiliares que ele chama, e com as credenciais e variáveis de teste de que ele precisa já criadas), **sintaxe** (o básico da linguagem do
  shell escolhido — variáveis, if, laços for e while, funções, chamada de API com curl ou
  Invoke-RestMethod, ler JSON, erros, esperar e tentar de novo, log, código de saída; no expect,
  também spawn/expect/send) e **rodar aqui**. O script pode ser **maximizado** para a janela inteira, com as abas ao lado.
- **Rodar aqui**: o script da tela roda nesta máquina — bash ou sh no Linux e macOS, PowerShell no
  Windows (ou PowerShell 7 onde estiver instalado) — com valores de teste para as variáveis, a saída
  aparecendo enquanto é impressa, limite de tempo e botão Parar. Os valores de teste — inclusive os
  de credencial, mostrados mascarados — ficam salvos com o hook nesta máquina ao salvar ou rodar, e
  nunca vão para o DCT. A senha da chave de API do DCT pode vir da integração das Configurações em
  vez de ser digitada. Os segredos da própria ferramenta ficam fora do ambiente do script.
- **Baixar script** salva como `.sh`, `.exp` ou `.ps1` para testar em outro servidor.
- **Enviar ao DCT** cria ou atualiza o hook template no DCT (salvando as alterações antes), e
  *Atualizar do Delphix* traz os hook templates do DCT junto com o resto (também os que o DCT
  importou dos engines), mesmo que outra parte da importação falhe. Credenciais nunca viajam: adicione as
  variáveis de credencial no template no DCT. Um Continuous Compliance Engine não tem hook
  templates, então isso exige a integração com o DCT.

## Idioma da interface

A UI está disponível em inglês, português (BR) e espanhol. Por padrão segue o idioma do
navegador; para fixar um, clique numa bandeira no rodapé da barra lateral. Vale na hora. Depois de
fixar um idioma aparece um link **auto** ao lado das bandeiras, que volta a seguir o navegador. A
escolha é guardada no servidor, então vale para qualquer navegador que abrir a aplicação.

## AlgorithmRunner

O `AlgorithmRunner.java` é um processo Java de vida curta (fork por requisição) que:

1. Recebe JSON via stdin com `command`, `framework`, `config`, `input`, `key`
2. Instancia a classe do framework via reflection
3. Aplica a configuração via `ComponentConfigurator.applyConfiguration`
4. Constrói um `ComponentService` mínimo com `CryptoService` baseado na chave
5. Chama `setup()` recursivamente, depois `validate()`, depois `mask(input)`
6. Retorna o resultado como JSON via stdout


## Compilar o AlgorithmRunner

Se modificar o `AlgorithmRunner.java`:

```bash
cd java-runner
javac --release 11 -cp "$(ls ../lib/*.jar | tr '\n' ':')" AlgorithmRunner.java
jar cfe AlgorithmRunner.jar AlgorithmRunner *.class
```

O `--release 11` importa: o jar é commitado e nada o recompila na máquina de quem instala, então
este bytecode é o que todo usuário executa. Sem a flag, o `javac` mira a JDK que você tiver, e
quem estiver num Java mais antigo bate em `UnsupportedClassVersionError` já na primeira operação
de mascaramento. Java 11 é o piso que os pré-requisitos e os instaladores prometem.

## Licença

[Mozilla Public License 2.0](LICENSE). Modificações nos arquivos deste projeto continuam abertas;
você pode combiná-lo com código sob outras licenças. Os jars do Delphix carregados em runtime não
são cobertos por esta licença e não são distribuídos aqui.

**Marcas e vínculo.** Delphix, Delphix Continuous Compliance e os demais nomes de produto citados
aqui são marcas de seus respectivos donos. Este projeto é independente: não tem vínculo com eles,
não é endossado nem suportado por eles, e usá-lo não concede qualquer direito sobre o software da
Delphix que ele carrega.
