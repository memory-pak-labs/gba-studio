# Relatórios de falhas do GBA Studio

O editor envia um POST em `/v1/reports` depois de uma autorização local. O serviço aceita a versão do editor, sistema, arquitetura, etapa, código de causa e um UUID aleatório por ocorrência. Um reenvio do mesmo UUID conta uma vez. A data UTC vem do receptor. A consulta privada em `/admin` agrupa os últimos 30 dias. O serviço exclui registros anteriores a essa janela a cada gravação ou consulta autenticada.

## Executar localmente

Use Python 3.9 ou superior. Configure `GBA_DIAGNOSTICS_DB` com o caminho de um arquivo SQLite em um diretório privado e `GBA_DIAGNOSTICS_ADMIN_PASSWORD` por meio do gerenciador de segredos do ambiente. Execute `python3 tools/build-diagnostics/receiver.py`. O endereço local é `127.0.0.1:8787`. Para o painel, autentique-se com o usuário `team` e a senha configurada.

Nos testes locais, inicie o Electron com `GBA_STUDIO_DIAGNOSTICS_URL=http://127.0.0.1:8787/v1/reports`. Na distribuição, defina `GBA_STUDIO_DIAGNOSTICS_URL` com a URL HTTPS do receptor durante o build do editor. Uma compilação sem destino mantém o compartilhamento indisponível.

## Operação

Para hospedar, use um servidor WSGI com a aplicação devolvida por `make_application`, SQLite em volume persistente com permissão restrita e proxy HTTPS. Exponha somente o POST em `/v1/reports`, limite o tamanho a 2 KiB, configure limite de requisições no proxy e desative logs de acesso nesse caminho em todas as camadas. Acesse `/admin` pela rede privada ou por túnel SSH. A senha da equipe existe apenas no servidor. Restrinja a retenção de backups à mesma janela de 30 dias.

Rode `python3 -m unittest discover -s tools/build-diagnostics` para validar o receptor.
