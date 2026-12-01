#!/usr/bin/env python3
"""Baixa os Pontos de Cultura (Rede Cultura Viva) do Ministerio da Cultura.

Conjunto de dados abertos do MinC, licenca Creative Commons Atribuicao (CC BY):
  https://dados.gov.br/dados/conjuntos-dados/pontos-de-cultura
  https://dados.cultura.gov.br/dataset/pontos-de-cultura  (catalogo CKAN do MinC)

O script consulta o catalogo (API CKAN do dados.cultura.gov.br) para pegar a
licenca e o endereco atual dos arquivos, baixa o CSV e o dicionario de dados e
grava:

  data/minc_pontos_cultura/bruto/AAAA-MM-DD/   CSV e PDF como vieram (fora do git:
                                               o CSV tem nome e CPF dos responsaveis)
  data/minc_pontos_cultura/pontos_de_cultura_AAAA-MM-DD.csv
                                               UTF-8, virgula, uma linha por ponto,
                                               lat/lon em colunas, sem dados pessoais
  data/minc_pontos_cultura/resumo_AAAA-MM-DD.json   contagens
  data/minc_pontos_cultura/sobre_os_dados.org       fonte, licenca, como citar

Tratamento (minimo):
  - "Nao Informado" vira vazio;
  - a coluna Localizacao ("lat,lon", WGS84) vira lat e lon; coord_no_brasil
    marca as que caem no retangulo do Brasil;
  - uf: a sigla do campo Estado; nomes por extenso de UF viram sigla; o resto
    (exterior, cidade no lugar da UF) fica vazio;
  - saem de proposito: Nome do responsavel, CPF responsavel, Email Publico e
    Telefone Publico (dados pessoais, nao servem ao mapa).

So biblioteca padrao.

Uso:
    python3 scripts/commands/minc_pontos_cultura__baixar_dados.py
"""

import argparse
import csv
import datetime as dt
import io
import json
import sys
import urllib.request
from collections import Counter
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
SAIDA = RAIZ / "data" / "minc_pontos_cultura"

CKAN = "https://dados.cultura.gov.br/api/3/action/package_show?id=pontos-de-cultura"
PAGINA_DADOS_GOV = "https://dados.gov.br/dados/conjuntos-dados/pontos-de-cultura"
PAGINA_MINC = "https://dados.cultura.gov.br/dataset/pontos-de-cultura"

VAZIO = {"Não Informado", "Nao Informado", "não informado"}
PESSOAIS = ["Nome do responsável", "CPF responsável", "Email Público", "Telefone Público"]

UFS = {"AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB",
       "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"}
UF_POR_NOME = {"acre": "AC", "alagoas": "AL", "amapá": "AP", "amazonas": "AM", "bahia": "BA",
               "ceará": "CE", "distrito federal": "DF", "espírito santo": "ES", "goiás": "GO",
               "maranhão": "MA", "mato grosso": "MT", "mato grosso do sul": "MS",
               "minas gerais": "MG", "pará": "PA", "paraíba": "PB", "paraná": "PR",
               "pernambuco": "PE", "piauí": "PI", "rio de janeiro": "RJ",
               "rio grande do norte": "RN", "rio grande do sul": "RS", "rondônia": "RO",
               "roraima": "RR", "santa catarina": "SC", "são paulo": "SP", "sergipe": "SE",
               "tocantins": "TO"}

COLUNAS = ["id", "nome", "entidade", "lat", "lon", "tem_coordenada", "coord_no_brasil",
           "uf", "estado_original", "municipio", "cep", "endereco", "cnpj", "tipo",
           "descricao_curta", "acoes_estruturantes", "publicos", "areas_temas", "atuacao",
           "site", "facebook", "twitter", "instagram", "youtube", "criado_em", "atualizado_em"]

ORIGEM = {"id": "Id", "nome": "Nome", "entidade": "Nome Entidade/Coletivo Cultural",
          "municipio": "Município", "cep": "CEP", "endereco": "Endereço", "cnpj": "CNPJ",
          "tipo": "Tipo", "descricao_curta": "Descrição Curta",
          "acoes_estruturantes": "Ações Estruturantes", "publicos": "Públicos que participam das ações",
          "areas_temas": "Área de experiência e temas", "atuacao": "Atuação", "site": "Site",
          "facebook": "Facebook", "twitter": "Twitter", "instagram": "Instagram", "youtube": "Youtube",
          "criado_em": "Data de Criação", "atualizado_em": "Data de Atualização"}


def baixar(url):
    req = urllib.request.Request(url, headers={"User-Agent": "georef-artifacts/1.0"})
    with urllib.request.urlopen(req, timeout=180) as r:
        return r.read()


def limpo(v):
    v = (v or "").replace("\r", " ").replace("\n", " ").strip()
    return "" if v in VAZIO else v


def uf_de(estado):
    e = limpo(estado)
    if e.upper() in UFS:
        return e.upper()
    return UF_POR_NOME.get(e.lower(), "")


def coordenada(texto):
    try:
        lat, lon = (float(x) for x in texto.split(","))
    except (ValueError, AttributeError):
        return None
    if lat == 0 and lon == 0:
        return None
    return lat, lon


def texto_sobre(r):
    return f"""\
* Situação como dado aberto

*É dado aberto formal*: conjunto catalogado no Portal Brasileiro de Dados
Abertos, com licença explícita e dicionário de dados.

- Publicador: {r['organizacao']}
- Licença: *{r['licenca']}* ({r['licenca_url']}). Permite copiar, redistribuir
  e adaptar, inclusive para fins comerciais, desde que se cite a fonte.
- Catálogo: {PAGINA_DADOS_GOV}
  (espelho do catálogo do MinC: {PAGINA_MINC})
- Arquivo CSV (atualizado em {r['csv_atualizado_em']}): {r['csv_url']}
- Dicionário de dados: {r['dicionario_url']}

* Coordenadas geográficas
- Coluna Localização do CSV original ("latitude,longitude", graus decimais,
  WGS84, segundo o dicionário de dados), separada aqui em lat e lon.
- {r['total']} pontos; {r['com_coordenada']} com coordenada, {r['coord_no_brasil']}
  dentro do Brasil.

* Como citar
"Ministério da Cultura. Pontos de Cultura - Rede Cultura Viva. Portal
Brasileiro de Dados Abertos, licença {r['licenca']}. Dados obtidos em
{r['data_extracao']}: {PAGINA_DADOS_GOV}".

* O que foi alterado em relação ao original
- Removidas as colunas com dados pessoais: {', '.join(PESSOAIS)}.
- "Não Informado" virou vazio; Localização virou lat/lon; coluna uf normalizada.
- Nada mais: nomes, endereços e listas de atuação estão como no original.
"""


def main():
    argparse.ArgumentParser(description=__doc__.splitlines()[0]).parse_args()
    hoje = dt.date.today().isoformat()

    print(f"Consultando o catálogo: {CKAN}")
    pacote = json.loads(baixar(CKAN))["result"]
    rec_csv = next(x for x in pacote["resources"] if x["url"].lower().endswith(".csv"))
    rec_pdf = next((x for x in pacote["resources"] if x["url"].lower().endswith(".pdf")), None)

    bruto = SAIDA / "bruto" / hoje
    bruto.mkdir(parents=True, exist_ok=True)
    print(f"Baixando {rec_csv['url']}")
    dados_csv = baixar(rec_csv["url"])
    (bruto / Path(rec_csv["url"]).name).write_bytes(dados_csv)
    if rec_pdf:
        (bruto / Path(rec_pdf["url"]).name).write_bytes(baixar(rec_pdf["url"]))

    # O CSV do MinC vem em Latin-1 (ISO-8859-1), separado por ponto e virgula
    try:
        texto = dados_csv.decode("utf-8")
    except UnicodeDecodeError:
        texto = dados_csv.decode("latin-1")
    leitor = csv.DictReader(io.StringIO(texto, newline=""), delimiter=";")
    faltando = [c for c in list(ORIGEM.values()) + ["Localização", "Estado"] if c not in leitor.fieldnames]
    if faltando:
        sys.exit(f"Colunas esperadas não encontradas (o MinC mudou o arquivo?): {faltando}")

    linhas = []
    for o in leitor:
        c = coordenada(limpo(o["Localização"]))
        no_br = bool(c) and -34.0 < c[0] < 5.5 and -74.5 < c[1] < -28.5
        l = {k: limpo(o[v]) for k, v in ORIGEM.items()}
        l.update({"lat": c[0] if c else "", "lon": c[1] if c else "",
                  "tem_coordenada": int(bool(c)), "coord_no_brasil": int(no_br),
                  "uf": uf_de(o["Estado"]), "estado_original": limpo(o["Estado"])})
        linhas.append(l)

    SAIDA.mkdir(parents=True, exist_ok=True)
    arq = SAIDA / f"pontos_de_cultura_{hoje}.csv"
    with open(arq, "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=COLUNAS)
        w.writeheader()
        w.writerows(linhas)

    r = {
        "data_extracao": hoje,
        "organizacao": (pacote.get("organization") or {}).get("title", "Ministério da Cultura"),
        "licenca": pacote.get("license_title") or pacote.get("license_id"),
        "licenca_url": pacote.get("license_url", ""),
        "csv_url": rec_csv["url"],
        "csv_atualizado_em": (rec_csv.get("last_modified") or rec_csv.get("created") or "")[:10],
        "dicionario_url": rec_pdf["url"] if rec_pdf else "",
        "total": len(linhas),
        "com_coordenada": sum(l["tem_coordenada"] for l in linhas),
        "coord_no_brasil": sum(l["coord_no_brasil"] for l in linhas),
        "sem_uf": sum(1 for l in linhas if not l["uf"]),
        "por_uf": dict(Counter(l["uf"] for l in linhas if l["uf"]).most_common()),
        "colunas_removidas": PESSOAIS,
    }
    (SAIDA / f"resumo_{hoje}.json").write_text(json.dumps(r, ensure_ascii=False, indent=2), encoding="utf-8")
    sobre = SAIDA / "sobre_os_dados.org"
    sobre.write_text(f"""\
#+TITLE: Pontos de Cultura - Rede Cultura Viva (data/minc_pontos_cultura/)
#+LANGUAGE: pt-br
#+OPTIONS: toc:nil num:nil ^:{{}}

Arquivo gerado por =scripts/commands/minc_pontos_cultura__baixar_dados.py=.
Não edite à mão: rode o script de novo.

* Arquivos
| =pontos_de_cultura_AAAA-MM-DD.csv= | um ponto por linha, lat/lon, sem dados pessoais (versionado) |
| =resumo_AAAA-MM-DD.json=          | contagens da execução                                         |
| =bruto/AAAA-MM-DD/=               | CSV e dicionário como vieram do MinC (fora do git: tem CPF)   |

{texto_sobre(r)}""", encoding="utf-8")

    print(f"\nGravado em {SAIDA.relative_to(RAIZ)}/: {arq.name}, resumo_{hoje}.json, sobre_os_dados.org")
    print(f"(bruto em {bruto.relative_to(RAIZ)}/, fora do git)\n")
    print(texto_sobre(r))


if __name__ == "__main__":
    main()
