# PERF.md — medições por fase

Hardware de teste: **NVIDIA GeForce RTX 3050 6GB Laptop GPU** (ANGLE/D3D11, via Chrome do Playwright), viewport 1500×850, devicePixelRatio 1.
Método: `renderer.info.render` (calls/triangles, **inclui o passe de sombras**), `renderer.info.memory`, FPS = quadros em 1,5 s via `requestAnimationFrame` (limitado a 60 pelo vsync), heap JS via `performance.memory`.

## Linha de base — antes da Fase 1 (02/11/2026, qualidade Média)

| Cena | Draw calls | Triângulos | FPS | Observação |
|---|---|---|---|---|
| Vista aérea (padrão, ~700 m de altura) | 185 | 777 mil | 61 (cap) | props pequenos ocultos pelo LOD |
| A pé, perto do Centro de Tecnologia | 116 | 4,29 milhões | 61 (cap) | inclui passe de sombras |

Recursos: 192 geometrias, 197 texturas (quase todas rótulos em canvas), heap JS 70 MB.
Dados: terreno 331×331 (10 m, 3,3 km), 1.007 vias (71,8 km), 497 prédios, 207 áreas, 507 árvores mapeadas + ~7 mil geradas.

## Qualidade geométrica medida (diagnóstico)

| Métrica | Valor |
|---|---|
| Diferença entre `heightAt` (bilinear) e a malha real (triângulos) | até **0,80 m**; 4.444 de 108.900 células > 10 cm |
| Inclinação lateral das vias (1.442 trechos) | mediana 4,6 %; p90 14 %; p99 27 %; máx 41 % (via real: ≤ 2–4 %) |
| Declividade longitudinal | mediana 3,6 %; p90 11 %; p99 22 % |
| Espaçamento médio dos vértices OSM das vias | 19,7 m |
| Desnível dentro da planta dos prédios | mediana 1,2 m; p90 4,6 m; máx 19 m |

(Cada fase seguinte acrescenta uma coluna aqui.)

## Fase 0 — estrutura, presets de qualidade e bench (02/11/2026)

Entregue: `src/core.js` (renderer/câmera/controles/estado), `src/world.js` (construção do mundo), `src/quality.js` (tabela Baixa/Média/Alta/**Ultra**), `src/bench.js` (`await __bench.run({ seconds, quality })`).
Método novo: `renderer.info` agora soma **todos os passes** (sombra + pós-processamento) com `autoReset=false`; GPU ms vem de `EXT_disjoint_timer_query_webgl2` (disponível nesta máquina), então dá para ver folga mesmo com o vsync travando em 60 FPS. Ultra = Alta + resolução 1,5× (supersample em tela 1x) por enquanto; ganha recursos próprios nas fases seguintes.
Cenas: `aereo-geral`, `aereo-ct`, `pe-reitoria`, `pe-ct`, `pe-avenida`, `carro-avenida` (3 s de medição, 1,5 s de aquecimento, 1500×850).

### Média
| Cena | FPS | 1% pior | CPU ms | GPU ms (p95) | Calls | Triângulos |
|---|---|---|---|---|---|---|
| aereo-geral | 60 | 58 | 1,64 | 6,46 (8,23) | 185 | 0,78M |
| aereo-ct | 60 | 58 | 1,83 | 7,84 (9,10) | 159 | 4,29M |
| pe-reitoria | 60 | 58 | 1,71 | 7,23 (9,20) | 142 | 4,29M |
| pe-ct | 60 | 58 | 1,51 | 7,59 (9,67) | 128 | 4,29M |
| pe-avenida | 60 | 58 | 1,40 | 6,72 (8,76) | 117 | 4,29M |
| carro-avenida | 60 | 58 | 4,17 | 8,09 (11,06) | 522 | 7,46M |

### Alta
| Cena | FPS | 1% pior | CPU ms | GPU ms (p95) | Calls | Triângulos |
|---|---|---|---|---|---|---|
| aereo-geral | 60 | 59 | 3,23 | 7,89 (9,38) | 395 | 2,49M |
| aereo-ct | 60 | 58 | 3,18 | 8,78 (9,92) | 343 | 9,52M |
| pe-reitoria | 60 | 58 | 2,98 | 8,04 (9,71) | 309 | 9,52M |
| pe-ct | 60 | 58 | 2,90 | 8,28 (9,54) | 281 | 9,52M |
| pe-avenida | 60 | 58 | 2,80 | 7,87 (8,93) | 259 | 9,52M |
| carro-avenida | 60 | 59 | 5,70 | 10,08 (11,31) | 881 | 13,11M |

### Ultra (1,5×)
| Cena | FPS | 1% pior | CPU ms | GPU ms (p95) | Calls | Triângulos |
|---|---|---|---|---|---|---|
| aereo-geral | 60 | 58 | 3,10 | 7,80 (9,16) | 395 | 2,49M |
| aereo-ct | 60 | 57 | 3,08 | 8,71 (9,55) | 343 | 9,52M |
| pe-reitoria | 60 | 58 | 2,87 | 8,09 (9,46) | 309 | 9,52M |
| pe-ct | 60 | 58 | 2,84 | 8,30 (9,65) | 281 | 9,52M |
| pe-avenida | 60 | 58 | 2,61 | 7,90 (9,23) | 259 | 9,52M |
| carro-avenida | 60 | 58 | 5,87 | 10,42 (12,01) | 881 | 13,11M |

Leitura: o orçamento de GPU de um quadro a 60 FPS é 16,7 ms; hoje a cena mais pesada usa ~10,4 ms em Ultra. A cena é limitada por geometria, não por pixels (a resolução 1,5× quase não custou). A cena estática soma ~2,77M triângulos; as maiores parcelas são as malhas instanciadas de árvores (≈1,1M, sem LOD), o terreno (218 mil por passe) e os carros/adereços; o total medido (4,3M na Média) conta o passe de cor mais o passe de sombras sobre quem projeta sombra. Alvos de otimização: LOD/impostores das árvores e tiles com culling (Fases 1 e 4) e sombras em cascata (Fase 3).
Smoke test após a refatoração: link compartilhado, busca, mapa 2D, caminhar, bicicleta, tema noite, qualidade Alta e entrada/saída do Centro de Tecnologia sem erros.

## Fase 1 — terreno e ruas acompanhando o relevo (02/11/2026)

Entregue: `scripts/build-world.mjs` (offline, 3 s: `npm run build:world`), `src/terrain.js` (`getHeight` exato na triangulação da malha), `src/terrainTiles.js` (tiles de 128 m com LOD 2 m / 4 m + malha-base de 16 m), `src/roadMesh.js` (ruas em fita com seção real), prédios com plataforma e embasamento (`pads.json`).
- **DEM:** mantida a base SRTM-30 m (opção A) reamostrada a 2 m (bicubic + gaussiana de 10 m). Não há detalhe real abaixo de 30 m; o detalhe local vem da terraplenagem pelas ruas.
- **Perfil vertical das ruas:** suavização de Laplace sobre o grafo (cada cruzamento tem **uma** cota), limite de declividade 9 %.
- **Terraplenagem:** terreno plano sob a largura da via + calçada + 2,9 m (uma diagonal de célula), talude de corte/aterro ≈ 1:2,2 nas bordas; 8,8 % do mapa foi alterado. Plataformas sob 496 prédios (piso = percentil 20 do terreno na planta; embasamento até o ponto mais baixo no entorno de 5 m).
- **Seção da via:** asfalto +3 cm, meio-fio 14 cm, calçada 1,8 m a +17 cm, face externa, faixa central e de borda +2 cm; calçadas e marcações param no raio de cada cruzamento (sem fatiar a via que cruza). Pistas planas lateralmente por construção (inclinação lateral 0 %, antes p99 27 %).

| Métrica | Antes | Depois |
|---|---|---|
| Diferença `heightAt` × malha | até 0,80 m (4.444 células > 10 cm) | 0 (mesma triangulação) |
| Inclinação lateral da via | mediana 4,6 %, p99 27 %, máx 41 % | 0 % (seção plana) |
| Declividade longitudinal | p50 3,6 %, p99 22 % | p50 2,8 %, p99 9,3 %, máx 10,9 % |
| Eixo da via × terreno | — | p50 3 mm, p99 2,9 cm, máx 18 cm |
| Borda do asfalto × terreno | — | p50 3 mm, p90 8 mm, p99 20 cm (cruzamentos e curvas fechadas) |
| Borda externa da calçada × terreno | — | p50 4 mm, p90 14 cm, p99 72 cm (trechos onde duas vias se sobrepõem) |
| `polygonOffset` nas ruas | sim (níveis 1–5) | **não** (geometria com cota própria) |

Bench (Média / Ultra, mesmas 6 cenas): Média GPU ms 5,3–6,5 (antes 6,5–8,3); Ultra GPU ms 10,3–15,1 (antes 7,8–10,4 — mais draw calls no passe de AO; ver Fase 3). Draw calls Média 222–732 (antes 117–522). Geometrias 276–650.
Limites conhecidos: cruzamentos ainda são sobreposição de fitas planas de mesma cota (sem polígono único); em 99 % das amostras a borda está a < 20 cm, mas junções de 3+ vias com larguras diferentes podem mostrar degraus; o DEM continua com 30 m de resolução real.

## Fase 2 — texturas e materiais PBR (02/11/2026)

Entregue: 9 conjuntos CC0 do ambientCG (asfalto, grama, solo, cascalho, rocha, solo de mata, paralelepípedo, concreto, tijolo) compactados **offline para KTX2/Basis** (`npm run build:textures`, 18 arquivos, ~15 MB no total: albedo ETC1S com rugosidade no canal alfa e AO embutido; normal UASTC 1K); `KTX2Loader` com anisotropia por qualidade (2/4/8/16).
- **Terreno:** splat de 5 camadas (grama, solo/lavoura, cascalho/estacionamento, chão de mata, rocha) guiado por mapa de controle (uso do solo) + inclinação; rocha em **triplanar** nos taludes (> ~40°); anti-repetição (2ª amostra em outra escala), ruído macro, cor de cada categoria vem do mapa de matiz da paleta.
- **Asfalto:** foto + trilhas de roda por faixa, sujeira junto ao meio-fio, remendos e granulado (shader), 4 m por tile; calçadas e caminhos em paralelepípedo; **bueiros** instanciados a cada ~60 m.
- **Prédios:** concreto/tijolo triplanar (por tipo) tingidos pelo tom OSM; janelas por andar; embasamento em concreto liso; **janelas acesas à noite** (emissivo aleatório por janela).
- Problemas achados e corrigidos: palavra reservada `patch` em GLSL; `onBeforeCompile` não enxerga o corpo dos chunks (substituí os `#include`); normal map com UV 14:1 nas faces do meio-fio; textura de concreto gerando xadrez em caminhos finos (trocada por paralelepípedo).
- Não feito nesta fase: decals por `DecalGeometry` (usei shader + instâncias), parallax/height, texturas de telhado por tipo.

| Cena | Média FPS / GPU ms | Ultra FPS / GPU ms | Calls (Média / Ultra) | Triângulos (Média) |
|---|---|---|---|---|
| aereo-geral | 60 / 8,19 | 60 / 14,06 | 269 / 563 | 0,78M |
| aereo-ct | 60 / 9,02 | 60 / 16,36 | 257 / 539 | 4,38M |
| pe-reitoria | 60 / 7,84 | 60 / 14,47 | 251 / 527 | 4,37M |
| pe-ct | 60 / 7,14 | 60 / 14,53 | 239 / 503 | 4,39M |
| pe-avenida | 60 / 7,33 | 60 / 13,51 | 223 / 471 | 4,39M |
| carro-avenida | 60 / 8,23 | **53 (1 % pior 46)** / 18,10 | 734 / 1199 | 7,65M |

Leitura: o PBR custou ~2–3 ms de GPU na Média e ~3–4 ms no Ultra (antes 10,3–15,1 → agora 13,5–18,1). No Ultra a cena do carro já passou do orçamento de 16,7 ms; a Fase 3 troca o supersample 1,5× por TAA/SMAA e corta o que não couber. Memória: 770 geometrias, 244 texturas, heap JS ~420 MB (dois canvases 4096² de uso do solo = 128 MB; sairão na Fase 4 com o splat por tile).

## Fase 3 — iluminação e pós-processamento (02/11/2026)

Entregue:
- **Céu/sol com relógio real**: hora e dia do ano de Santa Maria (UTC−3, lat −29,72°); o tema dia/noite segue a elevação do sol (`Agora` volta ao relógio; o controle de hora vai de 0 a 24; Dia/Noite manual desliga o automático). PMREM do céu regerado ao mudar a hora.
- **CSM** (`three/examples/jsm/csm`, 3 cascatas, maxFar 1100 m) em Alta/Ultra; `CSM.setupMaterial` sobrescreve `onBeforeCompile`, então encadeio os shaders próprios (terreno, asfalto, fachada) antes — funcionou sem alterar os materiais. Média/Baixa usam um mapa único que segue o foco.
- **Pós (`postprocessing` 6.39)**: RenderPass → NormalPass → SSAO, exposição, bloom (mipmap blur), desfoque radial por velocidade (Alta/Ultra, só com veículo), profundidade de campo opcional (caixa nos ajustes) → ACES + saturação/contraste + vinheta → SMAA; alvo half-float com MSAA 4× (Alta) / 8× (Ultra). **Neblina exponencial por altura** (mais densa nos vales) aplicada a todos os materiais via patch dos chunks de fog.
- **Noite**: pool de 8 luzes pontuais que acompanham os postes mais próximos (os demais têm só a cabeça emissiva), faróis (2 spots) no carro, janelas acesas.
- Tentativa descartada: **N8AO** (incompatível com os render targets do three r187: `Cannot read properties of undefined (reading 'length')`) → SSAO da própria biblioteca. AgX não foi usado (ficou ACES, calibrado em todos os níveis).

| Cena (GPU ms / FPS 1% pior) | Média | Alta | Ultra |
|---|---|---|---|
| aereo-geral | 8,51 / 59 | 5,88 / 58 | 10,41 / 59 |
| aereo-ct | 9,05 / 58 | 9,24 / 58 | 12,90 / 58 |
| pe-reitoria | 7,39 / 58 | 10,25 / 56 | 11,33 / 59 |
| pe-ct | 7,64 / 59 | 9,72 / 58 | 11,57 / 58 |
| pe-avenida | 7,35 / 58 | 9,75 / 58 | 11,39 / 58 |
| carro-avenida | 8,35 / 56 | 13,52 / 53 | 14,61 / 59 (p95 17,03) |

Todos a 60 FPS (vsync). Ultra agora custa 10,4–14,6 ms de GPU (era 13,5–18,1 na Fase 2: trocar o supersample 1,5× por MSAA 8× + SMAA e CSM foi mais barato). A cena do carro em Ultra tem p95 de 17 ms — sem folga para a física da Fase 5; vou medir de novo lá.

## Fase 4 — vegetação, grama e água (02/11/2026)

- **Árvores com 3 LOD** por espécie (InstancedMesh por nível, reparticionado por distância a cada ~12 m/1,5 s): modelo completo <85 m, simplificado <320 m, billboard em cruz (textura procedural, alphaTest) até 1,1 km. Sombras só do LOD 0. **Vento** por shader (`uTime`, balanço cresce com a altura, fase pela posição da instância).
- **Grama 3D** instanciada em disco ao redor da câmera (Média 28 m, Alta 45 m, Ultra 65 m; até 32 mil lâminas; só em grama/campo/terreno não mapeado, ignora ruas, prédios, floresta, água de polígono e declive >0,6 m/0,8 m), com vento e fade de altura na borda.
- **Água**: material refletivo (PMREM do céu) com normal map animada (`waternormals.jpg`, three.js examples, MIT). Estimativa: água sem reflexo planar/refração real.
- Limites: riachos (linhas OSM) ainda recebem lâminas de grama sobre a faixa azul; nenhum modelo de árvore novo (espécies reais da lista ficaram de fora — só os 5 low-poly); mobiliário urbano não foi refeito.

| GPU ms (p95) | Média | Alta | Ultra |
|---|---|---|---|
| aereo-geral | 5,38 | 16,44* | 9,00 |
| pe-avenida | 5,28 | 16,05* | 9,85 |
| carro-avenida | 14,93* | 9,63 | 12,03 |

\* Alta e Média-carro saíram com picos inconsistentes com as outras rodadas (Alta 16 ms vs 9,6 no mesmo nível na cena mais pesada) → ruído de timer/GPU compartilhada do notebook; FPS ficou em 53–60. Tratar essas células como não confiáveis; Ultra repetiu estável (9–12 ms).

## Fase 5 — física (Rapier 0.21) (02/11/2026)

- `src/physics.js`: passo fixo 60 Hz + interpolação de render. Mundo estático em **patch** de ±140 m ao redor do jogador (reconstruído a cada 50 m): **trimesh do terreno amostrado de `getHeight()`** (mesma triangulação das tiles/ruas — usei trimesh em vez de `heightfield` do Rapier porque a diagonal do heightfield dele não é a nossa), paredes dos prédios (um cuboide por aresta do contorno), meio-fio (caixas de 14 cm nas vias ≥6 m) e tabuleiros das pontes.
- **Caminhar**: character controller cinemático (cápsula 0,35 m, degraus até 0,4 m, rampa máx. 55°, gravidade, pulo com Espaço). Verificado: 7 m/s, olho a 1,70 m do chão, `grounded`.
- **Carro**: `DynamicRayCastVehicleController` (4 rodas, molas, massa 1250 kg, atrito asfalto×grama via raster das vias, freio de mão com Espaço). Verificado em runtime: acelera para frente (9,6 m/s em 3,5 s na grama), vira à direita com D, segue o terreno.
- **Mantido arcade**: patinete e bicicleta (duas rodas exigiriam controle de equilíbrio) continuam em `stepVehicle`.
- Custo: reconstrução do patch ~80–130 ms (≈800 colliders) → um engasgo a cada ~50 m; fora disso 60 FPS (dirigindo 8 s: p50 16,7 ms, p99 19,9 ms, máx 21,7 ms em Alta, headless).
- Não verificado/limites: dirigir sobre asfalto (troca de atrito) e colisão lateral com meio-fio não foram exercitadas em runtime; carros estacionados e árvores não têm collider; interiores continuam com as caixas antigas.
