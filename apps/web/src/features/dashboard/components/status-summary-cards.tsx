import type { LucideIcon } from "lucide-react";
import { ChevronRight, CreditCard, FolderKanban, Wrench } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { StatusSummary } from "../types";

const toneValueClass: Record<StatusSummary["rows"][number]["tone"], string> = {
  default: "text-foreground",
  warning: "text-primary",
  danger: "text-danger",
  success: "text-success",
};

const toneLabelClass: Record<StatusSummary["rows"][number]["tone"], string> = {
  default: "text-muted-foreground",
  warning: "text-primary",
  danger: "text-danger",
  success: "text-success",
};

const iconById: Record<StatusSummary["id"], LucideIcon> = {
  subscriptions: CreditCard,
  maintenance: Wrench,
  projects: FolderKanban,
};

type StatusSummaryCardsProps = {
  summaries: StatusSummary[];
};

export function StatusSummaryCards({ summaries }: StatusSummaryCardsProps) {
  return (
    <div className="grid gap-4 md:grid-cols-3 xl:gap-5">
      {summaries.map((summary) => {
        const Icon = iconById[summary.id];
        return (
          <Card key={summary.id}>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
              <div className="flex items-center gap-2.5">
                <Icon
                  className="size-5 shrink-0 text-primary"
                  strokeWidth={1.75}
                  aria-hidden
                />
                <CardTitle className="text-base font-semibold leading-6">
                  {summary.title}
                </CardTitle>
              </div>
              <ChevronRight
                className="size-5 shrink-0 text-primary"
                strokeWidth={1.75}
                aria-hidden
              />
            </CardHeader>
            <CardContent className="pt-0">
              <div className="grid grid-cols-3 divide-x divide-border">
                {summary.rows.map((row) => (
                  <div
                    key={row.label}
                    className="flex min-w-0 flex-col items-center gap-1 px-2 text-center first:pl-0 last:pr-0"
                  >
                    <span
                      className={cn(
                        "text-2xl font-bold tabular-nums leading-8 tracking-tight",
                        toneValueClass[row.tone],
                      )}
                    >
                      {row.count}
                    </span>
                    <span
                      className={cn(
                        "text-[11px] font-medium leading-4",
                        toneLabelClass[row.tone],
                      )}
                    >
                      {row.label}
                    </span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
