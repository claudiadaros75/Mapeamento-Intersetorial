/* =============================================================================
   Mapa dos Pontos de Cultura (Rede Cultura Viva, Ministerio da Cultura)
   -----------------------------------------------------------------------------
   Dados: data/pontos_cultura/pontos.json, gerado por
   scripts/commands/minc_pontos_cultura__gerar_dados_web.py a partir do CSV de
   scripts/commands/minc_pontos_cultura__baixar_dados.py. Conjunto de dados
   abertos do MinC, licenca Creative Commons Atribuicao (CC BY).
   Ver data/minc_pontos_cultura/sobre_os_dados.org.

   ?uf=CE abre direto num estado (o padrao e o Ceara); ?uf= abre o Brasil.
   ============================================================================= */

(function () {
  "use strict";

  const COR = "#d55e00";
  const UF_PADRAO = "CE";
  const NOMES_UF = { AC: "Acre", AL: "Alagoas", AP: "Amapá", AM: "Amazonas", BA: "Bahia", CE: "Ceará",
    DF: "Distrito Federal", ES: "Espírito Santo", GO: "Goiás", MA: "Maranhão", MT: "Mato Grosso",
    MS: "Mato Grosso do Sul", MG: "Minas Gerais", PA: "Pará", PB: "Paraíba", PR: "Paraná", PE: "Pernambuco",
    PI: "Piauí", RJ: "Rio de Janeiro", RN: "Rio Grande do Norte", RS: "Rio Grande do Sul", RO: "Rondônia",
    RR: "Roraima", SC: "Santa Catarina", SP: "São Paulo", SE: "Sergipe", TO: "Tocantins" };

  let C = {};
  let dados = null;
  let ufAtual = "";
  let termoBusca = "";
  const marcadores = []; // [marker, linha, texto para busca]

  const el = (id) => document.getElementById(id);
  const fmt = (n) => Number(n).toLocaleString("pt-BR");
  function esc(t) {
    const d = document.createElement("div");
    d.textContent = t === null || t === undefined ? "" : String(t);
    return d.innerHTML;
  }
  const semAcento = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

  // ------------------------------------------------------------------ mapa
  const mapa = L.map("mapa", { preferCanvas: true }).setView([-14.5, -52], 4);
  // Um so renderer em canvas para pontos e malha (dois canvas sobrepostos
  // fariam o de cima engolir o clique nos pontos).
  const renderer = L.canvas({ padding: 0.5 });
  const BASES = {
    osm: L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
      { maxZoom: 19, attribution: "© OpenStreetMap" }),
    esri: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      { maxZoom: 19, attribution: "Esri World Imagery" }),
  };
  let baseAtual = BASES.osm.addTo(mapa);
  el("sel-base").addEventListener("change", (ev) => {
    mapa.removeLayer(baseAtual);
    baseAtual = BASES[ev.target.value].addTo(mapa);
    baseAtual.bringToBack();
  });

  // Fonte e licenca tambem no mapa: rodape e faixa no canto inferior esquerdo
  const Aviso = L.Control.extend({
    options: { position: "bottomleft" },
    onAdd() {
      const div = L.DomUtil.create("div", "aviso-mapa");
      div.innerHTML =
        "<div><strong>Fonte:</strong> Ministério da Cultura, Pontos de Cultura (Rede Cultura Viva), " +
        '<a href="https://dados.gov.br/dados/conjuntos-dados/pontos-de-cultura" target="_blank" rel="noopener">dados.gov.br</a>.</div>' +
        '<div><strong>Licença:</strong> <a href="https://opendefinition.org/licenses/cc-by/" target="_blank" rel="noopener">' +
        "Creative Commons Atribuição (CC BY)</a>, dado aberto.</div>";
      L.DomEvent.disableClickPropagation(div);
      L.DomEvent.disableScrollPropagation(div);
      return div;
    },
  });
  new Aviso().addTo(mapa);

  // ------------------------------------------------------------------ estados (IBGE)
  fetch("data/BR_uf_2024_minima.geojson")
    .then((r) => r.json())
    .then((geo) => {
      L.geoJSON(geo, {
        interactive: false, renderer,
        style: { color: "#334155", weight: 0.8, opacity: 0.55, fillOpacity: 0 },
      }).addTo(mapa).bringToBack();
    })
    .catch(() => { /* o mapa funciona sem a malha */ });

  // ------------------------------------------------------------------ popup
  function htmlPonto(l) {
    let h = '<div class="pop"><h4>' + esc(l[C.nome]) + "</h4>";
    if (l[C.entidade]) h += '<div class="muted">' + esc(l[C.entidade]) + "</div>";
    if (l[C.endereco]) h += "<div>" + esc(l[C.endereco]) + "</div>";
    if (l[C.municipio] || l[C.uf]) h += "<div>" + esc(l[C.municipio]) + (l[C.uf] ? " - " + esc(l[C.uf]) : "") + "</div>";
    if (l[C.atuacao]) h += "<div><strong>Atuação:</strong> " + esc(l[C.atuacao]) + "</div>";
    if (l[C.publicos]) h += '<div class="muted">Públicos: ' + esc(l[C.publicos]) + "</div>";
    if (l[C.acoes]) h += '<div class="muted">Ações estruturantes: ' + esc(l[C.acoes]) + "</div>";
    const site = l[C.site];
    if (site && /^(https?:\/\/|www\.)/i.test(site)) {
      const url = /^https?:\/\//i.test(site) ? site : "https://" + site;
      h += '<div><a href="' + esc(url) + '" target="_blank" rel="noopener nofollow">Site ou rede social ↗</a></div>';
    }
    h += '<div class="fonte">Fonte: Ministério da Cultura, Rede Cultura Viva (ponto nº ' + esc(l[C.id]) +
      (l[C.atualizado] ? ", cadastro atualizado em " + esc(l[C.atualizado]) : "") +
      "). Licença CC BY. Local informado no cadastro.</div>";
    return h + "</div>";
  }

  // ------------------------------------------------------------------ filtros
  function aplicar(enquadrar) {
    let visiveis = 0;
    const lats = [], lons = [];
    for (const [m, l, texto] of marcadores) {
      const ok = (!ufAtual || l[C.uf] === ufAtual) && (!termoBusca || texto.includes(termoBusca));
      if (ok) {
        visiveis++;
        lats.push(l[C.lat]);
        lons.push(l[C.lon]);
        if (!mapa.hasLayer(m)) m.addTo(mapa);
      } else if (mapa.hasLayer(m)) mapa.removeLayer(m);
    }
    el("qtd-visiveis").textContent = fmt(visiveis);
    if (enquadrar) {
      if (ufAtual && lats.length) mapa.fitBounds(limitesRobustos(lats, lons), { padding: [20, 20], maxZoom: 11 });
      else if (!ufAtual) mapa.setView([-14.5, -52], 4);
    }
  }

  // Enquadra do percentil 1 ao 99: alguns pontos tem a UF de um estado e a
  // coordenada em outro (erro de cadastro) e esticariam o enquadramento.
  function limitesRobustos(lats, lons) {
    const q = (v, p) => { const s = v.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
    return L.latLngBounds([q(lats, 0.01), q(lons, 0.01)], [q(lats, 0.99), q(lons, 0.99)]);
  }

  el("sel-uf").addEventListener("change", (ev) => {
    ufAtual = ev.target.value;
    mapa.closePopup();
    const url = new URL(location.href);
    url.searchParams.set("uf", ufAtual);
    history.replaceState(null, "", url);
    aplicar(true);
  });

  let espera = null;
  el("busca").addEventListener("input", (ev) => {
    clearTimeout(espera);
    espera = setTimeout(() => { termoBusca = semAcento(ev.target.value.trim()); mapa.closePopup(); aplicar(false); }, 200);
  });

  // ------------------------------------------------------------------ carga
  fetch("data/pontos_cultura/pontos.json")
    .then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then((d) => {
      dados = d;
      d.colunas.forEach((nome, i) => { C[nome] = i; });

      const sel = el("sel-uf");
      Object.keys(d.totais.por_uf).sort((a, b) => (NOMES_UF[a] || a).localeCompare(NOMES_UF[b] || b, "pt-BR"))
        .forEach((uf) => {
          const o = document.createElement("option");
          o.value = uf;
          o.textContent = (NOMES_UF[uf] || uf) + " (" + fmt(d.totais.por_uf[uf]) + ")";
          sel.appendChild(o);
        });
      const pedido = new URLSearchParams(location.search).get("uf");
      ufAtual = pedido === null ? UF_PADRAO : pedido.toUpperCase();
      if (ufAtual && !d.totais.por_uf[ufAtual]) ufAtual = "";
      sel.value = ufAtual;

      for (const l of d.linhas) {
        const m = L.circleMarker([l[C.lat], l[C.lon]], {
          renderer, radius: 5, weight: 1, color: "#1f2937", opacity: 0.7, fillColor: COR, fillOpacity: 0.8,
        });
        m.bindPopup(() => htmlPonto(l), { maxWidth: 330 });
        marcadores.push([m, l, semAcento([l[C.nome], l[C.entidade], l[C.municipio], l[C.atuacao]].join(" "))]);
      }

      const f = d.fonte;
      el("qtd-total").textContent = fmt(d.totais.pontos);
      el("qtd-mapa").textContent = fmt(d.totais.no_mapa);
      el("qtd-sem").textContent = fmt(d.totais.sem_coordenada);
      el("qtd-fora").textContent = fmt(d.totais.fora_do_brasil);
      el("fonte-data").textContent = f.data_extracao;
      el("fonte-atualizado").textContent = f.csv_atualizado_em;
      if (f.dicionario_url) el("link-dicionario").href = f.dicionario_url;
      mapa.attributionControl.addAttribution(
        'Dados: <a href="' + esc(f.catalogo) + '" target="_blank" rel="noopener">Ministério da Cultura, Rede Cultura Viva</a>' +
        " (CC BY), obtidos em " + esc(f.data_extracao) + " · Malha: IBGE");
      aplicar(true);
      el("status-carga").textContent = fmt(d.linhas.length) + " Pontos de Cultura no mapa";
    })
    .catch((erro) => {
      console.error(erro);
      el("status-carga").textContent = "Não foi possível carregar os dados do mapa.";
    });
})();
