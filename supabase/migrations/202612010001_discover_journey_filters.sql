begin;

alter table public.journeys
  add column regions text[] not null default '{}',
  add column budget_max integer,
  add column daypart text not null default 'other',
  add column vibes text[] not null default '{}',
  add constraint journeys_regions_check check (
    regions <@ array['downtown','uptown','brooklyn','queens','bronx','staten_island']::text[]
  ),
  add constraint journeys_budget_max_check check (budget_max >= 0),
  add constraint journeys_daypart_check check (daypart in ('daytime','evening','other')),
  add constraint journeys_vibes_check check (
    vibes <@ array['history','art','absurd','quiet','food','night','luxury-on-a-budget','solo']::text[]
  );

create index journeys_published_regions on public.journeys using gin (regions) where status = 'published';
create index journeys_published_vibes on public.journeys using gin (vibes) where status = 'published';
create index journeys_published_budget_max on public.journeys (budget_max) where status = 'published';
create index journeys_published_daypart on public.journeys (daypart) where status = 'published';

-- Commit the filter metadata with the existing draft, stops, and generation run.
create or replace function public.save_generated_journey(p_user_id uuid, p_run_id uuid, p_journey jsonb)
returns uuid language plpgsql set search_path = '' as $$
declare v_id uuid;
begin
  perform 1 from public.generation_runs where id=p_run_id and user_id=p_user_id
    and status='failed' and journey_id is null for update;
  if not found then raise exception 'invalid_generation_run'; end if;
  if jsonb_array_length(p_journey->'stops') not between 3 and 5 then raise exception 'invalid_stops'; end if;
  insert into public.journeys(author_id,generation_run_id,title,kicker,hook,premise,when_label,budget_label,area,mode,ending,cover_image,regions,budget_max,daypart,vibes)
  values(p_user_id,p_run_id,p_journey->>'title',p_journey->>'kicker',p_journey->>'hook',p_journey->>'premise',
    p_journey->>'when_label',p_journey->>'budget_label',p_journey->>'area',p_journey->>'mode',p_journey->>'ending',p_journey->'cover_image',
    array(select jsonb_array_elements_text(p_journey->'regions')),
    (p_journey->>'budget_max')::integer,
    coalesce(p_journey->>'daypart', 'other'),
    array(select jsonb_array_elements_text(p_journey->'vibes')))
  returning id into v_id;
  insert into public.journey_stops(journey_id,position,time_label,title,place,body,move,image)
  select v_id, ordinality::integer, stop->>'time_label',stop->>'title',stop->>'place',stop->>'body',stop->>'move',stop->'image'
  from jsonb_array_elements(p_journey->'stops') with ordinality as x(stop,ordinality);
  update public.generation_runs set status='success',error=null,journey_id=v_id where id=p_run_id and user_id=p_user_id;
  return v_id;
end;
$$;

commit;
