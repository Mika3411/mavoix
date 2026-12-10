-- Durée de conservation des échanges entre la personne et l'aidant.
-- Ce que promet la page de confidentialité du site :
--   * messages : gardés en mémoire sur le serveur 24 heures au plus, jamais écrits sur disque ;
--   * appels à l'aidant : effacés automatiquement au bout de 30 jours.

-- 1. Les messages ne sont jamais stockés en base : le serveur les garde seulement en mémoire.
--    Cette table venait de 20260620000000_caregiver_history.sql ; elle n'a jamais existé en production.
drop table if exists public.caregiver_messages;

-- 2. Effacement des appels de plus de 30 jours, chaque nuit à 3 h 17 (heure UTC).
--    Cette tâche existait déjà en production, créée à la main ; elle est désormais dans le code.
--    cron.schedule remplace la tâche si elle existe déjà sous ce nom.
create extension if not exists pg_cron with schema pg_catalog;

select cron.schedule(
  'purge-caregiver-alerts-30-days',
  '17 3 * * *',
  $$delete from public.caregiver_alerts where created_at < now() - interval '30 days'$$
);
