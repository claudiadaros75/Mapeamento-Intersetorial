/* =============================================================================
   Mapa conjunto: escolas, Pontos de Cultura, estruturas esportivas e
   entidades de assistencia social (CNEAS)
   -----------------------------------------------------------------------------
   Copia de js/escolas_cultura_esporte.js com a camada do CNEAS a mais:
     data/cneas/entidades.json (scripts/commands/cneas__gerar_dados_web.py)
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
    cneas: { cor: "#cc79a7", forma: "quadrado" },
  };
  const ORDEM = ["escola", "cultura", "esporte", "cneas"]; // a ultima fica por cima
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
  const PRECISAO_CNEAS = { N: "no número exato do endereço", A: "no número aproximado do endereço",
                          L: "só na rua (logradouro), sem o número", P: "só pelo CEP", M: "só no município" };
  const FONTE_CNEAS = { C: "CNEFE 2022 (IBGE)", B: "BrasilAPI", O: "Nominatim (OpenStreetMap)" };
  const AREA_ESPORTE = { ED: "Educação", EP: "Espaços públicos", SA: "Saúde", AS: "Assistência social", OU: "Outra" };

  const filtro = { escola: true, "escola-publica": true, "escola-privada": true, cultura: true, esporte: true,
                   "esporte-sem": false, cneas: true };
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
    "Dados: INEP (Censo Escolar 2025), IBGE (CNEFE 2022, malha), MinC e Ministério do Esporte (CC BY), MDS (CNEAS)");

  // ------------------------------------------------------------------ malhas do IBGE
  // Controles de composicao iguais aos do Explorador de Malhas (ibge_malhas.html,
  // js/app.js): varias malhas combinadas, auto-recorte por zoom, preenchimento
  // colorido (regioes com cor fixa, UFs em tons da regiao, municipios com paleta
  // propria), contorno das UFs sempre por cima, painel de malhas ativas e
  // detalhes da area sob o mouse. As malhas ficam num painel ABAIXO dos pontos.
  mapa.createPane("malhas").style.zIndex = 350;
  mapa.createPane("malhasBorda").style.zIndex = 360;
  mapa.getPane("malhasBorda").style.pointerEvents = "none";

  const MALHAS = {
    pais: { arquivo: "BR_pais_2024_minima.geojson", nome: "Contorno do País (Brasil)", feicoes: 1, tamanho: "~15 KB", cor: "#111827", peso: 2.2 },
    regioes: { arquivo: "BR_regioes_2024_minima.geojson", nome: "Grandes Regiões", feicoes: 5, tamanho: "~33 KB", cor: "#4c1d95", peso: 2 },
    uf: { arquivo: "BR_uf_2024_minima.geojson", nome: "Unidades da Federação", feicoes: 27, tamanho: "~117 KB", cor: "#1e293b", peso: 2.2 },
    intermediarias: { arquivo: "BR_intermediarias_2024_minima.geojson", nome: "Regiões Geográficas Intermediárias", feicoes: 133, tamanho: "~0,8 MB", cor: "#b45309", peso: 1.3, porUf: true },
    imediatas: { arquivo: "BR_imediatas_2024_minima.geojson", nome: "Regiões Geográficas Imediatas", feicoes: 510, tamanho: "~1,5 MB", cor: "#0e7490", peso: 1, porUf: true },
    municipios: { arquivo: "BR_municipios_2024_minima.geojson", nome: "Municípios", feicoes: 5571, tamanho: "~5,5 MB (pesado)", cor: "#475569", peso: 0.6, porUf: true },
  };
  const ORDEM_MALHAS = ["pais", "regioes", "uf", "intermediarias", "imediatas", "municipios"]; // a ultima por cima
  const geoCache = {}; // chave -> Promise<{ geo, bytes, ms }>
  const malha = { ligadas: { uf: true }, auto: false, colorir: false, opacidade: 0.35 };
  let bordaUf = null;

  // Cores (mesma logica de js/app.js)
  const COR_REGIAO = { 1: "#2b83ba", 2: "#abdda4", 3: "#fdae61", 4: "#d7191c", 5: "#ffffbf" };
  const COR_PAIS = "#64748b";
  const PALETA_MUN = ["#f97316", "#a855f7", "#14b8a6", "#eab308", "#ec4899", "#22c55e",
                      "#0ea5e9", "#f43f5e", "#84cc16", "#8b5cf6", "#06b6d4", "#d946ef"];
  const PASSOS_UF = [0, -16, 14, -28, 26, -8, 8, 20, -20];
  const PALETA_RG = ["#fbbf24", "#34d399", "#60a5fa", "#f472b6", "#a78bfa", "#fb923c", "#2dd4bf", "#facc15"];
  function hash(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33) ^ s.charCodeAt(i); return Math.abs(h); }
  function hexHsl(hex) {
    const r = parseInt(hex.slice(1, 3), 16) / 255, g = parseInt(hex.slice(3, 5), 16) / 255, b = parseInt(hex.slice(5, 7), 16) / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
    let h = 0, s = 0;
    if (mx !== mn) {
      const d = mx - mn;
      s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
      h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
      h /= 6;
    }
    return { h: h * 360, s: s * 100, l: l * 100 };
  }
  function hslHex(h, s, l) {
    s /= 100; l /= 100;
    const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return "#" + [0, 8, 4].map((n) => Math.round(255 * f(n)).toString(16).padStart(2, "0")).join("");
  }
  function corPreenchimento(chave, p) {
    const reg = COR_REGIAO[p.cd_regiao || p.codarea] || "#60a5fa";
    if (chave === "pais") return COR_PAIS;
    if (chave === "regioes") return COR_REGIAO[p.codarea] || "#60a5fa";
    if (chave === "uf") {
      const hsl = hexHsl(reg);
      return hslHex(hsl.h, hsl.s, Math.min(80, Math.max(22, hsl.l + PASSOS_UF[hash(String(p.sigla || p.codarea)) % PASSOS_UF.length])));
    }
    if (chave === "municipios") return PALETA_MUN[hash(String(p.codarea)) % PALETA_MUN.length];
    return PALETA_RG[hash(String(p.codarea)) % PALETA_RG.length]; // intermediarias e imediatas
  }

  function estiloMalha(chave, f) {
    const m = MALHAS[chave];
    return {
      pane: "malhas", color: m.cor, weight: m.peso, opacity: 0.8,
      fill: true, fillColor: corPreenchimento(chave, f.properties),
      fillOpacity: malha.colorir ? malha.opacidade : 0,
    };
  }

  function rotuloMalha(chave, p) {
    if (chave === "pais") return "Brasil";
    if (chave === "regioes") return "Região " + esc(p.nome);
    if (chave === "uf") return esc(p.nome) + " (" + esc(p.sigla) + ")";
    const tipo = chave === "intermediarias" ? "Região intermediária " : chave === "imediatas" ? "Região imediata " : "";
    return tipo + esc(p.nome) + " - " + esc(p.sigla_uf);
  }

  function detalhesArea(chave, p) {
    const linhas = [["Malha", MALHAS[chave].nome], ["Nome", p.nome || "Brasil"], ["Código IBGE", p.codarea]];
    if (p.nm_rg_imediata && chave === "municipios") linhas.push(["Região imediata", p.nm_rg_imediata]);
    if (p.nm_rg_intermediaria && chave !== "intermediarias") linhas.push(["Região intermediária", p.nm_rg_intermediaria]);
    if (p.sigla_uf || (chave === "uf" && p.sigla)) linhas.push(["UF", p.sigla_uf || p.sigla]);
    if (p.nm_regiao) linhas.push(["Região", p.nm_regiao]);
    el("detalhe-area").innerHTML = '<table class="detail-table">' +
      linhas.map(([a, b]) => '<tr><td class="label">' + esc(a) + ':</td><td class="value">' + esc(b) + "</td></tr>").join("") + "</table>";
  }

  function carregarMalha(chave) {
    if (!geoCache[chave]) {
      const t0 = performance.now();
      geoCache[chave] = fetch("data/" + MALHAS[chave].arquivo).then((r) => {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.text();
      }).then((txt) => ({ geo: JSON.parse(txt), bytes: txt.length, ms: performance.now() - t0, usos: 0 }));
    }
    return geoCache[chave];
  }

  function desenharMalha(chave) {
    const m = MALHAS[chave];
    if (m.camada) { mapa.removeLayer(m.camada); m.camada = null; }
    if (!malha.ligadas[chave]) { reordenarMalhas(); return; }
    el("chk-malha-" + chave).closest("label").classList.add("carregando");
    carregarMalha(chave).then((c) => {
      el("chk-malha-" + chave).closest("label").classList.remove("carregando");
      if (!malha.ligadas[chave] || m.camada) return;
      c.usos++;
      m.info = { bytes: c.bytes, ms: c.ms, cache: c.usos > 1 };
      m.camada = L.geoJSON(c.geo, {
        pane: "malhas",
        filter: (f) => !(m.porUf && ufAtual) || f.properties.sigla_uf === ufAtual,
        style: (f) => estiloMalha(chave, f),
        onEachFeature: (f, lyr) => {
          lyr.bindTooltip(rotuloMalha(chave, f.properties), { sticky: true, className: "rotulo" });
          lyr.on("mouseover", (ev) => {
            ev.target.setStyle({ weight: Math.max(m.peso + 1.5, 2.5), color: "#1e3a8a", fillOpacity: Math.max(malha.colorir ? malha.opacidade : 0, 0.12), fillColor: malha.colorir ? corPreenchimento(chave, f.properties) : "#1e3a8a" });
            detalhesArea(chave, f.properties);
          });
          lyr.on("mouseout", (ev) => ev.target.setStyle(estiloMalha(chave, f)));
        },
      }).addTo(mapa);
      m.n = m.camada.getLayers().length;
      reordenarMalhas();
    }).catch(() => {
      const lab = el("chk-malha-" + chave).closest("label");
      lab.classList.remove("carregando");
      lab.title = "Não foi possível carregar esta malha.";
      el("chk-malha-" + chave).checked = false;
      malha.ligadas[chave] = false;
      painelMalhas();
    });
  }

  // Pais por baixo, municipios por cima; o contorno das UFs fica acima de tudo
  // (sem capturar o mouse) para o "perfil" dos estados nao se perder.
  function reordenarMalhas() {
    for (const chave of ORDEM_MALHAS) if (MALHAS[chave].camada) MALHAS[chave].camada.bringToFront();
    const precisaBorda = malha.ligadas.uf && ORDEM_MALHAS.slice(3).some((k) => malha.ligadas[k]);
    if (bordaUf) { mapa.removeLayer(bordaUf); bordaUf = null; }
    if (precisaBorda) {
      carregarMalha("uf").then((c) => {
        if (bordaUf || !malha.ligadas.uf) return;
        bordaUf = L.geoJSON(c.geo, { pane: "malhasBorda", interactive: false,
          style: { color: MALHAS.uf.cor, weight: MALHAS.uf.peso, opacity: 0.9, fill: false } }).addTo(mapa);
      });
    }
    painelMalhas();
  }

  function painelMalhas() {
    const ativas = ORDEM_MALHAS.filter((k) => malha.ligadas[k] && MALHAS[k].camada);
    el("malhas-ativas").innerHTML = ativas.length ? ativas.map((k) => {
      const m = MALHAS[k], i = m.info || {};
      const tam = i.bytes ? (i.bytes / 1024 > 1024 ? (i.bytes / 1048576).toFixed(1) + " MB" : (i.bytes / 1024).toFixed(1) + " KB") : m.tamanho;
      const tempo = i.cache ? "cache local" : i.ms ? Math.round(i.ms) + " ms" : "-";
      return '<div class="active-layer-chip"><div class="active-layer-chip-header"><span class="active-layer-name">' +
        '<span class="ln" style="border-color:' + m.cor + '"></span> ' + esc(m.nome) + '</span><span class="badge-count">' +
        fmt(m.n || 0) + " feições</span></div>" + '<div class="active-layer-meta"><code>' + esc(m.arquivo) + "</code> · " +
        tam + " · " + tempo + "</div></div>";
    }).join("") : '<div class="empty-state">Nenhuma malha selecionada</div>';
    el("legenda-regioes").hidden = !(malha.colorir && (malha.ligadas.regioes || malha.ligadas.uf));
  }

  function ligarMalha(chave, ligar) {
    malha.ligadas[chave] = ligar;
    el("chk-malha-" + chave).checked = ligar;
    desenharMalha(chave);
  }

  // Auto-recorte por zoom (mesma escala do Explorador de Malhas)
  function malhaDoZoom(z) { return z <= 3 ? "pais" : z === 4 ? "regioes" : z <= 7 ? "uf" : "municipios"; }
  function aplicarAuto() {
    if (!malha.auto) return;
    const alvo = malhaDoZoom(mapa.getZoom());
    for (const k of ORDEM_MALHAS) if (!!malha.ligadas[k] !== (k === alvo)) ligarMalha(k, k === alvo);
  }
  mapa.on("zoomend", aplicarAuto);

  for (const chave of ORDEM_MALHAS) {
    const chk = el("chk-malha-" + chave);
    chk.checked = !!malha.ligadas[chave];
    chk.addEventListener("change", (ev) => {
      if (malha.auto) { malha.auto = false; el("chk-malha-auto").checked = false; } // escolha manual desliga o auto
      ligarMalha(chave, ev.target.checked);
    });
    if (malha.ligadas[chave]) desenharMalha(chave);
  }
  el("chk-malha-auto").addEventListener("change", (ev) => { malha.auto = ev.target.checked; aplicarAuto(); });

  function reestilizar() {
    for (const k of ORDEM_MALHAS) {
      const m = MALHAS[k];
      if (m.camada) m.camada.eachLayer((lyr) => lyr.setStyle(estiloMalha(k, lyr.feature)));
    }
    painelMalhas();
  }
  el("chk-malha-colorir").addEventListener("change", (ev) => {
    malha.colorir = ev.target.checked;
    el("rng-opacidade").disabled = !malha.colorir;
    reestilizar();
  });
  el("rng-opacidade").addEventListener("input", (ev) => {
    malha.opacidade = Number(ev.target.value) / 100;
    el("val-opacidade").textContent = ev.target.value + "%";
    reestilizar();
  });

  // ------------------------------------------------------------------ canvas dos pontos
  const CamadaPontos = L.Layer.extend({
    onAdd(map) {
      this._canvas = L.DomUtil.create("canvas", "leaflet-zoom-hide");
      this._canvas.style.pointerEvents = "none"; // deixa o mouse chegar nas malhas; o clique vem pelo mapa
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
    else if (f === "quadrado") ctx.rect(px - r, py - r, 2 * r, 2 * r);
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
    const q = { escola: 0, "escola-publica": 0, "escola-privada": 0, cultura: 0, esporte: 0, "esporte-sem": 0,
                cneas: 0 };
    const e = camadas.escola, cu = camadas.cultura, es = camadas.esporte, cn = camadas.cneas;
    if (cn) for (let k = 0; k < cn.n; k++) if (!ufAtual || cn.uf[k] === ufAtual) q.cneas++;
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

  function htmlCneas(l, C) {
    let h = '<div class="pop"><h4>' + esc(l[C.nome]) + "</h4>" +
      '<div class="faixa" style="border-color:' + ESTILO.cneas.cor + '">Entidade de assistência social (CNEAS)</div>' +
      "<div>" + esc(l[C.endereco]) + "</div>" +
      '<div class="muted">CNPJ ' + esc(l[C.cnpj]) + (l[C.concluido] ? " · cadastro concluído em " + esc(l[C.concluido]) : "") + "</div>";
    if (l[C.endereco_geo]) h += '<div class="muted">Endereço encontrado: ' + esc(l[C.endereco_geo]) + "</div>";
    return h + '<div class="fonte">Fonte: MDS, CNEAS. Localizada ' + esc(PRECISAO_CNEAS[l[C.precisao]] || "") +
      ", por " + esc(FONTE_CNEAS[l[C.fonte]] || "geocodificação") + ".</div></div>";
  }

  mapa.on("click", (ev) => {
    const p = maisProximo(ev.latlng);
    if (!p) return;
    const c = camadas[p.nome], l = c.linhas[p.k];
    const html = p.nome === "escola" ? htmlEscola(l, c.C) : p.nome === "cultura" ? htmlCultura(l, c.C)
      : p.nome === "cneas" ? htmlCneas(l, c.C) : htmlEsporte(l, c.C);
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
    for (const chave of ORDEM_MALHAS) if (MALHAS[chave].porUf) desenharMalha(chave);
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
  if (NOMES_UF[pedido]) {
    ufAtual = pedido; sel.value = pedido;
    for (const chave of ORDEM_MALHAS) if (MALHAS[chave].porUf && malha.ligadas[chave]) desenharMalha(chave);
  }

  const status = el("status-carga");
  const json = (url) => fetch(url).then((r) => { if (!r.ok) throw new Error(url + ": HTTP " + r.status); return r.json(); });
  let prontas = 0;
  function pronta() {
    prontas++;
    atualizarContagens();
    camadaPontos.redesenhar();
    if (prontas === 1 || ufAtual) enquadrarUf();
    const total = ORDEM.reduce((s, n) => s + (camadas[n] ? camadas[n].n : 0), 0);
    status.textContent = prontas < 4 ? "Carregando… (" + prontas + " de 4 camadas)" : fmt(total) + " pontos no mapa";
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

  json("data/cneas/entidades.json").then((d) => {
    montar("cneas", d, () => true, (l, C) => l[C.uf], () => 1);
    el("n-cneas").textContent = fmt(d.totais.no_mapa);
    el("n-cneas-total").textContent = fmt(d.totais.entidades);
    el("n-cneas-sem").textContent = fmt(d.totais.sem_coordenada);
    pronta();
  }).catch((e) => { console.error(e); status.textContent = "Falha ao carregar o CNEAS."; });

  json("data/censo_2025/escolas.json").then((d) => {
    // so escolas em atividade (situacao 1) com coordenada
    montar("escola", d, (l, C) => l[C.situacao] === 1 && l[C.lat] !== null && l[C.lon] !== null,
      (l, C) => l[C.uf], (l, C) => l[C.rede]);
    pronta();
  }).catch((e) => { console.error(e); status.textContent = "Falha ao carregar as escolas."; });
})();
