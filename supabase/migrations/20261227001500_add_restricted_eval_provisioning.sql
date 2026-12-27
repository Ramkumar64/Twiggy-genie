-- Keep evaluator provisioning server-only without granting direct access to protected tables.
-- These RPCs are callable only by the service_role client and only for disposable evaluator users.

create or replace function public.provision_eval_profile(
  p_user_id uuid,
  p_city text,
  p_diet text,
  p_allergens text[],
  p_budget integer,
  p_delivery_address text,
  p_delivery_lat double precision,
  p_delivery_lng double precision
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
begin
  if p_user_id is null
     or p_city is null
     or p_city not in ('Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune')
     or p_diet is null
     or p_diet not in ('veg', 'jain', 'eggetarian', 'nonveg')
     or p_allergens is null
     or cardinality(p_allergens) > 7
     or exists (
       select 1
       from unnest(p_allergens) a
       where a is null
          or a not in ('dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut')
     )
     or p_budget is null
     or p_budget not between 1 and 100000
     or p_delivery_address is null
     or length(trim(p_delivery_address)) not between 1 and 240
     or p_delivery_lat is null or p_delivery_lat not between -90 and 90
     or p_delivery_lng is null or p_delivery_lng not between -180 and 180
  then
    raise exception 'Invalid evaluator food profile.' using errcode = '22023';
  end if;

  select u.email into v_email
  from auth.users u
  where u.id = p_user_id;

  if v_email is null or v_email not like 'twiggy-eval-%@example.com' then
    raise exception 'Only disposable evaluator users can be provisioned.' using errcode = '42501';
  end if;

  update public.profiles
  set city = p_city,
      diet = p_diet,
      allergens = p_allergens,
      budget = p_budget,
      delivery_address = p_delivery_address,
      delivery_lat = p_delivery_lat,
      delivery_lng = p_delivery_lng
  where id = p_user_id;

  if not found then
    raise exception 'Evaluator profile was not created.' using errcode = 'P0002';
  end if;
end;
$$;

create or replace function public.create_eval_mcp_token(
  p_user_id uuid,
  p_token_hash text,
  p_label text,
  p_expires_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
  v_token_id uuid;
  v_now timestamptz := clock_timestamp();
begin
  if p_user_id is null
     or p_token_hash is null
     or p_token_hash !~ '^[a-f0-9]{64}$'
     or p_label is distinct from 'hackathon-eval'
     or p_expires_at is null
     or p_expires_at <= v_now
     or p_expires_at > v_now + interval '90 days'
  then
    raise exception 'Invalid evaluator MCP token.' using errcode = '22023';
  end if;

  select u.email into v_email
  from auth.users u
  where u.id = p_user_id;

  if v_email is null or v_email not like 'twiggy-eval-%@example.com' then
    raise exception 'Only disposable evaluator users can receive evaluator tokens.' using errcode = '42501';
  end if;

  insert into public.mcp_tokens (user_id, token_hash, label, expires_at)
  values (p_user_id, p_token_hash, p_label, p_expires_at)
  returning id into v_token_id;

  return v_token_id;
end;
$$;

revoke all on function public.provision_eval_profile(uuid, text, text, text[], integer, text, double precision, double precision)
  from public, anon, authenticated;
grant execute on function public.provision_eval_profile(uuid, text, text, text[], integer, text, double precision, double precision)
  to service_role;

revoke all on function public.create_eval_mcp_token(uuid, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.create_eval_mcp_token(uuid, text, text, timestamptz)
  to service_role;
