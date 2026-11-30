#!/usr/bin/env python3
"""Geocodifica entidades de assistencia social pelo endereco, usando o CNEFE 2022.

Serve as duas fontes do projeto (ver docs/plotando-entidades-assistencias.org):
a Receita Federal agora e o CNEAS do MDS quando ele voltar. A entrada e um CSV
com ';' que tenha as colunas logradouro, numero, cep, uf e codigo_ibge
(o arquivo de organizacoes de receita_cnpj__extrair_assistencia_social.py ja tem).

Nenhuma das fontes traz coordenada. O CNEFE (data/ibge_cnefe/zipfiles/, um ZIP
por UF) tem latitude/longitude de cada endereco do pais. Niveis, do mais
preciso ao menos preciso; cada linha guarda o nivel usado:

  G1  municipio + CEP + logradouro + numero   media dos enderecos iguais
  G2  municipio + CEP + logradouro            media dos enderecos da rua no CEP
  G3  municipio + CEP (nao generico)          media dos enderecos do CEP
  G4  municipio                               media de todos os enderecos do municipio
  --  sem codigo IBGE                          fica sem coordenada

"Media dos enderecos" e o centro dos pontos do CNEFE, nao o centroide do
poligono: no G4 o ponto cai onde as pessoas moram, nao no meio da mata.
CEP terminado em 000 e o CEP-base do municipio (cep_generico): nao vale para G3,
mas vale para G1/G2, porque em cidade pequena o CNEFE usa o mesmo CEP.

Juncao com a linha do CNEFE (coluna cnefe_juncao), para o usuario ver o que o
CNEFE sabe sobre o ponto usado:

  linha_unica          G1 com 1 registro no endereco: a linha do CNEFE e juntada
  linha_representativa G1 com varios registros (apartamentos, salas): junta uma,
                       escolhida por (1) ser estabelecimento e nao domicilio,
                       (2) nome mais parecido com o da entidade, (3) coordenada
                       original do Censo (NV_GEO_COORD 1), (4) menor COD_UNICO
  media_sem_linha      G2, G3, G4: a coordenada e media de muitos enderecos e nao
                       ha "a linha"; ficam cnefe_n e cnefe_dispersao_m
  sem_cnefe            sem coordenada

As 34 colunas do CNEFE entram com o prefixo cnefe_ (como no ETL das escolas,
docs/features/campos-rastreio-etl-2025.md). cnefe_dispersao_m e a distancia
media quadratica (RMS) dos enderecos usados ate o ponto: o "raio" da area.

As normalizacoes de CEP, numero e logradouro sao as mesmas das escolas
(scripts/utils/escolas_normalizacao.py), para as duas bases baterem.

Uso:
    python3 scripts/commands/entidades__georreferenciar.py \\
        data/receita_cnpj/assistencia_social_organizacoes_2026-11.csv
    python3 ... ENTRADA --filtro matriz_situacao=ativa   # so as sedes ativas
    python3 ... ENTRADA --ufs AC RR                     # teste com poucas UFs

Saida: ENTRADA com sufixo _geo.csv (todas as colunas + lat, lon, nivel_geo,
cnefe_juncao, cnefe_n, cnefe_dispersao_m, cnefe_similaridade_nome, cnefe_*) e
_geo_resumo.json com a contagem por nivel, por juncao e por UF.
"""

import argparse
import csv
import io
import json
import math
import sys
import time
import zipfile
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "utils"))
import escolas_normalizacao as nz  # noqa: E402
from rapidfuzz import fuzz  # noqa: E402

RAIZ = Path(__file__).resolve().parent.parent.parent
CNEFE = RAIZ / "data" / "ibge_cnefe" / "zipfiles"

# Colunas do CNEFE 2022 (cabecalho do CSV de cada UF)
C_MUN, C_CEP = 2, 8
C_TIPO, C_TITULO, C_NOME, C_NUM = 10, 11, 12, 13
C_LAT, C_LON = 25, 26

UF_CODIGO = {
    "RO": "11", "AC": "12", "AM": "13", "RR": "14", "PA": "15", "AP": "16", "TO": "17",
    "MA": "21", "PI": "22", "CE": "23", "RN": "24", "PB": "25", "PE": "26", "AL": "27",
    "SE": "28", "BA": "29", "MG": "31", "ES": "32", "RJ": "33", "SP": "35", "PR": "41",
    "SC": "42", "RS": "43", "MS": "50", "MT": "51", "GO": "52", "DF": "53",
}


CABECALHO_CNEFE = []  # preenchido na leitura (34 colunas do CNEFE 2022)
C_COD_UNICO, C_NV_GEO, C_ESPECIE, C_ESTAB = 0, 27, 28, 29
ESPECIES_ESTABELECIMENTO = {"2", "3", "4", "5", "6", "8"}  # 1 domicilio, 7 em construcao


def chaves(linha):
    """Chaves normalizadas de uma entidade: (mun, cep, logradouro, numero)."""
    return (
        linha["codigo_ibge"],
        nz.normalizar_cep(linha["cep"]),
        nz.normalizar_logradouro(linha["logradouro"]),
        nz.normalizar_numero(linha["numero"]),
    )


def dispersao_m(a):
    """Distancia RMS (m) dos pontos ate a media, a partir de somas e somas de quadrados."""
    slat, slon, n, slat2, slon2 = a
    if n < 2:
        return 0
    mlat, mlon = slat / n, slon / n
    var_lat = max(slat2 / n - mlat * mlat, 0.0)
    var_lon = max(slon2 / n - mlon * mlon, 0.0)
    cos = math.cos(math.radians(mlat))
    return round(111_320 * math.sqrt(var_lat + var_lon * cos * cos))


def escolher_representante(linhas_cnefe, nomes_entidade):
    """Entre varios registros do CNEFE no mesmo endereco, escolhe um. Devolve (linha, similaridade)."""
    nomes = [nz.normalizar_texto(n) for n in nomes_entidade if n]

    def similaridade(c):
        estab = nz.normalizar_texto(c[C_ESTAB]) if len(c) > C_ESTAB else ""
        if not estab or not nomes:
            return 0
        return max(fuzz.token_set_ratio(estab, n) for n in nomes)

    def ordem(c):
        e_estab = len(c) > C_ESPECIE and c[C_ESPECIE] in ESPECIES_ESTABELECIMENTO
        return (not e_estab, -similaridade(c), c[C_NV_GEO] != "1", int(c[C_COD_UNICO] or 0))

    melhor = min(linhas_cnefe, key=ordem)
    return melhor, round(similaridade(melhor))


def geocodificar_uf(args):
    """Le o CNEFE de uma UF uma vez e resolve as entidades dela. Roda em processo separado."""
    uf, entidades = args
    zips = sorted(CNEFE.glob("{}_{}.zip".format(UF_CODIGO[uf], uf)))
    if not zips:
        return uf, [], [], "sem CNEFE para {}".format(uf)

    ks = [chaves(e) for e in entidades]
    muns = {k[0] for k in ks}
    ceps = {(k[0], k[1]) for k in ks if k[1]}
    enderecos = {k for k in ks if k[1] and k[2] and k[3]}

    # acumuladores: chave -> [soma_lat, soma_lon, n, soma_lat2, soma_lon2]
    novo_acc = lambda: [0.0, 0.0, 0, 0.0, 0.0]  # noqa: E731
    acc_g1, acc_g2, acc_g3, acc_g4 = (defaultdict(novo_acc) for _ in range(4))
    linhas_g1 = defaultdict(list)  # endereco -> linhas inteiras do CNEFE

    def somar(acc, chave, lat, lon):
        a = acc[chave]
        a[0] += lat
        a[1] += lon
        a[2] += 1
        a[3] += lat * lat
        a[4] += lon * lon

    with zipfile.ZipFile(zips[0]) as z:
        with z.open(z.namelist()[0]) as bruto:
            texto = io.TextIOWrapper(bruto, encoding="utf-8", errors="replace")
            cabecalho = next(texto).rstrip("\r\n").split(";")
            for linha in texto:
                c = linha.rstrip("\r\n").split(";")
                mun = c[C_MUN]
                if mun not in muns:
                    continue
                try:
                    lat, lon = float(c[C_LAT]), float(c[C_LON])
                except (ValueError, IndexError):
                    continue
                somar(acc_g4, mun, lat, lon)
                cep = c[C_CEP]
                if (mun, cep) not in ceps:
                    continue
                somar(acc_g3, (mun, cep), lat, lon)
                logr = nz.logradouro_cnefe(c[C_TIPO], c[C_TITULO], c[C_NOME])
                somar(acc_g2, (mun, cep, logr), lat, lon)
                num = nz.normalizar_numero(c[C_NUM])
                if num:
                    somar(acc_g1, (mun, cep, logr, num), lat, lon)
                    if (mun, cep, logr, num) in enderecos:
                        linhas_g1[(mun, cep, logr, num)].append(c)

    def media(acc, chave):
        a = acc.get(chave)
        return (round(a[0] / a[2], 6), round(a[1] / a[2], 6), a[2], dispersao_m(a)) if a and a[2] else None

    saida = []
    for e, (mun, cep, logr, num) in zip(entidades, ks):
        achado, nivel, chave_g1 = None, "", None
        if not mun:
            nivel = "sem_municipio"
        else:
            if cep and logr and num:
                chave_g1 = (mun, cep, logr, num)
                achado, nivel = media(acc_g1, chave_g1), "G1"
            if not achado and cep and logr:
                achado, nivel = media(acc_g2, (mun, cep, logr)), "G2"
            if not achado and cep and not nz.cep_generico(cep):
                achado, nivel = media(acc_g3, (mun, cep)), "G3"
            if not achado:
                achado, nivel = media(acc_g4, mun), "G4"
            if not achado:
                nivel = "sem_cnefe"
        e = dict(e)
        e["lat"], e["lon"], e["cnefe_n"], e["cnefe_dispersao_m"] = achado if achado else ("", "", 0, "")
        e["nivel_geo"] = nivel
        e["cnefe_similaridade_nome"] = ""
        linha_cnefe = None
        if not achado:
            e["cnefe_juncao"] = "sem_cnefe"
        elif nivel == "G1":
            candidatas = linhas_g1.get(chave_g1, [])
            if len(candidatas) == 1:
                linha_cnefe = candidatas[0]
                e["cnefe_juncao"] = "linha_unica"
            else:
                linha_cnefe, sim = escolher_representante(candidatas, (e.get("nome_fantasia", ""), e.get("razao_social", "")))
                e["cnefe_juncao"] = "linha_representativa"
                e["cnefe_similaridade_nome"] = sim
            if e["cnefe_juncao"] == "linha_unica":
                e["cnefe_similaridade_nome"] = escolher_representante([linha_cnefe], (e.get("nome_fantasia", ""), e.get("razao_social", "")))[1]
        else:
            e["cnefe_juncao"] = "media_sem_linha"
        for i, nome in enumerate(cabecalho):
            e["cnefe_" + nome.lower()] = linha_cnefe[i] if linha_cnefe and i < len(linha_cnefe) else ""
        saida.append(e)
    return uf, saida, cabecalho, ""


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("entrada", type=Path, help="CSV com ';' e colunas logradouro, numero, cep, uf, codigo_ibge")
    p.add_argument("--filtro", action="append", default=[], help="coluna=valor (pode repetir)")
    p.add_argument("--ufs", nargs="*", help="so estas UFs (teste)")
    p.add_argument("--processos", type=int, default=8, help="UFs em paralelo (default 8)")
    args = p.parse_args()

    inicio = time.time()
    with open(args.entrada, encoding="utf-8", newline="") as f:
        leitor = csv.DictReader(f, delimiter=";")
        colunas = list(leitor.fieldnames)
        linhas = list(leitor)
    for filtro in args.filtro:
        coluna, valor = filtro.split("=", 1)
        linhas = [x for x in linhas if x[coluna] == valor]
    if args.ufs:
        ufs = {u.upper() for u in args.ufs}
        linhas = [x for x in linhas if x["uf"] in ufs]
    print("{} entidades para geocodificar".format(len(linhas)))

    por_uf = defaultdict(list)
    for x in linhas:
        por_uf[x["uf"]].append(x)
    # UFs grandes primeiro, para o paralelismo render
    tarefas = sorted(((uf, ents) for uf, ents in por_uf.items() if uf in UF_CODIGO),
                     key=lambda t: -len(t[1]))
    fora = [x for uf, ents in por_uf.items() if uf not in UF_CODIGO for x in ents]

    resultado = []
    cabecalho_cnefe = []
    with ProcessPoolExecutor(max_workers=args.processos) as ex:
        for uf, saida, cabecalho, aviso in ex.map(geocodificar_uf, tarefas):
            cabecalho_cnefe = cabecalho_cnefe or cabecalho
            resultado.extend(saida)
            niveis = Counter(e["nivel_geo"] for e in saida)
            print("  {} {:>6} entidades  {}{}".format(uf, len(saida), dict(sorted(niveis.items())),
                                                     "  " + aviso if aviso else ""))
    for x in fora:
        x = dict(x, lat="", lon="", cnefe_n=0, cnefe_dispersao_m="", nivel_geo="uf_invalida",
                 cnefe_juncao="sem_cnefe", cnefe_similaridade_nome="")
        resultado.append(x)

    sufixo = "_geo"
    if args.ufs:
        sufixo += "_" + "_".join(sorted(u.upper() for u in args.ufs))
    arq = args.entrada.with_name(args.entrada.stem + sufixo + ".csv")
    with open(arq, "w", encoding="utf-8", newline="") as f:
        extras = ["lat", "lon", "nivel_geo", "cnefe_juncao", "cnefe_n", "cnefe_dispersao_m", "cnefe_similaridade_nome"]
        cnefe = ["cnefe_" + n.lower() for n in cabecalho_cnefe]
        w = csv.DictWriter(f, fieldnames=colunas + extras + cnefe, delimiter=";", restval="")
        w.writeheader()
        w.writerows(resultado)

    total = Counter(e["nivel_geo"] for e in resultado)
    por_uf_nivel = defaultdict(Counter)
    for e in resultado:
        por_uf_nivel[e["uf"]][e["nivel_geo"]] += 1
    resumo = {
        "entrada": str(args.entrada),
        "filtros": args.filtro,
        "entidades": len(resultado),
        "por_nivel": dict(sorted(total.items())),
        "por_nivel_pct": {k: round(100 * v / len(resultado), 1) for k, v in sorted(total.items())} if resultado else {},
        "por_juncao": dict(sorted(Counter(e["cnefe_juncao"] for e in resultado).items())),
        "especie_da_linha_juntada": dict(sorted(Counter(e.get("cnefe_cod_especie", "") for e in resultado
                                                        if e["cnefe_juncao"].startswith("linha")).items())),
        "dispersao_m_mediana_por_nivel": {
            n: sorted(int(e["cnefe_dispersao_m"]) for e in resultado if e["nivel_geo"] == n)[
                len([1 for e in resultado if e["nivel_geo"] == n]) // 2]
            for n in ("G1", "G2", "G3", "G4") if any(e["nivel_geo"] == n for e in resultado)},
        "por_uf": {uf: dict(sorted(c.items())) for uf, c in sorted(por_uf_nivel.items())},
        "minutos": round((time.time() - inicio) / 60, 1),
    }
    arq_resumo = arq.with_name(arq.stem + "_resumo.json")
    arq_resumo.write_text(json.dumps(resumo, ensure_ascii=False, indent=1), encoding="utf-8")
    print("\nSaida:  {}\nResumo: {}".format(arq, arq_resumo))
    print("Por nivel: {}".format(resumo["por_nivel_pct"]))
    print("Juncao com o CNEFE: {}".format(resumo["por_juncao"]))
    print("Especie da linha juntada: {}".format(resumo["especie_da_linha_juntada"]))
    print("Dispersao mediana (m) por nivel: {}".format(resumo["dispersao_m_mediana_por_nivel"]))


if __name__ == "__main__":
    main()
