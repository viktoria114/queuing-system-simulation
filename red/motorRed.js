// ============================================================
// red/motorRed.js — Motor de eventos discretos para REDES de colas
// ------------------------------------------------------------
// Modelo configurable (JSON) pensado para los ejercicios de final de MySS:
//   · varias fuentes de llegada, sistema cerrado, vector inicial
//   · estaciones con N puestos (o infinitos), cola con capacidad
//   · ruteo probabilístico, reingreso con contador de pasadas
//   · grupos de capacidad compartida (predio, central, barra) que pierden
//     o hacen esperar afuera
//   · bloqueo (el PS retiene al cliente si el destino está lleno)
//   · caídas que vacían la estación, descansos (cíclico / cada N / condicional)
//   · empaquetado por lotes con vencimiento, espera mínima entre etapas,
//     pieza que queda en la máquina hasta que la reemplaza otra
// No toca el DOM: funciona en el navegador (window.MotorRed) y en Node.
// ============================================================
(function (root) {
  "use strict";

  // ─── Azar reproducible ─────────────────────────────────────
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Distribuciones: número | {tipo:"fijo",valor} | {tipo:"uniforme",min,max}
  //                 | {tipo:"exponencial",media} | {tipo:"normal",media,desvio}
  function muestrear(d, rng) {
    if (d == null) throw new Error("Falta una distribución de tiempo");
    if (typeof d === "number") return d;
    switch (d.tipo) {
      case "fijo":        return d.valor;
      case "uniforme":    return d.min + rng() * (d.max - d.min);
      case "exponencial": return -d.media * Math.log(1 - rng());
      case "normal": {
        for (let i = 0; i < 50; i++) {
          const z = Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
          const x = d.media + d.desvio * z;
          if (x >= 0) return x;
        }
        return Math.max(0, d.media);
      }
      default: throw new Error(`Distribución desconocida: ${JSON.stringify(d)}`);
    }
  }

  function describirDist(d, u = "") {
    if (d == null) return "—";
    if (typeof d === "number") return `${d} ${u}`.trim();
    switch (d.tipo) {
      case "fijo":        return `${d.valor} ${u} (fijo)`.trim();
      case "uniforme":    return `U[${d.min}, ${d.max}] ${u}`.trim();
      case "exponencial": return `Exp(media ${d.media} ${u})`.trim();
      case "normal":      return `N(${d.media}, ${d.desvio}) ${u}`.trim();
      default:            return JSON.stringify(d);
    }
  }

  const esInf = (n) => n === "infinito" || n === Infinity;

  function nServ(s) { return esInf(s.servidores) ? Infinity : (s.servidores ?? 1); }

  function capEstacion(s) {
    if (s.retieneHastaReemplazo) return nServ(s);
    if (s.capacidad != null) return s.capacidad;
    if (s.colaMax != null) return nServ(s) + s.colaMax;
    return Infinity;
  }

  // Lista de opciones de ruteo normalizada
  function opcionesRuteo(s) {
    const r = s.ruteo;
    if (!r) return [{ prob: 1, destino: "salida" }];
    if (Array.isArray(r)) return r;
    if (r.tipo === "pasadas") return [{ prob: 1, destino: s.id, reingreso: true }, { prob: 1, destino: r.luego ?? "salida", etiqueta: r.etiqueta }];
    return [r];
  }

  // ─── Catálogo: eventos, variables de estado y auxiliares ───
  // Se deriva de la configuración; lo usan la matriz y los entregables.
  function catalogo(cfg) {
    const ests = cfg.estaciones ?? [];
    const porId = Object.fromEntries(ests.map((s) => [s.id, s]));
    const nom = (id) => (id === "salida" || !id ? "Salida" : porId[id]?.nombre ?? id);
    const grupos = (cfg.grupos ?? []).map((g) => ({
      ...g, ids: g.estaciones === "todas" ? ests.map((s) => s.id) : g.estaciones,
    }));

    const eventos = [];
    const E = (clave, nombre, desc, extra = {}) => {
      const e = { codigo: `E${eventos.length + 1}`, clave, nombre, desc, ...extra };
      eventos.push(e);
      return e;
    };

    for (const f of cfg.fuentes ?? []) {
      E(`LLEGADA:${f.id}`, f.nombre ?? `Llegada (${f.id})`,
        `Llega un cliente; intenta ingresar a ${nom(f.destino)}. Se calcula la próxima llegada (${describirDist(f.intervalo, cfg.unidad)}).`,
        { tipo: "LLEGADA", fuente: f.id });
    }
    for (const s of ests) {
      const base = s.nombreFin ?? (s.lote ? `Fin de empaquetado ${s.nombre}` : `Fin de servicio ${s.nombre}`);
      if (esInf(s.servidores)) {
        E(`FIN:${s.id}`, base, `Un cliente termina en ${s.nombre} (puestos ilimitados).`, { tipo: "FIN", est: s.id });
      } else {
        for (let k = 0; k < nServ(s); k++) {
          E(`FIN:${s.id}:${k}`, `${base}${nServ(s) > 1 ? ` (PS${k + 1})` : ""}`,
            s.retieneHastaReemplazo
              ? `La pieza del PS${k + 1} termina, pero queda en la máquina hasta que la reemplace otra.`
              : `Termina el servicio en el PS${k + 1} de ${s.nombre}; el cliente sigue su ruteo y el PS toma al siguiente.`,
            { tipo: "FIN", est: s.id, k });
        }
      }
    }
    for (const s of ests) {
      if (s.esperaMinima != null) {
        E(`TRANSITO:${s.id}`, `Fin de espera mínima antes de ${s.nombre}`,
          `Se cumple la espera mínima (${describirDist(s.esperaMinima, cfg.unidad)}) y el cliente se habilita para ${s.nombre}.`,
          { tipo: "TRANSITO", est: s.id });
      }
    }
    for (const s of ests) {
      if (s.caidas) {
        E(`CAIDA:${s.id}`, `Caída de ${s.nombre}`, `Se pierden todos los clientes en cola y en servicio de ${s.nombre}.`, { tipo: "CAIDA", est: s.id });
        E(`REGRESO:${s.id}`, `Regreso de ${s.nombre}`, `${s.nombre} vuelve a funcionar; se calcula la próxima caída.`, { tipo: "REGRESO", est: s.id });
      }
    }
    for (const s of ests) {
      const D = s.descanso;
      if (!D) continue;
      for (let k = 0; k < nServ(s); k++) {
        const sfx = nServ(s) > 1 ? ` (PS${k + 1})` : "";
        if (D.tipo === "ciclico") {
          E(`INI_DESC:${s.id}:${k}`, `Inicio de descanso ${s.nombre}${sfx}`,
            `Le toca descansar al operario; si está atendiendo, descansa al terminar.`, { tipo: "INI_DESC", est: s.id, k });
        }
        E(`FIN_DESC:${s.id}:${k}`, `Fin de descanso ${s.nombre}${sfx}`,
          `El operario vuelve y toma al siguiente cliente.`, { tipo: "FIN_DESC", est: s.id, k });
      }
    }
    for (const s of ests) {
      if (s.lote?.timeout != null) {
        E(`VENCE:${s.id}`, `Vencimiento de paquete incompleto (${s.nombre})`,
          `Pasaron ${s.lote.timeout} ${cfg.unidad ?? ""} sin completar ${s.lote.tamano} piezas: se descartan las del paquete incompleto.`,
          { tipo: "VENCE", est: s.id });
      }
    }

    // Eventos que pueden "hacer entrar" clientes a una estación
    const entranA = (id) => eventos.filter((e) =>
      (e.tipo === "LLEGADA" && (cfg.fuentes.find((f) => f.id === e.fuente)?.destino === id)) ||
      (e.tipo === "FIN" && opcionesRuteo(porId[e.est]).some((o) => o.destino === id)) ||
      (e.tipo === "TRANSITO" && e.est === id)
    ).map((e) => e.codigo);
    const finesDe = (id) => eventos.filter((e) => e.tipo === "FIN" && e.est === id).map((e) => e.codigo);
    const cod = (clave) => eventos.find((e) => e.clave === clave)?.codigo;

    // ── Variables de estado ──
    const ve = [];
    for (const s of ests) {
      if (esInf(s.servidores)) {
        ve.push({ clave: `N:${s.id}`, nombre: `N ${s.nombre}`, desc: `Clientes en ${s.nombre}`, valores: "0, 1, 2, …" });
      } else {
        for (let k = 0; k < nServ(s); k++) {
          const vals = ["0 libre", "1 ocupado"];
          if (s.retieneHastaReemplazo) vals.push("T pieza terminada esperando reemplazo");
          if (s.descanso) vals.push("D descanso");
          if (s.caidas) vals.push("X caído");
          if (opcionesRuteo(s).some((o) => porId[o.destino]?.alLlenarse === "bloquear")) vals.push("B bloqueado");
          ve.push({ clave: `PS:${s.id}:${k}`, nombre: `PS ${s.nombre}${nServ(s) > 1 ? ` ${k + 1}` : ""}`, desc: `Estado del puesto ${k + 1} de ${s.nombre}`, valores: vals.join(" · ") });
        }
      }
      if (!s.retieneHastaReemplazo && !esInf(s.servidores) && capEstacion(s) > nServ(s)) {
        const cap = capEstacion(s);
        ve.push({
          clave: `Q:${s.id}`, nombre: `Q ${s.nombre}`,
          desc: s.lote ? `Piezas esperando para armar paquetes de ${s.lote.tamano}` : `Clientes en la cola de ${s.nombre}`,
          valores: isFinite(cap) ? `0 … ${cap - nServ(s)}` : "0, 1, 2, …",
        });
      }
      if (s.caidas) ve.push({ clave: `EST:${s.id}`, nombre: `Estado ${s.nombre}`, desc: `Si ${s.nombre} funciona o está caído`, valores: "OK · CAÍDO" });
      if (s.esperaMinima != null) ve.push({ clave: `TR:${s.id}`, nombre: `En tránsito → ${s.nombre}`, desc: `Clientes cumpliendo la espera mínima antes de ${s.nombre}`, valores: "0, 1, 2, …" });
    }
    for (const g of grupos) {
      ve.push({ clave: `G:${g.id}`, nombre: `Ocupación ${g.nombre}`, desc: `${g.unidad === "personas" ? "Personas" : "Clientes"} dentro de ${g.nombre} (máx. ${g.capacidad})`, valores: `0 … ${g.capacidad}` });
      if (g.alLlenarse === "esperar") ve.push({ clave: `GQ:${g.id}`, nombre: `Esperan fuera de ${g.nombre}`, desc: `Clientes que no entran porque ${g.nombre} está lleno`, valores: "0, 1, 2, …" });
    }

    // ── Variables auxiliares ──
    const aux = [];
    const A = (clave, nombre, calculo, en) => aux.push({ clave, nombre, calculo, en: [...new Set((en ?? []).filter(Boolean))] });
    if ((cfg.fuentes ?? []).length) A("llegadas", "Llegadas", "+1 en cada llegada", eventos.filter((e) => e.tipo === "LLEGADA").map((e) => e.codigo));
    for (const g of grupos) {
      if (g.alLlenarse !== "esperar") {
        const en = g.ids.flatMap((id) => entranA(id));
        A(`perdidos.grupo_${g.id}`, `Perdidos por ${g.nombre} lleno`, `+1 cuando llega un cliente y ${g.nombre} ya tiene ${g.capacidad}`, en);
      }
    }
    for (const s of ests) {
      if (s.retieneHastaReemplazo) A(`perdidos.desvio_${s.id}`, s.nombrePerdidos ?? `Desviadas en ${s.nombre}`, `+1 si llega y todos los PS están procesando`, entranA(s.id));
      else if (isFinite(capEstacion(s)) && s.alLlenarse !== "bloquear") {
        A(`perdidos.lleno_${s.id}`, s.nombrePerdidos ?? `Perdidos por ${s.nombre} llena`,
          capEstacion(s) === nServ(s)
            ? `+1 si llega y todos los PS de ${s.nombre} están ocupados (no hay cola)`
            : `+1 si llega con ${s.nombre} completa (${capEstacion(s)} en total)`, entranA(s.id));
      }
      if (s.caidas) {
        A(`perdidos.caida_${s.id}`, `Perdidos en caídas de ${s.nombre}`, `+= Q + clientes en servicio, antes de vaciar`, [cod(`CAIDA:${s.id}`)]);
        if (s.caidas.rechazaLlegadas !== false) A(`perdidos.rechazo_${s.id}`, `Rechazados con ${s.nombre} caído`, `+1 si llega durante la caída`, entranA(s.id));
      }
      if (s.descanso?.tipo === "cadaN") {
        if (s.descanso.vaciarCola) A(`perdidos.descanso_${s.id}`, `Abandonan la fila de ${s.nombre} por descanso`, `+= Q al empezar el descanso`, finesDe(s.id));
        if (s.descanso.rechazaDurante) A(`perdidos.cerrada_${s.id}`, `Rechazados con ${s.nombre} en descanso`, `+1 si llega durante el descanso`, entranA(s.id));
        A(`atendidosDesdeDescanso.${s.id}`, `Atendidos desde el último descanso (${s.nombre})`, `+1 en cada fin de servicio; descansa al llegar a ${s.descanso.n}`, finesDe(s.id));
      }
      if (s.lote?.timeout != null) A(`perdidos.vence_${s.id}`, `Piezas descartadas por vencimiento (${s.nombre})`, `+= piezas del paquete incompleto`, [cod(`VENCE:${s.id}`)]);
    }
    const etiquetas = new Map();
    for (const s of ests) for (const o of opcionesRuteo(s)) {
      if (o.destino === "salida" || !o.destino) {
        const et = o.etiqueta ?? "salida";
        if (!etiquetas.has(et)) etiquetas.set(et, []);
        etiquetas.get(et).push(...finesDe(s.id));
      }
    }
    for (const [et, en] of etiquetas) A(`salidas.${et}`, et === "salida" ? "Salidas del sistema" : `Salidas: ${et}`, `+1 cuando un cliente sale como "${et}"`, en);
    const pregTxt = (cfg.preguntas ?? []).map((p) => p.formula).join(" ");
    for (const s of ests) {
      if (pregTxt.includes(`espera.${s.id}`)) {
        A(`esperaSuma.${s.id}`, `Suma de esperas en cola de ${s.nombre}`, `+= hora actual − hora de entrada a la cola, al iniciar servicio`, [...finesDe(s.id), ...entranA(s.id)]);
        A(`esperaN.${s.id}`, `Clientes que empezaron servicio en ${s.nombre}`, `+1 al iniciar servicio`, [...finesDe(s.id), ...entranA(s.id)]);
      }
      if (pregTxt.includes(`atendidos.${s.id}`)) A(`atendidos.${s.id}`, `Servicios terminados en ${s.nombre}`, `+1 en cada fin de servicio`, finesDe(s.id));
    }
    for (const ini of cfg.inicial ?? []) {
      for (const n of ini.nombres ?? []) A(`pasadas.${n}`, `Pasadas de ${n} por el PS`, `+1 cuando ${n} termina un servicio`, finesDe(ini.estacion));
    }
    if (cfg.contarPasadas) {
      A(`pasadas(c)`, `Pasadas de cada cliente`, `atributo de cada cliente: +1 en cada fin de servicio; decide si reingresa`, ests.flatMap((s) => finesDe(s.id)));
    }
    return { eventos, ve, aux, grupos };
  }

  // ─── Evaluador de fórmulas (sin eval) ──────────────────────
  function evaluar(formula, vars) {
    const toks = String(formula).match(/\d+(?:\.\d+)?|[A-Za-z_][\w.]*|[-+*/()]/g) ?? [];
    let i = 0;
    const peek = () => toks[i];
    function primario() {
      const t = toks[i++];
      if (t === "(") { const v = expr(); i++; return v; }
      if (t === "-") return -primario();
      if (/^\d/.test(t)) return parseFloat(t);
      if (t === undefined) throw new Error("Fórmula incompleta");
      return vars[t] ?? 0;
    }
    function term() {
      let v = primario();
      while (peek() === "*" || peek() === "/") { const op = toks[i++]; const r = primario(); v = op === "*" ? v * r : (r === 0 ? NaN : v / r); }
      return v;
    }
    function expr() {
      let v = term();
      while (peek() === "+" || peek() === "-") { const op = toks[i++]; const r = term(); v = op === "+" ? v + r : v - r; }
      return v;
    }
    return expr();
  }

  // ─── Simulación ────────────────────────────────────────────
  function simular(cfg, opciones = {}) {
    const rng = mulberry32(opciones.semilla ?? cfg.semilla ?? 1);
    const T = opciones.duracion ?? cfg.duracion;
    const maxFilas = opciones.maxFilas ?? 500;
    const cat = catalogo(cfg);
    const m = (d) => muestrear(d, rng);

    let t = 0, seq = 0, nCliente = 0, nPaquete = 0;
    let fel = [];
    const programar = (tiempo, tipo, clave, datos = {}) => {
      const ev = { t: tiempo, tipo, clave, seq: seq++, ...datos };
      fel.push(ev);
      return ev;
    };
    const anular = (ev) => { if (ev) ev.anulado = true; };

    const stats = { llegadas: 0, perdidos: {}, salidas: {}, est: {}, pasadas: {}, atendidosDesdeDescanso: {} };
    const est = {};
    const lista = [];
    for (const c of cfg.estaciones) {
      const s = {
        id: c.id, cfg: c, nombre: c.nombre ?? c.id, infinito: esInf(c.servidores),
        servidores: esInf(c.servidores) ? [] : Array.from({ length: nServ(c) }, (_, k) => ({
          k, estado: "LIBRE", cliente: null, evFin: null, atendidos: 0, descansoPendiente: false, desde: null,
        })),
        enCurso: [], cola: [], enTransito: [], bloqueados: [], caido: false, cerrada: false, evVence: null,
      };
      est[c.id] = s;
      lista.push(s);
      stats.est[c.id] = { atendidos: 0, esperaSuma: 0, esperaN: 0, ocupado: 0, colaMax: 0 };
      stats.atendidosDesdeDescanso[c.id] = 0;
    }
    const grupos = cat.grupos.map((g) => ({ cfg: g, id: g.id, nombre: g.nombre ?? g.id, ids: new Set(g.ids), cap: g.capacidad, ocup: 0, espera: [] }));
    const seguidos = new Set();

    const nuevoCliente = (prefijo = "C", extra = {}) => ({ id: ++nCliente, nombre: `${prefijo}${nCliente}`, tamano: 1, grupos: new Set(), pasadas: {}, tCola: null, ...extra });
    const unid = (c, g) => (g.cfg.unidad === "personas" ? c.tamano ?? 1 : 1);
    const ocupacion = (s) => s.cola.length + s.servidores.filter((x) => x.cliente).length + s.enCurso.length;
    const cap = (s) => capEstacion(s.cfg);

    function soltarGrupos(c, destId) {
      for (const g of grupos) {
        if (c.grupos.has(g.id) && !(destId && g.ids.has(destId))) { g.ocup -= unid(c, g); c.grupos.delete(g.id); }
      }
    }
    const faltantes = (c, estId) => grupos.filter((g) => g.ids.has(estId) && !c.grupos.has(g.id));
    const cabe = (c, estId) => faltantes(c, estId).every((g) => g.ocup + unid(c, g) <= g.cap);
    function ocuparGrupos(c, gs) { for (const g of gs) { g.ocup += unid(c, g); c.grupos.add(g.id); } }
    function perder(c, motivo) { soltarGrupos(c, null); stats.perdidos[motivo] = (stats.perdidos[motivo] ?? 0) + 1; c.destino = `perdido:${motivo}`; }
    function salir(c, etiqueta) { soltarGrupos(c, null); const e = etiqueta ?? "salida"; stats.salidas[e] = (stats.salidas[e] ?? 0) + 1; c.destino = `salida:${e}`; }

    function rutear(s, c) {
      c.pasadas[s.id] = (c.pasadas[s.id] ?? 0) + 1;
      if (seguidos.has(c.nombre)) stats.pasadas[c.nombre] = (stats.pasadas[c.nombre] ?? 0) + 1;
      const r = s.cfg.ruteo;
      if (r && !Array.isArray(r) && r.tipo === "pasadas") {
        if (c.pasadas[s.id] < r.total) return { destino: s.id, frente: r.reingreso === "frente" };
        return { destino: r.luego ?? "salida", etiqueta: r.etiqueta };
      }
      const ops = opcionesRuteo(s.cfg);
      if (ops.length === 1) return ops[0];
      const u = rng();
      let acc = 0;
      for (const o of ops) { acc += o.prob; if (u < acc) return o; }
      return ops[ops.length - 1];
    }

    function iniciar(s, srv, c) {
      const st = stats.est[s.id];
      if (c.tCola != null) { st.esperaSuma += t - c.tCola; st.esperaN++; c.tCola = null; }
      if (s.infinito) {
        const it = { cliente: c };
        it.ev = programar(t + m(s.cfg.servicio), "FIN", `FIN:${s.id}`, { est: s.id, item: it });
        s.enCurso.push(it);
        return;
      }
      srv.estado = "OCUPADO";
      srv.cliente = c;
      srv.desde = t;
      srv.evFin = programar(t + m(s.cfg.servicio), "FIN", `FIN:${s.id}:${srv.k}`, { est: s.id, k: srv.k });
    }

    function iniciarDescanso(s, srv) {
      srv.estado = "DESCANSO";
      srv.evDesc = programar(t + m(s.cfg.descanso.duracion), "FIN_DESC", `FIN_DESC:${s.id}:${srv.k}`, { est: s.id, k: srv.k });
    }

    // El PS acaba de quedar sin cliente: ¿descansa o queda libre?
    function liberarServidor(s, srv) {
      srv.cliente = null;
      const D = s.cfg.descanso;
      if (srv.descansoPendiente) { srv.descansoPendiente = false; iniciarDescanso(s, srv); return; }
      if (D?.tipo === "cadaN" && stats.atendidosDesdeDescanso[s.id] >= D.n) {
        stats.atendidosDesdeDescanso[s.id] = 0;
        iniciarDescanso(s, srv);
        if (D.vaciarCola) for (const c of s.cola.splice(0)) perder(c, `descanso_${s.id}`);
        if (D.rechazaDurante) s.cerrada = true;
        return;
      }
      if (D?.tipo === "condicional") {
        const enDesc = s.servidores.filter((x) => x.estado === "DESCANSO").length;
        if (enDesc < (D.maxEnDescanso ?? 1) && rng() < (D.prob ?? 1)) { iniciarDescanso(s, srv); return; }
      }
      srv.estado = "LIBRE";
    }

    // Intenta ingresar al cliente c a la estación destId.
    function entrar(c, destId, origenId, opts = {}) {
      if (!destId || destId === "salida") { salir(c, opts.etiqueta); return; }
      const s = est[destId];
      if (!s) throw new Error(`Estación desconocida: ${destId}`);
      if (s.cfg.esperaMinima != null && origenId && !opts.trasTransito) {
        s.enTransito.push(c);
        programar(t + m(s.cfg.esperaMinima), "TRANSITO", `TRANSITO:${s.id}`, { est: s.id, cliente: c, origen: origenId });
        return;
      }
      const faltan = faltantes(c, s.id);
      const lleno = faltan.find((g) => g.ocup + unid(c, g) > g.cap);
      if (lleno) {
        if (lleno.cfg.alLlenarse === "esperar") { lleno.espera.push({ cliente: c, est: s.id, origen: origenId }); return; }
        perder(c, `grupo_${lleno.id}`);
        return;
      }
      if (s.caido && s.cfg.caidas?.rechazaLlegadas !== false) { perder(c, `rechazo_${s.id}`); return; }
      if (s.cerrada) { perder(c, `cerrada_${s.id}`); return; }

      if (s.cfg.retieneHastaReemplazo) {
        const srv = s.servidores.find((x) => x.estado === "LIBRE") ?? s.servidores.find((x) => x.estado === "TERMINADA");
        if (!srv) { perder(c, `desvio_${s.id}`); return; }
        ocuparGrupos(c, faltan);
        if (srv.estado === "TERMINADA") {
          const terminada = srv.cliente;
          srv.cliente = null;
          srv.estado = "LIBRE";
          const r = rutear(s, terminada);
          soltarGrupos(terminada, r.destino === "salida" ? null : r.destino);
          entrar(terminada, r.destino, s.id, r);
        }
        iniciar(s, srv, c);
        return;
      }
      if (ocupacion(s) >= cap(s)) { perder(c, `lleno_${s.id}`); return; }
      ocuparGrupos(c, faltan);
      c.tCola = t;
      if (opts.frente) s.cola.unshift(c); else s.cola.push(c);
      const L = s.cfg.lote;
      if (L?.timeout != null) {
        const inc = s.cola.length % L.tamano;
        if (inc === 1 || L.tamano === 1) { anular(s.evVence); s.evVence = programar(t + L.timeout, "VENCE", `VENCE:${s.id}`, { est: s.id }); }
        else if (inc === 0) { anular(s.evVence); s.evVence = null; }
      }
    }

    // El cliente c terminó en s (desde el PS srv, o null si s es de puestos infinitos)
    function despachar(s, srv, c) {
      const r = rutear(s, c);
      if (r.destino === s.id) {
        if (srv) liberarServidor(s, srv);
        c.tCola = t;
        if (r.frente) s.cola.unshift(c); else s.cola.push(c);
        return;
      }
      if (r.destino && r.destino !== "salida") {
        const d = est[r.destino];
        if (d.cfg.alLlenarse === "bloquear" && srv && (ocupacion(d) >= cap(d) || d.bloqueados.length || d.caido)) {
          srv.estado = "BLOQUEADO";
          d.bloqueados.push({ s, srv, etiqueta: r.etiqueta });
          return;
        }
      }
      if (srv) srv.cliente = null;
      soltarGrupos(c, r.destino === "salida" ? null : r.destino);
      entrar(c, r.destino, s.id, r);
      if (srv) liberarServidor(s, srv);
    }

    // Lleva el sistema a un estado estable tras cada evento:
    // admite a los que esperan afuera, libera bloqueados y llena PS libres.
    function estabilizar() {
      for (let it = 0; it < 100000; it++) {
        let cambio = false;
        for (const g of grupos) {
          while (g.espera.length && cabe(g.espera[0].cliente, g.espera[0].est)) {
            const w = g.espera.shift();
            entrar(w.cliente, w.est, w.origen, { trasTransito: true });
            cambio = true;
          }
        }
        for (const s of lista) {
          while (s.bloqueados.length && !s.caido && ocupacion(s) < cap(s)) {
            const b = s.bloqueados.shift();
            const c = b.srv.cliente;
            b.srv.cliente = null;
            soltarGrupos(c, s.id);
            entrar(c, s.id, b.s.id, { etiqueta: b.etiqueta });
            liberarServidor(b.s, b.srv);
            cambio = true;
          }
          if (s.caido || s.cfg.retieneHastaReemplazo) continue;
          if (s.cfg.lote) {
            const n = s.cfg.lote.tamano;
            for (const srv of s.servidores) {
              if (srv.estado !== "LIBRE" || s.cola.length < n) continue;
              const piezas = s.cola.splice(0, n);
              for (const p of piezas) soltarGrupos(p, null);
              stats.consumidas = (stats.consumidas ?? 0) + piezas.length;
              stats.paquetes = (stats.paquetes ?? 0) + 1;
              iniciar(s, srv, { id: `P${++nPaquete}`, nombre: `Paq${nPaquete}`, piezas: piezas.length, tamano: 1, grupos: new Set(), pasadas: {}, tCola: null });
              cambio = true;
            }
          } else if (s.infinito) {
            while (s.cola.length) { iniciar(s, null, s.cola.shift()); cambio = true; }
          } else {
            for (const srv of s.servidores) {
              if (srv.estado !== "LIBRE") continue;
              if (s.cola.length) { iniciar(s, srv, s.cola.shift()); cambio = true; }
              else if (s.cfg.alimentacionInfinita) {
                const c = nuevoCliente(s.cfg.prefijo ?? "C");
                stats.generados = (stats.generados ?? 0) + 1;
                iniciar(s, srv, c);
                cambio = true;
              }
            }
          }
        }
        for (const s of lista) stats.est[s.id].colaMax = Math.max(stats.est[s.id].colaMax, s.cola.length);
        if (!cambio) return;
      }
      throw new Error("El sistema no se estabiliza (¿ruteo circular sin servicio?)");
    }

    function cerrarOcupacion(s, srv) {
      if (srv.desde != null) { stats.est[s.id].ocupado += t - srv.desde; srv.desde = null; }
    }

    // ─── Manejadores de eventos ──────────────────────────────
    const manejar = {
      LLEGADA(ev) {
        const f = cfg.fuentes.find((x) => x.id === ev.fuente);
        const c = nuevoCliente(f.prefijo ?? "C");
        if (f.acompanante) { c.acompanado = rng() < f.acompanante.prob; c.tamano = c.acompanado ? 2 : 1; }
        stats.llegadas++;
        programar(t + m(f.intervalo), "LLEGADA", `LLEGADA:${f.id}`, { fuente: f.id });
        ev.cliente = c;
        entrar(c, f.destino, null);
      },
      FIN(ev) {
        const s = est[ev.est];
        const st = stats.est[s.id];
        st.atendidos++;
        stats.atendidosDesdeDescanso[s.id]++;
        if (s.infinito) {
          s.enCurso.splice(s.enCurso.indexOf(ev.item), 1);
          ev.cliente = ev.item.cliente;
          despachar(s, null, ev.item.cliente);
          return;
        }
        const srv = s.servidores[ev.k];
        srv.evFin = null;
        srv.atendidos++;
        cerrarOcupacion(s, srv);
        ev.cliente = srv.cliente;
        if (s.cfg.retieneHastaReemplazo) { srv.estado = "TERMINADA"; return; }
        despachar(s, srv, srv.cliente);
      },
      TRANSITO(ev) {
        const s = est[ev.est];
        s.enTransito.splice(s.enTransito.indexOf(ev.cliente), 1);
        entrar(ev.cliente, s.id, ev.origen, { trasTransito: true });
      },
      CAIDA(ev) {
        const s = est[ev.est];
        s.caido = true;
        for (const c of s.cola.splice(0)) perder(c, `caida_${s.id}`);
        for (const srv of s.servidores) {
          if (srv.cliente) { anular(srv.evFin); srv.evFin = null; cerrarOcupacion(s, srv); perder(srv.cliente, `caida_${s.id}`); srv.cliente = null; }
          srv.estado = "CAIDO";
        }
        for (const it of s.enCurso.splice(0)) { anular(it.ev); perder(it.cliente, `caida_${s.id}`); }
        programar(t + m(s.cfg.caidas.duracion), "REGRESO", `REGRESO:${s.id}`, { est: s.id });
      },
      REGRESO(ev) {
        const s = est[ev.est];
        s.caido = false;
        for (const srv of s.servidores) if (srv.estado === "CAIDO") srv.estado = "LIBRE";
        programar(t + m(s.cfg.caidas.entre), "CAIDA", `CAIDA:${s.id}`, { est: s.id });
      },
      INI_DESC(ev) {
        const s = est[ev.est];
        const srv = s.servidores[ev.k];
        if (srv.cliente) srv.descansoPendiente = true;
        else if (srv.estado === "LIBRE") iniciarDescanso(s, srv);
      },
      FIN_DESC(ev) {
        const s = est[ev.est];
        const srv = s.servidores[ev.k];
        srv.estado = "LIBRE";
        const D = s.cfg.descanso;
        if (D.tipo === "ciclico") programar(t + m(D.trabajo), "INI_DESC", `INI_DESC:${s.id}:${srv.k}`, { est: s.id, k: srv.k });
        if (D.tipo === "cadaN" && D.rechazaDurante) s.cerrada = s.servidores.some((x) => x.estado === "DESCANSO");
      },
      VENCE(ev) {
        const s = est[ev.est];
        s.evVence = null;
        const k = s.cola.length % s.cfg.lote.tamano;
        for (const c of s.cola.splice(s.cola.length - k, k)) perder(c, `vence_${s.id}`);
        ev.descartadas = k;
      },
    };

    // ─── Variables para preguntas y matriz ───────────────────
    function variables() {
      const v = { llegadas: stats.llegadas, t };
      let perd = 0, sal = 0;
      for (const a of cat.aux) if (a.clave.startsWith("perdidos.") || a.clave.startsWith("salidas.")) v[a.clave] = 0;
      for (const [k, n] of Object.entries(stats.perdidos)) { v[`perdidos.${k}`] = n; perd += n; }
      for (const [k, n] of Object.entries(stats.salidas)) { v[`salidas.${k}`] = n; sal += n; }
      v.perdidos = perd;
      v.salidas = sal;
      v.generados = stats.generados ?? 0;
      v.consumidas = stats.consumidas ?? 0;
      v.paquetes = stats.paquetes ?? 0;
      v.iniciales = seguidos.size;
      for (const s of lista) {
        const st = stats.est[s.id];
        v[`atendidos.${s.id}`] = st.atendidos;
        v[`esperaSuma.${s.id}`] = st.esperaSuma;
        v[`esperaN.${s.id}`] = st.esperaN;
        v[`espera.${s.id}`] = st.esperaN ? st.esperaSuma / st.esperaN : 0;
        v[`colaMax.${s.id}`] = st.colaMax;
        v[`atendidosDesdeDescanso.${s.id}`] = stats.atendidosDesdeDescanso[s.id];
        let ocup = st.ocupado;
        for (const srv of s.servidores) if (srv.desde != null) ocup += t - srv.desde;
        v[`ocupacion.${s.id}`] = s.infinito || t === 0 ? 0 : (100 * ocup) / (t * s.servidores.length);
      }
      for (const [n, k] of Object.entries(stats.pasadas)) v[`pasadas.${n}`] = k;
      let enSistema = 0;
      for (const s of lista) enSistema += ocupacion(s) + s.enTransito.length;
      for (const g of grupos) enSistema += g.espera.length;
      v.en_sistema = enSistema;
      return v;
    }

    const letra = { LIBRE: "0", OCUPADO: "1", BLOQUEADO: "B", TERMINADA: "T", DESCANSO: "D", CAIDO: "X" };
    function valorVE(clave) {
      const [tipo, id, k] = clave.split(":");
      const s = est[id];
      switch (tipo) {
        case "PS": { const srv = s.servidores[+k]; return letra[srv.estado] + (srv.cliente ? ` (${srv.cliente.nombre})` : ""); }
        case "Q":  return s.cola.length;
        case "N":  return s.enCurso.length;
        case "EST": return s.caido ? "CAÍDO" : "OK";
        case "TR": return s.enTransito.length;
        case "G":  return grupos.find((g) => g.id === id).ocup;
        case "GQ": return grupos.find((g) => g.id === id).espera.length;
        default: return "";
      }
    }

    const filas = [];
    const porClave = Object.fromEntries(cat.eventos.map((e) => [e.clave, e]));
    function registrar(ev) {
      if (filas.length >= maxFilas) return;
      const prox = {};
      for (const e of fel) if (!e.anulado) prox[e.clave] = Math.min(prox[e.clave] ?? Infinity, e.t);
      const vars = variables();
      let evento = "Vector inicial";
      if (ev) {
        const def = porClave[ev.clave];
        evento = `${def?.codigo ?? ""} ${def?.nombre ?? ev.tipo}`.trim();
        if (ev.cliente) evento += ` · ${ev.cliente.nombre}`;
      }
      filas.push({
        n: filas.length, t, evento,
        prox: Object.fromEntries(cat.eventos.map((e) => [e.clave, prox[e.clave]])),
        ve: Object.fromEntries(cat.ve.map((x) => [x.clave, valorVE(x.clave)])),
        aux: Object.fromEntries(cat.aux.map((a) => [a.clave, a.clave === "pasadas(c)" ? "—" : vars[a.clave] ?? 0])),
      });
    }

    // ─── Vector inicial ──────────────────────────────────────
    for (const f of cfg.fuentes ?? []) {
      programar(f.primeraLlegada ?? m(f.intervalo), "LLEGADA", `LLEGADA:${f.id}`, { fuente: f.id });
    }
    for (const ini of cfg.inicial ?? []) {
      const nombres = ini.nombres ?? Array.from({ length: ini.cantidad ?? 0 }, (_, i) => `${ini.prefijo ?? "C"}${i + 1}`);
      for (const n of nombres) {
        const c = nuevoCliente();
        c.nombre = n;
        seguidos.add(n);
        stats.pasadas[n] = 0;
        entrar(c, ini.estacion, null);
      }
    }
    for (const s of lista) {
      if (s.cfg.caidas) programar(m(s.cfg.caidas.entre), "CAIDA", `CAIDA:${s.id}`, { est: s.id });
      if (s.cfg.descanso?.tipo === "ciclico") {
        for (const srv of s.servidores) {
          programar(m(s.cfg.descanso.trabajo) + (s.cfg.descanso.desfase ?? 0) * srv.k, "INI_DESC", `INI_DESC:${s.id}:${srv.k}`, { est: s.id, k: srv.k });
        }
      }
    }
    estabilizar();
    registrar(null);

    // ─── Bucle principal ─────────────────────────────────────
    let nEventos = 0;
    for (;;) {
      fel = fel.filter((e) => !e.anulado);
      let ev = null, idx = -1;
      for (let i = 0; i < fel.length; i++) {
        const e = fel[i];
        if (!ev || e.t < ev.t || (e.t === ev.t && e.seq < ev.seq)) { ev = e; idx = i; }
      }
      if (!ev || ev.t > T) break;
      fel.splice(idx, 1);
      t = ev.t;
      manejar[ev.tipo](ev);
      estabilizar();
      registrar(ev);
      if (++nEventos > 2e6) throw new Error("Demasiados eventos");
    }
    t = T;
    const vars = variables();
    const preguntas = (cfg.preguntas ?? []).map((p) => ({ ...p, valor: evaluar(p.formula, vars) }));
    return { cat, filas, stats, vars, preguntas, nEventos, truncada: nEventos + 1 > filas.length };
  }

  // Varias corridas con semillas consecutivas: promedio, mínimo y máximo.
  function replicar(cfg, n, opciones = {}) {
    const base = opciones.semilla ?? cfg.semilla ?? 1;
    const res = [];
    for (let i = 0; i < n; i++) res.push(simular(cfg, { ...opciones, semilla: base + i, maxFilas: 0 }));
    return (cfg.preguntas ?? []).map((p, j) => {
      const vals = res.map((r) => r.preguntas[j].valor).filter((x) => Number.isFinite(x));
      const prom = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : NaN;
      return { ...p, promedio: prom, min: Math.min(...vals), max: Math.max(...vals), n: vals.length };
    });
  }

  const api = { simular, replicar, catalogo, evaluar, muestrear, describirDist, mulberry32, capEstacion, opcionesRuteo, esInf, nServ };
  root.MotorRed = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
