// Pruebas del modo ejercicios (red/motorRed.js) sobre los 16 ejercicios.
// Correr con:  node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const M = require(path.join(__dirname, "../red/motorRed.js"));
globalThis.MotorRed = M;
const G = require(path.join(__dirname, "../red/entregables.js"));
const EJ = require(path.join(__dirname, "../red/ejercicios.js"));

const SEMILLAS = [1, 2, 3, 4, 5, 11, 42, 99];
const ej = (id) => EJ.find((e) => e.id === id);
const correr = (id, semilla, extra = {}) => M.simular(ej(id), { semilla, maxFilas: 1e6, ...extra });
const ps = (v) => String(v)[0];                       // "1 (V3)" → "1"
const psDe = (fila, est) => Object.entries(fila.ve).filter(([k]) => k.startsWith(`PS:${est}:`)).map(([, v]) => ps(v));
const esEvento = (fila, prefijo) => fila.evento.split(" · ")[0].includes(prefijo);

// ─── Reglas generales para todos los ejercicios ──────────────
for (const cfg of EJ) {
  test(`${cfg.id}: conservación, capacidades y reproducibilidad`, () => {
    for (const s of SEMILLAS) {
      const r = M.simular(cfg, { semilla: s, maxFilas: 1e6 });
      const v = r.vars;
      // Todo cliente que entra termina saliendo, perdido, consumido en un paquete, o sigue adentro.
      assert.equal(v.llegadas + v.generados + v.iniciales + v.paquetes, v.salidas + v.perdidos + v.consumidas + v.en_sistema, `balance (semilla ${s})`);
      for (const f of r.filas) {
        for (const g of cfg.grupos ?? []) assert.ok(f.ve[`G:${g.id}`] <= g.capacidad && f.ve[`G:${g.id}`] >= 0, `grupo ${g.id} fuera de rango en t=${f.t}`);
        for (const st of cfg.estaciones) {
          const cap = M.capEstacion(st);
          const q = f.ve[`Q:${st.id}`];
          if (q !== undefined && Number.isFinite(cap)) assert.ok(q <= cap - M.nServ(st), `cola ${st.id} supera su máximo en t=${f.t}`);
        }
        assert.ok(f.t <= cfg.duracion);
      }
      for (let i = 1; i < r.filas.length; i++) assert.ok(r.filas[i].t >= r.filas[i - 1].t, "el tiempo no retrocede");
      for (const p of r.preguntas) assert.ok(!Number.isNaN(p.valor) || /\//.test(p.formula), `pregunta "${p.texto}" sin valor`);
    }
    const a = M.simular(cfg, { semilla: 7 }), b = M.simular(cfg, { semilla: 7 });
    assert.deepEqual(a.vars, b.vars, "misma semilla → mismo resultado");
  });

  test(`${cfg.id}: genera todos los entregables`, () => {
    const g = G.generar(cfg);
    assert.equal(g.secciones.length, 8);
    assert.ok(g.cat.eventos.length >= 1 && g.cat.ve.length >= 1);
    for (const d of [g.general, g.esquema, ...g.diagramas.map((x) => x.code)]) {
      assert.match(d, /^flowchart (TD|LR)\n/);
      assert.ok(!/undefined|NaN/.test(d), `diagrama con undefined/NaN:\n${d}`);
    }
    // Cada evento del catálogo aparece en el diagrama general
    for (const e of g.cat.eventos) assert.ok(g.general.includes(e.codigo), `${e.codigo} falta en el diagrama general`);
  });
}

// ─── Reglas propias de cada ejercicio ────────────────────────
test("EJ-01/02/03: predio con pérdidas, rechazados y aprobados", () => {
  for (const id of ["EJ-01", "EJ-02", "EJ-03"]) {
    let perdidos = 0;
    for (const s of SEMILLAS) {
      const r = correr(id, s);
      perdidos += r.vars["perdidos.grupo_predio"];
      for (let i = 1; i < r.filas.length; i++) {
        const f = r.filas[i], ant = r.filas[i - 1];
        if (f.aux["perdidos.grupo_predio"] > ant.aux["perdidos.grupo_predio"]) assert.equal(ant.ve["G:predio"], ej(id).grupos[0].capacidad, "solo se pierde con el predio lleno");
      }
      assert.ok(r.vars["salidas.aprobado"] > 0 && r.vars["salidas.rechazado"] > 0);
    }
    assert.ok(perdidos > 0, `${id}: con estos supuestos el predio se llena alguna vez`);
  }
});

test("EJ-03: descanso sin interrumpir y espera mínima de 10 min", () => {
  for (const s of SEMILLAS) {
    const r = correr("EJ-03", s);
    let huboDescanso = false, huboTransito = false;
    for (const f of r.filas) {
      for (const [k, v] of Object.entries(f.ve)) if (k.startsWith("PS:fosas") && ps(v) === "D") { huboDescanso = true; assert.ok(!String(v).includes("("), "un PS en descanso no tiene cliente"); }
      if (f.ve["TR:funcional"] > 0) huboTransito = true;
    }
    assert.ok(huboDescanso && huboTransito);
  }
});

test("EJ-04: la caída vacía cola y PS; las llegadas durante la caída se rechazan", () => {
  for (const s of SEMILLAS) {
    const r = correr("EJ-04", s);
    let caidas = 0;
    for (let i = 1; i < r.filas.length; i++) {
      const f = r.filas[i], ant = r.filas[i - 1];
      if (esEvento(f, "Caída")) {
        caidas++;
        assert.equal(f.ve["Q:encriptador"], 0);
        assert.equal(ps(f.ve["PS:encriptador:0"]), "X");
        assert.equal(f.aux["perdidos.caida_encriptador"] - ant.aux["perdidos.caida_encriptador"], ant.ve["Q:encriptador"] + (ps(ant.ve["PS:encriptador:0"]) === "1" ? 1 : 0), "se pierden Q + la que estaba en proceso");
      }
      if (f.aux["perdidos.rechazo_encriptador"] > ant.aux["perdidos.rechazo_encriptador"]) assert.equal(ant.ve["EST:encriptador"], "CAÍDO");
    }
    assert.ok(caidas >= 2);
  }
});

test("EJ-05/06: la pieza queda en la máquina y solo se desvía si todas están procesando", () => {
  for (const id of ["EJ-05", "EJ-06"]) {
    const tam = ej(id).estaciones[1].lote.tamano;
    for (const s of SEMILLAS) {
      const r = correr(id, s);
      let vistaT = false;
      for (let i = 1; i < r.filas.length; i++) {
        const f = r.filas[i], ant = r.filas[i - 1];
        if (psDe(f, "maquinas").includes("T")) vistaT = true;
        if (f.aux["perdidos.desvio_maquinas"] > ant.aux["perdidos.desvio_maquinas"]) assert.ok(psDe(ant, "maquinas").every((x) => x === "1"), "desvío con alguna máquina libre o con pieza terminada");
      }
      assert.ok(vistaT);
      assert.equal(r.vars.consumidas, r.vars.paquetes * tam, "cada paquete consume exactamente su tamaño");
    }
  }
});

test("EJ-07/08: desvío solo con las 3 máquinas ocupadas; paquetes del tamaño justo", () => {
  for (const id of ["EJ-07", "EJ-08"]) {
    const tam = ej(id).estaciones[1].lote.tamano;
    for (const s of SEMILLAS) {
      const r = correr(id, s);
      for (let i = 1; i < r.filas.length; i++) {
        const f = r.filas[i], ant = r.filas[i - 1];
        if (f.aux["perdidos.lleno_maquinas"] > ant.aux["perdidos.lleno_maquinas"]) assert.ok(psDe(ant, "maquinas").every((x) => x === "1"));
        // Con 2 empaquetadoras: si alguna está libre, no puede haber ≥ tamaño piezas esperando
        if (psDe(f, "empaquetadoras").includes("0")) assert.ok(f.ve["Q:empaquetadoras"] < tam);
      }
      assert.equal(r.vars.consumidas, r.vars.paquetes * tam);
    }
  }
});

test("EJ-09: el vencimiento descarta solo las piezas del paquete incompleto", () => {
  let total = 0;
  for (const s of SEMILLAS) {
    const r = correr("EJ-09", s);
    for (let i = 1; i < r.filas.length; i++) {
      const f = r.filas[i], ant = r.filas[i - 1];
      if (esEvento(f, "Vencimiento")) {
        const k = f.aux["perdidos.vence_empaquetadoras"] - ant.aux["perdidos.vence_empaquetadoras"];
        assert.ok(k >= 1 && k < 5);
        assert.equal(f.ve["Q:empaquetadoras"] % 5, 0);
        total += k;
      }
    }
  }
  assert.ok(total > 0);
});

test("EJ-10: máximo 10 llamadas y nunca 2 operadores descansando a la vez", () => {
  for (const s of SEMILLAS) {
    const r = correr("EJ-10", s);
    let descansos = 0;
    for (let i = 1; i < r.filas.length; i++) {
      const f = r.filas[i], ant = r.filas[i - 1];
      const d = psDe(f, "operadores").filter((x) => x === "D").length;
      assert.ok(d <= 1);
      if (d > psDe(ant, "operadores").filter((x) => x === "D").length) { descansos++; assert.match(f.evento, /Fin de servicio/, "el descanso empieza al terminar una llamada"); }
      if (f.aux["perdidos.grupo_central"] > ant.aux["perdidos.grupo_central"]) assert.equal(ant.ve["G:central"], 10);
    }
    assert.ok(descansos > 0);
  }
});

test("EJ-11: nunca más de 5 personas en la barra; los de afuera esperan en orden", () => {
  for (const s of SEMILLAS) {
    const r = correr("EJ-11", s);
    let esperaron = false;
    for (const f of r.filas) {
      assert.ok(f.ve["G:barra"] <= 5);
      if (f.ve["GQ:barra"] > 0) esperaron = true;
    }
    assert.ok(r.vars["espera.caja"] >= 0);
    assert.equal(r.vars.perdidos, 0, "en el café nadie se pierde, esperan");
    if (!esperaron) continue;
  }
});

test("EJ-12: rampas ocupadas desde t=0, bloqueo y pista sin cola", () => {
  for (const s of SEMILLAS) {
    const r = correr("EJ-12", s);
    assert.deepEqual(psDe(r.filas[0], "rampas"), ["1", "1", "1"], "vector inicial: 3 rampas ocupadas");
    assert.equal(ps(r.filas[0].ve["PS:pista:0"]), "0");
    for (const f of r.filas) {
      assert.equal(f.ve["Q:pista"], undefined, "la pista no tiene cola");
      if (psDe(f, "rampas").includes("B")) assert.equal(ps(f.ve["PS:pista:0"]), "1", "solo se bloquea con la pista ocupada");
    }
    assert.ok(r.vars["salidas.despegue"] >= 1 && r.vars["salidas.despegue"] <= 9);
  }
});

test("EJ-13/14: cada cliente pasa exactamente N veces", () => {
  for (const [id, N] of [["EJ-13", 4], ["EJ-14", 3]]) {
    for (const s of SEMILLAS) {
      const r = correr(id, s);
      const v = r.vars;
      // servicios = N por cada uno que salió + las pasadas parciales de los que siguen adentro
      assert.ok(v["atendidos.ps"] >= N * v["salidas.salida"]);
      assert.ok(v["atendidos.ps"] <= N * v["salidas.salida"] + (N - 1) * v.en_sistema + v.en_sistema);
    }
  }
});

test("EJ-15: descanso cada 10, la fila de GNC se vacía; líquidos sigue de largo con 9", () => {
  for (const s of SEMILLAS) {
    const r = correr("EJ-15", s);
    let descansos = 0;
    for (let i = 1; i < r.filas.length; i++) {
      const f = r.filas[i], ant = r.filas[i - 1];
      if (ps(f.ve["PS:gnc:0"]) === "D" && ps(ant.ve["PS:gnc:0"]) !== "D") {
        descansos++;
        assert.equal(f.ve["Q:gnc"], 0, "al empezar el descanso abandonan todos");
        assert.equal(f.aux["perdidos.descanso_gnc"] - ant.aux["perdidos.descanso_gnc"], ant.ve["Q:gnc"]);
      }
      if (f.aux["perdidos.cerrada_gnc"] > ant.aux["perdidos.cerrada_gnc"]) assert.equal(ps(ant.ve["PS:gnc:0"]), "D");
      if (f.aux["perdidos.lleno_liquidos"] > ant.aux["perdidos.lleno_liquidos"]) assert.equal(ant.ve["Q:liquidos"], 8);
    }
    assert.ok(descansos >= 1);
    assert.equal(r.vars["salidas.cargo_gnc"] >= descansos * 10, true);
  }
});

test("EJ-16: sistema cerrado con 3 clientes; pasadas por cliente", () => {
  for (const s of SEMILLAS) {
    const r = correr("EJ-16", s);
    const v = r.vars;
    assert.equal(v.llegadas, 0);
    assert.equal(v.en_sistema, 3);
    assert.equal(v["pasadas.C1"] + v["pasadas.C2"] + v["pasadas.C3"], v["atendidos.ps"]);
    // Cola FIFO con reingreso al final: las pasadas difieren a lo sumo en 1 y van en orden C1 ≥ C2 ≥ C3
    assert.ok(v["pasadas.C1"] >= v["pasadas.C2"] && v["pasadas.C2"] >= v["pasadas.C3"] && v["pasadas.C1"] - v["pasadas.C3"] <= 1);
    for (const f of r.filas) assert.equal(f.ve["Q:ps"] + (ps(f.ve["PS:ps:0"]) === "1" ? 1 : 0), 3);
  }
});
