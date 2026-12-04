# Fluxo de agentes do GBA Studio

A CLI e o MCP local operam em projetos `.gba-project` salvos. Neste fluxo, o
agente pode encontrar cenas e sprites, apresentar uma proposta de porta com
chave, criar uma cópia para revisão e gerar a ROM pelo GBAStudioEngine.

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
| `gbs_inspect_scene` | `sceneId` e, opcionalmente, paginação e `copyId` | Atores, gatilhos, posições e eventos vinculados. |
| `gbs_plan_locked_door` | `prefab` e `placement` | Prévia sem persistência e plano vinculado à revisão. |
| `gbs_apply_locked_door` | `plan` com o conteúdo de `data` da prévia e `name` | Caminho e ID da nova cópia. |
| `gbs_build_rom` | `copyId` desta sessão e `name` para a pasta da ROM | Caminho, revisão, hash e relatórios do build. |

Use `nextOffset` até receber `null`. Os métodos novos retornam
`structuredContent` e o mesmo JSON em `content` para clientes que leem texto.
Desativar o MCP no projeto original e salvar revoga acesso também às cópias da
sessão. Após editar uma cópia no editor, a CLI aceita seu caminho para gerar
uma ROM da nova revisão. A cópia pelo agente atende projetos com assets em
`Assets` e sem pasta local `plugins`.
