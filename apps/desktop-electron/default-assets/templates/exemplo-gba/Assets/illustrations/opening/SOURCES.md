# Abertura: encontro no cais

Arte original gerada por IA (image_gen), sob direção do mantenedor. Licença: project-owned, autorizada para distribuição neste exemplo. Nenhum pixel de jogos comerciais foi incorporado.

O usuário aprovou o quadro completo e depois a sequência de oito segundos em 16/10/2026. As três camadas nativas de 240 × 160 são preservadas em scenery.png, nara.png e mechanic.png. A recomposição das camadas reproduz exatamente o repouso aprovado.

O runtime usa uma composição estática dessas camadas (600 tiles 4bpp, 14 bancos), mais um metasprite de recomposição local (128 × 96, 8bpp, dez poses, quatro OBJs, 12 KiB residentes). Somente a pose ativa é enviada à VRAM. Isso conserva a imagem sem carregar dez backgrounds nem duas cópias de um tileset. A transparência das poses mantém todas as áreas que não mudam. Os patches de mão incluem a recomposição do fundo revelado pelo movimento.

O repouso e as camadas estáticas não sofreram nova redução ou quantização. A sequência aprovada já contém a preparação de 143 cores OBJ: cinco pares próximos foram unificados apenas nos novos pixels móveis para caber na paleta compartilhada do projeto. Nenhuma preparação adicional foi aplicada na promoção.

Os arquivos de runtime foram copiados byte a byte das versões aprovadas. Origem, hashes, ordem das poses, posição e duração estão em layers.json e nos metadados do projeto. A animação não utiliza os sprites top-down de Porto Lumen; estes permanecem inalterados.

## Tela de idioma e apresentação

O fundo **abertura-idioma-showcase.png** foi gerado para o GBA Studio com OpenAI
ImageGen. A composição reduzida a 240 × 160 usa paleta RGB555 de um banco
e tipografia bitmap do GBAStudioEngine. Os seis sprites
**startup-description-{pt,en,es}-{1,2}.png** são textos rasterizados em 4bpp
com transparência. O cursor reutiliza **book-cursor-approved-8x8.png**.
Assets deste conjunto distribuídos com o projeto sob MIT. Composição aprovada
pelo mantenedor em 2026-12-04.

SHA-256 da arte gerada original:
`8816999d8270baa4b5ae030bb08de51b906b8a1cbc567e3dfb3ec76d09abfa0d`.
Os hashes dos arquivos preparados estão nos metadados do projeto.

## Seletor de cenas de teste

O mantenedor aprovou a composição em 2026-12-04. O fundo de 240 × 160
reutiliza a base produzida com OpenAI ImageGen para a tela de idioma. A
tipografia vem do GBAStudioEngine e o cursor reutiliza
**book-cursor-approved-8x8.png**.

As 23 miniaturas derivam de capturas do próprio Exemplo GBA no mGBA.
Cada captura de 240 × 160 foi reduzida para 60 × 40 com nearest-neighbor
e paleta RGB555. O sprite 4bpp de 64 × 64 combina a miniatura, o contorno
e o tipo da cena. Os rótulos de cada página usam sprites separados.

Arquivos distribuídos sob MIT. O manifesto `scene-selector-approved.json`
registra o SHA-256 da ROM e do núcleo do emulador usados nas capturas,
os hashes de origem das miniaturas e os hashes dos arquivos preparados.
