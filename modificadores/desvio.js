// ============================================================
// modificadores/desvio.js — Modificador: Desvío inmediato (per-PS)
// ============================================================
// Si el PS objetivo está ocupado al llegar un cliente, ese cliente
// es desviado inmediatamente sin entrar a ninguna cola.
//
// Para unica/serie/serie-paralelo: se usa PS0 (el único punto de entrada).
// Para paralelo/unafilavarios: se desvía si TODOS los PS están ocupados
// (o con el servidor de descanso). Basta activarlo en un PS.
// ============================================================

window.modificador_desvio = {

  iniciar(estado, psIdx = 0) {
    // Inicializar contador solo una vez (el primer PS que active desvio)
    if (estado.stats.clientesDesviados === undefined) {
      estado.stats.clientesDesviados = 0;
    }

    // Un solo hook aunque varios PS tengan el modificador: antes cada PS
    // registraba el suyo y bastaba con que UNO estuviera ocupado para desviar.
    if (estado._desvioRegistrado) return;
    estado._desvioRegistrado = true;

    // Se desvía solo si no hay NINGÚN PS de entrada disponible
    // (unica/serie/serie-paralelo: PS1; paralelo/unafilavarios: cualquiera).
    HookRegistry.registrar("onLlegada", "desvio", ({ estado: e, cliente }) => {
      if (_elegirPS() === null) {
        e.stats.clientesDesviados++;
        cliente._labelOverride = `DESVIO #${cliente.id}`;
        return false;
      }
    });
  },
};
