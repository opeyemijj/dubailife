-- Available to chat is off until a new player turns it on (the retention review, 2026-12-08: don't switch it on
-- without asking). Existing players keep their setting. The switch is on the Online tab (Phone → Online now).
alter table public.profiles alter column chat_off set default true;
