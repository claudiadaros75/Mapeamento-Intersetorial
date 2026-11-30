#!/usr/bin/env python3
"""Extrai do CNPJ da Receita Federal as entidades de assistencia social.

Alternativa provisoria ao CNEAS do MDS enquanto o VIS DATA esta fora do ar
(ver docs/plotando-entidades-assistencias.org, secao "Fonte 1: Receita Federal").
NAO e o CNEAS: a Receita nao sabe se a entidade esta inscrita no conselho de
assistencia social. E o universo aproximado: organizacoes privadas sem fins
lucrativos, ativas, cuja atividade (CNAE principal ou secundaria) e de
assistencia social.

Fonte: repositorio publico da Receita (Nextcloud do SERPRO), pasta
Dados/Cadastros/CNPJ/AAAA-MM. Arquivos usados:

  Estabelecimentos0..9.zip  endereco, CEP, municipio, CNAE, situacao  (~5,5 GB)
  Empresas0..9.zip          razao social e natureza juridica          (~1,4 GB)
  Municipios.zip            codigo de municipio da Receita -> nome     (pequeno)

Como o disco e curto, cada ZIP e baixado, lido em fluxo (sem descompactar)
e apagado em seguida (use --manter-zip para guardar). O pico de espaco e o
maior ZIP, Estabelecimentos0 (~2,3 GB).

Etapas:
  1. Empresas: guarda razao social e natureza juridica dos CNPJ basicos que
     sao associacao, fundacao privada ou organizacao religiosa (as OSCs).
  2. Estabelecimentos, uma passagem so, olhando apenas os CNPJ basicos de OSC:
     (a) guarda as linhas ativas (situacao 02) com CNAE de assistencia social,
         principal ou secundario -> arquivo por ESTABELECIMENTO;
     (b) grava a linha da MATRIZ de cada OSC num temporario em disco.
  3. Organizacoes: para cada CNPJ basico com algum estabelecimento em (a),
     pega a matriz de (b) -> arquivo por ORGANIZACAO (o ponto fica na sede).
  4. Municipio: o codigo da Receita (tabela do SIAFI/TOM) NAO e o do IBGE.
     Converte por UF + nome normalizado contra a malha municipal do IBGE e
     guarda os dois (municipio_rfb e codigo_ibge).

Saidas em data/receita_cnpj/:
  assistencia_social_AAAA-MM.csv               um estabelecimento por linha
  assistencia_social_organizacoes_AAAA-MM.csv  uma organizacao por linha (sede)
  assistencia_social_AAAA-MM_resumo.json       contagens da execucao

Telefone e e-mail ficam de fora de proposito: nao servem ao mapa e podem
ser dados pessoais.

Uso:
    python3 scripts/commands/receita_cnpj__extrair_assistencia_social.py
    python3 ... --mes 2026-10
    python3 ... --partes 9          # so Estabelecimentos9/Empresas9 (teste)
    python3 ... --ampliado          # inclui CNAEs de saude/cuidado (87.1, 87.2)
    python3 ... --manter-zip
"""

import argparse
import csv
import io
import json
import time
import unicodedata
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent.parent
DESTINO = RAIZ / "data" / "receita_cnpj"
MALHA_MUNICIPIOS = RAIZ / "data" / "ibge_malha_municipal" / "geojsonfiles" / "BR_municipios_2024_minima.geojson"

# Endereco WebDAV publico do compartilhamento da Receita (o mesmo que a
# pagina https://arquivos.receitafederal.gov.br/index.php/s/gn672Ad4CF8N6TK
# usa por tras). Nao exige login.
COMPARTILHAMENTO = "gn672Ad4CF8N6TK"
BASE_URL = "https://arquivos.receitafederal.gov.br/public.php/dav/files/{}/Dados/Cadastros/CNPJ".format(COMPARTILHAMENTO)

# CNAE 2.3, conferidos no Cnaes.zip de 2026-11.
CNAES_ASSISTENCIA = {
    "8800600": "Servicos de assistencia social sem alojamento",
    "8730101": "Orfanatos",
    "8730102": "Albergues assistenciais",
    "8730199": "Assistencia social em residencias coletivas e particulares n.e.",
}
# Com --ampliado: cuidado de idosos, deficiencia e saude mental, que tambem
# aparecem no CNEAS mas misturam muitas clinicas privadas com fins lucrativos.
CNAES_AMPLIADO = {
    "8711502": "Instituicoes de longa permanencia para idosos",
    "8711503": "Assistencia a deficientes fisicos, imunodeprimidos e convalescentes",
    "8711504": "Centros de apoio a pacientes com cancer e com AIDS",
    "8720401": "Centros de assistencia psicossocial",
    "8720499": "Assistencia psicossocial a portadores de disturbios psiquicos etc.",
}

# Naturezas juridicas (Naturezas.zip). O CNEAS so aceita organizacoes da
# sociedade civil; as publicas (CRAS, CREAS) estao em outro cadastro.
NATUREZAS_OSC = {
    "3999": "Associacao Privada",
    "3069": "Fundacao Privada",
    "3220": "Organizacao Religiosa",
}

SITUACAO_ATIVA = "02"

# Codigo de municipio da Receita -> IBGE quando o nome nao bate com a malha
# (nome antigo ou grafia diferente). Conferido em 2026-11-23: dos 5.572
# municipios da tabela da Receita, so estes 16 (e "EXTERIOR") nao batiam por nome.
MUNICIPIO_RFB_PARA_IBGE = {
    "0315": "1400605",  # SAO LUIZ -> Sao Luiz do Anaua (RR)
    "0345": "1708254",  # FORTALEZA DO TABOCAO -> Tabocao (TO)
    "0377": "1502954",  # ELDORADO DOS CARAJAS -> Eldorado do Carajas (PA)
    "0529": "1506500",  # SANTA ISABEL DO PARA -> Santa Izabel do Para (PA)
    "1623": "2401206",  # ARES -> Arez (RN)
    "1703": "2405306",  # BOA SAUDE -> Januario Cicco (RN)
    "3005": "2922250",  # MUQUEM DE SAO FRANCISCO -> Muquem do Sao Francisco (BA)
    "3101": "2800100",  # AMPARO DE SAO FRANCISCO -> Amparo do Sao Francisco (SE)
    "4049": "3102506",  # AMPARO DA SERRA -> Amparo do Serra (MG)
    "4177": "3108909",  # BRASOPOLIS -> Brazopolis (MG)
    "5875": "3303807",  # PARATI -> Paraty (RJ)
    "8251": "4212809",  # BALNEARIO DE PICARRAS -> Balneario Picarras (SC)
    "8845": "4317103",  # SANTANA DO LIVRAMENTO -> Sant'Ana do Livramento (RS)
    "9155": "5107800",  # SANTO ANTONIO DO LEVERGER -> Santo Antonio de Leverger (MT)
    "9321": "1706001",  # COUTO DE MAGALHAES -> Couto Magalhaes (TO)
    "9691": "1720499",  # SAO VALERIO DA NATIVIDADE -> Sao Valerio (TO)
    # Achado na execucao completa de 2026-11: o nome bate com Santa Teresinha (PB),
    # mas na Bahia o IBGE grafa "Santa Terezinha".
    "3869": "2928505",  # SANTA TERESINHA (BA) -> Santa Terezinha (BA)
}

# Layout oficial (Documentos/ do compartilhamento). Os CSVs nao tem cabecalho.
E_CNPJ_BASICO, E_ORDEM, E_DV, E_MATRIZ = 0, 1, 2, 3
E_FANTASIA, E_SITUACAO, E_INICIO = 4, 5, 10
E_CNAE1, E_CNAE2 = 11, 12
E_TIPO_LOGR, E_LOGR, E_NUM, E_COMPL, E_BAIRRO, E_CEP, E_UF, E_MUN = 13, 14, 15, 16, 17, 18, 19, 20
EMP_CNPJ_BASICO, EMP_RAZAO, EMP_NATUREZA = 0, 1, 2

BLOCO = 1024 * 1024
TIMEOUT_S = 60
TENTATIVAS = 5


def baixar(mes: str, nome: str, pasta: Path) -> Path:
    """Baixa um arquivo da pasta do mes, retomando de .part se a conexao cair."""
    pasta.mkdir(parents=True, exist_ok=True)
    final = pasta / nome
    if final.exists():
        print("  ja existe: {}".format(final.name))
        return final
    parcial = final.with_suffix(final.suffix + ".part")
    url = "{}/{}/{}".format(BASE_URL, mes, nome)
    for tentativa in range(1, TENTATIVAS + 1):
        inicio = parcial.stat().st_size if parcial.exists() else 0
        pedido = urllib.request.Request(url, headers={"User-Agent": "georef-artifacts"})
        if inicio:
            pedido.add_header("Range", "bytes={}-".format(inicio))
        try:
            with urllib.request.urlopen(pedido, timeout=TIMEOUT_S) as resp:
                if inicio and resp.status != 206:
                    inicio = 0  # servidor ignorou o Range: recomeca
                total = inicio + int(resp.headers.get("Content-Length") or 0)
                with open(parcial, "ab" if inicio else "wb") as f:
                    baixado = inicio
                    while True:
                        bloco = resp.read(BLOCO)
                        if not bloco:
                            break
                        f.write(bloco)
                        baixado += len(bloco)
                        if total:
                            print("\r  {} {:5.1f}% de {:.0f} MB".format(nome, 100 * baixado / total, total / BLOCO), end="")
            print()
            parcial.rename(final)
            return final
        except (urllib.error.URLError, TimeoutError, ConnectionError) as erro:
            print("\n  falha ({}), tentativa {}/{}".format(erro, tentativa, TENTATIVAS))
            time.sleep(5 * tentativa)
    raise SystemExit("nao foi possivel baixar {}".format(url))


def linhas_do_zip(caminho: Path):
    """Le o CSV unico de dentro do ZIP, em fluxo, como listas de campos."""
    with zipfile.ZipFile(caminho) as z:
        with z.open(z.namelist()[0]) as bruto:
            texto = io.TextIOWrapper(bruto, encoding="latin-1", newline="")
            yield from csv.reader(texto, delimiter=";", quotechar='"')


def normalizar_nome(nome: str) -> str:
    """Remove acentos, apostrofos e hifens para comparar nomes de municipio."""
    s = unicodedata.normalize("NFKD", nome).encode("ascii", "ignore").decode().upper()
    for c in "'`-.":
        s = s.replace(c, " ")
    return " ".join(s.split())


def tabela_ibge():
    """(UF, nome normalizado) -> codigo IBGE de 7 digitos, a partir da malha."""
    malha = json.loads(MALHA_MUNICIPIOS.read_text(encoding="utf-8"))
    return {
        (f["properties"]["sigla_uf"], normalizar_nome(f["properties"]["nome"])): f["properties"]["codarea"]
        for f in malha["features"]
    }


def municipio_ibge(ibge, municipios_rfb, uf, cod_rfb):
    """Codigo IBGE de 7 digitos para o municipio da Receita ('' se nao achar)."""
    nome = municipios_rfb.get(cod_rfb, "")
    return nome, MUNICIPIO_RFB_PARA_IBGE.get(cod_rfb) or ibge.get((uf, normalizar_nome(nome)), "")


def endereco(c):
    """Campos de endereco de uma linha de Estabelecimentos."""
    return {
        "logradouro": " ".join(x for x in (c[E_TIPO_LOGR], c[E_LOGR]) if x),
        "numero": c[E_NUM],
        "complemento": c[E_COMPL],
        "bairro": c[E_BAIRRO],
        "cep": c[E_CEP],
        "uf": c[E_UF],
        "municipio_rfb": c[E_MUN],
    }


COLUNAS_ESTAB = ["cnpj", "cnpj_basico", "razao_social", "nome_fantasia", "matriz_filial",
                 "natureza_juridica", "natureza_descricao", "cnae", "cnae_descricao", "cnae_onde",
                 "inicio_atividade", "logradouro", "numero", "complemento", "bairro", "cep", "uf",
                 "municipio_rfb", "municipio", "codigo_ibge"]

COLUNAS_ORG = ["cnpj_basico", "cnpj_matriz", "razao_social", "nome_fantasia", "natureza_juridica",
               "natureza_descricao", "cnae", "cnae_descricao", "cnae_onde",
               "n_estabelecimentos_assistencia", "n_filiais_assistencia", "matriz_situacao",
               "matriz_tem_cnae_assistencia", "inicio_atividade", "logradouro", "numero",
               "complemento", "bairro", "cep", "uf", "municipio_rfb", "municipio", "codigo_ibge"]

SITUACOES = {"01": "nula", "02": "ativa", "03": "suspensa", "04": "inapta", "08": "baixada"}


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--mes", default="2026-11", help="pasta mensal da Receita (AAAA-MM)")
    p.add_argument("--partes", default="0123456789", help="quais arquivos 0..9 processar (teste: --partes 9)")
    p.add_argument("--ampliado", action="store_true", help="inclui CNAEs de cuidado/saude (87.1 e 87.2)")
    p.add_argument("--manter-zip", action="store_true", help="nao apaga os ZIPs depois de ler")
    args = p.parse_args()

    inicio_execucao = time.time()
    cnaes = dict(CNAES_ASSISTENCIA)
    if args.ampliado:
        cnaes.update(CNAES_AMPLIADO)
    pasta_zip = DESTINO / "zipfiles" / args.mes
    DESTINO.mkdir(parents=True, exist_ok=True)
    sufixo = "_ampliado" if args.ampliado else ""
    if args.partes != "0123456789":
        sufixo += "_partes" + args.partes
        print("AVISO: com --partes parcial, Empresas e Estabelecimentos de partes diferentes nao se encontram;"
              " o resultado e so um teste.")

    def descartar(caminho: Path) -> None:
        if not args.manter_zip:
            caminho.unlink()

    print("Municipios da Receita")
    z = baixar(args.mes, "Municipios.zip", pasta_zip)
    municipios_rfb = {linha[0]: linha[1] for linha in linhas_do_zip(z)}
    ibge = tabela_ibge()

    # Etapa 1: Empresas -> OSCs
    print("Etapa 1: Empresas (natureza juridica de OSC)")
    osc = {}  # cnpj_basico -> (razao social, natureza)
    for parte in args.partes:
        z = baixar(args.mes, "Empresas{}.zip".format(parte), pasta_zip)
        for c in linhas_do_zip(z):
            if c[EMP_NATUREZA] in NATUREZAS_OSC:
                osc[c[EMP_CNPJ_BASICO]] = (c[EMP_RAZAO], c[EMP_NATUREZA])
        print("  {} CNPJ basicos de OSC ate aqui".format(len(osc)))
        descartar(z)

    # Etapa 2: Estabelecimentos -> unidades com CNAE + matrizes das OSCs
    print("Etapa 2: Estabelecimentos (uma passagem)")
    tmp_matrizes = DESTINO / "tmp_matrizes_osc_{}{}.csv".format(args.mes, sufixo)
    unidades = []
    lidos = n_matrizes = 0
    with open(tmp_matrizes, "w", encoding="utf-8", newline="") as ftmp:
        wtmp = csv.writer(ftmp, delimiter=";")
        for parte in args.partes:
            z = baixar(args.mes, "Estabelecimentos{}.zip".format(parte), pasta_zip)
            for c in linhas_do_zip(z):
                lidos += 1
                basico = c[E_CNPJ_BASICO]
                if basico not in osc:
                    continue
                if c[E_MATRIZ] == "1":
                    wtmp.writerow(c[:21])
                    n_matrizes += 1
                if c[E_SITUACAO] != SITUACAO_ATIVA:
                    continue
                principal = c[E_CNAE1]
                secundarios = [s for s in c[E_CNAE2].split(",") if s]
                if principal in cnaes:
                    cnae, onde = principal, "principal"
                else:
                    cnae = next((s for s in secundarios if s in cnaes), None)
                    onde = "secundario"
                    if cnae is None:
                        continue
                razao, natureza = osc[basico]
                u = {
                    "cnpj": basico + c[E_ORDEM] + c[E_DV],
                    "cnpj_basico": basico,
                    "razao_social": razao,
                    "nome_fantasia": c[E_FANTASIA],
                    "matriz_filial": "matriz" if c[E_MATRIZ] == "1" else "filial",
                    "natureza_juridica": natureza,
                    "natureza_descricao": NATUREZAS_OSC[natureza],
                    "cnae": cnae,
                    "cnae_descricao": cnaes[cnae],
                    "cnae_onde": onde,
                    "inicio_atividade": c[E_INICIO],
                }
                u.update(endereco(c))
                u["municipio"], u["codigo_ibge"] = municipio_ibge(ibge, municipios_rfb, u["uf"], u["municipio_rfb"])
                unidades.append(u)
            print("  {} linhas lidas, {} estabelecimentos de assistencia, {} matrizes de OSC".format(
                lidos, len(unidades), n_matrizes))
            descartar(z)

    arq_estab = DESTINO / "assistencia_social_{}{}.csv".format(args.mes, sufixo)
    with open(arq_estab, "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=COLUNAS_ESTAB, delimiter=";")
        w.writeheader()
        w.writerows(unidades)

    # Etapa 3: uma linha por organizacao, na sede
    print("Etapa 3: organizacoes (endereco da matriz)")
    por_org = {}
    for u in unidades:
        g = por_org.setdefault(u["cnpj_basico"], {"n": 0, "filiais": 0, "principal": None, "qualquer": u, "matriz": False})
        g["n"] += 1
        g["filiais"] += u["matriz_filial"] == "filial"
        g["matriz"] |= u["matriz_filial"] == "matriz"
        if u["cnae_onde"] == "principal" and g["principal"] is None:
            g["principal"] = u
    organizacoes = []
    sem_matriz = 0
    with open(tmp_matrizes, encoding="utf-8", newline="") as ftmp:
        for c in csv.reader(ftmp, delimiter=";"):
            g = por_org.get(c[E_CNPJ_BASICO])
            if g is None:
                continue
            ref = g["principal"] or g["qualquer"]
            razao, natureza = osc[c[E_CNPJ_BASICO]]
            o = {
                "cnpj_basico": c[E_CNPJ_BASICO],
                "cnpj_matriz": c[E_CNPJ_BASICO] + c[E_ORDEM] + c[E_DV],
                "razao_social": razao,
                "nome_fantasia": c[E_FANTASIA],
                "natureza_juridica": natureza,
                "natureza_descricao": NATUREZAS_OSC[natureza],
                "cnae": ref["cnae"],
                "cnae_descricao": ref["cnae_descricao"],
                "cnae_onde": ref["cnae_onde"],
                "n_estabelecimentos_assistencia": g["n"],
                "n_filiais_assistencia": g["filiais"],
                "matriz_situacao": SITUACOES.get(c[E_SITUACAO], c[E_SITUACAO]),
                "matriz_tem_cnae_assistencia": "sim" if g["matriz"] else "nao",
                "inicio_atividade": c[E_INICIO],
            }
            o.update(endereco(c))
            o["municipio"], o["codigo_ibge"] = municipio_ibge(ibge, municipios_rfb, o["uf"], o["municipio_rfb"])
            organizacoes.append(o)
            g["achou_matriz"] = True
    sem_matriz = sum(1 for g in por_org.values() if not g.get("achou_matriz"))
    tmp_matrizes.unlink()

    arq_org = DESTINO / "assistencia_social_organizacoes_{}{}.csv".format(args.mes, sufixo)
    with open(arq_org, "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=COLUNAS_ORG, delimiter=";")
        w.writeheader()
        w.writerows(organizacoes)

    # Resumo
    def contar(linhas, chave):
        r = {}
        for x in linhas:
            r[x[chave]] = r.get(x[chave], 0) + 1
        return dict(sorted(r.items(), key=lambda kv: -kv[1]))

    ativas = [o for o in organizacoes if o["matriz_situacao"] == "ativa"]
    resumo = {
        "mes": args.mes,
        "partes": args.partes,
        "ampliado": args.ampliado,
        "estabelecimentos_lidos": lidos,
        "cnpj_basicos_osc": len(osc),
        "estabelecimentos_assistencia": len(unidades),
        "estabelecimentos_por_cnae": contar(unidades, "cnae"),
        "estabelecimentos_por_onde": contar(unidades, "cnae_onde"),
        "organizacoes": len(organizacoes),
        "organizacoes_matriz_ativa": len(ativas),
        "organizacoes_por_situacao_da_matriz": contar(organizacoes, "matriz_situacao"),
        "organizacoes_sem_linha_de_matriz": sem_matriz,
        "organizacoes_ativas_por_natureza": contar(ativas, "natureza_descricao"),
        "organizacoes_ativas_por_onde": contar(ativas, "cnae_onde"),
        "organizacoes_ativas_por_uf": contar(ativas, "uf"),
        "organizacoes_sem_codigo_ibge": sum(1 for o in organizacoes if not o["codigo_ibge"]),
        "municipios_sem_codigo_ibge": sorted({(o["uf"], o["municipio"]) for o in organizacoes if not o["codigo_ibge"]}),
        "minutos": round((time.time() - inicio_execucao) / 60, 1),
    }
    arq_resumo = DESTINO / "assistencia_social_{}{}_resumo.json".format(args.mes, sufixo)
    arq_resumo.write_text(json.dumps(resumo, ensure_ascii=False, indent=1), encoding="utf-8")

    print("\nEstabelecimentos: {} em {}".format(len(unidades), arq_estab.relative_to(RAIZ)))
    print("Organizacoes:      {} em {} ({} com matriz ativa)".format(len(organizacoes), arq_org.relative_to(RAIZ), len(ativas)))
    print("Resumo:            {}".format(arq_resumo.relative_to(RAIZ)))
    for k in ("organizacoes_por_situacao_da_matriz", "organizacoes_ativas_por_natureza", "organizacoes_ativas_por_onde"):
        print("  {}: {}".format(k, resumo[k]))
    print("  organizacoes sem codigo IBGE: {}".format(resumo["organizacoes_sem_codigo_ibge"]))


if __name__ == "__main__":
    main()
