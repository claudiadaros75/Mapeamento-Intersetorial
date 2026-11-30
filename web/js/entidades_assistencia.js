/* =============================================================================
   Mapa das entidades de assistencia social (Tarefa 1)
   -----------------------------------------------------------------------------
   Dados: data/entidades/organizacoes.json, gerado por
   scripts/commands/entidades__gerar_dados_web.py. Uma organizacao por linha,
   no endereco da sede (matriz ativa). Ver docs/plotando-entidades-assistencias.org.
   A camada de pontos em canvas e a mesma tecnica de js/escolas_censo_2025.js.
   ============================================================================= */

(function () {
  "use strict";

  let C = {}; // nome da coluna -> indice (vem do JSON)
  const COR = { P: "#0072b2", S: "#e69f00" };
  const ORDEM = ["S", "P"]; // principal por cima
  const FAIXA_NIVEL = { 1: "n12", 2: "n12", 3: "n3", 4: "n4" };
  const ZOOM_FORMAS = 9;
  const FATIAS = 16;

  const filtro = { P: true, S: true, n12: true, n3: true, n4: true, A: true, R: true, F: true };
  let linhas = [];
  let legendas = {};
  const pontos = {}; // "P"/"S" -> { n, x, y, i, nivel, nat }
  const porMunicipio = {}; // codigo_ibge -> total (todas as linhas)
  const porUf = {};

  function fmt(n) { return Number(n).toLocaleString("pt-BR"); }
  const el = (id) => document.getElementById(id);

  // ------------------------------------------------------------------ mapa
  const mapa = L.map("mapa", { preferCanvas: true, zoomSnap: 1 }).setView([-14.5, -52], 4);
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

  // ------------------------------------------------------------------ malhas do IBGE (fundo por zoom)
  const MALHAS = {
    regioes: { arquivo: "data/BR_regioes_2024_minima.geojson", nome: "Grandes Regiões (5)", camada: null },
    uf: { arquivo: "data/BR_uf_2024_minima.geojson", nome: "Unidades da Federação (27)", camada: null },
    municipios: { arquivo: "data/BR_municipios_2024_minima.geojson", nome: "Municípios (5.571)", camada: null },
  };
  let malhaAtual = null;

  function malhaDoZoom(z) { return z <= 4 ? "regioes" : z <= 7 ? "uf" : "municipios"; }

  function rotulo(chave, props) {
    if (chave === "uf") {
      const sigla = props.sigla || props.sigla_uf || "";
      return esc(props.nome || sigla) + ": " + fmt(porUf[sigla] || 0) + " entidades";
    }
    if (chave === "municipios") {
      return esc(props.nome) + " (" + esc(props.sigla_uf) + "): " + fmt(porMunicipio[props.codarea] || 0) + " entidades";
    }
    return esc(props.nome || "");
  }

  function carregarMalha(chave) {
    const m = MALHAS[chave];
    if (m.camada) return Promise.resolve(m.camada);
    return fetch(m.arquivo).then((r) => r.json()).then((geo) => {
      m.camada = L.geoJSON(geo, {
        style: { color: "#334155", weight: chave === "municipios" ? 0.5 : 1, opacity: 0.6,
                 fillColor: "#94a3b8", fillOpacity: 0.04 },
        onEachFeature: (f, lyr) => {
          if (chave !== "regioes") lyr.bindTooltip(() => rotulo(chave, f.properties), { sticky: true, className: "rotulo" });
        },
      });
      return m.camada;
    });
  }

  function atualizarMalha() {
    const chave = malhaDoZoom(mapa.getZoom());
    if (chave === malhaAtual) return;
    malhaAtual = chave;
    el("fundo-atual").textContent = MALHAS[chave].nome + "…";
    carregarMalha(chave).then((camadaMalha) => {
      if (malhaAtual !== chave) return; // o zoom mudou durante a carga
      for (const k in MALHAS) if (MALHAS[k].camada && k !== chave) mapa.removeLayer(MALHAS[k].camada);
      camadaMalha.addTo(mapa);
      el("fundo-atual").textContent = MALHAS[chave].nome;
    }).catch(() => { el("fundo-atual").textContent = "Não foi possível carregar a malha."; });
  }
  mapa.on("zoomend", atualizarMalha);
  atualizarMalha();

  // ------------------------------------------------------------------ pontos em canvas
  const CamadaPontos = L.Layer.extend({
    onAdd(map) {
      this._canvas = L.DomUtil.create("canvas", "leaflet-zoom-hide");
      map.getPanes().overlayPane.appendChild(this._canvas);
      map.on("moveend zoomend resize", this.redesenhar, this);
      this.redesenhar();
    },
    onRemove(map) {
      L.DomUtil.remove(this._canvas);
      map.off("moveend zoomend resize", this.redesenhar, this);
    },
    redesenhar() {
      const map = this._map;
      if (!map) return;
      const tamanho = map.getSize();
      const dpr = window.devicePixelRatio || 1;
      const canvas = this._canvas;
      canvas.width = tamanho.x * dpr;
      canvas.height = tamanho.y * dpr;
      canvas.style.width = tamanho.x + "px";
      canvas.style.height = tamanho.y + "px";
      const topoEsq = map.containerPointToLayerPoint([0, 0]);
      L.DomUtil.setPosition(canvas, topoEsq);
      const ctx = canvas.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      desenhar(ctx, map, tamanho, topoEsq);
    },
  });
  const camada = new CamadaPontos().addTo(mapa);

  function raioPorZoom(z) {
    return z < 6 ? 0.9 : z < 9 ? 1.7 : z < 12 ? 3.2 : z < 15 ? 4.5 : 6;
  }

  function passa(p, k) {
    return filtro[FAIXA_NIVEL[p.nivel[k]]] && filtro[p.nat[k]];
  }

  function desenhar(ctx, map, tamanho, topoEsq) {
    const z = map.getZoom();
    const escala = Math.pow(2, z);
    const origem = map.getPixelOrigin();
    const ox = origem.x + topoEsq.x, oy = origem.y + topoEsq.y;
    const r = raioPorZoom(z);
    const W = tamanho.x + 10, H = tamanho.y + 10;
    const formas = z >= ZOOM_FORMAS;
    const fatias = formas ? 1 : FATIAS;
    ctx.globalAlpha = formas ? 0.9 : 0.6;
    ctx.lineWidth = 2;
    for (let fatia = 0; fatia < fatias; fatia++) {
      for (const onde of ORDEM) {
        const p = pontos[onde];
        if (!p || !filtro[onde]) continue;
        ctx.fillStyle = COR[onde];
        ctx.strokeStyle = COR[onde];
        for (let k = fatia; k < p.n; k += fatias) {
          if (!passa(p, k)) continue;
          const px = p.x[k] * escala - ox, py = p.y[k] * escala - oy;
          if (px < -10 || py < -10 || px > W || py > H) continue;
          if (!formas) { ctx.fillRect(px - r, py - r, 2 * r, 2 * r); continue; }
          ctx.beginPath();
          ctx.arc(px, py, r, 0, 2 * Math.PI);
          if (p.nivel[k] <= 2) ctx.fill(); else ctx.stroke();
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  // ------------------------------------------------------------------ dados
  function montarCamadas() {
    const listas = { P: [], S: [] };
    linhas.forEach((l, i) => listas[l[C.onde]].push(i));
    for (const onde of ORDEM) {
      const lista = listas[onde], n = lista.length;
      const p = { n, x: new Float64Array(n), y: new Float64Array(n), i: new Int32Array(n),
                  nivel: new Uint8Array(n), nat: new Array(n) };
      lista.forEach((i, k) => {
        const l = linhas[i];
        const lat = l[C.lat] * Math.PI / 180;
        p.i[k] = i;
        p.nivel[k] = l[C.nivel];
        p.nat[k] = l[C.natureza];
        p.x[k] = (l[C.lon] + 180) / 360 * 256;
        p.y[k] = (0.5 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / (2 * Math.PI)) * 256;
      });
      pontos[onde] = p;
    }
    for (const l of linhas) {
      porMunicipio[l[C.codigo_ibge]] = (porMunicipio[l[C.codigo_ibge]] || 0) + 1;
      porUf[l[C.uf]] = (porUf[l[C.uf]] || 0) + 1;
    }
  }

  function atualizarContagens() {
    const q = { P: 0, S: 0, n12: 0, n3: 0, n4: 0, A: 0, R: 0, F: 0 };
    let visiveis = 0;
    for (const l of linhas) {
      const faixa = FAIXA_NIVEL[l[C.nivel]], nat = l[C.natureza], onde = l[C.onde];
      // cada contagem respeita os outros filtros, nao o proprio
      if (filtro[faixa] && filtro[nat]) q[onde]++;
      if (filtro[onde] && filtro[nat]) q[faixa]++;
      if (filtro[onde] && filtro[faixa]) q[nat]++;
      if (filtro[onde] && filtro[faixa] && filtro[nat]) visiveis++;
    }
    for (const k in q) el("qtd-" + k).textContent = fmt(q[k]);
    el("qtd-visiveis").textContent = fmt(visiveis);
  }

  // ------------------------------------------------------------------ clique
  function pontoMaisProximo(latlng) {
    const z = mapa.getZoom();
    const alvo = mapa.project(latlng, z);
    const escala = Math.pow(2, z);
    const limite = Math.max(raioPorZoom(z) + 4, 8);
    let melhor = -1, menor = limite * limite;
    for (const onde of ORDEM) {
      const p = pontos[onde];
      if (!p || !filtro[onde]) continue;
      for (let k = 0; k < p.n; k++) {
        if (!passa(p, k)) continue;
        const dx = p.x[k] * escala - alvo.x, dy = p.y[k] * escala - alvo.y;
        const d2 = dx * dx + dy * dy;
        if (d2 <= menor) { menor = d2; melhor = p.i[k]; }
      }
    }
    return melhor;
  }

  function esc(texto) {
    const d = document.createElement("div");
    d.textContent = texto === null || texto === undefined ? "" : String(texto);
    return d.innerHTML;
  }

  function cnpjFormatado(c) {
    return c.length === 14 ? c.slice(0, 2) + "." + c.slice(2, 5) + "." + c.slice(5, 8) + "/" + c.slice(8, 12) + "-" + c.slice(12) : c;
  }

  function htmlEntidade(l) {
    const nome = l[C.nome_fantasia] && l[C.nome_fantasia] !== l[C.razao_social]
      ? esc(l[C.nome_fantasia]) + '<div class="muted">' + esc(l[C.razao_social]) + "</div>"
      : esc(l[C.razao_social]);
    const cep = String(l[C.cep] || "");
    let h = '<div class="pop"><h4>' + nome + "</h4>" +
      "<div>CNPJ " + esc(cnpjFormatado(l[C.cnpj])) + " · " + esc(legendas.natureza[l[C.natureza]]) + "</div>" +
      "<div>" + esc(l[C.endereco]) + (l[C.bairro] ? " · " + esc(l[C.bairro]) : "") + "</div>" +
      "<div>" + esc(l[C.municipio]) + " - " + esc(l[C.uf]) + (cep ? " · CEP " + esc(cep.slice(0, 5) + "-" + cep.slice(5)) : "") + "</div>" +
      '<div class="faixa" style="border-color:' + COR[l[C.onde]] + '">' + esc(legendas.cnae[l[C.cnae]] || l[C.cnae]) +
      " (" + esc(legendas.onde[l[C.onde]]) + ")</div>";
    if (l[C.n_estab] > 1) h += "<div>" + fmt(l[C.n_estab]) + " estabelecimentos da organização com essa atividade</div>";
    if (l[C.inicio]) h += '<div class="muted">Em atividade desde ' + esc(l[C.inicio]) + "</div>";
    h += '<div class="muted">Localização: ' + esc(legendas.nivel[String(l[C.nivel])]) + "</div>";
    if (l[C.nivel] >= 3) h += '<div class="muted">Ponto aproximado: o endereço exato não foi encontrado no CNEFE.</div>';
    h += htmlCnefe(l);
    return h + '<div><a href="https://www.google.com/maps?q=' + encodeURIComponent(l[C.lat] + "," + l[C.lon]) +
      '" target="_blank" rel="noopener">Abrir no Google Maps ↗</a></div></div>';
  }

  /** O que o CNEFE (IBGE) sabe sobre o ponto: a linha juntada (G1) ou o tamanho da media (G2-G4). */
  function htmlCnefe(l) {
    const j = l[C.cnefe_juncao];
    if (!j) return "";
    let h = '<div class="cnefe"><strong>No CNEFE 2022 (IBGE)</strong>';
    if (j === "M") {
      h += "<div>Média de " + fmt(l[C.cnefe_n]) + " endereços, num raio típico de " + fmt(l[C.cnefe_raio_m]) + " m.</div>";
      return h + "</div>";
    }
    h += "<div>Endereço: " + esc(l[C.cnefe_endereco]) + "</div>";
    h += "<div>Tipo: " + esc(legendas.cnefe_especie[l[C.cnefe_especie]] || l[C.cnefe_especie]) + "</div>";
    if (l[C.cnefe_estabelecimento]) {
      const s = l[C.cnefe_similaridade];
      h += "<div>Nome anotado pelo IBGE: " + esc(l[C.cnefe_estabelecimento]) +
        (s !== null ? ' <span class="muted">(semelhança com o nome da entidade: ' + s + "%)</span>" : "") + "</div>";
    }
    if (j === "R") h += '<div class="muted">Há ' + fmt(l[C.cnefe_n]) + " registros nesse endereço; mostrado um deles.</div>";
    h += '<div class="muted">Setor censitário ' + esc(l[C.cnefe_setor]) + " · " +
      esc(legendas.cnefe_nv_geo[l[C.cnefe_nv_geo]] || "") + " · código " + esc(l[C.cnefe_cod_unico]) + "</div>";
    return h + "</div>";
  }

  mapa.on("click", (ev) => {
    const i = pontoMaisProximo(ev.latlng);
    if (i < 0) return;
    L.popup({ maxWidth: 340 }).setLatLng([linhas[i][C.lat], linhas[i][C.lon]]).setContent(htmlEntidade(linhas[i])).openOn(mapa);
  });

  // ------------------------------------------------------------------ controles
  for (const k of Object.keys(filtro)) {
    el("chk-" + k).addEventListener("change", (ev) => {
      filtro[k] = ev.target.checked;
      mapa.closePopup();
      atualizarContagens();
      camada.redesenhar();
    });
  }

  // ------------------------------------------------------------------ carga
  const statusCarga = el("status-carga");
  fetch("data/entidades/organizacoes.json")
    .then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then((dados) => {
      dados.colunas.forEach((nome, i) => { C[nome] = i; });
      linhas = dados.linhas;
      legendas = dados.legendas;
      montarCamadas();
      atualizarContagens();
      el("qtd-total").textContent = fmt(dados.totais.organizacoes_matriz_ativa);
      el("qtd-sem").textContent = fmt(dados.totais.sem_coordenada);
      el("fonte-mes").textContent = (dados.fonte.match(/\d{4}-\d{2}/) || [""])[0];
      statusCarga.textContent = fmt(linhas.length) + " organizações no mapa";
      camada.redesenhar();
    })
    .catch((erro) => {
      console.error(erro);
      statusCarga.textContent = "Não foi possível carregar os dados do mapa.";
    });
})();
