import { round2 } from "./money.js";

export type PaymentApplication = "at_register" | "refund";
export type PaymentAmountKind = "percent" | "fixed";
export type CapPeriod = "purchase" | "month";

/**
 * Regla que manda quien llama. Este servidor no trae promociones de bancos ni billeteras:
 * los sitios casi no las publican en el precio de góndola, y cambian seguido.
 */
export interface PaymentPromoRule {
  id: string;
  /** true cuando los números son un ejemplo y no una promo vigente. */
  example?: boolean;
  /** Vacío o ausente: todas las cadenas. */
  chains?: string[];
  /** 0 domingo … 6 sábado, en America/Argentina/Buenos_Aires. Ausente: todos los días. */
  weekdays?: number[];
  paymentMethod: string;
  kind: PaymentAmountKind;
  /** Porcentaje (0–100) o pesos de descuento. */
  amount: number;
  minPurchase?: number;
  /** Tope de pesos descontados. */
  cap?: number;
  /** purchase: el tope es de esta compra. month: el tope es del mes; sin monthlyRemainder se gasta entero acá. */
  capPeriod?: CapPeriod;
  /** Pesos de tope mensual que todavía quedan. Lo lleva quien llama. */
  monthlyRemainder?: number;
  application: PaymentApplication;
  /** Si el nombre o la marca contienen alguno, la línea no entra. */
  excludeNameIncludes?: string[];
  note?: string;
}

export interface QuoteLine {
  id: string;
  store: string;
  name: string;
  brand?: string;
  quantity: number;
  unitPrice: number | null;
}

export interface QuotedLine {
  id: string;
  store: string;
  name: string;
  quantity: number;
  shelfTotal: number;
  eligible: boolean;
  excludedReason?: string;
  allocatedDiscount: number;
  netTotal: number;
}

export interface MethodQuote {
  paymentMethod: string;
  promoId?: string;
  example: boolean;
  application?: PaymentApplication;
  shelfTotal: number;
  eligibleSubtotal: number;
  discount: number;
  refund: number;
  atRegisterTotal: number;
  netTotal: number;
  skippedReason?: string;
  capNote?: string;
  note?: string;
  lines: QuotedLine[];
}

export interface PaymentPlan {
  shelfTotal: number;
  example: boolean;
  note: string;
  quotes: MethodQuote[];
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function weekdayIndex(date: Date): number {
  const name = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Argentina/Buenos_Aires",
    weekday: "short",
  }).format(date);
  const index = WEEKDAYS.indexOf(name);
  if (index < 0) throw new Error(`No pude leer el día de la semana (${name})`);
  return index;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Cada promo tiene que ser un objeto");
  }
  return value as Record<string, unknown>;
}

function requiredString(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  if (typeof value !== "string" || !value.trim()) throw new Error(`Falta ${key}`);
  return value.trim();
}

function optionalStringList(value: unknown, key: string): string[] | undefined {
  if (value == null) return undefined;
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item.trim())) {
    throw new Error(`${key} tiene que ser una lista de textos`);
  }
  return value.map((item) => String(item).trim());
}

function optionalNumber(value: unknown, key: string): number | undefined {
  if (value == null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${key} tiene que ser un número`);
  return value;
}

export function parsePaymentPromos(value: unknown): PaymentPromoRule[] {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new Error("payment_promos tiene que ser una lista");
  return value.map((entry, index) => {
    try {
      return parseRule(entry);
    } catch (error) {
      const message = error instanceof Error ? error.message : "promo inválida";
      throw new Error(`payment_promos[${index}]: ${message}`);
    }
  });
}

function parseRule(value: unknown): PaymentPromoRule {
  const row = asRecord(value);
  const kind = requiredString(row, "kind");
  if (kind !== "percent" && kind !== "fixed") throw new Error("kind es percent o fixed");
  const application = requiredString(row, "application");
  if (application !== "at_register" && application !== "refund") {
    throw new Error("application es at_register o refund");
  }
  const amount = optionalNumber(row.amount, "amount");
  if (amount == null || !(amount > 0)) throw new Error("amount tiene que ser mayor a 0");
  if (kind === "percent" && amount > 100) throw new Error("un porcentaje no puede pasar de 100");
  const weekdays = row.weekdays;
  if (weekdays != null) {
    if (!Array.isArray(weekdays) || weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
      throw new Error("weekdays usa 0 (domingo) a 6 (sábado)");
    }
  }
  const capPeriod = row.capPeriod == null ? undefined : requiredString(row, "capPeriod");
  if (capPeriod != null && capPeriod !== "purchase" && capPeriod !== "month") {
    throw new Error("capPeriod es purchase o month");
  }
  const minPurchase = optionalNumber(row.minPurchase, "minPurchase");
  if (minPurchase != null && minPurchase < 0) throw new Error("minPurchase no puede ser negativo");
  const cap = optionalNumber(row.cap, "cap");
  if (cap != null && !(cap > 0)) throw new Error("cap tiene que ser mayor a 0");
  const monthlyRemainder = optionalNumber(row.monthlyRemainder, "monthlyRemainder");
  if (monthlyRemainder != null && monthlyRemainder < 0) throw new Error("monthlyRemainder no puede ser negativo");
  return {
    id: requiredString(row, "id"),
    ...(row.example === true ? { example: true } : {}),
    ...(optionalStringList(row.chains, "chains") ? { chains: optionalStringList(row.chains, "chains") } : {}),
    ...(Array.isArray(weekdays) ? { weekdays: weekdays as number[] } : {}),
    paymentMethod: requiredString(row, "paymentMethod"),
    kind,
    amount,
    ...(minPurchase != null ? { minPurchase } : {}),
    ...(cap != null ? { cap } : {}),
    ...(capPeriod ? { capPeriod } : {}),
    ...(monthlyRemainder != null ? { monthlyRemainder } : {}),
    application,
    ...(optionalStringList(row.excludeNameIncludes, "excludeNameIncludes")
      ? { excludeNameIncludes: optionalStringList(row.excludeNameIncludes, "excludeNameIncludes") }
      : {}),
    ...(typeof row.note === "string" && row.note.trim() ? { note: row.note.trim() } : {}),
  };
}

interface LineState {
  line: QuoteLine;
  shelfTotal: number;
  eligible: boolean;
  excludedReason?: string;
}

interface RuleEval {
  rule: PaymentPromoRule;
  discount: number;
  eligibleSubtotal: number;
  skippedReason?: string;
  capNote?: string;
  states: LineState[];
  rank: number;
}

function nameExcluded(rule: PaymentPromoRule, line: QuoteLine): boolean {
  const needles = rule.excludeNameIncludes || [];
  if (!needles.length) return false;
  const hay = `${line.name} ${line.brand || ""}`.toLocaleLowerCase("es-AR");
  return needles.some((needle) => needle.trim() && hay.includes(needle.trim().toLocaleLowerCase("es-AR")));
}

function shelfOf(line: QuoteLine): number {
  if (line.unitPrice == null || !(line.unitPrice > 0) || !(line.quantity > 0)) return 0;
  return round2(line.unitPrice * line.quantity);
}

function applyCap(rule: PaymentPromoRule, discount: number): { discount: number; capNote?: string } {
  const period = rule.capPeriod || "purchase";
  if (period === "month") {
    const limit = rule.monthlyRemainder ?? rule.cap;
    if (limit == null) return { discount };
    const capped = round2(Math.min(discount, limit));
    const capNote =
      rule.monthlyRemainder != null
        ? "Se usó monthlyRemainder como tope de este cálculo. Quien llama tiene que descontar lo ya reintegrado en el mes."
        : "capPeriod es month y no vino monthlyRemainder: el tope se aplicó entero a esta cuenta, como si el mes no tuviera otros reintegros.";
    return { discount: capped, capNote };
  }
  if (rule.cap == null) return { discount };
  return { discount: round2(Math.min(discount, rule.cap)) };
}

function allocate(discount: number, weights: number[]): number[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (!(discount > 0) || !(total > 0)) return weights.map(() => 0);
  const cents = Math.round(discount * 100);
  const shares = weights.map((weight) => Math.floor((cents * weight) / total));
  let used = shares.reduce((sum, share) => sum + share, 0);
  const order = weights
    .map((weight, index) => ({ weight, index }))
    .sort((left, right) => right.weight - left.weight || left.index - right.index);
  let cursor = 0;
  while (used < cents && order.length) {
    const index = order[cursor % order.length].index;
    shares[index] += 1;
    used += 1;
    cursor += 1;
  }
  return shares.map((share) => round2(share / 100));
}

function evaluateRule(rule: PaymentPromoRule, lines: QuoteLine[], weekday: number): RuleEval {
  const states: LineState[] = lines.map((line) => {
    const shelfTotal = shelfOf(line);
    if (!(shelfTotal > 0)) return { line, shelfTotal: 0, eligible: false, excludedReason: "no_price" };
    if (rule.chains?.length && !rule.chains.includes(line.store)) {
      return { line, shelfTotal, eligible: false, excludedReason: "other_chain" };
    }
    if (nameExcluded(rule, line)) return { line, shelfTotal, eligible: false, excludedReason: "excluded_name" };
    return { line, shelfTotal, eligible: true };
  });
  const eligibleSubtotal = round2(states.filter((state) => state.eligible).reduce((sum, state) => sum + state.shelfTotal, 0));
  const base = { rule, eligibleSubtotal, states, discount: 0, rank: 0 };
  if (rule.weekdays?.length && !rule.weekdays.includes(weekday)) {
    return { ...base, skippedReason: "wrong_weekday", rank: 10 };
  }
  if (rule.chains?.length && states.every((state) => state.excludedReason === "other_chain" || state.excludedReason === "no_price")) {
    return { ...base, skippedReason: "wrong_chain", rank: 20 };
  }
  if (!(eligibleSubtotal > 0)) return { ...base, skippedReason: "no_eligible_lines", rank: 40 };
  if (rule.minPurchase != null && eligibleSubtotal + 0.001 < rule.minPurchase) {
    return { ...base, skippedReason: "below_min_purchase", rank: 50 };
  }
  const raw = rule.kind === "percent" ? round2((eligibleSubtotal * rule.amount) / 100) : round2(Math.min(rule.amount, eligibleSubtotal));
  const capped = applyCap(rule, raw);
  return { ...base, discount: capped.discount, capNote: capped.capNote, rank: 100 + capped.discount };
}

function toQuote(evaluation: RuleEval, shelfTotal: number): MethodQuote {
  const weights = evaluation.states.map((state) => (state.eligible ? state.shelfTotal : 0));
  const shares = allocate(evaluation.discount, weights);
  const lines = evaluation.states.map((state, index) => {
    const allocatedDiscount = shares[index] || 0;
    return {
      id: state.line.id,
      store: state.line.store,
      name: state.line.name,
      quantity: state.line.quantity,
      shelfTotal: state.shelfTotal,
      eligible: state.eligible,
      ...(state.excludedReason ? { excludedReason: state.excludedReason } : {}),
      allocatedDiscount,
      netTotal: round2(state.shelfTotal - allocatedDiscount),
    };
  });
  const refund = evaluation.rule.application === "refund" ? evaluation.discount : 0;
  const atRegisterDiscount = evaluation.rule.application === "at_register" ? evaluation.discount : 0;
  return {
    paymentMethod: evaluation.rule.paymentMethod,
    promoId: evaluation.rule.id,
    example: evaluation.rule.example === true,
    application: evaluation.rule.application,
    shelfTotal,
    eligibleSubtotal: evaluation.eligibleSubtotal,
    discount: evaluation.discount,
    refund,
    atRegisterTotal: round2(shelfTotal - atRegisterDiscount),
    netTotal: round2(shelfTotal - evaluation.discount),
    ...(evaluation.skippedReason ? { skippedReason: evaluation.skippedReason } : {}),
    ...(evaluation.capNote ? { capNote: evaluation.capNote } : {}),
    ...(evaluation.rule.note ? { note: evaluation.rule.note } : {}),
    lines,
  };
}

/**
 * Un quote por medio de pago: son alternativas, no se suman.
 * De las reglas de un mismo medio se usa la que deja el descuento más alto.
 * El mínimo y el tope de una compra se miran sobre las líneas elegibles de esa regla.
 */
export function quotePaymentPlan(lines: QuoteLine[], rules: PaymentPromoRule[], on: Date = new Date()): PaymentPlan {
  const weekday = weekdayIndex(on);
  const shelfTotal = round2(lines.reduce((sum, line) => sum + shelfOf(line), 0));
  const methods: string[] = [];
  for (const rule of rules) {
    if (!methods.includes(rule.paymentMethod)) methods.push(rule.paymentMethod);
  }
  const quotes = methods.map((method) => {
    const ranked = rules
      .filter((rule) => rule.paymentMethod === method)
      .map((rule) => evaluateRule(rule, lines, weekday))
      .sort((left, right) => right.rank - left.rank || left.rule.id.localeCompare(right.rule.id));
    const best = ranked[0];
    if (!best) {
      return {
        paymentMethod: method,
        example: false,
        shelfTotal,
        eligibleSubtotal: 0,
        discount: 0,
        refund: 0,
        atRegisterTotal: shelfTotal,
        netTotal: shelfTotal,
        skippedReason: "no_rule",
        lines: [],
      } satisfies MethodQuote;
    }
    return toQuote(best, shelfTotal);
  });
  return {
    shelfTotal,
    example: quotes.some((quote) => quote.example),
    note: "Cada medio de pago es una alternativa: no se acumulan. example true marca números de muestra, no una promo publicada por el sitio. El precio de góndola no cambia.",
    quotes,
  };
}

function withoutMonthCap(rule: PaymentPromoRule): PaymentPromoRule {
  if ((rule.capPeriod || "purchase") !== "month") return rule;
  const next: PaymentPromoRule = { ...rule, capPeriod: "purchase" };
  delete next.cap;
  delete next.monthlyRemainder;
  return next;
}

/**
 * Cada grupo es una compra en una cadena. El mínimo y el tope de una compra no cruzan cadenas.
 * Un tope mensual se aplica una sola vez a la suma de esas compras.
 */
export function quotePurchases(groups: QuoteLine[][], rules: PaymentPromoRule[], on: Date = new Date()): PaymentPlan {
  const lines = groups.flat();
  const shelfTotal = round2(lines.reduce((sum, line) => sum + shelfOf(line), 0));
  const methods: string[] = [];
  for (const rule of rules) {
    if (!methods.includes(rule.paymentMethod)) methods.push(rule.paymentMethod);
  }
  const quotes = methods.map((method) => mergeMethod(method, groups, rules, on, shelfTotal));
  return {
    shelfTotal,
    example: quotes.some((quote) => quote.example),
    note: "Cada cadena es una compra distinta: el mínimo y el tope de una compra no se suman entre tickets. Un tope mensual se aplica una vez a todo el plan. Los medios no se acumulan. example true no es una promo del sitio.",
    quotes,
  };
}

function mergeMethod(
  method: string,
  groups: QuoteLine[][],
  rules: PaymentPromoRule[],
  on: Date,
  shelfTotal: number,
): MethodQuote {
  const methodRules = rules.filter((rule) => rule.paymentMethod === method).map(withoutMonthCap);
  const parts = groups.filter((group) => group.length).map((group) => quotePaymentPlan(group, methodRules, on).quotes[0]);
  const present = parts.filter((part): part is MethodQuote => part != null);
  const applied = present.filter((part) => !part.skippedReason && part.discount > 0);
  let monthLimit: number | undefined;
  for (const part of applied) {
    const rule = rules.find((candidate) => candidate.id === part.promoId);
    if (rule?.capPeriod !== "month") continue;
    const limit = rule.monthlyRemainder ?? rule.cap;
    if (limit == null) continue;
    monthLimit = monthLimit == null ? limit : Math.min(monthLimit, limit);
  }
  const raw = applied.map((part) => part.discount);
  const rawSum = round2(raw.reduce((sum, discount) => sum + discount, 0));
  const capped = monthLimit != null && rawSum > monthLimit;
  const shares = capped ? allocate(monthLimit || 0, raw) : raw;
  const shareByQuote = new Map<MethodQuote, number>();
  applied.forEach((part, index) => shareByQuote.set(part, shares[index] || 0));
  const quotedLines: QuotedLine[] = [];
  let discount = 0;
  let refund = 0;
  let eligibleSubtotal = 0;
  for (const part of present) {
    eligibleSubtotal += part.eligibleSubtotal;
    const allowed = shareByQuote.get(part);
    if (allowed == null) {
      quotedLines.push(...part.lines);
      continue;
    }
    const weights = part.lines.map((line) => (line.eligible ? line.shelfTotal : 0));
    const lineShares = allocate(allowed, weights);
    part.lines.forEach((line, index) => {
      const allocatedDiscount = lineShares[index] || 0;
      quotedLines.push({ ...line, allocatedDiscount, netTotal: round2(line.shelfTotal - allocatedDiscount) });
    });
    discount += allowed;
    if (part.application === "refund") refund += allowed;
  }
  discount = round2(discount);
  refund = round2(refund);
  const skippedReason = applied.length ? undefined : bestSkip(present);
  const capNote = capped
    ? "El tope mensual se aplicó una vez a la suma de las compras de este plan."
    : present.find((part) => part.capNote)?.capNote;
  return {
    paymentMethod: method,
    ...(applied[0]?.promoId ? { promoId: applied[0].promoId } : present[0]?.promoId ? { promoId: present[0].promoId } : {}),
    example: present.some((part) => part.example),
    ...(applied[0]?.application ? { application: applied[0].application } : present[0]?.application ? { application: present[0].application } : {}),
    shelfTotal,
    eligibleSubtotal: round2(eligibleSubtotal),
    discount,
    refund,
    atRegisterTotal: round2(shelfTotal - (discount - refund)),
    netTotal: round2(shelfTotal - discount),
    ...(skippedReason ? { skippedReason } : {}),
    ...(capNote ? { capNote } : {}),
    ...(applied[0]?.note ? { note: applied[0].note } : {}),
    lines: quotedLines,
  };
}

function bestSkip(parts: MethodQuote[]): string | undefined {
  const rank: Record<string, number> = {
    below_min_purchase: 4,
    no_eligible_lines: 3,
    wrong_chain: 2,
    wrong_weekday: 1,
  };
  const reasons = parts.map((part) => part.skippedReason).filter((reason): reason is string => Boolean(reason));
  reasons.sort((left, right) => (rank[right] || 0) - (rank[left] || 0));
  return reasons[0];
}
