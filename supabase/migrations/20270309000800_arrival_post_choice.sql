-- "Just arrived in Dubai" on Gram is asked, not assumed (the review: it was posted to everyone without asking). Moving
-- in, a new player chooses (src/components/onboarding/OnboardingFlow.tsx, on by default: it's how players find and
-- welcome newcomers); turned off, the profile carries citizen.arrivalPost = false and nothing is posted.

create or replace function public.feed_on_arrival() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.citizen ->> 'arrivalPost', 'true') <> 'false' then
    perform feed_post(new.id, 'arrived', '{}'::jsonb, null, 'arrived:' || new.id);
  end if;
  return new;
end $$;
