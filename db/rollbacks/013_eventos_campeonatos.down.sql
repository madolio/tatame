-- Reversão da migração 013 (eventos e campeonatos).
DROP TABLE IF EXISTS event_results;
DROP TABLE IF EXISTS event_registrations;
DROP TABLE IF EXISTS event_categories;
DROP TABLE IF EXISTS events;
