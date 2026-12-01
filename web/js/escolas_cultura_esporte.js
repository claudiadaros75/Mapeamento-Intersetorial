/* =============================================================================
   Mapa conjunto: escolas, Pontos de Cultura e estruturas esportivas
   -----------------------------------------------------------------------------
   So plota as tres camadas juntas (a relacao escola x entorno vem depois).
   Reaproveita os dados dos mapas de cada tema, sem gerar nada novo:
     data/censo_2025/escolas.json            (escolas_censo_2025.html)
     data/pontos_cultura/pontos.json         (pontos_cultura.html, MinC, CC BY)
     data/esporte_infraestrutura/locais.json (esporte_infraestrutura.html, MEsp, CC BY)
   Os pontos sao desenhados num canvas proprio (mesma tecnica de
   js/escolas_censo_2025.js), porque sao ~170 mil.
   ============================================================================= */

(function () {
  "use strict";

  const ESTILO = {
    escola: { cor: "#0072b2", forma: "circulo" },
    cultura: { cor: "#d55e00", forma: "losango" },
    esporte: { cor: "#009e73", forma: "triangulo" },
  };
  const ORDEM = ["escola", "cultura", "esporte"]; // a ultima fica por cima
  const ZOOM_FORMAS = 9;
  const FATIAS = 16;
  const REDE = { 1: "Federal", 2: "Estadual", 3: "Municipal", 4: "Privada" };
  const LOCAL = { 1: "Urbana", 2: "Rural" };
  const ORIGEM_ESCOLA = {
    I: "Catálogo de Escolas do INEP",
    N1: "CNEFE 2022 (IBGE), por CEP + número + logradouro",
    N2: "CNEFE 2022 (IBGE), por CEP + logradouro",
    N3: "CNEFE 2022 (IBGE), por nome exato no município",
    N4: "CNEFE 2022 (IBGE), por nome ajustado no município",
  };
  const AREA_ESPORTE = { ED: "Educação", EP: "Espaços públicos", SA: "Saúde", AS: "Assistência social", OU: "Outra" };

  const filtro = { escola: true, "escola-publica": true, "escola-privada": true, cultura: true, esporte: true,
                   "esporte-sem": false };
  let ufAtual = "";
  const camadas = {}; // nome -> { n, x, y, uf, sub, linhas, C }

  const el = (id) => document.getElementById(id);
  const fmt = (n) => Number(n).toLocaleString("pt-BR");
  function esc(t) {
    const d = document.createElement("div");
    d.textContent = t === null || t === undefined ? "" : String(t);
    return d.innerHTML;
  }
  const titulo = (s) => String(s || "").toLowerCase().replace(/(^|[\s(/-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());

  // ------------------------------------------------------------------ mapa
  const mapa = L.map("mapa", { zoomSnap: 1 }).setView([-14.5, -52], 4);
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
  mapa.attributionControl.addAttribution(
    "Dados: INEP (Censo Escolar 2025), IBGE (CNEFE 2022, malha), MinC e Ministério do Esporte (CC BY)");

  fetch("data/BR_uf_2024_minima.geojson").then((r) => r.json()).then((geo) => {
    L.geoJSON(geo, { interactive: false, style: { color: "#334155", weight: 1, fill: false, opacity: 0.6 } }).addTo(mapa);
  }).catch(() => {});

  // ------------------------------------------------------------------ canvas dos pontos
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
      const tam = map.getSize(), dpr = window.devicePixelRatio || 1, cv = this._canvas;
      cv.width = tam.x * dpr; cv.height = tam.y * dpr;
      cv.style.width = tam.x + "px"; cv.style.height = tam.y + "px";
      const topoEsq = map.containerPointToLayerPoint([0, 0]);
      L.DomUtil.setPosition(cv, topoEsq);
      const ctx = cv.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      desenhar(ctx, map, tam, topoEsq);
    },
  });
  const camadaPontos = new CamadaPontos().addTo(mapa);

  function raio(nome, z) {
    const base = z < 6 ? 0.9 : z < 9 ? 1.6 : z < 12 ? 3 : z < 15 ? 4.5 : 6;
    return nome === "escola" ? base : base * 1.6 + 0.6; // cultura e esporte um pouco maiores
  }

  function visivel(nome, c, k) {
    if (!filtro[nome]) return false;
    if (ufAtual && c.uf[k] !== ufAtual) return false;
    if (nome === "escola") return filtro[c.sub[k] === 4 ? "escola-privada" : "escola-publica"];
    if (nome === "esporte") return c.sub[k] === 1 || filtro["esporte-sem"];
    return true;
  }

  function forma(ctx, f, px, py, r) {
    ctx.beginPath();
    if (f === "circulo") ctx.arc(px, py, r, 0, 2 * Math.PI);
    else if (f === "losango") { ctx.moveTo(px, py - r * 1.2); ctx.lineTo(px + r * 1.2, py); ctx.lineTo(px, py + r * 1.2); ctx.lineTo(px - r * 1.2, py); ctx.closePath(); }
    else { ctx.moveTo(px, py - r * 1.25); ctx.lineTo(px + r * 1.15, py + r * 0.85); ctx.lineTo(px - r * 1.15, py + r * 0.85); ctx.closePath(); }
  }

  function desenhar(ctx, map, tam, topoEsq) {
    const z = map.getZoom(), escala = Math.pow(2, z), origem = map.getPixelOrigin();
    const ox = origem.x + topoEsq.x, oy = origem.y + topoEsq.y;
    const W = tam.x + 12, H = tam.y + 12, formas = z >= ZOOM_FORMAS;
    for (const nome of ORDEM) {
      const c = camadas[nome];
      if (!c || !filtro[nome]) continue;
      const est = ESTILO[nome], r = raio(nome, z);
      const fatias = formas || nome !== "escola" ? 1 : FATIAS;
      ctx.fillStyle = est.cor;
      ctx.strokeStyle = "rgba(17,24,39,.75)";
      ctx.lineWidth = 1;
      ctx.globalAlpha = nome === "escola" ? (formas ? 0.85 : 0.55) : 0.95;
      for (let fatia = 0; fatia < fatias; fatia++) {
        for (let k = fatia; k < c.n; k += fatias) {
          if (!visivel(nome, c, k)) continue;
          const px = c.x[k] * escala - ox, py = c.y[k] * escala - oy;
          if (px < -12 || py < -12 || px > W || py > H) continue;
          if (!formas && nome === "escola") { ctx.fillRect(px - r, py - r, 2 * r, 2 * r); continue; }
          forma(ctx, est.forma, px, py, r);
          ctx.fill();
          if (nome !== "escola" || formas) {
            if (nome === "esporte" && c.sub[k] !== 1) { ctx.save(); ctx.fillStyle = "#fff"; ctx.fill(); ctx.restore(); ctx.strokeStyle = est.cor; ctx.lineWidth = 2; }
            ctx.stroke();
            ctx.strokeStyle = "rgba(17,24,39,.75)"; ctx.lineWidth = 1;
          }
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  // ------------------------------------------------------------------ montagem das camadas
  function projetar(lat, lon) {
    const s = Math.sin(lat * Math.PI / 180);
    return [(lon + 180) / 360 * 256, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256];
  }

  function montar(nome, dados, aceita, ufDe, subDe) {
    const C = {};
    dados.colunas.forEach((c, i) => { C[c] = i; });
    const linhas = dados.linhas.filter((l) => aceita(l, C));
    const n = linhas.length;
    const c = { n, C, linhas, x: new Float64Array(n), y: new Float64Array(n), uf: new Array(n), sub: new Uint8Array(n) };
    linhas.forEach((l, k) => {
      const [x, y] = projetar(l[C.lat], l[C.lon]);
      c.x[k] = x; c.y[k] = y; c.uf[k] = ufDe(l, C); c.sub[k] = subDe(l, C);
    });
    camadas[nome] = c;
  }

  function atualizarContagens() {
    const q = { escola: 0, "escola-publica": 0, "escola-privada": 0, cultura: 0, esporte: 0, "esporte-sem": 0 };
    const e = camadas.escola, cu = camadas.cultura, es = camadas.esporte;
    if (e) for (let k = 0; k < e.n; k++) {
      if (ufAtual && e.uf[k] !== ufAtual) continue;
      const priv = e.sub[k] === 4;
      q[priv ? "escola-privada" : "escola-publica"]++;
      if (filtro[priv ? "escola-privada" : "escola-publica"]) q.escola++;
    }
    if (cu) for (let k = 0; k < cu.n; k++) if (!ufAtual || cu.uf[k] === ufAtual) q.cultura++;
    if (es) for (let k = 0; k < es.n; k++) {
      if (ufAtual && es.uf[k] !== ufAtual) continue;
      if (es.sub[k] === 1) q.esporte++; else q["esporte-sem"]++;
    }
    if (filtro["esporte-sem"]) q.esporte += q["esporte-sem"];
    for (const k in q) el("qtd-" + k).textContent = camadas[k.split("-")[0]] ? fmt(q[k]) : "…";
  }

  // ------------------------------------------------------------------ clique
  function maisProximo(latlng) {
    const z = mapa.getZoom(), alvo = mapa.project(latlng, z), escala = Math.pow(2, z);
    let melhor = null;
    for (const nome of ORDEM.slice().reverse()) { // cultura/esporte tem prioridade sobre escola
      const c = camadas[nome];
      if (!c || !filtro[nome]) continue;
      const lim = Math.max(raio(nome, z) + 4, 7);
      let menor = lim * lim;
      for (let k = 0; k < c.n; k++) {
        if (!visivel(nome, c, k)) continue;
        const dx = c.x[k] * escala - alvo.x, dy = c.y[k] * escala - alvo.y, d2 = dx * dx + dy * dy;
        if (d2 <= menor) { menor = d2; melhor = { nome, k }; }
      }
      if (melhor) return melhor;
    }
    return null;
  }

  function htmlEscola(l, C) {
    return '<div class="pop"><h4>' + esc(l[C.nome]) + "</h4>" +
      '<div class="faixa" style="border-color:' + ESTILO.escola.cor + '">Escola · ' + esc(REDE[l[C.rede]]) + " · " +
      esc(LOCAL[l[C.localizacao]]) + "</div>" +
      "<div>" + esc(l[C.municipio]) + " - " + esc(l[C.uf]) + "</div>" +
      '<div class="muted">Código INEP ' + esc(l[C.codigo]) + "</div>" +
      '<div class="fonte">Fonte: INEP, Censo Escolar 2025. Local: ' + esc(ORIGEM_ESCOLA[l[C.origem]] || l[C.origem]) + ".</div></div>";
  }

  function htmlCultura(l, C) {
    let h = '<div class="pop"><h4>' + esc(l[C.nome]) + "</h4>" +
      '<div class="faixa" style="border-color:' + ESTILO.cultura.cor + '">Ponto de Cultura</div>';
    if (l[C.entidade]) h += '<div class="muted">' + esc(l[C.entidade]) + "</div>";
    if (l[C.endereco]) h += "<div>" + esc(l[C.endereco]) + "</div>";
    h += "<div>" + esc(l[C.municipio]) + (l[C.uf] ? " - " + esc(l[C.uf]) : "") + "</div>";
    if (l[C.atuacao]) h += "<div><strong>Atuação:</strong> " + esc(l[C.atuacao]) + "</div>";
    return h + '<div class="fonte">Fonte: Ministério da Cultura, Rede Cultura Viva (ponto nº ' + esc(l[C.id]) +
      "), dados.gov.br. Licença CC BY.</div></div>";
  }

  function htmlEsporte(l, C) {
    const sem = l[C.estrutura] !== "C";
    let h = '<div class="pop"><h4>' + esc(l[C.nome]) + "</h4>" +
      '<div class="faixa" style="border-color:' + ESTILO.esporte.cor + '">' + esc(titulo(l[C.tipo])) + "</div>" +
      "<div>Área: " + esc(AREA_ESPORTE[l[C.area]] || "") + (l[C.natureza] ? " · " + esc(titulo(l[C.natureza])) : "") + "</div>";
    if (sem) h += '<div class="muted">Local levantado sem estrutura esportiva.</div>';
    if (l[C.entidade]) h += '<div class="muted">' + esc(titulo(l[C.entidade])) + "</div>";
    if (l[C.endereco]) h += "<div>" + esc(l[C.endereco]) + "</div>";
    h += '<div class="muted">Território: ' + esc(l[C.territorio]) + "</div>";
    return h + '<div class="fonte">Fonte: Ministério do Esporte, Levantamento de dados sobre Infraestruturas de ' +
      "esporte, dados.gov.br. Licença CC BY.</div></div>";
  }

  mapa.on("click", (ev) => {
    const p = maisProximo(ev.latlng);
    if (!p) return;
    const c = camadas[p.nome], l = c.linhas[p.k];
    const html = p.nome === "escola" ? htmlEscola(l, c.C) : p.nome === "cultura" ? htmlCultura(l, c.C) : htmlEsporte(l, c.C);
    L.popup({ maxWidth: 330 }).setLatLng([l[c.C.lat], l[c.C.lon]]).setContent(html).openOn(mapa);
  });

  // ------------------------------------------------------------------ controles
  for (const k of Object.keys(filtro)) {
    el("chk-" + k).addEventListener("change", (ev) => {
      filtro[k] = ev.target.checked;
      mapa.closePopup();
      atualizarContagens();
      camadaPontos.redesenhar();
    });
  }

  // Enquadra do percentil 1 ao 99 (alguns pontos tem a UF de um estado e a coordenada em outro)
  function enquadrarUf() {
    if (!ufAtual) { mapa.setView([-14.5, -52], 4); return; }
    const lats = [], lons = [];
    for (const nome of ORDEM) {
      const c = camadas[nome];
      if (!c) continue;
      for (let k = 0; k < c.n; k++) if (c.uf[k] === ufAtual) { lats.push(c.linhas[k][c.C.lat]); lons.push(c.linhas[k][c.C.lon]); }
    }
    if (!lats.length) return;
    const q = (v, p) => { const s = v.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
    mapa.fitBounds([[q(lats, 0.01), q(lons, 0.01)], [q(lats, 0.99), q(lons, 0.99)]], { padding: [20, 20] });
  }

  el("sel-uf").addEventListener("change", (ev) => {
    ufAtual = ev.target.value;
    mapa.closePopup();
    const url = new URL(location.href);
    if (ufAtual) url.searchParams.set("uf", ufAtual); else url.searchParams.delete("uf");
    history.replaceState(null, "", url);
    atualizarContagens();
    camadaPontos.redesenhar();
    enquadrarUf();
  });

  // ------------------------------------------------------------------ carga
  const NOMES_UF = { AC: "Acre", AL: "Alagoas", AP: "Amapá", AM: "Amazonas", BA: "Bahia", CE: "Ceará",
    DF: "Distrito Federal", ES: "Espírito Santo", GO: "Goiás", MA: "Maranhão", MT: "Mato Grosso",
    MS: "Mato Grosso do Sul", MG: "Minas Gerais", PA: "Pará", PB: "Paraíba", PR: "Paraná", PE: "Pernambuco",
    PI: "Piauí", RJ: "Rio de Janeiro", RN: "Rio Grande do Norte", RS: "Rio Grande do Sul", RO: "Rondônia",
    RR: "Roraima", SC: "Santa Catarina", SP: "São Paulo", SE: "Sergipe", TO: "Tocantins" };
  const sel = el("sel-uf");
  Object.keys(NOMES_UF).sort((a, b) => NOMES_UF[a].localeCompare(NOMES_UF[b], "pt-BR")).forEach((uf) => {
    const o = document.createElement("option");
    o.value = uf; o.textContent = NOMES_UF[uf];
    sel.appendChild(o);
  });
  const pedido = (new URLSearchParams(location.search).get("uf") || "").toUpperCase();
  if (NOMES_UF[pedido]) { ufAtual = pedido; sel.value = pedido; }

  const status = el("status-carga");
  const json = (url) => fetch(url).then((r) => { if (!r.ok) throw new Error(url + ": HTTP " + r.status); return r.json(); });
  let prontas = 0;
  function pronta() {
    prontas++;
    atualizarContagens();
    camadaPontos.redesenhar();
    if (prontas === 1 || ufAtual) enquadrarUf();
    const total = ORDEM.reduce((s, n) => s + (camadas[n] ? camadas[n].n : 0), 0);
    status.textContent = prontas < 3 ? "Carregando… (" + prontas + " de 3 camadas)" : fmt(total) + " pontos no mapa";
  }

  json("data/pontos_cultura/pontos.json").then((d) => {
    montar("cultura", d, () => true, (l, C) => l[C.uf], () => 1);
    pronta();
  }).catch((e) => { console.error(e); status.textContent = "Falha ao carregar os Pontos de Cultura."; });

  json("data/esporte_infraestrutura/locais.json").then((d) => {
    montar("esporte", d, () => true, (l, C) => l[C.uf], (l, C) => (l[C.estrutura] === "C" ? 1 : 0));
    el("n-territorios").textContent = Object.keys(d.totais.territorios).length;
    pronta();
  }).catch((e) => { console.error(e); status.textContent = "Falha ao carregar o esporte."; });

  json("data/censo_2025/escolas.json").then((d) => {
    // so escolas em atividade (situacao 1) com coordenada
    montar("escola", d, (l, C) => l[C.situacao] === 1 && l[C.lat] !== null && l[C.lon] !== null,
      (l, C) => l[C.uf], (l, C) => l[C.rede]);
    pronta();
  }).catch((e) => { console.error(e); status.textContent = "Falha ao carregar as escolas."; });
})();
