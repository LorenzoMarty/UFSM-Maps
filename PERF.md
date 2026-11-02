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
