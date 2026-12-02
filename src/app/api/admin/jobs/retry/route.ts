import { NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import {
  dbGetPrintJob,
  dbEnqueuePrintJob,
  dbSelectBestPrinterForJob,
  dbUpdatePrintJobConfig,
  dbWriteAuditLog,
} from '@/lib/db';
import { getTemporaryDocument } from '@/lib/fileSecurity';
import { store } from '@/lib/store';

export async function POST(request: Request) {
  try {
    const auth = await authenticateRequest(request);
    if (!auth.authenticated || !auth.user) {
      return NextResponse.json({ error: auth.error || 'Authentication required' }, { status: auth.status });
    }

    const body = await request.json();
    const { job_id, printer_id, force_reprint_confirmed } = body || {};

    if (!job_id) {
      return NextResponse.json({ error: 'job_id is required' }, { status: 400 });
    }

    const job = await dbGetPrintJob(job_id);
    if (!job) {
      return NextResponse.json({ error: `Job not found: ${job_id}` }, { status: 404 });
    }

    const retryable = ['FAILED', 'RECOVERY_REQUIRED', 'PRINTER_OFFLINE', 'PRINTER_UNAVAILABLE'];
    if (job.status === 'OUTCOME_UNCERTAIN' && !force_reprint_confirmed) {
      return NextResponse.json(
        {
          error:
            'Job status is OUTCOME_UNCERTAIN (may have already printed). Confirm physically before forcing a retry.',
          requires_confirmation: true,
        },
        { status: 409 }
      );
    }

    if (!retryable.includes(job.status) && !(job.status === 'OUTCOME_UNCERTAIN' && force_reprint_confirmed)) {
      return NextResponse.json(
        { error: `Job in status '${job.status}' cannot be retried.` },
        { status: 400 }
      );
    }

    // Verify original document is still retained
    const docBuffer = await getTemporaryDocument(job_id);
    if (!docBuffer || docBuffer.length === 0) {
      return NextResponse.json(
        { error: 'Original document is no longer available in temporary storage.' },
        { status: 410 }
      );
    }

    let targetPrinterId = printer_id || undefined;
    if (!targetPrinterId) {
      const sel = await dbSelectBestPrinterForJob(
        job.kiosk_id,
        Boolean(job.is_color),
        Boolean(job.is_duplex),
        job.organization_id || undefined
      );
      if (sel.printer) {
        targetPrinterId = sel.printer.id;
      }
    }

    const nextRetry = ((job as any).retry_count || 0) + 1;
    await dbUpdatePrintJobConfig(job_id, { printer_id: targetPrinterId || null });
    await dbEnqueuePrintJob(job_id, targetPrinterId);
    store.updateJobStatus(job_id, 'QUEUED');

    await dbWriteAuditLog({
      admin_email: auth.user.email,
      action: 'RETRY_PRINT_JOB',
      target_type: 'print_job',
      target_id: job_id,
      details: {
        previous_status: job.status,
        target_printer_id: targetPrinterId || null,
        retry_count: nextRetry,
      },
    });

    return NextResponse.json({
      success: true,
      job_id,
      status: 'QUEUED',
      printer_id: targetPrinterId || null,
      retry_count: nextRetry,
    });
  } catch (error) {
    console.error('[ADMIN RETRY JOB ERROR]:', error);
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
