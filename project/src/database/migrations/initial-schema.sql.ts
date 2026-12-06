export const initialSchemaSql = `
-- @@statement
CREATE EXTENSION IF NOT EXISTS btree_gist
-- @@statement
CREATE TYPE user_status AS ENUM ('ACTIVE', 'SUSPENDED', 'DELETED')
-- @@statement
CREATE TYPE approval_status AS ENUM ('DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED')
-- @@statement
CREATE TYPE condition_grade AS ENUM ('EXCELLENT', 'GOOD', 'FAIR', 'DAMAGED')
-- @@statement
CREATE TYPE operational_status AS ENUM ('ACTIVE', 'MAINTENANCE', 'UNAVAILABLE', 'RETIRED')
-- @@statement
CREATE TYPE category_request_status AS ENUM ('PENDING', 'APPROVED', 'REJECTED')
-- @@statement
CREATE TYPE package_type AS ENUM ('CURATED', 'CUSTOM')
-- @@statement
CREATE TYPE cart_status AS ENUM ('ACTIVE', 'CHECKED_OUT', 'ABANDONED')
-- @@statement
CREATE TYPE quote_status AS ENUM ('PENDING', 'CONFIRMED', 'EXPIRED', 'CANCELLED')
-- @@statement
CREATE TYPE order_status AS ENUM ('PENDING', 'ASSIGNED', 'SENT', 'RECEIVED', 'IN_RENTAL', 'RETURNED', 'QUALITY_CHECKED', 'CLOSED', 'CANCELLED')
-- @@statement
CREATE TYPE order_item_status AS ENUM ('PENDING', 'PICKUP_PENDING', 'IN_TRANSIT', 'DELIVERED', 'RENTED', 'RETURN_PENDING', 'RETURNED', 'CANCELLED')
-- @@statement
CREATE TYPE task_type AS ENUM ('PICKUP_FROM_PROVIDER', 'DELIVERY_TO_CLIENT', 'RETURN_PICKUP', 'RETURN_TO_PROVIDER')
-- @@statement
CREATE TYPE task_status AS ENUM ('PENDING', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')
-- @@statement
CREATE TYPE inspection_stage AS ENUM ('PRE_DELIVERY', 'RETURN')
-- @@statement
CREATE TYPE insurance_decision AS ENUM ('GOOD', 'NOT_GOOD')
-- @@statement
CREATE TYPE insurance_status AS ENUM ('PENDING', 'COLLECTED', 'REFUNDED', 'RETAINED')
-- @@statement
CREATE TYPE payment_method AS ENUM ('CASH', 'ONLINE_MOCK')
-- @@statement
CREATE TYPE payment_status AS ENUM ('PENDING', 'PAID', 'FAILED')
-- @@statement
CREATE TYPE payout_method AS ENUM ('CASH', 'BANK_TRANSFER')
-- @@statement
CREATE TYPE payout_status AS ENUM ('PENDING', 'APPROVED', 'PROCESSING', 'PAID', 'FAILED')
-- @@statement
CREATE TYPE ledger_entry_type AS ENUM ('RENTAL_REVENUE', 'PLATFORM_COMMISSION', 'PROVIDER_EARNING', 'DELIVERY_REVENUE', 'TECHNICIAN_REVENUE', 'INSURANCE_COLLECTED', 'INSURANCE_REFUNDED', 'INSURANCE_RETAINED', 'CHECKOUT_PAYMENT_COLLECTED', 'PROVIDER_PAYOUT_PAID')
-- @@statement
CREATE TYPE technician_reservation_status AS ENUM ('PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED')
-- @@statement
CREATE TYPE address_type AS ENUM ('HOME', 'WORK', 'OTHER')
-- @@statement
CREATE TYPE otp_purpose AS ENUM ('REGISTRATION', 'PASSWORD_RESET')
-- @@statement
CREATE TYPE review_target_type AS ENUM ('PROVIDER', 'TOOL')
-- @@statement
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name varchar(150) NOT NULL,
  email varchar(255) UNIQUE,
  phone varchar(30) NOT NULL UNIQUE,
  password_hash varchar(255) NOT NULL,
  status user_status NOT NULL DEFAULT 'ACTIVE',
  phone_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE TABLE roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(50) NOT NULL UNIQUE,
  description text,
  CONSTRAINT roles_name_allowed CHECK (name IN ('CLIENT', 'ADMIN', 'EMPLOYEE'))
)
-- @@statement
CREATE TABLE permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(100) NOT NULL UNIQUE,
  description text
)
-- @@statement
CREATE TABLE user_roles (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id uuid NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, role_id)
)
-- @@statement
CREATE TABLE role_permissions (
  role_id uuid NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id uuid NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
)
-- @@statement
CREATE TABLE otp_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  phone varchar(30) NOT NULL,
  purpose otp_purpose NOT NULL,
  code_hash varchar(255) NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE INDEX otp_challenges_phone_purpose_idx ON otp_challenges (phone, purpose, created_at DESC)
-- @@statement
CREATE TABLE refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash varchar(255) NOT NULL UNIQUE,
  family_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  replaced_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id, created_at DESC)
-- @@statement
CREATE TABLE employees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
  employee_code varchar(50) NOT NULL UNIQUE,
  job_title varchar(100),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE TABLE categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id uuid REFERENCES categories(id) ON DELETE RESTRICT,
  name varchar(150) NOT NULL,
  slug varchar(180) NOT NULL UNIQUE,
  description text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE TABLE category_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requested_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  name varchar(150) NOT NULL,
  description text,
  status category_request_status NOT NULL DEFAULT 'PENDING',
  rejection_reason text,
  approved_category_id uuid REFERENCES categories(id) ON DELETE RESTRICT,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE TABLE media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uploaded_by uuid REFERENCES users(id) ON DELETE SET NULL,
  file_url text NOT NULL,
  file_type varchar(30),
  mime_type varchar(100),
  file_size bigint CHECK (file_size IS NULL OR file_size >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE TABLE products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  name varchar(200) NOT NULL,
  description text,
  brand varchar(100),
  safety_instructions text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE INDEX products_category_idx ON products (category_id, id)
-- @@statement
CREATE TABLE product_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  name varchar(200) NOT NULL,
  sku varchar(100) UNIQUE,
  specifications jsonb,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE INDEX product_variants_product_idx ON product_variants (product_id, id)
-- @@statement
CREATE TABLE product_media (
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  media_id uuid NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  sort_order integer NOT NULL DEFAULT 0,
  PRIMARY KEY (product_id, media_id)
)
-- @@statement
CREATE TABLE variant_media (
  variant_id uuid NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE,
  media_id uuid NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  sort_order integer NOT NULL DEFAULT 0,
  PRIMARY KEY (variant_id, media_id)
)
-- @@statement
CREATE TABLE providers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
  business_name varchar(200) NOT NULL,
  description text,
  is_verified boolean NOT NULL DEFAULT false,
  city varchar(100),
  area varchar(150),
  street varchar(200),
  bank_name varchar(150),
  bank_account_holder varchar(150),
  bank_account_number varchar(64),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE TABLE units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL REFERENCES providers(id) ON DELETE RESTRICT,
  variant_id uuid NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
  title varchar(200),
  description text,
  rental_price numeric(12,2) NOT NULL CHECK (rental_price > 0),
  approval_status approval_status NOT NULL DEFAULT 'DRAFT',
  condition_grade condition_grade,
  operational_status operational_status NOT NULL DEFAULT 'ACTIVE',
  rejection_reason text,
  reviewed_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE INDEX units_provider_idx ON units (provider_id, created_at DESC, id)
-- @@statement
CREATE INDEX units_allocation_idx ON units (variant_id, approval_status, operational_status, rental_price, reviewed_at)
-- @@statement
CREATE TABLE unit_media (
  unit_id uuid NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  media_id uuid NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  sort_order integer NOT NULL DEFAULT 0,
  PRIMARY KEY (unit_id, media_id)
)
-- @@statement
CREATE TABLE unit_price_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  old_price numeric(12,2) CHECK (old_price IS NULL OR old_price > 0),
  new_price numeric(12,2) NOT NULL CHECK (new_price > 0),
  changed_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  effective_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE TABLE price_review_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  requested_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  current_price numeric(12,2) CHECK (current_price IS NULL OR current_price > 0),
  requested_price numeric(12,2) NOT NULL CHECK (requested_price > 0),
  status approval_status NOT NULL DEFAULT 'PENDING_REVIEW',
  rejection_reason text,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE TABLE insurance_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  variant_id uuid NOT NULL UNIQUE REFERENCES product_variants(id) ON DELETE RESTRICT,
  insurance_amount numeric(12,2) NOT NULL CHECK (insurance_amount >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE TABLE packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(200) NOT NULL,
  description text,
  package_type package_type NOT NULL,
  image_id uuid REFERENCES media(id) ON DELETE SET NULL,
  technician_service_available boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE TABLE package_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id uuid NOT NULL REFERENCES packages(id) ON DELETE CASCADE,
  variant_id uuid NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  notes text,
  UNIQUE (package_id, variant_id)
)
-- @@statement
CREATE TABLE addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  address_type address_type NOT NULL DEFAULT 'OTHER',
  label varchar(100),
  recipient_name varchar(150),
  recipient_phone varchar(30),
  country varchar(100),
  city varchar(100) NOT NULL,
  area varchar(150) NOT NULL,
  street varchar(200),
  building varchar(100),
  floor varchar(30),
  apartment varchar(30),
  latitude numeric(10,7),
  longitude numeric(10,7),
  additional_directions text,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE INDEX addresses_user_idx ON addresses (user_id, created_at DESC, id)
-- @@statement
CREATE TABLE delivery_zones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(150) NOT NULL,
  city varchar(100) NOT NULL,
  delivery_fee numeric(12,2) NOT NULL CHECK (delivery_fee >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE TABLE delivery_zone_areas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_zone_id uuid NOT NULL REFERENCES delivery_zones(id) ON DELETE CASCADE,
  city varchar(100) NOT NULL,
  area varchar(150) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (city, area)
)
-- @@statement
CREATE TABLE company_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(150) NOT NULL,
  city varchar(100) NOT NULL,
  area varchar(150) NOT NULL,
  street varchar(200) NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE TABLE carts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status cart_status NOT NULL DEFAULT 'ACTIVE',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE UNIQUE INDEX carts_one_active_per_user ON carts (user_id) WHERE status = 'ACTIVE'
-- @@statement
CREATE TABLE cart_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cart_id uuid NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  package_id uuid REFERENCES packages(id) ON DELETE RESTRICT,
  line_name varchar(200),
  rental_start timestamptz,
  rental_end timestamptz,
  delivery_address_id uuid REFERENCES addresses(id) ON DELETE RESTRICT,
  technician_requested boolean NOT NULL DEFAULT false,
  technician_start timestamptz,
  technician_end timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cart_lines_rental_range CHECK (rental_start IS NULL OR rental_end IS NULL OR rental_end > rental_start),
  CONSTRAINT cart_lines_technician_window CHECK (technician_requested = false OR (technician_start IS NOT NULL AND technician_end IS NOT NULL AND technician_end > technician_start))
)
-- @@statement
CREATE UNIQUE INDEX cart_lines_one_technician_request ON cart_lines (cart_id) WHERE technician_requested = true
-- @@statement
CREATE TABLE cart_line_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cart_line_id uuid NOT NULL REFERENCES cart_lines(id) ON DELETE CASCADE,
  variant_id uuid NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
  unit_id uuid REFERENCES units(id) ON DELETE RESTRICT,
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  created_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE TABLE checkout_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  cart_id uuid NOT NULL REFERENCES carts(id) ON DELETE RESTRICT,
  quote_token varchar(255) NOT NULL UNIQUE,
  rental_total numeric(12,2) NOT NULL CHECK (rental_total >= 0),
  insurance_total numeric(12,2) NOT NULL CHECK (insurance_total >= 0),
  delivery_zone_id uuid NOT NULL REFERENCES delivery_zones(id) ON DELETE RESTRICT,
  delivery_fee numeric(12,2) NOT NULL CHECK (delivery_fee >= 0),
  technician_requested boolean NOT NULL DEFAULT false,
  technician_start timestamptz,
  technician_end timestamptz,
  technician_fee numeric(12,2) NOT NULL DEFAULT 0 CHECK (technician_fee >= 0),
  total_amount numeric(12,2) NOT NULL CHECK (total_amount >= 0),
  currency varchar(3) NOT NULL DEFAULT 'SYP' CHECK (currency = 'SYP'),
  status quote_status NOT NULL DEFAULT 'PENDING',
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT checkout_quotes_total CHECK (total_amount = rental_total + insurance_total + delivery_fee + technician_fee),
  CONSTRAINT checkout_quotes_technician CHECK (technician_requested = false OR (technician_fee >= 0 AND technician_start IS NOT NULL AND technician_end IS NOT NULL AND technician_end > technician_start))
)
-- @@statement
CREATE TABLE quote_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id uuid NOT NULL REFERENCES checkout_quotes(id) ON DELETE CASCADE,
  cart_line_id uuid NOT NULL REFERENCES cart_lines(id) ON DELETE RESTRICT,
  variant_id uuid NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
  unit_id uuid NOT NULL REFERENCES units(id) ON DELETE RESTRICT,
  provider_id uuid NOT NULL REFERENCES providers(id) ON DELETE RESTRICT,
  rental_price numeric(12,2) NOT NULL CHECK (rental_price > 0),
  insurance_amount numeric(12,2) NOT NULL CHECK (insurance_amount >= 0),
  commission_rate numeric(5,2) NOT NULL DEFAULT 15.00 CHECK (commission_rate = 15.00),
  provider_amount numeric(12,2) NOT NULL CHECK (provider_amount >= 0),
  platform_commission numeric(12,2) NOT NULL CHECK (platform_commission >= 0),
  CONSTRAINT quote_items_commission_split CHECK (provider_amount + platform_commission = rental_price)
)
-- @@statement
CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number varchar(50) NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  quote_id uuid UNIQUE REFERENCES checkout_quotes(id) ON DELETE RESTRICT,
  status order_status NOT NULL DEFAULT 'PENDING',
  rental_total numeric(12,2) NOT NULL CHECK (rental_total >= 0),
  insurance_total numeric(12,2) NOT NULL CHECK (insurance_total >= 0),
  delivery_zone_id uuid NOT NULL REFERENCES delivery_zones(id) ON DELETE RESTRICT,
  delivery_fee numeric(12,2) NOT NULL CHECK (delivery_fee >= 0),
  technician_requested boolean NOT NULL DEFAULT false,
  technician_fee numeric(12,2) NOT NULL DEFAULT 0 CHECK (technician_fee >= 0),
  total_amount numeric(12,2) NOT NULL CHECK (total_amount >= 0),
  currency varchar(3) NOT NULL DEFAULT 'SYP' CHECK (currency = 'SYP'),
  confirmed_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  cancellation_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT orders_total CHECK (total_amount = rental_total + insurance_total + delivery_fee + technician_fee)
)
-- @@statement
CREATE INDEX orders_user_cursor_idx ON orders (user_id, created_at DESC, id)
-- @@statement
CREATE TABLE order_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  from_status order_status,
  to_status order_status NOT NULL,
  changed_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE INDEX order_status_history_order_idx ON order_status_history (order_id, created_at, id)
-- @@statement
CREATE TABLE order_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  package_id uuid REFERENCES packages(id) ON DELETE RESTRICT,
  line_name varchar(200),
  package_type package_type NOT NULL,
  rental_start timestamptz NOT NULL,
  rental_end timestamptz NOT NULL,
  delivery_address_id uuid NOT NULL REFERENCES addresses(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT order_lines_rental_range CHECK (rental_end > rental_start)
)
-- @@statement
CREATE TABLE order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_line_id uuid NOT NULL REFERENCES order_lines(id) ON DELETE RESTRICT,
  unit_id uuid NOT NULL REFERENCES units(id) ON DELETE RESTRICT,
  provider_id uuid NOT NULL REFERENCES providers(id) ON DELETE RESTRICT,
  variant_id uuid NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
  status order_item_status NOT NULL DEFAULT 'PENDING',
  rental_start timestamptz NOT NULL,
  rental_end timestamptz NOT NULL,
  rental_price numeric(12,2) NOT NULL CHECK (rental_price > 0),
  commission_rate numeric(5,2) NOT NULL DEFAULT 15.00 CHECK (commission_rate = 15.00),
  platform_commission numeric(12,2) NOT NULL CHECK (platform_commission >= 0),
  provider_amount numeric(12,2) NOT NULL CHECK (provider_amount >= 0),
  insurance_amount numeric(12,2) NOT NULL CHECK (insurance_amount >= 0),
  insurance_status insurance_status NOT NULL DEFAULT 'PENDING',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT order_items_rental_range CHECK (rental_end > rental_start),
  CONSTRAINT order_items_commission_split CHECK (provider_amount + platform_commission = rental_price)
)
-- @@statement
CREATE TABLE unit_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  order_item_id uuid REFERENCES order_items(id) ON DELETE CASCADE,
  blocked_period tstzrange NOT NULL,
  reason varchar(50),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT unit_blocks_period_nonempty CHECK (NOT isempty(blocked_period))
)
-- @@statement
ALTER TABLE unit_blocks ADD CONSTRAINT unit_blocks_no_overlap EXCLUDE USING gist (unit_id WITH =, blocked_period WITH &&)
-- @@statement
CREATE INDEX unit_blocks_unit_idx ON unit_blocks (unit_id)
-- @@statement
CREATE TABLE order_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_item_id uuid NOT NULL REFERENCES order_items(id) ON DELETE RESTRICT,
  assigned_employee_id uuid REFERENCES employees(id) ON DELETE RESTRICT,
  assigned_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  assigned_at timestamptz,
  task_type task_type NOT NULL,
  status task_status NOT NULL DEFAULT 'PENDING',
  company_location_id uuid REFERENCES company_locations(id) ON DELETE RESTRICT,
  client_address_id uuid REFERENCES addresses(id) ON DELETE RESTRICT,
  origin_label varchar(200),
  origin_city varchar(100),
  origin_area varchar(150),
  origin_line text,
  destination_label varchar(200),
  destination_city varchar(100),
  destination_area varchar(150),
  destination_line text,
  scheduled_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_item_id, task_type)
)
-- @@statement
CREATE INDEX order_tasks_employee_cursor_idx ON order_tasks (assigned_employee_id, created_at DESC, id)
-- @@statement
CREATE TABLE condition_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_item_id uuid NOT NULL REFERENCES order_items(id) ON DELETE RESTRICT,
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  stage inspection_stage NOT NULL,
  condition_grade condition_grade NOT NULL,
  notes text,
  inspected_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_item_id, stage)
)
-- @@statement
CREATE TABLE condition_report_media (
  report_id uuid NOT NULL REFERENCES condition_reports(id) ON DELETE CASCADE,
  media_id uuid NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  PRIMARY KEY (report_id, media_id)
)
-- @@statement
CREATE TABLE insurance_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_item_id uuid NOT NULL UNIQUE REFERENCES order_items(id) ON DELETE RESTRICT,
  pre_delivery_report_id uuid NOT NULL UNIQUE REFERENCES condition_reports(id) ON DELETE RESTRICT,
  return_report_id uuid NOT NULL UNIQUE REFERENCES condition_reports(id) ON DELETE RESTRICT,
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  decision insurance_decision NOT NULL,
  decision_reason text NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT insurance_decisions_distinct_reports CHECK (pre_delivery_report_id <> return_report_id),
  CONSTRAINT insurance_decisions_reason_present CHECK (char_length(btrim(decision_reason)) > 0)
)
-- @@statement
CREATE TABLE insurance_decision_media (
  decision_id uuid NOT NULL REFERENCES insurance_decisions(id) ON DELETE CASCADE,
  media_id uuid NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  PRIMARY KEY (decision_id, media_id)
)
-- @@statement
CREATE TABLE insurance_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_item_id uuid NOT NULL UNIQUE REFERENCES order_items(id) ON DELETE RESTRICT,
  insurance_decision_id uuid NOT NULL UNIQUE REFERENCES insurance_decisions(id) ON DELETE RESTRICT,
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  decision insurance_decision NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount >= 0),
  refund_method payment_method,
  settled_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT insurance_settlements_refund_method CHECK (
    (decision = 'GOOD' AND refund_method IS NOT NULL)
    OR (decision = 'NOT_GOOD' AND refund_method IS NULL)
  )
)
-- @@statement
CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  amount numeric(12,2) NOT NULL CHECK (amount >= 0),
  currency varchar(3) NOT NULL DEFAULT 'SYP' CHECK (currency = 'SYP'),
  payment_method payment_method NOT NULL,
  transaction_reference varchar(255),
  status payment_status NOT NULL DEFAULT 'PENDING',
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE UNIQUE INDEX payments_one_checkout_per_order ON payments (order_id)
-- @@statement
CREATE INDEX payments_user_cursor_idx ON payments (user_id, created_at DESC, id)
-- @@statement
CREATE TABLE cash_remittances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL UNIQUE REFERENCES payments(id) ON DELETE RESTRICT,
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  order_task_id uuid NOT NULL UNIQUE REFERENCES order_tasks(id) ON DELETE RESTRICT,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  received_at timestamptz NOT NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE TABLE idempotency_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idempotency_key varchar(255) NOT NULL,
  request_hash varchar(128) NOT NULL,
  response_status integer,
  response_body jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (actor_user_id, idempotency_key)
)
-- @@statement
CREATE TABLE payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL REFERENCES providers(id) ON DELETE RESTRICT,
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  amount numeric(12,2) NOT NULL CHECK (amount >= 0),
  currency varchar(3) NOT NULL DEFAULT 'SYP' CHECK (currency = 'SYP'),
  payout_method payout_method NOT NULL,
  status payout_status NOT NULL DEFAULT 'PENDING',
  payment_reference varchar(255),
  approved_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  approved_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider_id, order_id)
)
-- @@statement
CREATE INDEX payouts_provider_cursor_idx ON payouts (provider_id, created_at DESC, id)
-- @@statement
CREATE TABLE payout_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payout_id uuid NOT NULL REFERENCES payouts(id) ON DELETE RESTRICT,
  order_item_id uuid NOT NULL UNIQUE REFERENCES order_items(id) ON DELETE RESTRICT,
  amount numeric(12,2) NOT NULL CHECK (amount >= 0)
)
-- @@statement
CREATE TABLE payout_confirmations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payout_id uuid NOT NULL UNIQUE REFERENCES payouts(id) ON DELETE RESTRICT,
  method payout_method NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  confirmed_at timestamptz NOT NULL,
  confirmed_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  employee_id uuid REFERENCES employees(id) ON DELETE RESTRICT,
  order_task_id uuid UNIQUE REFERENCES order_tasks(id) ON DELETE RESTRICT,
  payment_reference varchar(255),
  provider_payment_received_at timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payout_confirmations_cash CHECK (
    method <> 'CASH' OR (
      employee_id IS NOT NULL
      AND order_task_id IS NOT NULL
      AND provider_payment_received_at IS NOT NULL
      AND payment_reference IS NULL
    )
  ),
  CONSTRAINT payout_confirmations_bank CHECK (
    method <> 'BANK_TRANSFER' OR (
      payment_reference IS NOT NULL
      AND char_length(btrim(payment_reference)) > 0
      AND employee_id IS NULL
      AND order_task_id IS NULL
    )
  )
)
-- @@statement
CREATE TABLE ledger_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid REFERENCES orders(id) ON DELETE RESTRICT,
  order_item_id uuid REFERENCES order_items(id) ON DELETE RESTRICT,
  payment_id uuid REFERENCES payments(id) ON DELETE RESTRICT,
  payout_id uuid REFERENCES payouts(id) ON DELETE RESTRICT,
  insurance_settlement_id uuid REFERENCES insurance_settlements(id) ON DELETE RESTRICT,
  provider_id uuid REFERENCES providers(id) ON DELETE RESTRICT,
  entry_type ledger_entry_type NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount >= 0),
  currency varchar(3) NOT NULL DEFAULT 'SYP' CHECK (currency = 'SYP'),
  description text,
  created_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE UNIQUE INDEX ledger_one_payout_paid ON ledger_entries (payout_id) WHERE entry_type = 'PROVIDER_PAYOUT_PAID' AND payout_id IS NOT NULL
-- @@statement
CREATE UNIQUE INDEX ledger_one_insurance_refund ON ledger_entries (insurance_settlement_id) WHERE entry_type = 'INSURANCE_REFUNDED' AND insurance_settlement_id IS NOT NULL
-- @@statement
CREATE UNIQUE INDEX ledger_one_insurance_retained ON ledger_entries (insurance_settlement_id) WHERE entry_type = 'INSURANCE_RETAINED' AND insurance_settlement_id IS NOT NULL
-- @@statement
CREATE INDEX ledger_entries_order_idx ON ledger_entries (order_id, created_at, id)
-- @@statement
CREATE TABLE technicians (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid UNIQUE REFERENCES employees(id) ON DELETE RESTRICT,
  full_name varchar(150) NOT NULL,
  phone varchar(30),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE TABLE technician_fee_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fee numeric(12,2) NOT NULL CHECK (fee >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE UNIQUE INDEX technician_fee_one_active ON technician_fee_settings (is_active) WHERE is_active = true
-- @@statement
CREATE TABLE technician_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL UNIQUE REFERENCES orders(id) ON DELETE RESTRICT,
  technician_id uuid REFERENCES technicians(id) ON DELETE RESTRICT,
  assigned_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  assigned_at timestamptz,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  fee numeric(12,2) NOT NULL CHECK (fee >= 0),
  status technician_reservation_status NOT NULL DEFAULT 'PENDING',
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT technician_reservations_window CHECK (ends_at > starts_at)
)
-- @@statement
CREATE TABLE reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  order_item_id uuid REFERENCES order_items(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  target_type review_target_type NOT NULL,
  provider_id uuid REFERENCES providers(id) ON DELETE RESTRICT,
  unit_id uuid REFERENCES units(id) ON DELETE RESTRICT,
  rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reviews_provider_target CHECK (
    target_type <> 'PROVIDER' OR (provider_id IS NOT NULL AND order_item_id IS NULL AND unit_id IS NULL)
  ),
  CONSTRAINT reviews_tool_target CHECK (
    target_type <> 'TOOL' OR (order_item_id IS NOT NULL AND unit_id IS NOT NULL AND provider_id IS NULL)
  )
)
-- @@statement
CREATE UNIQUE INDEX reviews_one_provider_per_order ON reviews (order_id, user_id, provider_id) WHERE target_type = 'PROVIDER'
-- @@statement
CREATE UNIQUE INDEX reviews_one_tool_per_item ON reviews (order_item_id, user_id) WHERE target_type = 'TOOL'
-- @@statement
CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title varchar(200) NOT NULL,
  body text,
  notification_type varchar(100),
  reference_type varchar(100),
  reference_id uuid,
  is_read boolean NOT NULL DEFAULT false,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
)
-- @@statement
CREATE INDEX notifications_user_cursor_idx ON notifications (user_id, created_at DESC, id)
-- @@statement
CREATE TABLE outbox_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  aggregate_type varchar(100) NOT NULL,
  aggregate_id uuid NOT NULL,
  event_type varchar(150) NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
)
-- @@statement
CREATE INDEX outbox_events_unpublished_idx ON outbox_events (created_at, id) WHERE published_at IS NULL
-- @@statement
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$
-- @@statement
CREATE TRIGGER users_set_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at()
-- @@statement
CREATE TRIGGER employees_set_updated_at BEFORE UPDATE ON employees FOR EACH ROW EXECUTE FUNCTION set_updated_at()
-- @@statement
CREATE TRIGGER categories_set_updated_at BEFORE UPDATE ON categories FOR EACH ROW EXECUTE FUNCTION set_updated_at()
-- @@statement
CREATE TRIGGER products_set_updated_at BEFORE UPDATE ON products FOR EACH ROW EXECUTE FUNCTION set_updated_at()
-- @@statement
CREATE TRIGGER product_variants_set_updated_at BEFORE UPDATE ON product_variants FOR EACH ROW EXECUTE FUNCTION set_updated_at()
-- @@statement
CREATE TRIGGER providers_set_updated_at BEFORE UPDATE ON providers FOR EACH ROW EXECUTE FUNCTION set_updated_at()
-- @@statement
CREATE TRIGGER units_set_updated_at BEFORE UPDATE ON units FOR EACH ROW EXECUTE FUNCTION set_updated_at()
-- @@statement
CREATE TRIGGER insurance_policies_set_updated_at BEFORE UPDATE ON insurance_policies FOR EACH ROW EXECUTE FUNCTION set_updated_at()
-- @@statement
CREATE TRIGGER packages_set_updated_at BEFORE UPDATE ON packages FOR EACH ROW EXECUTE FUNCTION set_updated_at()
-- @@statement
CREATE TRIGGER delivery_zones_set_updated_at BEFORE UPDATE ON delivery_zones FOR EACH ROW EXECUTE FUNCTION set_updated_at()
-- @@statement
CREATE TRIGGER company_locations_set_updated_at BEFORE UPDATE ON company_locations FOR EACH ROW EXECUTE FUNCTION set_updated_at()
-- @@statement
CREATE TRIGGER carts_set_updated_at BEFORE UPDATE ON carts FOR EACH ROW EXECUTE FUNCTION set_updated_at()
-- @@statement
CREATE TRIGGER orders_set_updated_at BEFORE UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION set_updated_at()
-- @@statement
CREATE TRIGGER order_items_set_updated_at BEFORE UPDATE ON order_items FOR EACH ROW EXECUTE FUNCTION set_updated_at()
-- @@statement
CREATE TRIGGER order_tasks_set_updated_at BEFORE UPDATE ON order_tasks FOR EACH ROW EXECUTE FUNCTION set_updated_at()
-- @@statement
CREATE TRIGGER payments_set_updated_at BEFORE UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION set_updated_at()
-- @@statement
CREATE TRIGGER payouts_set_updated_at BEFORE UPDATE ON payouts FOR EACH ROW EXECUTE FUNCTION set_updated_at()
-- @@statement
CREATE TRIGGER technicians_set_updated_at BEFORE UPDATE ON technicians FOR EACH ROW EXECUTE FUNCTION set_updated_at()
-- @@statement
CREATE TRIGGER technician_fee_settings_set_updated_at BEFORE UPDATE ON technician_fee_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at()
-- @@statement
CREATE TRIGGER technician_reservations_set_updated_at BEFORE UPDATE ON technician_reservations FOR EACH ROW EXECUTE FUNCTION set_updated_at()
-- @@statement
CREATE OR REPLACE FUNCTION prevent_append_only_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'append-only table cannot be updated or deleted';
END;
$$
-- @@statement
CREATE TRIGGER ledger_entries_append_only BEFORE UPDATE OR DELETE ON ledger_entries FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation()
-- @@statement
CREATE TRIGGER order_status_history_append_only BEFORE UPDATE OR DELETE ON order_status_history FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation()
-- @@statement
CREATE OR REPLACE FUNCTION insurance_decision_reports_match()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  pre_stage inspection_stage;
  ret_stage inspection_stage;
  pre_item uuid;
  ret_item uuid;
BEGIN
  SELECT stage, order_item_id INTO pre_stage, pre_item FROM condition_reports WHERE id = NEW.pre_delivery_report_id;
  SELECT stage, order_item_id INTO ret_stage, ret_item FROM condition_reports WHERE id = NEW.return_report_id;
  IF pre_stage IS DISTINCT FROM 'PRE_DELIVERY' OR ret_stage IS DISTINCT FROM 'RETURN' THEN
    RAISE EXCEPTION 'INSURANCE_DECISION: reports must be PRE_DELIVERY and RETURN';
  END IF;
  IF pre_item IS DISTINCT FROM NEW.order_item_id OR ret_item IS DISTINCT FROM NEW.order_item_id THEN
    RAISE EXCEPTION 'INSURANCE_DECISION: both reports must belong to the decision order item';
  END IF;
  RETURN NEW;
END;
$$
-- @@statement
CREATE TRIGGER insurance_decisions_match_reports BEFORE INSERT OR UPDATE ON insurance_decisions FOR EACH ROW EXECUTE FUNCTION insurance_decision_reports_match()
-- @@statement
CREATE OR REPLACE FUNCTION cash_remittance_matches_delivery()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  task task_type;
  assignee uuid;
  pay_method payment_method;
  pay_amount numeric(12,2);
BEGIN
  SELECT task_type, assigned_employee_id INTO task, assignee FROM order_tasks WHERE id = NEW.order_task_id;
  SELECT payment_method, amount INTO pay_method, pay_amount FROM payments WHERE id = NEW.payment_id;
  IF task IS DISTINCT FROM 'DELIVERY_TO_CLIENT' THEN
    RAISE EXCEPTION 'CASH_REMITTANCE: task must be DELIVERY_TO_CLIENT';
  END IF;
  IF assignee IS DISTINCT FROM NEW.employee_id THEN
    RAISE EXCEPTION 'CASH_REMITTANCE: employee must be assigned to the delivery task';
  END IF;
  IF pay_method IS DISTINCT FROM 'CASH' THEN
    RAISE EXCEPTION 'CASH_REMITTANCE: payment method must be CASH';
  END IF;
  IF NEW.amount IS DISTINCT FROM pay_amount THEN
    RAISE EXCEPTION 'CASH_REMITTANCE: amount must equal the full checkout payment';
  END IF;
  RETURN NEW;
END;
$$
-- @@statement
CREATE TRIGGER cash_remittances_match_delivery BEFORE INSERT OR UPDATE ON cash_remittances FOR EACH ROW EXECUTE FUNCTION cash_remittance_matches_delivery()
-- @@statement
CREATE OR REPLACE FUNCTION payout_confirmation_matches_method()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  task task_type;
  assignee uuid;
  payout_amount numeric(12,2);
  payout_method_value payout_method;
BEGIN
  SELECT amount, payout_method INTO payout_amount, payout_method_value FROM payouts WHERE id = NEW.payout_id;
  IF NEW.method IS DISTINCT FROM payout_method_value THEN
    RAISE EXCEPTION 'PAYOUT_CONFIRMATION: method must match the payout';
  END IF;
  IF NEW.amount IS DISTINCT FROM payout_amount THEN
    RAISE EXCEPTION 'PAYOUT_CONFIRMATION: amount must equal the payout';
  END IF;
  IF NEW.method = 'CASH' THEN
    SELECT task_type, assigned_employee_id INTO task, assignee FROM order_tasks WHERE id = NEW.order_task_id;
    IF task IS DISTINCT FROM 'RETURN_TO_PROVIDER' THEN
      RAISE EXCEPTION 'PAYOUT_CONFIRMATION: cash task must be RETURN_TO_PROVIDER';
    END IF;
    IF assignee IS DISTINCT FROM NEW.employee_id THEN
      RAISE EXCEPTION 'PAYOUT_CONFIRMATION: cash employee must be assigned to the return task';
    END IF;
  END IF;
  RETURN NEW;
END;
$$
-- @@statement
CREATE TRIGGER payout_confirmations_match_method BEFORE INSERT OR UPDATE ON payout_confirmations FOR EACH ROW EXECUTE FUNCTION payout_confirmation_matches_method()
-- @@statement
CREATE OR REPLACE FUNCTION enforce_exactly_four_tasks()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  task_count integer;
  item_id uuid;
BEGIN
  item_id := COALESCE(NEW.order_item_id, OLD.order_item_id);
  SELECT COUNT(DISTINCT task_type) INTO task_count FROM order_tasks WHERE order_item_id = item_id;
  IF task_count <> 4 THEN
    RAISE EXCEPTION 'ORDER_ITEM_TASKS: exactly four delivery tasks are required';
  END IF;
  RETURN NULL;
END;
$$
-- @@statement
CREATE CONSTRAINT TRIGGER order_tasks_exactly_four
AFTER INSERT OR UPDATE OR DELETE ON order_tasks
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_exactly_four_tasks()
-- @@statement
CREATE OR REPLACE FUNCTION order_item_requires_four_tasks()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  task_count integer;
BEGIN
  SELECT COUNT(DISTINCT task_type) INTO task_count FROM order_tasks WHERE order_item_id = NEW.id;
  IF task_count <> 4 THEN
    RAISE EXCEPTION 'ORDER_ITEM_TASKS: exactly four delivery tasks are required';
  END IF;
  RETURN NULL;
END;
$$
-- @@statement
CREATE CONSTRAINT TRIGGER order_items_exactly_four
AFTER INSERT ON order_items
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION order_item_requires_four_tasks()
-- @@statement
CREATE OR REPLACE FUNCTION prevent_premature_order_close()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = 'CLOSED' AND OLD.status IS DISTINCT FROM 'CLOSED' THEN
    IF EXISTS (
      SELECT 1
      FROM order_items oi
      JOIN order_lines ol ON ol.id = oi.order_line_id
      WHERE ol.order_id = NEW.id
        AND NOT EXISTS (
          SELECT 1 FROM order_tasks t
          WHERE t.order_item_id = oi.id
            AND t.task_type = 'RETURN_TO_PROVIDER'
            AND t.status = 'COMPLETED'
        )
    ) THEN
      RAISE EXCEPTION 'ORDER_CLOSE_BLOCKED: return tasks are incomplete';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM order_items oi
      JOIN order_lines ol ON ol.id = oi.order_line_id
      WHERE ol.order_id = NEW.id
        AND NOT EXISTS (
          SELECT 1
          FROM payout_items pi
          JOIN payouts p ON p.id = pi.payout_id
          JOIN payout_confirmations pc ON pc.payout_id = p.id
          WHERE pi.order_item_id = oi.id
            AND p.status = 'PAID'
        )
    ) THEN
      RAISE EXCEPTION 'ORDER_CLOSE_BLOCKED: every unit requires a paid confirmed payout';
    END IF;
  END IF;
  RETURN NEW;
END;
$$
-- @@statement
CREATE TRIGGER orders_prevent_premature_close BEFORE UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION prevent_premature_order_close()
`;

export function splitSchemaStatements(sql: string): string[] {
  return sql
    .split('-- @@statement')
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
}

export const initialSchemaDownSql = `
DROP TABLE IF EXISTS
  outbox_events,
  notifications,
  reviews,
  technician_reservations,
  technician_fee_settings,
  technicians,
  ledger_entries,
  payout_confirmations,
  payout_items,
  payouts,
  idempotency_keys,
  cash_remittances,
  payments,
  insurance_settlements,
  insurance_decision_media,
  insurance_decisions,
  condition_report_media,
  condition_reports,
  order_tasks,
  unit_blocks,
  order_items,
  order_lines,
  order_status_history,
  orders,
  quote_items,
  checkout_quotes,
  cart_line_items,
  cart_lines,
  carts,
  company_locations,
  delivery_zone_areas,
  delivery_zones,
  addresses,
  package_items,
  packages,
  insurance_policies,
  price_review_requests,
  unit_price_history,
  unit_media,
  units,
  providers,
  variant_media,
  product_media,
  product_variants,
  products,
  media,
  category_requests,
  categories,
  employees,
  refresh_tokens,
  otp_challenges,
  role_permissions,
  user_roles,
  permissions,
  roles,
  users
CASCADE
-- @@statement
DROP FUNCTION IF EXISTS prevent_premature_order_close()
-- @@statement
DROP FUNCTION IF EXISTS order_item_requires_four_tasks()
-- @@statement
DROP FUNCTION IF EXISTS enforce_exactly_four_tasks()
-- @@statement
DROP FUNCTION IF EXISTS payout_confirmation_matches_method()
-- @@statement
DROP FUNCTION IF EXISTS cash_remittance_matches_delivery()
-- @@statement
DROP FUNCTION IF EXISTS insurance_decision_reports_match()
-- @@statement
DROP FUNCTION IF EXISTS prevent_append_only_mutation()
-- @@statement
DROP FUNCTION IF EXISTS set_updated_at()
-- @@statement
DROP TYPE IF EXISTS review_target_type
-- @@statement
DROP TYPE IF EXISTS otp_purpose
-- @@statement
DROP TYPE IF EXISTS address_type
-- @@statement
DROP TYPE IF EXISTS technician_reservation_status
-- @@statement
DROP TYPE IF EXISTS ledger_entry_type
-- @@statement
DROP TYPE IF EXISTS payout_status
-- @@statement
DROP TYPE IF EXISTS payout_method
-- @@statement
DROP TYPE IF EXISTS payment_status
-- @@statement
DROP TYPE IF EXISTS payment_method
-- @@statement
DROP TYPE IF EXISTS insurance_status
-- @@statement
DROP TYPE IF EXISTS insurance_decision
-- @@statement
DROP TYPE IF EXISTS inspection_stage
-- @@statement
DROP TYPE IF EXISTS task_status
-- @@statement
DROP TYPE IF EXISTS task_type
-- @@statement
DROP TYPE IF EXISTS order_item_status
-- @@statement
DROP TYPE IF EXISTS order_status
-- @@statement
DROP TYPE IF EXISTS quote_status
-- @@statement
DROP TYPE IF EXISTS cart_status
-- @@statement
DROP TYPE IF EXISTS package_type
-- @@statement
DROP TYPE IF EXISTS category_request_status
-- @@statement
DROP TYPE IF EXISTS operational_status
-- @@statement
DROP TYPE IF EXISTS condition_grade
-- @@statement
DROP TYPE IF EXISTS approval_status
-- @@statement
DROP TYPE IF EXISTS user_status
`;
