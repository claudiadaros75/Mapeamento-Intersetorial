# Mapa do CNEAS – Cadastro Nacional de Entidades de Assistência Social

Branch: `feat/mapa-cneas`

## Goal

Plotar no mapa web todos os pontos do CNEAS (entidades de assistência social
da Rede SUAS e suas ofertas), lado a lado com as escolas já georreferenciadas,
para o mapeamento intersetorial educação x assistência social.

## Fonte

- Página: <https://dados.gov.br/dados/conjuntos-dados/cneas--cadastro-nacional-de-entidades-de-assistencia-social>
- Publicador: Ministério do Desenvolvimento e Assistência Social (MDS), via VIS DATA (SAGI).
- Licença: aberta / público. Atualização: "não verificável" no portal.
- 16 recursos: para cada ano **2023, 2024, 2025 e 2026**, duas tabelas
  (**Entidades** e **Ofertas**), cada uma em **CSV** e **JSON**. Catalogação de 2026: 02/02/2026.
- Acesso: a página do dados.gov.br só carrega o conteúdo pelo navegador, e a API
  `dados.gov.br/api/publico/...` responde **401** sem chave de acesso. **Os links
  diretos de download ainda não foram obtidos** (ver Tarefa 1).

### Campos (segundo o dicionário da página)

| Entidades (sede) | Ofertas (serviço ofertado) |
|---|---|
| `codigo_ibge`, `anomes` | `codigo_ibge`, `anomes` |
| `cneas_entidade_nome_municipio_s`, `cneas_entidade_sigla_uf_s` | `cneas_oferta_nome_municipio_s`, `cneas_oferta_sigla_uf_s` |
| `cneas_cod_entidade_s`, `cneas_entidade_numero_cnpj_s` | `cneas_oferta_numero_cnpj_s` |
| `cneas_entidade_razao_social_s`, `cneas_entidade_nome_fantasia_s` | `cneas_oferta_cod_servico_s`, `cneas_oferta_nome_servico_s` |
| — | `cneas_oferta_cod_nivel_protecao_s`, `cneas_oferta_desc_nivel_protecao_s` |
| `..._endereco_logradouro_s`, `_numero_s`, `_complemento_s`, `_bairro_s`, `_cep_s` | idem (`cneas_oferta_endereco_*`) |
| `cneas_entidade_situacao_cadastro_s`, `cneas_entidade_dt_extracao_s` | `cneas_oferta_dt_extracao_s` |

**O CNEAS não tem latitude/longitude**: só endereço, CEP e código IBGE do
município. Plotar os pontos exige **geocodificar**. Entidades e ofertas se
ligam pelo CNPJ, e a oferta tem endereço próprio, que pode ser diferente da sede.

## Scope

- Dentro: baixar o CNEAS mais recente (2026; os anos anteriores ficam para comparação
  posterior), geocodificar Entidades e Ofertas pelo endereço usando o CNEFE 2022
  (já baixado em `data/ibge_cnefe/`), gerar JSON por UF e uma camada no mapa web.
- Fora (por enquanto): séries históricas 2023–2025, cruzamento entidade x escola
  por proximidade (fica para uma feature seguinte).

## Task Breakdown

1. **Obter os links de download e escrever `scripts/commands/mds_cneas__baixar_dados.py`.**
   *Justificativa:* todo o pipeline do projeto parte de um download reprodutível,
   como `inep_censo_escolar__baixar_dados.py`. Como a API do dados.gov.br pede chave,
   é preciso o link direto do recurso (provavelmente no `aplicacoes.mds.gov.br/sagi`,
   ver "Acessar o recurso" na página).
2. **Explorar os CSVs com `scripts/utils/previsualizar_dados.py`.**
   *Justificativa:* confirmar encoding, separador, contagem de linhas, a qualidade
   do CEP/número e quantas ofertas têm endereço diferente da sede, antes de desenhar o casamento.
3. **Geocodificar contra o CNEFE: `scripts/commands/mds_cneas__georreferenciar.py`.**
   *Justificativa:* o CNEAS não traz coordenadas. O CNEFE 2022 tem latitude/longitude
   de cada endereço do país. Proposta em níveis, do mais preciso ao menos preciso, reaproveitando
   `scripts/utils/escolas_normalizacao.py` (`normalizar_cep`, `normalizar_numero`,
   `normalizar_logradouro`, `cep_generico`):
   - **G1:** CEP + logradouro + número batem → coordenada do endereço.
   - **G2:** CEP + logradouro, sem número → centro dos endereços da face/rua.
   - **G3:** CEP não genérico → centro dos endereços do CEP.
   - **G4:** só município → centro do município (ponto marcado como impreciso no mapa).
   Cada linha guarda o nível usado, para auditoria, como já se faz nas escolas.
4. **Gerar os dados do mapa: `scripts/commands/mds_cneas__gerar_dados_web.py`.**
   *Justificativa:* o mapa web carrega JSON compacto por UF (`web/data/...`),
   no mesmo padrão de `escolas_mapa__gerar_dados_web.py`, para caber no navegador.
5. **Camada CNEAS no mapa web (Leaflet).**
   *Justificativa:* é o objetivo da feature. Cores por nível de proteção
   (básica / especial média / especial alta), popup com nome, CNPJ, serviço e
   nível de geocodificação, e filtro liga/desliga ao lado das escolas.
6. **Documentar e registrar o resultado** (taxa por nível de geocodificação, por UF).
   *Justificativa:* a precisão da geocodificação define o quanto o mapa é confiável.

## What Was Done

- **2026-11-21:** branch `feat/mapa-cneas` criada a partir da `main` (`d72e9ef`).
- **2026-11-21:** página do conjunto lida pelo navegador: há 16 recursos
  (2023–2026, Entidades/Ofertas, CSV/JSON), o dicionário de campos foi registrado
  acima e ficou confirmada a ausência de coordenadas. A API do dados.gov.br respondeu 401
  sem chave, então os links diretos de download ainda estão pendentes (Tarefa 1).
- **2026-11-21 (17h):** ao clicar em "Acessar o recurso", o link redireciona para
  <https://www.gov.br/mds/pt-br/avisos>: "Serviço temporariamente indisponível",
  em manutenção preventiva de segurança. Confirmado com `curl -L`: tanto
  `https://aplicacoes.mds.gov.br/sagi/` quanto `.../sagi/vis/data3/` terminam nessa
  página de aviso. **Tarefa 1 bloqueada até o VIS DATA voltar.**
- **2026-12-08:** com o VIS DATA ainda fora, entrou uma **amostra de 200 entidades
  já geocodificada** (`data/cneas-/cneas-amostra200.geocoded.csv`; colunas `gis_*`
  do geocodificador: CNEFE 2022, BrasilAPI e Nominatim). 146 têm coordenada
  (`gis_status=ok`): 47 no número exato, 4 no número aproximado, 95 só na rua;
  35 pelo CNEFE e 111 pelo Nominatim; 54 não foram encontradas.
  - **Tarefa 4 (amostra):** `scripts/commands/cneas_amostra__gerar_dados_web.py`
    gera `web/data/cneas/amostra.json` (39 KB, formato `colunas/linhas/legendas/fonte/totais`).
    *Justificativa:* mesmo padrão dos outros mapas, reprodutível a partir do CSV.
    O e-mail da entidade fica de fora de propósito: o site é público e vários
    e-mails são pessoais.
  - **Tarefa 5 (amostra):** dois mapas novos, sem mexer no `escolas_cultura_esporte.html`
    (que fica como está, a pedido):
    - `web/cneas.html` + `web/js/cneas.js`: só a amostra do CNEAS, cor pela
      precisão da geocodificação, filtro por estado (`?uf=`) e por precisão.
      *Justificativa:* ver a amostra isolada e avaliar a qualidade da localização.
    - `web/escolas_cultura_esporte_cneas.html` + `web/js/escolas_cultura_esporte_cneas.js`:
      cópia do mapa conjunto com a camada CNEAS (quadrado rosa `#cc79a7`, Okabe-Ito),
      contagem por estado, popup com CNPJ, endereço e precisão, e a fonte na barra lateral.
      *Justificativa:* é o objetivo intersetorial (assistência social ao lado de
      escolas, cultura e esporte).
    - Dois cards novos em `web/index.html`.
  - **Verificação:** `node --check` nos dois JS; os dois mapas abertos no Chrome
    via `python3 -m http.server`: 146 pontos no `cneas.html`; no mapa conjunto
    com `?uf=SP`, as 4 camadas carregam (43 entidades CNEAS) e o console fica sem erros.
- **2026-12-09:** a amostra foi trocada pelo **relatório completo da consulta pública
  do CNEAS, já geocodificado** (`data/cneas-/relatorio_consulta_publica_csv.geocoded_completo.csv`,
  mesmo formato da amostra). São 19.091 entidades; **14.457 têm coordenada** (`gis_status=ok`):
  3.908 no número exato, 633 no número aproximado, 9.913 só na rua, 2 só pelo CEP e 1 só no
  município; 3.390 pelo CNEFE, 11.066 pelo Nominatim e 1 pela BrasilAPI. 4.608 não foram
  encontradas e 26 tinham endereço insuficiente. O mesmo CNPJ pode aparecer em endereços
  diferentes (876 repetições, nenhuma linha idêntica), então todas as linhas entram.
  - O script virou `scripts/commands/cneas__gerar_dados_web.py` (entrada padrão: o CSV completo;
    a amostra continua aceita como argumento) e ganhou os códigos de precisão **P** (CEP) e
    **M** (município). Saída: `web/data/cneas/entidades.json` (3,7 MB; ~1 MB com gzip),
    no lugar de `amostra.json`, que foi removido.
    *Justificativa:* o mesmo pipeline, só com a base completa; os níveis novos aparecem no CSV completo.
  - `web/cneas.js` passou a usar `preferCanvas` (14 mil marcadores em SVG ficariam lentos) e
    ganhou os filtros "Só pelo CEP" e "Só no município". Os textos de "amostra" saíram dos dois
    mapas e do `index.html`; o aviso agora diz quantas entidades ficaram de fora.
  - **Verificação:** `node --check` nos dois JS; no Chrome via `python3 -m http.server`,
    `cneas.html` mostra 14.457 entidades; o mapa conjunto com `?uf=CE` carrega as 4 camadas
    (434 entidades CNEAS, 186.500 pontos) e o console fica sem erros.
