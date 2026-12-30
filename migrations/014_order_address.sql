ALTER TABLE orders ADD COLUMN delivery_address VARCHAR(500) CHECK (trim(delivery_address) <> '');
