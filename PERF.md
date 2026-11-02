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
