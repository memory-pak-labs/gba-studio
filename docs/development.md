# Desenvolvimento

## Repositório de referência e branches

O desenvolvimento usa uma cópia local de
[memory-pak-labs/gba-studio](https://github.com/memory-pak-labs/gba-studio).
`develop` é a branch de integração. O repositório pessoal anterior é histórico;
não é uma segunda origem de código a ser sincronizada a cada versão.

Antes de começar uma funcionalidade ou correção, confira o estado local e
atualize a base. O exemplo abaixo pressupõe um checkout limpo; preserve ou
conclua alterações existentes antes de trocar de branch.

```sh
git status --short
git switch develop
git pull --ff-only origin develop
git switch -c codex/nome-da-tarefa
```

Faça commits pequenos com Conventional Commits e valide o escopo antes de
enviar a branch. Para colaboradores, use o fork e o fluxo de PR descritos em
[CONTRIBUTING.md](../CONTRIBUTING.md). A integração em `develop` cabe aos
mantenedores; não use force push nem substitua o histórico público pelo privado.

Editar, testar e fazer commits locais não publica o código. `git push` envia os
commits para o GitHub; em uma branch pública, eles podem ser consultados antes
de uma nova beta. Não é necessário esperar uma versão completa para compartilhar
uma alteração revisada. Publicar a Release e seus instaladores é uma etapa
separada, depois das verificações de distribuição.

Credenciais de assinatura e notarização, contexto privado, candidatos e caches
permanecem locais. Um clone público novo pode seguir este guia sem os arquivos
privados dos mantenedores.

## Etapas de trabalho e commits

Antes de editar, identifique o checkout, a branch, a base de integração e as
alterações preexistentes. Defina o resultado observável e a validação de uma
etapa pequena; separe mudanças independentes em etapas próprias.

Ao concluir uma etapa:

1. Execute a validação proporcional da matriz abaixo e examine o diff.
2. Faça stage apenas dos arquivos ou hunks daquela etapa e confira
   `git diff --cached`, `git diff --check` e `git diff --cached --check`.
3. Crie um commit local com Conventional Commits e informe seu hash. Os agentes
   têm autorização para esse fechamento quando o escopo está delimitado e
   validado. PR, merge e publicação mantêm suas autorizações próprias.
4. Confira `git status --short` e descreva as pendências restantes. Distinga
   trabalho implementado, validado, commitado, enviado, integrado e publicado.

Feche a etapa antes de iniciar uma frente independente. Se houver falha de
teste, sobreposição com trabalho anterior ou outro impedimento, registre a
causa e a próxima ação; não faça um commit misturando mudanças para esvaziar
o status. A ausência do gate global não impede o commit de uma etapa local
cuja validação proporcional passou, sem declarar o produto globalmente pronto.

Quando a pasta atual contiver trabalho acumulado, preserve-a e use um worktree
limpo baseado na `origin/develop` atualizada para tarefas independentes. Registre
o caminho e a branch de cada tarefa. Compare o conteúdo acumulado com a base
integrada antes de migrar algo: um status modificado em uma branch antiga pode
incluir conteúdo já integrado por outra branch. Reconcilie por tarefa e por diff;
excluir arquivos ou copiar a árvore inteira pode perder trabalho.

### Escolha das verificações

| Escopo | Validação antes do fechamento correspondente |
| --- | --- |
| Documentação e regras sem mudança de execução | Revisão do conteúdo, caminhos, links locais e comandos citados; higiene do diff. Sem gate do produto. |
| Commit local de código ou script | Regressão focada; tipos e build quando aplicáveis. Para código do editor, o build inclui o typecheck. |
| UI | Testes aplicáveis e verificação da tela e do fluxo renderizado alterado. |
| Runtime, persistência, contratos ou exportação | Regressão RED/GREEN; testes host/contrato pertinentes e execução do fluxo afetado. Persistência inclui salvar, reabrir e proteger dados existentes. |
| Contribuição funcional pronta para integrar | `npm run test:all` e `npm run build` para o editor; `make host-test` na engine quando alterada, além das verificações específicas e da CI aplicável. |
| Fechamento global ou release do produto | `npm run verify:mgba-web` e `npm run gate:complete-project` com o exemplo canônico e a revisão final da candidata. |
| Distribuição | Smokes dos instaladores finais por sistema/arquitetura, exportação e Play; assinatura/notarização quando aplicáveis e conferência dos hashes. |

Execute npm em `apps/desktop-electron` e make em `packages/GBAStudioEngine`.
`npm test` é o loop de iteração: exclui testes de promoção e parte da aceitação
do exemplo. `npm run test:all` inclui esses testes. Uma execução filtrada, como
`npm run test:all -- scripts/electron-dev-workflow.test.mjs`, prova somente os
arquivos selecionados, mesmo usando o nome `test:all`.

`npm run build` já chama `npm run typecheck`; não é preciso repetir o typecheck
se o build dessa mesma revisão passou. O gate completo já chama `test:all` e
build; verificações aprovadas nessa execução não precisam ser repetidas sem
mudança relevante ou falha nova. Não execute builds ou outras cargas pesadas em
paralelo com testes de desempenho. Não há comando dedicado de lint.

Registre comando, revisão testada, escopo, ambiente e resultado. Separe falhas,
testes ignorados e verificações não executadas; um dry-run apenas lista etapas.
Testes host, Editor, Play, ROM, instalador, CI e GBA físico comprovam camadas
distintas. O gate global não substitui a revisão dos cenários de risco alterados.

## Editor

Use Node.js 22 (a versão principal está em `.nvmrc`). Os comandos npm são
executados em `apps/desktop-electron`, pois a raiz não é um pacote npm.

Os testes de conversão de PNG também precisam de Python 3 e Pillow. Na raiz,
crie e ative um ambiente Python antes dos testes (macOS/Linux):

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install Pillow
```

Esses testes usam o `assetc.py` do código-fonte. As verificações que exigem
um Engine Pack compilado são descritas abaixo.

```sh
cd apps/desktop-electron
npm ci
npm test
npm run typecheck
npm run build
npm run dev
```

A suíte Vitest executa os testes funcionais no projeto `unit` e, ao terminar,
mede a abertura do projeto em `project-open-perf`, com um único worker. Essa
ordem preserva o orçamento de 750 ms sem disputar CPU com os demais testes.
Para executar apenas essa medição, use `npm run test:perf:project-open`.
Evite executar builds ou outras verificações pesadas ao mesmo tempo que ela.

O smoke de cenas isola os temporários dos subprocessos e remove seu projeto de
teste, perfil do Electron, exportações e cache de staging ao terminar, inclusive
em falhas e interrupções por SIGINT/SIGTERM. Projetos fonte
e evidências fora desse diretório permanecem preservados. Para investigar os
arquivos temporários, execute com `GBA_STUDIO_KEEP_SMOKE_TEMP=1`; nesse caso o
smoke informa o caminho retido, cuja remoção posterior fica a cargo de quem o executou.

O npm instala as dependências declaradas e o Electron. Nenhuma senha Apple é
necessária para desenvolver, testar ou compilar o editor.

O build também prepara o auxiliar externo de gravação de cartuchos, incluindo a
correção para gravadores STM. Essa etapa exige Git, Rust/Cargo e `tar` no ambiente
de desenvolvimento (Linux: também `libudev-dev`). A receita usa fontes e patch
fixados, executa os testes Rust e preserva a licença e as fontes junto ao binário.
O resultado verificado é reutilizado nos próximos builds. Usuários do aplicativo
instalado recebem o componente pronto e não precisam instalar Rust nem usar um
atalho especial. Consulte [Gravação de cartuchos](development/cartridge-writer.md).

## Instaladores macOS por arquitetura

Em um Mac Apple Silicon com Rosetta 2, Xcode e Node.js 22, depois de compilar
o Engine Pack:

```sh
cd apps/desktop-electron
npm run package:mac:arm64  # aplicativo Apple Silicon para validação
npm run package:mac:x64    # aplicativo Intel para validação via Rosetta
npm run dist:mac:arm64     # DMG e ZIP Apple Silicon
npm run dist:mac:x64       # DMG e ZIP Intel
npm run dist:mac           # os dois conjuntos separados, sem publicação
```

Cada instalador contém Electron, Python/Pillow, GNU make, gbafix e compilador
GNU Arm da mesma arquitetura. As fontes portáveis têm versões e SHA256 fixados
em `scripts/portable-runtime-sources.json`; não são usadas ferramentas do sistema
do usuário. O backend continua GBAStudioEngine. Receitas, fontes do make/gbafix
e licenças originais acompanham o runtime.

O preparo rejeita Mach-O de outra arquitetura, binários Universal ou mínimo
superior a macOS 12. Antes de empacotar, importa Pillow, verifica o Engine Pack
e gera uma ROM com a toolchain embarcada. As evidências ficam em
`artifacts/macos-runtime/arm64` e `artifacts/macos-runtime/x64`.

Os smokes do aplicativo empacotado aceitam `GBA_STUDIO_PACKAGED_APP_PATH` e
`GBA_STUDIO_SMOKE_ARCH=arm64` ou `x86_64`. Informe também
`GBA_STUDIO_MAC_ARCH=arm64` ou `x64` no smoke do bundle para verificar todos
os Mach-O, inclusive as ferramentas embarcadas.

O pacote gera ROMs sem Python ou devkitPro externos. Assinatura Developer ID,
notarização, tickets e Gatekeeper precisam ser verificados em cada DMG/ZIP
final. O teste Intel por Rosetta é registrado separadamente de um Mac Intel
físico. Utilitários Universal antigos permanecem disponíveis para reproduzir
builds históricos; a distribuição atual usa instaladores separados.

No macOS, a detecção `app.runningUnderARM64Translation` aplica uma política de
compilação aos renderers x64 executados pelo Rosetta: JavaScript usa Sparkplug
sem mudanças posteriores de tier, e WebAssembly é compilado antecipadamente no
tier otimizado. Isso evita a tradução repetida de código JIT durante o Play.
Apple Silicon nativo, Mac Intel nativo, Windows e Linux mantêm a configuração
padrão do Electron. Mudanças na versão do Electron exigem revalidar essa política.

O bridge mGBA copia gameplay, profiler e rastro de eventos em um snapshot de
100 palavras, reduzindo a coleta a uma chamada JavaScript/Wasm por frame. O
buffer pertence ao host e não ocupa a RAM emulada do GBA. A regressão
`scripts/mgba-native-telemetry.test.mjs` executa ROMs ARM autorais no core
compilado e compara o resultado com a leitura por palavras, incluindo o limite
da EWRAM. O relógio PCM começa no primeiro bloco disponível; retomar áudio por
uma tecla não altera o relógio nem encobre um underrun real.

A inspeção visual calcula o histograma RGB888 completo e a assinatura FNV no
bridge nativo, mantendo a mesma ordenação e os mesmos critérios do cálculo JS.
`scripts/mgba-native-frame-analysis.test.mjs` compara todos os campos no core
compilado, inclusive para pixels RGBA arbitrários e limites da memória Wasm.
As tabelas e o buffer temporário usam cerca de 1 MiB no host, sem reservar RAM
do GBA. Snapshots preferem os codecs Base64 nativos de `Uint8Array` quando
disponíveis; o formato salvo e o fallback de navegador permanecem os mesmos.
Os decodificadores de diagnóstico são preparados antes dos relógios de cadência e
áudio, para evitar compilação tardia sob Rosetta. A preparação usa dados locais
do host: não avança frames, não escreve na memória do GBA nem publica telemetria
sintética. A regressão de ciclo de vida confirma início sem frames executados,
sem estados salvos e sem dados de preparação nos callbacks do Player.

O smoke de cenas mede uma janela fixa de quatro amostras depois de confirmar a
cena em execução e antes das auditorias de pixels, menus e save/load. As três
últimas compõem a cadência, com os mesmos limites de 55 FPS e 10% de descarte.
As quatro amostras ficam na evidência; todas devem pertencer ao runtime e à cena
selecionados, com frames avançando. Uma queda não é substituída por amostras
posteriores de outro menu ou de uma ROM reiniciada. O contador de underruns é
lido novamente ao final dessa janela, sem zerar seu histórico.
A captura de framebuffer e a serialização do estado nativo pelo CDP também
acontecem depois dessa leitura: são auditorias que bloqueiam o renderer e não
podem interferir na medição de reprodução contínua. Se a identidade ou a
sequência de frames for rejeitada, o smoke preserva as amostras brutas e o
escopo em `cadence-rejected-<windowID>.json` antes de fechar o Player.
O início da janela usa o relógio do Player (`performance.timeOrigin` somado a
`performance.now()`), preservado pelo IPC. Amostras produzidas antes desse
marcador não entram na janela, mesmo quando chegam atrasadas ao editor. Um
contador abaixo do frame observado, ou um reinício dentro da janela, reprova
o teste; amostras lentas posteriores ao marcador continuam na medição.

Em Penedos do Vento, o smoke também executa `smoke-platformer-cadence.mjs`
na ROM mista exportada. O contador de vídeo do mGBA é comparado ao contador
de gameplay em repouso, caminhada nos dois sentidos e salto. Cada janela deve
sustentar pelo menos 55 atualizações por segundo, sem trocar de cena ou reiniciar
o contador. Os FPS de apresentação do Player, sozinhos, não comprovam essa
cadência: o emulador pode apresentar quadros repetidos enquanto a ROM está lenta.

A plataforma preserva os OBJ reservados de uma HUD composta por imagens e
contadores quando os valores e a visibilidade continuam iguais. Troca de cena,
fonte ou tiles invalida essa reutilização; HUDs com BG ou comportamentos dinâmicos
seguem o desenho completo. As consultas frequentes de colisão executam em ARM na
IWRAM, enquanto a memória de comportamento dos componentes fica na EWRAM. O
relatório pós-link e a reserva de pilhas verificam o espaço estático resultante.

## Motor

Os testes host precisam de C++17, make e Python 3. São independentes de ROM e de
hardware GBA; as ferramentas de assets também precisam de Pillow quando usam PNG.

```sh
cd packages/GBAStudioEngine
make host-test
make package
```

`make package` gera `dist/GBAStudioEnginePack`; o build da biblioteca ARM
precisa da toolchain GBA. Instale [devkitPro/devkitARM](https://devkitpro.org/wiki/Getting_Started)
e configure `DEVKITPRO` / `DEVKITARM` conforme sua instalação. No editor,
`npm run check:toolchain` verifica a descoberta das ferramentas.

O editor permite selecionar o Engine Pack nas configurações. Para o layout
deste monorepo, a saída é `packages/GBAStudioEngine/dist/GBAStudioEnginePack`.
Não copie caminhos absolutos de outro computador.

## Chamadas de scripts e checkpoints

Os runtimes ligam a tabela de scripts do projeto ao `EventState` após inicializar
os eventos. `CallScript` usa essa tabela para executar o chamado e retornar ao
ponto seguinte do chamador. O `EventRunner` mantém até oito níveis de chamada,
incluindo suas posições durante esperas e diálogos. Chamadas bloqueadas ou sem
um script válido são ignoradas; exceder a profundidade encerra o executor e
marca `script_call_overflow`. Threads compartilham esse mecanismo e preservam
seu orçamento de uma instrução por quadro.

A API síncrona `run_event_script` executa os chamados na mesma ordem, mantendo o
contrato síncrono de acumular `Wait`; os fluxos que devem aguardar entre quadros
usam `EventRunner`. Cada nível síncrono conserva seu próprio orçamento de loop,
para não truncar um chamado maior que o chamador.

Checkpoints que retomam roteiros gravam índices, posições e hashes dos chamados;
não gravam ponteiros. RPG, Luta, Visual Novel e Shoot 'em Up usam a revisão2 desse
payload. Os leitores também aceitam a versão1 de checkpoints desses quatro
perfis e a convertem em memória para uma pilha vazia. Os três bytes de padding
do antigo registro de script não são interpretados como profundidade. A leitura
preserva o arquivo e o avanço dos roteiros; o próximo save grava a versão2.
Shoot 'em Up reconhece separadamente seus cabeçalhos e inimigos da versão1 e
serializa apenas os níveis ativos no formato novo, preservando o orçamento de
588bytes. Uma alteração no roteiro chamado invalida a retomada desse checkpoint;
um save rejeitado não substitui o checkpoint anterior.

`make event-calls-test` e `build/host/runtime_checkpoint_tests`, no diretório do
motor, exercitam sequência, aninhamento, esperas, limite de profundidade,
relocação e rejeição de roteiros alterados. Host, ROM e interação no Player
continuam sendo evidências distintas.

## Substituição de tiles em Aventura e Plataforma

`replace_tile X Y TILE bg2 COLISAO` altera um tile de 8×8 do piso.
`replace_tile_sequence X Y TILE QUANTIDADE bg2 COLISAO` altera uma sequência
horizontal, limitada à linha atual. `COLISAO` é opcional: `keep` preserva a
colisão atual; `free`, `solid`, `up`, `down`, `left`, `right`, `water`, `damage`
e `ladder` definem explicitamente o novo terreno. Uma colisão explícita também
remove a rampa anterior. BG0 é o alias histórico do piso BG2 nos eventos;
colisão explícita só se aplica ao piso. As outras camadas alteram apenas o visual.

As alterações são locais à visita à cena, com até 256 células modificadas e
coordenadas de 0 a 511. Entrar novamente na cena ou carregar um save restaura
o mapa original; reaplique o estado desejado no evento de entrada a partir das
variáveis salvas. Mapas paginados conservam o atlas na ROM e atualizam somente
os tiles visíveis afetados. Os projetos e PNGs originais permanecem intactos.

Para reproduzir a regressão com cores procedurais, gerar ROMs pelo Pack e
conferir pixels, colisão e retorno da câmera no mGBA Web, execute no aplicativo:

```sh
node scripts/smoke-replace-tile.mjs /caminho/GBAStudioEnginePack /caminho/evidencias
```

O smoke cobre mapas por tiles, residentes, paginados, coordenadas acima de 63,
Plataforma e preservação da colisão quando o argumento é omitido. A validação
de um GBA físico continua separada.

## Estados de mapa e visibilidade

Em cenas Topdown e Plataforma, o inspetor **Estados de mapa** agrupa tiles do
piso BG2, colisões explícitas e uma variável salva. Cada estado possui de 2 a
8 variantes; uma delas usa valor 0. As variantes cobrem as mesmas células,
sem sobreposição com outros estados. O limite conjunto da cena é de 8
operações e 256 células. IDs de estado usados por comandos devem ser únicos
no projeto. As definições são salvas no `.gba-project`.

```text
set_map_state porta open
lantern player 80 64 75 240
reveal_area Guide 24 24 100 120
clear_visibility
```

`set_map_state` troca a variável, o visual e a colisão. A entrada na cena e o
carregamento de save reaplicam a variante salva sem repetir os eventos de
inicialização do usuário. Um valor sem variante mantém o mapa original na
entrada. Antes de reduzir a cena ou mudar para outro runtime, remova definições
que ficariam inválidas.

Os presets de visibilidade usam uma área retangular que acompanha o centro do
jogador (`player`) ou do ator indicado, considerando a câmera. Largura e altura
aceitam 8–240 e 8–160 pixels; escuridão, 0–100%; duração, 1–3600 quadros. A
revelação expande a área inicial durante esse tempo. Fade e transições têm
prioridade sobre a lanterna. A troca de cena e o fim da duração limpam o efeito.

As regressões abaixo exportam comandos reais do editor, compilam fixtures
procedurais com o Pack e executam a ROM no mGBA Web:

```sh
node scripts/smoke-map-states.mjs /caminho/GBAStudioEnginePack /caminho/evidencias-estados
node scripts/smoke-visibility-graphics.mjs /caminho/GBAStudioEnginePack /caminho/evidencias-graficas
```

Os casos cobrem Topdown residente, paginado e Plataforma. O primeiro confere
save, reboot, colisão e retorno à cena. O segundo confere pixels, câmera, atores,
expiração, máscara completa, fade parcial, modos de sprites em movimento e
troca de cena. Os assets procedurais pertencem somente às fixtures de teste.

## Diagnóstico de execução e compilação

No Depurador, o profiler recebe medidas nativas de scripts, áudio, renderização,
streaming e interrupções, com picos por cena. O contador usa 262144 ticks por
segundo; a UI apresenta microssegundos. Escopos podem se sobrepor, portanto
seus valores não devem ser somados. Subsistemas sem amostra ficam fora dos
picos exibidos. A extensão de telemetria preserva o bloco principal existente.
O áudio mede o mixer de VBlank; seu tempo também está contido no total de
interrupções. A coleta na IRQ usa contadores separados, sem alterar o registro
de escopos.
Os cinco subsistemas usam um estado fixo de até 128 bytes; o registro opcional
de 16 labels da API `ProfilerScope` permanece separado para não ocupar a IWRAM
de toda ROM exportada.

Após uma compilação ou Play, **Relatório compartilhável de build** permite
revisar e copiar JSON com versões do editor, Pack e compilador, configuração,
resultado e causa provável. O relatório usa uma lista explícita de campos e
exclui caminhos, comandos e logs brutos. A causa provável depende da evidência
disponível; versões não obtidas permanecem nulas.

Com o receptor configurado, uma falha em Play, compilação de ROM ou exportação
Engine Pack/Web abre a opção de compartilhar o diagnóstico. A pessoa pode
revisar o conteúdo, enviar uma vez ou ativar envios futuros em **Ajustes →
Privacidade**. Travamentos e encerramentos inesperados usam uma preferência
própria. Além dos eventos do Electron, o editor verifica se a janela em foco
continua respondendo. Em **Ajuda → Reportar problema**, a pessoa pode revisar
e enviar uma descrição escrita por ela. O receptor agrupa códigos por versão
e plataforma.
Consulte o [guia do receptor de diagnósticos](../tools/build-diagnostics/README.md).

Para medir o `assetc`, passe `--timings-json <arquivo>` em uma exportação
`--export-project-json`. Para medir pelo botão Play, inicie o editor com
`GBA_STUDIO_ASSETC_TIMINGS_JSON` apontando para um arquivo de diagnóstico
fora da pasta exportada. Cada execução do `assetc` grava os tempos das
etapas e informa reaproveitamento por runtime. Cópias do projeto com a mesma
ROM no cache de Play podem abrir sem executar o `assetc`.

Em projetos mistos, cada runtime pode reaproveitar seu cabeçalho gerado
quando os dados, as dependências e o conteúdo do próprio cabeçalho conferem.
Alterações em um bloco regeneram os dados dele. A configuração de cache
incremental também controla esse reaproveitamento.

## Margem estática de RAM

O relatório pós-link `memory_report.json` usa o schema 2. Ele separa bytes
vinculados (união dos endereços, contando overlays uma vez), alinhamento e
lacunas, reservas e margem estática. O fim de EWRAM vem de `__ewram_bss_end`;
em IWRAM, a margem é o intervalo entre `__bss_end` e `__stack_bottom`. As
reservas de sistema, IRQ, supervisor e o slot final da IRQ permanecem ocupadas.
Mapas sem os símbolos obrigatórios não produzem uma estimativa de margem.
O relatório sinaliza uso a partir de 90% e estouro acima da capacidade.

Essa margem permite avaliar novas alocações estáticas; ela não mede quanto
das pilhas foi consumido em execução. O painel **Testes e diagnóstico** mostra
essas parcelas após compilar ou executar a ROM.

Os pools de recursos mantêm 1024 posições por meio de mapas de bits de 128
bytes. Snapshots continuam sendo cópias independentes e preservam rollback,
alinhamento e contagem. Os buffers de retomada de save ficam na EWRAM comum,
fora do overlay reutilizado entre runtimes; a capacidade de save não muda.
Para verificar a seção e os tamanhos reais do objeto ARM, execute no motor:

```sh
make runtime-save-memory-test
make resource-manager-stack-test
```

## Verificação completa

O projeto canônico é
`apps/desktop-electron/default-assets/templates/exemplo-gba/exemplo-gba.gba-project`.
Depois de configurar o Pack e a toolchain, execute em `apps/desktop-electron`:

```sh
npm run verify:mgba-web
npm run gate:complete-project
```

O gate completo agrega verificações do editor, Pack, exportação e Play.
Para incluir a sessão integrada de estabilidade na mesma execução, use
`npm run gate:complete-project -- --soak-minutes=20`. O argumento aceita entre
20 e 30 minutos inteiros e mantém todas as etapas do gate.
Fixtures e testes host não substituem esse gate. Para QA visual, confira a tela
e o fluxo real; para uma ROM, confira a execução no emulador. Validação física
do GBA permanece uma etapa separada.

O Guardião do Relé usa BG 240×160, atores de batalha 64×64 com frames em
streaming, efeitos PSG e HUD de PV/comandos reais. O pacote aprovado está em
`fixtures/asset-provenance/relay-approved-manifest.json`. Exporte com início de
desenvolvimento em `guardiao_rele` e execute em `apps/desktop-electron`:

```sh
node scripts/smoke-relay-approved.mjs /caminho/exemplo.gba /caminho/exportacao /caminho/evidencias
```

O smoke usa somente botões para atacar, usar técnica, consultar a equipe e
os itens, tentar fugir, vencer, receber as recompensas e perder/reiniciar.
RAM, ELF e OAM são oráculos de leitura; o teste compara os pixels do BG,
atores, efeitos, molduras, fonte e barras de PV com as fontes aprovadas.
A apresentação opcional fica em `runtime.config.presentation`; os clips em
`actor.battleAnimations`. Atores sem esse vínculo conservam a apresentação
estática. O estado visual é transitório e não altera o formato do checkpoint.
A fonte opaca da HUD usa uma cópia com `metadata.preserveOpaqueColors`, de modo
que os outros consumidores da fonte aprovada permaneçam iguais.

As extensões aprovadas do exemplo estão registradas em
`fixtures/asset-provenance/campaign-evolutions-approved.json`. A Galeria das
Marés é uma sala opcional de 384×256 acessível pelo Farol, com câmera seguindo
a Nara, caixa e contrapeso, lanterna circular e portão OBJ separado do fundo.
Os eventos aguardam a abertura lateral antes de liberar a passagem; os postes
mantêm a colisão. O estado do portão e o registro encontrado sobrevivem ao save.
Ao carregar uma tentativa incompleta, Nara retorna à entrada segura e a caixa
volta à origem; o arquivo concluído preserva a posição salva. Novo jogo limpa
os estados da Galeria e do telescópio.
O Observatório salva o alinhamento do telescópio; a Tempestade usa nuvens em
BG3 com parallax e HBlank; a mecânica do Porto participa da equipe no Guardião
do Relé, com cura do aliado selecionado e defesa própria. Fundo, atores e HUD
continuam separados. As variáveis novas são anexadas às posições existentes.
As chaves antes implícitas `z_feature_quest_state` e `z_feature_shop_stock`
mantêm os slots 49 e 50; os três estados novos ocupam 51 a 53.

O comando `lantern player 120 120 58 3600 circle` ativa a opção circular;
largura e altura devem ser iguais. Sem `circle`, a janela retangular conserva
o comportamento anterior. O círculo usa WIN1 e DMA0; fades, máscaras e efeitos
raster conflitantes têm prioridade. Os smokes `smoke-lost-signal-mission.mjs`
e `smoke-lost-signal-play.mjs`, com `--evolutions=mission`, percorrem a Galeria
e a missão completa e reiniciam a ROM para carregar saves parciais e completos.
Os modos `--evolutions=storm` e `--evolutions=relay` verificam as duas ondas e
a batalha de apoio separadamente.

A abertura ilustrada possui uma regressão de pixels e tempo. Exporte uma ROM
do exemplo com o início de desenvolvimento em `abertura`, preservando o início
canônico em `logo`, e execute em `apps/desktop-electron`:

```sh
node scripts/smoke-cutscene-local-animation.mjs /caminho/abertura.gba /caminho/evidencias
```

O teste compara os 480 frames com os assets aprovados e verifica a conclusão
e o botão Start até o título. A pasta de evidências é opcional.

A cena `logo` usa o fade clássico A aprovado em
`fixtures/asset-provenance/startup-fade-a-manifest.json`: 216 ticks nominais,
53 imagens nativas sem reamostragem, um banco BG 4bpp e imagem estável como
prévia no Editor. Atores, diálogos e scripts permanecem fora do caminho
otimizado de reserva residente para sequências compostas somente por fundos.
Para verificar pixels, tempo, passagem para Abertura/título e B/Start:

```sh
node scripts/build-racing-playtest.mjs /caminho/logo-export logo
node scripts/smoke-startup-fade.mjs /caminho/logo-export/build/exemplo.gba /caminho/logo-export /caminho/evidencias
```

O smoke compara os 216 quadros e os headers do `assetc` contra os PNGs
aprovados em RGB555. Usa entradas reais do emulador para pular a vinheta em
três momentos. A origem, autorização, hashes e transformações ficam no
manifesto e em `fixtures/asset-provenance/startup-fade-a-sources.md`.

A cena `mapa_rota` usa o mapa paginado480×320, o Dirigível Lumen em um único
OBJ64×64 e a carta compacta aprovados em
`fixtures/asset-provenance/world-map-lumen-manifest.json`. A viagem mantém a
inclinação e a escala affine. `runtime.config.hudLabels` configura os textos
de disponibilidade, travessia e bloqueio; mapas sem essa configuração conservam
os textos padrão. A trilha “Mar Aberto” é uma composição PSG de84BPM.

Para conferir os pixels aprovados, a matriz OAM affine, os acentos, a música e
o fluxo dos oito destinos, execute em `apps/desktop-electron`:

```sh
node scripts/build-racing-playtest.mjs /caminho/mapa-export mapa_rota
node scripts/smoke-world-map-lumen.mjs /caminho/mapa-export/build/exemplo.gba /caminho/evidencias-visuais
node scripts/verify-route-map-rom.mjs /caminho/mapa-export/build/exemplo.gba /caminho/evidencias-fluxo
```

O início de desenvolvimento não altera o início canônico em `logo`. Os
smokes dirigem botões reais no mGBA; estado e OAM são oráculos somente de
leitura. Pausa, retomada, cancelamento e bloqueios da campanha são preservados.

A Arena de Arrancada usa o BG com retoque discreto, os dois lutadores e a HUD
modular aprovados em `fixtures/asset-provenance/arena-approved-manifest.json`.
O promotor preserva as regras da luta, a vitória, a revanche e os demais
assets. Exporte com início de desenvolvimento em `arena_arrancada` e execute:

```sh
node scripts/smoke-arena-approved.mjs /caminho/arena.gba /caminho/export /caminho/evidencias
```

O smoke confere BG, atores, molduras, nomes e quatro barras independentes por
entradas reais no mGBA. Caminhada usa os quadros 16–19 das folhas completas;
salto usa 20–23, seguindo subida, queda e pouso. O primeiro bloco de 16 quadros
permanece idêntico às folhas anteriores. A trava de ataque também vale para
golpes no ar, evitando reiniciar animações e sons em entradas rejeitadas.

Os bindings `p1-super` e `p2-super` recebem os valores reais da luta. Acertar
carrega `superGaugeGainOnHit`; receber carrega `superGaugeGainOnReceive`.
L dispara o especial de P1 quando cheio; R usa o contra-ataque durante dano
quando há meia barra. A CPU também usa seu gauge cheio. `actionSounds` no
config da cena associa `hit`, `guard`, `special` e `miss` a SFX PSG do projeto;
a exportação rejeita referências ausentes ou de outro tipo de áudio.
O teste compara áudio PCM de execuções equivalentes com e sem um golpe no ar,
além de verificar os quatro efeitos selecionados, carga, consumo, pausa,
vitória, derrota e revanche. A trilha de combate permanece ativa.

A Arena Tática usa mapa paginado768×512, grade16×16, tiles48×24 e câmera
no centro do seletor. Os pixels aprovados, retratos e peças da HUD compacta
estão registrados em `fixtures/asset-provenance/tactical-arena-manifest.json`.
A origem Y68 representa o topo do losango; somar12px mantém os pés no centro
Y80 da composição aprovada. Atores64×64 usam pivot32,62 e offset−32,−50.

A revisão do piso de20/10/2026 usa juntas alinhadas aos módulos48×24 e
conserva os pixels aprovados fora das superfícies de piso. O manifesto também
materializa os dois percursos de escada: o esquerdo varia Y com rampas
`IsoRampDownLeft`; o direito varia X com `IsoRampDownRight`. Colisões e níveis
são dados editáveis da cena, preservados ao reconstruir o exemplo. A validação
estreita de bytes, geometria e conectividade está em
`scripts/tactical-arena-grid.test.mjs`.

A HUD contextual mostra a unidade sob o seletor, HP real e três ações. O avanço
7px da fonte preserva suas seis colunas de tinta. BG/foreground compartilham
paleta, sem reduzir tiles; o viewport carrega somente a janela necessária.
As imagens e regras das outras cenas, a música e os cues existentes permanecem.
Para validar o projeto exportado com início de desenvolvimento em `arena_tatica`:

```sh
node scripts/smoke-tactical-arena.mjs /caminho/arena.gba /caminho/evidencias
```

O smoke usa entradas reais no mGBA, verifica as quatro direções, limites da
câmera, bloqueios, cancelamento, limite de movimento por turno, dano em ambos
os lados, vitória, derrota, pausa/retorno e saída para o Mercado. Os textos
e HP são conferidos no framebuffer com a fonte aprovada em RGB555; não há
escrita em memória de jogo ou saves para fabricar resultados.

Os seis menus in-game usam os pixels aprovados do livro e da mala, registrados
em `fixtures/asset-provenance/book-menu-manifest.json`. A promoção por
`scripts/book-menus-promotion.mjs` preserva ações, flags, slots e retorno da
partida. Os títulos fixos aprovados estão em português; a seleção de idioma e
as traduções de diálogos existentes permanecem disponíveis.

Para verificar seleção, páginas, áudio, três saves e retorno à partida, exporte
o projeto completo com início de desenvolvimento em `porto_lumen` e execute:

```sh
node scripts/smoke-book-menus.mjs /caminho/porto.gba /caminho/evidencias
```

O smoke compara cada estado com as camadas aprovadas em RGB555. Os dados de
revisão não substituem valores da partida. `hudFeedbackInDetails` opta por
confirmação e resultado de save em três linhas de contexto. Slots não usados
da HUD mantêm espaços explícitos, evitando o fallback de texto entre campos.

Carregar jogo e créditos usam os dois livros aprovados registrados em
`fixtures/asset-provenance/load-credits-book-manifest.json`. A promoção mantém
os três slots reais, a proteção contra carregamento sem save, os dois diálogos
de créditos e o retorno ao título. Recursos substituídos sem uso são retirados da biblioteca.
Para conferir o fluxo completo, exporte com início de desenvolvimento em
`titulo` e execute:

```sh
node scripts/smoke-load-credits.mjs /caminho/titulo.gba /caminho/evidencias
```

O smoke cria seus próprios saves por inputs de jogo, testa os três
carregamentos, slots vazios indisponíveis, detalhes de créditos e retorno ao
carrossel. Compara BG, texto e cursor em RGB555. Os saves são exclusivos da
pasta de evidências; não são partidas do usuário. O formato existente persiste
posição X/Y e variáveis, sem campo de orientação do personagem.

O core Web distribuído possui fonte e hash identificados. Para recompilá-lo,
instale Emscripten e CMake e use `npm run build:mgba-web`. A licença MPL-2.0
e a receita estão em [Avisos de terceiros](../THIRD_PARTY_NOTICES.md).

As cenas `escolha_genero` e `nome_jogador` usam os seis assets aprovados em
`fixtures/asset-provenance/traveler-entry-manifest.json`: retratos de 64 × 64
na escolha e 48 × 48 no nome, com título fixo no BG e teclado dinâmico. A
promoção preserva os eventos e mantém somente os assets usados pelo projeto.
Exporte o projeto completo com início de desenvolvimento em `escolha_genero`:

```sh
node scripts/smoke-traveler-entry.mjs /caminho/escolha.gba /caminho/evidencias
```

O smoke verifica os dois retratos, os 29 focos do teclado, letras maiúsculas e
minúsculas, DEL, o limite de oito caracteres e a confirmação até o prólogo,
comparando os pixels da ROM com as camadas aprovadas em RGB555. Ao completar
o nome, o cursor fica após a última letra; novas letras são ignoradas até DEL.

O prólogo usa os três backgrounds aprovados de
`fixtures/asset-provenance/prologue-clean-manifest.json`. A paginação usa a fonte e o layout da cena antes de
calcular a primeira página. A percorre o texto completo antes de trocar o
quadro; B e Start mantêm a ação de pular para Porto Lumen.

Exporte o projeto completo com início de desenvolvimento em `prologo` e execute:

```sh
node scripts/smoke-prologue.mjs /caminho/prologo.gba /caminho/engine-export /caminho/evidencias
```

O smoke confere os três backgrounds contra os PNGs aprovados, todos os glyphs
das páginas visíveis, a continuação do segundo texto e o salto com B/Start em
cada quadro. A passagem para Porto Lumen também é verificada. O teste host
`make cutscene-dialogue-runtime-test` cobre paginação, layout, typewriter e
etapas com espera ou avanço automático.

O `farol_interior` usa o mapa top-down paginado aprovado de 384 × 256,
os atores de 48 px e a HUD B de Porto Lumen. A origem, licença, aprovação e
os hashes ficam em `fixtures/asset-provenance/farol-interior-manifest.json`.
O promotor mantém as duas rotas de regeneração, a entrada de Porto Lumen,
as colisões na grade de 8 px e os diálogos existentes.

Exporte o projeto completo com início de desenvolvimento em `farol_interior`:

```sh
node scripts/smoke-farol-interior.mjs /caminho/farol.gba /caminho/engine-export /caminho/evidencias
```

O smoke usa inputs nativos, compara cenário, atores e HUD com os pixels
aprovados em RGB555 e testa direções, bloqueios, diálogos e a ida e volta por
Porto Lumen. A primeira visita a Porto inicializa os valores da HUD pela
lógica da campanha; o teste usa somente sua própria instância de emulação.

## Ferramenta de sprites

Opcional, em `tools/gba-sprite-prep`; usa Rust/Cargo e possui lockfile:

```sh
cargo test --locked
```

Leia o README da ferramenta antes de preparar ou importar assets.
Preparação técnica não substitui revisão visual nem licença de redistribuição.

## CI e releases

A CI configura `npm run test:all`, tipos, build e o fluxo renderizado de criar,
salvar e reabrir o exemplo no Linux, Windows e macOS. Os testes host do motor
cobrem os três sistemas. O job ARM compila e testa as fixtures no Linux; os
jobs de replay conferem e executam as mesmas ROMs nos três hosts. Veja a
[matriz de CI](continuous-integration.md) para comandos, artefatos e limites.
Confira o resultado da execução: ter um job configurado não significa que
os testes passaram.

O workflow manual **Desktop packages** compila a biblioteca ARM em uma imagem
devkitPro identificada pelo digest e gera candidatos x64: NSIS/ZIP no Windows,
AppImage/DEB/TAR.GZ no Linux. Ele verifica os arquivos e executa smokes do editor
empacotado e do projeto completo, incluindo exportação, ROM e abertura do Play.
Os artefatos e evidências ficam disponíveis por um dia; não cria uma Release.

Os candidatos Windows/Linux incluem **Python com Pillow, GNU Arm GCC, make e
shell**. O aplicativo usa as cópias em seus recursos, sem instalar Python ou
devkitPro no computador do usuário e sem download ao gerar ROMs. Versões e
SHA256 ficam em `scripts/portable-runtime-sources.json` e no manifesto embutido
`Runtime/runtime.json`; licenças originais são preservadas. O compilador xPack
GNU Arm é uma ferramenta independente; o backend continua GBAStudioEngine.
O instalador Windows não possui assinatura digital, etapa separada dos testes.

O smoke da instalação remove `PATH`, Python e devkitPro externos do ambiente
do aplicativo (`GBA_STUDIO_OFFLINE_SMOKE=1`) e exporta o exemplo completo. O
preparo dos instaladores requer conexão apenas no build para baixar os arquivos
fixados e conferir seus hashes; a geração de ROM pelo usuário funciona offline.

Se o Docker Hub limitar downloads, o campo opcional `engine_pack_run_id` aceita
uma execução anterior com o artefato `ARM-Engine-Pack`. O workflow só reutiliza
o pack quando o commit é ancestral da revisão atual e não há diferenças em
`packages/GBAStudioEngine`; a instalação e os smokes continuam obrigatórios.

Para reproduzir o empacotamento após compilar o Pack, em `apps/desktop-electron`:

```sh
npm run dist:win    # na máquina Windows
npm run dist:linux  # na máquina Linux
```

O gate completo local, o teste da instalação, o Play renderizado e o hardware
possuem limites distintos de evidência. Consulte as evidências do run antes
de distribuir um candidato como versão validada.

Instaladores oficiais são publicados por mantenedores após validação própria.
Assinatura e notarização usam credenciais privadas fora do repositório; PRs de
contribuidores não precisam dessas credenciais.

### Preparação da release

Antes de gerar os instaladores, confira:

- O commit candidato, sua relação com `develop`, o escopo e a revisão dos
  fluxos alterados. Use um checkout delimitado e registre o commit nos pacotes.
- As verificações aplicáveis da matriz e o gate global da candidata; confira
  os resultados reais da CI e as regras de integração, inclusive quem pode
  realizar a revisão exigida quando há um único mantenedor.
- A presença do atualizador no aplicativo instalado e na candidata, caso a
  distribuição prometa atualização automática. Metadados de download, sozinhos,
  não acrescentam essa funcionalidade. Valide o caminho da versão anterior à
  nova ou declare a instalação manual nas notas.
- Origem, licença e aprovação dos assets, versões dos componentes e formatos
  exigidos em cada sistema. O empacotamento deve partir do commit validado.

Depois do empacotamento, confira os instaladores finais, hashes, metadados,
assinaturas e evidências por plataforma antes de publicar. Mudanças posteriores
na candidata exigem nova validação do que foi afetado e novos pacotes quando
alterarem o aplicativo distribuído. Registre separadamente o estado do código
integrado, da Release e dos links oferecidos pelo site.

O atualizador verifica novas versões no GitHub e solicita confirmação antes de
baixar e reiniciar. Projetos com alterações precisam ser salvos; um cancelamento
ou erro de gravação adia a instalação. A instalação integrada é destinada ao
macOS, Windows instalado pelo NSIS e Linux AppImage; DEB, TAR.GZ e ZIP portátil
exigem atualização manual. Instalações antigas que não contêm o atualizador,
incluindo RC3 e RC4, precisam primeiro instalar manualmente uma versão que o
inclua.

O workflow manual **Assemble verified release assets** gera `latest.yml`,
`latest-mac.yml` e `latest-linux.yml` a partir dos arquivos finais verificados e
envia esses metadados depois dos instaladores para a release ainda em rascunho.
Os dois ZIPs macOS devem estar assinados e notarizados antes da montagem. A
montagem exige a configuração do atualizador nos dois ZIPs.

Para publicar, execute **Publish release after updater QA** em `develop` com a
tag do rascunho montado e uma versão pública de origem que já tenha atualizador.
O workflow confere os hashes e testa o upgrade com os próprios feeds e pacotes
do rascunho em macOS Apple Silicon, macOS Intel, Windows NSIS e Linux AppImage.
Cada teste verifica o download, a instalação, o reinício e a reabertura do
projeto salvo. Falhas, cancelamentos, validações ausentes ou alterações nos
arquivos após os testes mantêm a release em rascunho. Use esse workflow para a
publicação oficial. O botão de publicação manual do GitHub é independente
do workflow.

## Missão opcional — O sinal perdido

A mecânica do cais leste inicia a missão ao entregar a estrutura. O cartógrafo
oferece viagens ao Armazém e ao Observatório. No Armazém, examine a carta antes
do baú; no Observatório, examine o telescópio e depois a mesa da maré. A leitura
de leste para oeste revela **314**. A porta do Observatório permite voltar ao
Farol. Durante a viagem, segure R e pressione A na porta para voltar ao Porto a partir dos dois interiores; as
saídas normais da campanha continuam disponíveis fora da viagem da missão.

No Farol, converse com o guardião junto à lente: esquerda/direita seleciona o dígito,
cima/baixo altera, A confirma e B cancela. Combinações incorretas e cancelamento
preservam a peça. O acerto instala o relé e executa a timeline `signal_repair`,
com câmera, áudio e pausa temporária do movimento. Volte à mecânica para receber
duas moedas uma única vez. O diário, em **Missões → OBJETIVO**, informa o estado
da missão antes do objetivo da campanha.

Carta, peça, pista e conclusão usam variáveis e inventário persistidos no save
universal. Coletas e etapas relevantes salvam no slot automático 0; o menu
Salvar mantém os três slots manuais. Novo jogo reinicia apenas os dados da missão
e os campos já reiniciados pela campanha. A promoção idempotente em
`scripts/lost-signal-mission.mjs` é reaplicada ao regenerar o exemplo.

Nenhuma imagem é recomposta: backgrounds, atores/cursor e HUD continuam nos
recursos aprovados e nas respectivas camadas. Os testes da missão verificam
essas invariantes, ordem das pistas, consumo da peça, recompensa única e exportação:

```sh
npx vitest run scripts/lost-signal-mission.test.mjs
node scripts/build-racing-playtest.mjs /caminho/sinal-export titulo
node scripts/smoke-lost-signal-mission.mjs /caminho/sinal-export/build/exemplo.gba /caminho/sinal-export /caminho/sinal-rom
node scripts/smoke-lost-signal-play.mjs /caminho/sinal-play
```

Os dois smokes percorrem a missão por controles nativos, reiniciam o core,
carregam o save parcial pelo menu, voltam ao Porto pela porta com R+A,
retomam a missão, rejeitam/cancelam o cadeado, concluem o reparo e verificam a
recompensa única antes e depois de salvar/carregar manualmente no slot 2.
O Play usa uma instância descartável do Electron e um relógio de teste para
entradas determinísticas; isso valida fluxo e pixels renderizados, sem medir
desempenho em tempo real. Snapshots do emulador são apenas diagnósticos de leitura;
o progresso é restaurado pelo carregamento da SRAM no jogo.

## Armazém das Marés frontal

O cursor aprovado `white-hand-cursor-32x32.png` usa a ponta do dedo como ponto
de interação, em um quadro de 32 × 32 px com 15 cores e transparência. O PNG
é preservado byte a byte; idle e hover compartilham o mesmo desenho aprovado.
Cada cena exporta seu próprio cursor. Armazém e Observatório usam a mão
aprovada. Origem, aprovação e hashes constam em
`fixtures/asset-provenance/warehouse-white-hand-manifest.json` no aplicativo.

O exemplo usa o fundo aprovado `warehouse-frontal-bg-240x160.png`, com carta,
baú e porta ligados aos hotspots da cena. As versões anteriores sem uso foram
retiradas da biblioteca. A saída mantém a progressão atual,
sem exigir que todos os objetos sejam examinados.

Em `apps/desktop-electron`, execute:

```sh
npx vitest run scripts/warehouse-frontal-promotion.test.mjs scripts/point-click-scenes.test.mjs
npm run smoke:exemplo-scenes -- --scene=armazem_das_mares --exercise-point-click-input
```

No Play, mova o cursor com o direcional, examine carta e baú com A, feche os
diálogos e use a porta para chegar ao Observatório. A promoção também é aplicada
quando o exemplo é regenerado. A preparação BG usa 600 tiles e 14 bancos de
paleta; as reservas de tile transparente e interface permanecem separadas.

## Observatório do Farol frontal

O fundo aprovado `observatory-frontal-bg-240x160.png` é preservado byte a byte,
com 598 tiles e 14 bancos de paleta. A aprovação visual e da paleta preparada,
os hashes e a origem constam em `fixtures/asset-provenance/observatory-frontal-manifest.json`.
A promoção também é aplicada ao regenerar o exemplo. A cena frontal usa o cursor de mão
branca separado, com a ponta em 13,6. Telescópio, mesa da maré e porta têm
hotspots próprios, mantendo os diálogos e a saída para Mercado Suspenso/flag11.

Exporte o projeto completo com início de desenvolvimento em `observatorio_do_farol`:

```sh
node scripts/smoke-observatory-frontal.mjs /caminho/observatorio.gba /caminho/evidencias
```

O smoke compara fundo e cursor em RGB555, testa as quatro direções, bordas,
clique vazio, os dois diálogos, a suspensão do cursor durante a leitura,
restauração do fundo e a saída. Não acessa saves do usuário. Para Editor/Play:

```sh
npm run smoke:exemplo-scenes -- --scene=observatorio_do_farol --exercise-point-click-input
```

## Biblioteca de arquivos do exemplo

A reconstrução final usa `scripts/lib/example-asset-usage.mjs` para manter
apenas os recursos referenciados pelas cenas, atores, animações alcançáveis,
quadros, eventos, áudio, diálogos, HUDs e ajustes globais. Animações e estados
sem consumidores não mantêm uma sheet aposentada na biblioteca. Referências
explicitamente marcadas como arte anterior preservada saem das cenas; guias
normais de autoria continuam sendo referências válidas.

O snapshot `scena` acompanha sua entrada em `rooms`, evitando que uma seleção
antiga mantenha um fundo substituído. O registro de retirada, hashes e fontes
compartilhadas está em `fixtures/asset-provenance/example-library-cleanup.json`.
Cinco PNGs também atendem aos defaults de novos projetos e permanecem no pacote,
sem aparecer na biblioteca do exemplo. Os pixels dos recursos ativos não mudam.

## Tempestade · Voo livre

A Tempestade usa o BG aprovado de 768 × 160, nave e inimigos animados em
8bpp, a HUD Voo livre e sete faixas/cues PSG originais. Os hashes, a aprovação
e a origem ficam em `fixtures/asset-provenance/tempestade-approved-manifest.json`.
O promotor altera somente a Tempestade e mantém os PNGs anteriores preservados.
A patrulha e o farol ocupam duas ondas. A derrota aguarda a explosão e o evento `onDefeat`
antes de reiniciar; a vitória mantém o módulo de escudo, o save e a ida ao Guardião.

Exporte o exemplo completo com início de desenvolvimento em `tempestade`:

```sh
node scripts/build-racing-playtest.mjs /caminho/tempestade-export tempestade
node scripts/smoke-tempestade-approved.mjs /caminho/tempestade-export/build/exemplo.gba /caminho/tempestade-export /caminho/evidencias
```

O smoke usa somente botões para mover, frear, disparar, receber dano, vencer e
reiniciar após a derrota. Confere em RGB555 os atores, rotores, BG, ícones e
números reais da HUD, incluindo a sombra da fonte. Compara PCM com e sem
disparo sobre a música; saves e instâncias de QA ficam separados das partidas.
Os resultados no emulador não substituem uma validação em GBA físico.

## Penedos do Vento · direção costeira V2

A plataforma conserva o mundo de 960 × 320 e a câmera de 240 × 160. A paisagem fica em
BG3, o terreno em BG2, os sete atores em OBJ e a HUD em peças OBJ independentes.
A abertura e as colisões seguem a composição V2: ponte contínua, penedos orgânicos,
escada e checkpoint. A câmera mantém y=160; entrada e retorno por dano acompanham
o novo layout. As habilidades, o áudio e a progressão de campanha permanecem. A origem,
aprovação e transformações estão em
`fixtures/asset-provenance/platformer-approved-sources.md` no aplicativo.

Em `apps/desktop-electron`, exporte e confira os pixels e o percurso real:

```sh
node scripts/build-platformer-playtest.mjs /caminho/penedos-export
node scripts/smoke-platformer-approved.mjs /caminho/penedos-export/build/exemplo.gba /caminho/penedos-evidencias
node scripts/verify-platformer-v2-hud.mjs /caminho/penedos-evidencias /caminho/penedos-export
npm run smoke:exemplo-scenes -- --scene=penedos_vento
```

O verificador de HUD compara molduras, ícones, corações e glifos em cinco
estados de vida/fichas com o framebuffer real. Use a interface em português
na instância isolada de QA do Play. A validação física do GBA
continua separada.

### Piloto de jogabilidade em Penedos

Use a exportação com início direto em Penedos produzida por
`build-platformer-playtest.mjs`. Mantenha juntos o contrato exportado, a ROM
e o ELF de `build/`. O piloto usa o devkitARM e os headers do Engine Pack da
exportação para localizar as variáveis de vida, ativação e ficha na RAM.
O ELF é conferido contra a ROM antes da leitura. Execute o comando abaixo em `apps/desktop-electron`.

```sh
npm run playtest:penedos -- /caminho/penedos-export /caminho/penedos-piloto
```

O piloto roda no mGBA local e inicia a cena do zero em cada caso. Ele cobre
caminhada e parada, variações de salto, bloqueio lateral no limite esquerdo,
piso sólido e sustentação pela ponte. Com Baixo + A na ponte, ele verifica a
queda e a perda de um ponto de vida. Antes de ativar o farol, o dano leva
à entrada. Depois da ativação, o personagem volta ao checkpoint e mantém
a ficha e a ativação. Sair da cena durante uma rota de dano é uma falha.

Os cenários de combate verificam o ataque com B no caranguejo em terra e na
mariposa durante o salto. Cada inimigo deve ceder uma ficha só uma vez, mesmo
depois de outro ataque. A caminhada até o caranguejo testa dano por contato.
O impulso com L atravessa a patrulha com a vida preservada, conforme a
configuração da cena. Se o dash acabar com os colisores ainda sobrepostos,
o dano volta a valer. Outro caso verifica que B não dispara o impulso e que
o segundo L durante a recarga não reinicia o dash. O mGBA executa as entradas
do controle e as verificações leem a telemetria ou a RAM localmente.

O caso `entry-to-warehouse` percorre a fase inteira a partir da entrada.
Ativa o farol, desce e sobe a escada, atravessa os vãos com R e verifica
a chegada ao Armazém das Marés com o módulo de aderência. As verificações
leem os estados de escalada e planagem na RAM e conferem os deslocamentos.
A troca de runtime pode ter quadros sem telemetria de cena. O caso aguarda
a sala de destino dentro do orçamento e registra falha se a rota completa
terminar ainda em Penedos, se chegar à sala errada ou sem o módulo.

```sh
npm run playtest:penedos -- /caminho/penedos-export /caminho/penedos-travessia --case entry-to-warehouse
```

Use um diretório novo de saída. Ele recebe uma cópia da ROM e o
`summary.json`, que indica os resultados e caminhos de cada caso.
Os replays registram o estado inicial, SRAM isolada, entradas por frame
e identidade da ROM e do core. A localização das variáveis estendidas
também é guardada no replay. Para rodá-lo, bastam o explorador, o mesmo core,
a ROM copiada e a pasta do caso. O código de saída é `0` quando os casos
passam, `1` quando uma condição esperada falha e o replay confirma o
resultado, ou `2` quando falta evidência para concluir. O relatório
mantém suspeitas separadas das falhas reproduzíveis.

Durante uma rodada de desenvolvimento, rode só o cenário afetado com
`--case` e mantenha a saída anterior. Depois de corrigir a causa, gere uma
nova ROM e execute o mesmo cenário em um novo diretório para comparar.
Rode o conjunto completo após a correção.

```sh
npm run playtest:penedos -- /caminho/penedos-export /caminho/penedos-dash --case dash-through-enemy
```

O comando abaixo repete um caso do resumo com a mesma ROM e o mesmo core.

```sh
node scripts/explore-gameplay.mjs \
  --rom /caminho/penedos-piloto/exemplo.gba \
  --replay /caminho/penedos-piloto/damage-return-to-checkpoint \
  --out /caminho/penedos-replay
```

### Piloto de jogabilidade no Armazém das Marés

A partir de `apps/desktop-electron`, gere a ROM do Exemplo GBA com início no
título. A rota nativa ativa a missão com a mecânica, percorre Penedos e grava
o estado do mGBA e a SRAM isolada na entrada do Armazém, com a mensagem do
módulo ainda aberta. Conserve o ELF e o contrato da mesma exportação.

```sh
node scripts/build-showcase-playtest.mjs /caminho/export-campanha
node scripts/playtest-exemplo-campaign-native.mjs /caminho/export-campanha/build/exemplo.gba /caminho/qa-campanha \
  --contract=/caminho/export-campanha/export_project.json --warehouse-entry
npm run playtest:warehouse -- /caminho/export-campanha /caminho/qa-campanha /caminho/qa-armazem
```

Cada caso restaura a mesma entrada. A rota completa fecha a mensagem de
chegada, examina a carta, abre o baú, ouve o rádio e usa a porta do Observatório.
O piloto verifica se o cursor fica parado durante o diálogo, as quantidades
no inventário e a flag de conclusão na sala de destino. As outras rotas
testam o baú antes da carta, a coleta única ao revisitar os objetos, a saída
direta e os limites do cursor com um clique em área vazia.

Use `--case entry-to-observatory` para repetir só a rota completa. O
`summary.json` lista o resultado e o diretório de evidências de cada caso.
Repita um replay com a ROM copiada e o mesmo core, em um diretório novo.

```sh
node scripts/explore-gameplay.mjs --rom /caminho/qa-armazem/exemplo.gba \
  --replay /caminho/qa-armazem/entry-to-observatory --out /caminho/replay-armazem
```

### Piloto de jogabilidade no Observatório do Farol

Rode o piloto do Armazém com esta versão do explorador. Cada rota aprovada
até o destino grava um estado reprodutível em `arrival/`. Para o Observatório,
a rota completa do Armazém fornece a entrada com a carta. A saída direta
fornece a entrada sem a carta. Use o contrato e a ROM da mesma exportação.

```sh
npm run playtest:observatory -- /caminho/export-campanha /caminho/qa-armazem /caminho/qa-observatorio
```

A rota `entry-to-market` verifica os dois ajustes do telescópio, a repetição
com o alinhamento já completo, a pista 314 da mesa e a entrada no Mercado
Suspenso com a flag de conclusão. As variações verificam a mesa antes de
completar o alinhamento e depois de chegar sem a carta. A porta permite
seguir ao Mercado mesmo sem resolver a missão opcional.

Use `--case ID` para selecionar uma rota. O resumo e os replays ficam no
novo diretório de QA. Para repetir um caso, use a ROM copiada e o mesmo core.

```sh
node scripts/explore-gameplay.mjs --rom /caminho/qa-observatorio/exemplo.gba \
  --replay /caminho/qa-observatorio/entry-to-market --out /caminho/replay-observatorio
```

### Piloto de jogabilidade no Mercado Suspenso

Use a saída `entry-to-market` do piloto do Observatório com a ROM, o ELF e o
contrato da mesma exportação. O piloto do Mercado restaura a chegada real
em cada caso e lê as posições na ROM sem alterar o estado do jogo.

```sh
npm run playtest:market -- /caminho/export-campanha /caminho/qa-observatorio /caminho/qa-mercado
```

A rota `entry-to-plant` registra a carga, confirma que o guarda desocupa a
passagem uma única vez, sobe ao deck superior e chega à Usina Submersa.
`exit-before-cargo` usa B para selecionar a porta e confirma o bloqueio
antes da entrega. `guard-after-cargo` verifica a fala do guarda depois do
registro. Os comandos de movimento foram medidos na rota isométrica do
exemplo. O relatório verifica a posição e a altura nos pontos de interação.

Use `--case ID` para rodar só um caso. O `summary.json` lista os replays
gravados e o diretório `arrival/` da rota aprovada contém a entrada da Usina.

```sh
node scripts/explore-gameplay.mjs --rom /caminho/qa-mercado/exemplo.gba \
  --replay /caminho/qa-mercado/entry-to-plant --out /caminho/replay-mercado
```

### Piloto de jogabilidade na Usina Submersa

Use o checkpoint `entry-to-plant` do Mercado, com o contrato e o ELF da mesma
exportação. A Usina reutiliza a ROM do Mercado e executa três trechos
encadeados. Cada chegada aprovada fornece a entrada do trecho seguinte.

```sh
npm run playtest:usina -- /caminho/export-campanha /caminho/qa-mercado /caminho/qa-usina
```

A rota principal abre as válvulas na ordem correta, derrota a sentinela,
recolhe a célula uma única vez e chega ao Conselho Guardia. Outras rotas
conferem o reset por ordem errada, o bloqueio enquanto a sentinela está viva
e a porta sem a célula. Use `--case ID` para executar um caso e os trechos
necessários para chegar a ele.

O `summary.json` informa o caminho da ROM relativa à saída de QA. Os
relatórios compactos da Usina registram verificações e telemetria de entrada
e saída. Cada replay guarda os hashes, as entradas e o estado inicial com
SRAM. O replay pode gerar a telemetria completa por quadro em outro diretório.

```sh
node scripts/explore-gameplay.mjs --rom /caminho/rom-do-relatorio.gba \
  --replay /caminho/qa-usina/sentinel-to-cell --out /caminho/replay-usina --compact
```

Use `--compact` também nos pilotos do Armazém, Observatório e Mercado para
reutilizar a ROM exportada e reduzir os relatórios. Preserve a ROM indicada
no resumo para poder repetir os replays.

### Piloto de jogabilidade no Conselho Guardia

Use a chegada `cell-to-council` do piloto da Usina com o contrato e o ELF da
mesma exportação. Os casos restauram essa chegada e compartilham a ROM
indicada no resumo da Usina.

```sh
npm run playtest:council -- /caminho/export-campanha /caminho/qa-usina /caminho/qa-conselho
```

O piloto verifica a fala inicial de Nara, a abertura e a navegação das duas
opções, o cancelamento e a confirmação. Os casos cobrem proteger a costa,
explorar novas rotas e reabrir a seleção após cancelar. Cada pacto concede
sua recompensa uma única vez, registra a aliança e entra na primeira onda
da Tempestade. Manter A pressionado para avançar a fala deixa a decisão
pendente até uma nova confirmação.

Use `--case ID` para repetir apenas um caminho. O `summary.json` informa
a ROM e os replays compactos. A chegada à Tempestade fica em `arrival/`
no diretório de cada caso aprovado.

```sh
node scripts/explore-gameplay.mjs --rom /caminho/rom-do-relatorio.gba \
  --replay /caminho/qa-conselho/cancel-and-reselect --out /caminho/replay-conselho --compact
```

### Piloto de jogabilidade na Tempestade

Use a chegada `protect-coast` do Conselho com o contrato, o ELF e a ROM da
mesma exportação. O piloto usa apenas entradas de controle para jogar.

```sh
npm run playtest:storm -- /caminho/export-campanha /caminho/qa-conselho /caminho/qa-tempestade
```

A primeira onda confirma a destruição dos dois drones pela pontuação e
grava a chegada ao chefe. A partir dessa chegada, um caso colide com o
chefe sem disparar e verifica o dano, a permanência do chefe e a ausência
do escudo. O outro derrota o chefe com tiros, confirma o diálogo da
blindagem e verifica a chegada ao Guardião do Relé com o escudo.

Use `--case boss-contact` ou `--case boss-to-relay` para repetir um dos
casos com sua travessia inicial. O `summary.json` indica a ROM compartilhada.
Cada replay compacto guarda as entradas, o estado inicial do mGBA e a SRAM
isolada. Preserve a ROM indicada no resumo para reproduzir uma falha.

```sh
node scripts/explore-gameplay.mjs --rom /caminho/rom-do-relatorio.gba \
  --replay /caminho/qa-tempestade/boss-contact --out /caminho/replay-tempestade --compact
```

### Piloto de jogabilidade no Guardião do Relé

Use a chegada `boss-to-relay` da Tempestade com o contrato, o ELF e a ROM
da mesma exportação.

```sh
npm run playtest:relay -- /caminho/export-campanha /caminho/qa-tempestade /caminho/qa-rele
```

O caso `cancel-and-full-health` verifica o retorno por B e uma tentativa
de cura com HP cheio. O caso `victory-to-arena` confirma ataque, resposta
do Guardião, troca de integrante, cura direcionada, defesa e técnica de
Nara. Após a vitória, verifica a recompensa de combate, o crédito das
moedas na carteira, a reativação do Relé e a chegada à Arena de Arrancada.

Use `--case ID` para executar um só caso. O `summary.json` aponta para a
ROM compartilhada. Cada replay compacto guarda o estado inicial, a SRAM
isolada e as entradas de controle.

```sh
node scripts/explore-gameplay.mjs --rom /caminho/rom-do-relatorio.gba \
  --replay /caminho/qa-rele/victory-to-arena --out /caminho/replay-rele --compact
```

### Piloto de jogabilidade na Arena de Arrancada

Use a chegada `victory-to-arena` do Guardião do Relé com o contrato, o ELF
e a ROM da mesma exportação.

```sh
npm run playtest:arena -- /caminho/export-campanha /caminho/qa-rele /caminho/qa-arena
```

O piloto verifica soco, chute e especial de Nara, a redução de dano ao
defender e o contra-ataque com R. O percurso principal vence duas rodadas.
Uma variação perde a primeira rodada e vence as duas seguintes. Ambos
confirmam que o propulsor só é concedido na vitória da luta e que a saída
leva à preparação da Corrida Final com o módulo.

Use `--case ID` para executar um único cenário. O `summary.json` aponta
para a ROM compartilhada. Cada replay compacto guarda o estado inicial,
a SRAM isolada e as entradas de controle.

```sh
node scripts/explore-gameplay.mjs --rom /caminho/rom-do-relatorio.gba \
  --replay /caminho/qa-arena/comeback-to-preparation --out /caminho/replay-arena --compact
```

### Piloto de jogabilidade na Corrida Final

Use a chegada `two-rounds-to-preparation` da Arena com o contrato, o ELF e
a ROM da mesma exportação.

```sh
npm run playtest:race -- /caminho/export-campanha /caminho/qa-arena /caminho/qa-corrida
```

O piloto seleciona Farol na preparação e completa as três voltas com e
sem propulsor. Verifica a sequência dos quatro checkpoints em cada volta,
o gasto de uma carga por ativação com L, a recarga até três, a tentativa
sem carga, a velocidade e o placar de chegada.

Use `--case race-with-boost` ou `--case race-without-boost` para executar
um percurso com a largada como pré-requisito. A direção acompanha o
traçado exportado e os replays gravam as entradas exatas em modo compacto.

```sh
node scripts/explore-gameplay.mjs --rom /caminho/rom-do-relatorio.gba \
  --replay /caminho/qa-corrida/race-with-boost --out /caminho/replay-corrida --compact
```

### Piloto de jogabilidade no epílogo

Use a chegada `race-with-boost` da Corrida Final com o contrato, o ELF e a
ROM da mesma exportação.

```sh
npm run playtest:epilogue -- /caminho/export-campanha /caminho/qa-corrida /caminho/qa-epilogo
```

O piloto seleciona Continuar no placar (Seguir História), confirma a fala
correspondente à escolha do Conselho e a fala final, avança com A e acompanha
o passeio pelo Porto Lumen e Farol até o título. Também verifica o retorno
antecipado por B no Porto. Nos dois caminhos, inicia outro núcleo mGBA com
a SRAM gerada, seleciona o espaço automático pelo menu Carregar jogo e
confirma a campanha concluída, o controle restabelecido e a bateria intacta.

Para cobrir a outra fala do Conselho, execute seu caso `explore-routes` e
encadeie os pilotos a partir da Tempestade com
`playtest:storm -- ... --council-case explore-routes`. Use a chegada dessa
vitória como entrada do epílogo. O piloto lê do save a escolha esperada.

O `summary.json` indica a ROM compartilhada e referencia relatos compactos
do percurso e da recarga a frio. Preserve essa ROM para reproduzir falhas.
Os replays da recarga usam somente a SRAM, as entradas e a identidade da ROM
e do núcleo.

```sh
node scripts/explore-gameplay.mjs --rom /caminho/rom-do-relatorio.gba \
  --replay /caminho/qa-epilogo/routes/results-to-port --out /caminho/replay-epilogo --compact
npm run playtest:epilogue -- /caminho/rom-do-relatorio.gba \
  --replay-save /caminho/qa-epilogo/lighthouse-to-title-save
```

### Piloto da campanha completa no mGBA

Use uma exportação de produção do Exemplo GBA com a ROM, seu ELF e
`export_project.json`. Os pilotos compartilham a ROM indicada no resumo.

```sh
npm run playtest:campaign -- /caminho/export-campanha /caminho/qa-campanha
```

O piloto começa com SRAM vazia, passa pelo Novo Jogo, prólogo e Porto, e
entra em Penedos pelo mapa. Cada chegada da rota principal é produzida
pelas entradas da etapa anterior. Os cenários alternativos executam a partir
da mesma chegada. O percurso segue até o título depois do epílogo.

A execução também faz uma travessia guiada com recargas a frio para conferir
os checkpoints ao longo da campanha. Ela recria o núcleo mGBA, importa a
SRAM que o jogo gravou e usa Carregar jogo. Verifica os retornos, a
continuação dos eventos, os itens, a posição e os dados gravados conforme
o checkpoint. Use `--female` para escolher a protagonista no Novo Jogo.

O `summary.json` agrega os resultados e os logs. Reproduza os cenários
de uma fase com `explore-gameplay.mjs --replay` e as recargas do epílogo
com `explore-epilogue.mjs --replay-save`. O arquivo da abertura e o da
travessia com checkpoints guardam somente as entradas agrupadas, a SRAM
usada nos reinícios e os hashes para conferir o ponto de parada.

```sh
node scripts/playtest-exemplo-campaign-native.mjs /caminho/rom-do-relatorio.gba \
  /caminho/qa-campanha/checkpoints --replay-native
```

### Contratos, restauração e regressões de ROM

`eventExecutionContract.ts` centraliza a interpretação inicial, duração de espera
em frames (0–32767), recursos declarados e planos de entrada/restauração. Comandos
com semântica específica de cena continuam explicitamente `runtime-defined`.
O Preview executa `attach_button`/`remove_button` e condições `if_button` no
contexto do botão. O evento de cena `onRestore` existe para Topdown e Platformer;
é síncrono, expande chamadas e rejeita esperas/trocas de cena. Estados de mapa
são reaplicados antes dele. Inicialização de missão legada permanece explícita
na política de carregamento; objetos novos usam `restore-only`.

O painel de prefabs cria objetos interativos usando eventos existentes e mostra
as instâncias afetadas. Edições de instância registram `prefabOverrides`, que
prevalecem durante sincronização. Plataforma ativada move o ator por evento;
transporte automático do jogador não é uma capacidade adicionada por esse preset.

### Importar uma porta com chave entre projetos

Em **Editor → Pré-fabricados → Importar prefab**, use **Baixar modelo de porta com
chave** para obter um arquivo `.gba-prefab.json`. Você também pode exportar o
modelo de uma porta importada pela biblioteca de pré-fabricados.

Em um projeto com duas cenas de Aventura, selecione a cena de origem e o tile
da porta. Abra o arquivo, escolha a cena de destino, o sprite local da porta
e os tiles de chegada e coleta da chave. **Adicionar porta e chave** cria um
ator com evento de interação e um gatilho de coleta única. Escolha um tile
livre de chegada e use a arte do cenário para marcar o ponto de coleta.

O arquivo guarda o nome da porta, o nome da chave e a fala exibida quando
ela está trancada. Cada importação cria seu próprio item e variável de
coleta. O jogador conserva a chave ao atravessar. O destino e o sprite
pertencem ao projeto que recebe o prefab.

Em Testes e diagnóstico, a gravação de entradas captura o estado completo do
Player em uma fronteira de frame: CPU, RAM (incluindo variáveis, flags,
inventário e geradores aleatórios) e SRAM. Pode ser armada antes de abrir o
Play ou iniciada durante uma partida. A captura e as entradas ficam no
`.gba-project`; não são um formato de save do cartucho. Fechar o Player envia
o último lote e incorpora a rota ao projeto; salve o projeto para persistir
essa edição. Abrir ou fechar um projeto encerra a gravação antes da confirmação
de descarte.

A reprodução restaura essa captura antes da primeira entrada e exige a mesma
ROM e o mesmo core, identificados por SHA-256. A SRAM do replay fica isolada;
reproduzir uma rota não lê nem sobrescreve o save normal do Player.
Uma cena testada com posição ou
direção especial conserva essa configuração de build, mesmo que a gravação
comece depois de uma transição. Rotas antigas que continham apenas teclas e
metadados de seed permanecem visíveis e precisam ser gravadas novamente; esses
metadados não reconstituem uma partida. Lotes ausentes interrompem a gravação
com aviso e preservam o prefixo recebido. A prova de gameplay não certifica
áudio bit a bit, outra revisão do jogo ou execução no GBA físico.

Em Testes e diagnóstico, habilite a origem dos eventos antes de compilar. O build
escreve `event_source_map.json` com endereços nativos, IDs dos passos e hash da
ROM. Ao copiar a ROM para a raiz do projeto, preserva o mapa em
`<nome>.gba.events.json`. O Play só associa o mapa à ROM com hash correspondente. O rastro circular
nativo armazena quatro passos (80 bytes em EWRAM); `debug_set_event_trace_enabled`
permite suspender a coleta. A UI permite abrir o evento correspondente.

A fila DMA expõe fences Pending/Complete/Canceled. Buffers mutáveis de decode e
reservas de destino esperam o último upload antes de reutilizar memória. Essas
barreiras de carregamento podem aguardar vários VBlanks; a publicação de render
continua sob o protocolo existente do motor. `visibility_render_status` informa
quando transições ou efeitos concorrentes suspendem a visibilidade.

O launcher separa entradas C/C++/headers de logs e relatórios. Declare dados
binários e outros arquivos autorais em `build.inputs`, com caminhos relativos.
Dependências do compilador continuam verificadas por conteúdo. Cada build gera
`build_decisions.json`, indicando entradas alteradas, fontes recompiladas e
reutilização direta ou de variante.

Execute em `apps/desktop-electron`:

```sh
node scripts/smoke-event-replay.mjs ../../packages/GBAStudioEngine/dist/GBAStudioEnginePack /caminho/qa-replay
node scripts/smoke-map-states.mjs ../../packages/GBAStudioEngine/dist/GBAStudioEnginePack /caminho/qa-map
node scripts/smoke-visibility-graphics.mjs ../../packages/GBAStudioEngine/dist/GBAStudioEnginePack /caminho/qa-graphics
node scripts/smoke-hardware-diagnostic.mjs ../../packages/GBAStudioEngine/dist/GBAStudioEnginePack /caminho/qa-hardware
```

A CI normal executa essa seleção de ROMs ARM no mGBA, além dos testes host e do
editor. O replay compara checkpoints estáveis após cada sequência de entrada;
não certifica equivalência de cada frame de todos os comandos/runtimes. O gate
canônico completo continua obrigatório. O [roteiro físico de versão](hardware-release-validation.md)
registra a fronteira que o emulador não cobre.

## Farol · relé persistente e localização

O relé auxiliar da V2 aprovada ocupa a área livre à direita da lente do Farol.
É um ator independente de 48 × 48 pixels, com os estados avariado, instalação
e funcionando. A interação reutiliza os requisitos, a peça de inventário e a
fechadura de código da missão “O sinal perdido”. O reparo toca os efeitos
existentes e salva no slot 0; não cria outra recompensa.

`var_farol_relay` acompanha a apresentação: 0 avariado, 1 instalação e
2 funcionando. Ao entrar ou restaurar a sala, o progresso da missão determina
o estado estável. O `onRestore` mantém o watchdog da calibração. O novo jogo
reinicia o relé. A passarela foi retirada: mapa, colisão, escada, fundo aprovado,
personagens existentes e HUD permanecem preservados em suas camadas.

`scripts/farol-relay.mjs` aplica a promoção de forma idempotente. A origem,
aprovação da V2 e preparação do sprite estão em
`fixtures/asset-provenance/farol-relay-v2.json`. O atlas de três estados usa
15 cores visíveis, alpha binário e quatro objetos por frame. Na ROM, o ator
reutiliza a paleta OBJ de 8 bpp já aprovada dos NPCs; isso evita reservar outro
banco e mantém as cores dos personagens e da interface. O resultado final,
incluindo a conversão de cores, foi aprovado no Play e na ROM em 24/10/2026.

`scripts/exemplo-gba-localization-review.mjs` executa a revisão final depois
das promoções de cena: mantém inglês como idioma fonte, explicita as falas e
escolhas em inglês, português e espanhol e corrige três instruções do diário
e o nome da estrutura da aeronave no inventário.
Traduções alteradas recebem `draft-ai`; não são marcadas como aprovadas por
uma pessoa. Nomes e textos desenhados nas artes dos menus são preservados.

Execute em `apps/desktop-electron`, usando diretórios externos para os artefatos:

```sh
node scripts/build-racing-playtest.mjs /caminho/farol-export titulo
node scripts/smoke-lost-signal-mission.mjs /caminho/farol-export/build/exemplo.gba /caminho/farol-export /caminho/farol-rom --relay
node scripts/smoke-lost-signal-play.mjs /caminho/farol-play --relay
node scripts/verify-farol-relay-pixels.mjs /caminho/farol-rom
node scripts/verify-farol-relay-pixels.mjs /caminho/farol-play
```

O percurso usa entradas de controle para completar a missão, cancelar a
fechadura, errar e acertar o código, observar os três estados e revisitar o relé.
Salva antes e depois do reparo, reinicia, carrega e verifica a peça real e o
progresso; também troca e restaura os três idiomas. Diagnósticos são somente
leitura e os saves vêm do próprio jogo. O Play usa relógio de teste para
sincronizar as entradas; esse smoke não mede desempenho em tempo real.
O verificador compara o framebuffer com o fundo aprovado e com os pixels do
relé na paleta compilada, incluindo a região da escada. Play e ROM direta usam
o núcleo mGBA, mas exercitam caminhos de integração distintos. O teste em GBA
físico permanece uma verificação separada.


## Animações autoradas por eventos

`play_actor_animation <ator> <animação>` seleciona um clipe autorado. O alvo
aceita o alias reservado `Player` sem distinguir maiúsculas e minúsculas, além
do nome configurado para o jogador. A repetição pertence ao campo `loops` da
animação em Sprites; o comando não configura um terceiro parâmetro de repetição.
Nomes de atores e recursos com espaços usam aspas JSON nos comandos técnicos,
por exemplo `show_actor_gesture "Guarda do Porto" "balão de fala.png" 60`.
Os campos do inspetor preservam esses nomes ao montar o comando.

No perfil Plataforma, `set_actor_animation Player <nome>` usa a tabela completa
`player.script_animations`, preservando os nomes e quadros autorados, inclusive
clipes fora dos estados automáticos. Os relógios do clipe do Player e dos NPCs
continuam durante Wait e diálogos; menu de pausa e pausa do perfil os suspendem.
O comando avança pelo tempo enquanto o
personagem está parado; um nome ausente conserva o clipe atual. Repetir o mesmo
clipe em reprodução preserva sua fase. Movimento/comandos de ação ou dano
retomam a apresentação automática; um clipe sem loop volta a ela ao terminar.
Inicialização, troca de sala e restauração de save limpam a apresentação
transitória antes de executar os eventos de restauração. O formato do save
permanece igual. `make platformer-player-script-animation-test` cobre o
consumidor, exportação e lookup compilado, além das regressões do editor.

Top-down e Plataforma aceitam o Player como alvo de `set_actor_animation_frame`
e `set_actor_animation_speed`, incluindo o nome do ator configurado como Player.
O quadro usa índice a partir de zero e preserva a reprodução; um índice fora do
clipe atual é ignorado. A velocidade aceita1–400% e se aplica aos relógios de
animação, sem alterar a velocidade de movimento. Troca de sala/restauração
reinicia esse controle transitório no valor autorado (100% em Plataforma), sem
alterar o formato do save. `make player-animation-controls-test` exercita os
loops e relógios de produção dos dois perfis, isolamento do NPC e limites.

A direção inicial de um ator Top-down acompanha a animação escolhida no
inspetor, usando seu campo de direção ou o sufixo cardinal do nome. Player e
NPC exportam essa orientação para os eventos, além de mostrar a pose correta.
Coordenadas e direção de início explícitas nas configurações do projeto
continuam tendo prioridade para o Player. `set_actor_direction` também troca
a pose direcional de um NPC parado quando sua folha contém os slots; a
apresentação automática não substitui um clipe manual a cada quadro.
`make topdown-direction-commands-test` cobre o consumidor e a apresentação.
Definir e consultar a direção no mesmo roteiro não exige inserir uma espera:
a engine atualiza o estado lógico quando aceita o comando, e o consumidor
aplica a pose. Se a fila estiver cheia, não publica uma direção descartada.
Armazenar direção também aceita o Player pelo slot reservado, como as condições.
O comando de direção do Player atualiza a pose automática mesmo durante uma
espera da cena. Um clipe manual explicitamente escolhido conserva sua
prioridade; a direção lógica muda, e movimento/dano continuam retomando a
apresentação automática conforme o contrato do clipe.

Pedidos de animação do Player usam a mesma fila ordenada dos comandos de ator.
Top-down e Plataforma aplicam clipe, quadro e velocidade na sequência do roteiro.
No Top-down, trocar o sprite ou conjunto antes de escolher o clipe resolve a
animação na nova tabela; inverter esses comandos deixa a pose inicial do novo
sprite. Uma troca intermediária também reinicia os controles do sprite, mesmo
quando o roteiro volta à tabela anterior no mesmo lote. Pedidos de clipe
ausente preservam a animação válida atual. A fila continua com oito posições;
um pedido descartado por falta de espaço não publica o sinal escalar de animação.
O layout de save/checkpoint permanece igual. `make player-command-order-test`
executa scripts reais e os consumidores dos dois perfis, incluindo ordem
inversa, fase, quadro, velocidade e ausência de clipe.
