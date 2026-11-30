import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  AlertTriangle,
  CalendarClock,
  CirclePause,
  FileSignature,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Wallet,
} from "lucide-react";
import {
  maintenanceAgreementCreateSchema,
  type MaintenanceAgreementCreateInput,
} from "@plexsol/shared";
import { FormField } from "@/components/crud/form-field";
import { ListToolbar } from "@/components/crud/list-toolbar";
import { PageHeader } from "@/components/crud/page-header";
import { PaginationBar } from "@/components/crud/pagination-bar";
import { SummaryCard } from "@/components/crud/summary-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Combobox } from "@/components/ui/combobox";
import { CurrencySelect } from "@/components/ui/currency-select";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { projectsApi } from "@/features/projects/api";
import { fetchReport } from "@/features/reports/api";
import { ApiError } from "@/lib/api";
import { comboboxField } from "@/lib/combobox-field";
import { formatDate, formatMoney, labelize, toDateInputValue } from "@/lib/format";
import { toastError, toastSuccess } from "@/lib/toast";
import { cn } from "@/lib/utils";
import {
  listBillingCycles,
  maintenanceAgreementsApi,
  type BillingCycle,
  type MaintenanceAgreement,
} from "./api";

function currentMonthId() {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

function isDueThisMonth(dueDate: string) {
  const monthId = currentMonthId();
  return dueDate.slice(0, 7) === monthId;
}

const agreementStatusVariant: Record<
  MaintenanceAgreement["status"],
  "success" | "warning" | "muted"
> = {
  ACTIVE: "success",
  PAUSED: "warning",
  ENDED: "muted",
};

const cycleStatusVariant: Record<
  string,
  "success" | "warning" | "danger" | "muted" | "default"
> = {
  PENDING: "warning",
  PARTIALLY_PAID: "default",
  PAID: "success",
  OVERDUE: "danger",
  CANCELLED: "muted",
};

type MaintenanceTab = "agreements" | "cycles";

function MaintenanceTabs({
  active,
  onChange,
}: {
  active: MaintenanceTab;
  onChange: (tab: MaintenanceTab) => void;
}) {
  const tabs: Array<{ id: MaintenanceTab; label: string }> = [
    { id: "agreements", label: "Agreements" },
    { id: "cycles", label: "Billing Cycles" },
  ];

  return (
    <div
      role="tablist"
      aria-label="Maintenance views"
      className="flex flex-wrap gap-1 border-b border-border"
    >
      {tabs.map((tab) => {
        const selected = tab.id === active;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(tab.id)}
            className={cn(
              "relative px-3 py-2.5 text-sm font-medium transition-colors duration-150",
              selected
                ? "text-primary"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {tab.label}
            {selected ? (
              <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-primary" />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

function maintenanceTabFromParam(value: string | null): MaintenanceTab {
  return value === "cycles" ? "cycles" : "agreements";
}

export function MaintenancePage() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [cycleStatus, setCycleStatus] = useState(
    () => searchParams.get("cycleStatus") ?? "all",
  );
  const [page, setPage] = useState(1);
  const [tab, setTab] = useState<MaintenanceTab>(() =>
    maintenanceTabFromParam(searchParams.get("tab")),
  );
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<MaintenanceAgreement | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    const nextTab = maintenanceTabFromParam(searchParams.get("tab"));
    const nextCycleStatus = searchParams.get("cycleStatus") ?? "all";
    setTab((current) => (current === nextTab ? current : nextTab));
    setCycleStatus((current) =>
      current === nextCycleStatus ? current : nextCycleStatus,
    );
  }, [searchParams]);

  const agreementsQuery = useQuery({
    queryKey: ["maintenance-agreements", { search, status, page }],
    queryFn: () =>
      maintenanceAgreementsApi.list({
        page,
        pageSize: 20,
        search: search || undefined,
        status: status === "all" ? undefined : status,
      }),
    enabled: tab === "agreements",
  });

  const cyclesQuery = useQuery({
    queryKey: ["billing-cycles", { page, cycleStatus, search }],
    queryFn: () =>
      listBillingCycles({
        page,
        pageSize: 20,
        search: search || undefined,
        status: cycleStatus === "all" ? undefined : cycleStatus,
      }),
    enabled: tab === "cycles",
  });

  const kpiQueries = useQueries({
    queries: [
      {
        queryKey: ["maintenance-agreements", "count", "ACTIVE"],
        queryFn: () =>
          maintenanceAgreementsApi.list({
            page: 1,
            pageSize: 1,
            status: "ACTIVE",
          }),
        staleTime: 30_000,
      },
      {
        queryKey: ["billing-cycles", "count", "OVERDUE"],
        queryFn: () =>
          listBillingCycles({ page: 1, pageSize: 1, status: "OVERDUE" }),
        staleTime: 30_000,
      },
      {
        queryKey: ["billing-cycles", "kpi", "pending-sample"],
        queryFn: () =>
          listBillingCycles({ page: 1, pageSize: 100, status: "PENDING" }),
        staleTime: 30_000,
      },
      {
        queryKey: ["billing-cycles", "kpi", "partial-sample"],
        queryFn: () =>
          listBillingCycles({
            page: 1,
            pageSize: 100,
            status: "PARTIALLY_PAID",
          }),
        staleTime: 30_000,
      },
    ],
  });

  const reportQuery = useQuery({
    queryKey: ["reports", "maintenance-kpi", currentMonthId()],
    queryFn: () => fetchReport({ preset: "month", month: currentMonthId() }),
    staleTime: 60_000,
  });

  const projectsQuery = useQuery({
    queryKey: ["projects", "options", "DELIVERED"],
    queryFn: () =>
      projectsApi.list({ pageSize: 100, status: "DELIVERED" }),
  });

  const form = useForm<MaintenanceAgreementCreateInput>({
    resolver: zodResolver(maintenanceAgreementCreateSchema) as never,
    defaultValues: {
      projectId: "",
      billingFrequency: "MONTHLY",
      amount: "",
      currencyCode: "ETB",
      startDate: toDateInputValue(new Date()),
      endDate: null,
      status: "ACTIVE",
      notes: "",
      generateCycles: true,
    },
  });

  const saveMutation = useMutation({
    mutationFn: async (values: MaintenanceAgreementCreateInput) => {
      if (editing) {
        return maintenanceAgreementsApi.update(editing.id, {
          billingFrequency: values.billingFrequency,
          amount: values.amount,
          currencyCode: values.currencyCode,
          startDate: values.startDate,
          endDate: values.endDate || null,
          status: values.status,
          notes: values.notes,
        });
      }
      return maintenanceAgreementsApi.create(values);
    },
    onSuccess: async () => {
      toastSuccess(editing ? "Agreement updated" : "Agreement created");
      setFormOpen(false);
      setEditing(null);
      await queryClient.invalidateQueries({
        queryKey: ["maintenance-agreements"],
      });
      await queryClient.invalidateQueries({ queryKey: ["billing-cycles"] });
      await queryClient.invalidateQueries({ queryKey: ["reports"] });
    },
    onError: (error) => {
      setFormError(
        error instanceof ApiError ? error.message : "Unable to save agreement",
      );
    },
  });

  const generateMutation = useMutation({
    mutationFn: (id: string) => maintenanceAgreementsApi.generateCycles(id),
    onSuccess: async (result) => {
      const created = result.data.createdCount;
      toastSuccess(
        created > 0
          ? "Billing cycles generated"
          : "No new billing cycles",
        created > 0
          ? `${created} cycle${created === 1 ? "" : "s"} created`
          : "All periods through today already exist",
      );
      await queryClient.invalidateQueries({
        queryKey: ["maintenance-agreements"],
      });
      await queryClient.invalidateQueries({ queryKey: ["billing-cycles"] });
    },
    onError: (error) => {
      toastError(error);
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({
      id,
      status,
    }: {
      id: string;
      status: MaintenanceAgreement["status"];
    }) => maintenanceAgreementsApi.update(id, { status }),
    onSuccess: async (_data, variables) => {
      toastSuccess(
        variables.status === "PAUSED"
          ? "Agreement paused"
          : variables.status === "ACTIVE"
            ? "Agreement resumed"
            : "Agreement updated",
      );
      await queryClient.invalidateQueries({
        queryKey: ["maintenance-agreements"],
      });
      await queryClient.invalidateQueries({ queryKey: ["billing-cycles"] });
      await queryClient.invalidateQueries({ queryKey: ["reports"] });
    },
    onError: (error) => {
      toastError(error);
    },
  });

  const projects = useMemo(
    () => projectsQuery.data?.data ?? [],
    [projectsQuery.data],
  );
  const agreements = agreementsQuery.data?.data ?? [];
  const cycles = cyclesQuery.data?.data ?? [];

  const activeAgreements = kpiQueries[0]?.data?.meta.total ?? 0;
  const overdueCycles = kpiQueries[1]?.data?.meta.total ?? 0;
  const dueThisMonth = useMemo(() => {
    const pending = kpiQueries[2]?.data?.data ?? [];
    const partial = kpiQueries[3]?.data?.data ?? [];
    return [...pending, ...partial].filter((cycle) =>
      isDueThisMonth(cycle.dueDate),
    ).length;
  }, [kpiQueries]);
  const monthlyRecurring =
    reportQuery.data?.data?.totals.recurringMaintenanceMonthlyEtb ?? null;

  const openCreate = () => {
    setEditing(null);
    setFormError(null);
    form.reset({
      projectId: projects[0]?.id ?? "",
      billingFrequency: "MONTHLY",
      amount: "",
      currencyCode: projects[0]?.currencyCode ?? "ETB",
      startDate: toDateInputValue(new Date()),
      endDate: null,
      status: "ACTIVE",
      notes: "",
      generateCycles: true,
    });
    setFormOpen(true);
  };

  const openEdit = (agreement: MaintenanceAgreement) => {
    setEditing(agreement);
    setFormError(null);
    form.reset({
      projectId: agreement.projectId,
      billingFrequency: agreement.billingFrequency,
      amount: agreement.amount,
      currencyCode: agreement.currencyCode,
      startDate: toDateInputValue(agreement.startDate),
      endDate: agreement.endDate ? toDateInputValue(agreement.endDate) : null,
      status: agreement.status,
      notes: agreement.notes ?? "",
      generateCycles: false,
    });
    setFormOpen(true);
  };

  return (
    <div className="mx-auto max-w-[1400px] space-y-6">
      <PageHeader
        title="Maintenance"
        description="Maintenance agreements, billing cycles, and collections."
        actions={
          <Button type="button" onClick={openCreate}>
            <Plus className="size-5" />
            New Agreement
          </Button>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 xl:gap-5">
        <SummaryCard
          label="Active Agreements"
          value={activeAgreements}
          tone="primary"
          icon={<FileSignature className="size-5" strokeWidth={1.75} />}
        />
        <SummaryCard
          label="Due This Month"
          value={dueThisMonth}
          tone="warning"
          hint="Pending or partially paid"
          icon={<CalendarClock className="size-5" strokeWidth={1.75} />}
        />
        <SummaryCard
          label="Overdue"
          value={overdueCycles}
          tone="danger"
          icon={<AlertTriangle className="size-5" strokeWidth={1.75} />}
        />
        <SummaryCard
          label="Monthly Recurring"
          value={
            monthlyRecurring !== null
              ? formatMoney(monthlyRecurring, "ETB")
              : "—"
          }
          tone="success"
          hint="Normalized to monthly ETB"
          icon={<Wallet className="size-5" strokeWidth={1.75} />}
        />
      </div>

      <MaintenanceTabs
        active={tab}
        onChange={(next) => {
          setTab(next);
          setPage(1);
          setSearchParams(
            (prev) => {
              const params = new URLSearchParams(prev);
              if (next === "agreements") {
                params.delete("tab");
                params.delete("cycleStatus");
              } else {
                params.set("tab", next);
              }
              return params;
            },
            { replace: true },
          );
        }}
      />

      {tab === "agreements" ? (
        <>
          <ListToolbar
            search={search}
            onSearchChange={(value) => {
              setSearch(value);
              setPage(1);
            }}
            searchPlaceholder="Search project, client, or notes…"
            filters={
              <Combobox
                className="w-48"
                value={status}
                onChange={(value) => {
                  setStatus(value);
                  setPage(1);
                }}
                options={[
                  { value: "all", label: "Status: All" },
                  { value: "ACTIVE", label: "Active" },
                  { value: "PAUSED", label: "Paused" },
                  { value: "ENDED", label: "Ended" },
                ]}
                placeholder="Status"
              />
            }
          />

          {agreementsQuery.isLoading ? (
            <div className="flex justify-center py-16">
              <Spinner className="size-8" />
            </div>
          ) : agreements.length === 0 ? (
            <EmptyState
              title="No maintenance agreements"
              description="Create an agreement with an explicit activation date — not tied to project delivery."
              action={
                <Button type="button" onClick={openCreate}>
                  <Plus className="size-5" />
                  New Agreement
                </Button>
              }
            />
          ) : (
            <div className="overflow-hidden rounded-[14px] border border-border bg-card shadow-[var(--shadow-card)]">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-5 md:pl-6">Client</TableHead>
                    <TableHead>Project</TableHead>
                    <TableHead>Billing</TableHead>
                    <TableHead>Amount</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Activated</TableHead>
                    <TableHead className="text-right">Cycles</TableHead>
                    <TableHead className="pr-5 text-right md:pr-6">
                      Actions
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {agreements.map((agreement) => (
                    <AgreementRow
                      key={agreement.id}
                      agreement={agreement}
                      generating={generateMutation.isPending}
                      statusUpdating={statusMutation.isPending}
                      onEdit={() => openEdit(agreement)}
                      onGenerate={() => generateMutation.mutate(agreement.id)}
                      onPause={() =>
                        statusMutation.mutate({
                          id: agreement.id,
                          status: "PAUSED",
                        })
                      }
                      onResume={() =>
                        statusMutation.mutate({
                          id: agreement.id,
                          status: "ACTIVE",
                        })
                      }
                    />
                  ))}
                </TableBody>
              </Table>
              {agreementsQuery.data?.meta ? (
                <div className="border-t border-border px-4 py-3 md:px-6">
                  <PaginationBar
                    page={agreementsQuery.data.meta.page}
                    pageSize={agreementsQuery.data.meta.pageSize}
                    total={agreementsQuery.data.meta.total}
                    onPageChange={setPage}
                  />
                </div>
              ) : null}
            </div>
          )}
        </>
      ) : (
        <>
          <ListToolbar
            search={search}
            onSearchChange={(value) => {
              setSearch(value);
              setPage(1);
            }}
            searchPlaceholder="Search project, client, or notes…"
            filters={
              <Combobox
                className="w-52"
                value={cycleStatus}
                onChange={(value) => {
                  setCycleStatus(value);
                  setPage(1);
                  setSearchParams(
                    (prev) => {
                      const params = new URLSearchParams(prev);
                      params.set("tab", "cycles");
                      if (value === "all") {
                        params.delete("cycleStatus");
                      } else {
                        params.set("cycleStatus", value);
                      }
                      return params;
                    },
                    { replace: true },
                  );
                }}
                options={[
                  { value: "all", label: "Status: All" },
                  { value: "PENDING", label: "Pending" },
                  { value: "PARTIALLY_PAID", label: "Partially paid" },
                  { value: "PAID", label: "Paid" },
                  { value: "OVERDUE", label: "Overdue" },
                  { value: "CANCELLED", label: "Cancelled" },
                ]}
                placeholder="Status"
              />
            }
          />

          {cyclesQuery.isLoading ? (
            <div className="flex justify-center py-16">
              <Spinner className="size-8" />
            </div>
          ) : cycles.length === 0 ? (
            <EmptyState
              title="No billing cycles"
              description={
                search || cycleStatus !== "all"
                  ? "No cycles match your search or filters."
                  : "Active agreements create cycles automatically through today. You can also generate them manually from an agreement."
              }
            />
          ) : (
            <div className="overflow-hidden rounded-[14px] border border-border bg-card shadow-[var(--shadow-card)]">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-5 md:pl-6">Project</TableHead>
                    <TableHead>Period</TableHead>
                    <TableHead>Due</TableHead>
                    <TableHead>Amount</TableHead>
                    <TableHead>Outstanding</TableHead>
                    <TableHead className="pr-5 md:pr-6">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {cycles.map((cycle) => (
                    <CycleRow key={cycle.id} cycle={cycle} />
                  ))}
                </TableBody>
              </Table>
              {cyclesQuery.data?.meta ? (
                <div className="border-t border-border px-4 py-3 md:px-6">
                  <PaginationBar
                    page={cyclesQuery.data.meta.page}
                    pageSize={cyclesQuery.data.meta.pageSize}
                    total={cyclesQuery.data.meta.total}
                    onPageChange={setPage}
                  />
                </div>
              ) : null}
            </div>
          )}
        </>
      )}

      <Dialog
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open);
          if (!open) setEditing(null);
        }}
      >
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {editing ? "Edit maintenance agreement" : "New maintenance agreement"}
            </DialogTitle>
            <DialogDescription>
              {editing
                ? "Changes apply to future billing periods. Existing paid or partial cycles are not rewritten."
                : "Only delivered projects can start maintenance. Activation is explicit — delivery itself never auto-starts billing."}
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={form.handleSubmit((values) => {
              setFormError(null);
              saveMutation.mutate(values);
            })}
            noValidate
          >
            <FormField label="Project" htmlFor="projectId">
              {editing ? (
                <Input
                  id="projectId"
                  value={
                    editing.project
                      ? `${editing.project.name}${
                          editing.project.client?.name
                            ? ` · ${editing.project.client.name}`
                            : ""
                        }`
                      : editing.projectId
                  }
                  disabled
                  readOnly
                />
              ) : (
                <Combobox
                  id="projectId"
                  options={projects.map((project) => ({
                    value: project.id,
                    label: project.name,
                    keywords: project.client?.name,
                  }))}
                  placeholder="Search delivered projects…"
                  emptyText="No delivered projects available"
                  {...comboboxField(form, "projectId")}
                />
              )}
            </FormField>
            <div className="grid gap-4 sm:grid-cols-3">
              <FormField label="Amount" htmlFor="amount">
                <Input id="amount" {...form.register("amount")} />
              </FormField>
              <FormField label="Currency" htmlFor="currencyCode">
                <CurrencySelect
                  id="currencyCode"
                  {...comboboxField(form, "currencyCode")}
                />
              </FormField>
              <FormField label="Frequency" htmlFor="billingFrequency">
                <Combobox
                  id="billingFrequency"
                  options={[
                    { value: "MONTHLY", label: "Monthly" },
                    { value: "YEARLY", label: "Yearly" },
                  ]}
                  placeholder="Frequency"
                  {...comboboxField(form, "billingFrequency")}
                />
              </FormField>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Activation date" htmlFor="startDate">
                <Input
                  id="startDate"
                  type="date"
                  {...form.register("startDate")}
                />
              </FormField>
              <FormField label="End date (optional)" htmlFor="endDate">
                <Input id="endDate" type="date" {...form.register("endDate")} />
              </FormField>
            </div>
            {editing ? (
              <FormField label="Status" htmlFor="status">
                <Combobox
                  id="status"
                  options={[
                    { value: "ACTIVE", label: "Active" },
                    { value: "PAUSED", label: "Paused" },
                    { value: "ENDED", label: "Ended" },
                  ]}
                  placeholder="Status"
                  {...comboboxField(form, "status")}
                />
              </FormField>
            ) : null}
            <FormField label="Notes" htmlFor="notes">
              <Textarea id="notes" {...form.register("notes")} />
            </FormField>
            {formError ? (
              <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {formError}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setFormOpen(false);
                  setEditing(null);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saveMutation.isPending}>
                {saveMutation.isPending ? <Spinner className="size-4" /> : null}
                {editing ? "Save changes" : "Create & generate cycles"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AgreementRow({
  agreement,
  onEdit,
  onGenerate,
  onPause,
  onResume,
  generating,
  statusUpdating,
}: {
  agreement: MaintenanceAgreement;
  onEdit: () => void;
  onGenerate: () => void;
  onPause: () => void;
  onResume: () => void;
  generating: boolean;
  statusUpdating: boolean;
}) {
  const name = agreement.project?.name ?? "agreement";
  const busy = generating || statusUpdating;

  return (
    <TableRow>
      <TableCell className="pl-5 md:pl-6">
        <p className="font-medium text-foreground">
          {agreement.project?.client?.name ?? "—"}
        </p>
      </TableCell>
      <TableCell>
        <Link
          to={`/projects/${agreement.projectId}`}
          className="font-medium text-foreground transition-colors duration-150 hover:text-primary"
        >
          {agreement.project?.name ?? "—"}
        </Link>
      </TableCell>
      <TableCell className="text-sm text-muted-foreground">
        {labelize(agreement.billingFrequency)}
      </TableCell>
      <TableCell className="tabular-nums font-medium">
        {formatMoney(agreement.amount, agreement.currencyCode)}
      </TableCell>
      <TableCell>
        <Badge variant={agreementStatusVariant[agreement.status]}>
          {labelize(agreement.status)}
        </Badge>
      </TableCell>
      <TableCell className="text-sm text-muted-foreground">
        {formatDate(agreement.startDate)}
      </TableCell>
      <TableCell className="text-right tabular-nums font-medium">
        {agreement._count?.billingCycles ?? 0}
      </TableCell>
      <TableCell className="pr-5 text-right md:pr-6">
        <div className="flex justify-end gap-1">
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            disabled={busy || agreement.status === "ENDED"}
            onClick={onEdit}
            aria-label={`Edit ${name}`}
            title={
              agreement.status === "ENDED"
                ? "Ended agreements cannot be edited"
                : "Edit agreement (future cycles only)"
            }
          >
            <Pencil strokeWidth={1.75} />
          </Button>
          {agreement.status === "ACTIVE" ? (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              disabled={busy}
              onClick={onPause}
              aria-label={`Pause ${name}`}
              title="Pause billing (stops new cycles and reminders)"
            >
              <CirclePause strokeWidth={1.75} />
            </Button>
          ) : null}
          {agreement.status === "PAUSED" ? (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              disabled={busy}
              onClick={onResume}
              aria-label={`Resume ${name}`}
              title="Resume billing (catches up cycles through today)"
            >
              <Play strokeWidth={1.75} />
            </Button>
          ) : null}
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            disabled={agreement.status !== "ACTIVE" || busy}
            onClick={onGenerate}
            aria-label={`Generate cycles for ${name}`}
            title={
              agreement.status !== "ACTIVE"
                ? "Only active agreements can generate cycles"
                : "Generate missing cycles now (also runs automatically)"
            }
          >
            <RefreshCw strokeWidth={1.75} />
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}

function CycleRow({ cycle }: { cycle: BillingCycle }) {
  const outstanding = Number(cycle.amount) - Number(cycle.amountAllocated);
  return (
    <TableRow>
      <TableCell className="pl-5 md:pl-6">
        <p className="font-medium text-foreground">
          {cycle.agreement?.project?.name ?? "—"}
        </p>
        <p className="text-xs leading-[18px] text-muted-foreground">
          {cycle.agreement?.project?.client?.name}
        </p>
      </TableCell>
      <TableCell className="text-sm text-muted-foreground">
        {formatDate(cycle.periodStart)} → {formatDate(cycle.periodEnd)}
      </TableCell>
      <TableCell className="text-sm tabular-nums text-muted-foreground">
        {formatDate(cycle.dueDate)}
      </TableCell>
      <TableCell className="tabular-nums font-medium">
        {formatMoney(cycle.amount, cycle.currencyCode)}
      </TableCell>
      <TableCell className="tabular-nums font-medium">
        {formatMoney(
          outstanding > 0 ? String(outstanding) : "0",
          cycle.currencyCode,
        )}
      </TableCell>
      <TableCell className="pr-5 md:pr-6">
        <Badge variant={cycleStatusVariant[cycle.status] ?? "outline"}>
          {labelize(cycle.status)}
        </Badge>
      </TableCell>
    </TableRow>
  );
}
