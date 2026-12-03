// ============================================================
// red/entregables.js — Genera los entregables "de papel" del examen
// a partir de una configuración de MotorRed:
//   esquema · eventos · variables de estado · auxiliares · encabezado de
//   matriz · diagrama de flujo general · diagramas por evento · respuesta
// Los diagramas salen en sintaxis Mermaid.
// ============================================================
(function (root) {
  "use strict";
  const M = root.MotorRed || (typeof require !== "undefined" ? require("./motorRed.js") : null);

  const html = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  // Texto seguro dentro de una etiqueta Mermaid entre comillas
  const lbl = (s) => String(s).replace(/"/g, "#quot;").replace(/</g, "#lt;").replace(/>/g, "#gt;");

  // ─── Constructor de diagramas de flujo ─────────────────────
  function DF(dir = "TD") {
    const L = [`flowchart ${dir}`];
    let n = 0;
    const nuevo = (forma) => { const id = `n${n++}`; L.push(`${id}${forma}`); return id; };
    return {
      I: () => nuevo("((I))"),
      F: () => nuevo("((F))"),
      P: (t) => nuevo(`["${lbl(t)}"]`),
      D: (t) => nuevo(`{"${lbl(t)}"}`),
      e: (a, b, l) => L.push(l ? `${a} -->|"${lbl(l)}"| ${b}` : `${a} --> ${b}`),
      raw: (s) => L.push(s),
      code: () => L.join("\n"),
    };
  }
  // "ends": lista de [idNodo, etiquetaDeLaFlecha?] pendientes de conectar
  const unir = (df, ends, to) => { for (const [id, l] of ends) df.e(id, to, l); };
  function pasos(df, ends, ...textos) {
    let cur = ends;
    for (const t of textos) { const p = df.P(t); unir(df, cur, p); cur = [[p]]; }
    return cur;
  }

  function generar(cfg) {
    const cat = M.catalogo(cfg);
    const u = cfg.unidad ?? "";
    const dist = (d) => M.describirDist(d, u);
    const byId = (id) => cfg.estaciones.find((s) => s.id === id);
    const nom = (id) => (!id || id === "salida" ? "Salida" : byId(id)?.nombre ?? id);
    const gruposDe = (id) => cat.grupos.filter((g) => g.ids.includes(id));
    const aux = (clave) => cat.aux.find((a) => a.clave === clave)?.nombre ?? clave;
    const cod = (clave) => cat.eventos.find((e) => e.clave === clave)?.codigo ?? "";
    const n = (s) => M.nServ(s);
    const capCola = (s) => M.capEstacion(s) - n(s);
    const bloqueaHacia = (id) => cfg.estaciones.filter((s) => M.opcionesRuteo(s).some((o) => o.destino === id) && byId(id)?.alLlenarse === "bloquear");
    const seguidos = (cfg.inicial ?? []).flatMap((i) => i.nombres ?? []);

    // ─── Entrada de un cliente a una estación (diagrama) ─────
    function entrada(df, ends, destId, o = {}) {
      if (!destId || destId === "salida") return pasos(df, ends, `${aux(`salidas.${o.etiqueta ?? "salida"}`)} + 1 (sale del sistema)`);
      const s = byId(destId);
      if (s.esperaMinima != null && o.desde === "est" && !o.trasTransito) {
        return pasos(df, ends, `En tránsito → ${s.nombre} + 1 · programar ${cod(`TRANSITO:${s.id}`)} = hora + ${dist(s.esperaMinima)}`);
      }
      const out = [];
      let cur = ends;
      const yaDentro = o.origenId ? gruposDe(o.origenId).map((g) => g.id) : [];
      for (const g of gruposDe(destId).filter((g) => !yaDentro.includes(g.id))) {
        const unidad = g.unidad === "personas" ? "personas del cliente" : "1";
        const d = df.D(`¿Ocupación ${g.nombre} + ${unidad} ≤ ${g.capacidad}?`);
        unir(df, cur, d);
        const no = g.alLlenarse === "esperar"
          ? df.P(`Espera fuera de ${g.nombre} (en orden de llegada)`)
          : df.P(`${aux(`perdidos.grupo_${g.id}`)} + 1`);
        df.e(d, no, "No");
        out.push([no]);
        const si = df.P(`Ocupación ${g.nombre} + ${unidad}`);
        df.e(d, si, "Sí");
        cur = [[si]];
      }
      if (s.caidas && s.caidas.rechazaLlegadas !== false) {
        const d = df.D(`¿${s.nombre} caído?`);
        unir(df, cur, d);
        const p = df.P(`${aux(`perdidos.rechazo_${s.id}`)} + 1`);
        df.e(d, p, "Sí");
        out.push([p]);
        cur = [[d, "No"]];
      }
      if (s.descanso?.tipo === "cadaN" && s.descanso.rechazaDurante) {
        const d = df.D(`¿${s.nombre} en descanso?`);
        unir(df, cur, d);
        const p = df.P(`${aux(`perdidos.cerrada_${s.id}`)} + 1`);
        df.e(d, p, "Sí");
        out.push([p]);
        cur = [[d, "No"]];
      }
      if (s.retieneHastaReemplazo) {
        const d1 = df.D(`¿Hay una máquina libre (PS = 0)?`);
        unir(df, cur, d1);
        const ok = df.P(`PS = 1 · calcular fin de servicio (hora + ${dist(s.servicio)})`);
        df.e(d1, ok, "Sí");
        const d2 = df.D(`¿Hay una máquina con pieza terminada (PS = T)?`);
        df.e(d1, d2, "No");
        const sale = df.P(`La pieza terminada sale de la máquina`);
        df.e(d2, sale, "Sí");
        const destPieza = M.opcionesRuteo(s)[0];
        const tr = entrada(df, [[sale]], destPieza.destino, { desde: "est", origenId: s.id, etiqueta: destPieza.etiqueta });
        unir(df, tr, ok);
        const des = df.P(`${aux(`perdidos.desvio_${s.id}`)} + 1`);
        df.e(d2, des, "No");
        return [...out, [ok], [des]];
      }
      if (s.lote) {
        const L = s.lote;
        let c2 = pasos(df, cur, `Q ${s.nombre} + 1`);
        if (L.timeout != null) {
          const d = df.D(`¿Q mod ${L.tamano} = 1? (empieza un paquete)`);
          unir(df, c2, d);
          const prog = df.P(`Programar ${cod(`VENCE:${s.id}`)} = hora + ${L.timeout}`);
          df.e(d, prog, "Sí");
          const d0 = df.D(`¿Q mod ${L.tamano} = 0? (se completó)`);
          df.e(d, d0, "No");
          const an = df.P(`Anular ${cod(`VENCE:${s.id}`)} (hora = ∞)`);
          df.e(d0, an, "Sí");
          c2 = [[prog], [an], [d0, "No"]];
        }
        const d = df.D(`¿Q ≥ ${L.tamano} y hay empaquetadora libre?`);
        unir(df, c2, d);
        const p = df.P(`Q = Q − ${L.tamano} · PS = 1 · calcular fin de empaquetado (hora + ${dist(s.servicio)})`);
        df.e(d, p, "Sí");
        return [...out, [p], [d, "No"]];
      }
      if (M.esInf(s.servidores)) return [...out, ...pasos(df, cur, `N ${s.nombre} + 1 · calcular fin (hora + ${dist(s.servicio)})`)];
      const d = df.D(n(s) === 1 ? `¿PS ${s.nombre} = 0?` : `¿Hay algún PS libre en ${s.nombre}?`);
      unir(df, cur, d);
      const si = df.P(`PS = 1 · calcular fin de servicio (hora + ${dist(s.servicio)})`);
      df.e(d, si, "Sí");
      out.push([si]);
      const cq = capCola(s);
      if (cq === 0) {
        const p = df.P(`${aux(`perdidos.lleno_${s.id}`)} + 1`);
        df.e(d, p, "No");
        out.push([p]);
      } else if (isFinite(cq)) {
        const dq = df.D(`¿Q ${s.nombre} < ${cq}?`);
        df.e(d, dq, "No");
        const q = df.P(`Q ${s.nombre} + 1`);
        df.e(dq, q, "Sí");
        const p = df.P(`${aux(`perdidos.lleno_${s.id}`)} + 1`);
        df.e(dq, p, "No");
        out.push([q], [p]);
      } else {
        const q = df.P(o.frente ? `Q ${s.nombre} + 1 (al frente)` : `Q ${s.nombre} + 1`);
        df.e(d, q, "No");
        out.push([q]);
      }
      return out;
    }

    // ─── Diagramas por evento ────────────────────────────────
    const diagramas = [];
    for (const f of cfg.fuentes ?? []) {
      const df = DF();
      let c = pasos(df, [[df.I()]], `Calcular próxima llegada: ${cod(`LLEGADA:${f.id}`)} = hora + ${dist(f.intervalo)}`);
      if (f.acompanante) c = pasos(df, c, `Sortear r ~ U(0,1): si r < ${f.acompanante.prob} viene con acompañante (tamaño 2)`);
      c = pasos(df, c, "Llegadas + 1");
      unir(df, entrada(df, c, f.destino, { desde: "fuente" }), df.F());
      diagramas.push({ titulo: `${cod(`LLEGADA:${f.id}`)} · ${f.nombre}`, code: df.code() });
    }
    for (const s of cfg.estaciones) {
      const df = DF();
      const codigos = cat.eventos.filter((e) => e.tipo === "FIN" && e.est === s.id).map((e) => e.codigo);
      let c = [[df.I()]];
      const titulo = `${codigos.length > 1 ? `${codigos[0]}…${codigos[codigos.length - 1]}` : codigos[0]} · ${s.lote ? "Fin de empaquetado" : "Fin de servicio"} ${s.nombre}${n(s) > 1 && isFinite(n(s)) ? " (PS k, igual para cada k)" : ""}`;
      if (s.retieneHastaReemplazo) {
        unir(df, pasos(df, c, "PS k = T (la pieza terminada queda en la máquina hasta que llegue otra y la reemplace)"), df.F());
        diagramas.push({ titulo, code: df.code() });
        continue;
      }
      if (M.esInf(s.servidores)) c = pasos(df, c, `N ${s.nombre} − 1`);
      if (s.lote) c = pasos(df, c, `Sale un paquete de ${s.lote.tamano} piezas`);
      if (s.descanso?.tipo === "cadaN") c = pasos(df, c, `${aux(`atendidosDesdeDescanso.${s.id}`)} + 1`);
      const libres = [];
      const r = s.ruteo;
      const salirGrupos = (ends, destId) => {
        let cc = ends;
        for (const g of gruposDe(s.id).filter((g) => !destId || destId === "salida" || !g.ids.includes(destId))) {
          cc = pasos(df, cc, `Ocupación ${g.nombre} − ${g.unidad === "personas" ? "personas del cliente" : "1"}`);
        }
        return cc;
      };
      const haciaDestino = (ends, op) => {
        if (op.destino === s.id) { libres.push(...pasos(df, ends, `Reingresa a la cola: Q ${s.nombre} + 1${op.frente ? " (al frente)" : ""}`)); return; }
        const d = byId(op.destino);
        if (d && d.alLlenarse === "bloquear") {
          const dd = df.D(`¿${d.nombre} ocupada?`);
          unir(df, ends, dd);
          const b = df.P(`PS k = B (bloqueado): el cliente sigue en el puesto hasta que se libere ${d.nombre}`);
          df.e(dd, b, "Sí");
          df.e(b, df.F());
          ends = [[dd, "No"]];
        }
        libres.push(...entrada(df, salirGrupos(ends, op.destino), op.destino, { desde: "est", origenId: s.id, etiqueta: op.etiqueta }));
      };
      if (seguidos.length) c = pasos(df, c, `pasadas(${seguidos.join(" / ")}) del cliente que sale + 1`);
      if (r && !Array.isArray(r) && r.tipo === "pasadas") {
        c = pasos(df, c, "pasadas(c) + 1");
        const d = df.D(`¿pasadas(c) < ${r.total}?`);
        unir(df, c, d);
        haciaDestino([[d, "Sí"]], { destino: s.id, frente: r.reingreso === "frente" });
        haciaDestino([[d, "No"]], { destino: r.luego ?? "salida", etiqueta: r.etiqueta });
      } else {
        const ops = M.opcionesRuteo(s);
        if (ops.length === 1) haciaDestino(c, ops[0]);
        else {
          c = pasos(df, c, "Generar r ~ U(0, 1)");
          let acc = 0;
          for (let i = 0; i < ops.length; i++) {
            const op = ops[i];
            if (i === ops.length - 1) { haciaDestino(c, op); break; }
            acc += op.prob;
            const d = df.D(`¿r < ${+acc.toFixed(4)}? (${Math.round(op.prob * 100)} % → ${op.destino === "salida" ? op.etiqueta ?? "sale" : nom(op.destino)})`);
            unir(df, c, d);
            haciaDestino([[d, "Sí"]], op);
            c = [[d, "No"]];
          }
        }
      }
      // El PS queda sin cliente
      let cur = libres;
      if (!M.esInf(s.servidores)) {
        const D = s.descanso;
        if (D?.tipo === "ciclico") {
          const d = df.D("¿Tiene un descanso pendiente?");
          unir(df, cur, d);
          const p = df.P(`PS k = D · calcular fin de descanso (hora + ${dist(D.duracion)})`);
          df.e(d, p, "Sí");
          df.e(p, df.F());
          cur = [[d, "No"]];
        }
        if (D?.tipo === "cadaN") {
          const d = df.D(`¿${aux(`atendidosDesdeDescanso.${s.id}`)} = ${D.n}?`);
          unir(df, cur, d);
          const ps = [`Reiniciar contador = 0 · PS = D · calcular fin de descanso (hora + ${dist(D.duracion)})`];
          if (D.vaciarCola) ps.push(`${aux(`perdidos.descanso_${s.id}`)} + Q · Q = 0 (abandonan la fila)`);
          if (D.rechazaDurante) ps.push(`${s.nombre} cerrada: no se admiten nuevos ingresos`);
          const p = pasos(df, [[d, "Sí"]], ...ps);
          unir(df, p, df.F());
          cur = [[d, "No"]];
        }
        if (D?.tipo === "condicional") {
          const d = df.D(`¿Hay ${D.maxEnDescanso ?? 1} operador(es) en descanso?`);
          unir(df, cur, d);
          const d2 = df.D(`¿r < ${D.prob ?? 1}? (decide descansar)`);
          df.e(d, d2, "No");
          const p = df.P(`PS k = D · calcular fin de descanso (hora + ${dist(D.duracion)})`);
          df.e(d2, p, "Sí");
          df.e(p, df.F());
          cur = [[d, "Sí"], [d2, "No"]];
        }
        if (s.lote) {
          const d = df.D(`¿Q ≥ ${s.lote.tamano}?`);
          unir(df, cur, d);
          const a = df.P(`Q = Q − ${s.lote.tamano} · calcular fin de empaquetado (hora + ${dist(s.servicio)})`);
          const b = df.P("PS k = 0");
          df.e(d, a, "Sí");
          df.e(d, b, "No");
          cur = [[a], [b]];
        } else if (s.alimentacionInfinita) {
          cur = pasos(df, cur, `Entra un nuevo cliente al PS k (contingentes ilimitados) · calcular fin (hora + ${dist(s.servicio)})`);
        } else {
          const d = df.D(`¿Q ${s.nombre} > 0?`);
          unir(df, cur, d);
          const a = df.P(`Q − 1 · PS k = 1 · calcular fin de servicio (hora + ${dist(s.servicio)})`);
          const b = df.P("PS k = 0");
          df.e(d, a, "Sí");
          df.e(d, b, "No");
          cur = [[a], [b]];
        }
        if (bloqueaHacia(s.id).length) {
          const d = df.D(`¿Hay un PS bloqueado esperando ${s.nombre}?`);
          unir(df, cur, d);
          const p = df.P(`Su cliente entra a ${s.nombre} (PS = 1, calcular fin) · aquel PS queda libre y toma al siguiente`);
          df.e(d, p, "Sí");
          cur = [[p], [d, "No"]];
        }
      }
      for (const g of cat.grupos.filter((g) => g.alLlenarse === "esperar" && g.ids.includes(s.id))) {
        const sale = M.opcionesRuteo(s).some((o) => o.destino === "salida" || !g.ids.includes(o.destino));
        if (!sale) continue;
        const d = df.D(`¿Alguien espera fuera de ${g.nombre} y ahora cabe?`);
        unir(df, cur, d);
        const p = df.P(`Ingresa el primero que espera (Ocupación ${g.nombre} + sus personas) y va a la cola de su estación`);
        df.e(d, p, "Sí");
        cur = [[p], [d, "No"]];
      }
      unir(df, cur, df.F());
      diagramas.push({ titulo, code: df.code() });
    }
    for (const s of cfg.estaciones) {
      if (s.esperaMinima != null) {
        const df = DF();
        const c = pasos(df, [[df.I()]], `En tránsito → ${s.nombre} − 1`);
        const origen = cfg.estaciones.find((x) => M.opcionesRuteo(x).some((o) => o.destino === s.id));
        unir(df, entrada(df, c, s.id, { desde: "est", trasTransito: true, origenId: origen?.id }), df.F());
        diagramas.push({ titulo: `${cod(`TRANSITO:${s.id}`)} · Fin de espera mínima antes de ${s.nombre}`, code: df.code() });
      }
      if (s.caidas) {
        let df = DF();
        unir(df, pasos(df, [[df.I()]],
          `${aux(`perdidos.caida_${s.id}`)} + Q + clientes en servicio`,
          `Q ${s.nombre} = 0`,
          `PS = X (caído) · anular fines de servicio (hora = ∞)`,
          `Estado ${s.nombre} = CAÍDO · informar a los usuarios`,
          `Calcular regreso: ${cod(`REGRESO:${s.id}`)} = hora + ${dist(s.caidas.duracion)}`,
          `Anular próxima caída (hora = ∞)`), df.F());
        diagramas.push({ titulo: `${cod(`CAIDA:${s.id}`)} · Caída de ${s.nombre}`, code: df.code() });
        df = DF();
        unir(df, pasos(df, [[df.I()]],
          `Estado ${s.nombre} = OK · PS = 0`,
          `Calcular próxima caída: ${cod(`CAIDA:${s.id}`)} = hora + ${dist(s.caidas.entre)}`,
          `Anular regreso (hora = ∞)`), df.F());
        diagramas.push({ titulo: `${cod(`REGRESO:${s.id}`)} · Regreso de ${s.nombre}`, code: df.code() });
      }
      const D = s.descanso;
      if (D) {
        if (D.tipo === "ciclico") {
          const df = DF();
          const d = df.D("¿PS k ocupado?");
          df.e(df.I(), d);
          const a = df.P("Descanso pendiente = sí (descansa apenas termine)");
          const b = df.P(`PS k = D · calcular fin de descanso (hora + ${dist(D.duracion)})`);
          df.e(d, a, "Sí");
          df.e(d, b, "No");
          const fin = df.F();
          df.e(a, fin);
          df.e(b, fin);
          diagramas.push({ titulo: `Inicio de descanso ${s.nombre} (PS k)`, code: df.code() });
        }
        const df = DF();
        let c = pasos(df, [[df.I()]], "PS k = 0");
        if (D.tipo === "ciclico") c = pasos(df, c, `Calcular próximo inicio de descanso (hora + ${dist(D.trabajo)})`);
        if (D.tipo === "cadaN" && D.rechazaDurante) c = pasos(df, c, `${s.nombre} vuelve a admitir ingresos`);
        const d = df.D(`¿Q ${s.nombre} > 0?`);
        unir(df, c, d);
        const a = df.P(`Q − 1 · PS k = 1 · calcular fin de servicio (hora + ${dist(s.servicio)})`);
        df.e(d, a, "Sí");
        const fin = df.F();
        df.e(a, fin);
        df.e(d, fin, "No");
        diagramas.push({ titulo: `Fin de descanso ${s.nombre} (PS k)`, code: df.code() });
      }
      if (s.lote?.timeout != null) {
        const df = DF();
        unir(df, pasos(df, [[df.I()]],
          `k = Q mod ${s.lote.tamano} (piezas del paquete incompleto)`,
          "Q = Q − k",
          `${aux(`perdidos.vence_${s.id}`)} + k`,
          `${cod(`VENCE:${s.id}`)} = ∞`), df.F());
        diagramas.push({ titulo: `${cod(`VENCE:${s.id}`)} · Vencimiento de paquete incompleto`, code: df.code() });
      }
    }

    // ─── Diagrama de flujo general ───────────────────────────
    const dg = DF("TD");
    const i0 = dg.I();
    const v0 = dg.P("Definir vector inicial V(0)" + ((cfg.inicial ?? []).length || cfg.estaciones.some((s) => s.alimentacionInfinita) ? " (PS ocupados al inicio)" : ""));
    const det = dg.P("Detectar próximo evento (menor hora próxima)");
    const fin = dg.D(`¿Hora del próximo evento ≤ ${cfg.duracion} ${u}?`);
    dg.e(i0, v0); dg.e(v0, det); dg.e(det, fin);
    const res = dg.P("Resultados: " + (cfg.preguntas ?? []).map((p) => p.formula).join(" ; "));
    dg.e(fin, res, "No");
    dg.e(res, dg.F());
    const hub = dg.P("Actualizar hora actual = hora del evento");
    dg.e(fin, hub, "Sí");
    for (const e of cat.eventos) {
      const p = dg.P(`${e.codigo} · ${e.nombre}`);
      dg.e(hub, p);
      dg.e(p, det);
    }

    // ─── Esquema lógico ──────────────────────────────────────
    function esquema(estCaida) {
      const L = ["flowchart LR"];
      const entradaDe = {};
      const lineasEst = (s) => {
        const caida = estCaida === s.id;
        const out = [`subgraph S_${s.id}["${lbl(s.nombre)}${caida ? " — CAÍDO" : ""}"]`, "direction LR"];
        const tieneCola = !s.retieneHastaReemplazo && !M.esInf(s.servidores) && capCola(s) > 0;
        if (tieneCola) {
          const cq = capCola(s);
          out.push(`Q_${s.id}[["${caida ? "(vacía)" : s.lote ? `o o o o  stock (paquetes de ${s.lote.tamano})` : "o  o  o"}${isFinite(cq) ? `  máx ${cq}` : ""}"]]`);
          entradaDe[s.id] = `Q_${s.id}`;
        } else entradaDe[s.id] = `S_${s.id}`;
        if (M.esInf(s.servidores)) out.push(`PS_${s.id}_0["${caida ? "X" : "o"} ∞ puestos (${lbl(dist(s.servicio))})"]`);
        else for (let k = 0; k < n(s); k++) {
          const marcas = [s.retieneHastaReemplazo ? "0/1/T" : null, s.descanso ? "descansa" : null].filter(Boolean).join(", ");
          out.push(`PS_${s.id}_${k}["${caida ? "X" : "o"} PS${k + 1}${marcas ? ` (${marcas})` : ""}"]`);
          if (tieneCola) out.push(`Q_${s.id} --> PS_${s.id}_${k}`);
        }
        out.push("end");
        return out;
      };
      const enGrupo = new Set();
      for (const g of cat.grupos) {
        const ids = g.ids.filter((id) => !enGrupo.has(id));
        if (!ids.length) continue;
        L.push(`subgraph G_${g.id}["${lbl(g.nombre)} — máx ${g.capacidad} ${g.unidad === "personas" ? "personas" : "clientes"}"]`);
        for (const id of ids) { L.push(...lineasEst(byId(id))); enGrupo.add(id); }
        L.push("end");
        if (g.alLlenarse === "esperar") L.push(`W_${g.id}[["o o  esperan fuera de ${lbl(g.nombre)}"]]`);
      }
      for (const s of cfg.estaciones) if (!enGrupo.has(s.id)) L.push(...lineasEst(s));
      const destinoNodo = (fromId, destId) => {
        const g = cat.grupos.find((g) => g.alLlenarse === "esperar" && g.ids.includes(destId) && !(fromId && g.ids.includes(fromId)));
        return g ? `W_${g.id}` : entradaDe[destId];
      };
      for (const g of cat.grupos.filter((g) => g.alLlenarse === "esperar")) {
        const dest = g.ids.find((id) => cfg.estaciones.some((s) => !g.ids.includes(s.id) && M.opcionesRuteo(s).some((o) => o.destino === id)));
        if (dest) L.push(`W_${g.id} -->|"si cabe"| ${entradaDe[dest]}`);
      }
      const salidas = new Set();
      const perd = (id, texto, desde, etiqueta) => { L.push(`L_${id}>"${lbl(texto)}"]`); L.push(`${desde} -.->|"${lbl(etiqueta)}"| L_${id}`); };
      for (const f of cfg.fuentes ?? []) {
        L.push(`F_${f.id}(["⇒ ${lbl(f.nombre)}"])`);
        L.push(`F_${f.id} ==>|"${lbl(dist(f.intervalo))}"| ${destinoNodo(null, f.destino)}`);
        for (const g of gruposDe(f.destino).filter((g) => g.alLlenarse !== "esperar")) perd(`g_${g.id}_${f.id}`, aux(`perdidos.grupo_${g.id}`), `F_${f.id}`, `${g.nombre} lleno`);
        const s = byId(f.destino);
        if (estCaida === s.id) perd(`rech_${f.id}`, aux(`perdidos.rechazo_${s.id}`), `F_${f.id}`, "caído");
      }
      for (const s of cfg.estaciones) {
        if (s.alimentacionInfinita) { L.push(`INF_${s.id}(["∞ ${lbl(s.prefijo ?? "clientes")} disponibles"])`); L.push(`INF_${s.id} ==> S_${s.id}`); }
        if (s.retieneHastaReemplazo) perd(`d_${s.id}`, aux(`perdidos.desvio_${s.id}`), `S_${s.id}`, "todas procesando");
        else if (isFinite(M.capEstacion(s)) && s.alLlenarse !== "bloquear") perd(`ll_${s.id}`, aux(`perdidos.lleno_${s.id}`), `S_${s.id}`, "lleno");
        if (s.descanso?.tipo === "cadaN" && s.descanso.vaciarCola) perd(`dc_${s.id}`, aux(`perdidos.descanso_${s.id}`), `S_${s.id}`, "descanso");
        if (s.lote?.timeout != null) perd(`v_${s.id}`, aux(`perdidos.vence_${s.id}`), `S_${s.id}`, `vence ${s.lote.timeout} ${u}`);
        if (estCaida === s.id) perd(`c_${s.id}`, aux(`perdidos.caida_${s.id}`), `S_${s.id}`, "se pierden al caer");
        const r = s.ruteo;
        const desde = n(s) === 1 ? `PS_${s.id}_0` : `S_${s.id}`;
        let ops = M.opcionesRuteo(s);
        if (r && !Array.isArray(r) && r.tipo === "pasadas") {
          L.push(`PS_${s.id}_0 -->|"reingreso (pasadas < ${r.total})"| ${entradaDe[s.id]}`);
          ops = [{ prob: 1, destino: r.luego ?? "salida", etiqueta: r.etiqueta, txt: `tras ${r.total} pasadas` }];
        }
        for (const o of ops) {
          const txt = o.txt ?? (ops.length > 1 ? `${Math.round(o.prob * 100)} %` : "");
          if (o.destino === s.id) { L.push(`${desde} -->|"${lbl(txt || "reingresa")}"| ${entradaDe[s.id]}`); continue; }
          if (!o.destino || o.destino === "salida") {
            const et = o.etiqueta ?? "salida";
            if (!salidas.has(et)) { L.push(`OUT_${et.replace(/\W/g, "_")}(["${lbl(et === "salida" ? "Salida" : `Salida: ${et}`)}"])`); salidas.add(et); }
            L.push(`${desde} ==>${txt ? `|"${lbl(txt)}"|` : ""} OUT_${et.replace(/\W/g, "_")}`);
            continue;
          }
          const d = byId(o.destino);
          const t2 = [txt, d.esperaMinima != null ? `espera ≥ ${dist(d.esperaMinima)}` : "", d.alLlenarse === "bloquear" ? "bloquea si está ocupada" : ""].filter(Boolean).join(" · ");
          L.push(`${desde} ==>${t2 ? `|"${lbl(t2)}"|` : ""} ${destinoNodo(s.id, o.destino)}`);
        }
      }
      return L.join("\n");
    }

    // ─── Clasificación del modelo ────────────────────────────
    const todasDist = [
      ...(cfg.fuentes ?? []).map((f) => f.intervalo),
      ...cfg.estaciones.flatMap((s) => [s.servicio, s.caidas?.entre, s.caidas?.duracion, s.descanso?.duracion, s.descanso?.trabajo]),
    ].filter(Boolean);
    const estocastico = todasDist.some((d) => typeof d === "object" && d.tipo !== "fijo") || cfg.estaciones.some((s) => M.opcionesRuteo(s).length > 1 && !s.ruteo?.tipo);
    const clasif = [
      ["Según el tiempo", "Dinámico: el estado cambia con el tiempo simulado."],
      ["Según el azar", estocastico ? "Estocástico: hay tiempos o decisiones aleatorias." : "Determinístico: todos los tiempos son fijos."],
      ["Según los cambios de estado", "Discreto: el estado cambia solo en los instantes de los eventos (simulación de eventos discretos)."],
      ["Según el entorno", (cfg.fuentes ?? []).length ? "Abierto: los clientes llegan desde afuera y se van." : "Cerrado: la población es fija y nadie entra ni sale."],
      ["Estructura", cfg.estaciones.length > 1 ? `Red de ${cfg.estaciones.length} estaciones (${cfg.estaciones.map((s) => `${s.nombre}: ${isFinite(n(s)) ? n(s) : "∞"} PS`).join(", ")}).` : `Una estación con ${n(cfg.estaciones[0])} PS.`],
    ];

    // ─── Armar secciones HTML ────────────────────────────────
    const tabla = (cab, filas) => `<table class="tabla"><thead><tr>${cab.map((c) => `<th>${html(c)}</th>`).join("")}</tr></thead><tbody>${filas.map((f) => `<tr>${f.map((c) => `<td>${html(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    const mer = (code) => `<pre class="mermaid">${html(code)}</pre>`;
    const caidas = cfg.estaciones.filter((s) => s.caidas);
    const secciones = [
      {
        id: "esquema", titulo: "1. Esquema lógico del sistema",
        html: (caidas.length ? `<h4>Estado A: funcionando</h4>` : "") + mer(esquema(null)) +
          caidas.map((s) => `<h4>Estado B: ${html(s.nombre)} caído</h4>` + mer(esquema(s.id))).join("") +
          `<p class="nota">Referencias: <b>⇒</b> llegadas · <b>o o o</b> cola · <b>PS</b> puesto de servicio · flechas punteadas = clientes perdidos · los recuadros exteriores marcan capacidades compartidas.</p>`,
      },
      { id: "eventos", titulo: "2. Listado de eventos", html: tabla(["Código", "Evento", "Qué cambia"], cat.eventos.map((e) => [e.codigo, e.nombre, e.desc])) },
      { id: "ve", titulo: "3. Variables de estado", html: tabla(["Variable", "Significado", "Valores"], cat.ve.map((v) => [v.nombre, v.desc, v.valores])) },
      {
        id: "aux", titulo: "4. Variables auxiliares",
        html: tabla(["Variable", "Cálculo", "Se actualiza en"], cat.aux.map((a) => [a.nombre, a.calculo, a.en.join(", ") || "—"])) +
          `<h4>Respuesta a la pregunta del enunciado</h4>` + tabla(["Pregunta", "Cálculo al final de la simulación"], (cfg.preguntas ?? []).map((p) => [p.texto, p.formula])),
      },
      {
        id: "matriz", titulo: "5. Encabezado de la matriz de simulación",
        html: `<div class="scroll"><table class="tabla matriz-cab"><thead><tr><th rowspan="2">Hora actual</th><th rowspan="2">Evento</th>` +
          `<th colspan="${cat.eventos.length}">Hora del próximo evento</th><th colspan="${cat.ve.length}">Variables de estado</th>` +
          (cat.aux.length ? `<th colspan="${cat.aux.length}">Auxiliares</th>` : "") + `</tr><tr>` +
          cat.eventos.map((e) => `<th>${html(e.codigo)}<br><small>${html(e.nombre)}</small></th>`).join("") +
          cat.ve.map((v) => `<th>${html(v.nombre)}</th>`).join("") +
          cat.aux.map((a) => `<th>${html(a.nombre)}</th>`).join("") + `</tr></thead></table></div>`,
      },
      { id: "general", titulo: "6. Diagrama de flujo general", html: mer(dg.code()) },
      { id: "dfeventos", titulo: "7. Diagramas de flujo de los eventos", html: diagramas.map((d) => `<h4>${html(d.titulo)}</h4>` + mer(d.code)).join("") },
      { id: "clasif", titulo: "8. Clasificación del modelo", html: tabla(["Criterio", "Clasificación"], clasif) },
    ];
    return { secciones, cat, diagramas, general: dg.code(), esquema: esquema(null) };
  }

  const api = { generar };
  root.EntregablesRed = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
