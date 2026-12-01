#!/usr/bin/env python3
"""Baixa o "Levantamento de dados sobre Infraestruturas de esporte" (Ministerio do Esporte).

Conjunto de dados abertos do Ministerio do Esporte (MEsp), licenca Creative
Commons Atribuicao (CC BY):
  https://dados.gov.br/dados/conjuntos-dados/levantamento-de-dados-sobre-infraestruturas-de-esporte

O que e: infraestruturas de esporte, educacao, saude e assistencia social nos
municipios/territorios CANDIDATOS ao projeto piloto da Rede de Desenvolvimento
do Esporte. NAO e um inventario nacional: em 2026-12 sao 16 territorios em 9 UFs.
Cada linha tem LATITUDE e LONGITUDE.

Os arquivos nao estao no dados.gov.br, e sim num SharePoint do governo
(mdsgov.sharepoint.com). O link de compartilhamento so entrega o arquivo depois
de abrir uma sessao (cookie FedAuth): por isso o script primeiro abre o link e
depois pede ?download=1 com o mesmo cookie. Links expirados sao avisados e
pulados. Como a API do dados.gov.br pede login, os links ficam listados aqui
(RECURSOS), copiados da pagina do conjunto em 2026-12-01; se o MEsp trocar os
arquivos, atualize a lista ou use --url.

Grava:
  data/esporte_infraestrutura/bruto/AAAA-MM-DD/   planilhas e dicionario como vieram
                                                  (fora do git; refeitos pelo script)
  data/esporte_infraestrutura/infraestruturas_esporte_AAAA-MM-DD.csv
                                                  a planilha mais recente, UTF-8, virgula
  data/esporte_infraestrutura/resumo_AAAA-MM-DD.json
  data/esporte_infraestrutura/sobre_os_dados.org  fonte, licenca, como citar, limites

So biblioteca padrao.

Uso:
    python3 scripts/commands/esporte_infraestrutura__baixar_dados.py
    python3 ... --url "https://mdsgov.sharepoint.com/:x:/s/.../ID" --titulo "4º trimestre 2026"
"""

import argparse
import csv
import datetime as dt
import http.cookiejar
import io
import json
import re
import unicodedata
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from collections import Counter
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
SAIDA = RAIZ / "data" / "esporte_infraestrutura"
PAGINA = "https://dados.gov.br/dados/conjuntos-dados/levantamento-de-dados-sobre-infraestruturas-de-esporte"
LICENCA = "Creative Commons Atribuição (CC BY)"
LICENCA_URL = "https://opendefinition.org/licenses/cc-by/"
CONTATO = "dproj@esporte.gov.br"

SP = "https://mdsgov.sharepoint.com/:{t}:/s/cgti.dadosabertos.mesp/{id}"
# (titulo, tipo, url) na ordem da pagina do dados.gov.br; a ultima planilha e a mais recente
RECURSOS = [
    ("Dicionário de dados", "pdf", SP.format(t="b", id="IQCIrYswJDqgS6ovFUrV-qNIAVW_YsIQFsUlsIX2D7LJVFU")),
    ("4º trimestre 2025", "xlsx", SP.format(t="x", id="EaQkc_x6TbZOoqHq1fSBhTUBHr2Q0zeF-_NF7D_ZL1p3Sw")),
    ("1º trimestre 2026", "xlsx", SP.format(t="x", id="IQCnw6lF_igpSIhVdIQnjNvrAY3fuDaxyGySKUfyxnuP7Dc")),
    ("2º trimestre 2026", "xlsx", SP.format(t="x", id="IQCWZtff3L4lRZVHXKAFhgZjAa7MH0Tc4vcmCgaZiltCM7g")),
    ("3º trimestre 2026", "xlsx", SP.format(t="x", id="IQD4GydN1I4PQ4sNF0E9kNzbAepxyDxefj5hSzlpwfZ5bBM")),
]
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140 Safari/537.36"

COLUNAS = ["id", "territorio", "cnpj", "cidade", "uf", "area_atuacao", "entidade_responsavel",
           "nome", "cnae", "setor", "natureza_juridica", "tipo_infraestrutura", "tem_estrutura_esportiva",
           "tipo_propriedade", "logradouro", "numero", "complemento", "bairro", "cep",
           "lat", "lon", "coord_no_brasil", "endereco_completo"]
ORIGEM = {"territorio": "TERRITORIO", "cnpj": "CNPJ", "cidade": "CIDADE", "uf": "ESTADO",
          "area_atuacao": "AREA DE ATUACAO", "entidade_responsavel": "ENTIDADE RESPONSAVEL",
          "nome": "NOME DA INFRAESTRUTURA", "cnae": "CNAE", "setor": "SETOR",
          "natureza_juridica": "NATUREZA JURÍDICA", "tipo_infraestrutura": "TIPO DE INFRAESTUTURA",
          "tipo_propriedade": "TIPO DE PROPRIEDADE", "logradouro": "LOGRADOURO", "numero": "NUMERO",
          "complemento": "COMPLEMENTO", "bairro": "BAIRRO", "cep": "CEP",
          "endereco_completo": "ENDERECO COMPLETO"}


def baixar_sharepoint(url):
    """Abre o link (cria a sessao) e baixa com ?download=1. Devolve bytes ou None."""
    jar = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    op.addheaders = [("User-Agent", UA)]
    op.open(url, timeout=60).read()
    with op.open(url + "?download=1", timeout=180) as r:
        dados, tipo = r.read(), r.headers.get("Content-Type", "")
    if "html" in tipo or dados[:4] not in (b"PK\x03\x04", b"%PDF"):
        return None  # pagina de login ou "O link expirou"
    return dados


# ------------------------------------------------------------------ leitor de xlsx (stdlib)
NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"


def ler_xlsx(dados, aba=0):
    z = zipfile.ZipFile(io.BytesIO(dados))
    ss = []
    if "xl/sharedStrings.xml" in z.namelist():
        ss = ["".join(t.text or "" for t in si.iter(NS + "t"))
              for si in ET.fromstring(z.read("xl/sharedStrings.xml")).iter(NS + "si")]

    def col(ref):
        n = 0
        for ch in re.match(r"[A-Z]+", ref).group(0):
            n = n * 26 + ord(ch) - 64
        return n - 1

    linhas = []
    for r in ET.fromstring(z.read(f"xl/worksheets/sheet{aba + 1}.xml")).iter(NS + "row"):
        d = {}
        for c in r.iter(NS + "c"):
            v, t = c.find(NS + "v"), c.get("t")
            if t == "inlineStr":
                val = "".join(x.text or "" for x in c.iter(NS + "t"))
            elif v is None:
                val = ""
            elif t == "s":
                val = ss[int(v.text)]
            else:
                val = v.text
            d[col(c.get("r"))] = val
        linhas.append([d.get(i, "") for i in range(max(d) + 1)] if d else [])
    return linhas


def num(v):
    try:
        return float(str(v).strip().replace(",", "."))
    except ValueError:
        return None


def limpo(v):
    return " ".join(str(v or "").split())


def texto_sobre(r):
    return f"""\
* Situação como dado aberto

*É dado aberto formal*: catalogado no Portal Brasileiro de Dados Abertos, com
licença explícita e dicionário de dados.

- Publicador: Ministério do Esporte (MEsp), Diretoria de Projetos ({CONTATO}).
- Licença: *{LICENCA}* ({LICENCA_URL}). Permite copiar, redistribuir e
  adaptar, inclusive para fins comerciais, desde que se cite a fonte.
- Catálogo: {PAGINA}
- Planilha usada: {r['arquivo_usado']}.

*Problema de acesso*: os arquivos ficam num SharePoint do governo, não no
dados.gov.br. O link só baixa depois de abrir uma sessão no SharePoint, e
links podem expirar. Situação dos recursos em {r['data_extracao']}:
{r['recursos_status']}.

* O que o conjunto cobre (limite importante)
Não é um inventário nacional de equipamentos esportivos. São as infraestruturas
de esporte, educação, saúde e assistência social levantadas nos {r['territorios']}
territórios candidatos ao projeto piloto da Rede de Desenvolvimento do Esporte,
em {r['ufs']} UFs.
- {r['total']} locais; {r['com_estrutura']} com estrutura esportiva e
  {r['sem_estrutura']} marcados como "SEM ESTRUTURA ESPORTIVA" (escolas, unidades de
  saúde etc. sem quadra ou campo).

* Coordenadas geográficas
- Colunas LATITUDE e LONGITUDE da planilha (graus decimais, segundo o dicionário).
- {r['coord_no_brasil']} de {r['total']} com coordenada válida no Brasil.

* Como citar
"Ministério do Esporte. Levantamento de dados sobre Infraestruturas de esporte
({r['arquivo_usado']}). Portal Brasileiro de Dados Abertos, licença {LICENCA}.
Dados obtidos em {r['data_extracao']}: {PAGINA}".

* O que foi alterado em relação ao original
- Só a aba "Levantamento Infraestrutura"; espaços repetidos removidos; nomes de
  colunas em minúsculas; LATITUDE/LONGITUDE viraram lat/lon numéricos.
- Novas colunas: id (número da linha na planilha), tem_estrutura_esportiva,
  coord_no_brasil. A coluna LOCALIZAÇÃO (lat e lon juntos) foi descartada.
"""


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--url", help="link do SharePoint de uma planilha nova (usa no lugar da lista)")
    ap.add_argument("--titulo", default="planilha informada em --url")
    a = ap.parse_args()
    hoje = dt.date.today().isoformat()
    recursos = RECURSOS[:1] + [(a.titulo, "xlsx", a.url)] if a.url else RECURSOS

    bruto = SAIDA / "bruto" / hoje
    bruto.mkdir(parents=True, exist_ok=True)
    status, ultima = [], None
    for titulo, tipo, url in recursos:
        dados = baixar_sharepoint(url)
        if dados is None:
            print(f"  {titulo}: NÃO baixou (link expirado ou exige login)")
            status.append(f"{titulo}: indisponível")
            continue
        ascii_ = unicodedata.normalize("NFKD", titulo.replace("º", "o")).encode("ascii", "ignore").decode()
        nome = re.sub(r"[^a-z0-9]+", "_", ascii_.lower()).strip("_") + "." + tipo
        (bruto / nome).write_bytes(dados)
        print(f"  {titulo}: {len(dados) / 1e3:.0f} KB -> {(bruto / nome).relative_to(RAIZ)}")
        status.append(f"{titulo}: ok")
        if tipo == "xlsx":
            ultima = (titulo, dados)
    if not ultima:
        raise SystemExit("Nenhuma planilha baixou. Confira os links na página do conjunto.")

    titulo, dados = ultima
    planilha = ler_xlsx(dados, aba=0)
    cab = [limpo(c) for c in planilha[0]]
    pos = {c: i for i, c in enumerate(cab)}
    falta = [c for c in list(ORIGEM.values()) + ["LATITUDE", "LONGITUDE"] if c not in pos]
    if falta:
        raise SystemExit(f"Colunas esperadas não encontradas (o MEsp mudou a planilha?): {falta}")

    linhas = []
    for n, bruta in enumerate(planilha[1:], start=2):
        if not any(limpo(x) for x in bruta):
            continue
        val = lambda c: limpo(bruta[pos[c]]) if pos[c] < len(bruta) else ""
        lat, lon = num(val("LATITUDE")), num(val("LONGITUDE"))
        no_br = lat is not None and lon is not None and -34 < lat < 5.5 and -74.5 < lon < -28.5
        l = {k: val(v) for k, v in ORIGEM.items()}
        l.update({"id": n, "lat": lat if no_br else "", "lon": lon if no_br else "",
                  "coord_no_brasil": int(no_br),
                  "tem_estrutura_esportiva": int(l["tipo_infraestrutura"].upper() != "SEM ESTRUTURA ESPORTIVA")})
        linhas.append(l)

    arq = SAIDA / f"infraestruturas_esporte_{hoje}.csv"
    with open(arq, "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=COLUNAS)
        w.writeheader()
        w.writerows(linhas)

    r = {
        "data_extracao": hoje, "fonte": PAGINA, "licenca": LICENCA, "licenca_url": LICENCA_URL,
        "arquivo_usado": f"planilha do {titulo}", "recursos_status": "; ".join(status),
        "total": len(linhas),
        "coord_no_brasil": sum(l["coord_no_brasil"] for l in linhas),
        "com_estrutura": sum(l["tem_estrutura_esportiva"] for l in linhas),
        "sem_estrutura": sum(1 - l["tem_estrutura_esportiva"] for l in linhas),
        "territorios": len({l["territorio"] for l in linhas}),
        "ufs": len({l["uf"] for l in linhas}),
        "por_territorio": dict(Counter(l["territorio"] for l in linhas).most_common()),
        "por_area": dict(Counter(l["area_atuacao"] for l in linhas).most_common()),
        "por_tipo": dict(Counter(l["tipo_infraestrutura"] for l in linhas).most_common()),
    }
    (SAIDA / f"resumo_{hoje}.json").write_text(json.dumps(r, ensure_ascii=False, indent=2), encoding="utf-8")
    (SAIDA / "sobre_os_dados.org").write_text(f"""\
#+TITLE: Infraestruturas de esporte - Ministério do Esporte (data/esporte_infraestrutura/)
#+LANGUAGE: pt-br
#+OPTIONS: toc:nil num:nil ^:{{}}

Arquivo gerado por =scripts/commands/esporte_infraestrutura__baixar_dados.py=.
Não edite à mão: rode o script de novo.

* Arquivos
| =infraestruturas_esporte_AAAA-MM-DD.csv= | um local por linha, lat/lon (versionado)            |
| =resumo_AAAA-MM-DD.json=                | contagens da execução                               |
| =bruto/AAAA-MM-DD/=                     | planilhas e dicionário como vieram (fora do git)    |

{texto_sobre(r)}""", encoding="utf-8")

    print(f"\nGravado em {SAIDA.relative_to(RAIZ)}/: {arq.name}, resumo_{hoje}.json, sobre_os_dados.org\n")
    print(texto_sobre(r))


if __name__ == "__main__":
    main()
