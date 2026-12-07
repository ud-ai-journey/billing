# Boutique Billing: Data Model (draft 0.1, 7 December 2026)

Companion to [functional-spec.md](functional-spec.md). Database: Postgres.

## Rules for every table

- `id` is a UUID that the app can generate, which keeps offline billing possible later.
- Every table except `boutique` carries `boutique_id`, enforced by row-level security.
- Money is stored as whole paise (integers). GST rates are stored in basis points (500 = 5%).
- Bills, stock movements and audit entries record who made them and when.

## Release 1

| Table | Main fields | Notes |
|---|---|---|
| `boutique` | name, address, state_code, gstin, gst_scheme, prices_include_gst, invoice_prefix, cashier_discount_limit_bp, receipt_paper, label_paper, next_barcode | One row per shop |
| `app_user` | username, password_hash, name, role (owner, cashier), active | |
| `customer` | mobile, name, email, address, state_code | Unique (boutique_id, mobile) |
| `tax_rule` | hsn_code, max_unit_value, rate_bp | Price bands, editable without code changes |
| `product` | name, category, hsn_code, active | |
| `variant` | product_id, size, colour, price, barcode, active, stock | Unique (boutique_id, barcode) |
| `stock_movement` | variant_id, quantity_change, kind (receipt, sale, cancel, adjustment, return), reference_id, reason | Add-only history of every change |
| `bill` | invoice_no, financial_year, customer_id, status (completed, cancelled), customer_snapshot, seller_snapshot, subtotal, discount, taxable, cgst, sgst, igst, round_off, total, request_key, request_hash | Unique (boutique_id, financial_year, invoice_no) and (boutique_id, request_key) |
| `bill_line` | bill_id, variant_id, description, hsn_code, quantity, unit_price, discount, taxable, rate_bp, cgst, sgst, igst, total | |
| `payment` | bill_id, direction (in, out), method (cash, upi, card), amount, reference | Several per bill |
| `invoice_counter` | financial_year, last_number | Updated in the same transaction as the bill |
| `audit_log` | entity, entity_id, action, before, after | Customer, price, settings and cancellation changes |

## Staying fast with large data

- `variant.stock` holds current stock, updated by a database trigger on each `stock_movement`.
- `sales_day`, `sales_day_payment` and `sales_day_item` hold daily totals, updated in the bill's transaction.
- Screens load one page at a time (60 products, 50 bills).
- Searches use exact matches or ranges so indexes work under row-level security.
- `node scripts/load-test.ts <folder>` loads 1 lakh variants, 10 lakh customers and 5 lakh bills and times them.

## Completing a bill

The server does all of this in a single transaction:

1. Return the existing bill if the same request was already saved. Refuse it if the contents changed.
2. Check the user's role and discount limit.
3. Recalculate prices and tax on the server.
4. Take the next number from `invoice_counter`.
5. Insert `bill`, `bill_line`, `payment` and `stock_movement`.

## Later releases

| Table | Main fields |
|---|---|
| `return_note` | bill_id, credit_note_no, reason, total, tax amounts |
| `return_line` | return_note_id, bill_line_id, quantity, resalable |
| `stitching_order` | customer_id, garment_type, status, instructions, charge, due_date |
| `stitching_measurement` | stitching_order_id, field, value, unit |
| `stitching_extra` | stitching_order_id, name, charge |
| `measurement_template` | garment_type, fields |

`payment` will also link to returns (refunds) and stitching orders (advances). GST treatment of advances and stitching charges needs the accountant's advice before release 3.
