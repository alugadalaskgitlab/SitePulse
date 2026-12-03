CREATE TABLE IF NOT EXISTS plant_local_sales (
  id serial PRIMARY KEY,
  sale_no text NOT NULL UNIQUE,
  date date NOT NULL,
  time text NOT NULL,
  buyer_name text NOT NULL,
  buyer_phone text,
  place_work text,
  buyer_gstin text,
  truck_number text NOT NULL,
  driver_name text,
  mix_template_id integer NOT NULL REFERENCES mix_templates(id),
  mix_name text NOT NULL,
  bitumen_percent numeric(8,4) NOT NULL,
  load_weight numeric(20,6) NOT NULL,
  bitumen_tank_number integer NOT NULL,
  ldo_tank_number integer NOT NULL,
  rate_per_mt numeric(20,2) NOT NULL,
  amount numeric(20,2) NOT NULL,
  gst_bill boolean NOT NULL DEFAULT false,
  gst_percent numeric(8,4),
  gst_amount numeric(20,2) NOT NULL DEFAULT 0,
  total_amount numeric(20,2) NOT NULL,
  remarks text,
  dispatch_id integer REFERENCES truck_dispatches(id),
  created_by_user_id integer,
  created_by_name text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_by_user_id integer,
  updated_by_name text,
  updated_at timestamp,
  is_cancelled boolean NOT NULL DEFAULT false,
  cancelled_by_user_id integer,
  cancelled_by_name text,
  cancelled_at timestamp,
  cancellation_reason text
);
CREATE INDEX IF NOT EXISTS plant_local_sales_date_idx ON plant_local_sales (date, id);
CREATE UNIQUE INDEX IF NOT EXISTS plant_local_sales_dispatch_uq ON plant_local_sales (dispatch_id);
CREATE INDEX IF NOT EXISTS plant_local_sales_buyer_idx ON plant_local_sales (buyer_name);

CREATE TABLE IF NOT EXISTS plant_local_sale_payments (
  id serial PRIMARY KEY,
  sale_id integer NOT NULL REFERENCES plant_local_sales(id),
  date date NOT NULL,
  amount numeric(20,2) NOT NULL,
  mode text NOT NULL,
  received_by text NOT NULL,
  reference_no text,
  photo_url text,
  entered_by_user_id integer,
  entered_by_name text NOT NULL,
  entered_at timestamp NOT NULL DEFAULT now(),
  is_cancelled boolean NOT NULL DEFAULT false,
  cancelled_by_user_id integer,
  cancelled_by_name text,
  cancelled_at timestamp,
  cancellation_reason text
);
CREATE INDEX IF NOT EXISTS plant_local_sale_payments_sale_idx ON plant_local_sale_payments (sale_id, date, id);

CREATE TABLE IF NOT EXISTS plant_money_held_movements (
  id serial PRIMARY KEY,
  movement_type text NOT NULL,
  holder text NOT NULL,
  date date NOT NULL,
  amount numeric(20,2) NOT NULL,
  purpose text,
  site_id integer REFERENCES sites(id) ON DELETE SET NULL,
  site_name text,
  mode text,
  handed_to text,
  status text NOT NULL DEFAULT 'posted',
  bill_photo_url text,
  entered_by_user_id integer,
  entered_by_name text NOT NULL,
  entered_at timestamp NOT NULL DEFAULT now(),
  received_by_user_id integer,
  received_by_name text,
  received_at timestamp,
  is_cancelled boolean NOT NULL DEFAULT false,
  cancelled_by_user_id integer,
  cancelled_by_name text,
  cancelled_at timestamp,
  cancellation_reason text
);
CREATE INDEX IF NOT EXISTS plant_money_held_movements_holder_date_idx ON plant_money_held_movements (holder, date, id);
CREATE INDEX IF NOT EXISTS plant_money_held_movements_status_idx ON plant_money_held_movements (status, is_cancelled);

CREATE TABLE IF NOT EXISTS plant_local_sale_borrowings (
  id serial PRIMARY KEY,
  sale_id integer NOT NULL REFERENCES plant_local_sales(id),
  dispatch_id integer NOT NULL REFERENCES truck_dispatches(id),
  party_id integer NOT NULL REFERENCES parties(id),
  material_id integer NOT NULL REFERENCES plant_materials(id),
  quantity numeric(20,6) NOT NULL,
  uom text NOT NULL,
  tank_number integer,
  status text NOT NULL DEFAULT 'pending',
  borrowed_by_user_id integer,
  borrowed_by_name text,
  borrowed_at timestamp NOT NULL DEFAULT now(),
  decision_by_user_id integer,
  decision_by_name text,
  decision_at timestamp,
  decision_note text,
  cancelled_by_user_id integer,
  cancelled_by_name text,
  cancelled_at timestamp,
  cancellation_reason text
);
CREATE UNIQUE INDEX IF NOT EXISTS plant_local_sale_borrowings_sale_material_uq ON plant_local_sale_borrowings (sale_id, material_id);
CREATE INDEX IF NOT EXISTS plant_local_sale_borrowings_party_material_status_idx ON plant_local_sale_borrowings (party_id, material_id, status);

CREATE TABLE IF NOT EXISTS plant_local_sale_borrowing_events (
  id serial PRIMARY KEY,
  borrowing_id integer NOT NULL REFERENCES plant_local_sale_borrowings(id) ON DELETE CASCADE,
  action text NOT NULL,
  actor_user_id integer,
  actor_name text NOT NULL,
  quantity numeric(20,6),
  uom text,
  note text,
  related_receipt_id integer REFERENCES material_receipts(id) ON DELETE SET NULL,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS plant_local_sale_borrowing_events_borrowing_idx ON plant_local_sale_borrowing_events (borrowing_id, created_at);

CREATE TABLE IF NOT EXISTS plant_local_sale_borrowing_replacements (
  id serial PRIMARY KEY,
  borrowing_id integer NOT NULL REFERENCES plant_local_sale_borrowings(id),
  receipt_id integer REFERENCES material_receipts(id) ON DELETE SET NULL,
  quantity numeric(20,6) NOT NULL,
  uom text NOT NULL,
  marked_by_user_id integer,
  marked_by_name text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS plant_local_sale_borrowing_replacements_borrowing_idx ON plant_local_sale_borrowing_replacements (borrowing_id);
CREATE INDEX IF NOT EXISTS plant_local_sale_borrowing_replacements_receipt_idx ON plant_local_sale_borrowing_replacements (receipt_id);
