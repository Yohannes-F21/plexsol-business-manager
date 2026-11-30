import { useEffect, useMemo } from "react";
import { FormField } from "@/components/crud/form-field";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { ExchangeRate } from "@/features/subscriptions/api";

export type FxMode = "cbe" | "manual";

type UsdEtbRateFieldsProps = {
  mode: FxMode;
  onModeChange: (mode: FxMode) => void;
  rates: ExchangeRate[];
  ratesLoading?: boolean;
  exchangeRateId: string;
  onExchangeRateIdChange: (id: string) => void;
  amount: string;
  amountEtb: string;
  onAmountEtbChange: (value: string) => void;
  amountEtbError?: string;
  className?: string;
};

function multiplyAmount(amount: string, rate: string): string {
  const a = Number(amount);
  const r = Number(rate);
  if (!Number.isFinite(a) || !Number.isFinite(r)) return "";
  return (a * r).toFixed(2);
}

export function UsdEtbRateFields({
  mode,
  onModeChange,
  rates,
  ratesLoading,
  exchangeRateId,
  onExchangeRateIdChange,
  amount,
  amountEtb,
  onAmountEtbChange,
  amountEtbError,
  className,
}: UsdEtbRateFieldsProps) {
  const selected = useMemo(
    () => rates.find((rate) => rate.id === exchangeRateId) ?? null,
    [rates, exchangeRateId],
  );

  useEffect(() => {
    if (mode !== "cbe") return;
    if (!selected) return;
    const next = multiplyAmount(amount, selected.rate);
    if (next && next !== amountEtb) {
      onAmountEtbChange(next);
    }
  }, [mode, selected, amount, amountEtb, onAmountEtbChange]);

  useEffect(() => {
    if (mode !== "cbe") return;
    if (exchangeRateId || rates.length === 0) return;
    onExchangeRateIdChange(rates[0]!.id);
  }, [mode, exchangeRateId, rates, onExchangeRateIdChange]);

  return (
    <div className={cn("space-y-4", className)}>
      <div
        role="radiogroup"
        aria-label="USD to ETB conversion"
        className="flex flex-wrap gap-2"
      >
        {(
          [
            { id: "cbe", label: "Use CBE selling rate" },
            { id: "manual", label: "Enter manual ETB amount" },
          ] as const
        ).map((option) => {
          const active = mode === option.id;
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onModeChange(option.id)}
              className={cn(
                "rounded-[10px] border px-3 py-2 text-sm font-medium transition-colors",
                active
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>

      {mode === "cbe" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label="CBE rate (USD → ETB)"
            htmlFor="exchangeRateId"
            hint={
              ratesLoading
                ? "Loading rates…"
                : "Transactional selling · last 30 days"
            }
          >
            <Combobox
              id="exchangeRateId"
              value={exchangeRateId}
              onChange={onExchangeRateIdChange}
              options={
                rates.length
                  ? rates.map((rate) => ({
                      value: rate.id,
                      label: `1 USD = ${rate.rate} ETB (${new Date(rate.effectiveAt).toISOString().slice(0, 10)})`,
                    }))
                  : [{ value: "", label: "No CBE rates yet — sync in Settings" }]
              }
            />
          </FormField>
          <FormField
            label="Amount in ETB"
            htmlFor="amountEtb"
            hint="Calculated from CBE selling rate"
            error={amountEtbError}
          >
            <Input
              id="amountEtb"
              className="tabular-nums"
              value={amountEtb}
              readOnly
            />
          </FormField>
        </div>
      ) : (
        <FormField
          label="Amount in ETB"
          htmlFor="amountEtb"
          hint="Manual conversion — no CBE rate linked"
          error={amountEtbError}
        >
          <Input
            id="amountEtb"
            className="tabular-nums"
            value={amountEtb}
            onChange={(event) => onAmountEtbChange(event.target.value)}
          />
        </FormField>
      )}
    </div>
  );
}
