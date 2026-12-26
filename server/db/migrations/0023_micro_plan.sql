-- A size for the smallest companies: up to 5 people. Like every new size it has no price until
-- the platform owner sets one.
insert into public.plans (id, name, summary, max_people, storage_gb, sort)
values ('micro', 'Micro', 'For a very small team.', 5, 1, 0)
on conflict (id) do nothing;
