import { Combobox, type ComboboxProps } from "@/components/ui/combobox";

export const CURRENCY_OPTIONS = [
  { value: "ETB", label: "ETB" },
  { value: "USD", label: "USD" },
] as const;

export type CurrencyCode = (typeof CURRENCY_OPTIONS)[number]["value"];

type CurrencySelectProps = Omit<ComboboxProps, "options">;

export function CurrencySelect(props: CurrencySelectProps) {
  return (
    <Combobox
      options={[...CURRENCY_OPTIONS]}
      placeholder="Select currency"
      {...props}
    />
  );
}
