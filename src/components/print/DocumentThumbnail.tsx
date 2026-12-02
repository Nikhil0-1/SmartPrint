'use client';

import React, { useEffect, useRef, useState } from 'react';
import { FileText } from 'lucide-react';

interface DocumentThumbnailProps {
  file: File | null;
  jobId: string;
  sessionId?: string;
}

export default function DocumentThumbnail({ file, jobId, sessionId }: DocumentThumbnailProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [htmlSnippet, setHtmlSnippet] = useState<string | null>(null);
  const [textSnippet, setTextSnippet] = useState<string | null>(null);
  const [pdfReady, setPdfReady] = useState<boolean>(false);

  const fileName = file?.name?.toLowerCase() || '';
  const mimeType = file?.type?.toLowerCase() || '';
  const isImage = mimeType.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif|tiff?)$/i.test(fileName);
  const isPdf = mimeType === 'application/pdf' || fileName.endsWith('.pdf');
  const isDocx = fileName.endsWith('.docx');
  const isText = fileName.endsWith('.txt') || fileName.endsWith('.csv');

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;

    setImageUrl(null);
    setHtmlSnippet(null);
    setTextSnippet(null);
    setPdfReady(false);

    if (isImage && file) {
      objectUrl = URL.createObjectURL(file);
      setImageUrl(objectUrl);
      return () => {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      };
    }

    if (isPdf && file) {
      (async () => {
        try {
          const pdfjs = await import('pdfjs-dist');
          pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
          const buffer = await file.arrayBuffer();
          const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer) });
          const pdf = await loadingTask.promise;
          if (!active) return;
          const page = await pdf.getPage(1);
          if (!active || !canvasRef.current) return;

          const baseViewport = page.getViewport({ scale: 1 });
          const targetWidth = 112;
          const scale = targetWidth / Math.max(baseViewport.width, 1);
          const viewport = page.getViewport({ scale });

          const canvas = canvasRef.current;
          const ctx = canvas.getContext('2d');
          if (!ctx) return;

          canvas.width = viewport.width;
          canvas.height = viewport.height;
          await page.render({ canvasContext: ctx, viewport, canvas } as any).promise;
          if (active) setPdfReady(true);
        } catch {
          if (active) setPdfReady(false);
        }
      })();
      return () => {
        active = false;
      };
    }

    if (isText && file) {
      file.slice(0, 800).text().then((txt) => {
        if (active) setTextSnippet(txt);
      }).catch(() => {});
      return () => {
        active = false;
      };
    }

    if (isDocx && jobId) {
      const params = new URLSearchParams({ job_id: jobId, mode: 'structured' });
      if (sessionId) params.set('session_id', sessionId);
      fetch(`/api/customer/preview?${params.toString()}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (active && data?.kind === 'html' && data.html) {
            setHtmlSnippet(data.html);
          }
        })
        .catch(() => {});
      return () => {
        active = false;
      };
    }

    return () => {
      active = false;
    };
  }, [file, jobId, sessionId, isImage, isPdf, isDocx, isText]);

  return (
    <div className="w-14 h-[72px] rounded-lg border border-slate-200 bg-white overflow-hidden shrink-0 flex items-center justify-center relative shadow-xs">
      {isImage && imageUrl && (
        <img
          src={imageUrl}
          alt={file?.name || 'Document thumbnail'}
          className="w-full h-full object-cover"
        />
      )}

      {isPdf && (
        <>
          <canvas
            ref={canvasRef}
            className={`w-full h-full object-cover ${pdfReady ? 'block' : 'hidden'}`}
          />
          {!pdfReady && <FileText className="w-5 h-5 text-blue-600" />}
        </>
      )}

      {isDocx && htmlSnippet && (
        <div
          className="w-[280px] h-[360px] origin-top-left scale-[0.2] p-4 bg-white text-[14px] leading-snug text-slate-800 pointer-events-none select-none overflow-hidden absolute top-0 left-0"
          dangerouslySetInnerHTML={{ __html: htmlSnippet }}
        />
      )}

      {isText && textSnippet && (
        <pre className="w-full h-full p-1 text-[4px] leading-[5px] text-slate-700 font-mono overflow-hidden whitespace-pre-wrap break-all select-none">
          {textSnippet}
        </pre>
      )}

      {!isImage && !isPdf && !(isDocx && htmlSnippet) && !(isText && textSnippet) && (
        <FileText className="w-5 h-5 text-blue-600" />
      )}
    </div>
  );
}
