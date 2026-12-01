/* =============================================================================
   Mapa dos espacos culturais do Ceara
   -----------------------------------------------------------------------------
   Dados: data/cultura_ceara/espacos.json, gerado por
   scripts/commands/cultura_ceara__gerar_dados_web.py a partir do CSV de
   scripts/commands/cultura_ceara__baixar_espacos.py (API publica do Mapa
   Cultural do Ceara, Secult-CE). Ver data/cultura-ceara/sobre_os_dados.org.
   ============================================================================= */

(function () {
  "use strict";

  // Paleta Okabe-Ito (segura para daltonismo), uma cor por categoria
  const COR = { PC: "#d55e00", BI: "#0072b2", MP: "#cc79a7", CC: "#009e73",
                AC: "#e69f00", FO: "#56b4e9", CO: "#f0e442", OU: "#999999" };
  const TERMO = "https://mapacultural.secult.ce.gov.br/files/project/1057/termo_de_uso_-_mapa_cultural_do_ceara_v1.0.pdf";

  let C = {};
  let dados = null;
  const filtro = {};
  let termoBusca = "";
  const marcadores = []; // [marker, indice da linha]

  const el = (id) => document.getElementById(id);
  const fmt = (n) => Number(n).toLocaleString("pt-BR");
  function esc(t) {
    const d = document.createElement("div");
    d.textContent = t === null || t === undefined ? "" : String(t);
    return d.innerHTML;
  }
  const semAcento = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

  // ------------------------------------------------------------------ mapa
  const mapa = L.map("mapa", { preferCanvas: true }).fitBounds([[-7.9, -41.45], [-2.75, -37.2]]);
  const BASES = {
    osm: L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
      { maxZoom: 19, attribution: "© OpenStreetMap" }),
    esri: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      { maxZoom: 19, attribution: "Esri World Imagery" }),
  };
  // Um so renderer em canvas para pontos e malha: dois canvas sobrepostos
  // fariam o de cima (malha) engolir o clique nos pontos.
  const renderer = L.canvas({ padding: 0.5 });
  let baseAtual = BASES.osm.addTo(mapa);
  el("sel-base").addEventListener("change", (ev) => {
    mapa.removeLayer(baseAtual);
    baseAtual = BASES[ev.target.value].addTo(mapa);
    baseAtual.bringToBack();
  });

  // Fonte dos dados tambem na atribuicao do mapa (canto inferior direito)
  function atribuicaoFonte(data) {
    mapa.attributionControl.addAttribution(
      'Dados: <a href="https://mapacultural.secult.ce.gov.br" target="_blank" rel="noopener">Mapa Cultural do Ceará</a>' +
      " (Secult-CE), extraídos em " + esc(data) + " · Malha: IBGE");
  }

  // Faixa no mapa (canto inferior esquerdo): fonte + sugestao de licenciar
  const Aviso = L.Control.extend({
    options: { position: "bottomleft" },
    onAdd() {
      const div = L.DomUtil.create("div", "aviso-mapa");
      div.innerHTML =
        "<div><strong>Fonte:</strong> Mapa Cultural do Ceará, Secult-CE (API pública, " +
        '<span class="aviso-data">…</span>).</div>' +
        "<div><strong>Sugestão:</strong> licenciar estes dados como dado aberto (ex.: CC BY 4.0). " +
        '<button type="button">Por quê?</button></div>' +
        '<div class="mais">A API é pública, mas o <a href="' + TERMO + '" target="_blank" rel="noopener">termo de uso</a> ' +
        "não define licença de reuso, e a base não está em portal de dados abertos nem tem dicionário de dados. " +
        'Uma licença aberta dá segurança jurídica a quem reutiliza. <a href="#licenca">Detalhes</a> · ' +
        '<a href="mailto:mapa@secult.ce.gov.br">mapa@secult.ce.gov.br</a></div>';
      div.querySelector("button").addEventListener("click", () => div.classList.toggle("aberto"));
      L.DomEvent.disableClickPropagation(div);
      L.DomEvent.disableScrollPropagation(div);
      return div;
    },
  });
  const aviso = new Aviso().addTo(mapa);

  // ------------------------------------------------------------------ municipios do CE (IBGE)
  fetch("data/BR_municipios_2024_minima.geojson")
    .then((r) => r.json())
    .then((geo) => {
      geo.features = geo.features.filter((f) => String(f.properties.codarea || "").startsWith("23"));
      const camada = L.geoJSON(geo, {
        interactive: false,
        renderer,
        style: { color: "#334155", weight: 0.6, opacity: 0.55, fillOpacity: 0 },
      }).addTo(mapa);
      camada.bringToBack();
    })
    .catch(() => { /* o mapa funciona sem a malha */ });

  // ------------------------------------------------------------------ popup
  function htmlEspaco(l) {
    const tipo = dados.legendas.tipo[l[C.tipo]];
    const nomeCat = dados.legendas.cat.find((c) => c[0] === l[C.cat])[1];
    let h = '<div class="pop"><h4>' + esc(l[C.nome]) + "</h4>" +
      '<div class="faixa" style="border-color:' + COR[l[C.cat]] + '">' + esc(tipo) +
      ' <span class="muted">(' + esc(nomeCat) + ")</span></div>";
    if (l[C.areas]) h += "<div>Áreas: " + esc(l[C.areas]) + "</div>";
    if (l[C.endereco]) h += "<div>" + esc(l[C.endereco]) + "</div>";
    if (l[C.municipio]) h += "<div>" + esc(l[C.municipio]) + " - CE</div>";
    if (l[C.acess]) h += '<div class="muted">Acessibilidade: ' + esc(l[C.acess]) + "</div>";
    h += '<div><a href="https://mapacultural.secult.ce.gov.br/espaco/' + encodeURIComponent(l[C.id]) +
      '/" target="_blank" rel="noopener">Ver no Mapa Cultural do Ceará ↗</a></div>';
    h += '<div class="fonte">Fonte: Mapa Cultural do Ceará (Secult-CE), espaço nº ' + esc(l[C.id]) +
      ", extraído em " + esc(dados.fonte.data_extracao) + ". Coordenada informada no cadastro.</div>";
    return h + "</div>";
  }

  // ------------------------------------------------------------------ filtros
  function passa(l) {
    if (!filtro[l[C.cat]]) return false;
    if (!termoBusca) return true;
    return semAcento(l[C.nome] + " " + dados.legendas.tipo[l[C.tipo]] + " " + l[C.municipio] + " " + l[C.areas])
      .includes(termoBusca);
  }

  function aplicar() {
    const q = {};
    let visiveis = 0;
    for (const [m, i] of marcadores) {
      const l = dados.linhas[i];
      const ok = passa(l);
      // contagem da categoria respeita a busca, nao o proprio filtro
      if (!termoBusca || semAcento(l[C.nome] + " " + dados.legendas.tipo[l[C.tipo]] + " " + l[C.municipio] + " " + l[C.areas]).includes(termoBusca)) {
        q[l[C.cat]] = (q[l[C.cat]] || 0) + 1;
      }
      if (ok) { visiveis++; if (!mapa.hasLayer(m)) m.addTo(mapa); }
      else if (mapa.hasLayer(m)) mapa.removeLayer(m);
    }
    for (const [cod] of dados.legendas.cat) el("qtd-" + cod).textContent = fmt(q[cod] || 0);
    el("qtd-visiveis").textContent = fmt(visiveis);
  }

  function montarLegenda() {
    const caixa = el("categorias");
    for (const [cod, nome] of dados.legendas.cat) {
      filtro[cod] = true;
      const lab = document.createElement("label");
      lab.className = "chk";
      lab.innerHTML = '<input type="checkbox" checked><span class="sw" style="background:' + COR[cod] + '"></span>' +
        esc(nome) + '<span class="qtd" id="qtd-' + cod + '">…</span>';
      lab.querySelector("input").addEventListener("change", (ev) => {
        filtro[cod] = ev.target.checked;
        mapa.closePopup();
        aplicar();
      });
      caixa.appendChild(lab);
    }
  }

  let espera = null;
  el("busca").addEventListener("input", (ev) => {
    clearTimeout(espera);
    espera = setTimeout(() => { termoBusca = semAcento(ev.target.value.trim()); aplicar(); }, 200);
  });

  // ------------------------------------------------------------------ carga
  fetch("data/cultura_ceara/espacos.json")
    .then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then((d) => {
      dados = d;
      d.colunas.forEach((nome, i) => { C[nome] = i; });
      montarLegenda();
      // "Outros" por baixo, categorias especificas por cima
      const ordem = d.linhas.map((_, i) => i).sort((a, b) =>
        (d.linhas[a][C.cat] === "OU" ? 0 : 1) - (d.linhas[b][C.cat] === "OU" ? 0 : 1));
      for (const i of ordem) {
        const l = d.linhas[i];
        const m = L.circleMarker([l[C.lat], l[C.lon]], {
          renderer, radius: 5, weight: 1, color: "#1f2937", opacity: 0.7,
          fillColor: COR[l[C.cat]], fillOpacity: 0.85,
        });
        m.bindPopup(() => htmlEspaco(l), { maxWidth: 320 });
        m.addTo(mapa);
        marcadores.push([m, i]);
      }
      el("qtd-total").textContent = fmt(d.totais.espacos);
      el("qtd-mapa").textContent = fmt(d.totais.no_mapa);
      el("qtd-sem").textContent = fmt(d.totais.sem_coordenada);
      el("qtd-fora").textContent = fmt(d.totais.fora_do_ceara);
      el("fonte-data").textContent = d.fonte.data_extracao;
      aviso.getContainer().querySelector(".aviso-data").textContent = "extraído em " + d.fonte.data_extracao;
      atribuicaoFonte(d.fonte.data_extracao);
      aplicar();
      el("status-carga").textContent = fmt(d.linhas.length) + " espaços no mapa";
    })
    .catch((erro) => {
      console.error(erro);
      el("status-carga").textContent = "Não foi possível carregar os dados do mapa.";
    });
})();
