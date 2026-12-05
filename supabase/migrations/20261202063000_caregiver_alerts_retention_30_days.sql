-- Efface automatiquement les appels à l'aidant de plus de 30 jours (choix du 2026-12-02).
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
select cron.schedule(
  'purge-caregiver-alerts-30-days',
  '17 3 * * *',
  $$delete from public.caregiver_alerts where created_at < now() - interval '30 days'$$
);
delete from public.caregiver_alerts where created_at < now() - interval '30 days';
