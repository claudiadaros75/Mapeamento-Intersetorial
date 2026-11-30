#!/usr/bin/env python3
"""Gera o JSON compacto do mapa de entidades de assistencia social.

Entrada: o CSV geocodificado de entidades__georreferenciar.py (uma
organizacao por linha, na sede). Saida: web/data/entidades/organizacoes.json
no formato {"colunas": [...], "linhas": [[...], ...]}, o mesmo das escolas
(web/data/censo_2025/escolas.json), para caber no navegador.

So entram as organizacoes com a matriz ATIVA (Tarefa 1 de
docs/plotando-entidades-assistencias.org). Codigos curtos para o JSON ficar
pequeno; o significado esta em "legendas".

Uso:
    python3 scripts/commands/entidades__gerar_dados_web.py \\
        data/receita_cnpj/assistencia_social_organizacoes_2026-11_geo.csv
"""

import argparse
import csv
import json
from collections import Counter
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent.parent
DESTINO = RAIZ / "web" / "data" / "entidades" / "organizacoes.json"

COLUNAS = ["cnpj", "razao_social", "nome_fantasia", "natureza", "cnae", "onde", "n_estab",
           "endereco", "bairro", "cep", "uf", "municipio", "codigo_ibge", "inicio", "nivel", "lat", "lon",
           # o que o CNEFE sabe sobre o ponto (ver cnefe_juncao em entidades__georreferenciar.py)
           "cnefe_juncao", "cnefe_n", "cnefe_raio_m", "cnefe_endereco", "cnefe_especie",
           "cnefe_estabelecimento", "cnefe_similaridade", "cnefe_setor", "cnefe_nv_geo", "cnefe_cod_unico"]

JUNCAO = {"linha_unica": "U", "linha_representativa": "R", "media_sem_linha": "M", "sem_cnefe": ""}

NATUREZA = {"3999": "A", "3069": "F", "3220": "R"}
NIVEL = {"G1": 1, "G2": 2, "G3": 3, "G4": 4}


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("entrada", type=Path)
    p.add_argument("--mes", default="2026-11", help="mes da base da Receita, para o rodape do mapa")
    args = p.parse_args()

    with open(args.entrada, encoding="utf-8", newline="") as f:
        todas = list(csv.DictReader(f, delimiter=";"))
    ativas = [x for x in todas if x["matriz_situacao"] == "ativa"]

    linhas, sem_coord = [], 0
    for x in ativas:
        if not x["lat"]:
            sem_coord += 1
            continue
        endereco = " ".join(v for v in (x["logradouro"], x["numero"]) if v)
        if x["complemento"]:
            endereco += ", " + " ".join(x["complemento"].split())
        inicio = x["inicio_atividade"]
        linhas.append([
            x["cnpj_matriz"],
            x["razao_social"],
            x["nome_fantasia"],
            NATUREZA.get(x["natureza_juridica"], "?"),
            x["cnae"],
            "P" if x["cnae_onde"] == "principal" else "S",
            int(x["n_estabelecimentos_assistencia"]),
            endereco,
            x["bairro"],
            x["cep"],
            x["uf"],
            x["municipio"],
            x["codigo_ibge"],
            inicio[:4] if inicio else "",
            NIVEL.get(x["nivel_geo"], 0),
            round(float(x["lat"]), 5),
            round(float(x["lon"]), 5),
            JUNCAO.get(x["cnefe_juncao"], ""),
            int(x["cnefe_n"] or 0),
            int(x["cnefe_dispersao_m"] or 0),
            " ".join(v for v in (x["cnefe_nom_tipo_seglogr"], x["cnefe_nom_titulo_seglogr"], x["cnefe_nom_seglogr"],
                                 x["cnefe_num_endereco"], x["cnefe_dsc_modificador"]) if v),
            x["cnefe_cod_especie"],
            x["cnefe_dsc_estabelecimento"],
            int(x["cnefe_similaridade_nome"]) if x["cnefe_similaridade_nome"] else None,
            x["cnefe_cod_setor"],
            x["cnefe_nv_geo_coord"],
            x["cnefe_cod_unico_endereco"],
        ])

    dados = {
        "fonte": "Receita Federal, CNPJ {} (Estabelecimentos + Empresas)".format(args.mes),
        "gerado_de": args.entrada.name,
        "colunas": COLUNAS,
        "legendas": {
            "natureza": {"A": "Associação Privada", "F": "Fundação Privada", "R": "Organização Religiosa"},
            "onde": {"P": "atividade principal", "S": "atividade secundária"},
            "nivel": {"1": "CNEFE: CEP + logradouro + número", "2": "CNEFE: CEP + logradouro",
                      "3": "CNEFE: centro do CEP", "4": "CNEFE: centro do município"},
            "cnefe_juncao": {"U": "linha única do CNEFE no endereço", "R": "um de vários registros do CNEFE no endereço",
                             "M": "média de vários endereços do CNEFE (sem linha)"},
            "cnefe_especie": {"1": "domicílio particular", "2": "domicílio coletivo", "3": "estabelecimento agropecuário",
                              "4": "estabelecimento de ensino", "5": "estabelecimento de saúde",
                              "6": "estabelecimento de outras finalidades", "7": "edificação em construção",
                              "8": "estabelecimento religioso"},
            "cnefe_nv_geo": {"1": "coordenada original do Censo 2022", "2": "coordenada modificada (apartamentos)",
                             "3": "coordenada estimada", "4": "face de quadra", "5": "localidade", "6": "setor censitário"},
            "cnae": {
                "8800600": "Serviços de assistência social sem alojamento",
                "8730101": "Orfanatos",
                "8730102": "Albergues assistenciais",
                "8730199": "Assistência social em residências coletivas e particulares",
                "8711502": "Instituições de longa permanência para idosos",
                "8711503": "Assistência a deficientes físicos, imunodeprimidos e convalescentes",
                "8711504": "Centros de apoio a pacientes com câncer e com AIDS",
                "8720401": "Centros de assistência psicossocial",
                "8720499": "Assistência psicossocial a portadores de distúrbios psíquicos",
            },
        },
        "totais": {
            "organizacoes_matriz_ativa": len(ativas),
            "no_mapa": len(linhas),
            "sem_coordenada": sem_coord,
            "por_uf": dict(sorted(Counter(l[10] for l in linhas).items())),
        },
        "linhas": linhas,
    }
    DESTINO.parent.mkdir(parents=True, exist_ok=True)
    DESTINO.write_text(json.dumps(dados, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print("{} organizacoes no mapa ({} sem coordenada) -> {} ({:.1f} MB)".format(
        len(linhas), sem_coord, DESTINO.relative_to(RAIZ), DESTINO.stat().st_size / 1e6))


if __name__ == "__main__":
    main()
