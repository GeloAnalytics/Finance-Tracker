-- Up Migration
-- For a monthly item that ends, such as an installment: the payments still to
-- make, this one included. NULL means it has no end.
ALTER TABLE bills_and_items ADD COLUMN IF NOT EXISTS repeat_left SMALLINT CHECK (repeat_left > 0);

-- Down Migration
ALTER TABLE bills_and_items DROP COLUMN IF EXISTS repeat_left;
