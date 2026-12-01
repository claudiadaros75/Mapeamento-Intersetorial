#!/usr/bin/env python3
"""Gera o JSON compacto do mapa de infraestruturas de esporte (MEsp, licenca CC BY).

Entrada: o CSV de esporte_infraestrutura__baixar_dados.py
(data/esporte_infraestrutura/infraestruturas_esporte_AAAA-MM-DD.csv; sem
argumento, usa o mais recente). Saida: web/data/esporte_infraestrutura/locais.json
no formato {"colunas", "linhas", "legendas", "fonte", "totais"}.

Codigos curtos para o JSON:
  area      ED educacao, EP espacos publicos, SA saude, AS assistencia social
  estrutura C com estrutura esportiva, S sem estrutura esportiva, I sem identificacao

Uso:
    python3 scripts/commands/esporte_infraestrutura__gerar_dados_web.py
"""

import argparse
import csv
import json
import re
from collections import Counter
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
ORIGEM = RAIZ / "data" / "esporte_infraestrutura"
DESTINO = RAIZ / "web" / "data" / "esporte_infraestrutura" / "locais.json"

AREA = {"EDUCACAO": "ED", "ESPACOS PUBLICOS": "EP", "SAUDE": "SA", "ASSISTENCIA SOCIAL": "AS"}
LEG_AREA = {"ED": "Educação", "EP": "Espaços públicos", "SA": "Saúde", "AS": "Assistência social", "OU": "Outra"}
LEG_ESTRUTURA = {"C": "Com estrutura esportiva", "S": "Sem estrutura esportiva", "I": "Sem identificação"}
COLUNAS = ["id", "nome", "territorio", "cidade", "uf", "area", "estrutura", "tipo", "entidade",
           "natureza", "endereco", "lat", "lon"]


def estrutura(tipo):
    t = tipo.upper()
    if t == "SEM ESTRUTURA ESPORTIVA":
        return "S"
    if t.startswith("SEM IDEN") or not t:
        return "I"
    return "C"


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("csv", nargs="?", type=Path)
    a = p.parse_args()
    entrada = a.csv or max(ORIGEM.glob("infraestruturas_esporte_????-??-??.csv"))
    data = re.search(r"\d{4}-\d{2}-\d{2}", entrada.name).group(0)
    resumo = json.loads((ORIGEM / f"resumo_{data}.json").read_text(encoding="utf-8"))

    todas = list(csv.DictReader(open(entrada, encoding="utf-8")))
    linhas = []
    for l in todas:
        if l["coord_no_brasil"] != "1":
            continue
        linhas.append([
            int(l["id"]), l["nome"], l["territorio"], l["cidade"], l["uf"],
            AREA.get(l["area_atuacao"].upper(), "OU"), estrutura(l["tipo_infraestrutura"]),
            l["tipo_infraestrutura"], l["entidade_responsavel"], l["natureza_juridica"],
            l["endereco_completo"], round(float(l["lat"]), 6), round(float(l["lon"]), 6),
        ])

    saida = {
        "colunas": COLUNAS,
        "linhas": linhas,
        "legendas": {"area": LEG_AREA, "estrutura": LEG_ESTRUTURA},
        "fonte": {"nome": "Ministério do Esporte - Levantamento de dados sobre Infraestruturas de esporte",
                  "licenca": resumo["licenca"], "licenca_url": resumo["licenca_url"],
                  "catalogo": resumo["fonte"], "arquivo": resumo["arquivo_usado"],
                  "data_extracao": data},
        "totais": {
            "locais": len(todas), "no_mapa": len(linhas),
            "sem_coordenada": len(todas) - len(linhas),
            "territorios": dict(Counter(r[2] for r in linhas).most_common()),
        },
    }
    DESTINO.parent.mkdir(parents=True, exist_ok=True)
    DESTINO.write_text(json.dumps(saida, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{entrada.relative_to(RAIZ)} -> {DESTINO.relative_to(RAIZ)} ({DESTINO.stat().st_size / 1e3:.0f} KB)")
    print(f"{len(linhas)} locais no mapa de {len(todas)}")


if __name__ == "__main__":
    main()
