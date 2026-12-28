# Relatórios de falhas do GBA Studio

O editor envia um POST em `/v1/reports` depois de uma autorização local. O serviço aceita a versão do editor, sistema, arquitetura, etapa, código de causa e um UUID aleatório por ocorrência. Um reenvio do mesmo UUID conta uma vez. A opção **Reportar problema** inclui somente a descrição que a pessoa digita e revisa, com limite de 400 caracteres na interface. O painel mostra os últimos 100 relatos com descrição dentro do período da consulta. A data UTC vem do receptor. A consulta privada em `/admin` agrupa os últimos 30 dias. O serviço exclui registros anteriores a essa janela a cada gravação ou consulta autenticada.

As preferências de envio automático para compilação e para travamentos são independentes. O editor com receptor configurado mantém localmente até oito ocorrências de travamento e encerramento por até 30 dias. Um travamento é apresentado quando a janela volta a responder. Após fechar inesperadamente, o relatório aparece ao reabrir ou recarregar o editor. O código `SESSION_INTERRUPTED` indica que a sessão anterior deixou um registro aberto. Desligamento abrupto e encerramento forçado também podem produzir esse código. Os relatórios só incluem metadados permitidos e o código do evento.

Se o editor não conseguir atualizar o registro de sessão ao sair normalmente, tenta salvar apenas o identificador da sessão encerrada em um arquivo local separado. Esse comprovante evita um aviso incorreto na próxima abertura e é removido após a gravação da nova sessão. Se toda a pasta estiver indisponível, o encerramento pode ficar sem confirmação.

Na etapa `assetc`, `TILE_SOURCE_OUT_OF_RANGE` indica um tile fora da folha lida na conversão. `SPRITE_FRAME_MISMATCH` indica que a imagem não comporta quadros inteiros. `INVALID_IMAGE` inclui PNG inválido ou truncado e `INVALID_WAV` inclui WAV vazio, incompleto ou incompatível. Os códigos de dimensões, paleta, canais e profundidade de bits continuam específicos. O nome do arquivo e as instruções de correção aparecem somente no editor.

Nas etapas `export` e `web-export`, o editor informa o primeiro bloqueio da preparação. Os códigos `SCENE_EXCEEDS_GBA_BACKGROUND_MAP`, `INVALID_TILE_INDEX`, `PALETTE_BANK_LIMIT_EXCEEDED` e `SPRITE_VRAM_OVERFLOW` identificam, respectivamente, tamanho do mapa, referência de tile, bancos de paleta e memória estimada dos sprites. `TERRAIN_INVALID` identifica uma definição de terreno ausente ou incompatível. Os demais bloqueios de hardware usam os códigos de alinhamento, formato de cor, paleta compartilhada e quantidade de peças de metasprite da lista `exportBudgetCauses`. Nomes, valores do projeto e orientações ficam no editor. Relatórios antigos com `ASSET_BUDGET` ou `UNKNOWN` continuam válidos e não são reclassificados.

Ao atualizar o receptor, o SQLite adiciona a coluna de descrição aos registros existentes. Atualize o receptor antes de distribuir um editor que ofereça os novos tipos de relatório.

## Executar localmente

Use Python 3.9 ou superior. Configure `GBA_DIAGNOSTICS_DB` com o caminho de um arquivo SQLite em um diretório privado e `GBA_DIAGNOSTICS_ADMIN_PASSWORD` por meio do gerenciador de segredos do ambiente. Execute `python3 tools/build-diagnostics/receiver.py`. O endereço local é `127.0.0.1:8787`. Para o painel, autentique-se com o usuário `team` e a senha configurada.

Nos testes locais, inicie o Electron com `GBA_STUDIO_DIAGNOSTICS_URL=http://127.0.0.1:8787/v1/reports`. Na distribuição, defina `GBA_STUDIO_DIAGNOSTICS_URL` com a URL HTTPS do receptor durante o build do editor. Uma compilação sem destino mantém o compartilhamento indisponível.

## Operação

Para hospedar, use um servidor WSGI com a aplicação devolvida por `make_application`, SQLite em volume persistente com permissão restrita e proxy HTTPS. Exponha somente o POST em `/v1/reports`, limite o tamanho a 2 KiB, configure limite de requisições no proxy e desative logs de acesso nesse caminho em todas as camadas. Acesse `/admin` pela rede privada ou por túnel SSH. A senha da equipe existe apenas no servidor. Restrinja a retenção de backups à mesma janela de 30 dias.

Rode `python3 -m unittest discover -s tools/build-diagnostics` para validar o receptor.
