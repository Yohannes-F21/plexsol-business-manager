import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useFieldArray, useForm } from "react-hook-form";
import { ArrowLeft, Plus, Trash2 } from "lucide-react";
import {
  clientPaymentCreateSchema,
  type ClientPaymentCreateInput,
} from "@plexsol/shared";
import { z } from "zod";
import { FormField } from "@/components/crud/form-field";
import { PageHeader } from "@/components/crud/page-header";
import {
  UsdEtbRateFields,
  type FxMode,
} from "@/components/fx/usd-etb-rate-fields";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Combobox } from "@/components/ui/combobox";
import { CurrencySelect } from "@/components/ui/currency-select";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { clientsApi } from "@/features/clients/api";
import { paymentMethodsApi } from "@/features/payment-methods/api";
import { listExchangeRates } from "@/features/subscriptions/api";
import { ApiError } from "@/lib/api";
import { comboboxField } from "@/lib/combobox-field";
import { formatDate, formatMoney, toDateInputValue } from "@/lib/format";
import { toastError, toastSuccess } from "@/lib/toast";
import {
  allocatePaymentBatch,
  getClientBalances,
  paymentsApi,
} from "./api";

const allocationLineSchema = z.object({
  amount: z.string(),
  targetType: z.enum(["project", "cycle"]),
  targetId: z.string(),
});

const newPaymentFormSchema = clientPaymentCreateSchema.and(
  z.object({
    allocationLines: z.array(allocationLineSchema).default([]),
  }),
);

type NewPaymentForm = z.infer<typeof newPaymentFormSchema>;
type AllocateLine = z.infer<typeof allocationLineSchema>;

function cleanReceiptValues(
  values: NewPaymentForm,
  fxMode: FxMode,
): NewPaymentForm {
  const currency = (values.currencyCode || "ETB").toUpperCase();
  const useCbe = currency !== "ETB" && fxMode === "cbe";
  return {
    ...values,
    amountEtb: values.amountEtb?.trim() ? values.amountEtb : undefined,
    reference: values.reference?.trim() ? values.reference : null,
    notes: values.notes?.trim() ? values.notes : null,
    exchangeRateId: useCbe ? values.exchangeRateId || null : null,
    paymentMethodId: values.paymentMethodId || null,
  };
}

function hasAllocationIntent(lines: AllocateLine[]) {
  return lines.some(
    (line) => line.amount.trim().length > 0 || line.targetId.trim().length > 0,
  );
}

function buildAllocations(lines: AllocateLine[]) {
  const filled = lines.filter(
    (line) => line.amount.trim().length > 0 && line.targetId.trim().length > 0,
  );
  if (filled.length === 0) {
    throw new Error("Add at least one complete allocation line, or clear them");
  }
  const incomplete = lines.some(
    (line) =>
      (line.amount.trim().length > 0) !== (line.targetId.trim().length > 0),
  );
  if (incomplete) {
    throw new Error("Each allocation line needs both an amount and a target");
  }
  return filled.map((line) =>
    line.targetType === "project"
      ? { amount: line.amount, projectId: line.targetId }
      : { amount: line.amount, billingCycleId: line.targetId },
  );
}

export function PaymentNewPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const [fxMode, setFxMode] = useState<FxMode>("cbe");

  const clientsQuery = useQuery({
    queryKey: ["clients", "options"],
    queryFn: () => clientsApi.list({ pageSize: 100, isActive: "true" }),
  });

  const methodsQuery = useQuery({
    queryKey: ["payment-methods"],
    queryFn: () => paymentMethodsApi.list({ pageSize: 100 }),
  });

  const form = useForm<NewPaymentForm>({
    defaultValues: {
      clientId: "",
      amount: "",
      currencyCode: "ETB",
      amountEtb: undefined,
      exchangeRateId: null,
      paymentMethodId: null,
      paidAt: toDateInputValue(new Date()),
      reference: "",
      notes: "",
      allocationLines: [{ amount: "", targetType: "project", targetId: "" }],
    },
  });

  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: "allocationLines",
  });

  const clientId = form.watch("clientId");
  const currency = (form.watch("currencyCode") || "ETB").toUpperCase();
  const needsFx = currency !== "ETB";

  const ratesQuery = useQuery({
    queryKey: ["exchange-rates", "USD", "ETB"],
    queryFn: () =>
      listExchangeRates({
        fromCurrencyCode: "USD",
        toCurrencyCode: "ETB",
        pageSize: 30,
      }),
    enabled: needsFx,
  });
  const cbeRates = useMemo(
    () =>
      (ratesQuery.data?.data ?? []).filter(
        (rate) => (rate.source ?? "").toLowerCase() === "cbe",
      ),
    [ratesQuery.data],
  );

  const balancesQuery = useQuery({
    queryKey: ["balances", clientId],
    queryFn: () => getClientBalances(clientId),
    enabled: Boolean(clientId),
  });

  const clients = useMemo(
    () => clientsQuery.data?.data ?? [],
    [clientsQuery.data],
  );
  const methods = useMemo(
    () => (methodsQuery.data?.data ?? []).filter((method) => method.isActive),
    [methodsQuery.data],
  );
  const balances = balancesQuery.data?.data;
  const projects = useMemo(
    () =>
      (balances?.projects ?? []).filter(
        (project) =>
          project.currencyCode === currency && Number(project.outstanding) > 0,
      ),
    [balances, currency],
  );
  const cycles = useMemo(
    () =>
      (balances?.billingCycles ?? []).filter(
        (cycle) =>
          cycle.currencyCode === currency && Number(cycle.outstanding) > 0,
      ),
    [balances, currency],
  );

  const saveMutation = useMutation({
    mutationFn: async (values: NewPaymentForm) => {
      const { allocationLines, ...receipt } = values;
      const wantAllocate = hasAllocationIntent(allocationLines);
      const allocations = wantAllocate
        ? buildAllocations(allocationLines)
        : [];

      const created = await paymentsApi.create({
        ...(receipt as ClientPaymentCreateInput),
        currencyCode: receipt.currencyCode?.toUpperCase() ?? "ETB",
        amountEtb:
          (receipt.currencyCode ?? "ETB").toUpperCase() === "ETB"
            ? undefined
            : receipt.amountEtb || undefined,
        exchangeRateId:
          (receipt.currencyCode ?? "ETB").toUpperCase() === "ETB"
            ? null
            : receipt.exchangeRateId || null,
      });

      const paymentId = created.data.id;
      let allocated = false;
      let allocateError: string | null = null;
      if (wantAllocate) {
        try {
          await allocatePaymentBatch(paymentId, allocations);
          allocated = true;
        } catch (error) {
          allocateError =
            error instanceof ApiError || error instanceof Error
              ? error.message
              : "Allocation failed after receipt was saved";
        }
      }
      return { paymentId, allocated, allocateError };
    },
    onSuccess: async (result) => {
      if (result.allocateError) {
        toastError(result.allocateError);
        toastSuccess("Payment recorded", "Allocate the remainder on the detail page");
      } else {
        toastSuccess(
          result.allocated
            ? "Payment recorded and allocated"
            : "Payment recorded",
        );
      }
      await queryClient.invalidateQueries({ queryKey: ["payments"] });
      await queryClient.invalidateQueries({ queryKey: ["reports"] });
      await queryClient.invalidateQueries({ queryKey: ["balances"] });
      navigate(`/payments/${result.paymentId}`);
    },
    onError: (error) => {
      setFormError(
        error instanceof ApiError || error instanceof Error
          ? error.message
          : "Unable to record payment",
      );
      toastError(error);
    },
  });

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-start gap-3">
        <Button asChild variant="ghost" size="icon" className="mt-1 shrink-0">
          <Link to="/payments" aria-label="Back to payments">
            <ArrowLeft className="size-5" strokeWidth={1.75} />
          </Link>
        </Button>
        <PageHeader
          title="New receipt"
          description="Record client income. Optionally allocate to projects or billing cycles now."
        />
      </div>

      <form
        className="space-y-6"
        onSubmit={form.handleSubmit((values) => {
          setFormError(null);
          const cleaned = cleanReceiptValues(values, fxMode);
          const parsed = newPaymentFormSchema.safeParse(cleaned);
          if (!parsed.success) {
            const message =
              parsed.error.issues[0]?.message ?? "Check the form and try again";
            setFormError(message);
            return;
          }
          saveMutation.mutate(parsed.data);
        })}
        noValidate
      >
        <Card>
          <CardHeader>
            <CardTitle className="text-base font-semibold">Receipt</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 pt-0">
            <FormField
              label="Client"
              htmlFor="clientId"
              error={form.formState.errors.clientId?.message}
            >
              <Combobox
                id="clientId"
                {...comboboxField(form, "clientId")}
                options={[
                  { value: "", label: "Select client" },
                  ...clients.map((client) => ({
                    value: client.id,
                    label: client.name,
                  })),
                ]}
              />
            </FormField>
            <div className="grid gap-4 sm:grid-cols-3">
              <FormField
                label="Amount"
                htmlFor="amount"
                error={form.formState.errors.amount?.message}
              >
                <Input id="amount" {...form.register("amount")} />
              </FormField>
              <FormField label="Currency" htmlFor="currencyCode">
                <CurrencySelect
                  id="currencyCode"
                  {...comboboxField(form, "currencyCode")}
                />
              </FormField>
              <FormField label="Paid on" htmlFor="paidAt">
                <Input id="paidAt" type="date" {...form.register("paidAt")} />
              </FormField>
            </div>
            {needsFx ? (
              <UsdEtbRateFields
                mode={fxMode}
                onModeChange={(mode) => {
                  setFxMode(mode);
                  if (mode === "manual") {
                    form.setValue("exchangeRateId", null, {
                      shouldDirty: true,
                    });
                  }
                }}
                rates={cbeRates}
                ratesLoading={ratesQuery.isLoading}
                exchangeRateId={form.watch("exchangeRateId") ?? ""}
                onExchangeRateIdChange={(id) =>
                  form.setValue("exchangeRateId", id || null, {
                    shouldDirty: true,
                    shouldValidate: true,
                  })
                }
                amount={form.watch("amount") ?? ""}
                amountEtb={form.watch("amountEtb") ?? ""}
                onAmountEtbChange={(value) =>
                  form.setValue("amountEtb", value, {
                    shouldDirty: true,
                    shouldValidate: true,
                  })
                }
                amountEtbError={form.formState.errors.amountEtb?.message}
              />
            ) : null}
            <FormField label="Payment method" htmlFor="paymentMethodId">
              <Combobox
                id="paymentMethodId"
                value={form.watch("paymentMethodId") ?? ""}
                onChange={(value) =>
                  form.setValue("paymentMethodId", value || null, {
                    shouldDirty: true,
                    shouldValidate: true,
                  })
                }
                onBlur={() => void form.trigger("paymentMethodId")}
                options={[
                  { value: "", label: "Unspecified" },
                  ...methods.map((method) => ({
                    value: method.id,
                    label: method.name,
                  })),
                ]}
              />
            </FormField>
            <FormField label="Reference" htmlFor="reference">
              <Input id="reference" {...form.register("reference")} />
            </FormField>
            <FormField label="Notes" htmlFor="notes">
              <Textarea id="notes" {...form.register("notes")} />
            </FormField>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base font-semibold">
              Allocate now (optional)
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 pt-0">
            <p className="text-sm text-muted-foreground">
              Leave blank to save an unallocated receipt. You can allocate later
              from the payment detail page.
            </p>
            {!clientId ? (
              <p className="rounded-[10px] bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                Select a client to load outstanding projects and billing cycles.
              </p>
            ) : balancesQuery.isLoading ? (
              <div className="flex justify-center py-6">
                <Spinner className="size-6" />
              </div>
            ) : (
              <>
                {fields.map((field, index) => {
                  const targetType = form.watch(
                    `allocationLines.${index}.targetType`,
                  );
                  return (
                    <div
                      key={field.id}
                      className="grid gap-3 rounded-[14px] border border-border bg-muted/30 p-4 sm:grid-cols-[1fr_1.4fr_1fr_auto]"
                    >
                      <FormField label="Type" htmlFor={`type-${index}`}>
                        <Combobox
                          id={`type-${index}`}
                          {...comboboxField(
                            form,
                            `allocationLines.${index}.targetType`,
                          )}
                          options={[
                            { value: "project", label: "Project" },
                            { value: "cycle", label: "Billing cycle" },
                          ]}
                        />
                      </FormField>
                      <FormField label="Target" htmlFor={`target-${index}`}>
                        <Combobox
                          id={`target-${index}`}
                          {...comboboxField(
                            form,
                            `allocationLines.${index}.targetId`,
                          )}
                          options={[
                            { value: "", label: "Select…" },
                            ...(targetType === "project"
                              ? projects.map((project) => ({
                                  value: project.projectId,
                                  label: `${project.name} · due ${formatMoney(
                                    project.outstanding,
                                    project.currencyCode,
                                  )}`,
                                }))
                              : cycles.map((cycle) => ({
                                  value: cycle.cycleId,
                                  label: `${cycle.projectName} · ${formatDate(
                                    cycle.periodStart,
                                  )} · due ${formatMoney(
                                    cycle.outstanding,
                                    cycle.currencyCode,
                                  )}`,
                                }))),
                          ]}
                        />
                      </FormField>
                      <FormField label="Amount" htmlFor={`amount-${index}`}>
                        <Input
                          id={`amount-${index}`}
                          {...form.register(
                            `allocationLines.${index}.amount`,
                          )}
                        />
                      </FormField>
                      <div className="flex items-end">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={fields.length === 1}
                          onClick={() => remove(index)}
                          aria-label="Remove line"
                        >
                          <Trash2 className="size-5" strokeWidth={1.75} />
                        </Button>
                      </div>
                    </div>
                  );
                })}
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    append({
                      amount: "",
                      targetType: "project",
                      targetId: "",
                    })
                  }
                >
                  <Plus className="size-5" />
                  Add line
                </Button>
              </>
            )}

            {balances && clientId ? (
              <div className="grid gap-6 border-t border-border pt-4 md:grid-cols-2">
                <div>
                  <h3 className="mb-3 text-sm font-medium text-muted-foreground">
                    Outstanding projects
                  </h3>
                  {balances.projects.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No project balances.
                    </p>
                  ) : (
                    <ul className="space-y-2.5 text-sm">
                      {balances.projects.map((project) => (
                        <li
                          key={project.projectId}
                          className="flex justify-between gap-3"
                        >
                          <span className="font-medium text-foreground">
                            {project.name}
                          </span>
                          <span className="tabular-nums text-muted-foreground">
                            {formatMoney(
                              project.outstanding,
                              project.currencyCode,
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <h3 className="mb-3 text-sm font-medium text-muted-foreground">
                    Outstanding billing cycles
                  </h3>
                  {balances.billingCycles.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No billing cycle balances.
                    </p>
                  ) : (
                    <ul className="space-y-2.5 text-sm">
                      {balances.billingCycles.map((cycle) => (
                        <li
                          key={cycle.cycleId}
                          className="flex justify-between gap-3"
                        >
                          <span className="font-medium text-foreground">
                            {cycle.projectName} · {formatDate(cycle.dueDate)}
                          </span>
                          <span className="tabular-nums text-muted-foreground">
                            {formatMoney(
                              cycle.outstanding,
                              cycle.currencyCode,
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>

        {formError ? (
          <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {formError}
          </p>
        ) : null}

        <div className="flex flex-wrap justify-end gap-2">
          <Button asChild type="button" variant="outline">
            <Link to="/payments">Cancel</Link>
          </Button>
          <Button type="submit" disabled={saveMutation.isPending}>
            {saveMutation.isPending ? <Spinner className="size-4" /> : null}
            Save receipt
          </Button>
        </div>
      </form>
    </div>
  );
}
