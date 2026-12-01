/* =============================================================================
   Mapa das infraestruturas de esporte (Ministerio do Esporte, licenca CC BY)
   -----------------------------------------------------------------------------
   Dados: data/esporte_infraestrutura/locais.json, gerado por
   scripts/commands/esporte_infraestrutura__gerar_dados_web.py a partir do CSV
   de scripts/commands/esporte_infraestrutura__baixar_dados.py.
   Ver data/esporte_infraestrutura/sobre_os_dados.org.

   Cor = area de atuacao; forma = tem ou nao estrutura esportiva.
   ?territorio=CAUCAIA%20-%20CE abre direto num territorio.
   ============================================================================= */

(function () {
  "use strict";

  // Paleta Okabe-Ito (segura para daltonismo)
  const COR = { ED: "#0072b2", EP: "#009e73", SA: "#d55e00", AS: "#cc79a7", OU: "#999999" };
  const FORMA = { C: "cheio", S: "anel", I: "tracejado" };

  let C = {};
  let dados = null;
  const filtro = {};
  let territorio = "";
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
  const titulo = (s) => String(s || "").toLowerCase().replace(/(^|[\s(/-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());

  // ------------------------------------------------------------------ mapa
  const mapa = L.map("mapa", { preferCanvas: true }).setView([-14.5, -50], 4);
  const renderer = L.canvas({ padding: 0.5 }); // um so canvas para pontos e malha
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

  const Aviso = L.Control.extend({
    options: { position: "bottomleft" },
    onAdd() {
      const div = L.DomUtil.create("div", "aviso-mapa");
      div.innerHTML =
        "<div><strong>Fonte:</strong> Ministério do Esporte, Levantamento de dados sobre Infraestruturas de esporte, " +
        '<a href="https://dados.gov.br/dados/conjuntos-dados/levantamento-de-dados-sobre-infraestruturas-de-esporte" ' +
        'target="_blank" rel="noopener">dados.gov.br</a>.</div>' +
        '<div><strong>Licença:</strong> <a href="https://opendefinition.org/licenses/cc-by/" target="_blank" rel="noopener">' +
        "Creative Commons Atribuição (CC BY)</a>, dado aberto.</div>";
      L.DomEvent.disableClickPropagation(div);
      L.DomEvent.disableScrollPropagation(div);
      return div;
    },
  });
  new Aviso().addTo(mapa);

  fetch("data/BR_uf_2024_minima.geojson")
    .then((r) => r.json())
    .then((geo) => {
      L.geoJSON(geo, { interactive: false, renderer,
        style: { color: "#334155", weight: 0.8, opacity: 0.55, fillOpacity: 0 } }).addTo(mapa).bringToBack();
    })
    .catch(() => { /* o mapa funciona sem a malha */ });

  // ------------------------------------------------------------------ popup
  function htmlLocal(l) {
    const leg = dados.legendas;
    let h = '<div class="pop"><h4>' + esc(l[C.nome]) + "</h4>" +
      '<div class="faixa" style="border-color:' + COR[l[C.area]] + '">' + esc(titulo(l[C.tipo])) + "</div>" +
      "<div>Área: " + esc(leg.area[l[C.area]]) + (l[C.natureza] ? " · " + esc(titulo(l[C.natureza])) : "") + "</div>";
    if (l[C.entidade]) h += '<div class="muted">' + esc(titulo(l[C.entidade])) + "</div>";
    if (l[C.endereco]) h += "<div>" + esc(l[C.endereco]) + "</div>";
    h += '<div class="muted">Território: ' + esc(l[C.territorio]) + "</div>";
    h += '<div class="fonte">Fonte: Ministério do Esporte (' + esc(dados.fonte.arquivo) + ", linha " + esc(l[C.id]) +
      "), dados.gov.br. Licença CC BY.</div>";
    return h + "</div>";
  }

  // ------------------------------------------------------------------ filtros
  function passaOutros(l, texto) {
    return (!territorio || l[C.territorio] === territorio) && (!termoBusca || texto.includes(termoBusca));
  }

  function aplicar(enquadrar) {
    const q = {};
    let visiveis = 0;
    const limites = L.latLngBounds([]);
    for (const [m, l, texto] of marcadores) {
      const base = passaOutros(l, texto);
      const a = l[C.area], e = l[C.estrutura];
      if (base && filtro["e" + e]) q["a" + a] = (q["a" + a] || 0) + 1; // cada contagem ignora o proprio filtro
      if (base && filtro["a" + a]) q["e" + e] = (q["e" + e] || 0) + 1;
      const ok = base && filtro["a" + a] && filtro["e" + e];
      if (ok) {
        visiveis++;
        limites.extend(m.getLatLng());
        if (!mapa.hasLayer(m)) m.addTo(mapa);
      } else if (mapa.hasLayer(m)) mapa.removeLayer(m);
    }
    for (const k in filtro) el("qtd-" + k).textContent = fmt(q[k] || 0);
    el("qtd-visiveis").textContent = fmt(visiveis);
    if (enquadrar && limites.isValid()) {
      if (territorio) mapa.fitBounds(limites, { padding: [25, 25], maxZoom: 15 });
      else mapa.setView([-14.5, -50], 4);
    }
  }

  function caixa(destino, chave, rotulo, swHtml) {
    filtro[chave] = true;
    const lab = document.createElement("label");
    lab.className = "chk";
    lab.innerHTML = '<input type="checkbox" checked>' + swHtml + esc(rotulo) + '<span class="qtd" id="qtd-' + chave + '">…</span>';
    lab.querySelector("input").addEventListener("change", (ev) => {
      filtro[chave] = ev.target.checked;
      mapa.closePopup();
      aplicar(false);
    });
    el(destino).appendChild(lab);
  }

  el("sel-territorio").addEventListener("change", (ev) => {
    territorio = ev.target.value;
    mapa.closePopup();
    const url = new URL(location.href);
    if (territorio) url.searchParams.set("territorio", territorio); else url.searchParams.delete("territorio");
    history.replaceState(null, "", url);
    aplicar(true);
  });

  let espera = null;
  el("busca").addEventListener("input", (ev) => {
    clearTimeout(espera);
    espera = setTimeout(() => { termoBusca = semAcento(ev.target.value.trim()); mapa.closePopup(); aplicar(false); }, 200);
  });

  // ------------------------------------------------------------------ carga
  fetch("data/esporte_infraestrutura/locais.json")
    .then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then((d) => {
      dados = d;
      d.colunas.forEach((nome, i) => { C[nome] = i; });
      const areasPresentes = new Set(d.linhas.map((l) => l[C.area]));
      for (const [cod, nome] of Object.entries(d.legendas.area)) {
        if (areasPresentes.has(cod)) caixa("areas", "a" + cod, nome, '<span class="sw" style="background:' + COR[cod] + '"></span>');
      }
      for (const [cod, nome] of Object.entries(d.legendas.estrutura)) {
        caixa("estruturas", "e" + cod, nome, '<span class="sw ' + FORMA[cod] + '"></span>');
      }

      const sel = el("sel-territorio");
      Object.keys(d.totais.territorios).sort((a, b) => a.localeCompare(b, "pt-BR")).forEach((t) => {
        const o = document.createElement("option");
        o.value = t;
        o.textContent = titulo(t) + " (" + fmt(d.totais.territorios[t]) + ")";
        sel.appendChild(o);
      });
      el("n-territorios").textContent = Object.keys(d.totais.territorios).length;
      const pedido = new URLSearchParams(location.search).get("territorio");
      if (pedido && d.totais.territorios[pedido]) { territorio = pedido; sel.value = pedido; }

      // sem estrutura por baixo, com estrutura por cima
      const ordem = d.linhas.slice().sort((a, b) => (a[C.estrutura] === "C") - (b[C.estrutura] === "C"));
      for (const l of ordem) {
        const e = l[C.estrutura], cor = COR[l[C.area]];
        const m = L.circleMarker([l[C.lat], l[C.lon]], e === "C"
          ? { renderer, radius: 6, weight: 1, color: "#1f2937", opacity: 0.8, fillColor: cor, fillOpacity: 0.9 }
          : { renderer, radius: 5, weight: 2.5, color: cor, opacity: 0.95, fillColor: "#fff", fillOpacity: 0.85,
              dashArray: e === "I" ? "3 2" : null });
        m.bindPopup(() => htmlLocal(l), { maxWidth: 330 });
        marcadores.push([m, l, semAcento([l[C.nome], l[C.tipo], l[C.cidade], l[C.territorio], l[C.entidade]].join(" "))]);
      }

      el("qtd-total").textContent = fmt(d.totais.locais);
      el("qtd-sem").textContent = fmt(d.totais.sem_coordenada);
      el("fonte-arquivo").textContent = d.fonte.arquivo;
      el("fonte-data").textContent = d.fonte.data_extracao;
      mapa.attributionControl.addAttribution(
        'Dados: <a href="' + esc(d.fonte.catalogo) + '" target="_blank" rel="noopener">Ministério do Esporte</a>' +
        " (CC BY), obtidos em " + esc(d.fonte.data_extracao) + " · Malha: IBGE");
      aplicar(true);
      el("status-carga").textContent = fmt(d.linhas.length) + " locais no mapa";
    })
    .catch((erro) => {
      console.error(erro);
      el("status-carga").textContent = "Não foi possível carregar os dados do mapa.";
    });
})();
