'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  ZoomIn,
  ZoomOut,
  Maximize2,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  AlertCircle,
} from 'lucide-react';

interface DocumentPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  file: File | null;
  jobId: string;
  sessionId?: string;
}

export default function DocumentPreviewModal({
  isOpen,
  onClose,
  file,
  jobId,
  sessionId,
}: DocumentPreviewModalProps) {
  const [zoom, setZoom] = useState<number>(1.0);
  const [fitMode, setFitMode] = useState<boolean>(true);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [numPages, setNumPages] = useState<number>(1);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [docxHtml, setDocxHtml] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [legacyMessage, setLegacyMessage] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const pdfDocRef = useRef<any>(null);
  const canvasRefs = useRef<Record<number, HTMLCanvasElement | null>>({});

  const fileName = file?.name || 'Document';
  const lowerName = fileName.toLowerCase();
  const mimeType = file?.type?.toLowerCase() || '';
  const isImage = mimeType.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif|tiff?)$/i.test(lowerName);
  const isPdf = mimeType === 'application/pdf' || lowerName.endsWith('.pdf');
  const isDocx = lowerName.endsWith('.docx');
  const isText = lowerName.endsWith('.txt') || lowerName.endsWith('.csv');

  // Lock body scroll when open
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  // Load document content when modal opens
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    let objUrl: string | null = null;

    setZoom(1.0);
    setFitMode(true);
    setCurrentPage(1);
    setNumPages(1);
    setError('');
    setImageUrl(null);
    setDocxHtml(null);
    setTextContent(null);
    setLegacyMessage(null);
    pdfDocRef.current = null;

    if (isImage) {
      if (file) {
        objUrl = URL.createObjectURL(file);
        setImageUrl(objUrl);
      } else if (jobId) {
        const params = new URLSearchParams({ job_id: jobId });
        if (sessionId) params.set('session_id', sessionId);
        setImageUrl(`/api/customer/preview?${params.toString()}`);
      }
      return () => {
        if (objUrl) URL.revokeObjectURL(objUrl);
      };
    }

    if (isPdf) {
      setLoading(true);
      (async () => {
        try {
          const pdfjs = await import('pdfjs-dist');
          pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

          let dataBytes: Uint8Array;
          if (file) {
            dataBytes = new Uint8Array(await file.arrayBuffer());
          } else {
            const params = new URLSearchParams({ job_id: jobId });
            if (sessionId) params.set('session_id', sessionId);
            const res = await fetch(`/api/customer/preview?${params.toString()}`);
            if (!res.ok) throw new Error('Unable to load PDF preview.');
            dataBytes = new Uint8Array(await res.arrayBuffer());
          }

          const pdf = await pdfjs.getDocument({ data: dataBytes }).promise;
          if (!active) return;
          pdfDocRef.current = pdf;
          setNumPages(pdf.numPages || 1);
          setLoading(false);
        } catch (err) {
          if (active) {
            setError(`Could not preview PDF: ${(err as Error).message}`);
            setLoading(false);
          }
        }
      })();
      return () => {
        active = false;
      };
    }

    if (isDocx || isText || !isPdf) {
      setLoading(true);
      const params = new URLSearchParams({ job_id: jobId, mode: 'structured' });
      if (sessionId) params.set('session_id', sessionId);
      fetch(`/api/customer/preview?${params.toString()}`)
        .then(async (r) => {
          const data = await r.json();
          if (!r.ok) throw new Error(data.error || 'Preview unavailable');
          return data;
        })
        .then((data) => {
          if (!active) return;
          if (data.kind === 'html') {
            setDocxHtml(data.html);
          } else if (data.kind === 'text') {
            setTextContent(data.text);
          } else {
            setLegacyMessage(data.message || 'Document validated for printing.');
          }
          setLoading(false);
        })
        .catch((err) => {
          if (active) {
            setError((err as Error).message || 'Unable to load preview');
            setLoading(false);
          }
        });
      return () => {
        active = false;
      };
    }

    return () => {
      active = false;
    };
  }, [isOpen, file, jobId, sessionId, isImage, isPdf, isDocx, isText]);

  // Render PDF pages whenever numPages or zoom/fitMode changes
  useEffect(() => {
    if (!isOpen || !isPdf || !pdfDocRef.current || loading) return;
    let cancelled = false;

    const renderAllPages = async () => {
      const pdf = pdfDocRef.current;
      const containerWidth = containerRef.current ? Math.max(containerRef.current.clientWidth - 32, 260) : 700;
      const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

      for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
        if (cancelled) return;
        const canvas = canvasRefs.current[pageNum];
        if (!canvas) continue;
        try {
          const page = await pdf.getPage(pageNum);
          if (cancelled) return;

          const baseViewport = page.getViewport({ scale: 1 });
          const fitScale = Math.min(containerWidth / Math.max(baseViewport.width, 1), 1.6);
          const effectiveScale = (fitMode ? fitScale : fitScale * zoom);
          const viewport = page.getViewport({ scale: effectiveScale * dpr });

          const ctx = canvas.getContext('2d');
          if (!ctx) continue;

          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
          canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;

          await page.render({ canvasContext: ctx, viewport, canvas } as any).promise;
        } catch {
          // Ignore interrupted page render
        }
      }
    };

    renderAllPages();
    return () => {
      cancelled = true;
    };
  }, [isOpen, isPdf, numPages, zoom, fitMode, loading]);

  const scrollToPage = (pageNum: number) => {
    const clamped = Math.max(1, Math.min(pageNum, numPages));
    setCurrentPage(clamped);
    const canvas = canvasRefs.current[clamped];
    if (canvas) {
      canvas.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${fileName}`}
    >
      <div className="bg-white w-full h-[94dvh] sm:h-[88vh] sm:max-w-4xl rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-4 py-3 bg-[#0d253f] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-xs sm:text-sm font-bold truncate">{fileName}</h3>
            {isPdf && (
              <span className="text-[11px] text-slate-300">
                Page {currentPage} of {numPages}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors shrink-0"
            aria-label="Close preview"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Controls Toolbar */}
        <div className="px-3 py-2 bg-slate-100 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          {/* Zoom Controls */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setFitMode(false);
                setZoom((z) => Math.max(0.5, Number((z - 0.2).toFixed(2))));
              }}
              className="px-2 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 flex items-center gap-1 font-semibold"
              aria-label="Zoom out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 font-mono font-bold text-slate-700 min-w-[48px] text-center">
              {fitMode ? 'Fit' : `${Math.round(zoom * 100)}%`}
            </span>
            <button
              type="button"
              onClick={() => {
                setFitMode(false);
                setZoom((z) => Math.min(2.5, Number((z + 0.2).toFixed(2))));
              }}
              className="px-2 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 flex items-center gap-1 font-semibold"
              aria-label="Zoom in"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setFitMode(true);
                setZoom(1.0);
              }}
              className={`px-2.5 py-1.5 rounded-lg border font-semibold flex items-center gap-1 ${
                fitMode
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <Maximize2 className="w-3 h-3" />
              <span className="hidden sm:inline">Fit Screen</span>
            </button>
          </div>

          {/* Page Navigation for multi-page PDFs */}
          {isPdf && numPages > 1 && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => scrollToPage(currentPage - 1)}
                className="p-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 disabled:opacity-40 hover:bg-slate-50"
                aria-label="Previous page"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="px-2 font-semibold text-slate-700">
                {currentPage} / {numPages}
              </span>
              <button
                type="button"
                disabled={currentPage >= numPages}
                onClick={() => scrollToPage(currentPage + 1)}
                className="p-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 disabled:opacity-40 hover:bg-slate-50"
                aria-label="Next page"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Scrollable Document Viewer */}
        <div
          ref={containerRef}
          className="flex-1 overflow-auto bg-slate-200/70 p-3 sm:p-6 flex flex-col items-center gap-4 scroll-smooth"
        >
          {loading && (
            <div className="my-auto flex flex-col items-center gap-2 text-slate-600">
              <RefreshCw className="w-6 h-6 animate-spin text-blue-600" />
              <span className="text-xs font-semibold">Rendering document preview...</span>
            </div>
          )}

          {!loading && error && (
            <div className="my-auto max-w-md bg-white border border-red-200 rounded-xl p-5 text-center space-y-2">
              <AlertCircle className="w-7 h-7 text-red-500 mx-auto" />
              <p className="text-xs font-semibold text-red-700">{error}</p>
            </div>
          )}

          {!loading && !error && isPdf && (
            <div className="flex flex-col items-center gap-4 w-full">
              {Array.from({ length: numPages }, (_, idx) => idx + 1).map((pageNum) => (
                <div
                  key={pageNum}
                  className="bg-white shadow-md rounded-lg overflow-hidden border border-slate-300"
                >
                  <canvas
                    ref={(el) => {
                      canvasRefs.current[pageNum] = el;
                    }}
                    className="block mx-auto"
                  />
                </div>
              ))}
            </div>
          )}

          {!loading && !error && isImage && imageUrl && (
            <div className="my-auto flex items-center justify-center w-full">
              <img
                src={imageUrl}
                alt={fileName}
                style={
                  fitMode
                    ? { maxWidth: '100%', maxHeight: '72vh', objectFit: 'contain' }
                    : { transform: `scale(${zoom})`, transformOrigin: 'top center' }
                }
                className="rounded-lg shadow-md bg-white transition-transform"
              />
            </div>
          )}

          {!loading && !error && docxHtml && (
            <div
              style={fitMode ? undefined : { transform: `scale(${zoom})`, transformOrigin: 'top center' }}
              className="w-full max-w-[794px] bg-white shadow-md border border-slate-300 rounded-lg p-6 sm:p-10 text-slate-800 text-xs sm:text-sm leading-relaxed prose prose-sm max-w-none"
              dangerouslySetInnerHTML={{ __html: docxHtml }}
            />
          )}

          {!loading && !error && textContent !== null && (
            <pre
              style={fitMode ? undefined : { transform: `scale(${zoom})`, transformOrigin: 'top center' }}
              className="w-full max-w-[794px] bg-white shadow-md border border-slate-300 rounded-lg p-5 text-xs font-mono text-slate-800 whitespace-pre-wrap break-words"
            >
              {textContent}
            </pre>
          )}

          {!loading && !error && legacyMessage && (
            <div className="my-auto max-w-md bg-white border border-slate-200 rounded-xl p-6 text-center space-y-2 shadow-sm">
              <p className="text-sm font-bold text-slate-900">{fileName}</p>
              <p className="text-xs text-slate-600">{legacyMessage}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
