"""Atiende la cola solicitudes_detalle: máx 1 detalle cada 3 s, tope 300 por evento, sin repetir, freno ante 429.
Uso: python scripts/detalles.py
"""
import re, time
import cargar
from cargar import sb, get, API, mask

TOPE = 300


def rut_num(rut):
    d = re.sub(r"[^0-9]", "", (rut or "").split("-")[0])
    return int(d) if d else 0


def atender(codigo):
    p = get(f"{API}/{codigo}")
    if not isinstance(p, dict):
        return False
    sb.table("compras_raw").update({"detalle": p}).eq("codigo", codigo).execute()
    sel = next((x for x in p.get("proveedores_cotizando") or [] if x.get("proveedor_seleccionado")), None)
    upd = {"productos": [{"nombre": x.get("nombre"), "cantidad": x.get("cantidad"), "unidad": x.get("unidad_medida")}
                         for x in p.get("productos_solicitados") or []]}
    estado = (p.get("estado") or {}).get("codigo")
    if estado:
        upd["estado"] = estado
    if sel:
        upd["monto_adjudicado_clp"] = sel.get("monto_total")
        # personas naturales (RUT < 50.000.000): no mostramos su nombre (Ley 21.719)
        upd["proveedor_nombre"] = sel.get("razon_social") if rut_num(sel.get("rut_proveedor")) >= 50_000_000 else "Persona natural (nombre oculto)"
    sb.table("compras").update(upd).eq("codigo", codigo).execute()
    return True


def main():
    hechos = sb.table("solicitudes_detalle").select("id", count="exact").neq("estado", "pendiente").execute().count or 0
    print(f"Cola de detalles: {hechos} ya atendidos, tope {TOPE}")
    while hechos < TOPE:
        try:
            cola = sb.table("solicitudes_detalle").select("*").eq("estado", "pendiente").order("creada_en").limit(1).execute().data
        except Exception as e:
            print(mask(f"  sin red ({e}); reintento en 5 s"))
            time.sleep(5)
            continue
        if not cola:
            time.sleep(3)
            continue
        s = cola[0]
        t = time.time()
        ok = False
        try:
            ok = atender(s["codigo"])
        except Exception as e:
            print(mask(f"  error {s['codigo']}: {e}"))
        for _ in range(5):
            try:
                sb.table("solicitudes_detalle").update({"estado": "listo" if ok else "error"}).eq("id", s["id"]).execute()
                break
            except Exception:
                time.sleep(5)
        hechos += 1
        print(f"{s['codigo']}: {'listo' if ok else 'error'} en {time.time()-t:.1f}s ({hechos}/{TOPE}, solicitudes {cargar.requests_hechas})")
        time.sleep(max(0, 3 - (time.time() - t)))
    print("Tope alcanzado, me detengo.")


if __name__ == "__main__":
    main()
