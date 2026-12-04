# Fluxo de agentes do GBA Studio

A CLI e o MCP local operam em projetos `.gba-project` salvos. Neste fluxo, o
agente pode encontrar cenas e sprites, propor cenas de Aventura e Plataforma, conectar
as cenas com uma porta com chave e gerar a ROM de uma cópia pelo GBAStudioEngine.

## Usar pela CLI

No checkout, execute `npm run build` em `apps/desktop-electron`. Os exemplos
abaixo usam `node dist/main/cli.js` para receber somente a resposta JSON em
`stdout`. O binário desktop também aceita `--cli` seguido do subcomando.
Uma falha retorna `ok: false`, `code`, `message` e código de saída 1.

Prepare um projeto salvo com duas cenas de Aventura e uma pasta de saída
existente fora da pasta do projeto. As coordenadas começam em zero e usam tiles.
A busca por assets retorna o nome que pode ser usado em `placement.spriteSheet`.

```sh
node dist/main/cli.js doctor --engine-pack "$PACK"
node dist/main/cli.js scenes --project "$PROJECT" --limit 20
node dist/main/cli.js assets --project "$PROJECT" --kind sprite --query porta
node dist/main/cli.js inspect-scene --project "$PROJECT" --scene entrada
```

Salve o pedido como `request.json` e use os IDs retornados por `scenes`.

```json
{
  "prefab": {
    "kind": "gbastudio.prefab",
    "version": 1,
    "type": "locked-door",
    "name": "Porta da oficina",
    "keyName": "Chave da oficina",
    "lockedText": "Preciso da chave."
  },
  "placement": {
    "roomID": "entrada",
    "x": 4,
    "y": 4,
    "pickupX": 2,
    "pickupY": 7,
    "destinationRoomID": "oficina",
    "arrivalX": 3,
    "arrivalY": 4
  }
}
```

```sh
node dist/main/cli.js plan-locked-door --project "$PROJECT" --request request.json > response.json
jq -e '.data' response.json > plan.json
node dist/main/cli.js apply-locked-door --project "$PROJECT" --plan plan.json \
  --output-root "$OUTPUT" --name revisao-porta
node dist/main/cli.js build-rom --project "$OUTPUT/revisao-porta/revisao-porta.gba-project" \
  --output-root "$OUTPUT" --name rom-porta --engine-pack "$PACK"
```

Mostre `data.preview` antes de aplicar. A CLI confere a revisão dos dados
salvos e o plano inteiro. Se o editor salvar outra revisão, gere outro plano.
Aplique em um nome de saída novo. Abra no editor o `projectPath` retornado
para revisar a cópia. O build retorna `romPath`, revisão, tamanho, SHA-256
e os caminhos dos relatórios disponíveis.

## Criar uma cena de Aventura

Salve o pedido em `scene.json` com um ID em minúsculas, feito de letras ASCII,
números e hífens, e um nome único no projeto. Por exemplo, use
`{"sceneId":"oficina","name":"Oficina nova"}`. O fundo regular usa 30 × 20
tiles por padrão. Os campos opcionais `width` e `height` permitem ampliar
o mapa até 64 × 64 tiles. [Formatos de fundo regular no Tonc](https://gbadev.net/tonc/regbg.html)

```sh
node dist/main/cli.js plan-adventure-scene --project "$PROJECT" --request scene.json > scene-response.json
jq -e '.data' scene-response.json > scene-plan.json
node dist/main/cli.js apply-adventure-scene --project "$PROJECT" --plan scene-plan.json \
  --output-root "$OUTPUT" --name revisao-cenas
```

A prévia mostra as dimensões, o fundo e o jogador definidos pelos padrões do
editor. A primeira cena vira a inicial. Um projeto em branco mantém a cena sem
assets de partida. No Template básico, a cena usa os recursos que o editor
atribui automaticamente. Para fazer outra edição, informe o `projectPath`
retornado como `--project` e escolha um novo nome de saída.

## Criar uma cena de Plataforma com perfil

No editor, abra **Nova cena**, escolha **Plataforma** e selecione um perfil.
As opções usam a altura visível do player em repouso como referência. São
24 px em **Percurso amplo**, 32 px em **Aventura lateral** e 40 px em
**Ação próxima**. No editor da cena, **Enquadramento da câmera** mostra o
recorte de 240 × 160 px a 1× com os tamanhos da arte da cena.

Na CLI, consulte o catálogo antes de escolher o perfil. Salve o pedido em
`platformer.json`. Por exemplo, use
`{"sceneId":"penedos","name":"Penedos","scaleProfileId":"adventure","width":48}`.
A largura e a altura do mapa seguem os mesmos limites em tiles de Aventura.

```sh
node dist/main/cli.js platformer-profiles
node dist/main/cli.js plan-platformer-scene --project "$PROJECT" --request platformer.json > platformer-response.json
jq -e '.data' platformer-response.json > platformer-plan.json
node dist/main/cli.js apply-platformer-scene --project "$PROJECT" --plan platformer-plan.json \
  --output-root "$OUTPUT" --name revisao-plataforma
```

Use `data.preview.scaleProfile` do plano como referência para a produção
do player, NPCs, objetos, tiles e fundo na escala nativa. O ID é salvo na cena.
Após aplicar, `inspect-scene` recupera a referência em `data.scaleProfile`.

## Criar outras cenas de jogo com perfil

Em Corrida, Luta, Batalha RPG, Dungeon Crawler, Shoot ’em Up e nas duas cenas
isométricas, escolha o perfil quando criar a cena. Os modelos de Luta,
Batalha RPG e Isométrico também pedem essa escolha. Os três planos de cada
tipo indicam a medida visível de um elemento de referência, como a largura
do carro na largada ou a altura do inimigo na arte de perto. Use esse valor
em pixels nativos para desenhar e compor os demais assets. O **Enquadramento
da câmera** usa a tela de 240 × 160 px a 1× para revisar a composição.

Consulte `gameplay-profiles` para ver os tipos e as medidas. Em
`gameplay.json`, escolha o tipo e o ID do perfil, por exemplo
`{"sceneId":"arena","name":"Arena nova","sceneType":"luta","scaleProfileId":"adventure"}`.
Os IDs das cenas isométricas são `isometricAdventure` e `isometricTactical`.

```sh
node dist/main/cli.js gameplay-profiles --type luta
node dist/main/cli.js plan-gameplay-scene --project "$PROJECT" --request gameplay.json > gameplay-response.json
jq -e '.data' gameplay-response.json > gameplay-plan.json
node dist/main/cli.js apply-gameplay-scene --project "$PROJECT" --plan gameplay-plan.json \
  --output-root "$OUTPUT" --name revisao-arena
```

O plano retorna `data.preview.scaleProfile`, com o elemento de referência,
o eixo de medida e a orientação de arte. Depois de aplicar, `inspect-scene`
recupera a referência da cena gravada.

## Usar pelo MCP local

Ative o MCP nos Ajustes do projeto e salve. No registro padrão gerado pelo
editor, acrescente `--agent-workflow` para inspeção e planejamento. Acrescente
`--output-root` seguido do caminho absoluto para habilitar a aplicação em
cópias. Com `--output-root` e `--engine-pack` explícitos, o servidor também
aceita builds das cópias da sessão. No Codex, inclua em `enabled_tools` os
nomes das ferramentas que deseja usar e mantenha a aprovação em `prompt`.
Configure o timeout do cliente para comportar o tempo de compilação do pack.

```sh
node dist/main/mcp.js --project "$PROJECT" --agent-workflow
node dist/main/mcp.js --project "$PROJECT" --output-root "$OUTPUT" --engine-pack "$PACK"
```

| Ferramenta | Entrada | Resultado |
| --- | --- | --- |
| `gbs_list_scenes` | `limit`, `offset`, `copyId` opcionais | IDs, tipos, dimensões e contagem de entidades. |
| `gbs_find_assets` | `query`, `kind`, `limit`, `offset`, `copyId` opcionais | IDs, nomes e tipos dos assets encontrados. |
| `gbs_inspect_scene` | `sceneId` e, opcionalmente, paginação e `copyId` | Atores, gatilhos, posições e eventos vinculados. Inclui o perfil de escala quando escolhido. |
| `gbs_plan_adventure_scene` | `sceneId`, `name` e, opcionalmente, `width`, `height` e `copyId` | Prévia da nova cena, fundo, jogador e indicação de cena inicial. |
| `gbs_apply_adventure_scene` | `plan` com o conteúdo de `data` da prévia, `name` e, opcionalmente, `copyId` | Caminho e ID da nova cópia. |
| `gbs_list_platformer_profiles` | Sem argumentos | Opções para apresentar ao autor, com altura do player e orientação de arte. |
| `gbs_plan_platformer_scene` | `sceneId`, `name`, `scaleProfileId` e, opcionalmente, `width`, `height` e `copyId` | Prévia da cena e `preview.scaleProfile` para orientar a geração de assets. |
| `gbs_apply_platformer_scene` | `plan` com o conteúdo de `data` de `gbs_plan_platformer_scene`, `name` e, opcionalmente, `copyId` | Nova cópia com o perfil gravado na cena. |
| `gbs_list_gameplay_profiles` | `sceneType` opcional | Tipos e opções de escala com a medida de cada referência. |
| `gbs_plan_gameplay_scene` | `sceneId`, `name`, `sceneType`, `scaleProfileId` e, opcionalmente, `width`, `height` e `copyId` | Prévia e orientação de arte para o tipo selecionado. |
| `gbs_apply_gameplay_scene` | `plan` com o conteúdo de `data` do plano, `name` e, opcionalmente, `copyId` | Nova cópia com a cena e seu perfil. |
| `gbs_plan_locked_door` | `prefab`, `placement` e, opcionalmente, `copyId` | Prévia sem persistência e plano vinculado à revisão. |
| `gbs_apply_locked_door` | `plan` com o conteúdo de `data` da prévia, `name` e, opcionalmente, `copyId` | Caminho e ID da nova cópia. |
| `gbs_build_rom` | `copyId` desta sessão e `name` para a pasta da ROM | Caminho, revisão, hash e relatórios do build. |

Para encadear operações na mesma sessão, use o `copyId` retornado por uma
aplicação como origem do próximo planejamento e da próxima aplicação. Cada
aplicação usa um novo nome e preserva as versões anteriores. Aponte
`gbs_build_rom` para o `copyId` da versão que deseja compilar.

Use `nextOffset` até receber `null`. Os métodos novos retornam
`structuredContent` e o mesmo JSON em `content` para clientes que leem texto.
Desativar o MCP no projeto original e salvar revoga acesso também às cópias da
sessão. Após editar uma cópia no editor, a CLI aceita seu caminho para gerar
uma ROM da nova revisão. A cópia pelo agente atende projetos com assets em
`Assets` e sem pasta local `plugins`.
