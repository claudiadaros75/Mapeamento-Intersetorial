/* =============================================================================
   Mapa do CNEAS (entidades de assistencia social)
   -----------------------------------------------------------------------------
   Dados: data/cneas/entidades.json, gerado por
   scripts/commands/cneas__gerar_dados_web.py a partir de
   data/cneas-/relatorio_consulta_publica_csv.geocoded_completo.csv.
   ~14,5 mil pontos: L.circleMarker num renderer de canvas (SVG ficaria lento).
   Cor = precisao da geocodificacao (N numero exato, A aproximado, L so a rua,
   P so o CEP, M so o municipio).
   ============================================================================= */

(function () {
  "use strict";

  const COR = { N: "#0072b2", A: "#56b4e9", L: "#e69f00", P: "#d55e00", M: "#cc79a7" };
  const PRECISAO = { N: "no número exato do endereço", A: "no número aproximado do endereço",
                     L: "só na rua (logradouro), sem o número", P: "só pelo CEP", M: "só no município" };
  const FONTE = { C: "CNEFE 2022 (IBGE)", B: "BrasilAPI", O: "Nominatim (OpenStreetMap)" };
  const NOMES_UF = { AC: "Acre", AL: "Alagoas", AP: "Amapá", AM: "Amazonas", BA: "Bahia", CE: "Ceará",
    DF: "Distrito Federal", ES: "Espírito Santo", GO: "Goiás", MA: "Maranhão", MT: "Mato Grosso",
    MS: "Mato Grosso do Sul", MG: "Minas Gerais", PA: "Pará", PB: "Paraíba", PR: "Paraná", PE: "Pernambuco",
    PI: "Piauí", RJ: "Rio de Janeiro", RN: "Rio Grande do Norte", RS: "Rio Grande do Sul", RO: "Rondônia",
    RR: "Roraima", SC: "Santa Catarina", SP: "São Paulo", SE: "Sergipe", TO: "Tocantins" };

  const filtro = { N: true, A: true, L: true, P: true, M: true };
  let ufAtual = "";
  let pontos = []; // { l, marcador }
  let C = {};

  const el = (id) => document.getElementById(id);
  const fmt = (n) => Number(n).toLocaleString("pt-BR");
  function esc(t) {
    const d = document.createElement("div");
    d.textContent = t === null || t === undefined ? "" : String(t);
    return d.innerHTML;
  }

  // ------------------------------------------------------------------ mapa
  const mapa = L.map("mapa", { zoomSnap: 1, preferCanvas: true }).setView([-14.5, -52], 4);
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
  mapa.attributionControl.addAttribution("Dados: MDS (CNEAS), IBGE (CNEFE 2022), OpenStreetMap (Nominatim)");

  // Contorno das UFs por baixo, para dar referencia
  fetch("data/BR_uf_2024_minima.geojson").then((r) => (r.ok ? r.json() : null)).then((g) => {
    if (g) L.geoJSON(g, { interactive: false, style: { color: "#1e293b", weight: 1.2, opacity: 0.6, fill: false } })
      .addTo(mapa).bringToBack();
  }).catch(() => {});

  const grupo = L.featureGroup().addTo(mapa);

  function popup(l) {
    let h = '<div class="pop"><h4>' + esc(l[C.nome]) + "</h4>" +
      '<div class="faixa" style="border-color:' + COR[l[C.precisao]] + '">Entidade de assistência social (CNEAS)</div>' +
      "<div>" + esc(l[C.endereco]) + "</div>" +
      '<div class="muted">CNPJ ' + esc(l[C.cnpj]) +
      (l[C.concluido] ? " · cadastro concluído em " + esc(l[C.concluido]) : "") + "</div>";
    if (l[C.endereco_geo]) h += '<div class="muted">Endereço encontrado: ' + esc(l[C.endereco_geo]) + "</div>";
    return h + '<div class="fonte">Fonte: MDS, CNEAS. Localizada ' + esc(PRECISAO[l[C.precisao]] || "") +
      ", por " + esc(FONTE[l[C.fonte]] || "geocodificação") + ".</div></div>";
  }

  function visivel(l) {
    return filtro[l[C.precisao]] !== false && (!ufAtual || l[C.uf] === ufAtual);
  }

  function atualizar(enquadrar) {
    grupo.clearLayers();
    const q = { N: 0, A: 0, L: 0, P: 0, M: 0 };
    for (const p of pontos) {
      if (ufAtual && p.l[C.uf] !== ufAtual) continue;
      q[p.l[C.precisao]] = (q[p.l[C.precisao]] || 0) + 1;
      if (visivel(p.l)) grupo.addLayer(p.marcador);
    }
    for (const k in q) if (el("qtd-" + k)) el("qtd-" + k).textContent = fmt(q[k]);
    el("status-carga").textContent = fmt(grupo.getLayers().length) + " entidades no mapa";
    if (enquadrar) {
      if (grupo.getLayers().length) mapa.fitBounds(grupo.getBounds(), { padding: [30, 30], maxZoom: 12 });
      else mapa.setView([-14.5, -52], 4);
    }
  }

  // ------------------------------------------------------------------ controles
  const sel = el("sel-uf");
  for (const k of Object.keys(filtro)) {
    el("chk-" + k).addEventListener("change", (ev) => { filtro[k] = ev.target.checked; atualizar(false); });
  }
  sel.addEventListener("change", (ev) => {
    ufAtual = ev.target.value;
    mapa.closePopup();
    const url = new URL(location.href);
    if (ufAtual) url.searchParams.set("uf", ufAtual); else url.searchParams.delete("uf");
    history.replaceState(null, "", url);
    atualizar(true);
  });

  // ------------------------------------------------------------------ carga
  fetch("data/cneas/entidades.json").then((r) => {
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }).then((d) => {
    d.colunas.forEach((c, i) => { C[c] = i; });
    pontos = d.linhas.map((l) => ({
      l,
      marcador: L.circleMarker([l[C.lat], l[C.lon]], {
        radius: 5, color: "#111827", weight: 1, fillColor: COR[l[C.precisao]] || "#999", fillOpacity: 0.9,
      }).bindPopup(() => popup(l), { maxWidth: 330 })
        .bindTooltip(esc(l[C.nome]) + " - " + esc(l[C.municipio]) + "/" + esc(l[C.uf])),
    }));

    // So os estados que tem entidade no mapa
    const ufs = Object.keys(d.totais.ufs).filter((u) => NOMES_UF[u]);
    ufs.sort((a, b) => NOMES_UF[a].localeCompare(NOMES_UF[b], "pt-BR")).forEach((uf) => {
      const o = document.createElement("option");
      o.value = uf; o.textContent = NOMES_UF[uf] + " (" + fmt(d.totais.ufs[uf]) + ")";
      sel.appendChild(o);
    });
    el("n-total").textContent = fmt(d.totais.entidades);
    el("n-mapa").textContent = fmt(d.totais.no_mapa);
    el("n-sem").textContent = fmt(d.totais.sem_coordenada);
    el("n-fonte-C").textContent = fmt(d.totais.fonte.C || 0);
    el("n-fonte-O").textContent = fmt(d.totais.fonte.O || 0);

    const pedido = (new URLSearchParams(location.search).get("uf") || "").toUpperCase();
    if (d.totais.ufs[pedido]) { ufAtual = pedido; sel.value = pedido; }
    atualizar(true);
  }).catch((e) => { console.error(e); el("status-carga").textContent = "Falha ao carregar o CNEAS."; });
})();
