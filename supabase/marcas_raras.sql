-- Comuna Licita · "Rara" (pegar en Supabase > SQL Editor y ejecutar una vez)
-- visitante_id es un uuid anónimo guardado en el navegador. Funciona como llave secreta:
-- nadie puede leerlo (sin políticas de lectura), así que solo su dueño puede borrar su marca.

create table if not exists marcas_raras (
  codigo       text not null references compras(codigo),
  visitante_id uuid not null,
  creada_en    timestamptz not null default now(),
  primary key (codigo, visitante_id)
);
alter table marcas_raras enable row level security;   -- sin políticas: solo a través de las funciones

-- Conteo público por compra (lo que se lee y se escucha por Realtime)
create table if not exists marcas_conteo (
  codigo text primary key references compras(codigo),
  n      int not null default 0
);
alter table marcas_conteo enable row level security;
drop policy if exists "lectura publica conteo" on marcas_conteo;
create policy "lectura publica conteo" on marcas_conteo for select to anon, authenticated using (true);
grant select on marcas_conteo to anon, authenticated;

create or replace view marcas_por_compra with (security_invoker = true) as
  select codigo, n from marcas_conteo where n > 0;
grant select on marcas_por_compra to anon, authenticated;

-- Marcar: máximo 30 marcas por visitante; una por compra
create or replace function marcar_rara(p_codigo text, p_visitante uuid)
returns int language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  if (select count(*) from marcas_raras where visitante_id = p_visitante) >= 30 then
    raise exception 'tope_marcas' using errcode = 'P0001';
  end if;
  insert into marcas_raras (codigo, visitante_id) values (p_codigo, p_visitante) on conflict do nothing;
  if found then
    insert into marcas_conteo (codigo, n) values (p_codigo, 1)
      on conflict (codigo) do update set n = marcas_conteo.n + 1;
  end if;
  select n into v_n from marcas_conteo where codigo = p_codigo;
  return coalesce(v_n, 0);
end $$;

-- Desmarcar: solo borra la marca de ese visitante
create or replace function desmarcar_rara(p_codigo text, p_visitante uuid)
returns int language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  delete from marcas_raras where codigo = p_codigo and visitante_id = p_visitante;
  if found then
    update marcas_conteo set n = greatest(n - 1, 0) where codigo = p_codigo;
  end if;
  select n into v_n from marcas_conteo where codigo = p_codigo;
  return coalesce(v_n, 0);
end $$;

-- Mis marcas (para pintar el sticker como marcado al recargar)
create or replace function mis_marcas(p_visitante uuid)
returns setof text language sql security definer set search_path = public as $$
  select codigo from marcas_raras where visitante_id = p_visitante;
$$;

revoke all on function marcar_rara(text, uuid), desmarcar_rara(text, uuid), mis_marcas(uuid) from public;
grant execute on function marcar_rara(text, uuid), desmarcar_rara(text, uuid), mis_marcas(uuid) to anon, authenticated;

alter publication supabase_realtime add table marcas_conteo;
