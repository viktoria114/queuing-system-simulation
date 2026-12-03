// ============================================================
// red/ejercicios.js — Ejercicios de final precargados (EJ-01 … EJ-16)
// Cada uno es una configuración para MotorRed. Donde el enunciado no da
// distribuciones, se proponen y quedan en "supuestos".
// Las etiquetas y ids que se usan en fórmulas solo llevan letras sin
// tilde, números y "_".
// ============================================================
(function (root) {
  "use strict";
  const U = (min, max) => ({ tipo: "uniforme", min, max });
  const FIJO = (valor) => ({ tipo: "fijo", valor });
  const EXP = (media) => ({ tipo: "exponencial", media });

  // ── Bloques compartidos ─────────────────────────────────────
  function itv({ id, titulo, fecha, vehiculo, nFosas, nombreFosas, servFosas, servFunc, cap, intervalo, extraSupuestos = [], descanso, esperaMinima, enunciado }) {
    return {
      id, titulo, fecha, enunciado, unidad: "min", duracion: 480,
      fuentes: [{ id: "llegada", nombre: `Llegada de ${vehiculo}`, intervalo, destino: "fosas", prefijo: "V" }],
      grupos: [{ id: "predio", nombre: "Predio", capacidad: cap, estaciones: "todas", alLlenarse: "perder" }],
      estaciones: [
        {
          id: "fosas", nombre: nombreFosas, servidores: nFosas, servicio: servFosas, descanso,
          ruteo: [{ prob: 0.5, destino: "funcional" }, { prob: 0.5, destino: "salida", etiqueta: "rechazado" }],
        },
        {
          id: "funcional", nombre: "Máquina funcional", servidores: 1, servicio: servFunc, esperaMinima,
          ruteo: [{ prob: 0.8, destino: "salida", etiqueta: "aprobado" }, { prob: 0.2, destino: "salida", etiqueta: "rechazado" }],
        },
      ],
      preguntas: [
        { texto: `Pérdida: ${vehiculo}s que no ingresan al predio`, formula: "perdidos.grupo_predio" },
        { texto: "Proporción rechazados / aprobados", formula: "salidas.rechazado / salidas.aprobado" },
      ],
      supuestos: [
        `Intervalo entre llegadas no dado: se asume ${intervalo.tipo === "uniforme" ? `U[${intervalo.min}, ${intervalo.max}]` : ""} min, para que el predio llegue a llenarse.`,
        "Se simula una jornada de 8 h (480 min).",
        `La capacidad del predio (${cap}) cuenta vehículos en cualquier estado: en cola, en revisión, esperando o en la prueba funcional.`,
        "Los rechazados en la primera revisión (50 %) salen del predio; en la prueba funcional se rechaza el 20 %.",
        ...extraSupuestos,
      ],
    };
  }

  function maquinasEmpaquetadora({ id, titulo, fecha, enunciado, nMaq, retiene, nEmp, tamano, timeout, intervalo = U(1, 3) }) {
    const maquinas = {
      id: "maquinas", nombre: "Máquinas", servidores: nMaq, servicio: U(3, 6),
      nombrePerdidos: "Piezas desviadas (descarte)",
      ruteo: [{ prob: 1, destino: "empaquetadoras" }],
    };
    if (retiene) maquinas.retieneHastaReemplazo = true;
    else maquinas.capacidad = nMaq;
    const emp = {
      id: "empaquetadoras", nombre: nEmp > 1 ? "Empaquetadoras" : "Empaquetadora", servidores: nEmp, servicio: U(2, 4),
      lote: { tamano, ...(timeout != null ? { timeout } : {}) },
      ruteo: [{ prob: 1, destino: "salida", etiqueta: "paquete" }],
    };
    const motivo = retiene ? "perdidos.desvio_maquinas" : "perdidos.lleno_maquinas";
    const preguntas = [
      { texto: "Piezas que llegan", formula: "llegadas" },
      { texto: "Piezas desviadas (descarte)", formula: motivo },
      { texto: "Proporción paquetes / piezas descartadas", formula: `salidas.paquete / ${timeout != null ? `(${motivo} + perdidos.vence_empaquetadoras)` : motivo}` },
    ];
    if (timeout != null) preguntas.splice(2, 0, { texto: "Piezas descartadas por paquete vencido", formula: "perdidos.vence_empaquetadoras" });
    return {
      id, titulo, fecha, enunciado, unidad: "min", duracion: 480,
      fuentes: [{ id: "piezas", nombre: "Llegada de pieza", intervalo, destino: "maquinas", prefijo: "p" }],
      estaciones: [maquinas, emp],
      preguntas,
      supuestos: [
        `Tiempos no dados: llegadas U[${intervalo.min}, ${intervalo.max}] min, proceso A U[3, 6] min, empaquetado U[2, 4] min.`,
        "Se simula una jornada de 8 h (480 min).",
        retiene
          ? "Cada máquina tiene 3 estados: libre, procesando o con pieza terminada. Una pieza que llega usa primero una máquina libre; si no hay, reemplaza a una pieza terminada (que recién ahí pasa al stock de la empaquetadora); si todas están procesando, se desvía."
          : "Si todas las máquinas están procesando, la pieza se desvía (no hay cola). Al terminar, la pieza pasa enseguida al stock de la empaquetadora.",
        `La empaquetadora solo arranca con ${tamano} piezas disponibles y las consume todas juntas.`,
        ...(timeout != null ? [`El plazo de ${timeout} min se cuenta desde que llega la 1.ª pieza de un paquete incompleto; si se completa antes, se anula.`] : []),
      ],
    };
  }

  const EJERCICIOS = [
    itv({
      id: "EJ-01", titulo: "ITV de autos: 2 fosas + 1 máquina funcional, predio de 10", fecha: "25/09/2020 · Regulares DNI par",
      vehiculo: "vehículo", nFosas: 2, nombreFosas: "Fosas", servFosas: U(30, 40), servFunc: FIJO(30), cap: 10, intervalo: U(5, 15),
      enunciado: "Dos fosas revisan cada vehículo en U[30,40] min. Solo el 50 % pasa a una única máquina funcional (30 min por vehículo), que aprueba el 80 %. El predio tiene lugar para 10 vehículos en cualquier estado; si llega uno con el predio lleno, se va y no vuelve. Se desea conocer la pérdida por vehículos que no ingresan y la proporción entre rechazados y aprobados.",
    }),
    itv({
      id: "EJ-02", titulo: "ITV de motos: 3 máquinas + 1 funcional, predio de 20", fecha: "25/09/2020 · Regulares DNI impar",
      vehiculo: "moto", nFosas: 3, nombreFosas: "Máquinas de revisión", servFosas: U(15, 30), servFunc: FIJO(25), cap: 20, intervalo: U(3, 9),
      enunciado: "Tres máquinas revisan cada moto en U[15,30] min. El 50 % pasa a una máquina funcional (25 min por moto), que aprueba el 80 %. El predio tiene lugar para 20 motos; si llega una con el predio lleno, se va. Se desea conocer la pérdida y la proporción rechazados / aprobados.",
    }),
    itv({
      id: "EJ-03", titulo: "ITV de motos con descansos y espera mínima", fecha: "25/09/2020 · Libres",
      vehiculo: "moto", nFosas: 3, nombreFosas: "Máquinas de revisión", servFosas: U(15, 30), servFunc: FIJO(5), cap: 20, intervalo: U(3, 9),
      descanso: { tipo: "ciclico", trabajo: FIJO(120), duracion: FIJO(20) },
      esperaMinima: FIJO(10),
      extraSupuestos: [
        "Cada máquina tiene su operario: descansa 20 min cada 2 h de trabajo. Si le toca el descanso con una moto en servicio, la termina y recién ahí descansa.",
        "Entre el fin de la 1.ª etapa y el inicio de la 2.ª pasan como mínimo 10 min: la moto queda 'en tránsito' y después entra a la cola de la funcional.",
      ],
      enunciado: "Tres máquinas revisan el motor en U[15,30] min; los operarios descansan 20 min cada 2 h. El 50 % pasa a una máquina funcional (5 min por moto). Entre la 1.ª y la 2.ª etapa deben pasar 10 min como mínimo. La 2.ª prueba la supera el 80 %. El predio tiene lugar para 20 motos. Se desea conocer la pérdida y la proporción rechazados / aprobados.",
    }),
    {
      id: "EJ-04", titulo: "Encriptado de claves con caídas del sitio", fecha: "28/05/2021 · 2.ª parte",
      enunciado: "Las claves llegan una a una cada U[1,24; 1,38] s y se aceptan al instante. Un proceso interno las encripta de a una, en orden, en U[1,20; 3,32] s; mientras tanto esperan almacenadas. Cuando el sitio se cae, se pierden todas las claves aceptadas y no encriptadas, incluida la que estaba en proceso. El sitio se cae cada U[2,1; 4,3] min y queda caído U[25, 32] s.",
      unidad: "s", duracion: 900,
      fuentes: [{ id: "claves", nombre: "Llegada de clave", intervalo: U(1.24, 1.38), destino: "encriptador", prefijo: "K" }],
      estaciones: [{
        id: "encriptador", nombre: "Encriptador", servidores: 1, servicio: U(1.2, 3.32),
        caidas: { entre: U(126, 258), duracion: U(25, 32), rechazaLlegadas: true },
        ruteo: [{ prob: 1, destino: "salida", etiqueta: "encriptada" }],
      }],
      preguntas: [
        { texto: "Claves perdidas por caídas (en cola + en proceso)", formula: "perdidos.caida_encriptador" },
        { texto: "Claves rechazadas mientras el sitio estaba caído", formula: "perdidos.rechazo_encriptador" },
        { texto: "Claves encriptadas", formula: "salidas.encriptada" },
      ],
      supuestos: [
        "Unidad de tiempo: segundos. Las caídas se pasan a segundos (2,1–4,3 min = 126–258 s).",
        "Se simulan 15 min (900 s).",
        "Durante la caída el sitio no acepta claves: las que llegan se cuentan como rechazadas.",
        "El intervalo hasta la próxima caída se mide desde el regreso.",
      ],
    },
    maquinasEmpaquetadora({
      id: "EJ-05", titulo: "3 máquinas + empaquetadora de 5 (la pieza queda en la máquina)", fecha: "19/02/2021",
      nMaq: 3, retiene: true, nEmp: 1, tamano: 5,
      enunciado: "Tres máquinas procesan piezas de a una. Si llega una pieza y todas las máquinas están ocupadas con una pieza en procesamiento, se desvía. Una pieza terminada no deja la máquina hasta que llega otra para reemplazarla. La empaquetadora arma paquetes de 5 y solo empieza cuando las 5 están disponibles. Se pide la cantidad de piezas desviadas y la proporción entre envases y piezas descartadas.",
    }),
    maquinasEmpaquetadora({
      id: "EJ-06", titulo: "4 máquinas + empaquetadora de 6 (la pieza queda en la máquina)", fecha: "07/11/2020",
      nMaq: 4, retiene: true, nEmp: 1, tamano: 6, intervalo: U(0.5, 1.5),
      enunciado: "Igual que EJ-05, con 4 máquinas y paquetes de 6 unidades.",
    }),
    maquinasEmpaquetadora({
      id: "EJ-07", titulo: "3 máquinas + 2 empaquetadoras de 4", fecha: "05/02/2016 · Regulares",
      nMaq: 3, retiene: false, nEmp: 2, tamano: 4,
      enunciado: "Tres máquinas procesan piezas; si todas están ocupadas, la pieza se desvía. Cualquiera de las dos empaquetadoras arma paquetes de 4 y solo empieza cuando las piezas están disponibles. Se pide la cantidad de piezas desviadas y la proporción entre paquetes terminados y piezas descartadas.",
    }),
    maquinasEmpaquetadora({
      id: "EJ-08", titulo: "3 máquinas + 2 empaquetadoras de 5", fecha: "16/10/2020 · Regulares",
      nMaq: 3, retiene: false, nEmp: 2, tamano: 5,
      enunciado: "Igual que EJ-07, con paquetes de 5 unidades.",
    }),
    maquinasEmpaquetadora({
      id: "EJ-09", titulo: "Igual a EJ-08 + descarte si pasan 10 min", fecha: "16/10/2020 · Libres",
      nMaq: 3, retiene: false, nEmp: 2, tamano: 5, timeout: 10,
      enunciado: "Igual que EJ-08. Además, si al cabo de 10 minutos no se completó la cantidad de piezas para armar el paquete, todas esas piezas se descartan.",
    }),
    {
      id: "EJ-10", titulo: "Call center: 3 operadores, central de 10 líneas, descansos", fecha: "19/03/2021 · 2.ª parte",
      enunciado: "Tres operadores atienden reclamos. La central mantiene hasta 10 llamadas a la vez (en espera + en atención). Cada operador puede tomarse un descanso al terminar una llamada, siempre que en ese instante no haya otro operador descansando. Si llama un cliente con las 10 líneas ocupadas, se pierde. Se desea conocer la relación entre llamadas atendidas y perdidas.",
      unidad: "min", duracion: 480,
      fuentes: [{ id: "llamadas", nombre: "Llegada de llamada", intervalo: EXP(1.5), destino: "operadores", prefijo: "L" }],
      grupos: [{ id: "central", nombre: "Central (10 líneas)", capacidad: 10, estaciones: ["operadores"], alLlenarse: "perder" }],
      estaciones: [{
        id: "operadores", nombre: "Operadores", servidores: 3, servicio: U(3, 6),
        descanso: { tipo: "condicional", duracion: U(5, 10), prob: 0.3, maxEnDescanso: 1 },
        ruteo: [{ prob: 1, destino: "salida", etiqueta: "atendida" }],
      }],
      preguntas: [
        { texto: "Llamadas perdidas (central llena)", formula: "perdidos.grupo_central" },
        { texto: "Llamadas atendidas", formula: "salidas.atendida" },
        { texto: "Relación atendidas / perdidas", formula: "salidas.atendida / perdidos.grupo_central" },
        { texto: "Relación entrantes (acceden a la central) / perdidas", formula: "(llegadas - perdidos.grupo_central) / perdidos.grupo_central" },
      ],
      supuestos: [
        "Llamadas con intervalo Exp(media 1,5 min); atención U[3, 6] min; descanso U[5, 10] min.",
        "'Puede tomarse un descanso': al terminar una llamada, si no hay otro operador descansando, descansa con probabilidad 0,3.",
        "Las 10 líneas cuentan llamadas en espera y en atención (grupo de capacidad 'Central').",
        "Se simula una jornada de 8 h.",
      ],
    },
    {
      id: "EJ-11", titulo: "Café: caja + barra de 5 personas con acompañantes", fecha: "Sin fecha",
      enunciado: "En la barra caben 5 personas como máximo; un acompañante que no consume también cuenta. Cada cliente paga primero en una caja con un cajero y después lo atiende en la barra una segunda persona, respetando el orden de llegada a caja. Si en la barra ya hay 5 personas, el cliente atendido en caja espera afuera. Se quiere el tiempo promedio de espera para ser atendido en caja, sin contar a los acompañantes.",
      unidad: "min", duracion: 240,
      fuentes: [{ id: "clientes", nombre: "Llegada de cliente", intervalo: EXP(1.5), destino: "caja", prefijo: "C", acompanante: { prob: 0.3 } }],
      grupos: [{ id: "barra", nombre: "Barra", capacidad: 5, unidad: "personas", estaciones: ["barra", "consumo"], alLlenarse: "esperar" }],
      estaciones: [
        { id: "caja", nombre: "Caja", servidores: 1, servicio: U(0.8, 1.6), ruteo: [{ prob: 1, destino: "barra" }] },
        { id: "barra", nombre: "Barra (servicio)", servidores: 1, servicio: U(0.5, 1.5), ruteo: [{ prob: 1, destino: "consumo" }] },
        { id: "consumo", nombre: "Consumo en barra", servidores: "infinito", servicio: U(2, 5), ruteo: [{ prob: 1, destino: "salida", etiqueta: "salida" }] },
      ],
      preguntas: [
        { texto: "Tiempo promedio de espera en caja por cliente (sin acompañantes)", formula: "espera.caja" },
        { texto: "Clientes que empezaron a ser atendidos en caja", formula: "esperaN.caja" },
      ],
      supuestos: [
        "Llegadas Exp(media 1,5 min); 30 % de los clientes viene con un acompañante (ocupa 2 lugares en la barra).",
        "Caja U[0,8; 1,6] min; preparación en barra U[0,5; 1,5] min; el cliente se queda consumiendo U[2, 5] min y después se va.",
        "La barra (5 personas) incluye a quienes esperan ser servidos, al que está siendo servido y a quienes consumen. Quien no entra espera afuera en orden de caja.",
        "La espera en caja se mide por cliente, así que los acompañantes no cuentan.",
      ],
    },
    {
      id: "EJ-12", titulo: "Aeropuerto: 3 rampas de embarque + 1 pista", fecha: "Sin fecha",
      enunciado: "Tres rampas permiten que un contingente aborde un avión en 1 h ± 20 min. El avión completo despega por una única pista, con un avión a la vez y 30 ± 10 min por despegue. ¿Cuántos aviones habrán despegado al cabo de 3 horas? Al principio las tres rampas están ocupadas y la pista desocupada. Aviones y contingentes ilimitados.",
      unidad: "min", duracion: 180,
      fuentes: [],
      estaciones: [
        { id: "rampas", nombre: "Rampas", servidores: 3, servicio: U(40, 80), alimentacionInfinita: true, prefijo: "Av", ruteo: [{ prob: 1, destino: "pista" }] },
        { id: "pista", nombre: "Pista", servidores: 1, capacidad: 1, alLlenarse: "bloquear", servicio: U(20, 40), ruteo: [{ prob: 1, destino: "salida", etiqueta: "despegue" }] },
      ],
      preguntas: [{ texto: "Aviones despegados en 3 h", formula: "salidas.despegue" }],
      supuestos: [
        "1 h ± 20 min → U[40, 80] min; 30 ± 10 min → U[20, 40] min.",
        "Vector inicial: las 3 rampas empiezan a abordar en t = 0 y la pista está libre.",
        "Un avión que terminó de abordar y no tiene pista libre sigue ocupando su rampa (bloqueo). Cuando la libera, entra enseguida otro avión.",
      ],
    },
    {
      id: "EJ-13", titulo: "Cada cliente reingresa 3 veces al PS (4 procesamientos)", fecha: "15/09/2023 · Solo IM",
      enunciado: "Los clientes llegan de a uno a intervalos aleatorios. Después del primer procesamiento en el PS, cada cliente reingresa 3 veces; después del 4.º procesamiento se va. Todos los movimientos son instantáneos.",
      unidad: "min", duracion: 240, contarPasadas: true,
      fuentes: [{ id: "clientes", nombre: "Llegada de cliente", intervalo: U(12, 20), destino: "ps", prefijo: "C" }],
      estaciones: [{ id: "ps", nombre: "PS", servidores: 1, servicio: U(1, 4), ruteo: { tipo: "pasadas", total: 4, reingreso: "final", luego: "salida", etiqueta: "salida" } }],
      preguntas: [
        { texto: "Clientes que completaron los 4 procesamientos", formula: "salidas.salida" },
        { texto: "Procesamientos realizados", formula: "atendidos.ps" },
      ],
      supuestos: [
        "Llegadas U[12, 20] min; servicio U[1, 4] min.",
        "El cliente que reingresa va al final de la cola. Para que vaya al frente, cambiar reingreso a \"frente\".",
        "Cada cliente lleva su contador de pasadas (atributo de la entidad).",
      ],
    },
    {
      id: "EJ-14", titulo: "Cada cliente pasa 3 veces por el PS (cola única)", fecha: "07/02/2025 · 2.ª parte",
      enunciado: "Los clientes llegan a intervalos aleatorios. Cada cliente debe pasar 3 veces por el puesto de servicio, con tiempos aleatorios. En la figura, el cliente que termina vuelve al final de la cola, que mezcla clientes con 0, 1 y 2 pasadas.",
      unidad: "min", duracion: 240, contarPasadas: true,
      fuentes: [{ id: "clientes", nombre: "Llegada de cliente", intervalo: U(8, 14), destino: "ps", prefijo: "C" }],
      estaciones: [{ id: "ps", nombre: "PS", servidores: 1, servicio: U(1, 4), ruteo: { tipo: "pasadas", total: 3, reingreso: "final", luego: "salida", etiqueta: "salida" } }],
      preguntas: [
        { texto: "Clientes que completaron las 3 pasadas", formula: "salidas.salida" },
        { texto: "Servicios realizados", formula: "atendidos.ps" },
        { texto: "Cola máxima observada", formula: "colaMax.ps" },
      ],
      supuestos: [
        "Llegadas U[8, 14] min; servicio U[1, 4] min.",
        "Según la figura, el reingreso va al final de la cola.",
      ],
    },
    {
      id: "EJ-15", titulo: "Estación de servicio: isla GNC con descansos + isla de líquidos", fecha: "16/07/2021",
      enunciado: "Isla GNC: un empleado, 2 lugares, orden de llegada. Cada 10 vehículos atendidos descansa; desde ese momento no se permite ocupar la isla y los que esperaban abandonan la fila. Isla de líquidos: un empleado que nunca interrumpe, 4 lugares; no se suman a la fila cuando ya hay 5. ¿Cuántos clientes abandonan sin cargar? ¿Cuál es la relación entre atendidos y perdidos? Simular 8 h.",
      unidad: "min", duracion: 480,
      fuentes: [
        { id: "gnc", nombre: "Llegada de vehículo GNC", intervalo: U(2, 6), destino: "gnc", prefijo: "G" },
        { id: "liquidos", nombre: "Llegada de vehículo líquidos", intervalo: U(1, 4), destino: "liquidos", prefijo: "L" },
      ],
      estaciones: [
        {
          id: "gnc", nombre: "Isla GNC", servidores: 1, servicio: U(3, 6),
          descanso: { tipo: "cadaN", n: 10, duracion: U(10, 20), vaciarCola: true, rechazaDurante: true },
          ruteo: [{ prob: 1, destino: "salida", etiqueta: "cargo_gnc" }],
        },
        {
          id: "liquidos", nombre: "Isla líquidos", servidores: 1, servicio: U(2, 4), capacidad: 9,
          nombrePerdidos: "Siguen de largo (fila de 5)",
          ruteo: [{ prob: 1, destino: "salida", etiqueta: "cargo_liquido" }],
        },
      ],
      preguntas: [
        { texto: "Clientes que abandonan sin cargar (total)", formula: "perdidos" },
        { texto: "↳ GNC: abandonan la fila al empezar el descanso", formula: "perdidos.descanso_gnc" },
        { texto: "↳ GNC: llegan durante el descanso", formula: "perdidos.cerrada_gnc" },
        { texto: "↳ Líquidos: siguen de largo", formula: "perdidos.lleno_liquidos" },
        { texto: "Clientes atendidos", formula: "salidas" },
        { texto: "Relación atendidos / perdidos", formula: "salidas / perdidos" },
      ],
      supuestos: [
        "Llegadas GNC U[2, 6] min; carga GNC U[3, 6] min; descanso GNC U[10, 20] min.",
        "Llegadas líquidos U[1, 4] min; carga líquidos U[2, 4] min.",
        "GNC: la isla de 2 lugares y la fila se tratan como una sola cola FIFO. Al terminar el 10.º vehículo, el empleado descansa, los que esperaban se van y los que llegan durante el descanso también se pierden.",
        "Líquidos: 4 lugares en la isla (1 cargando + 3 esperando) + fila de hasta 5 = 9 vehículos. Con 9, el que llega sigue de largo.",
        "Usar 'Réplicas' para promediar varias jornadas de 8 h.",
      ],
    },
    {
      id: "EJ-16", titulo: "Sistema cerrado: 3 clientes que vuelven a entrar siempre", fecha: "07/03/2025 · 2.ª parte",
      enunciado: "El sistema de cola siempre tiene los mismos 3 clientes: la salida de cada cliente del puesto de servicio coincide con su ingreso al sistema. Todos los tiempos son aleatorios. Los diagramas deben permitir determinar cuántas veces pasa cada cliente por el PS.",
      unidad: "min", duracion: 60,
      fuentes: [],
      inicial: [{ estacion: "ps", nombres: ["C1", "C2", "C3"] }],
      estaciones: [{ id: "ps", nombre: "PS", servidores: 1, servicio: U(2, 5), ruteo: [{ prob: 1, destino: "ps" }] }],
      preguntas: [
        { texto: "Pasadas de C1 por el PS", formula: "pasadas.C1" },
        { texto: "Pasadas de C2 por el PS", formula: "pasadas.C2" },
        { texto: "Pasadas de C3 por el PS", formula: "pasadas.C3" },
      ],
      supuestos: [
        "Servicio U[2, 5] min; se simula 1 h.",
        "No hay llegadas externas: el único evento es el fin de servicio, que reingresa al cliente al final de la cola.",
        "Vector inicial: C1 en el PS, C2 y C3 en cola.",
      ],
    },
  ];

  root.EJERCICIOS_RED = EJERCICIOS;
  if (typeof module !== "undefined" && module.exports) module.exports = EJERCICIOS;
})(typeof window !== "undefined" ? window : globalThis);
