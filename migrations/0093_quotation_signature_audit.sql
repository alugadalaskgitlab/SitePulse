ALTER TABLE quotations ADD COLUMN IF NOT EXISTS signed_by_name text;
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS signed_at timestamp;
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS approved_signed boolean;
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS approved_marked_draft boolean;
