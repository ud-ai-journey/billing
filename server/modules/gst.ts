// Pure money and tax arithmetic. No database access.

export type TaxRule = { hsn_code: string; max_unit_value: number | null; rate_bp: number };

export type LineInput = { unitPrice: number; quantity: number; hsnCode: string };

export type Line = {
  discount: number;
  taxable: number;
  rateBp: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
};

export type TaxContext = {
  charged: boolean; // false for composition or unregistered shops
  pricesIncludeGst: boolean;
  interState: boolean;
  discountBp: number;
  rules: TaxRule[];
};

/** Picks the lowest price band that the piece's value (without tax) fits in. */
export function rateFor(rules: TaxRule[], hsnCode: string, pieceValue: number, inclusive: boolean): number {
  const bands = rules
    .filter((r) => r.hsn_code === hsnCode)
    .sort((a, b) => (a.max_unit_value ?? Infinity) - (b.max_unit_value ?? Infinity));
  for (const band of bands) {
    const value = inclusive ? (pieceValue * 10000) / (10000 + band.rate_bp) : pieceValue;
    if (band.max_unit_value === null || value <= band.max_unit_value) return band.rate_bp;
  }
  throw new Error(`No GST rule covers HSN ${hsnCode} at this price`);
}

export function priceLine(line: LineInput, ctx: TaxContext): Line {
  const gross = line.unitPrice * line.quantity;
  const discount = Math.round((gross * ctx.discountBp) / 10000);
  const net = gross - discount;
  const rateBp = ctx.charged
    ? rateFor(ctx.rules, line.hsnCode, net / line.quantity, ctx.pricesIncludeGst)
    : 0;

  const fullTax = ctx.pricesIncludeGst ? (net * rateBp) / (10000 + rateBp) : (net * rateBp) / 10000;
  // CGST and SGST must be equal, so round the half rather than the whole.
  const cgst = ctx.interState ? 0 : Math.round(fullTax / 2);
  const sgst = cgst;
  const igst = ctx.interState ? Math.round(fullTax) : 0;
  const tax = cgst + sgst + igst;
  const taxable = ctx.charged && ctx.pricesIncludeGst ? net - tax : net;
  return { discount, taxable, rateBp, cgst, sgst, igst, total: taxable + tax };
}

export function totalBill(lines: (Line & { gross: number })[]) {
  const sum = (pick: (l: Line & { gross: number }) => number) => lines.reduce((n, l) => n + pick(l), 0);
  const exact = sum((l) => l.total);
  const total = Math.round(exact / 100) * 100;
  return {
    subtotal: sum((l) => l.gross),
    discount: sum((l) => l.discount),
    taxable: sum((l) => l.taxable),
    cgst: sum((l) => l.cgst),
    sgst: sum((l) => l.sgst),
    igst: sum((l) => l.igst),
    roundOff: total - exact,
    total,
  };
}

/** Indian financial year (April to March) in India time, e.g. "26-27". */
export function financialYear(at: Date): string {
  const ist = new Date(at.getTime() + 5.5 * 3600_000);
  const start = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}
