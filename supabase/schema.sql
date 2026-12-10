-- Comuna Licita · esquema completo (pegar en Supabase > SQL Editor y ejecutar una vez)

-- ============ TABLAS ============
create table if not exists compras (
  codigo                 text primary key,
  nombre                 text not null,
  estado                 text not null,            -- publicada | cerrada | desierta | cancelada | proveedor_seleccionado
  institucion_rut        text,
  institucion_nombre     text,
  tipo_institucion       text not null default 'otro' check (tipo_institucion in ('municipalidad','corporacion','otro')),
  comuna                 text,
  presupuesto_clp        bigint,                   -- monto_disponible_clp: PRESUPUESTO, no lo pagado
  monto_adjudicado_clp   bigint,                   -- monto_total del proveedor seleccionado (detalle). Cotizado, no pagado
  total_ofertas          int,
  ofertas_provisionales  boolean not null default true,
  proveedor_nombre       text,                     -- solo si viene del detalle
  motivo_seleccion       text,                     -- solo viene en el listado
  cierre_segundo_llamado timestamp,
  productos              jsonb,                    -- nombres/cantidades de productos (detalle), sin datos personales
  fecha_publicacion      timestamp,                -- hora local de Santiago (sin zona)
  cargada_en             timestamptz not null default now()
);
create index if not exists compras_comuna_fecha on compras (comuna, fecha_publicacion desc);
create index if not exists compras_fecha on compras (fecha_publicacion desc);
create index if not exists compras_cargada on compras (cargada_en desc);

create table if not exists compras_raw (
  codigo   text primary key,
  json     jsonb not null,
  detalle  jsonb,
  cargada_en timestamptz not null default now()
);

create table if not exists municipios (
  institucion_rut  text primary key,
  comuna           text not null,
  nombre_original  text
);

create table if not exists solicitudes_detalle (
  id        bigint generated always as identity primary key,
  codigo    text not null unique references compras(codigo),
  estado    text not null default 'pendiente' check (estado in ('pendiente','listo','error')),
  creada_en timestamptz not null default now()
);

-- ============ RLS ============
alter table compras             enable row level security;
alter table compras_raw         enable row level security;   -- sin políticas: solo service_role
alter table municipios          enable row level security;
alter table solicitudes_detalle enable row level security;

drop policy if exists "lectura publica compras" on compras;
create policy "lectura publica compras" on compras for select to anon, authenticated using (true);

drop policy if exists "lectura publica municipios" on municipios;
create policy "lectura publica municipios" on municipios for select to anon, authenticated using (true);

drop policy if exists "lectura publica solicitudes" on solicitudes_detalle;
create policy "lectura publica solicitudes" on solicitudes_detalle for select to anon, authenticated using (true);

-- El público solo puede pedir (estado pendiente) y solo si la cola tiene < 30 pendientes y < 300 en total
drop policy if exists "publico pide detalle" on solicitudes_detalle;
create policy "publico pide detalle" on solicitudes_detalle for insert to anon, authenticated
  with check (
    estado = 'pendiente'
    and (select count(*) from solicitudes_detalle s where s.estado = 'pendiente') < 30
    and (select count(*) from solicitudes_detalle) < 300
  );

grant select on compras, municipios, solicitudes_detalle to anon, authenticated;
grant insert (codigo) on solicitudes_detalle to anon, authenticated;

-- ============ VISTAS (solo municipalidades, últimos 7 días, hora de Santiago) ============
create or replace view compras_semana with (security_invoker = true) as
  select * from compras
  where fecha_publicacion >= (now() at time zone 'America/Santiago')::date - 6;

create or replace view resumen_comuna with (security_invoker = true) as
  select comuna,
         count(*)                                                         as n_compras,
         coalesce(sum(presupuesto_clp),0)                                 as presupuesto_total,
         count(*) filter (where estado = 'proveedor_seleccionado')        as n_adjudicadas,
         coalesce(sum(monto_adjudicado_clp) filter (where estado = 'proveedor_seleccionado'),0) as adjudicado_total,
         count(*) filter (where estado in ('desierta','cancelada'))       as n_desiertas_canceladas,
         max(presupuesto_clp)                                             as mayor_presupuesto,
         max(fecha_publicacion)                                           as ultima_publicacion
  from compras_semana
  where tipo_institucion = 'municipalidad' and comuna is not null
  group by comuna;

create or replace view top_compras_comuna with (security_invoker = true) as
  select * from (
    select c.*, row_number() over (partition by comuna order by presupuesto_clp desc nulls last) as rn
    from compras_semana c
    where tipo_institucion = 'municipalidad' and comuna is not null
  ) t where rn <= 10;

create or replace view ranking_comunas with (security_invoker = true) as
  select r.*,
         rank() over (order by n_compras desc)         as rank_compras,
         rank() over (order by presupuesto_total desc) as rank_presupuesto
  from resumen_comuna r;

-- Patrones a revisar (NO acusaciones). Cada fila trae su posible explicación normal.
create or replace view patrones_revisar with (security_invoker = true) as
  -- 1) mismo presupuesto repetido el mismo día (>= 4 veces)
  select comuna, 'presupuesto_repetido' as patron,
         fecha_publicacion::date as dia, presupuesto_clp as monto, count(*) as veces,
         array_agg(codigo order by codigo) as codigos,
         'Mismo presupuesto ' || count(*) || ' veces el mismo día' as detalle,
         'Puede ser normal: compras parecidas para distintas unidades (colegios, CESFAM) o un presupuesto estándar.' as posible_explicacion
  from compras_semana
  where tipo_institucion = 'municipalidad' and comuna is not null and presupuesto_clp is not null
  group by comuna, fecha_publicacion::date, presupuesto_clp
  having count(*) >= 4
  union all
  -- 2) presupuestos cerca del tope (>= $6.000.000) repetidos el mismo día
  select comuna, 'cerca_del_tope', fecha_publicacion::date, max(presupuesto_clp), count(*),
         array_agg(codigo order by codigo),
         count(*) || ' compras cerca del tope de Compra Ágil el mismo día',
         'Puede ser normal: necesidades distintas que justo cuestan cerca del límite.'
  from compras_semana
  where tipo_institucion = 'municipalidad' and comuna is not null and presupuesto_clp >= 6000000
  group by comuna, fecha_publicacion::date
  having count(*) >= 2
  union all
  -- 3) adjudicado mayor que el presupuesto (solo con detalle y proveedor seleccionado)
  select comuna, 'adjudicado_sobre_presupuesto', fecha_publicacion::date, monto_adjudicado_clp, 1,
         array[codigo],
         'Adjudicado $' || monto_adjudicado_clp || ' sobre presupuesto $' || presupuesto_clp,
         'Puede ser normal: el presupuesto suele ser neto y lo cotizado incluye IVA y despacho.'
  from compras_semana
  where tipo_institucion = 'municipalidad' and comuna is not null and estado = 'proveedor_seleccionado'
    and monto_adjudicado_clp > presupuesto_clp;

-- Totales de la RM (contador del hero)
create or replace view totales_rm with (security_invoker = true) as
  select count(*) as n_compras,
         coalesce(sum(presupuesto_clp),0) as presupuesto_total,
         count(*) filter (where estado = 'proveedor_seleccionado') as n_adjudicadas,
         max(cargada_en) as ultima_carga
  from compras_semana where tipo_institucion = 'municipalidad';

grant select on compras_semana, resumen_comuna, top_compras_comuna, ranking_comunas, patrones_revisar, totales_rm to anon, authenticated;

-- ============ REALTIME ============
alter publication supabase_realtime add table compras;
alter publication supabase_realtime add table solicitudes_detalle;
