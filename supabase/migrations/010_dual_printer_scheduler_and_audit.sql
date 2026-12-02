-- ==============================================================================
-- Migration 010: Dual-Printer Load Balancing, Audit Timestamps & Retry Tracking
-- Backward-compatible additive migration (preserves all existing data).
-- ==============================================================================

ALTER TABLE print_jobs
  ADD COLUMN IF NOT EXISTS retry_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS assigned_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS printing_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS failure_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_print_jobs_kiosk_status_seq
  ON print_jobs (kiosk_id, status, queue_sequence, queued_at);

CREATE INDEX IF NOT EXISTS idx_print_jobs_printer_status
  ON print_jobs (printer_id, status);
