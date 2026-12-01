#!/usr/bin/env python3
"""Gera o JSON compacto do mapa de espacos culturais do Ceara.

ATENCAO (2026-12-01): o mapa web/cultura_ceara.html foi retirado do site
porque o Mapa Cultural do Ceara nao define licenca de reuso. Foi substituido
por web/pontos_cultura.html, com os Pontos de Cultura do MinC (licenca CC BY).
Rodar este script volta a gerar web/data/cultura_ceara/espacos.json; so
republique se a Secult-CE licenciar os dados.

Entrada: o CSV de cultura_ceara__baixar_espacos.py (data/cultura-ceara/
espacos_AAAA-MM-DD.csv; sem argumento, usa o mais recente). Saida:
web/data/cultura_ceara/espacos.json no formato {"colunas", "linhas",
"legendas", "fonte", "totais"}, o mesmo dos outros mapas do projeto.

So entram os espacos com coordenada dentro do Ceara (coord_no_ceara=1).
Os quase 100 tipos do Mapa Cultural sao agrupados em 8 categorias para a
legenda do mapa (regra em CATEGORIAS, pela ordem: a primeira que casar vale).

Uso:
    python3 scripts/commands/cultura_ceara__gerar_dados_web.py
    python3 scripts/commands/cultura_ceara__gerar_dados_web.py data/cultura-ceara/espacos_2026-12-01.csv
"""

import argparse
import csv
import json
import re
from collections import Counter
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
ORIGEM = RAIZ / "data" / "cultura-ceara"
DESTINO = RAIZ / "web" / "data" / "cultura_ceara" / "espacos.json"

API = "https://mapacultural.secult.ce.gov.br/api/space/find"

# (codigo, nome na legenda, trechos do tipo que levam a categoria)
CATEGORIAS = [
    ("PC", "Pontos de Cultura", ["ponto de cultura"]),
    ("BI", "Bibliotecas e leitura", ["biblioteca", "sala de leitura", "livraria", "sebo", "banca de jornal", "audioteca"]),
    ("MP", "Museus, arquivos e patrimônio", ["museu", "arquivo", "bens culturais", "bem ", "sitio", "sítio",
                                             "patrimônio", "documentação", "coleções", "antiquário"]),
    ("CC", "Centros culturais e CEUs", ["centro cultural", "praça dos esportes", "ceus", "mais cultura",
                                        "usina cultural", "centro de tradições", "centro de artesanato"]),
    ("AC", "Palcos, teatros, cinemas e estúdios", ["teatro", "eventos", "palco", "espetáculo", "circo", "dança",
                                                   "cine", "projeção", "multiuso", "danceteria", "gafieira",
                                                   "estúdio", "galeria", "ateliê"]),
    ("FO", "Escolas e instituições de formação", ["escola", "ensino", "formação", "instituição"]),
    ("CO", "Comunidade e religião", ["igreja", "terreiro", "templo", "sinagoga", "espírita", "comunitário",
                                     "clube", "rádio", "ginásio", "lan-house"]),
    ("OU", "Outros", []),
]

COLUNAS = ["id", "nome", "tipo", "cat", "areas", "endereco", "municipio", "lat", "lon", "acess"]


def categoria(tipo):
    t = tipo.lower()
    for cod, _, trechos in CATEGORIAS:
        if any(x in t for x in trechos):
            return cod
    return "OU"


def endereco(l):
    if l["endereco"]:
        return l["endereco"]
    partes = [l["logradouro"], l["numero"], l["bairro"]]
    return ", ".join(p for p in partes if p)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("csv", nargs="?", type=Path)
    a = p.parse_args()
    entrada = a.csv or max(ORIGEM.glob("espacos_????-??-??.csv"))
    data = re.search(r"\d{4}-\d{2}-\d{2}", entrada.name).group(0)

    todas = list(csv.DictReader(open(entrada, encoding="utf-8")))
    tipos = sorted({l["tipo"] or "(sem tipo)" for l in todas})
    idx_tipo = {t: i for i, t in enumerate(tipos)}

    linhas = []
    for l in todas:
        if l["coord_no_ceara"] != "1":
            continue
        tipo = l["tipo"] or "(sem tipo)"
        linhas.append([
            int(l["id"]), l["nome"], idx_tipo[tipo], categoria(tipo), l["areas"], endereco(l),
            l["municipio_geo"] or l["municipio"], round(float(l["lat"]), 6), round(float(l["lon"]), 6),
            l["acessibilidade"],
        ])

    por_cat = Counter(r[3] for r in linhas)
    saida = {
        "colunas": COLUNAS,
        "linhas": linhas,
        "legendas": {"tipo": tipos, "cat": [[c, n] for c, n, _ in CATEGORIAS]},
        "fonte": {"nome": "Mapa Cultural do Ceará (Secult-CE)", "api": API, "data_extracao": data,
                  "arquivo": str(entrada.relative_to(RAIZ))},
        "totais": {
            "espacos": len(todas),
            "no_mapa": len(linhas),
            "sem_coordenada": sum(1 for l in todas if l["tem_coordenada"] != "1"),
            "fora_do_ceara": sum(1 for l in todas if l["tem_coordenada"] == "1" and l["coord_no_ceara"] != "1"),
            "por_categoria": dict(por_cat),
        },
    }
    DESTINO.parent.mkdir(parents=True, exist_ok=True)
    DESTINO.write_text(json.dumps(saida, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{entrada.relative_to(RAIZ)} -> {DESTINO.relative_to(RAIZ)} ({DESTINO.stat().st_size / 1e6:.1f} MB)")
    print(f"{len(linhas)} espaços no mapa de {len(todas)}")
    for c, n, _ in CATEGORIAS:
        print(f"  {n}: {por_cat.get(c, 0)}")


if __name__ == "__main__":
    main()
