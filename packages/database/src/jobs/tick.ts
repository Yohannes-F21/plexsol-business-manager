import type { PrismaClient } from "@prisma/client";
import { generateCyclesForActiveAgreements } from "../finance/billing-cycles.js";
import { syncCbeUsdEtbRates } from "../finance/cbe-exchange-rates.js";
import {
  claimEmailJobs,
  claimScheduledEvents,
  recoverExpiredLeases,
} from "./claim.js";
import type { EmailTransport } from "./email/transport.js";
import { writeJobLog } from "./logs.js";
import { processEmailJob } from "./process-emails.js";
import { processScheduledEvent } from "./process-events.js";
import {
  scheduleDueSubscriptionReminders,
  scheduleMaintenanceDueReminders,
  scheduleOverduePaymentDrafts,
} from "./schedule-reminders.js";

export type WorkerTickOptions = {
  workerId: string;
  transport: EmailTransport;
  fromAddress: string;
  now?: Date;
  claimLimit?: number;
};

export type WorkerTickResult = {
  recoveredEvents: number;
  recoveredEmails: number;
  generatedCycles: number;
  agreementsProcessed: number;
  scheduledSubscription: number;
  scheduledMaintenanceDue: number;
  scheduledOverdue: number;
  processedEvents: number;
  processedEmails: number;
  cbeRatesUpserted: number;
  cbeRatesPruned: number;
};

export async function runJobsTick(
  db: PrismaClient,
  options: WorkerTickOptions,
): Promise<WorkerTickResult> {
  const now = options.now ?? new Date();
  const limit = options.claimLimit ?? 10;

  const recovered = await recoverExpiredLeases(db, {
    workerId: options.workerId,
    now,
  });

  // Create missing periods through today before scheduling reminders.
  const generated = await generateCyclesForActiveAgreements(db, { asOf: now });

  // Keep a rolling 30-day USD→ETB CBE window (small batch per tick).
  let cbeSync = {
    upserted: 0,
    skippedExisting: 0,
    missingOrEmpty: 0,
    pruned: 0,
    errors: [] as string[],
  };
  try {
    cbeSync = await syncCbeUsdEtbRates(db, {
      asOf: now,
      maxFetches: 5,
    });
  } catch (error) {
    cbeSync.errors.push(
      error instanceof Error ? error.message : "CBE sync failed",
    );
  }

  const scheduledSubscription = await scheduleDueSubscriptionReminders(db);
  const scheduledMaintenanceDue = await scheduleMaintenanceDueReminders(db, {
    asOf: now,
  });
  const scheduledOverdue = await scheduleOverduePaymentDrafts(db, {
    asOf: now,
  });

  const events = await claimScheduledEvents(db, {
    workerId: options.workerId,
    limit,
    now,
  });
  for (const event of events) {
    await processScheduledEvent(db, {
      workerId: options.workerId,
      event,
    });
  }

  const emails = await claimEmailJobs(db, {
    workerId: options.workerId,
    limit,
    now,
  });
  for (const job of emails) {
    await processEmailJob(db, {
      workerId: options.workerId,
      job,
      transport: options.transport,
      fromAddress: options.fromAddress,
    });
  }

  await writeJobLog(db, {
    workerId: options.workerId,
    jobKind: "Scheduler",
    jobId: "tick",
    action: "TICK_COMPLETE",
    detail: {
      recovered,
      generated,
      cbeSync,
      scheduledSubscription,
      scheduledMaintenanceDue,
      scheduledOverdue,
      processedEvents: events.length,
      processedEmails: emails.length,
    },
  });

  return {
    recoveredEvents: recovered.events,
    recoveredEmails: recovered.emails,
    generatedCycles: generated.createdCount,
    agreementsProcessed: generated.agreementsProcessed,
    scheduledSubscription,
    scheduledMaintenanceDue,
    scheduledOverdue,
    processedEvents: events.length,
    processedEmails: emails.length,
    cbeRatesUpserted: cbeSync.upserted,
    cbeRatesPruned: cbeSync.pruned,
  };
}
