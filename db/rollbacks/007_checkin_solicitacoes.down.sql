-- Reversão da 007 (Check-in pelo Portal): apaga as solicitações. Presenças já confirmadas ficam em attendance, como qualquer chamada.
DROP INDEX IF EXISTS checkin_requests_student;
DROP INDEX IF EXISTS checkin_requests_day;
DROP INDEX IF EXISTS checkin_requests_open;
DROP TABLE IF EXISTS checkin_requests;
