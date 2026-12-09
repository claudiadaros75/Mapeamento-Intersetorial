#!/usr/bin/env python3
"""Gera o JSON compacto do mapa do CNEAS (entidades de assistencia social).

Entrada: o CSV ja geocodificado do relatorio de consulta publica do CNEAS
(data/cneas-/relatorio_consulta_publica_csv.geocoded_completo.csv, ~19 mil
entidades; a amostra de 200, cneas-amostra200.geocoded.csv, tem o mesmo
formato e tambem serve). As colunas gis_* vem do
geocodificador (CNEFE 2022 do IBGE, BrasilAPI e Nominatim/OpenStreetMap).
Saida: web/data/cneas/entidades.json no formato {"colunas", "linhas",
"legendas", "fonte", "totais"}, o mesmo dos outros mapas.

So entram no mapa as linhas com gis_status == "ok". O e-mail da entidade
fica de fora de proposito: o site e publico e varios e-mails sao pessoais.

Codigos curtos para o JSON:
  precisao  N numero exato, A numero aproximado, L so o logradouro,
            P so o CEP, M so o municipio
  fonte     C CNEFE 2022 (IBGE), B BrasilAPI, O Nominatim (OpenStreetMap)

Uso:
    python3 scripts/commands/cneas__gerar_dados_web.py [CSV]
"""

import argparse
import csv
import json
import re
from collections import Counter
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
ENTRADA = RAIZ / "data" / "cneas-" / "relatorio_consulta_publica_csv.geocoded_completo.csv"
DESTINO = RAIZ / "web" / "data" / "cneas" / "entidades.json"

PRECISAO = {"numero": "N", "numero_aproximado": "A", "logradouro": "L", "cep": "P", "municipio": "M"}
FONTE = {"cnefe": "C", "brasilapi": "B", "nominatim": "O"}
LEG_PRECISAO = {"N": "Número exato", "A": "Número aproximado", "L": "Só o logradouro (rua)",
                "P": "Só o CEP", "M": "Só o município"}
LEG_FONTE = {"C": "CNEFE 2022 (IBGE)", "B": "BrasilAPI", "O": "Nominatim (OpenStreetMap)"}
COLUNAS = ["cnpj", "nome", "uf", "municipio", "endereco", "concluido", "fonte", "precisao",
           "endereco_geo", "lat", "lon"]


def coluna(cab, nome):
    """Os cabecalhos do CSV tem quebras de linha ("CNPJ da\\nEntidade")."""
    alvo = " ".join(nome.split())
    for i, c in enumerate(cab):
        if " ".join(c.split()) == alvo:
            return i
    raise KeyError(nome)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("csv", nargs="?", type=Path, default=ENTRADA)
    a = p.parse_args()

    with open(a.csv, encoding="utf-8-sig", newline="") as f:
        cab, *todas = list(csv.reader(f))
    ix = {n: coluna(cab, n) for n in ["CNPJ da Entidade", "Nome da Entidade", "UF", "Município", "Endereço",
                                     "Status do CNEAS", "gis_status", "gis_lat", "gis_lon", "gis_fonte",
                                     "gis_precisao", "gis_endereco_encontrado"]}
    v = lambda l, n: l[ix[n]].strip()

    linhas = []
    for l in todas:
        if v(l, "gis_status") != "ok":
            continue
        m = re.search(r"\d{2}/\d{2}/\d{4}", v(l, "Status do CNEAS"))
        linhas.append([
            v(l, "CNPJ da Entidade"), v(l, "Nome da Entidade"), v(l, "UF"), v(l, "Município"),
            v(l, "Endereço"), m.group(0) if m else "",
            FONTE.get(v(l, "gis_fonte"), ""), PRECISAO.get(v(l, "gis_precisao"), ""),
            v(l, "gis_endereco_encontrado"),
            round(float(v(l, "gis_lat")), 6), round(float(v(l, "gis_lon")), 6),
        ])

    saida = {
        "colunas": COLUNAS,
        "linhas": linhas,
        "legendas": {"precisao": LEG_PRECISAO, "fonte": LEG_FONTE},
        "fonte": {"nome": "CNEAS - Cadastro Nacional de Entidades de Assistência Social (MDS), relatório de consulta pública",
                  "arquivo": a.csv.name,
                  "geocodificacao": "CNEFE 2022 (IBGE), BrasilAPI e Nominatim (OpenStreetMap)"},
        "totais": {
            "entidades": len(todas), "no_mapa": len(linhas), "sem_coordenada": len(todas) - len(linhas),
            "precisao": dict(Counter(r[7] for r in linhas).most_common()),
            "fonte": dict(Counter(r[6] for r in linhas).most_common()),
            "ufs": dict(Counter(r[2] for r in linhas).most_common()),
        },
    }
    DESTINO.parent.mkdir(parents=True, exist_ok=True)
    DESTINO.write_text(json.dumps(saida, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{a.csv.name} -> {DESTINO.relative_to(RAIZ)} ({DESTINO.stat().st_size / 1e3:.0f} KB)")
    print(f"{len(linhas)} entidades no mapa de {len(todas)}; precisao {saida['totais']['precisao']}")


if __name__ == "__main__":
    main()
