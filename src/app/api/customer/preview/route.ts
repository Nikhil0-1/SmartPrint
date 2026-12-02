import { NextResponse } from 'next/server';
import mammoth from 'mammoth';
import { dbGetPrintJob } from '@/lib/db';
import { store } from '@/lib/store';
import { isSupabaseConfigured } from '@/lib/supabase';
import { getTemporaryDocument } from '@/lib/fileSecurity';

function sanitizeHtmlForPreview(rawHtml: string): string {
  return rawHtml
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/\son\w+\s*=\s*(['"]).*?\1/gi, '')
    .replace(/javascript:/gi, '');
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const jobId = searchParams.get('job_id');
    const sessionId = searchParams.get('session_id');
    const token = searchParams.get('token');
    const mode = searchParams.get('mode') || 'raw';

    if (!jobId) {
      return NextResponse.json({ error: 'job_id is required' }, { status: 400 });
    }

    let job = await dbGetPrintJob(jobId);
    if (!job && !isSupabaseConfigured()) {
      job = store.getJob(jobId) as any;
    }

    if (!job) {
      return NextResponse.json({ error: 'Print job not found' }, { status: 404 });
    }

    // Authorization check: scope to customer's session or access token when present
    if (job.customer_access_token && token && job.customer_access_token !== token) {
      return NextResponse.json({ error: 'Unauthorized preview access' }, { status: 403 });
    }
    if (job.session_id && sessionId && job.session_id !== sessionId) {
      return NextResponse.json({ error: 'Unauthorized session for preview' }, { status: 403 });
    }

    // Never expose deleted/purged documents
    if (['COMPLETED', 'FAILED', 'CANCELLED', 'EXPIRED'].includes(job.status)) {
      return NextResponse.json({ error: 'Document preview expired or purged' }, { status: 410 });
    }

    const docBuffer = await getTemporaryDocument(jobId);
    if (!docBuffer || docBuffer.length === 0) {
      return NextResponse.json({ error: 'Temporary document unavailable' }, { status: 410 });
    }

    const filename =
      ('document_name' in job && job.document_name)
        ? String(job.document_name)
        : ('original_filename' in job && (job as any).original_filename)
        ? String((job as any).original_filename)
        : 'document.pdf';
    const lowerName = filename.toLowerCase();

    // Detect actual content type from magic bytes
    const isPdf = docBuffer.length > 4 && docBuffer.subarray(0, 5).toString('ascii') === '%PDF-';
    const isPng = docBuffer.length > 3 && docBuffer[0] === 0x89 && docBuffer[1] === 0x50 && docBuffer[2] === 0x4e;
    const isJpg = docBuffer.length > 2 && docBuffer[0] === 0xff && docBuffer[1] === 0xd8;
    const isZip = docBuffer.length > 4 && docBuffer[0] === 0x50 && docBuffer[1] === 0x4b;

    if (mode === 'structured') {
      if (isPdf) {
        return NextResponse.json(
          { success: true, kind: 'pdf', filename, pages: job.pages_total || 1 },
          { headers: { 'Cache-Control': 'private, max-age=300' } }
        );
      }

      if (isZip && lowerName.endsWith('.docx')) {
        try {
          const result = await mammoth.convertToHtml({ buffer: docBuffer });
          const safeHtml = sanitizeHtmlForPreview(result.value || '<p>Empty document</p>');
          return NextResponse.json(
            { success: true, kind: 'html', html: safeHtml, filename, pages: job.pages_total || 1 },
            { headers: { 'Cache-Control': 'private, max-age=300' } }
          );
        } catch (err) {
          return NextResponse.json(
            { error: `Could not render DOCX preview: ${(err as Error).message}` },
            { status: 422 }
          );
        }
      }

      if (lowerName.endsWith('.txt') || lowerName.endsWith('.csv')) {
        const text = docBuffer.toString('utf8').slice(0, 200000);
        return NextResponse.json(
          { success: true, kind: 'text', text, filename, pages: job.pages_total || 1 },
          { headers: { 'Cache-Control': 'private, max-age=300' } }
        );
      }

      return NextResponse.json(
        {
          success: true,
          kind: 'office_legacy',
          filename,
          pages: job.pages_total || 1,
          message: 'Document is validated and queued securely for printing via LibreOffice.',
        },
        { headers: { 'Cache-Control': 'private, max-age=300' } }
      );
    }

    // Raw inline streaming for PDF and images (private temporary cache, no public URL)
    let contentType = 'application/octet-stream';
    if (isPdf) contentType = 'application/pdf';
    else if (isPng) contentType = 'image/png';
    else if (isJpg) contentType = 'image/jpeg';

    return new NextResponse(new Uint8Array(docBuffer), {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': `inline; filename="${filename.replace(/"/g, '')}"`,
        'Cache-Control': 'private, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    console.error('[PREVIEW ERROR]:', error);
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
