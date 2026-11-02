# UFSM Maps 3D: o que falta para chegar à fidelidade do Google Maps

Análise feita em 01/11/2026 comparando o projeto em `localhost:5173` (vista aérea e primeira pessoa) com o Google Maps da UFSM (satélite, mapa e Street View da Av. Roraima).

---

## 1. Onde o projeto está hoje

**Stack:** Vite + Three.js (OrbitControls, PointerLockControls, BufferGeometryUtils), dados do OSM gerados por `scripts/fetch-osm.mjs`, terreno em `terrain.json`, grafo de navegação em `nav.js`, ajustes manuais em `overrides.json`.

**O que já funciona bem (manter):**
- Geometria real do OSM, em metros, com origem na Reitoria.
- Terreno com relevo real (grade de 10 m, 331×331, ~3,3 km de lado) e pontes com tabuleiro próprio.
- Ruas com largura por tipo, faixa central, calçadas separadas e nomes repetidos ao longo da via.
- Busca, painel do prédio, traçado de rota a pé com distância/tempo.
- Modo primeira pessoa com colisão, entrada em prédios e interiores mapeados à mão.
- Créditos do OSM visíveis.

**Números dos dados (`campus.json`):**

| Item | Quantidade | Observação |
|---|---|---|
| Prédios | 496 | só 148 têm nome |
| Prédios **sem altura nem nº de andares** | **433 (87%)** | altura é chutada por tipo/área |
| Prédios com `building:levels` | 61 | |
| Prédios com `height` | 2 | |
| Prédios com `type = yes` | 428 | sem classificação de uso |
| Vias | 1004 | |
| Áreas | 205 | 101 grama, 51 estacionamento, 21 mata, 18 quadra, 14 água |
| Árvores avulsas | 507 | + grade dentro das matas |

**Diagnóstico em uma frase:** a *planta* está correta (é o OSM), mas o *volume* e a *aparência* não. O Google mostra fotos/fotogrametria; o projeto mostra caixas cinza-azuladas sobre fundo escuro com árvores em cone.

---

## 2. Diferenças observadas lado a lado

| Aspecto | Google Maps | Projeto atual |
|---|---|---|
| Iluminação/clima | dia, céu, sol, sombras projetadas | tema noturno azul-marinho, sem sombras, sem céu |
| Prédios | fachadas reais (concreto, faixas de janelas amarelas/azuis, brises), telhados de fibrocimento e laje | caixas lisas da mesma cor, sem janelas nem telhado |
| Alturas | reais | 87% estimadas (ex.: Reitoria só ficou certa por ajuste manual de 34 m) |
| Vegetação | dossel irregular e denso (eucaliptos, pinheiros, Bosque UFSM), gramados claros, lavouras experimentais | cones verdes iguais, espaçados em grade; lavouras não aparecem |
| Solo | ortofoto: terra, grama, asfalto, pista de atletismo, campos | cor chapada por categoria |
| Marcos | Planetário (cúpula), Centro de Convenções, Reitoria, CEFD, letreiro "UFSM" no gramado | todos viram caixas genéricas (o Planetário vira um círculo) |
| Detalhes de rua | postes, guarda-corpo branco no viaduto da Av. Roraima, canteiros gramados, sinalização | só faixas de pista |
| Estacionamentos | asfalto com vagas pintadas | contorno desenhado como se fosse rua |
| POIs | ícones por categoria (RU, HUSM, Planetário, paradas de ônibus) | rótulos de texto só em parte dos prédios |

**Bugs pequenos vistos:**
- Painel do prédio cola dois textos: `Altura: 34 m (ajuste manual)Rota: 299 m` (falta quebra de linha ou separador).
- No modo primeira pessoa aparece uma linha vertical fina atravessando a tela (perto de x≈460 px). Verificar se é borda de painel, poste sem largura ou artefato de geometria.

---

## 3. Decisão principal: qual caminho de fidelidade

Antes das tarefas, é preciso escolher o caminho, porque ele muda tudo.

### Caminho A: usar os Photorealistic 3D Tiles do Google
- É a única forma de ficar *idêntico* ao Google, porque é o mesmo dado.
- Integração em Three.js com a lib `3d-tiles-renderer` (NASA-AMMOS) consumindo a Map Tiles API.
- **Contras:** precisa de chave de API e cobrança por uso; os termos exigem atribuição do Google e proíbem baixar, guardar ou extrair a malha/texturas (não dá para "copiar" para o seu projeto nem usar offline); colisão, rotas e interiores continuariam vindo do seu OSM, então você teria que alinhar as duas fontes.
- **Verificar primeiro** se Santa Maria tem cobertura fotorrealista (nem toda cidade média tem; se não tiver, este caminho morre).

### Caminho B: procedural + modelagem própria (o caminho atual, melhorado)
- Você é dono de tudo, roda offline, funciona com colisão e interiores.
- Não fica "foto", mas pode chegar a um visual próximo ao modo 3D do Google/Apple Maps com estilo realista.
- **Atenção:** não use imagens do Google (satélite, Street View, prints) como textura ou para extrair dados; isso viola os termos. Use o Google só como *referência visual* para conferir, e fontes abertas para os dados.

**Recomendação:** seguir o **Caminho B** como base e, se a cobertura existir e o orçamento permitir, oferecer o A como uma camada opcional "Fotorrealista" na vista aérea. O resto deste documento descreve o Caminho B.

---

## 4. Plano de trabalho (Caminho B)

Prioridade: **P0** = maior ganho de fidelidade por esforço, **P2** = acabamento.

### Fase 1: Dados corretos (P0)

O visual não fica fiel se os volumes estiverem errados.

1. **Alturas e andares dos 433 prédios sem dado**
   - Levantar o nº de andares de cada prédio (visita, fotos próprias, plantas da UFSM/Pró-Reitoria de Infraestrutura) e registrar em `overrides.json` ou, melhor, direto no OSM com `building:levels` (beneficia todo mundo e o `fetch-osm` já lê).
   - Conferir as alturas pelas sombras na imagem de satélite (comprimento da sombra × ângulo do sol) só como checagem.
   - Mostrar no painel a origem da altura (o código já guarda isso) e criar uma lista "prédios a revisar".
2. **Forma de telhado e partes do prédio**
   - Ler `roof:shape`, `roof:height`, `building:part`, `min_height` e multipolígonos com pátio interno no `fetch-osm.mjs`.
   - Mapear no OSM os prédios com blocos de alturas diferentes (ex.: torre da Reitoria × base).
3. **Uso de cada prédio**
   - Reclassificar os 428 `building=yes` (ensino, laboratório, administrativo, moradia/CEU, hospital, ginásio, estufa). Isso alimenta cor, material, ícone e busca.
   - Completar nomes e números ("Prédio 7", "Bloco 60") que faltam nos 348 sem nome, usando a lista oficial da UFSM.
4. **Prédios que faltam ou sobram**
   - Comparar os contornos do OSM com a imagem de satélite (só olhando) e com bases abertas de footprints (Microsoft Building Footprints, Google Open Buildings) para achar prédios ausentes. Corrigir no OSM.
5. **Uso do solo que falta**
   - Adicionar `landuse=farmland`/`meadow` para as lavouras experimentais, `leisure=track` para a pista do CEFD, `amenity=parking` com `parking_space` se quiser vagas, e o letreiro "UFSM" no gramado.
   - Contornos de mata mais fiéis (Bosque UFSM, Jardim Botânico), separando eucaliptal, pinus e mata nativa (`leaf_type`, `genus`).
6. **Terreno**
   - Confirmar a fonte do `terrain.json` e se ela está alinhada com o OSM (vias não podem "flutuar" nem afundar). Se houver modelo melhor (levantamento da prefeitura, ANADEM), trocar.

### Fase 2: Iluminação e atmosfera (P0)

O que mais muda a sensação de "real" com pouco código.

1. Trocar o tema noturno por **dia** como padrão (deixar o noturno como opção).
2. `Sky` do Three.js (`three/examples/jsm/objects/Sky.js`) com sol na posição real de Santa Maria (latitude −29,72°) e hora ajustável.
3. `DirectionalLight` como sol com **sombras** (`renderer.shadowMap.enabled`, `PCFSoftShadowMap`); para área grande, usar **Cascaded Shadow Maps** (`three/examples/jsm/csm/CSM.js`).
4. `HemisphereLight` com céu azul e chão esverdeado para preencher.
5. `renderer.toneMapping = ACESFilmicToneMapping`, `outputColorSpace = SRGBColorSpace`.
6. Névoa atmosférica azulada e suave (`Fog` com distância maior) para dar profundidade.
7. Pós-processamento (`EffectComposer`): **SSAO/GTAO** para as quinas e o encontro prédio-chão, leve bloom no céu, e SMAA/FXAA.

### Fase 3: Materiais e prédios (P0/P1)

1. **Fachadas com janelas**
   - Gerar UV por fachada (u = metros ao longo da parede, v = altura) e usar textura repetível de "andar com janelas" escolhida pelo uso do prédio.
   - Fazer 4–6 kits de fachada que lembrem a arquitetura do campus: concreto aparente com faixa de janelas (estilo do Centro de Tecnologia, com as faixas amarelas), tijolinho, brises verticais (Reitoria), pré-moldado, galpão metálico, estufa de vidro.
   - Alternativa sem textura: shader que desenha as janelas pelo andar (`floor(y / 3.2)`) e por módulo horizontal.
2. **Telhados**
   - Extrudar telhados de duas águas/quatro águas a partir do `roof:shape`; textura de fibrocimento cinza, laje com manchas, telha cerâmica.
   - Equipamentos no topo (caixas d'água, ar-condicionado) como instâncias aleatórias nas lajes, para quebrar a lisura vista de cima.
3. **Marcos modelados à mão** (glTF + Draco, substituindo a caixa do OSM via `overrides`):
   - Reitoria (torre com brises), Planetário (cúpula), Centro de Convenções, Arco/portal de entrada, Restaurante Universitário, HUSM, ginásios do CEFD, letreiro "UFSM".
   - Modelar em Blender a partir de fotos próprias e medidas; manter baixa contagem de polígonos.
4. **Rodapé/base**: pequena faixa de calçada ou meio-fio em volta de cada prédio para não parecer "colado" no terreno.

### Fase 4: Solo e vegetação (P0/P1)

1. **Textura do solo**
   - Substituir as cores chapadas por materiais com textura repetível e variação: grama (duas tonalidades + ruído), terra, asfalto, concreto de calçada, saibro, pista de atletismo vermelha, quadras com linhas.
   - Opcional: ortofoto aberta como camada base. Usar só fontes com licença que permita (ex.: ortofotos públicas da prefeitura/estado, se existirem; Sentinel-2 é aberto mas tem 10 m, serve só para cor geral). **Não usar** satélite do Google, Bing ou Esri baixado.
2. **Lavouras experimentais** com textura de linhas de plantio em cores diferentes por talhão (é marcante no satélite).
3. **Árvores**
   - Trocar os cones por 4–6 modelos low-poly instanciados: eucalipto (alto e fino), pinus, ipê, árvore de copa larga, arbusto, palmeira.
   - Variar escala, rotação e tom de cada instância.
   - Dentro das matas, distribuir por *Poisson disk* em vez de grade, com densidade maior (o Bosque UFSM é um dossel fechado).
   - Para distância, usar *impostors*/billboards ou um "tapete de copa" (malha ondulada verde-escura) e só instanciar árvores perto da câmera.
   - Árvores enfileiradas ao longo das avenidas (canteiros da Av. Roraima).
4. **Água**: material com reflexo leve (`Water` do Three.js ou plano com normal map) para os açudes.

### Fase 5: Vias e mobiliário urbano (P1)

1. Asfalto com textura e desgaste; calçadas em concreto claro; meio-fio com altura.
2. Marcações: faixa amarela central (já existe), faixas brancas de borda, faixas de pedestre nas travessias, setas, lombadas.
3. **Estacionamentos**: preencher a área com asfalto e pintar vagas, em vez de desenhar o contorno como rua.
4. Viaduto da Av. Roraima com o guarda-corpo branco e canteiro gramado (bem visível no Street View).
5. Postes de luz ao longo das vias principais (instâncias a cada ~30 m), paradas de ônibus (Paradão), placas, lixeiras, bancos.
6. Carros estacionados e alguns pedestres como instâncias estáticas (opcional, mas aumenta muito a sensação de lugar real).

### Fase 6: Interface no estilo Google Maps (P1)

1. **Camadas**: botão para alternar *Mapa 2D* (visão de cima, estilo cartográfico claro), *3D realista* e *3D fotorrealista* (se usar o Caminho A).
2. **Controles**: bússola que volta para o norte, botões +/−, barra de escala, botão "minha localização" (GPS no celular), inclinação/rotação com dois dedos.
3. **POIs com ícones** por categoria (alimentação, saúde, ensino, esporte, transporte, administração), com prioridade de rótulo e colisão entre rótulos (esconder os que se sobrepõem), como o Google faz.
4. **Busca**: sugestões enquanto digita, busca por apelido ("RU", "CT", "Prédio 7"), categorias ("banheiro", "parada de ônibus").
5. **Rotas**: instruções passo a passo ("vire à direita na Sul 35"), opção a pé/bicicleta/carro, rota acessível.
6. **Painel do prédio**: foto própria, horário, setores e salas, botão de compartilhar link. Corrigir o texto colado da altura/rota.
7. **Minimapa** no modo primeira pessoa (como o canto do Street View) e um "bonequinho" para soltar a câmera em qualquer ponto.
8. Tema claro como padrão, com o escuro como opção.

### Fase 7: Desempenho (P1, junto com as fases 3–5)

Mais detalhe pesa; sem isto o app trava no celular.

1. Mesclar geometria por material (`mergeGeometries`) e usar `InstancedMesh` para árvores, postes, carros e equipamentos de telhado.
2. **LOD**: prédios simples ao longe, com janelas e telhado detalhado de perto; árvores 3D só no raio próximo.
3. Dividir o campus em **blocos/tiles** carregados por proximidade.
4. Texturas em **KTX2/Basis**, modelos com **Draco/Meshopt**.
5. Limitar `devicePixelRatio` em celular e ter um seletor de qualidade (baixa/média/alta), desligando sombras e SSAO no modo baixo.
6. Meta: 60 fps em notebook comum e 30 fps em celular intermediário.

### Fase 8: Como medir a fidelidade (P1)

Para saber se chegou "na qualidade do Google", definir critérios objetivos:

1. **Pontos de comparação fixos**: escolher 10–15 posições de câmera (ex.: entrada pela Av. Roraima, frente da Reitoria, Planetário, RU, CT, HUSM, CEFD) e tirar prints do projeto sempre do mesmo ângulo para comparar com o Google lado a lado a cada versão.
2. **Checklist por prédio**: contorno ok, altura ok (±1 andar), telhado ok, material ok, nome ok.
3. **Métricas**: % de prédios com altura levantada (meta: 100%), % com nome (meta: todos os de uso público), % de área com uso do solo classificado.
4. Pedir para colegas que conhecem o campus avaliarem se reconhecem cada lugar.

---

## 5. Ordem sugerida de execução

| Ordem | Entrega | Por quê |
|---|---|---|
| 1 | Tema diurno + céu + sol com sombras + tone mapping (Fase 2) | maior salto visual com menos esforço |
| 2 | Alturas e andares levantados + tipos dos prédios (Fase 1, itens 1 e 3) | sem isso as sombras e volumes ficam errados |
| 3 | Fachadas com janelas e telhados (Fase 3, itens 1–2) | os prédios deixam de ser caixas |
| 4 | Árvores novas + texturas de solo + lavouras (Fase 4) | o campus é muito verde; é o que mais destoa do satélite |
| 5 | Marcos em glTF (Fase 3, item 3) | lugares que todo mundo reconhece |
| 6 | Estacionamentos, marcações, postes, viaduto (Fase 5) | acabamento em primeira pessoa |
| 7 | UI estilo Google: camadas, ícones, bússola, rotas com instruções (Fase 6) | experiência de uso |
| 8 | Otimização e seletor de qualidade (Fase 7) | em paralelo a partir do passo 3 |
| 9 | (Opcional) camada Photorealistic 3D Tiles (Caminho A) | se houver cobertura e orçamento |

---

## 6. Cuidados com licença

- **OSM (ODbL):** manter a atribuição (já existe). Se você melhorar os dados (alturas, nomes), o ideal é devolver ao OSM.
- **Google:** usar apenas como referência visual. Não copiar imagens de satélite, Street View, fotos, POIs, avaliações ou malhas 3D para dentro do projeto. Se usar a Map Tiles API, seguir os termos (atribuição, sem cache fora do permitido, sem extrair).
- **Texturas e modelos:** usar fontes livres (Poly Haven, ambientCG, CC0) ou fotos tiradas por você no campus.
- **Fotos de pessoas/placas** tiradas por você: evitar rostos e placas de carro legíveis nas texturas.

---

## 7. Status da execução (02/11/2026)

**Feito (Caminho B):**
- Fase 2 (parcial): tema diurno padrão com `Sky` e sol na posição real de Santa Maria (hora ajustável 6h–19h), sombras do sol que seguem a câmera (não é CSM), ACES, névoa azulada, tema noturno como opção. Faltou: SSAO/GTAO, bloom, SMAA.
- Fase 3 (parcial): fachadas com janelas por andar (shader, 3 estilos), lajes de concreto, equipamentos nas lajes, cúpula do Planetário. Faltou: telhados inclinados (`roof:shape`), kits de fachada por uso, marcos em glTF.
- Fase 4 (parcial): 5 modelos de árvore (eucalipto, copa larga, pinus, palmeira), mata por Poisson disk, árvores nas avenidas, ruído de cor no gramado, lavouras em linhas, pista de atletismo, estacionamento em asfalto. Faltou: texturas reais de solo, ortofoto, água com reflexo, vagas pintadas.
- Fase 5 (parcial): postes nas avenidas, faixas de pedestre (48 travessias do OSM), vias com iluminação/sombra. Faltou: setas, lombadas, bancos, paradas de ônibus, carros e pessoas.
- Fase 6 (parcial): seletor de qualidade, botão Dia/Noite, hora do dia, bússola. Corrigido o texto colado no painel. Faltou: camadas 2D, POIs com ícones, rotas passo a passo, minimapa.
- Fase 7 (parcial): tudo em instâncias ou malhas fundidas; sombras de árvores só na qualidade Alta.

**Pendente por depender de você ou de decisão:**
- Fase 1: andares reais dos prédios (`heights.csv`), uso de cada prédio, nomes e números que faltam. Isso exige levantamento em campo ou dados da Pró-Reitoria.
- Caminho A (Photorealistic 3D Tiles): exige chave de API paga; não iniciado.
- Marcos modelados à mão: exigem modelagem em Blender e fotos suas.

### Atualização (02/11/2026, visual)
Feito: telhados inclinados (`roof:shape`: 32 prédios), vagas pintadas e carros nos estacionamentos (~600 vagas), paradas de ônibus (35) e bancos (114) do OSM, pessoas estáticas nas calçadas, faixas brancas de borda nas vias, ícones (emoji) nos rótulos por tipo de prédio, rótulos de rua sem sobreposição, AO + bloom na qualidade Alta, correção do ruído nas janelas.
Ainda falta: setas e lombadas, água com reflexo, textura real de solo/ortofoto, mapa 2D, rotas passo a passo, minimapa, marcos em glTF, SMAA.

### Atualização (02/11/2026, lote final do que dependia só de código)
Feito: setas de sentido, lombadas (45 do OSM), água com reflexo (mapa de ambiente gerado do céu), telhados redondos e cúpulas, mapa 2D, rotas passo a passo, minimapa em primeira pessoa, busca por categoria (parada, banheiro, estacionamento, banco), link para compartilhar (`#b=<id>` / `#s=<nome>`), props pequenas só de perto (LOD), qualidade Baixa por padrão em celular.
Não feito: separar mata nativa/eucalipto/pinus (o OSM não tem `leaf_type` aqui: 0 áreas), carregamento por blocos e texturas comprimidas (sem textura externa para comprimir), sombras em cascata (CSM não combina com os shaders de fachada), SMAA (a qualidade Alta já usa MSAA 4x), controles de toque para andar (celular).

### Atualização (02/11/2026, veículos e toque)
Feito: patinete, bicicleta e carro dirigíveis (teclas 1–4, botões no painel, V alterna), câmera de perseguição, colisão com prédios, inclinação nas curvas, altura seguindo o terreno e as pontes; carros estacionados agora com modelos reais; controles de toque (joystick, correr, E, veículo). Modelos e licenças em “Créditos” na tela:
- Carro: Khronos “Car Concept” (CC BY 4.0, 213 mil triângulos, 11,5 MB, carregado só ao escolher o carro).
- Bicicleta: “Bicycle”, Poly by Google (CC BY 3.0). Patinete: “Scooter”, jeremy (CC BY 3.0).
- Carros estacionados: Quaternius (CC0) e Kay Lousberg (CC0).
Não usados: “Carbon Frame Bike” (115 mil triângulos, CC BY-SA 4.0, não renderizou no meu teste) e o Ferrari dos exemplos do three.js (licença não confirmada).
