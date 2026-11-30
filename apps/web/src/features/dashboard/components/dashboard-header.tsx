import { CircleHelp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import type { DashboardPeriod } from "../types";

type DashboardHeaderProps = {
  periods: DashboardPeriod[];
  selectedPeriodId: string;
  onPeriodChange: (periodId: string) => void;
};

export function DashboardHeader({
  periods,
  selectedPeriodId,
  onPeriodChange,
}: DashboardHeaderProps) {
  const selected =
    periods.find((period) => period.id === selectedPeriodId) ?? periods[0];

  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="space-y-1">
        <h1 className="text-[32px] font-bold leading-10 tracking-tight text-foreground">
          Dashboard
        </h1>
        <p className="max-w-xl text-sm leading-[22px] text-muted-foreground">
          Overview of your subscriptions, maintenance, and finances.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="dashboard-period" className="inline-flex items-center">
          <span className="sr-only">Reporting period</span>
          <Combobox
            id="dashboard-period"
            className="min-w-[148px]"
            value={selected?.id}
            onChange={onPeriodChange}
            options={periods.map((period) => ({
              value: period.id,
              label: period.label,
            }))}
          />
        </label>

        <Button variant="ghost" size="icon" aria-label="Help">
          <CircleHelp className="size-5" strokeWidth={1.75} />
        </Button>
      </div>
    </div>
  );
}
