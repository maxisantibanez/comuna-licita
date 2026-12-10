# Comuna Licita · ¿Qué compró tu muni esta semana?

**En vivo:** https://comuna-licita.vercel.app

Cada Compra Ágil de las municipalidades de la Región Metropolitana, mostrada como una boleta: nombre, presupuesto, estado, comprador y fecha. Elige tu comuna, compara dos en el duelo y pide el detalle de cualquier compra con "Investigar esta compra".

## De dónde salen los datos
- API pública de Mercado Público (ChileCompra), **Compra Ágil v2**, región 13.
- Solo Compras Ágiles (compras menores, hasta ~$7 M). **No es el gasto total**: lo grande va por licitaciones, convenio marco o trato directo.
- "Presupuesto" = monto disponible informado por el comprador, no lo pagado. Solo `proveedor_seleccionado` cuenta como adjudicada.
- Los patrones que se muestran son para revisar, no acusaciones.

## Arquitectura
- `scripts/cargar.py`: baja la RM en ventanas de 1 hora (de hoy hacia atrás), normaliza institución → comuna y hace upsert en Supabase.
- `scripts/detalles.py`: atiende la cola `solicitudes_detalle` (1 cada 3 s, tope 300). El público nunca llama a la API.
- **Supabase**: Postgres + RLS (lectura pública, `compras_raw` privada) + Realtime en `compras` y `solicitudes_detalle`. Esquema en `supabase/schema.sql`.
- Frontend estático (`index.html`, `app.js`, `styles.css`) en Vercel con la clave publishable.

## Correrlo
```bash
cp .env.example .env   # MP_TICKET, SUPABASE_URL, SUPABASE_SECRET_KEY
python -m venv .venv && .venv/Scripts/pip install httpx supabase
# ejecutar supabase/schema.sql en el SQL Editor
.venv/Scripts/python scripts/cargar.py 7
cd scripts && ../.venv/Scripts/python detalles.py
```
