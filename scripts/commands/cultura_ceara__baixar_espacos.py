#!/usr/bin/env python3
"""Baixa os espacos culturais do Mapa Cultural do Ceara (Secult-CE).

O Mapa Cultural do Ceara (https://mapacultural.secult.ce.gov.br) roda o
software livre Mapas Culturais, que expoe uma API publica, sem cadastro nem
chave. Este script baixa TODOS os espacos pela API, pagina por pagina. Cada
pagina fica gravada como arquivo parcial e, no fim, as paginas sao juntadas
num arquivo so (os parciais nao sao apagados):

  data/cultura-ceara/parciais/AAAA-MM-DD/pagina_NNN.json   uma pagina da API
  data/cultura-ceara/espacos_bruto_AAAA-MM-DD.json   resposta da API, sem tratamento
  data/cultura-ceara/espacos_AAAA-MM-DD.csv          uma linha por espaco, com lat/lon
  data/cultura-ceara/resumo_AAAA-MM-DD.json          contagens da execucao
  data/cultura-ceara/sobre_os_dados.org              situacao como dado aberto,
                                                     fonte, licenca, como citar

e imprime no terminal o mesmo resumo sobre dados abertos.

Coordenadas: o campo location da API (latitude/longitude, WGS84). Espaco sem
coordenada vem com 0,0; no CSV fica com lat/lon vazios e tem_coordenada=0.
A coluna coord_no_ceara marca os pontos que caem dentro do retangulo do Ceara
(os demais sao, em geral, erro de cadastro).

Ficam de fora de proposito e-mails e telefones (publicos e privados): nao
servem ao mapa e podem ser dados pessoais.

So biblioteca padrao.

Uso:
    python3 scripts/commands/cultura_ceara__baixar_espacos.py
    python3 ... --saida outra/pasta
    python3 ... --por-pagina 500
    python3 ... --somente-juntar               # nao baixa: junta os parciais
                                               # de hoje que ja estao no disco
    python3 ... --somente-juntar --data 2026-12-01
"""

import argparse
import csv
import datetime as dt
import json
import sys
import time
import urllib.parse
import urllib.request
from collections import Counter
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
SAIDA_PADRAO = RAIZ / "data" / "cultura-ceara"

SITE = "https://mapacultural.secult.ce.gov.br"
API = SITE + "/api/space/find"
TERMO_DE_USO = SITE + "/files/project/1057/termo_de_uso_-_mapa_cultural_do_ceara_v1.0.pdf"
CONTATO = "mapa@secult.ce.gov.br"

# Campos pedidos a API (ver SITE/api/space/describe). Sem e-mail/telefone.
CAMPOS = [
    "id", "name", "shortDescription", "type", "location", "public", "status",
    "endereco", "En_Nome_Logradouro", "En_Num", "En_Complemento", "En_Bairro",
    "En_CEP", "En_Municipio", "En_Estado",
    "geoMunicipio", "geoMunicipio_cod", "geoMesorregiao", "geoMicrorregiao",
    "acessibilidade", "acessibilidade_fisica", "capacidade", "horario",
    "site", "terms", "createTimestamp", "updateTimestamp", "singleUrl",
]

# Retangulo envolvente do Ceara (folgado), so para marcar pontos suspeitos.
CE_LAT = (-8.0, -2.6)
CE_LON = (-41.6, -37.1)

COLUNAS_CSV = [
    "id", "nome", "tipo", "areas", "lat", "lon", "tem_coordenada",
    "coord_no_ceara", "endereco", "logradouro", "numero", "complemento",
    "bairro", "cep", "municipio", "uf", "municipio_geo", "codigo_ibge_geo",
    "mesorregiao", "microrregiao", "acessibilidade", "acessibilidade_fisica",
    "capacidade", "descricao_curta", "criado_em", "atualizado_em", "url",
]


def baixar_pagina(pagina, por_pagina, tentativas=4):
    params = {
        "@select": ",".join(CAMPOS),
        "@order": "id ASC",
        "@limit": str(por_pagina),
        "@page": str(pagina),
    }
    url = API + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": "georef-artifacts/1.0"})
    for n in range(1, tentativas + 1):
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                return json.load(r)
        except Exception as e:  # rede instavel: tenta de novo
            if n == tentativas:
                raise
            print(f"  pagina {pagina}: {e}; nova tentativa em {5 * n}s", file=sys.stderr)
            time.sleep(5 * n)


def baixar_parciais(pasta, por_pagina):
    """Baixa pagina por pagina e grava cada uma em pasta/pagina_NNN.json."""
    pasta.mkdir(parents=True, exist_ok=True)
    for antigo in pasta.glob("pagina_*.json"):  # parciais de uma rodada anterior
        antigo.unlink()
    pagina = 1
    while True:
        lote = baixar_pagina(pagina, por_pagina)
        arq = pasta / f"pagina_{pagina:03d}.json"
        arq.write_text(json.dumps(lote, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"  pagina {pagina}: {len(lote)} espacos -> {arq.relative_to(RAIZ)}")
        if len(lote) < por_pagina:
            return
        pagina += 1


def juntar_parciais(pasta):
    """Le os parciais em ordem e devolve a lista unica de espacos (sem repetir id)."""
    arquivos = sorted(pasta.glob("pagina_*.json"))
    if not arquivos:
        sys.exit(f"Nenhum parcial em {pasta}")
    espacos, vistos, repetidos = [], set(), 0
    for arq in arquivos:
        for s in json.loads(arq.read_text(encoding="utf-8")):
            if s.get("id") in vistos:
                repetidos += 1
                continue
            vistos.add(s.get("id"))
            espacos.append(s)
    print(f"Juntados {len(arquivos)} parciais: {len(espacos)} espacos"
          + (f" ({repetidos} repetidos descartados)" if repetidos else ""))
    return espacos, len(arquivos), repetidos


def texto(v):
    if v is None:
        return ""
    if isinstance(v, list):
        return "; ".join(str(x) for x in v)
    return str(v).replace("\r", " ").replace("\n", " ").strip()


def data(v):
    return (v or {}).get("date", "")[:19] if isinstance(v, dict) else texto(v)


def coordenada(s):
    loc = s.get("location") or {}
    try:
        lat, lon = float(loc.get("latitude")), float(loc.get("longitude"))
    except (TypeError, ValueError):
        return None
    if lat == 0 and lon == 0:
        return None
    return lat, lon


def linha_csv(s):
    c = coordenada(s)
    no_ce = bool(c) and CE_LAT[0] < c[0] < CE_LAT[1] and CE_LON[0] < c[1] < CE_LON[1]
    return {
        "id": s.get("id"),
        "nome": texto(s.get("name")),
        "tipo": texto((s.get("type") or {}).get("name")),
        "areas": texto((s.get("terms") or {}).get("area")),
        "lat": c[0] if c else "",
        "lon": c[1] if c else "",
        "tem_coordenada": int(bool(c)),
        "coord_no_ceara": int(no_ce),
        "endereco": texto(s.get("endereco")),
        "logradouro": texto(s.get("En_Nome_Logradouro")),
        "numero": texto(s.get("En_Num")),
        "complemento": texto(s.get("En_Complemento")),
        "bairro": texto(s.get("En_Bairro")),
        "cep": texto(s.get("En_CEP")),
        "municipio": texto(s.get("En_Municipio")),
        "uf": texto(s.get("En_Estado")),
        "municipio_geo": texto(s.get("geoMunicipio")),
        "codigo_ibge_geo": texto(s.get("geoMunicipio_cod")),
        "mesorregiao": texto(s.get("geoMesorregiao")),
        "microrregiao": texto(s.get("geoMicrorregiao")),
        "acessibilidade": texto(s.get("acessibilidade")),
        "acessibilidade_fisica": texto(s.get("acessibilidade_fisica")),
        "capacidade": texto(s.get("capacidade")),
        "descricao_curta": texto(s.get("shortDescription")),
        "criado_em": data(s.get("createTimestamp")),
        "atualizado_em": data(s.get("updateTimestamp")),
        "url": texto(s.get("singleUrl")) or f"{SITE}/espaco/{s.get('id')}/",
    }


def texto_dados_abertos(r):
    """Resumo sobre a situacao como dado aberto (vai para o terminal e para o .org)."""
    return f"""\
* Situação como dado aberto (verificado em {r['data_extracao']})

Resposta curta: os dados são *acessíveis como dado aberto na prática*, mas *não
estão publicados formalmente como dado aberto*.

** O que atende aos critérios de dado aberto
- API pública, sem cadastro, senha ou chave: {API}
- Formato legível por máquina (JSON), com a base inteira baixável.
- Atualizada: registro mais recente em {r['ultima_atualizacao'] or '?'}.
- O termo de uso diz que as informações públicas "poderão ser visualizadas por
  qualquer cidadão": {TERMO_DE_USO}

** O que falta para ser dado aberto formal
- *Licença*: o termo de uso não traz licença de reuso (Creative Commons ou
  similar) nem fala em download ou reaproveitamento dos dados.
- *Catálogo*: a base não foi encontrada em portal de dados abertos (dados.ce.gov.br
  ou dados.gov.br).
- *Documentação*: não há dicionário de dados oficial, só a descrição técnica
  gerada pela própria API: {SITE}/api/space/describe

** Coordenadas geográficas
- Sim: campo location (latitude/longitude, WGS84), preenchido no cadastro.
- {r['total']} espaços; {r['com_coordenada']} com coordenada
  ({r['pct_com_coordenada']}%), {r['coord_no_ceara']} delas dentro do Ceará.
- {r['sem_coordenada']} sem coordenada (0,0 na API); muitos têm endereço e podem
  ser georreferenciados pelo CNEFE (scripts/commands/entidades__georreferenciar.py).

** Recomendações de uso
- Citar: "Mapa Cultural do Ceará, Secretaria da Cultura do Estado do Ceará
  (Secult-CE). Dados extraídos da API pública em {r['data_extracao']}: {API}".
- Usar só os dados dos espaços; e-mails e telefones foram deixados de fora.
- Para republicar com segurança jurídica, pedir à Secult a licença de reuso
  ({CONTATO}) ou fazer pedido pela LAI.
"""


def gravar_sobre(caminho, r, arquivos):
    lista = "\n".join(f"| ={a}= | {d} |" for a, d in arquivos)
    tipos = "\n".join(f"| {t or '(sem tipo)'} | {n} |" for t, n in r["tipos_com_coordenada"])
    caminho.write_text(f"""\
#+TITLE: Mapa Cultural do Ceará: espaços culturais (data/cultura-ceara/)
#+LANGUAGE: pt-br
#+OPTIONS: toc:nil num:nil ^:{{}}

Arquivo gerado por =scripts/commands/cultura_ceara__baixar_espacos.py=.
Não edite à mão: rode o script de novo.

* Arquivos

| Arquivo | Conteúdo |
|---------+----------|
{lista}

* Fonte
- Site: {SITE}
- API (software Mapas Culturais): {API}
- Campos disponíveis: {SITE}/api/space/describe
- Termo de uso: {TERMO_DE_USO}
- Contato da Secult-CE: {CONTATO}

{texto_dados_abertos(r)}
* Tipos de espaço com coordenada (mais comuns)

| Tipo | Espaços |
|------+---------|
{tipos}
""", encoding="utf-8")


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--saida", type=Path, default=SAIDA_PADRAO)
    ap.add_argument("--por-pagina", type=int, default=1000)
    ap.add_argument("--somente-juntar", action="store_true",
                    help="nao baixa; junta os parciais ja gravados")
    ap.add_argument("--data", default=dt.date.today().isoformat(),
                    help="data (AAAA-MM-DD) dos parciais e dos arquivos de saida")
    a = ap.parse_args()

    hoje = a.data
    a.saida.mkdir(parents=True, exist_ok=True)
    pasta_parciais = a.saida / "parciais" / hoje
    if not a.somente_juntar:
        print(f"Baixando espaços de {API}")
        baixar_parciais(pasta_parciais, a.por_pagina)
    espacos, n_parciais, repetidos = juntar_parciais(pasta_parciais)

    bruto = a.saida / f"espacos_bruto_{hoje}.json"
    bruto.write_text(json.dumps(espacos, ensure_ascii=False, indent=1), encoding="utf-8")

    linhas = [linha_csv(s) for s in espacos]
    arq_csv = a.saida / f"espacos_{hoje}.csv"
    with open(arq_csv, "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=COLUNAS_CSV)
        w.writeheader()
        w.writerows(linhas)

    com = [l for l in linhas if l["tem_coordenada"]]
    r = {
        "data_extracao": hoje,
        "fonte": API,
        "parciais": n_parciais,
        "ids_repetidos_descartados": repetidos,
        "total": len(linhas),
        "com_coordenada": len(com),
        "pct_com_coordenada": round(100 * len(com) / len(linhas), 1) if linhas else 0,
        "coord_no_ceara": sum(l["coord_no_ceara"] for l in linhas),
        "sem_coordenada": len(linhas) - len(com),
        "ultima_atualizacao": max((l["atualizado_em"] for l in linhas), default="")[:10],
        "tipos_com_coordenada": Counter(l["tipo"] for l in com).most_common(15),
    }
    resumo = a.saida / f"resumo_{hoje}.json"
    resumo.write_text(json.dumps(r, ensure_ascii=False, indent=2), encoding="utf-8")

    sobre = a.saida / "sobre_os_dados.org"
    gravar_sobre(sobre, r, [
        (f"parciais/{hoje}/pagina_NNN.json", f"as {n_parciais} páginas da API, como vieram"),
        (bruto.name, "todas as páginas juntadas num arquivo só (sem e-mails e telefones)"),
        (arq_csv.name, "uma linha por espaço, com lat/lon (UTF-8, vírgula)"),
        (resumo.name, "contagens da execução"),
        (sobre.name, "este arquivo"),
    ])

    print()
    print(f"Gravado em {a.saida}:")
    print(f"  parciais/{hoje}/  ({n_parciais} páginas)")
    for p in (bruto, arq_csv, resumo, sobre):
        print(f"  {p.name}  ({p.stat().st_size / 1e6:.1f} MB)")
    print()
    print(texto_dados_abertos(r))


if __name__ == "__main__":
    main()
