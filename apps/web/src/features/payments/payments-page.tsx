import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQueries, useQuery } from "@tanstack/react-query";
import {
  CircleDollarSign,
  Eye,
  PieChart,
  Plus,
  Receipt,
  Wallet,
} from "lucide-react";
import { ListToolbar } from "@/components/crud/list-toolbar";
import { PageHeader } from "@/components/crud/page-header";
import { PaginationBar } from "@/components/crud/pagination-bar";
import { SummaryCard } from "@/components/crud/summary-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Combobox } from "@/components/ui/combobox";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { clientsApi } from "@/features/clients/api";
import { fetchReport } from "@/features/reports/api";
import { formatDate, formatMoney } from "@/lib/format";
import { paymentsApi, type ClientPayment } from "./api";

function currentMonthId() {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

function allocationState(payment: ClientPayment) {
  const amount = Number(payment.amount);
  const allocated = Number(payment.amountAllocated);
  if (allocated <= 0) {
    return { label: "Unallocated", variant: "danger" as const, unallocated: amount };
  }
  if (allocated + 0.0001 < amount) {
    return {
      label: "Partial",
      variant: "warning" as const,
      unallocated: Math.max(0, amount - allocated),
    };
  }
  return { label: "Allocated", variant: "success" as const, unallocated: 0 };
}

export function PaymentsPage() {
  const [search, setSearch] = useState("");
  const [clientFilter, setClientFilter] = useState("all");
  const [page, setPage] = useState(1);

  const listQuery = useQuery({
    queryKey: ["payments", { search, clientFilter, page }],
    queryFn: () =>
      paymentsApi.list({
        page,
        pageSize: 20,
        search: search || undefined,
        clientId: clientFilter === "all" ? undefined : clientFilter,
      }),
  });

  const kpiQueries = useQueries({
    queries: [
      {
        queryKey: ["payments", "count", "all"],
        queryFn: () => paymentsApi.list({ page: 1, pageSize: 1 }),
        staleTime: 30_000,
      },
      {
        queryKey: ["payments", "kpi", "sample"],
        queryFn: () => paymentsApi.list({ page: 1, pageSize: 100 }),
        staleTime: 30_000,
      },
    ],
  });

  const reportQuery = useQuery({
    queryKey: ["reports", "payments-kpi", currentMonthId()],
    queryFn: () => fetchReport({ preset: "month", month: currentMonthId() }),
    staleTime: 60_000,
  });

  const clientsQuery = useQuery({
    queryKey: ["clients", "options"],
    queryFn: () => clientsApi.list({ pageSize: 100, isActive: "true" }),
  });

  const clients = useMemo(() => clientsQuery.data?.data ?? [], [clientsQuery.data]);
  const items = listQuery.data?.data ?? [];
  const meta = listQuery.data?.meta;

  const totalReceipts = kpiQueries[0]?.data?.meta.total ?? 0;
  const allocationTotals = useMemo(() => {
    const sample = kpiQueries[1]?.data?.data ?? [];
    let allocatedEtb = 0;
    let unallocatedEtb = 0;
    for (const payment of sample) {
      const allocated = Number(payment.amountAllocated);
      const amount = Number(payment.amount);
      const unallocated = Math.max(0, amount - allocated);
      // Prefer ETB snapshot when present for cross-currency receipts.
      const scale =
        payment.currencyCode === "ETB" || !Number(payment.amountEtb)
          ? 1
          : Number(payment.amountEtb) / Math.max(amount, Number.EPSILON);
      allocatedEtb += allocated * scale;
      unallocatedEtb += unallocated * scale;
    }
    return {
      allocatedEtb,
      unallocatedEtb,
      sampleSize: sample.length,
      truncated: (kpiQueries[1]?.data?.meta.total ?? 0) > sample.length,
    };
  }, [kpiQueries]);

  const outstanding =
    reportQuery.data?.data?.totals.outstandingClientsEtb ?? null;
  const periodIncome = reportQuery.data?.data?.totals.incomeEtb ?? null;
  const periodLabel = reportQuery.data?.data?.period.label ?? "This period";

  return (
    <div className="mx-auto max-w-[1400px] space-y-6">
      <PageHeader
        title="Payments"
        description="Client receipts, allocations, and balances."
        actions={
          <Button asChild>
            <Link to="/payments/new">
              <Plus className="size-5" />
              New Receipt
            </Link>
          </Button>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 xl:gap-5">
        <SummaryCard
          label={`Receipts (${periodLabel})`}
          value={
            periodIncome !== null ? formatMoney(periodIncome, "ETB") : "—"
          }
          tone="primary"
          hint={`${totalReceipts} recorded receipt${totalReceipts === 1 ? "" : "s"}`}
          icon={<Receipt className="size-5" strokeWidth={1.75} />}
        />
        <SummaryCard
          label="Allocated"
          value={formatMoney(
            allocationTotals.allocatedEtb.toFixed(2),
            "ETB",
          )}
          tone="success"
          hint={
            allocationTotals.truncated
              ? `From latest ${allocationTotals.sampleSize} receipts`
              : undefined
          }
          icon={<PieChart className="size-5" strokeWidth={1.75} />}
        />
        <SummaryCard
          label="Unallocated"
          value={formatMoney(
            allocationTotals.unallocatedEtb.toFixed(2),
            "ETB",
          )}
          tone="warning"
          hint={
            allocationTotals.truncated
              ? `From latest ${allocationTotals.sampleSize} receipts`
              : undefined
          }
          icon={<CircleDollarSign className="size-5" strokeWidth={1.75} />}
        />
        <SummaryCard
          label="Outstanding Balances"
          value={
            outstanding !== null ? formatMoney(outstanding, "ETB") : "—"
          }
          tone="danger"
          hint="Across clients (ETB)"
          icon={<Wallet className="size-5" strokeWidth={1.75} />}
        />
      </div>

      <ListToolbar
        search={search}
        onSearchChange={(value) => {
          setSearch(value);
          setPage(1);
        }}
        searchPlaceholder="Search reference, notes, or client…"
        filters={
          <Combobox
            value={clientFilter}
            onChange={(value) => {
              setClientFilter(value);
              setPage(1);
            }}
            className="w-48"
            options={[
              { value: "all", label: "All clients" },
              ...clients.map((client) => ({
                value: client.id,
                label: client.name,
              })),
            ]}
          />
        }
      />

      {listQuery.isLoading ? (
        <div className="flex justify-center py-16">
          <Spinner className="size-8" />
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title="No payments yet"
          description="Record a client receipt, then allocate it to obligations."
          action={
            <Button asChild>
              <Link to="/payments/new">
                <Plus className="size-5" />
                New Receipt
              </Link>
            </Button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-[14px] border border-border bg-card shadow-[var(--shadow-card)]">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-5 md:pl-6">Date</TableHead>
                <TableHead>Receipt</TableHead>
                <TableHead>Client</TableHead>
                <TableHead>Amount</TableHead>
                <TableHead>Allocated</TableHead>
                <TableHead>Unallocated</TableHead>
                <TableHead>Method</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="pr-5 text-right md:pr-6">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((payment) => {
                const state = allocationState(payment);
                const receiptLabel =
                  payment.reference?.trim() ||
                  `RCPT-${payment.id.slice(0, 8).toUpperCase()}`;
                return (
                  <TableRow key={payment.id}>
                    <TableCell className="pl-5 text-sm tabular-nums text-muted-foreground md:pl-6">
                      {formatDate(payment.paidAt)}
                    </TableCell>
                    <TableCell>
                      <Link
                        to={`/payments/${payment.id}`}
                        className="font-medium text-foreground transition-colors duration-150 hover:text-primary"
                      >
                        {receiptLabel}
                      </Link>
                    </TableCell>
                    <TableCell className="font-medium text-foreground">
                      {payment.client?.name ?? "Unknown client"}
                    </TableCell>
                    <TableCell className="tabular-nums font-medium">
                      {formatMoney(payment.amount, payment.currencyCode)}
                      {payment.currencyCode !== "ETB" ? (
                        <p className="text-xs font-normal text-muted-foreground">
                          {formatMoney(payment.amountEtb, "ETB")}
                        </p>
                      ) : null}
                    </TableCell>
                    <TableCell className="tabular-nums text-muted-foreground">
                      {formatMoney(
                        payment.amountAllocated,
                        payment.currencyCode,
                      )}
                    </TableCell>
                    <TableCell className="tabular-nums font-medium">
                      {formatMoney(
                        String(state.unallocated),
                        payment.currencyCode,
                      )}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {payment.paymentMethod?.name ?? "—"}
                    </TableCell>
                    <TableCell>
                      <Badge variant={state.variant}>{state.label}</Badge>
                    </TableCell>
                    <TableCell className="pr-5 text-right md:pr-6">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        asChild
                        title="View payment"
                        aria-label={`View ${receiptLabel}`}
                      >
                        <Link to={`/payments/${payment.id}`}>
                          <Eye strokeWidth={1.75} />
                        </Link>
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          {meta ? (
            <div className="border-t border-border px-4 py-3 md:px-6">
              <PaginationBar
                page={meta.page}
                pageSize={meta.pageSize}
                total={meta.total}
                onPageChange={setPage}
              />
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
