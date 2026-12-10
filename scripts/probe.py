"""Una solicitud real a Compra Ágil (región 13, última hora) para confirmar campos y medir tiempo."""
import json, sys, time
from datetime import datetime, timedelta
from pathlib import Path
import httpx

ENV = dict(l.split("=", 1) for l in (Path(__file__).parent.parent / ".env").read_text().splitlines() if "=" in l and not l.startswith("#"))
TICKET = ENV["MP_TICKET"].strip()
mask = lambda s: str(s).replace(TICKET, "***") if TICKET else str(s)

hasta = datetime.now().replace(minute=0, second=0, microsecond=0)
desde = hasta - timedelta(hours=1)
params = {"region": 13, "publicado_desde": desde.isoformat(), "publicado_hasta": hasta.isoformat(), "tamano_pagina": 50, "numero_pagina": 1}
t = time.time()
try:
    r = httpx.get("https://api2.mercadopublico.cl/v2/compra-agil", params=params, headers={"ticket": TICKET}, timeout=60)
except Exception as e:
    sys.exit(mask(f"error: {e}"))
print(f"HTTP {r.status_code} en {time.time()-t:.1f}s  ventana {desde} -> {hasta}")
body = r.json()
p = body.get("payload")
print(mask(json.dumps({k: v for k, v in body.items() if k != "payload"}, ensure_ascii=False)[:500]))
if isinstance(p, dict):
    print("payload keys:", list(p.keys()))
    items = next((v for v in p.values() if isinstance(v, list)), [])
else:
    items = p or []
print("items:", len(items))
if items:
    print(json.dumps(items[0], ensure_ascii=False, indent=1)[:3000])
