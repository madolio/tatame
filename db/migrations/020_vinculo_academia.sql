CREATE TABLE invite_acceptance_guard (
  ok INTEGER NOT NULL CHECK (ok = 1)
);

CREATE TRIGGER portal_links_same_academy BEFORE INSERT ON portal_links
WHEN NOT EXISTS (
  SELECT 1 FROM portal_accounts a JOIN students s ON s.academy_id = a.academy_id
  WHERE a.id = NEW.account_id AND s.id = NEW.student_id
)
BEGIN
  SELECT RAISE(ABORT, 'PORTAL_ACADEMY_MISMATCH');
END;

CREATE TRIGGER portal_accounts_keep_link_academy BEFORE UPDATE OF academy_id ON portal_accounts
WHEN NEW.academy_id <> OLD.academy_id AND EXISTS (
  SELECT 1 FROM portal_links WHERE account_id = OLD.id
)
BEGIN
  SELECT RAISE(ABORT, 'PORTAL_ACADEMY_MISMATCH');
END;

CREATE TRIGGER students_keep_link_academy BEFORE UPDATE OF academy_id ON students
WHEN NEW.academy_id <> OLD.academy_id AND EXISTS (
  SELECT 1 FROM portal_links WHERE student_id = OLD.id
)
BEGIN
  SELECT RAISE(ABORT, 'PORTAL_ACADEMY_MISMATCH');
END;
