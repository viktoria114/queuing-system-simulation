"""Prueba index.html (simulador clásico) en Edge headless.
Uso:  python tests/ui_clasico_test.py [carpeta_capturas]
"""
import sys, pathlib, tempfile
from playwright.sync_api import sync_playwright

SRC = pathlib.Path(__file__).resolve().parent.parent
OUT = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path(tempfile.gettempdir())
URL = (SRC / "index.html").as_uri()


def set_check(page, sel, on=True):
    page.eval_on_selector(sel, "(el, on) => { el.checked = on; el.dispatchEvent(new Event('change', {bubbles:true})); }", on)


def fill(page, sel, v):
    page.eval_on_selector(sel, "(el, v) => { el.disabled = false; el.value = v; el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); }", str(v))


def correr(page, nombre, T):
    fill(page, "#tiempoSimulacion", T)
    fill(page, "#velocidad", 20)
    page.click("#btnIniciar")
    page.wait_for_selector("text=ESTADÍSTICAS FINALES", timeout=120_000)
    stats = page.locator("#infoRight .stat-row").all_inner_texts()
    filas = page.locator("#eventBody tr").count()
    page.screenshot(path=str(OUT / f"{nombre}.png"), full_page=False)
    print(f"\n== {nombre} ==  filas en la matriz: {filas}")
    for s in stats:
        print("   ", " ".join(s.split()))
    return page.locator("#eventBody tr").all_inner_texts()


with sync_playwright() as p:
    browser = p.chromium.launch(channel="msedge", headless=True)
    errores = []

    def nueva():
        page = browser.new_page(viewport={"width": 1600, "height": 950})
        page.on("console", lambda m: m.type == "error" and errores.append(m.text))
        page.on("pageerror", lambda e: errores.append(str(e)))
        page.goto(URL)
        return page

    # S1: 3 PS en paralelo con desvío, tLL=2, tS=10 → ~40 desviados, ninguno con PS libre
    page = nueva()
    page.click(".srv-btn[data-n='3']")
    page.click(".queue-type-card[data-type='paralelo']")
    fill(page, "#tiempoLlegada", 2)
    for s in ["", "_1", "_2"]:
        fill(page, f"#tiempoServicio{s}", 10)
    set_check(page, "#psPanel_0 .modificador-check[data-mod='desvio']")
    correr(page, "S1_desvio_paralelo", 200)

    # S2: 1 PS con descanso (trabaja 10, descansa 50), tS aleatorio U[1,3], tLL=30
    page = nueva()
    fill(page, "#tiempoLlegada", 30)
    set_check(page, "#psPanel_0 .modo-switch[data-key='tS']")
    fill(page, "#alea_tS .rango-min", 1)
    fill(page, "#alea_tS .rango-max", 3)
    set_check(page, "#psPanel_0 .modificador-check[data-mod='descanso']")
    fill(page, "#param_descanso", 50)
    fill(page, "#param_descanso_trabajo", 10)
    filas = correr(page, "S2_descanso", 300)
    print("   primeras filas:")
    for f in filas[:8]:
        print("     ", " | ".join(x for x in f.split("\t") if x.strip())[:160])

    # S3: todos los modificadores a la vez en 1 PS (humo: que no explote)
    page = nueva()
    fill(page, "#tiempoLlegada", 8)
    fill(page, "#tiempoServicio", 10)
    for m in ["descanso", "abandono", "prioridades", "seguridad"]:
        set_check(page, f"#psPanel_0 .modificador-check[data-mod='{m}']")
    correr(page, "S3_todos_los_mods", 400)

    # S4: serie + sala de espera, 3 PS, cap 7
    page = nueva()
    page.click(".srv-btn[data-n='3']")
    page.click(".queue-type-card[data-type='serie-paralelo']")
    fill(page, "#capacidadSalaEspera", 7)
    fill(page, "#tiempoLlegada", 2)
    fill(page, "#tiempoServicio", 1)
    fill(page, "#tiempoServicio_1", 10)
    fill(page, "#tiempoServicio_2", 10)
    correr(page, "S4_serie_sala", 200)

    print("\nErrores de consola:", errores or "ninguno")
    browser.close()
