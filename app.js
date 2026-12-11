import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const sb = createClient("https://vjkwxwqczgjxblsepmla.supabase.co", "sb_publishable_7SH0-fjCkrUgUqiNbtFxwA_4c2aRMNX");

const COMUNAS = ["Alhué", "Buin", "Calera de Tango", "Cerrillos", "Cerro Navia", "Colina", "Conchalí", "Curacaví", "El Bosque",
  "El Monte", "Estación Central", "Huechuraba", "Independencia", "Isla de Maipo", "La Cisterna", "La Florida", "La Granja",
  "La Pintana", "La Reina", "Lampa", "Las Condes", "Lo Barnechea", "Lo Espejo", "Lo Prado", "Macul", "Maipú", "María Pinto",
  "Melipilla", "Ñuñoa", "Padre Hurtado", "Paine", "Pedro Aguirre Cerda", "Peñaflor", "Peñalolén", "Pirque", "Providencia",
  "Pudahuel", "Puente Alto", "Quilicura", "Quinta Normal", "Recoleta", "Renca", "San Bernardo", "San Joaquín", "San José de Maipo",
  "San Miguel", "San Pedro", "San Ramón", "Santiago", "Talagante", "Tiltil", "Vitacura"];
const ESTADOS = { publicada: "Abierta", cerrada: "Cerrada", desierta: "Desierta", cancelada: "Cancelada", proveedor_seleccionado: "Adjudicada" };
const CURIOSAS = /fiesta|show|juguete|inflable|navidad|payaso|torta|cotill|disfraz|fuegos|animaci|regalo|banquete|coctel|cóctel|globo|chocolate|helado|karaoke|dj|mariachi|viaje|paseo/i;

const $ = (id) => document.getElementById(id);
const clp = (n) => n == null ? "—" : "$" + Math.round(n).toLocaleString("es-CL");
const num = (n) => (n ?? 0).toLocaleString("es-CL");
const slug = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fecha = (f) => f ? new Date(f.replace(" ", "T")).toLocaleString("es-CL", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
const SEMANA = (() => { const d = new Date(); d.setDate(d.getDate() - 6); return d.toLocaleDateString("sv-SE"); })();
const muniSemana = () => sb.from("compras").select("*").eq("tipo_institucion", "municipalidad").gte("fecha_publicacion", SEMANA);

const cache = new Map();
const norm = (s) => (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, "");
const CAIDAS = ["cancelada", "desierta"];
function agrupar(xs, k) { const m = new Map(); xs.forEach((x) => { const key = k(x); m.has(key) ? m.get(key).push(x) : m.set(key, [x]); }); return m; }
// Una compra cancelada o desierta que se republicó (mismo nombre normalizado y presupuesto) cuenta una sola vez
function sinRepublicadas(rows) {
  const out = [];
  for (const g of agrupar(rows, (c) => norm(c.nombre) + "|" + c.presupuesto_clp).values()) {
    if (g.length < 2 || !g.some((c) => CAIDAS.includes(c.estado))) { out.push(...g); continue; }
    const vivas = g.filter((c) => !CAIDAS.includes(c.estado));
    const elegidas = vivas.length ? vivas : [g.sort((x, y) => (y.fecha_publicacion ?? "").localeCompare(x.fecha_publicacion ?? ""))[0]];
    elegidas.forEach((c) => out.push({ ...c, republicada: g.length - elegidas.length }));
  }
  return out;
}
const TOPE = 6000000;
function calcularPatrones(rows) {
  const out = [];
  for (const [dia, cs] of agrupar(rows, (c) => (c.fecha_publicacion ?? "").slice(0, 10))) {
    for (const [monto, g] of agrupar(cs.filter((c) => c.presupuesto_clp), (c) => c.presupuesto_clp)) {
      if (g.length >= 4) out.push({ dia, compras: g, titulo: `${clp(monto)} repetido ${g.length} veces el mismo día`,
        explicacion: "Compras parecidas para distintas unidades (colegios, CESFAM) o un presupuesto estándar. Un monto redondo por sí solo no dice nada." });
    }
    const tope = cs.filter((c) => c.presupuesto_clp >= TOPE);
    if (tope.length >= 2) out.push({ dia, compras: tope, titulo: `${tope.length} compras cerca del tope de Compra Ágil el mismo día`,
      explicacion: "Necesidades distintas que justo cuestan cerca del límite, o un mismo evento con varios proveedores (escenario, baños, seguridad)." });
  }
  rows.filter((c) => c.estado === "proveedor_seleccionado" && c.monto_adjudicado_clp > c.presupuesto_clp).forEach((c) =>
    out.push({ dia: (c.fecha_publicacion ?? "").slice(0, 10), compras: [c], titulo: `Adjudicado ${clp(c.monto_adjudicado_clp)}, sobre un presupuesto de ${clp(c.presupuesto_clp)}`,
      explicacion: "El presupuesto suele informarse neto y lo cotizado incluye IVA y despacho." }));
  return out.sort((x, y) => y.compras.length - x.compras.length).slice(0, 8);
}
const mini = (c) => `<button class="mini" type="button" data-abrir="${esc(c.codigo)}">
    <span class="mini-n">${esc(c.nombre)}</span>
    <span class="mini-f"><b>${clp(c.presupuesto_clp)}</b><span class="estado ${esc(c.estado)}">${ESTADOS[c.estado] ?? esc(c.estado)}</span></span>
    <span class="mini-c">${esc(c.codigo)}${c.republicada ? ` · republicada (${c.republicada} anterior${c.republicada > 1 ? "es" : ""} sin contar)` : ""}</span></button>`;
function pintarPatrones(rows) {
  const pats = calcularPatrones(rows);
  $("comuna-patrones").innerHTML = pats.length ? pats.map((p) => `<article class="patron">
      <p class="patron-t">${p.titulo}</p>
      <p class="patron-m">${new Date(p.dia + "T12:00").toLocaleDateString("es-CL", { weekday: "long", day: "numeric", month: "short" })}</p>
      <div class="pila">${p.compras.slice(0, 5).map(mini).join("")}${p.compras.length > 5 ? `<p class="pila-mas">y ${p.compras.length - 5} más</p>` : ""}</div>
      <p class="patron-e"><b>Por qué podría ser normal:</b> ${p.explicacion}</p>
      <p class="patron-n">Patrón para revisar, no una acusación.</p></article>`).join("")
    : `<p class="vacio">Sin patrones a revisar en lo cargado esta semana.</p>`;
}

const solicitudes = new Map();
function investigacion(c) {
  const adj = c.estado === "proveedor_seleccionado";
  if (c.productos) return adj
    ? `<p class="resultado">Detalle listo${c.proveedor_nombre ? "" : " · sin proveedor informado"}</p>`
    : `<p class="resultado">Aún sin proveedor seleccionado · ${c.total_ofertas ?? 0} ofertas</p>`;
  const st = solicitudes.get(c.codigo);
  if (st === "pendiente") return `<button class="investigar${adj ? "" : " sec"}" type="button" disabled>En cola · llega sola en segundos</button>`;
  if (st === "error") return `<p class="resultado">No pudimos traer el detalle. Intenta más tarde.</p>`;
  return `<button class="investigar${adj ? "" : " sec"}" type="button" data-investigar="${esc(c.codigo)}">${adj ? "Investigar esta compra" : "Ver detalle"}</button>`;
}

function boleta(c, { grande = false, nueva = false } = {}) {
  return `<article class="boleta${grande ? " grande" : ""}${nueva ? " nueva" : ""}" data-codigo="${esc(c.codigo)}"><div class="papel">
    <div class="top"><span>${esc(c.comuna ?? "RM")}</span><span class="estado ${esc(c.estado)}">${ESTADOS[c.estado] ?? esc(c.estado)}</span></div>
    <p class="nombre">${esc(c.nombre)}</p>
    <div class="monto">${clp(c.presupuesto_clp)}</div>
    <div class="monto-l">presupuesto</div>
    <hr>
    <dl>
      ${c.estado === "proveedor_seleccionado" && c.monto_adjudicado_clp ? `<dt>Adjudicado</dt><dd>${clp(c.monto_adjudicado_clp)}</dd>` : ""}
      <dt>Ofertas</dt><dd>${c.total_ofertas ?? "—"}${c.ofertas_provisionales && ["publicada", "cerrada"].includes(c.estado) ? " (provisional)" : ""}</dd>
      <dt>Publicada</dt><dd>${fecha(c.fecha_publicacion)}</dd>
      <dt>Comprador</dt><dd>${esc(c.institucion_nombre)}</dd>
      ${c.proveedor_nombre ? `<dt>Proveedor</dt><dd>${esc(c.proveedor_nombre)}</dd>` : ""}
    </dl>
    ${c.productos?.length ? `<hr><ul class="productos">${c.productos.slice(0, 4).map((p) => `<li><span>${esc(p.nombre)}</span><span>${p.cantidad ?? ""} ${esc(p.unidad ?? "")}</span></li>`).join("")}</ul>` : ""}
    ${investigacion(c)}
    <div class="codigo"><span>${esc(c.codigo)}</span><button class="copiar" type="button" data-copiar="${esc(c.codigo)}" title="Búscalo en mercadopublico.cl">copiar código</button></div>
  </div></article>`;
}
const esqueletos = (n) => `<div class="cargando"><img src="/don-recibo.svg" alt="" width="72" height="78"><p>Don Recibo está revisando las compras…</p></div>` + Array.from({ length: n }, () => `<div class="boleta esqueleto"><div class="papel"></div></div>`).join("");

document.addEventListener("click", async (e) => {
  const ab = e.target.closest("[data-abrir]");
  if (ab && cache.has(ab.dataset.abrir)) {
    $("modal-body").innerHTML = boleta(cache.get(ab.dataset.abrir), { grande: true });
    $("modal").showModal();
    return;
  }
  const inv = e.target.closest("[data-investigar]");
  if (inv) {
    inv.disabled = true;
    inv.textContent = "Pidiendo detalle…";
    const card = inv.closest("#feed .boleta");
    if (card) { $("fijas").prepend(card); card.classList.add("nueva"); $("fijas").scrollIntoView({ behavior: "smooth", block: "nearest" }); }
    const { error } = await sb.from("solicitudes_detalle").insert({ codigo: inv.dataset.investigar });
    if (!error || error.code === "23505") solicitudes.set(inv.dataset.investigar, solicitudes.get(inv.dataset.investigar) ?? "pendiente");
    inv.textContent = !error ? "En cola · llega sola en segundos" : error.code === "23505" ? "Ya pedida · llega sola" : "Hay muchas solicitudes, intenta en un rato";
    if (error && error.code !== "23505") inv.disabled = false;
    return;
  }
  const b = e.target.closest("[data-copiar]");
  if (!b) return;
  await navigator.clipboard.writeText(b.dataset.copiar);
  b.textContent = "¡copiado! búscalo en mercadopublico.cl";
  setTimeout(() => (b.textContent = "copiar código"), 2500);
});

// ---------- Contador ----------
async function cargarTotales() {
  const { data } = await sb.from("totales_rm").select("*").single();
  if (!data || !data.n_compras) {
    $("contador-texto").textContent = "Cargando compras desde Mercado Público…";
    return;
  }
  const { data: d } = await sb.from("compras").select("fecha_publicacion").eq("tipo_institucion", "municipalidad").gte("fecha_publicacion", SEMANA).order("fecha_publicacion").limit(1);
  const desde = d?.[0]?.fecha_publicacion;
  const completo = desde && new Date(desde.replace(" ", "T")) < new Date(SEMANA + "T03:00");
  const rango = completo ? "últimos 7 días" : `desde el ${new Date(desde.replace(" ", "T")).toLocaleString("es-CL", { weekday: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })} (cargando hacia atrás)`;
  $("contador-texto").innerHTML = `<b>${num(data.n_compras)}</b> compras · <b>${clp(data.presupuesto_total)}</b> en presupuesto · <b>${num(data.n_adjudicadas)}</b> adjudicadas <span class="rango">— municipalidades RM, ${rango}</span>`;
  if (data.ultima_carga) $("ultima").textContent = new Date(data.ultima_carga).toLocaleString("es-CL");
}

// ---------- Compra de la semana ----------
async function cargarDestacada() {
  const { data } = await muniSemana().order("presupuesto_clp", { ascending: false, nullsFirst: false }).limit(300);
  if (!data?.length) { $("destacada").innerHTML = `<div class="boleta grande esqueleto"><div class="papel"></div></div>`; return; }
  const vivas = data.filter((x) => !["desierta", "cancelada"].includes(x.estado));
  const c = vivas.find((x) => CURIOSAS.test(x.nombre)) ?? vivas[0] ?? data[0];
  $("destacada").innerHTML = boleta(c, { grande: true });
}

// ---------- Feed ----------
async function cargarFeed() {
  const { data } = await sb.from("compras").select("*").eq("tipo_institucion", "municipalidad").order("cargada_en", { ascending: false }).order("fecha_publicacion", { ascending: false }).limit(12);
  $("feed").innerHTML = data?.length ? data.map((c) => boleta(c)).join("") : esqueletos(6);
}

// ---------- Comuna ----------
let resumen = [], dueloTocado = false;
async function cargarResumen() {
  const { data } = await sb.from("ranking_comunas").select("*");
  resumen = data ?? [];
  if (!dueloTocado && resumen.length >= 2) {
    const [x, y] = [...resumen].sort((p, q) => q.n_compras - p.n_compras);
    $("duelo-a").value = x.comuna; $("duelo-b").value = y.comuna;
  }
  pintarDuelo();
  pintarRanking();
}

async function abrirComuna(nombre, push = true) {
  if (!nombre) { $("vista-comuna").hidden = true; return; }
  $("comuna").value = nombre;
  $("vista-comuna").hidden = false;
  $("comuna-titulo").textContent = nombre;
  $("comuna-top").innerHTML = esqueletos(4);
  $("comuna-stats").innerHTML = "";
  document.title = `${nombre} · ¿Qué compró tu muni? · Comuna Licita`;
  if (push) history.pushState({}, "", `/comuna/${slug(nombre)}`);
  $("comuna-patrones").innerHTML = "";
  const [{ data: r }, { data: top }, { data: todas }] = await Promise.all([
    sb.from("resumen_comuna").select("*").eq("comuna", nombre).maybeSingle(),
    sb.from("top_compras_comuna").select("*").eq("comuna", nombre).order("rn"),
    muniSemana().eq("comuna", nombre).limit(2000),
  ]);
  (todas ?? []).forEach((c) => cache.set(c.codigo, c));
  const unicas = sinRepublicadas(todas ?? []);
  pintarPatrones(unicas);
  $("comuna-stats").innerHTML = r ? `
    <div><b>${num(r.n_compras)}</b><span>compras</span></div>
    <div><b>${clp(r.presupuesto_total)}</b><span>en presupuesto</span></div>
    <div><b>${num(r.n_adjudicadas)}</b><span>adjudicadas</span></div>` : `<div><span>Aún no hay compras cargadas de ${esc(nombre)} esta semana. Puede ser un hueco de carga: vuelve en un rato.</span></div>`;
  $("comuna-top").innerHTML = top?.length ? top.map((c) => boleta(c)).join("") : "";
  $("vista-comuna").scrollIntoView({ behavior: "smooth", block: "start" });
}

// ---------- Duelo y ranking ----------
function pintarDuelo() {
  const a = $("duelo-a").value, b = $("duelo-b").value;
  $("duelo-a-t").textContent = a; $("duelo-b-t").textContent = b;
  const R = (n) => resumen.find((x) => x.comuna === n) ?? { comuna: n, n_compras: 0, presupuesto_total: 0, n_adjudicadas: 0, n_desiertas_canceladas: 0, mayor_presupuesto: null };
  const ra = R(a), rb = R(b);
  const pct = (x, t) => t ? Math.round((100 * x) / t) + "%" : "—";
  const filas = [
    ["Compras", (r) => r.n_compras, num],
    ["Presupuesto total", (r) => r.presupuesto_total, clp],
    ["Compra más grande", (r) => r.mayor_presupuesto ?? 0, clp],
    ["% adjudicadas", (r) => r.n_compras ? r.n_adjudicadas / r.n_compras : 0, (_, r) => pct(r.n_adjudicadas, r.n_compras)],
    ["% desiertas o canceladas", (r) => r.n_compras ? r.n_desiertas_canceladas / r.n_compras : 0, (_, r) => pct(r.n_desiertas_canceladas, r.n_compras)],
  ];
  const lado = (r, otro) => `<article class="boleta"><div class="papel"><div class="top"><span>Duelo</span><span>semana</span></div>
    <p class="nombre">${esc(r.comuna)}</p><hr><dl>${filas.map(([l, v, f]) => `<dt>${l}</dt><dd class="${v(r) > v(otro) ? "gana" : ""}"><b>${f(v(r), r)}</b></dd>`).join("")}</dl></div></article>`;
  $("duelo-grid").innerHTML = lado(ra, rb) + lado(rb, ra);
}

function pintarRanking() {
  const top = [...resumen].sort((x, y) => y.n_compras - x.n_compras).slice(0, 15);
  const max = top[0]?.n_compras || 1;
  $("ranking").innerHTML = top.length ? top.map((r, i) => `<li><span class="n">${i + 1}</span><button type="button" data-comuna="${esc(r.comuna)}">${esc(r.comuna)}</button>
    <span>${num(r.n_compras)} · ${clp(r.presupuesto_total)}</span><span class="barra" style="width:${(100 * r.n_compras) / max}%"></span></li>`).join("")
    : `<li class="vacio">Don Recibo está revisando las compras…</li>`;
}
$("ranking").addEventListener("click", (e) => { const b = e.target.closest("[data-comuna]"); if (b) abrirComuna(b.dataset.comuna); });

// ---------- Init ----------
const opts = COMUNAS.map((c) => `<option>${c}</option>`).join("");
$("comuna").insertAdjacentHTML("beforeend", opts);
$("duelo-a").innerHTML = opts; $("duelo-b").innerHTML = opts;
$("duelo-a").value = "Maipú"; $("duelo-b").value = "Las Condes";
$("duelo-a").onchange = $("duelo-b").onchange = () => { dueloTocado = true; pintarDuelo(); };
$("comuna").onchange = (e) => abrirComuna(e.target.value);
$("compartir").onclick = async () => { await navigator.clipboard.writeText(location.href); $("compartir").textContent = "¡Link copiado!"; setTimeout(() => ($("compartir").textContent = "Copiar link"), 2000); };
$("feed").innerHTML = esqueletos(6);
$("destacada").innerHTML = `<div class="boleta grande esqueleto"><div class="papel"></div></div>`;

const desdeUrl = () => {
  const m = location.pathname.match(/^\/comuna\/([^/]+)/);
  const c = m && COMUNAS.find((x) => slug(x) === m[1]);
  abrirComuna(c || "", false);
};
window.addEventListener("popstate", desdeUrl);

// ---------- Búsqueda ----------
let tb;
async function buscar() {
  const q = $("q").value.trim(), est = $("f-estado").value, pr = $("f-presupuesto").value;
  if (!q && !est && !pr) { $("resultados").innerHTML = ""; $("res-info").textContent = ""; return; }
  let query = sb.from("compras").select("*", { count: "exact" }).eq("tipo_institucion", "municipalidad").gte("fecha_publicacion", SEMANA);
  if (q) query = query.ilike("nombre", `%${q.replace(/[%_,()]/g, " ")}%`);
  if (est) query = query.eq("estado", est);
  if (pr) { const [lo, hi] = pr.split("-").map(Number); query = query.gte("presupuesto_clp", lo); if (hi) query = query.lt("presupuesto_clp", hi); }
  $("res-info").textContent = "Buscando…";
  const { data, count } = await query.order("presupuesto_clp", { ascending: false, nullsFirst: false }).limit(24);
  $("res-info").textContent = count ? `${num(count)} compras${count > 24 ? " · mostrando las 24 con mayor presupuesto" : ""}` : "Nada por aquí. Prueba otra palabra.";
  $("resultados").innerHTML = (data ?? []).map((c) => boleta(c)).join("");
}
$("q").oninput = () => { clearTimeout(tb); tb = setTimeout(buscar, 350); };
$("f-estado").onchange = $("f-presupuesto").onchange = buscar;
document.querySelectorAll("[data-q]").forEach((b) => (b.onclick = () => { $("q").value = b.dataset.q; buscar(); }));

const { data: sol } = await sb.from("solicitudes_detalle").select("codigo,estado");
(sol ?? []).forEach((s) => solicitudes.set(s.codigo, s.estado));
cargarTotales(); cargarDestacada(); cargarFeed(); cargarResumen(); desdeUrl();

// ---------- Realtime ----------
let t;
const refrescar = () => { clearTimeout(t); t = setTimeout(() => { cargarTotales(); cargarResumen(); cargarDestacada(); }, 1500); };
sb.channel("compras").on("postgres_changes", { event: "INSERT", schema: "public", table: "compras", filter: "tipo_institucion=eq.municipalidad" }, ({ new: c }) => {
  $("feed").querySelectorAll(".esqueleto, .cargando").forEach((x) => x.remove());
  $("feed").insertAdjacentHTML("afterbegin", boleta(c, { nueva: true }));
  [...$("feed").children].slice(12).forEach((x) => x.remove());
  refrescar();
}).on("postgres_changes", { event: "UPDATE", schema: "public", table: "compras" }, ({ new: c }) => {
  document.querySelectorAll(`.boleta[data-codigo="${CSS.escape(c.codigo)}"]`).forEach((el) => {
    el.outerHTML = boleta(c, { grande: el.classList.contains("grande"), nueva: true });
  });
  refrescar();
}).on("postgres_changes", { event: "*", schema: "public", table: "solicitudes_detalle" }, ({ new: s }) => {
  if (!s?.codigo) return;
  solicitudes.set(s.codigo, s.estado);
  if (s.estado === "error") document.querySelectorAll(`.boleta[data-codigo="${CSS.escape(s.codigo)}"] .investigar`).forEach((b) => (b.outerHTML = `<p class="resultado">No pudimos traer el detalle. Intenta más tarde.</p>`));
}).subscribe();
