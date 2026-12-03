// ============================================================
// red/uiRed.js — Interfaz del modo ejercicios (red.html)
// ============================================================
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const num = (x, d = 2) => {
    if (x === undefined || x === null) return "—";
    if (typeof x === "string") return x;
    if (!Number.isFinite(x)) return x === Infinity ? "∞" : "—";
    return Number.isInteger(x) ? String(x) : x.toFixed(d).replace(/\.?0+$/, "");
  };

  let cfg = null;

  // ─── Pestañas ───────────────────────────────────────────────
  function mostrarTab(nombre) {
    document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("activa", b.dataset.tab === nombre));
    document.querySelectorAll(".tab").forEach((s) => s.classList.toggle("activa", s.id === `tab-${nombre}`));
    if (nombre === "entregables") renderMermaid();
  }

  // Mermaid mide el texto, así que solo se dibuja con la pestaña visible.
  async function renderMermaid() {
    const cont = $("tab-entregables");
    if (!cont.classList.contains("activa")) return;
    const nodos = [...cont.querySelectorAll("pre.mermaid:not([data-processed])")];
    if (!nodos.length) return;
    if (!window.__mermaid) {
      nodos.forEach((n) => n.classList.add("fuente"));
      if (window.__mermaidError && !cont.querySelector(".aviso-mermaid")) {
        cont.insertAdjacentHTML("afterbegin", `<p class="nota aviso-mermaid">No se pudo cargar Mermaid (¿sin internet?). Se muestra el código de cada diagrama: se puede pegar en mermaid.live.</p>`);
      }
      return;
    }
    try { await window.__mermaid.run({ nodes: nodos }); }
    catch (e) { console.error("Mermaid:", e); }
  }
  window.addEventListener("mermaid-listo", renderMermaid);

  // ─── Carga de un ejercicio / configuración ─────────────────
  function cargar(nuevo) {
    cfg = nuevo;
    $("cfgTxt").value = JSON.stringify(cfg, null, 2);
    $("duracion").value = cfg.duracion;
    $("cfgErr").textContent = "";
    renderEnunciado();
    renderEntregables();
    $("tab-matriz").innerHTML = `<p class="vacio">Presioná ▶ Simular.</p>`;
    $("tab-resultados").innerHTML = `<p class="vacio">Presioná ▶ Simular.</p>`;
  }

  function renderEnunciado() {
    $("tab-enunciado").innerHTML = `
      <h3>${esc(cfg.id ?? "")} — ${esc(cfg.titulo ?? "Configuración propia")}</h3>
      <p class="meta">${esc(cfg.fecha ?? "")} · unidad de tiempo: ${esc(cfg.unidad ?? "—")} · duración simulada: ${esc(cfg.duracion)} ${esc(cfg.unidad ?? "")}</p>
      ${cfg.enunciado ? `<div class="enunciado">${esc(cfg.enunciado)}</div>` : ""}
      <h2>Supuestos del modelo</h2>
      ${(cfg.supuestos ?? []).length ? `<ul class="supuestos">${cfg.supuestos.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>` : `<p class="vacio">Sin supuestos declarados.</p>`}
      <h2>Qué se responde</h2>
      <ul>${(cfg.preguntas ?? []).map((p) => `<li>${esc(p.texto)} → <code>${esc(p.formula)}</code></li>`).join("")}</ul>`;
  }

  function renderEntregables() {
    const cont = $("tab-entregables");
    try {
      const g = window.EntregablesRed.generar(cfg);
      cont.innerHTML = `<div class="indice">${g.secciones.map((s) => `<a href="#sec-${s.id}">${esc(s.titulo)}</a>`).join("")}</div>` +
        g.secciones.map((s) => `<h2 id="sec-${s.id}">${esc(s.titulo)}</h2>${s.html}`).join("");
    } catch (e) {
      cont.innerHTML = `<p class="error">No se pudieron generar los entregables: ${esc(e.message)}</p>`;
      console.error(e);
    }
    renderMermaid();
  }

  // ─── Simulación ─────────────────────────────────────────────
  function simular() {
    const semilla = parseInt($("semilla").value) || 1;
    const replicas = Math.max(1, parseInt($("replicas").value) || 1);
    const maxFilas = Math.max(1, parseInt($("maxFilas").value) || 300);
    const dur = parseFloat($("duracion").value);
    const opciones = { semilla, maxFilas, duracion: Number.isFinite(dur) ? dur : cfg.duracion };
    let r, rep = null;
    try {
      r = window.MotorRed.simular(cfg, opciones);
      if (replicas > 1) rep = window.MotorRed.replicar(cfg, replicas, opciones);
    } catch (e) {
      $("tab-resultados").innerHTML = `<p class="error">Error al simular: ${esc(e.message)}</p>`;
      mostrarTab("resultados");
      console.error(e);
      return;
    }
    renderMatriz(r, opciones);
    renderResultados(r, rep, opciones, replicas);
    mostrarTab("resultados");
  }

  function renderMatriz(r, op) {
    const { cat, filas } = r;
    const cab1 = `<tr><th rowspan="2">#</th><th rowspan="2">Hora actual</th><th rowspan="2">Evento</th>` +
      `<th class="g-prox" colspan="${cat.eventos.length}">Hora del próximo evento</th>` +
      `<th class="g-ve" colspan="${cat.ve.length}">Variables de estado</th>` +
      (cat.aux.length ? `<th class="g-aux" colspan="${cat.aux.length}">Auxiliares</th>` : "") + `</tr>`;
    const cab2 = `<tr>` +
      cat.eventos.map((e) => `<th class="g-prox" title="${esc(e.nombre)}">${esc(e.codigo)}<br><small>${esc(e.nombre)}</small></th>`).join("") +
      cat.ve.map((v) => `<th class="g-ve" title="${esc(v.desc)}">${esc(v.nombre)}</th>`).join("") +
      cat.aux.map((a) => `<th class="g-aux" title="${esc(a.calculo)}">${esc(a.nombre)}</th>`).join("") + `</tr>`;
    let prev = null;
    const celda = (clase, v, ant) => `<td class="${clase}${prev && String(v) !== String(ant) ? " cambio" : ""}">${esc(num(v))}</td>`;
    const cuerpo = filas.map((f) => {
      const tr = `<tr><td>${f.n}</td><td>${num(f.t, 3)}</td><td class="ev">${esc(f.evento)}</td>` +
        cat.eventos.map((e) => celda("g-prox", f.prox[e.clave] ?? Infinity, prev?.prox[e.clave] ?? Infinity)).join("") +
        cat.ve.map((v) => celda("g-ve", f.ve[v.clave], prev?.ve[v.clave])).join("") +
        cat.aux.map((a) => celda("g-aux", f.aux[a.clave], prev?.aux[a.clave])).join("") + `</tr>`;
      prev = f;
      return tr;
    }).join("");
    $("tab-matriz").innerHTML =
      `<p class="meta">Semilla ${op.semilla} · ${r.nEventos} eventos simulados · se muestran ${filas.length} filas` +
      `${r.nEventos + 1 > filas.length ? ` (subí "Filas de matriz" para ver más)` : ""} · en <b>negrita</b> lo que cambió respecto de la fila anterior · ∞ = evento no programado.</p>` +
      `<div class="matriz-wrap"><table class="matriz"><thead>${cab1}${cab2}</thead><tbody>${cuerpo}</tbody></table></div>`;
  }

  function renderResultados(r, rep, op, replicas) {
    const v = r.vars;
    const filasPreg = r.preguntas.map((p, i) => {
      const extra = rep ? `<td class="valor">${num(rep[i].promedio, 3)}</td><td>${num(rep[i].min, 3)} – ${num(rep[i].max, 3)}</td>` : "";
      return `<tr><td>${esc(p.texto)}</td><td><code>${esc(p.formula)}</code></td><td class="valor">${num(p.valor, 3)}</td>${extra}</tr>`;
    }).join("");
    const estaciones = cfg.estaciones.map((s) => `<tr><td>${esc(s.nombre)}</td><td>${num(v[`atendidos.${s.id}`])}</td>` +
      `<td>${num(v[`espera.${s.id}`], 3)}</td><td>${num(v[`colaMax.${s.id}`])}</td>` +
      `<td>${window.MotorRed.esInf(s.servidores) ? "—" : num(v[`ocupacion.${s.id}`], 1) + " %"}</td></tr>`).join("");
    const perdidos = Object.entries(v).filter(([k]) => k.startsWith("perdidos.")).map(([k, n]) => {
      const a = r.cat.aux.find((x) => x.clave === k);
      return `<tr><td>${esc(a?.nombre ?? k)}</td><td><code>${esc(k)}</code></td><td class="valor">${num(n)}</td></tr>`;
    }).join("");
    $("tab-resultados").innerHTML = `
      <h2>Respuesta a la pregunta del enunciado</h2>
      <table class="tabla resp"><thead><tr><th>Pregunta</th><th>Cálculo</th><th>Corrida (semilla ${op.semilla})</th>${rep ? `<th>Promedio de ${replicas} réplicas</th><th>Mín – máx</th>` : ""}</tr></thead><tbody>${filasPreg}</tbody></table>
      <h2>Balance de clientes</h2>
      <table class="tabla"><tbody>
        <tr><td>Llegadas externas</td><td class="valor">${num(v.llegadas)}</td></tr>
        ${v.generados ? `<tr><td>Generados por alimentación ilimitada</td><td class="valor">${num(v.generados)}</td></tr>` : ""}
        <tr><td>Salidas del sistema</td><td class="valor">${num(v.salidas)}</td></tr>
        <tr><td>Perdidos</td><td class="valor">${num(v.perdidos)}</td></tr>
        <tr><td>Siguen en el sistema al terminar</td><td class="valor">${num(v.en_sistema)}</td></tr>
      </tbody></table>
      ${perdidos ? `<h4>Detalle de perdidos</h4><table class="tabla"><tbody>${perdidos}</tbody></table>` : ""}
      <h2>Por estación</h2>
      <table class="tabla"><thead><tr><th>Estación</th><th>Servicios terminados</th><th>Espera promedio en cola (${esc(cfg.unidad ?? "")})</th><th>Cola máxima</th><th>Ocupación</th></tr></thead><tbody>${estaciones}</tbody></table>`;
  }

  // ─── Inicio ─────────────────────────────────────────────────
  function init() {
    const sel = $("selEj");
    for (const e of window.EJERCICIOS_RED) {
      const o = document.createElement("option");
      o.value = e.id;
      o.textContent = `${e.id} · ${e.titulo}`;
      sel.appendChild(o);
    }
    const copia = (id) => JSON.parse(JSON.stringify(window.EJERCICIOS_RED.find((e) => e.id === id)));
    const inicial = new URLSearchParams(location.search).get("ej");
    if (inicial && window.EJERCICIOS_RED.some((e) => e.id === inicial)) sel.value = inicial;
    sel.addEventListener("change", () => cargar(copia(sel.value)));
    $("btnAplicar").addEventListener("click", () => {
      try { cargar(JSON.parse($("cfgTxt").value)); }
      catch (e) { $("cfgErr").textContent = `JSON inválido: ${e.message}`; }
    });
    $("btnSimular").addEventListener("click", simular);
    document.querySelectorAll("#tabs button").forEach((b) => b.addEventListener("click", () => mostrarTab(b.dataset.tab)));
    cargar(copia(sel.value));
  }
  document.addEventListener("DOMContentLoaded", init);
})();
