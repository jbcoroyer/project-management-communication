-- Préférence utilisateur : digest e-mail matinal (08:00 Europe/Paris).
alter table public.profiles
  add column if not exists daily_digest_enabled boolean not null default true;

comment on column public.profiles.daily_digest_enabled is
  'Si true, l’utilisateur reçoit le digest matinal des tâches assignées (cron Vercel).';
