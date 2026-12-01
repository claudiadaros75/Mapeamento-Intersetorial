#!/usr/bin/env python3
"""Gera o JSON compacto do mapa dos Pontos de Cultura (MinC, licenca CC BY).

Entrada: o CSV de minc_pontos_cultura__baixar_dados.py
(data/minc_pontos_cultura/pontos_de_cultura_AAAA-MM-DD.csv; sem argumento, usa
o mais recente). Saida: web/data/pontos_cultura/pontos.json no formato
{"colunas", "linhas", "fonte", "totais"}, o mesmo dos outros mapas.

So entram os pontos com coordenada dentro do Brasil (coord_no_brasil=1).
Fonte e licenca vem do resumo_AAAA-MM-DD.json da mesma data.

Uso:
    python3 scripts/commands/minc_pontos_cultura__gerar_dados_web.py
"""

import argparse
import csv
import json
import re
from collections import Counter
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
ORIGEM = RAIZ / "data" / "minc_pontos_cultura"
DESTINO = RAIZ / "web" / "data" / "pontos_cultura" / "pontos.json"

COLUNAS = ["id", "nome", "entidade", "uf", "municipio", "endereco", "lat", "lon",
           "atuacao", "publicos", "acoes", "site", "atualizado"]


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("csv", nargs="?", type=Path)
    a = p.parse_args()
    entrada = a.csv or max(ORIGEM.glob("pontos_de_cultura_????-??-??.csv"))
    data = re.search(r"\d{4}-\d{2}-\d{2}", entrada.name).group(0)
    resumo = json.loads((ORIGEM / f"resumo_{data}.json").read_text(encoding="utf-8"))

    todas = list(csv.DictReader(open(entrada, encoding="utf-8")))
    linhas = []
    for l in todas:
        if l["coord_no_brasil"] != "1":
            continue
        site = l["site"] or l["instagram"] or l["facebook"]
        linhas.append([
            int(l["id"]), l["nome"], l["entidade"] if l["entidade"] != l["nome"] else "",
            l["uf"], l["municipio"], l["endereco"], round(float(l["lat"]), 6), round(float(l["lon"]), 6),
            l["atuacao"], l["publicos"], l["acoes_estruturantes"], site, l["atualizado_em"][:10],
        ])

    saida = {
        "colunas": COLUNAS,
        "linhas": linhas,
        "fonte": {
            "nome": "Ministério da Cultura - Pontos de Cultura, Rede Cultura Viva",
            "licenca": resumo["licenca"], "licenca_url": resumo["licenca_url"],
            "catalogo": "https://dados.gov.br/dados/conjuntos-dados/pontos-de-cultura",
            "csv_url": resumo["csv_url"], "csv_atualizado_em": resumo["csv_atualizado_em"],
            "dicionario_url": resumo["dicionario_url"], "data_extracao": data,
        },
        "totais": {
            "pontos": len(todas),
            "no_mapa": len(linhas),
            "sem_coordenada": sum(1 for l in todas if l["tem_coordenada"] != "1"),
            "fora_do_brasil": sum(1 for l in todas if l["tem_coordenada"] == "1" and l["coord_no_brasil"] != "1"),
            "por_uf": dict(Counter(r[3] for r in linhas).most_common()),
        },
    }
    DESTINO.parent.mkdir(parents=True, exist_ok=True)
    DESTINO.write_text(json.dumps(saida, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{entrada.relative_to(RAIZ)} -> {DESTINO.relative_to(RAIZ)} ({DESTINO.stat().st_size / 1e6:.1f} MB)")
    print(f"{len(linhas)} pontos no mapa de {len(todas)}")


if __name__ == "__main__":
    main()
