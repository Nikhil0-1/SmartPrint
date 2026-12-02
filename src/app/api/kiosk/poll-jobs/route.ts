import { NextResponse } from 'next/server';
import { store } from '@/lib/store';
import {
  dbClaimNextPrintJob,
  dbGetPrinter,
  dbGetPrinters,
  dbSelectBestPrinterForJob,
  dbUpdatePrintJobConfig,
  dbEnqueuePrintJob,
} from '@/lib/db';
import { isSupabaseConfigured } from '@/lib/supabase';
import { authenticateDeviceRequest } from '@/lib/deviceAuth';

export async function POST(request: Request) {
  try {
    // 1. Authoritative Device Authentication
    const auth = await authenticateDeviceRequest(request);
    if (!auth.authenticated) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { kiosk } = auth;
    const kioskId = kiosk.id;

    // 2. Check Maintenance Mode
    if (kiosk.maintenance_mode || kiosk.status === 'MAINTENANCE') {
      return NextResponse.json({ success: true, jobs: [], maintenance_mode: true });
    }

    // Parse optional busy_queues reported by Raspberry Pi concurrent workers
    let busyQueues: Set<string> = new Set();
    try {
      const reqBody = await request.json();
      if (Array.isArray(reqBody?.busy_queues)) {
        busyQueues = new Set(reqBody.busy_queues.map((q: unknown) => String(q).toLowerCase()));
      }
    } catch {
      // Body is optional
    }

    // 3. ATOMIC DUAL-PRINTER FIFO QUEUE CLAIMING FROM DATABASE
    // Allows up to 1 concurrent job per idle READY printer on the kiosk
    const kioskPrinters = await dbGetPrinters(undefined, kioskId);
    const idleReadyPrinters = kioskPrinters.filter(
      (p) => p.enabled && p.status === 'READY' && !busyQueues.has((p.cups_queue_name || '').toLowerCase())
    );
    const maxDispatch = Math.max(1, Math.min(idleReadyPrinters.length || 1, 4));
    const workerId = `worker_${kioskId}_${Date.now()}`;
    const dispatchedJobs: Record<string, unknown>[] = [];
    const deferredJobIds: string[] = [];

    for (let slot = 0; slot < maxDispatch; slot++) {
      const claimedJob = await dbClaimNextPrintJob(kioskId, workerId, 90);
      if (!claimedJob) break;

      let cupsQueueName = 'PANTUM_M7100DW';
      let resolvedPrinterId = claimedJob.printer_id;
      let assignedPrinter = resolvedPrinterId ? await dbGetPrinter(resolvedPrinterId) : null;

      if (assignedPrinter) {
        cupsQueueName = assignedPrinter.cups_queue_name;
      }

      // Check if assigned printer is currently busy in a Pi worker thread or unavailable
      const isAssignedBusy = busyQueues.has(cupsQueueName.toLowerCase());
      const isAssignedUnavailable = !assignedPrinter || !assignedPrinter.enabled || ['OFFLINE', 'STOPPED', 'ERROR', 'PAPER_OUT', 'TONER_EMPTY'].includes(assignedPrinter.status);

      if (isAssignedBusy || isAssignedUnavailable) {
        // Look for an idle READY compatible printer on this kiosk for immediate load balancing
        const isJobColor = Boolean(claimedJob.is_color);
        const isJobDuplex = Boolean(claimedJob.is_duplex);
        const idleCompatible = idleReadyPrinters.find(
          (p) =>
            !busyQueues.has((p.cups_queue_name || '').toLowerCase()) &&
            (!isJobColor || p.supports_color) &&
            (!isJobDuplex || p.supports_duplex)
        );

        if (idleCompatible) {
          resolvedPrinterId = idleCompatible.id;
          cupsQueueName = idleCompatible.cups_queue_name;
          await dbUpdatePrintJobConfig(claimedJob.id, { printer_id: idleCompatible.id });
        } else if (isAssignedBusy) {
          // Assigned printer is actively printing and no backup is idle:
          // Keep job safely in persistent QUEUED state so it stays in FIFO order
          await dbEnqueuePrintJob(claimedJob.id, claimedJob.printer_id || undefined);
          deferredJobIds.push(claimedJob.id);
          continue;
        } else {
          // Fallback to routing table selection
          const sel = await dbSelectBestPrinterForJob(
            kioskId,
            isJobColor,
            isJobDuplex,
            claimedJob.organization_id || undefined
          );
          if (sel.printer && !busyQueues.has((sel.printer.cups_queue_name || '').toLowerCase())) {
            resolvedPrinterId = sel.printer.id;
            cupsQueueName = sel.printer.cups_queue_name;
            await dbUpdatePrintJobConfig(claimedJob.id, { printer_id: sel.printer.id });
          } else {
            await dbEnqueuePrintJob(claimedJob.id, claimedJob.printer_id || undefined);
            deferredJobIds.push(claimedJob.id);
            continue;
          }
        }
      }

      // Mark this queue as busy for remaining slots in this poll cycle
      busyQueues.add(cupsQueueName.toLowerCase());
      if (resolvedPrinterId) {
        await dbUpdatePrintJobConfig(claimedJob.id, { printer_id: resolvedPrinterId });
      }

      dispatchedJobs.push({
        id: claimedJob.id,
        idempotency_key: claimedJob.idempotency_key,
        organization_id: claimedJob.organization_id,
        kiosk_id: claimedJob.kiosk_id,
        printer_id: resolvedPrinterId,
        cups_printer_name: cupsQueueName,
        cups_queue_name: cupsQueueName,
        pages_total: claimedJob.pages_total,
        pages_selected: claimedJob.pages_selected,
        copies: claimedJob.copies,
        is_color: claimedJob.is_color,
        is_duplex: claimedJob.is_duplex,
        orientation: claimedJob.orientation,
        paper_size: claimedJob.paper_size,
        status: 'DISPATCHED',
        signed_download_url: `/api/kiosk/download/${claimedJob.id}`,
      });
    }

    if (dispatchedJobs.length > 0 || deferredJobIds.length > 0) {
      return NextResponse.json({
        success: true,
        jobs: dispatchedJobs,
      });
    }

    // 4. In production with Supabase configured, authoritative store returns empty queue.
    // In-memory demo store is never permitted to serve mock jobs to production devices.
    if (isSupabaseConfigured()) {
      return NextResponse.json({
        success: true,
        jobs: [],
      });
    }

    // 5. Offline unit-testing fallback only when Supabase is not configured
    const pendingJobs = store.getPendingJobsForKiosk(kioskId);
    return NextResponse.json({
      success: true,
      jobs: pendingJobs,
    });
  } catch (error) {
    console.error('[POLL-JOBS ERROR]:', error);
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
