"""Prueba red.html en Edge (headless) para los 16 ejercicios.

Uso:  python tests/ui_red_test.py [carpeta_capturas]
Requiere:  pip install playwright   (usa el Edge instalado, no descarga navegadores)
"""
import pathlib
import sys

from playwright.sync_api import sync_playwright

RAIZ = pathlib.Path(__file__).resolve().parent.parent
CAPTURAS = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else None
IDS = [f"EJ-{i:02d}" for i in range(1, 17)]

fallas = []
with sync_playwright() as p:
    browser = p.chromium.launch(channel="msedge", headless=True)
    for ej in IDS:
        page = browser.new_page(viewport={"width": 1500, "height": 950})
        errores = []
        page.on("console", lambda m: m.type == "error" and errores.append(m.text))
        page.on("pageerror", lambda e: errores.append(str(e)))
        page.goto((RAIZ / "red.html").as_uri() + f"?ej={ej}")
        page.wait_for_function("window.__mermaid || window.__mermaidError", timeout=30_000)
        mermaid_ok = page.evaluate("!!window.__mermaid")

        page.click("button[data-tab='entregables']")
        total = page.locator("#tab-entregables pre.mermaid").count()
        if mermaid_ok:
            page.wait_for_function(
                "[...document.querySelectorAll('#tab-entregables pre.mermaid')].every(n => n.dataset.processed)",
                timeout=60_000)
        dibujados = page.locator("#tab-entregables pre.mermaid svg").count()
        sintaxis = page.locator("#tab-entregables :text('Syntax error')").count()
        if CAPTURAS and ej in ("EJ-01", "EJ-04", "EJ-12"):
            page.screenshot(path=str(CAPTURAS / f"red_{ej}_entregables.png"), full_page=True)

        page.click("#btnSimular")
        page.wait_for_selector("#tab-resultados table.resp", timeout=30_000)
        resp = [" ".join(t.split()) for t in page.locator("#tab-resultados table.resp tbody tr").all_inner_texts()]
        filas = page.locator("#tab-matriz table.matriz tbody tr").count()
        if CAPTURAS and ej in ("EJ-12", "EJ-16"):
            page.click("button[data-tab='matriz']")
            page.screenshot(path=str(CAPTURAS / f"red_{ej}_matriz.png"))

        ok = not errores and sintaxis == 0 and (not mermaid_ok or dibujados == total) and filas > 0
        print(f"{'OK ' if ok else 'FALLA'} {ej}: diagramas {dibujados}/{total}"
              f"{'' if mermaid_ok else ' (Mermaid no cargó)'} · filas matriz {filas}")
        for r in resp:
            print("      ", r)
        if not ok:
            fallas.append(ej)
            for e in errores:
                print("       error:", e[:300])
        page.close()
    browser.close()

print("\nFallas:", fallas or "ninguna")
sys.exit(1 if fallas else 0)
