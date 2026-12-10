"""Carga Compras Ágiles de la RM a Supabase: hoy por ventanas de 1 hora (más reciente primero), luego días anteriores.
Uso: python scripts/cargar.py [dias=7] [hasta=AAAA-MM-DDTHH:MM, para reanudar]
"""
import re, sys, time, unicodedata
from datetime import datetime, timedelta
from pathlib import Path
import httpx
from supabase import create_client

ENV = dict(l.split("=", 1) for l in (Path(__file__).parent.parent / ".env").read_text().splitlines() if "=" in l and not l.startswith("#"))
TICKET = ENV["MP_TICKET"].strip()
sb = create_client(ENV["SUPABASE_URL"].strip(), ENV["SUPABASE_SECRET_KEY"].strip())
mask = lambda s: str(s).replace(TICKET, "***")
API = "https://api2.mercadopublico.cl/v2/compra-agil"
http = httpx.Client(timeout=60, headers={"ticket": TICKET})
requests_hechas = 0

COMUNAS = ["Alhué", "Buin", "Calera de Tango", "Cerrillos", "Cerro Navia", "Colina", "Conchalí", "Curacaví", "El Bosque",
    "El Monte", "Estación Central", "Huechuraba", "Independencia", "Isla de Maipo", "La Cisterna", "La Florida", "La Granja",
    "La Pintana", "La Reina", "Lampa", "Las Condes", "Lo Barnechea", "Lo Espejo", "Lo Prado", "Macul", "Maipú", "María Pinto",
    "Melipilla", "Ñuñoa", "Padre Hurtado", "Paine", "Pedro Aguirre Cerda", "Peñaflor", "Peñalolén", "Pirque", "Providencia",
    "Pudahuel", "Puente Alto", "Quilicura", "Quinta Normal", "Recoleta", "Renca", "San Bernardo", "San Joaquín", "San José de Maipo",
    "San Miguel", "San Pedro", "San Ramón", "Santiago", "Talagante", "Tiltil", "Vitacura"]


def norm(s):
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().upper()
    return re.sub(r"[^A-Z ]", " ", s).split()


COMUNAS_N = sorted(((" ".join(norm(c)), c) for c in COMUNAS), key=lambda x: -len(x[0]))
COMUNAS_N.append(("TIL TIL", "Tiltil"))
COMUNAS_N.append(("ESTACION CENTRAL", "Estación Central"))
PREFIJOS = {"I", "ILUSTRE", "ILUSTE", "ILTRE", "MUNICIPALIDAD", "DE", "LA", "COMUNA", "DEL"}


def clasificar(nombre):
    w = norm(nombre)
    txt = " ".join(w)
    if ("CORPORACION" in w or "CORP" in w) and "MUNIC" in txt:
        tipo = "corporacion"
    elif "MUNICIPALIDAD" in w:
        tipo = "municipalidad"
    else:
        return "otro", None
    resto = " " + " ".join(x for x in w if x not in PREFIJOS) + " "
    for cn, c in COMUNAS_N:
        if f" {cn} " in resto or (tipo == "corporacion" and f" {cn} " in f" {txt} "):
            return tipo, c
    # nombres de comuna que incluyen prefijos (La Florida, La Reina, El Bosque...): buscar en el texto completo
    for cn, c in COMUNAS_N:
        if f" {cn} " in f" {txt} ":
            return tipo, c
    return tipo, None


def fecha(s):
    return s.replace("Z", "").replace("T", " ")[:19] if s else None


def get(url, params=None):
    global requests_hechas
    for espera in (0, 10, 20, 30):
        if espera:
            print(f"  reintento en {espera}s")
            time.sleep(espera)
        requests_hechas += 1
        try:
            r = http.get(url, params=params)
        except Exception as e:
            print(mask(f"  error red: {e}"))
            continue
        if r.status_code == 200:
            time.sleep(2)
            return r.json().get("payload")
        print(mask(f"  HTTP {r.status_code}: {r.text[:200]}"))
        if r.status_code not in (429, 500, 502, 503, 504):
            return None
    return None


def fila(it):
    inst = it.get("institucion") or {}
    nombre_inst = inst.get("organismo_comprador") or ""
    tipo, comuna = clasificar(nombre_inst)
    estado = (it.get("estado") or {}).get("codigo")
    cierre2 = fecha((it.get("fechas") or {}).get("fecha_cierre_segundo_llamado"))
    provisional = estado != "proveedor_seleccionado" and (cierre2 is None and estado == "publicada" or bool(cierre2 and cierre2 > datetime.now().isoformat(" ")))
    return {
        "codigo": it["codigo"], "nombre": it.get("nombre") or "", "estado": estado,
        "institucion_rut": inst.get("rut"), "institucion_nombre": nombre_inst, "tipo_institucion": tipo, "comuna": comuna,
        "presupuesto_clp": (it.get("montos") or {}).get("monto_disponible_clp"),
        "total_ofertas": (it.get("resumen") or {}).get("total_ofertas_recibidas"),
        "ofertas_provisionales": provisional,
        "motivo_seleccion": (it.get("motivos") or {}).get("motivo_seleccion"),
        "cierre_segundo_llamado": cierre2,
        "fecha_publicacion": fecha((it.get("fechas") or {}).get("fecha_publicacion")),
    }


def cargar_ventana(desde, hasta):
    total, pagina = 0, 1
    while True:
        p = get(API, {"region": 13, "publicado_desde": desde.isoformat(), "publicado_hasta": hasta.isoformat(),
                      "tamano_pagina": 50, "numero_pagina": pagina})
        items = (p or {}).get("items") or []
        if items:
            filas = [fila(i) for i in items]
            sb.table("compras").upsert(filas).execute()
            sb.table("compras_raw").upsert([{"codigo": i["codigo"], "json": i} for i in items]).execute()
            munis = {f["institucion_rut"]: {"institucion_rut": f["institucion_rut"], "comuna": f["comuna"], "nombre_original": f["institucion_nombre"]}
                     for f in filas if f["tipo_institucion"] == "municipalidad" and f["comuna"] and f["institucion_rut"]}
            if munis:
                sb.table("municipios").upsert(list(munis.values())).execute()
            for f in filas:
                if f["tipo_institucion"] != "otro" and not f["comuna"]:
                    print(f"  ?? sin comuna: {f['institucion_nombre']}")
            total += len(items)
        if len(items) < 50:
            return total
        pagina += 1


def main():
    dias = int(sys.argv[1]) if len(sys.argv) > 1 else 7
    ahora = datetime.fromisoformat(sys.argv[2]) if len(sys.argv) > 2 else datetime.now().replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
    hoy = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
    inicio = hoy - timedelta(days=dias - 1)
    print(f"Plan: {dias} días en ventanas de 1h ≈ {int((ahora - inicio).total_seconds() // 3600)} ventanas, ~2-3 solicitudes por hora hábil")
    hasta, t0 = ahora, time.time()
    while hasta > inicio:
        desde = hasta - timedelta(hours=1)
        t = time.time()
        n = cargar_ventana(desde, hasta)
        print(f"{desde:%a %d %H:%M} → {n:4d} compras en {time.time()-t:5.1f}s | solicitudes: {requests_hechas} | total {time.time()-t0:.0f}s")
        hasta = desde


if __name__ == "__main__":
    main()
