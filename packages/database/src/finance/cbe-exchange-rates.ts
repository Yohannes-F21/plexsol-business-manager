import { setDefaultResultOrder } from "node:dns";
import https from "node:https";
import { Prisma, type PrismaClient } from "@prisma/client";
import { addCalendarDays, startOfUtcDay, utcParts } from "./dates.js";

type Db = PrismaClient;

export const CBE_SOURCE = "cbe";
export const CBE_RETENTION_DAYS = 30;
export const CBE_API_BASE =
  "https://combanketh.et/cbeapi/daily-exchange-rates";

/** Prefer IPv4 — CBE/IPv6 paths often fail from Node while browsers succeed. */
try {
  setDefaultResultOrder("ipv4first");
} catch {
  // Older Node without setDefaultResultOrder — ignore.
}

const CBE_BROWSER_HEADERS = {
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "en-US,en;q=0.9",
  Referer: "https://combanketh.et/",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
} as const;

/**
 * CBE serves an incomplete TLS chain that Node rejects (UNABLE_TO_VERIFY_LEAF_SIGNATURE)
 * while browsers/Postman succeed. Scope the relaxation to this host only.
 */
const cbeHttpsAgent = new https.Agent({
  rejectUnauthorized: false,
  keepAlive: true,
});

/** CBE transactional selling rate — ETB per 1 USD. */
export type CbeUsdRate = {
  date: string;
  rate: string;
  cashBuying?: number;
  cashSelling?: number;
  transactionalBuying?: number;
  transactionalSelling: number;
};

export type CbeSyncResult = {
  upserted: number;
  skippedExisting: number;
  missingOrEmpty: number;
  pruned: number;
  errors: string[];
};

function dateKey(date: Date): string {
  const { year, month, day } = utcParts(startOfUtcDay(date));
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function rateToDecimalString(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid CBE rate value: ${value}`);
  }
  return value.toFixed(8);
}

type CbeDayPayload = {
  Date?: string;
  date?: string;
  ExchangeRate?: Array<Record<string, unknown>>;
  exchangeRate?: Array<Record<string, unknown>>;
};

function normalizeDayPayload(raw: unknown): CbeDayPayload | null {
  if (Array.isArray(raw)) {
    return (raw[0] as CbeDayPayload | undefined) ?? null;
  }
  if (raw && typeof raw === "object") {
    return raw as CbeDayPayload;
  }
  return null;
}

function extractUsdSelling(day: CbeDayPayload): CbeUsdRate | null {
  const date = String(day.Date ?? day.date ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;

  const rates = day.ExchangeRate ?? day.exchangeRate ?? [];
  const usd = rates.find((row) => {
    const currency = row.currency as
      | { CurrencyCode?: string; currencyCode?: string }
      | undefined;
    const code = currency?.CurrencyCode ?? currency?.currencyCode;
    return String(code ?? "").toUpperCase() === "USD";
  });
  if (!usd) return null;

  const selling = Number(
    usd.transactionalSelling ?? usd.cashSelling ?? usd.TransactionSelling,
  );
  if (!Number.isFinite(selling) || selling <= 0) return null;

  return {
    date,
    rate: rateToDecimalString(selling),
    cashBuying:
      typeof usd.cashBuying === "number" ? usd.cashBuying : undefined,
    cashSelling:
      typeof usd.cashSelling === "number" ? usd.cashSelling : undefined,
    transactionalBuying:
      typeof usd.transactionalBuying === "number"
        ? usd.transactionalBuying
        : undefined,
    transactionalSelling: selling,
  };
}

function formatFetchError(error: unknown, date: string): Error {
  if (!(error instanceof Error)) {
    return new Error(`CBE fetch failed for ${date}`);
  }
  const cause =
    "cause" in error && error.cause instanceof Error
      ? error.cause
      : error;
  const code =
    typeof cause === "object" &&
    cause &&
    "code" in cause &&
    typeof (cause as { code?: unknown }).code === "string"
      ? (cause as { code: string }).code
      : undefined;
  const detail = code ? `${cause.message} (${code})` : cause.message;
  return new Error(`CBE fetch failed for ${date}: ${detail}`);
}

/** Low-level HTTPS GET scoped to CBE (IPv4 + relaxed leaf verification). */
export function httpsGetCbeJson(url: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        agent: cbeHttpsAgent,
        family: 4,
        headers: CBE_BROWSER_HEADERS,
        timeout: 20_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
        });
        res.on("end", () => {
          const body = Buffer.concat(chunks).toString("utf8");
          const status = res.statusCode ?? 0;
          if (status < 200 || status >= 300) {
            reject(
              new Error(
                `CBE API HTTP ${status}: ${body.slice(0, 180).replace(/\s+/g, " ")}`,
              ),
            );
            return;
          }
          try {
            resolve(JSON.parse(body) as unknown);
          } catch {
            reject(
              new Error(
                `CBE API returned non-JSON (${status}): ${body.slice(0, 120)}`,
              ),
            );
          }
        });
      },
    );
    req.on("timeout", () => {
      req.destroy(new Error("CBE API request timed out"));
    });
    req.on("error", (error) => {
      reject(error);
    });
  });
}

export async function fetchCbeUsdRateForDate(
  date: string,
  fetchImpl?: (url: string) => Promise<unknown>,
): Promise<CbeUsdRate | null> {
  const url = `${CBE_API_BASE}/?_limit=1&Date=${encodeURIComponent(date)}`;
  try {
    const json = fetchImpl
      ? await fetchImpl(url)
      : await httpsGetCbeJson(url);
    const day = normalizeDayPayload(json);
    if (!day) return null;
    return extractUsdSelling(day);
  } catch (error) {
    throw formatFetchError(error, date);
  }
}

async function ensureUsdCurrency(db: Db) {
  await db.currency.upsert({
    where: { code: "USD" },
    update: { isActive: true },
    create: {
      code: "USD",
      name: "US Dollar",
      symbol: "$",
      decimalPlaces: 2,
      isActive: true,
    },
  });
  await db.currency.upsert({
    where: { code: "ETB" },
    update: { isActive: true },
    create: {
      code: "ETB",
      name: "Ethiopian Birr",
      symbol: "Br",
      decimalPlaces: 2,
      isReporting: true,
      isActive: true,
    },
  });
}

async function upsertCbeRate(
  db: Db,
  rate: CbeUsdRate,
): Promise<"created" | "exists"> {
  const effectiveAt = startOfUtcDay(new Date(`${rate.date}T00:00:00.000Z`));
  try {
    await db.exchangeRate.create({
      data: {
        fromCurrencyCode: "USD",
        toCurrencyCode: "ETB",
        rate: rate.rate,
        effectiveAt,
        source: CBE_SOURCE,
      },
    });
    return "created";
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return "exists";
    }
    throw error;
  }
}

/**
 * Sync USD→ETB CBE transactional selling rates for the rolling retention window,
 * then prune older CBE rows.
 */
export async function syncCbeUsdEtbRates(
  db: Db,
  input?: {
    asOf?: Date;
    retentionDays?: number;
    /** Max missing days to fetch in one call (worker uses a small batch). */
    maxFetches?: number;
    /** Optional override for tests (receives full URL, returns parsed JSON). */
    fetchImpl?: (url: string) => Promise<unknown>;
  },
): Promise<CbeSyncResult> {
  const asOf = startOfUtcDay(input?.asOf ?? new Date());
  const retentionDays = input?.retentionDays ?? CBE_RETENTION_DAYS;
  const maxFetches = input?.maxFetches ?? retentionDays;
  const fetchImpl = input?.fetchImpl;

  await ensureUsdCurrency(db);

  const windowStart = addCalendarDays(asOf, -(retentionDays - 1));
  const wantedDates: string[] = [];
  for (let i = 0; i < retentionDays; i += 1) {
    wantedDates.push(dateKey(addCalendarDays(windowStart, i)));
  }

  const existing = await db.exchangeRate.findMany({
    where: {
      fromCurrencyCode: "USD",
      toCurrencyCode: "ETB",
      source: CBE_SOURCE,
      effectiveAt: { gte: windowStart },
    },
    select: { effectiveAt: true },
  });
  const existingKeys = new Set(existing.map((row) => dateKey(row.effectiveAt)));

  const missing = wantedDates.filter((key) => !existingKeys.has(key));
  // Prefer newest missing days first (today, yesterday, …).
  missing.reverse();

  const result: CbeSyncResult = {
    upserted: 0,
    skippedExisting: existingKeys.size,
    missingOrEmpty: 0,
    pruned: 0,
    errors: [],
  };

  const toFetch = missing.slice(0, maxFetches);
  for (const date of toFetch) {
    try {
      const rate = await fetchCbeUsdRateForDate(date, fetchImpl);
      if (!rate) {
        result.missingOrEmpty += 1;
        continue;
      }
      const status = await upsertCbeRate(db, rate);
      if (status === "created") result.upserted += 1;
      else result.skippedExisting += 1;
    } catch (error) {
      result.errors.push(
        error instanceof Error ? error.message : `Failed ${date}`,
      );
    }
  }

  const pruneBefore = addCalendarDays(asOf, -(retentionDays - 1));
  const pruned = await db.exchangeRate.deleteMany({
    where: {
      source: CBE_SOURCE,
      effectiveAt: { lt: pruneBefore },
    },
  });
  result.pruned = pruned.count;

  return result;
}
