// Pruebas del simulador clásico (motor.js + modificadores) en Node, sin DOM.
// Correr con:  node tests/motor_clasico.js
const fs = require("fs"), path = require("path"), vm = require("vm");
const SRC = process.argv[2] ?? path.join(__dirname, "..");

function cargar() {
  const cola = [];
  const ctx = { console, Math, Object, Array, Infinity, isFinite, parseFloat, parseInt, isNaN,
    setTimeout: (fn) => { cola.push(fn); return 1; }, clearTimeout: () => {}, document: { getElementById: () => null } };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ["motor.js", "vectorInicial.js", "modificadores/abandono.js", "modificadores/descanso.js",
                   "modificadores/desvio.js", "modificadores/prioridades.js", "modificadores/seguridad.js"]) {
    vm.runInContext(fs.readFileSync(path.join(SRC, f), "utf8") +
      "\n;this.Bus=Bus;this.HookRegistry=HookRegistry;this.motorIniciar=motorIniciar;this.getEstado=()=>estado;", ctx, { filename: f });
  }
  ctx.correr = (params) => {
    ctx.Bus.limpiar();
    const filas = [];
    ctx.Bus.on("fila", (d) => filas.push({ evento: d.evento, hora: d.hora,
      ps: d.estado.servidores.map(s => ({ estado: s.estado, presente: s._presente, fin: s.tiempoFinServicio })) }));
    ctx.motorIniciar({ velocidad: 0, ...params });
    let n = 0;
    while (cola.length && n++ < 1e6) cola.shift()();
    return { filas, estado: ctx.getEstado() };
  };
  return ctx;
}

// Misma fórmula de ocupación que ui.js imprimirEstadisticas
function ocupacionUI(estado) {
  const s = estado.stats;
  let t = s.tiempoOcupado ?? 0;
  for (const ps of estado.servidores) if (ps._ocupadoDesde !== null) t += estado.tiempoActual - ps._ocupadoDesde;
  return (t / (estado.tiempoTotal * estado.numServidores)) * 100;
}

const ps = (n, extra = {}) => Array.from({ length: n }, () => ({ tS: 10, randomParams: {}, modificadoresActivos: {}, paramsModificadores: {}, ...extra }));
const ctx = cargar();
const R = [];

// ── T1: desvío con 3 PS en paralelo, todos con desvío ─────────
{
  const p = ps(3, { modificadoresActivos: { desvio: true } });
  const { filas, estado } = ctx.correr({ tLL: 2, tS: 10, tiempoTotal: 200, topologia: "paralelo", numServidores: 3, psParams: p });
  // ¿Se desvió algún cliente habiendo un PS libre justo antes?
  let malos = 0, prev = null;
  for (const f of filas) {
    if (f.evento.startsWith("DESVIO") && prev && prev.ps.some(s => s.estado === "LIBRE")) malos++;
    prev = f;
  }
  R.push(["T1 desvío paralelo (3 PS, tLL=2, tS=10)", `desviados=${estado.stats.clientesDesviados}, desviados con un PS libre=${malos} (esperado 0, y desviados > 0)`]);
}
// ── T1b: desvío en "una fila, varios PS" activado en PS1 ──────
{
  const p = ps(3); p[0].modificadoresActivos = { desvio: true };
  const { filas, estado } = ctx.correr({ tLL: 2, tS: 10, tiempoTotal: 200, topologia: "unafilavarios", numServidores: 3, psParams: p });
  let malos = 0, prev = null;
  for (const f of filas) { if (f.evento.startsWith("DESVIO") && prev && prev.ps.some(s => s.estado === "LIBRE")) malos++; prev = f; }
  R.push(["T1b desvío una-fila (3 PS, tLL=2, tS=10)", `desviados=${estado.stats.clientesDesviados}, desviados con un PS libre=${malos} (esperado 0, y desviados > 0)`]);
}
// ── T2: espera promedio en serie (sin colas → debería ser 0) ──
{
  const p = ps(2); p[0].tS = 5; p[1].tS = 5;
  const { estado } = ctx.correr({ tLL: 20, tS: 5, tiempoTotal: 1000, topologia: "serie", numServidores: 2, psParams: p });
  const s = estado.stats;
  R.push(["T2a serie sin espera real (tLL=20, tS=5+5)", `espera promedio UI=${(s.tiempoEsperaTotal / s.clientesAtendidos).toFixed(2)} (esperado 0)`]);
}
{
  const p = ps(2); p[0].tS = 5; p[1].tS = 12;   // PS2 es cuello de botella
  const { estado, filas } = ctx.correr({ tLL: 10, tS: 5, tiempoTotal: 1000, topologia: "serie", numServidores: 2, psParams: p });
  const s = estado.stats;
  R.push(["T2b serie (tLL=10, tS=5, 12)", `espera total acumulada=${s.tiempoEsperaTotal.toFixed(1)} sobre ${s.clientesAtendidos} atendidos; fines de PS1 que también sumaron espera=${filas.filter(f=>f.evento.startsWith("FIN PS1")).length}`]);
}
// ── T3: ocupación con 1 PS saturado (debería ser ≤ 100 %) ─────
{
  const { estado } = ctx.correr({ tLL: 1, tS: 10, tiempoTotal: 105, topologia: "unica", numServidores: 1, psParams: ps(1) });
  R.push(["T3 ocupación 1 PS saturado (T=105)", `${ocupacionUI(estado).toFixed(1)} % (esperado 100 %)`]);
}
// ── T4: descanso — llegada con el servidor de descanso ────────
{
  const p = ps(1, { modificadoresActivos: { descanso: true }, paramsModificadores: { descanso: 50, descanso_trabajo: 10 } });
  p[0].tS = 5; p[0].randomParams = { tS: { modo: "aleatorio", min: 1, max: 3 } };
  const { filas } = ctx.correr({ tLL: 30, tS: 5, tiempoTotal: 300, topologia: "unica", numServidores: 1, psParams: p,
    randomParams: { tS: { modo: "aleatorio", min: 1, max: 3 } } });
  const sospechosas = filas.filter(f => f.evento.startsWith("LLEGADA") && !f.ps[0].presente && f.ps[0].estado === "OCUPADO");
  const fines = [];
  let regreso = null;
  for (const f of filas) {
    if (f.evento.startsWith("LLEGADA SERVIDOR")) regreso = f.hora;
    else if (f.evento.startsWith("FIN") && regreso !== null) { fines.push(+(f.hora - regreso).toFixed(2)); regreso = null; }
  }
  R.push(["T4 descanso (trabajo 10, descanso 50, tS U[1,3])",
    `llegadas que 'arrancan servicio' con el servidor ausente=${sospechosas.length}; duración del servicio tras volver=${[...new Set(fines)].join(", ")} (debería estar entre 1 y 3)`]);
}
// ── T5: abandono — sanity ─────────────────────────────────────
{
  const p = ps(1, { modificadoresActivos: { abandono: true }, paramsModificadores: { abandono: 15 } });
  const { estado } = ctx.correr({ tLL: 3, tS: 10, tiempoTotal: 300, topologia: "unica", numServidores: 1, psParams: p, paramsModificadores: { abandono: 15 } });
  const s = estado.stats;
  R.push(["T5 abandono (tLL=3, tS=10, paciencia 15)", `atendidos=${s.clientesAtendidos}, abandonaron=${s.clientesAbandonaron}, en cola al final=${estado.cola.length}, llegados=${estado.clienteIdCounter}`]);
}
// ── T6: serie + sala de espera con capacidad ─────────────────
{
  const p = ps(3); p[0].tS = 0.01;
  const { estado } = ctx.correr({ tLL: 1, tS: 0.01, tiempoTotal: 200, topologia: "serie-paralelo", numServidores: 3, psParams: p, capacidadSalaEspera: 7 });
  R.push(["T6 serie+sala (cap 7, 2 PS de tS=10, tLL=1)", `sala al final=${estado._salaEspera.length} (≤7), perdidos sala=${estado.stats.abandonosSalaEspera}, atendidos=${estado.stats.clientesAtendidos}`]);
}
for (const [k, v] of R) console.log(`${k}\n   → ${v}`);
// T2c: espera real calculada a mano (llegada al sistema → inicio en cada etapa) vs UI
{
  const p = ps(2); p[0].tS = 5; p[1].tS = 12;
  const { estado } = ctx.correr({ tLL: 10, tS: 5, tiempoTotal: 1000, topologia: "serie", numServidores: 2, psParams: p });
  // Con tLL=10 y tS2=12 la cola de PS2 crece 2 por cliente: el cliente k espera ~2(k-1) en PS2, 0 en PS1.
  const n = estado.stats.clientesAtendidos;
  const real = Array.from({ length: n }, (_, k) => 2 * k).reduce((a, b) => a + b, 0) / n;
  console.log(`T2c serie tLL=10, tS=5,12 → espera promedio UI=${(estado.stats.tiempoEsperaTotal / n).toFixed(2)}, espera real de los ${n} que salieron≈${real.toFixed(2)}`);
}
// T3b: ocupación 3 PS una fila saturados, y carga media (tLL=10, tS=10 fijo, 1 PS → ≈100 %; tLL=20 → ≈50 %)
{
  const { estado } = ctx.correr({ tLL: 1, tS: 10, tiempoTotal: 105, topologia: "unafilavarios", numServidores: 3, psParams: ps(3) });
  console.log(`T3b ocupación 3 PS saturados → ${ocupacionUI(estado).toFixed(1)} % (esperado ≈100 %)`);
  const r2 = ctx.correr({ tLL: 20, tS: 10, tiempoTotal: 1000, topologia: "unica", numServidores: 1, psParams: ps(1) });
  console.log(`T3c ocupación tLL=20, tS=10 → ${ocupacionUI(r2.estado).toFixed(1)} % (esperado ≈50 %)`);
}
