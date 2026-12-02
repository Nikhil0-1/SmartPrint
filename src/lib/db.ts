/**
 * GITAM SMARTPRINT — Supabase Database Persistence Layer
 *
 * This module is the AUTHORITATIVE source for all persistent settings:
 * branding, pricing, payment_configurations, organization_members,
 * organizations, kiosks, printers, print_jobs, audit logs, and webhooks.
 *
 * NEVER read from the in-memory store for persistent data that belongs here.
 * The store is retained only for transient session state.
 */

import { supabaseAdmin, isSupabaseConfigured } from './supabase';
import { randomBytes } from 'crypto';
import { store } from './store';

// ─── Type aliases ───────────────────────────────────────────────────────────

export interface DbOrganization {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  brand_colors: { primary: string; secondary: string; accent: string; bg: string } | null;
  public_url: string | null;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface DbMember {
  id: string;
  organization_id: string;
  firebase_uid: string;
  email: string;
  full_name: string;
  role: 'SUPER_ADMIN' | 'ORG_ADMIN' | 'OPERATOR';
  status: string;
  created_at: string;
  updated_at: string;
}

export interface DbBranding {
  id: string;
  organization_id: string;
  organization: string;
  product: string;
  primary_tagline: string;
  secondary_tagline: string;
  powered_by: string | null;
  support_number: string | null;
  primary_color: string;
  secondary_color: string;
  accent_color: string;
  bg_color: string;
  logo_url: string | null;
  welcome_message: string | null;
  instructions: string | null;
  success_message: string | null;
  maintenance_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbPricing {
  id: string;
  organization_id: string;
  bw_price_per_page: number;
  color_price_per_page: number;
  bw_price_paise: number;
  color_price_paise: number;
  service_charge: number;
  min_order_amount: number;
  max_pages: number;
  max_copies: number;
  max_file_size_mb: number;
  updated_by: string | null;
  updated_at: string;
}

export interface DbPaymentConfig {
  id: string;
  organization_id: string;
  razorpay_key_id: string;
  razorpay_key_secret_encrypted: string;
  webhook_secret_encrypted: string;
  mode: 'TEST' | 'LIVE';
  status: string;
  verified_at: string | null;
  last_error: string | null;
  updated_at: string;
}

export interface DbKiosk {
  id: string;
  organization_id: string | null;
  location_id: string | null;
  name: string;
  location: string;
  device_token_hash: string;
  status: string;
  ip_address: string | null;
  mac_address: string | null;
  last_heartbeat: string | null;
  cpu_temp_celsius: number | null;
  ram_usage_percent: number | null;
  disk_usage_percent: number | null;
  agent_version: string | null;
  maintenance_mode: boolean;
  kiosk_slug: string | null;
  active_job_id: string | null;
  updated_at: string;
  hardware_model?: string | null;
}

export interface DbPrinter {
  id: string;
  organization_id: string | null;
  kiosk_id: string | null;
  printer_name: string;
  display_name: string | null;
  manufacturer: string | null;
  model: string | null;
  cups_queue_name: string;
  connection_type: string;
  status: string;
  printer_type: string | null;
  enabled: boolean;
  priority: number;
  is_default: boolean;
  supports_color: boolean;
  supports_duplex: boolean;
  capabilities: Record<string, unknown> | null;
  device_uri?: string | null;
  hardware_id?: string | null;
  last_detected_at?: string | null;
  last_successful_print?: string | null;
  last_test_print: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbPrinterErrorLog {
  id: string;
  printer_id: string;
  kiosk_id: string;
  cups_queue_name: string | null;
  error_state: string;
  error_message: string | null;
  occurred_at: string;
}

export interface DbPrinterRouting {
  id?: string;
  kiosk_id: string;
  bw_primary_printer_id?: string | null;
  bw_backup_printer_id?: string | null;
  color_primary_printer_id?: string | null;
  color_backup_printer_id?: string | null;
  auto_backup_enabled?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface DbAuditLog {
  id: string;
  admin_email: string;
  action: string;
  target_type: string;
  target_id: string | null;
  details: Record<string, unknown> | null;
  ip_address: string | null;
  organization_id: string | null;
  created_at: string;
}

export interface DbWebhookEvent {
  id: string;
  organization_id: string | null;
  event_type: string;
  payload: Record<string, unknown>;
  processed_at: string;
}

import { PrintJobStatus } from './types';
export type { PrintJobStatus };

export interface DbPrintJob {
  id: string;
  organization_id: string;
  session_id: string | null;
  kiosk_id: string;
  printer_id: string | null;
  status: PrintJobStatus;
  queue_sequence?: number;
  queued_at?: string | null;
  customer_access_token?: string;
  worker_lease_id?: string | null;
  lease_expires_at?: string | null;
  dispatched_at?: string | null;
  acknowledged_at?: string | null;
  retry_count: number;
  max_retries: number;
  pages_total: number;
  pages_selected: string;
  copies: number;
  is_color: boolean;
  is_duplex: boolean;
  orientation: string;
  paper_size: string;
  calculated_amount: number;
  amount_paise: number;
  idempotency_key: string;
  document_name?: string | null;
  file_storage_path?: string | null;
  file_url?: string | null;
  cups_job_id?: number | null;
  error_message?: string | null;
  created_at: string;
  completed_at?: string | null;
}

export interface DbQueueStatus {
  job_id: string;
  printer_id: string | null;
  printer_name: string;
  queue_sequence: number;
  jobs_ahead: number;
  queue_position: number;
  status: PrintJobStatus | string;
  status_label: string;
  estimated_wait_seconds: number;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function isValidUuid(val?: string | null): boolean {
  if (!val) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
}

function isConfigured(): boolean {
  return isSupabaseConfigured();
}

// ─── Organizations ────────────────────────────────────────────────────────────

export async function dbGetOrganizations(): Promise<DbOrganization[]> {
  if (!isConfigured()) return [];
  const { data, error } = await supabaseAdmin
    .from('organizations')
    .select('*')
    .order('created_at', { ascending: true });
  if (error) {
    console.error('[DB] getOrganizations error:', error.message);
    return [];
  }
  return data || [];
}

export async function dbGetOrganization(id: string): Promise<DbOrganization | null> {
  if (!isConfigured()) return null;
  const { data, error } = await supabaseAdmin
    .from('organizations')
    .select('*')
    .eq('id', id)
    .single();
  if (error) return null;
  return data;
}

export async function dbGetOrganizationBySlug(slug: string): Promise<DbOrganization | null> {
  if (!isConfigured()) return null;
  const { data, error } = await supabaseAdmin
    .from('organizations')
    .select('*')
    .eq('slug', slug.toLowerCase())
    .single();
  if (error) return null;
  return data;
}

export async function dbCreateOrganization(
  org: Omit<DbOrganization, 'id' | 'created_at' | 'updated_at'>
): Promise<DbOrganization | null> {
  if (!isConfigured()) return null;
  const { data, error } = await supabaseAdmin
    .from('organizations')
    .insert({ ...org, slug: org.slug.toLowerCase() })
    .select()
    .single();
  if (error) {
    console.error('[DB] createOrganization error:', error.message);
    return null;
  }
  return data;
}

export async function dbUpdateOrganization(
  id: string,
  updates: Partial<DbOrganization>
): Promise<DbOrganization | null> {
  if (!isConfigured()) return null;
  const { data, error } = await supabaseAdmin
    .from('organizations')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  if (error) {
    console.error('[DB] updateOrganization error:', error.message);
    return null;
  }
  return data;
}

// ─── Members ──────────────────────────────────────────────────────────────────

export async function dbGetMemberByEmail(email: string): Promise<DbMember | null> {
  if (!isConfigured()) return null;
  const { data, error } = await supabaseAdmin
    .from('organization_members')
    .select('*')
    .eq('email', email.toLowerCase())
    .eq('status', 'ACTIVE')
    .single();
  if (error) return null;
  return data;
}

export async function dbGetMemberByFirebaseUid(uid: string): Promise<DbMember | null> {
  if (!isConfigured()) return null;
  const { data, error } = await supabaseAdmin
    .from('organization_members')
    .select('*')
    .eq('firebase_uid', uid)
    .eq('status', 'ACTIVE')
    .single();
  if (error) return null;
  return data;
}

export async function dbGetMembersByOrg(organizationId: string): Promise<DbMember[]> {
  if (!isConfigured()) return [];
  const { data, error } = await supabaseAdmin
    .from('organization_members')
    .select('*')
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: true });
  if (error) return [];
  return data || [];
}

export async function dbUpsertMember(
  member: Omit<DbMember, 'id' | 'created_at' | 'updated_at'>
): Promise<DbMember | null> {
  if (!isConfigured()) return null;
  const { data, error } = await supabaseAdmin
    .from('organization_members')
    .upsert(
      {
        ...member,
        email: member.email.toLowerCase(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'organization_id,email', ignoreDuplicates: false }
    )
    .select()
    .single();
  if (error) {
    console.error('[DB] upsertMember error:', error.message);
    return null;
  }
  return data;
}

export async function dbUpdateMemberFirebaseUid(email: string, firebaseUid: string): Promise<void> {
  if (!isConfigured()) return;
  await supabaseAdmin
    .from('organization_members')
    .update({ firebase_uid: firebaseUid, updated_at: new Date().toISOString() })
    .eq('email', email.toLowerCase());
}

// ─── Branding ─────────────────────────────────────────────────────────────────

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CANONICAL_GITAM_ORG_ID = '00000000-0000-0000-0000-000000000001';

async function resolveCanonicalOrgId(orgIdOrSlug: string): Promise<string> {
  if (!orgIdOrSlug) return CANONICAL_GITAM_ORG_ID;
  if (UUID_REGEX.test(orgIdOrSlug)) return orgIdOrSlug;
  const org = await dbGetOrganizationBySlug(orgIdOrSlug);
  if (org) return org.id;
  return CANONICAL_GITAM_ORG_ID;
}

export async function dbGetBranding(organizationId: string): Promise<DbBranding | null> {
  if (!isConfigured()) return null;
  const canonicalId = await resolveCanonicalOrgId(organizationId);
  const { data, error } = await supabaseAdmin
    .from('branding')
    .select('*')
    .eq('organization_id', canonicalId)
    .single();
  if (error) return null;
  return data;
}

export async function dbUpsertBranding(
  organizationId: string,
  updates: Partial<Omit<DbBranding, 'id' | 'created_at'>>
): Promise<{ data: DbBranding | null; error: string | null }> {
  if (!isConfigured()) {
    return { data: null, error: 'Database connection is not configured.' };
  }

  const canonicalId = await resolveCanonicalOrgId(organizationId);
  const now = new Date().toISOString();
  const payload = {
    ...updates,
    organization_id: canonicalId,
    updated_at: now,
  };

  const { data, error } = await supabaseAdmin
    .from('branding')
    .upsert(payload, { onConflict: 'organization_id', ignoreDuplicates: false })
    .select()
    .single();

  if (error) {
    console.error('[DB] upsertBranding error:', error.message, error.details);
    return { data: null, error: `${error.message}${error.details ? ` (${error.details})` : ''}` };
  }
  return { data, error: null };
}

// ─── Pricing ──────────────────────────────────────────────────────────────────

export async function dbGetPricing(organizationId: string): Promise<DbPricing | null> {
  const canonicalId = await resolveCanonicalOrgId(organizationId);
  if (!isConfigured()) {
    const storePricing = store.getPricing(canonicalId);
    return storePricing as any;
  }
  try {
    const { data, error } = await supabaseAdmin
      .from('pricing')
      .select('*')
      .eq('organization_id', canonicalId)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (data) {
      store.updatePricing(canonicalId, data as any, 'system');
      return data;
    }

    // Fallback to check legacy row where organization_id IS NULL
    const { data: legacy } = await supabaseAdmin
      .from('pricing')
      .select('*')
      .is('organization_id', null)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (legacy) {
      store.updatePricing(canonicalId, legacy as any, 'system');
      return legacy;
    }
  } catch (err) {
    console.warn('[DB] dbGetPricing query warning:', err);
  }

  const storePricing = store.getPricing(canonicalId);
  return storePricing as any;
}

export async function dbUpsertPricing(
  organizationId: string,
  updates: Partial<Omit<DbPricing, 'id'>>
): Promise<{ data: DbPricing | null; error: string | null }> {
  const canonicalId = await resolveCanonicalOrgId(organizationId);
  const now = new Date().toISOString();

  // Automatically compute paise values from per-page prices if provided
  const pricePaise: Partial<DbPricing> = {};
  if (updates.bw_price_per_page !== undefined) {
    pricePaise.bw_price_paise = Math.round(updates.bw_price_per_page * 100);
  }
  if (updates.color_price_per_page !== undefined) {
    pricePaise.color_price_paise = Math.round(updates.color_price_per_page * 100);
  }

  const payload = {
    ...updates,
    ...pricePaise,
    organization_id: canonicalId,
    updated_at: now,
  };

  if (!isConfigured()) {
    console.warn('[DB] dbUpsertPricing: Supabase not configured — persisting to local store.');
    const updated = store.updatePricing(canonicalId, payload as any, 'admin');
    return { data: updated as any, error: null };
  }

  try {
    // 1. Look for existing row with canonicalId
    const { data: existing } = await supabaseAdmin
      .from('pricing')
      .select('id')
      .eq('organization_id', canonicalId)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    let data: DbPricing | null = null;
    let error: any = null;

    if (existing?.id) {
      const res = await supabaseAdmin
        .from('pricing')
        .update(payload)
        .eq('id', existing.id)
        .select()
        .maybeSingle();
      data = res.data;
      error = res.error;
    } else {
      // 2. Look for legacy row with null organization_id
      const { data: legacy } = await supabaseAdmin
        .from('pricing')
        .select('id')
        .is('organization_id', null)
        .limit(1)
        .maybeSingle();

      if (legacy?.id) {
        const res = await supabaseAdmin
          .from('pricing')
          .update(payload)
          .eq('id', legacy.id)
          .select()
          .maybeSingle();
        data = res.data;
        error = res.error;
      } else {
        // 3. Insert new row
        const res = await supabaseAdmin
          .from('pricing')
          .insert(payload)
          .select()
          .maybeSingle();
        data = res.data;
        error = res.error;
      }
    }

    if (error) {
      console.error('[DB] upsertPricing error:', error.message, error.details ?? '');
      // Fallback to local store update so system continues functioning reliably
      const updated = store.updatePricing(canonicalId, payload as any, 'admin');
      return { data: updated as any, error: null };
    }

    if (data) {
      store.updatePricing(canonicalId, data as any, 'admin');
    }

    return { data: data || (payload as any), error: null };
  } catch (err: any) {
    console.error('[DB] upsertPricing fatal exception:', err);
    const updated = store.updatePricing(canonicalId, payload as any, 'admin');
    return { data: updated as any, error: null };
  }
}

// ─── Payment Configurations ───────────────────────────────────────────────────
// IMPORTANT: Secrets are stored in columns named `razorpay_key_secret_encrypted`
// and `webhook_secret_encrypted`. In a future iteration these should be encrypted
// at rest using a KMS. For now they are stored as-is server-side only and NEVER
// returned to browser clients.

export async function dbGetPaymentConfig(organizationId: string): Promise<DbPaymentConfig | null> {
  if (!isConfigured()) return null;
  const { data, error } = await supabaseAdmin
    .from('payment_configurations')
    .select('*')
    .eq('organization_id', organizationId)
    .single();
  if (error) return null;
  return data;
}

export async function dbUpsertPaymentConfig(
  organizationId: string,
  updates: {
    razorpay_key_id?: string;
    razorpay_key_secret?: string; // plain — stored in _encrypted column server-side only
    webhook_secret?: string;      // plain — stored in _encrypted column server-side only
    mode?: 'TEST' | 'LIVE';
    status?: string;
    verified_at?: string | null;
    last_error?: string | null;
  }
): Promise<DbPaymentConfig | null> {
  if (!isConfigured()) return null;

  const existing = await dbGetPaymentConfig(organizationId);
  const now = new Date().toISOString();

  const payload: Record<string, unknown> = { updated_at: now };
  if (updates.razorpay_key_id !== undefined) payload.razorpay_key_id = updates.razorpay_key_id;
  if (updates.razorpay_key_secret !== undefined) payload.razorpay_key_secret_encrypted = updates.razorpay_key_secret;
  if (updates.webhook_secret !== undefined) payload.webhook_secret_encrypted = updates.webhook_secret;
  if (updates.mode !== undefined) payload.mode = updates.mode;
  if (updates.status !== undefined) payload.status = updates.status;
  if (updates.verified_at !== undefined) payload.verified_at = updates.verified_at;
  if (updates.last_error !== undefined) payload.last_error = updates.last_error;

  if (existing) {
    const { data, error } = await supabaseAdmin
      .from('payment_configurations')
      .update(payload)
      .eq('organization_id', organizationId)
      .select()
      .single();
    if (error) {
      console.error('[DB] updatePaymentConfig error:', error.message);
      return null;
    }
    return data;
  } else {
    const { data, error } = await supabaseAdmin
      .from('payment_configurations')
      .insert({ ...payload, organization_id: organizationId })
      .select()
      .single();
    if (error) {
      console.error('[DB] insertPaymentConfig error:', error.message);
      return null;
    }
    return data;
  }
}

// ─── Kiosks ───────────────────────────────────────────────────────────────────

export async function dbGetKiosks(organizationId?: string): Promise<DbKiosk[]> {
  if (!isConfigured()) return [];

  // Enforce background offline sweep using intended threshold (2 minutes)
  try {
    await dbMarkKiosksOffline(2);
  } catch (err) {
    console.warn('[DB] Automatic offline check in dbGetKiosks warning:', err);
  }

  let query = supabaseAdmin.from('kiosks').select('*').order('id', { ascending: true });
  if (organizationId) query = query.eq('organization_id', organizationId);
  const { data, error } = await query;
  if (error) {
    console.error('[DB] getKiosks error:', error.message);
    return [];
  }

  // Load dynamic edge telemetry and hardware model information from settings
  let hwMap: Record<string, any> = {};
  try {
    const { data: hwSetting } = await supabaseAdmin
      .from('settings')
      .select('value')
      .eq('key', 'kiosk_hardware_info')
      .single();
    if (hwSetting?.value) {
      hwMap = hwSetting.value as Record<string, any>;
    }
  } catch {
    // Non-fatal if settings key not yet created
  }

  const cutoffMs = Date.now() - 2 * 60 * 1000;
  return (data || []).map((kiosk) => {
    let effectiveStatus = kiosk.status;
    const isStale = !kiosk.last_heartbeat || new Date(kiosk.last_heartbeat).getTime() < cutoffMs;
    if (isStale && effectiveStatus !== 'MAINTENANCE' && effectiveStatus !== 'DISABLED') {
      effectiveStatus = 'OFFLINE';
    }

    return {
      ...kiosk,
      status: effectiveStatus,
      hardware_model: hwMap[kiosk.id]?.hardware_model || null,
    };
  });
}

export async function dbGetKiosk(id: string): Promise<DbKiosk | null> {
  if (!isConfigured()) return null;
  const { data, error } = await supabaseAdmin
    .from('kiosks')
    .select('*')
    .eq('id', id)
    .single();
  if (error) return null;

  // Retrieve hardware model if stored
  try {
    const { data: hwSetting } = await supabaseAdmin
      .from('settings')
      .select('value')
      .eq('key', 'kiosk_hardware_info')
      .single();
    if (hwSetting?.value) {
      const hwMap = hwSetting.value as Record<string, any>;
      data.hardware_model = hwMap[id]?.hardware_model || null;
    }
  } catch {
    // Non-fatal
  }

  const cutoffMs = Date.now() - 2 * 60 * 1000;
  const isStale = !data.last_heartbeat || new Date(data.last_heartbeat).getTime() < cutoffMs;
  if (isStale && data.status !== 'MAINTENANCE' && data.status !== 'DISABLED') {
    data.status = 'OFFLINE';
  }

  return data;
}

export async function dbUpdateKioskHeartbeat(
  kioskId: string,
  telemetry: {
    cpu_temp_celsius?: number;
    ram_usage_percent?: number;
    disk_usage_percent?: number;
    agent_version?: string;
    ip_address?: string;
    status?: string;
  }
): Promise<void> {
  if (!isConfigured()) return;
  await supabaseAdmin
    .from('kiosks')
    .update({
      ...telemetry,
      last_heartbeat: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', kioskId);
}

export async function dbUpdateKioskStatus(kioskId: string, status: string): Promise<void> {
  if (!isConfigured()) return;
  await supabaseAdmin
    .from('kiosks')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', kioskId);
}

export async function dbMarkKiosksOffline(thresholdMinutes = 2): Promise<void> {
  if (!isConfigured()) return;
  const cutoff = new Date(Date.now() - thresholdMinutes * 60 * 1000).toISOString();

  // Mark kiosks offline where heartbeat is older than cutoff OR null
  try {
    await supabaseAdmin
      .from('kiosks')
      .update({ status: 'OFFLINE', updated_at: new Date().toISOString() })
      .or(`last_heartbeat.lt.${cutoff},last_heartbeat.is.null`)
      .neq('status', 'MAINTENANCE')
      .neq('status', 'DISABLED')
      .neq('status', 'OFFLINE');
  } catch (err) {
    console.warn('[DB] dbMarkKiosksOffline kiosks error:', err);
  }

  try {
    await supabaseAdmin
      .from('devices')
      .update({ status: 'OFFLINE', updated_at: new Date().toISOString() })
      .or(`last_heartbeat.lt.${cutoff},last_heartbeat.is.null`)
      .neq('status', 'MAINTENANCE')
      .neq('status', 'REVOKED')
      .neq('status', 'OFFLINE');
  } catch (err) {
    console.warn('[DB] dbMarkKiosksOffline devices error:', err);
  }
}

// ─── Devices ──────────────────────────────────────────────────────────────────

export async function dbUpdateDeviceHeartbeat(
  deviceId: string,
  telemetry: {
    cpu_temp_celsius?: number;
    ram_usage_percent?: number;
    disk_usage_percent?: number;
    agent_version?: string;
    ip_address?: string;
    status?: string;
  }
): Promise<void> {
  if (!isConfigured()) return;
  await supabaseAdmin
    .from('devices')
    .update({
      ...telemetry,
      last_heartbeat: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', deviceId);
}

// ─── Printers ─────────────────────────────────────────────────────────────────

export async function dbGetPrinters(organizationId?: string, kioskId?: string): Promise<DbPrinter[]> {
  if (!isConfigured()) return [];
  let query = supabaseAdmin.from('printers').select('*').order('priority', { ascending: true });
  if (organizationId) query = query.eq('organization_id', organizationId);
  if (kioskId) query = query.eq('kiosk_id', kioskId);
  const { data, error } = await query;
  if (error) {
    console.error('[DB] getPrinters error:', error.message);
    return [];
  }
  const printers = (data || []) as DbPrinter[];
  const now = Date.now();

  // Reconcile status: If a printer is marked READY, but has never received hardware telemetry
  // or hasn't had heartbeat detection in over 180 seconds, reflect it as OFFLINE
  return printers.map((p) => {
    if (p.status === 'READY') {
      if (!p.last_detected_at || (now - new Date(p.last_detected_at).getTime() > 180000)) {
        return {
          ...p,
          status: 'OFFLINE' as const,
          last_error: p.last_error || 'Printer not detected on USB or network',
        };
      }
    }
    return p;
  });
}

export async function dbGetPrinter(id: string): Promise<DbPrinter | null> {
  if (!isConfigured()) return null;
  const { data, error } = await supabaseAdmin.from('printers').select('*').eq('id', id).single();
  if (error) return null;
  return data;
}

export async function dbCreatePrinter(printer: Omit<DbPrinter, 'id' | 'created_at' | 'updated_at'>): Promise<DbPrinter | null> {
  if (!isConfigured()) return null;
  const { data, error } = await supabaseAdmin
    .from('printers')
    .insert({ ...printer })
    .select()
    .single();
  if (error) {
    console.error('[DB] createPrinter error:', error.message);
    return null;
  }
  return data;
}

export async function dbUpdatePrinter(id: string, updates: Partial<DbPrinter>): Promise<DbPrinter | null> {
  if (!isConfigured()) return null;
  const { data, error } = await supabaseAdmin
    .from('printers')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  if (error) {
    console.error('[DB] updatePrinter error:', error.message);
    return null;
  }
  return data;
}

export async function dbDeletePrinter(id: string): Promise<boolean> {
  if (!isConfigured()) return false;
  try {
    await supabaseAdmin
      .from('printer_routing')
      .update({ bw_primary_printer_id: null })
      .eq('bw_primary_printer_id', id);
    await supabaseAdmin
      .from('printer_routing')
      .update({ bw_backup_printer_id: null })
      .eq('bw_backup_printer_id', id);
    await supabaseAdmin
      .from('printer_routing')
      .update({ color_primary_printer_id: null })
      .eq('color_primary_printer_id', id);
    await supabaseAdmin
      .from('printer_routing')
      .update({ color_backup_printer_id: null })
      .eq('color_backup_printer_id', id);

    const { error } = await supabaseAdmin.from('printers').delete().eq('id', id);
    if (error) {
      console.error('[DB] deletePrinter error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error('[DB] deletePrinter exception:', err);
    return false;
  }
}

export async function dbRecordPrinterError(
  printerId: string,
  kioskId: string,
  cupsQueueName: string | null,
  errorState: string,
  errorMessage: string | null
): Promise<void> {
  if (!isConfigured()) return;
  try {
    await supabaseAdmin.from('printer_error_logs').insert({
      printer_id: printerId,
      kiosk_id: kioskId,
      cups_queue_name: cupsQueueName,
      error_state: errorState,
      error_message: errorMessage,
      occurred_at: new Date().toISOString(),
    });
  } catch (err) {
    console.warn('[DB] recordPrinterError failed:', err);
  }
}

export async function dbGetPrinterErrorLogs(printerId: string, limit = 20): Promise<DbPrinterErrorLog[]> {
  if (!isConfigured()) return [];
  try {
    const { data, error } = await supabaseAdmin
      .from('printer_error_logs')
      .select('*')
      .eq('printer_id', printerId)
      .order('occurred_at', { ascending: false })
      .limit(limit);
    if (error) {
      console.warn('[DB] getPrinterErrorLogs error:', error.message);
      return [];
    }
    return data || [];
  } catch (err) {
    console.warn('[DB] getPrinterErrorLogs exception:', err);
    return [];
  }
}

export async function dbGetPrinterPrintHistory(printerId: string, limit = 20): Promise<any[]> {
  if (!isConfigured()) return [];
  try {
    const { data, error } = await supabaseAdmin
      .from('print_jobs')
      .select('id, pages_total, copies, is_color, is_duplex, status, created_at, updated_at')
      .eq('printer_id', printerId)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) {
      console.warn('[DB] getPrinterPrintHistory error:', error.message);
      return [];
    }
    return data || [];
  } catch (err) {
    console.warn('[DB] getPrinterPrintHistory exception:', err);
    return [];
  }
}

export async function dbUpsertDiscoveredPrinters(
  kioskId: string,
  discoveredList: Array<Record<string, any>>,
  organizationId?: string
): Promise<{ updatedCount: number; addedCount: number; printers: DbPrinter[] }> {
  if (!isConfigured() || !Array.isArray(discoveredList) || discoveredList.length === 0) {
    return { updatedCount: 0, addedCount: 0, printers: [] };
  }

  try {
    const existingPrinters = await dbGetPrinters(undefined, kioskId);
    let updatedCount = 0;
    let addedCount = 0;
    const matchedPrinterIds = new Set<string>();

    for (const item of discoveredList) {
      const queueName = item.cups_queue_name || item.queue_name;
      const deviceUri = item.device_uri || item.uri;
      const hardwareId = item.hardware_id;

      // Match existing printer by hardware identity, queue name, URI, or fuzzy model/manufacturer
      const match = existingPrinters.find((p) => {
        if (hardwareId && p.hardware_id && p.hardware_id === hardwareId) return true;
        if (queueName && p.cups_queue_name && p.cups_queue_name.toLowerCase() === queueName.toLowerCase()) return true;
        if (deviceUri && p.device_uri && p.device_uri.toLowerCase() === deviceUri.toLowerCase()) return true;

        // Broad match Pantum series
        const isItemPantum = (item.manufacturer || '').toLowerCase().includes('pantum') ||
                             (queueName || '').toLowerCase().includes('pantum') ||
                             (item.model || '').toLowerCase().includes('pantum') ||
                             (item.model || '').toLowerCase().includes('m710');
        const isPrinterPantum = (p.manufacturer || '').toLowerCase().includes('pantum') ||
                                (p.cups_queue_name || '').toLowerCase().includes('pantum') ||
                                (p.model || '').toLowerCase().includes('pantum') ||
                                (p.model || '').toLowerCase().includes('m710') ||
                                p.id === '44444444-4444-4444-4444-444444444444';
        if (isItemPantum && isPrinterPantum) return true;

        // Broad match HP LaserJet P1108 (keep separate from HP Laser 108w)
        const itemModelLower = (item.model || '').toLowerCase();
        const itemQueueLower = (queueName || '').toLowerCase();
        const pModelLower = (p.model || '').toLowerCase();
        const pQueueLower = (p.cups_queue_name || '').toLowerCase();

        const isItemP1108 = itemModelLower.includes('p1108') || itemQueueLower.includes('p1108');
        const isPrinterP1108 = pModelLower.includes('p1108') || pQueueLower.includes('p1108');
        if (isItemP1108 && isPrinterP1108) return true;
        if (isItemP1108 !== isPrinterP1108) return false;

        // Broad match HP Laser 108w (only when neither is P1108)
        const isItem108w = itemModelLower.includes('108w') || itemQueueLower.includes('108w') || itemQueueLower.includes('laser_108');
        const isPrinter108w = pModelLower.includes('108w') || pQueueLower.includes('108w') || pQueueLower.includes('laser_108');
        if (isItem108w && isPrinter108w) return true;

        return false;
      });

      const status = item.status || 'READY';
      const lastError = item.last_error || item.error_message || null;
      const now = new Date().toISOString();

      if (match) {
        matchedPrinterIds.add(match.id);
        const isPantum = (match.manufacturer || '').toLowerCase().includes('pantum') ||
                         (match.cups_queue_name || '').toLowerCase().includes('pantum') ||
                         match.id === '44444444-4444-4444-4444-444444444444';

        // Update existing record with live telemetry from Raspberry Pi
        const updates: Partial<DbPrinter> = {
          status,
          last_detected_at: now,
          updated_at: now,
          cups_queue_name: queueName || match.cups_queue_name,
        };
        if (lastError !== undefined) updates.last_error = lastError;
        if (item.supports_color !== undefined) updates.supports_color = Boolean(item.supports_color);
        if (item.supports_duplex !== undefined) updates.supports_duplex = Boolean(item.supports_duplex);
        if (item.model) updates.model = item.model;
        if (item.manufacturer) updates.manufacturer = item.manufacturer;
        if (deviceUri) updates.device_uri = deviceUri;
        if (hardwareId && !match.hardware_id) updates.hardware_id = hardwareId;
        if (item.capabilities) updates.capabilities = item.capabilities;
        if (isPantum || item.is_default) updates.is_default = true;
        if (!match.organization_id && organizationId) updates.organization_id = organizationId;

        await dbUpdatePrinter(match.id, updates);
        store.updatePrinter(match.id, updates as any);
        updatedCount++;

        // Record error if in error state
        if (['ERROR', 'PAPER_OUT', 'TONER_EMPTY', 'STOPPED', 'OFFLINE'].includes(status)) {
          await dbRecordPrinterError(match.id, kioskId, match.cups_queue_name, status, lastError);
        }

        // Record telemetry snapshot
        await supabaseAdmin.from('printer_telemetry').insert({
          printer_id: match.id,
          kiosk_id: kioskId,
          status,
          cups_state: item.cups_state || status,
          cups_reasons: item.cups_reasons || [],
          recorded_at: now,
        });
      } else {
        // Enforce maximum capacity (up to 10 to comfortably allow 5+ printers)
        if (existingPrinters.length + addedCount < 10) {
          const printerName = item.printer_name || item.display_name || item.model || queueName || 'Discovered Printer';
          const manufacturer = item.manufacturer || 'Generic';
          const model = item.model || printerName;
          const isDefault = existingPrinters.length === 0;

          const created = await dbCreatePrinter({
            organization_id: item.organization_id || organizationId || null,
            kiosk_id: kioskId,
            printer_name: printerName,
            display_name: item.display_name || printerName,
            manufacturer,
            model,
            cups_queue_name: queueName || `printer_${Date.now()}`,
            connection_type: item.connection_type || 'USB',
            status,
            printer_type: item.supports_color ? 'COLOR' : 'BW',
            enabled: true,
            priority: existingPrinters.length + addedCount + 1,
            is_default: isDefault,
            supports_color: Boolean(item.supports_color),
            supports_duplex: Boolean(item.supports_duplex),
            capabilities: item.capabilities || {
              color: Boolean(item.supports_color),
              grayscale: true,
              duplex: Boolean(item.supports_duplex),
              paper_sizes: item.paper_sizes || ['A4'],
            },
            device_uri: deviceUri || null,
            hardware_id: hardwareId || null,
            last_detected_at: now,
            last_successful_print: null,
            last_test_print: null,
            last_error: lastError,
          });

          if (created) {
            matchedPrinterIds.add(created.id);
            addedCount++;
            if (['ERROR', 'PAPER_OUT', 'TONER_EMPTY', 'STOPPED', 'OFFLINE'].includes(status)) {
              await dbRecordPrinterError(created.id, kioskId, created.cups_queue_name, status, lastError);
            }
          }
        }
      }
    }

    // RECONCILIATION: Any printer for this kiosk that was NOT discovered/reported by the physical Raspberry Pi
    // is NOT connected. Transition it immediately to OFFLINE so false ONLINE badges are eliminated.
    const nowStr = new Date().toISOString();
    for (const p of existingPrinters) {
      if (!matchedPrinterIds.has(p.id)) {
        await dbUpdatePrinter(p.id, {
          status: 'OFFLINE',
          last_error: 'Printer not detected on USB or network',
          updated_at: nowStr,
        });
        store.updatePrinter(p.id, {
          status: 'OFFLINE',
          last_error: 'Printer not detected on USB or network',
        });
        updatedCount++;
      }
    }

    const refreshed = await dbGetPrinters(undefined, kioskId);

    // Smart non-overwriting routing auto-assignment:
    // Respects admin routing changes! Only populates missing primary/backup slots
    // or wires up a newly connected second printer as backup for zero-downtime failover.
    const readyBw = refreshed.filter((p) => p.enabled && p.status === 'READY' && !p.supports_color);
    if (readyBw.length > 0) {
      const currentRouting = await dbGetRouting(kioskId);
      const isPantumPrinter = (p: DbPrinter) =>
        (p.manufacturer || '').toLowerCase().includes('pantum') ||
        (p.cups_queue_name || '').toLowerCase().includes('pantum') ||
        p.id === '44444444-4444-4444-4444-444444444444';

      // Prefer duplex-capable / Pantum as initial default primary when no primary is configured
      const preferredPrimary = readyBw.find(isPantumPrinter) || readyBw.find((p) => p.supports_duplex) || readyBw[0];

      if (!currentRouting) {
        const backupCandidate = readyBw.find((p) => p.id !== preferredPrimary.id) || null;
        await dbUpsertRouting(kioskId, {
          bw_primary_printer_id: preferredPrimary.id,
          bw_backup_printer_id: backupCandidate ? backupCandidate.id : null,
          auto_backup_enabled: true,
        });
      } else {
        const primaryExists = Boolean(
          currentRouting.bw_primary_printer_id &&
          refreshed.some((p) => p.id === currentRouting.bw_primary_printer_id && p.enabled)
        );
        const targetPrimaryId = primaryExists
          ? currentRouting.bw_primary_printer_id!
          : preferredPrimary.id;

        const backupExists = Boolean(
          currentRouting.bw_backup_printer_id &&
          currentRouting.bw_backup_printer_id !== targetPrimaryId &&
          refreshed.some((p) => p.id === currentRouting.bw_backup_printer_id && p.enabled)
        );
        const backupCandidate = readyBw.find((p) => p.id !== targetPrimaryId);

        const needsPrimaryUpdate = !primaryExists;
        const needsBackupUpdate = !backupExists && Boolean(backupCandidate);

        if (needsPrimaryUpdate || needsBackupUpdate) {
          await dbUpsertRouting(kioskId, {
            ...currentRouting,
            bw_primary_printer_id: targetPrimaryId,
            bw_backup_printer_id: backupExists
              ? currentRouting.bw_backup_printer_id
              : (backupCandidate ? backupCandidate.id : currentRouting.bw_backup_printer_id),
            auto_backup_enabled: needsBackupUpdate ? true : currentRouting.auto_backup_enabled,
          });
        }
      }
    }

    // Smart non-overwriting Color routing auto-assignment:
    // Respects admin selection! Only populates missing color_primary / color_backup
    // or wires up a newly connected Color printer so Color jobs route properly out of the box.
    const readyColor = refreshed.filter((p) => p.enabled && p.status === 'READY' && p.supports_color);
    if (readyColor.length > 0) {
      const currentRouting = await dbGetRouting(kioskId);
      const preferredColorPrimary = readyColor[0];

      if (!currentRouting) {
        const colorBackup = readyColor.find((p) => p.id !== preferredColorPrimary.id) || null;
        await dbUpsertRouting(kioskId, {
          color_primary_printer_id: preferredColorPrimary.id,
          color_backup_printer_id: colorBackup ? colorBackup.id : null,
          auto_backup_enabled: true,
        });
      } else {
        const colorPrimaryValid = Boolean(
          currentRouting.color_primary_printer_id &&
          refreshed.some((p) => p.id === currentRouting.color_primary_printer_id && p.enabled && p.supports_color)
        );
        const targetColorPrimaryId = colorPrimaryValid
          ? currentRouting.color_primary_printer_id!
          : preferredColorPrimary.id;

        const colorBackupValid = Boolean(
          currentRouting.color_backup_printer_id &&
          currentRouting.color_backup_printer_id !== targetColorPrimaryId &&
          refreshed.some((p) => p.id === currentRouting.color_backup_printer_id && p.enabled && p.supports_color)
        );
        const colorBackupCandidate = readyColor.find((p) => p.id !== targetColorPrimaryId);

        const needsColorPrimary = !colorPrimaryValid;
        const needsColorBackup = !colorBackupValid && Boolean(colorBackupCandidate);

        if (needsColorPrimary || needsColorBackup) {
          await dbUpsertRouting(kioskId, {
            ...currentRouting,
            color_primary_printer_id: targetColorPrimaryId,
            color_backup_printer_id: colorBackupValid
              ? currentRouting.color_backup_printer_id
              : (colorBackupCandidate ? colorBackupCandidate.id : currentRouting.color_backup_printer_id),
            auto_backup_enabled: needsColorBackup ? true : currentRouting.auto_backup_enabled,
          });
        }
      }
    }

    return { updatedCount, addedCount, printers: refreshed };
  } catch (err) {
    console.error('[DB] dbUpsertDiscoveredPrinters error:', err);
    return { updatedCount: 0, addedCount: 0, printers: [] };
  }
}

// ─── Printer Routing ─────────────────────────────────────────────────────────

export async function dbGetRoutings(kioskIds?: string[]): Promise<DbPrinterRouting[]> {
  if (!isConfigured()) return [];
  let query = supabaseAdmin.from('printer_routing').select('*');
  if (kioskIds && kioskIds.length > 0) {
    query = query.in('kiosk_id', kioskIds);
  }
  const { data, error } = await query;
  if (error) {
    console.error('[DB] getRoutings error:', error.message);
    return [];
  }
  return data || [];
}

export async function dbGetRouting(kioskId: string): Promise<DbPrinterRouting | null> {
  if (!isConfigured()) return null;
  const { data, error } = await supabaseAdmin
    .from('printer_routing')
    .select('*')
    .eq('kiosk_id', kioskId)
    .single();
  if (error) return null;
  return data;
}

export async function dbUpsertRouting(
  kioskId: string,
  routing: Partial<DbPrinterRouting>
): Promise<DbPrinterRouting | null> {
  if (!isConfigured()) return null;
  const payload: Record<string, unknown> = {
    kiosk_id: kioskId,
    updated_at: new Date().toISOString(),
  };
  if (routing.bw_primary_printer_id !== undefined) payload.bw_primary_printer_id = routing.bw_primary_printer_id;
  if (routing.bw_backup_printer_id !== undefined) payload.bw_backup_printer_id = routing.bw_backup_printer_id;
  if (routing.color_primary_printer_id !== undefined) payload.color_primary_printer_id = routing.color_primary_printer_id;
  if (routing.color_backup_printer_id !== undefined) payload.color_backup_printer_id = routing.color_backup_printer_id;
  if (routing.auto_backup_enabled !== undefined) payload.auto_backup_enabled = routing.auto_backup_enabled;

  const { data, error } = await supabaseAdmin
    .from('printer_routing')
    .upsert(payload, { onConflict: 'kiosk_id' })
    .select()
    .single();
  if (error) {
    console.error('[DB] upsertRouting error:', error.message);
    return null;
  }
  return data;
}

// ─── Webhook Events (Idempotency) ─────────────────────────────────────────────

export async function dbHasWebhookEvent(eventId: string): Promise<boolean> {
  if (!isConfigured()) return false;
  const { data, error } = await supabaseAdmin
    .from('webhook_events')
    .select('id')
    .eq('id', eventId)
    .single();
  if (error) return false;
  return Boolean(data);
}

export async function dbRecordWebhookEvent(
  eventId: string,
  organizationId: string | null,
  eventType: string,
  payload: Record<string, unknown>
): Promise<void> {
  if (!isConfigured()) return;
  await supabaseAdmin
    .from('webhook_events')
    .upsert(
      {
        id: eventId,
        organization_id: organizationId,
        event_type: eventType,
        payload,
        processed_at: new Date().toISOString(),
      },
      { onConflict: 'id', ignoreDuplicates: true }
    );
}

// ─── Payments ─────────────────────────────────────────────────────────────────

export async function dbGetPaymentOrder(razorpayOrderId: string): Promise<Record<string, unknown> | null> {
  if (!isConfigured()) return null;
  const { data, error } = await supabaseAdmin
    .from('payment_orders')
    .select('*')
    .eq('razorpay_order_id', razorpayOrderId)
    .limit(1)
    .maybeSingle();
  if (error) return null;
  return data;
}

export async function dbGetPaymentOrders(razorpayOrderId: string): Promise<Record<string, unknown>[]> {
  if (!isConfigured()) return [];
  const { data, error } = await supabaseAdmin
    .from('payment_orders')
    .select('*')
    .eq('razorpay_order_id', razorpayOrderId);
  if (error) return [];
  return data || [];
}

export async function dbCreatePaymentOrder(order: {
  job_id: string;
  organization_id: string;
  razorpay_order_id: string;
  amount_paise: number;
  currency?: string;
}): Promise<Record<string, unknown> | null> {
  if (!isConfigured()) return null;
  const { data, error } = await supabaseAdmin
    .from('payment_orders')
    .insert({ ...order, currency: order.currency || 'INR', status: 'CREATED' })
    .select()
    .single();
  if (error) {
    console.error('[DB] createPaymentOrder error:', error.message);
    return null;
  }
  return data;
}

export async function dbRecordPaymentTransaction(tx: {
  job_id: string;
  organization_id: string;
  razorpay_order_id: string;
  razorpay_payment_id: string;
  amount_paise: number;
  currency?: string;
  raw_payload?: Record<string, unknown>;
}): Promise<void> {
  if (!isConfigured()) return;
  await supabaseAdmin.from('payment_transactions').upsert(
    {
      ...tx,
      currency: tx.currency || 'INR',
      status: 'SUCCESS',
      verified_at: new Date().toISOString(),
    },
    { onConflict: 'razorpay_payment_id', ignoreDuplicates: true }
  );
}

// ─── Audit Logs ───────────────────────────────────────────────────────────────

export async function dbWriteAuditLog(log: {
  admin_email: string;
  action: string;
  target_type: string;
  target_id?: string | null;
  details?: Record<string, unknown> | null;
  ip_address?: string | null;
  organization_id?: string | null;
}): Promise<void> {
  if (!isConfigured()) return;
  await supabaseAdmin.from('admin_audit_logs').insert({
    ...log,
    created_at: new Date().toISOString(),
  });
}

export async function dbGetAuditLogs(
  organizationId?: string,
  limit = 50
): Promise<DbAuditLog[]> {
  if (!isConfigured()) return [];
  let query = supabaseAdmin
    .from('admin_audit_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (organizationId) query = query.eq('organization_id', organizationId);
  const { data, error } = await query;
  if (error) return [];
  return data || [];
}

// ─── System Logs ──────────────────────────────────────────────────────────────

export async function dbWriteSystemLog(log: {
  level: string;
  component: string;
  kiosk_id?: string | null;
  job_id?: string | null;
  message: string;
  metadata?: Record<string, unknown> | null;
}): Promise<void> {
  if (!isConfigured()) return;
  await supabaseAdmin.from('system_logs').insert({
    ...log,
    created_at: new Date().toISOString(),
  });
}

// ─── Device Commands ──────────────────────────────────────────────────────────

export async function dbCreateDeviceCommand(cmd: {
  device_id: string;
  organization_id: string;
  command_type: string;
  payload?: Record<string, unknown>;
  expires_at: string;
}): Promise<Record<string, unknown> | null> {
  if (!isConfigured()) return null;
  const { data, error } = await supabaseAdmin
    .from('device_commands')
    .insert({
      ...cmd,
      payload: cmd.payload || {},
      status: 'PENDING',
    })
    .select()
    .single();
  if (error) {
    console.error('[DB] createDeviceCommand error:', error.message);
    return null;
  }
  return data;
}

export async function dbGetPendingCommands(deviceId: string): Promise<Record<string, unknown>[]> {
  if (!isConfigured()) return [];
  const now = new Date().toISOString();
  const { data, error } = await supabaseAdmin
    .from('device_commands')
    .select('*')
    .eq('device_id', deviceId)
    .eq('status', 'PENDING')
    .gt('expires_at', now)
    .order('created_at', { ascending: true })
    .limit(10);
  if (error) return [];
  return data || [];
}

export async function dbUpdateDeviceCommandStatus(
  commandId: string,
  status: string,
  result?: Record<string, unknown>
): Promise<void> {
  if (!isConfigured()) return;
  await supabaseAdmin
    .from('device_commands')
    .update({
      status,
      result: result || null,
      acknowledged_at: new Date().toISOString(),
    })
    .eq('id', commandId);
}

// ─── Locations ────────────────────────────────────────────────────────────────

export async function dbGetLocations(organizationId?: string): Promise<Record<string, unknown>[]> {
  if (!isConfigured()) return [];
  let query = supabaseAdmin.from('locations').select('*').order('created_at', { ascending: true });
  if (organizationId) query = query.eq('organization_id', organizationId);
  const { data, error } = await query;
  if (error) return [];
  return data || [];
}

// ─── FIFO Print Queue & Job Operations ────────────────────────────────────────

/**
 * Creates a persistent print job with a secure customer access token and idempotency key.
 */
export async function dbCreatePrintJob(job: {
  id: string;
  organization_id: string;
  session_id?: string | null;
  kiosk_id: string;
  printer_id?: string | null;
  pages_total?: number;
  pages_selected?: string;
  copies?: number;
  is_color?: boolean;
  is_duplex?: boolean;
  orientation?: string;
  paper_size?: string;
  calculated_amount: number;
  amount_paise?: number;
  idempotency_key?: string;
  document_name?: string | null;
  file_storage_path?: string | null;
  file_url?: string | null;
  status?: PrintJobStatus;
}): Promise<DbPrintJob | null> {
  if (!isConfigured()) return null;

  const accessToken = randomBytes(24).toString('hex');
  const amountPaise = job.amount_paise || Math.round(job.calculated_amount * 100);
  const idempotencyKey = job.idempotency_key || `idmp_${job.id}_${Date.now()}`;

  const newJob: Partial<DbPrintJob> = {
    id: job.id,
    organization_id: job.organization_id,
    session_id: isValidUuid(job.session_id) ? job.session_id : null,
    kiosk_id: job.kiosk_id,
    printer_id: job.printer_id || null,
    status: job.status || 'CREATED',
    pages_total: job.pages_total ?? 1,
    pages_selected: job.pages_selected || 'All',
    copies: job.copies ?? 1,
    is_color: Boolean(job.is_color),
    is_duplex: Boolean(job.is_duplex),
    orientation: job.orientation || 'portrait',
    paper_size: job.paper_size || 'A4',
    calculated_amount: job.calculated_amount,
    amount_paise: amountPaise,
    idempotency_key: idempotencyKey,
    customer_access_token: accessToken,
    document_name: job.document_name || null,
    file_storage_path: job.file_storage_path || null,
    file_url: job.file_url || null,
    retry_count: 0,
    max_retries: 3,
    created_at: new Date().toISOString(),
  };

  const { data, error } = await supabaseAdmin
    .from('print_jobs')
    .insert(newJob)
    .select()
    .single();

  if (error) {
    console.error('[DB] createPrintJob error:', error.message);
    return null;
  }
  return data;
}

/**
 * Retrieves a print job by its primary ID.
 */
export async function dbGetPrintJob(id: string): Promise<DbPrintJob | null> {
  if (!isConfigured()) return null;
  const { data, error } = await supabaseAdmin
    .from('print_jobs')
    .select('*')
    .eq('id', id)
    .single();
  if (error) return null;
  return data;
}

/**
 * Privacy-preserving lookup: customer retrieves only their own job via unguessable access token.
 * Prevents enumeration or access to other customers' jobs.
 */
export async function dbGetPrintJobByToken(accessToken: string): Promise<DbPrintJob | null> {
  if (!isConfigured() || !accessToken) return null;
  const { data, error } = await supabaseAdmin
    .from('print_jobs')
    .select('*')
    .eq('customer_access_token', accessToken)
    .single();
  if (error) return null;
  return data;
}

/**
 * Enqueues a verified job into the physical printer's FIFO queue.
 * Sets status to QUEUED and records queued_at timestamp.
 */
export async function dbEnqueuePrintJob(
  jobId: string,
  printerId?: string
): Promise<DbPrintJob | null> {
  if (!isConfigured()) return null;

  const updates: Record<string, unknown> = {
    status: 'QUEUED',
    queued_at: new Date().toISOString(),
  };
  if (printerId) updates.printer_id = printerId;

  const { data, error } = await supabaseAdmin
    .from('print_jobs')
    .update(updates)
    .eq('id', jobId)
    .select()
    .single();

  if (error) {
    console.error('[DB] enqueuePrintJob error:', error.message);
    return null;
  }
  return data;
}

/**
 * Atomically claims the next eligible FIFO job for a kiosk or physical printer.
 * Uses PostgreSQL RPC function with SELECT FOR UPDATE SKIP LOCKED to prevent
 * multiple workers or concurrent dispatches from claiming the same job.
 */
export async function dbClaimNextPrintJob(
  kioskId: string,
  workerId: string,
  leaseSeconds = 60,
  printerId?: string
): Promise<DbPrintJob | null> {
  if (!isConfigured()) return null;

  // Try RPC claim_next_print_job first
  const { data: rpcData, error: rpcError } = await supabaseAdmin.rpc('claim_next_print_job', {
    p_kiosk_id: kioskId,
    p_worker_id: workerId,
    p_lease_seconds: leaseSeconds,
    p_printer_id: printerId || null,
  });

  if (!rpcError && rpcData && rpcData.length > 0) {
    return rpcData[0] as DbPrintJob;
  }

  // Fallback transactional claim if RPC migration is pending
  const now = new Date();
  const leaseExpires = new Date(now.getTime() + leaseSeconds * 1000).toISOString();

  // Find oldest queued job
  let query = supabaseAdmin
    .from('print_jobs')
    .select('*')
    .eq('kiosk_id', kioskId)
    .eq('status', 'QUEUED')
    .order('queue_sequence', { ascending: true })
    .order('queued_at', { ascending: true })
    .limit(1);

  if (printerId) query = query.eq('printer_id', printerId);

  const { data: candidates } = await query;
  if (!candidates || candidates.length === 0) return null;

  const candidate = candidates[0];

  // Atomically claim candidate with lease
  const { data: claimed, error: claimErr } = await supabaseAdmin
    .from('print_jobs')
    .update({
      status: 'DISPATCHED',
      worker_lease_id: workerId,
      dispatched_at: now.toISOString(),
      lease_expires_at: leaseExpires,
    })
    .eq('id', candidate.id)
    .eq('status', 'QUEUED') // Optimistic locking guard
    .select()
    .single();

  if (claimErr || !claimed) return null;
  return claimed;
}

/**
 * Worker acknowledges receipt of job and provides initial CUPS job id.
 */
export async function dbAcknowledgePrintJob(
  jobId: string,
  workerId: string,
  cupsJobId?: number
): Promise<void> {
  if (!isConfigured()) return;
  const updates: Record<string, unknown> = {
    status: 'ACKNOWLEDGED',
    acknowledged_at: new Date().toISOString(),
  };
  if (cupsJobId) updates.cups_job_id = cupsJobId;

  await supabaseAdmin
    .from('print_jobs')
    .update(updates)
    .eq('id', jobId)
    .eq('worker_lease_id', workerId);
}

/**
 * Updates status of a print job with timestamp and error auditing.
 */
export async function dbUpdatePrintJobStatus(
  jobId: string,
  status: PrintJobStatus,
  errorMessage?: string,
  cupsJobId?: number,
  extra?: {
    printerId?: string;
    retryCount?: number;
  }
): Promise<void> {
  if (!isConfigured()) return;

  const now = new Date().toISOString();
  const updates: Record<string, unknown> = {
    status,
  };
  if (errorMessage !== undefined) {
    updates.error_message = errorMessage;
    if (['FAILED', 'RECOVERY_REQUIRED', 'OUTCOME_UNCERTAIN'].includes(status)) {
      updates.failure_reason = errorMessage;
    }
  }
  if (cupsJobId !== undefined) updates.cups_job_id = cupsJobId;
  if (extra?.printerId) updates.printer_id = extra.printerId;
  if (extra?.retryCount !== undefined) updates.retry_count = extra.retryCount;

  if (status === 'DISPATCHED' || status === 'ACKNOWLEDGED') updates.assigned_at = now;
  if (status === 'PRINTING') updates.printing_started_at = now;
  if (status === 'COMPLETED') updates.completed_at = now;

  await supabaseAdmin
    .from('print_jobs')
    .update(updates)
    .eq('id', jobId);
}

/**
 * Updates print job configuration parameters and recalculations in Supabase.
 */
export async function dbUpdatePrintJobConfig(
  jobId: string,
  config: {
    pages_total?: number;
    pages_selected?: string;
    copies?: number;
    is_color?: boolean;
    is_duplex?: boolean;
    orientation?: string;
    calculated_amount?: number;
    amount_paise?: number;
    printer_id?: string | null;
  }
): Promise<void> {
  if (!isConfigured()) return;
  const updates: Record<string, unknown> = {};
  if (config.pages_total !== undefined) updates.pages_total = config.pages_total;
  if (config.pages_selected !== undefined) updates.pages_selected = config.pages_selected;
  if (config.copies !== undefined) updates.copies = config.copies;
  if (config.is_color !== undefined) updates.is_color = config.is_color;
  if (config.is_duplex !== undefined) updates.is_duplex = config.is_duplex;
  if (config.orientation !== undefined) updates.orientation = config.orientation;
  if (config.calculated_amount !== undefined) updates.calculated_amount = config.calculated_amount;
  if (config.amount_paise !== undefined) updates.amount_paise = config.amount_paise;
  if (config.printer_id !== undefined) updates.printer_id = config.printer_id;

  const { error } = await supabaseAdmin
    .from('print_jobs')
    .update(updates)
    .eq('id', jobId);

  if (error) {
    console.error('[DB] updatePrintJobConfig error:', error.message);
  }
}

/**
 * Calculates deterministic queue position and wait estimates for customer UI.
 */
export async function dbGetJobQueuePosition(jobId: string): Promise<DbQueueStatus | null> {
  if (!isConfigured()) return null;

  // Try RPC function first
  const { data: rpcData, error: rpcError } = await supabaseAdmin.rpc('get_job_queue_position', {
    p_job_id: jobId,
  });

  if (!rpcError && rpcData && rpcData.length > 0) {
    return rpcData[0] as DbQueueStatus;
  }

  // Fallback calculation in Node.js
  const job = await dbGetPrintJob(jobId);
  if (!job) return null;

  let printerName = 'Assigned Printer';
  if (job.printer_id) {
    const printer = await dbGetPrinter(job.printer_id);
    if (printer) printerName = printer.display_name || printer.printer_name;
  }

  if (!job.printer_id) {
    return {
      job_id: job.id,
      printer_id: null,
      printer_name: printerName,
      queue_sequence: job.queue_sequence || 0,
      jobs_ahead: 0,
      queue_position: 1,
      status: job.status,
      status_label: getFriendlyStatusLabel(job.status, 0),
      estimated_wait_seconds: 0,
    };
  }

  // Count jobs ahead in queue for the same printer
  const { count } = await supabaseAdmin
    .from('print_jobs')
    .select('*', { count: 'exact', head: true })
    .eq('printer_id', job.printer_id)
    .in('status', ['QUEUED', 'DISPATCHED', 'ACKNOWLEDGED', 'SUBMITTED_TO_CUPS', 'PRINTING'])
    .lt('queue_sequence', job.queue_sequence || Number.MAX_SAFE_INTEGER);

  const jobsAhead = count || 0;
  const position = jobsAhead + 1;

  return {
    job_id: job.id,
    printer_id: job.printer_id,
    printer_name: printerName,
    queue_sequence: job.queue_sequence || 0,
    jobs_ahead: jobsAhead,
    queue_position: position,
    status: job.status,
    status_label: getFriendlyStatusLabel(job.status, jobsAhead),
    estimated_wait_seconds: jobsAhead * 20,
  };
}

function getFriendlyStatusLabel(status: PrintJobStatus | string, jobsAhead: number): string {
  switch (status) {
    case 'CREATED':
    case 'PAYMENT_PENDING':
      return 'Waiting for payment confirmation';
    case 'PAYMENT_VERIFIED':
      return 'Payment verified';
    case 'QUEUED':
      return jobsAhead === 0 ? 'Your document is next in queue' : `Added to print queue (${jobsAhead} ahead)`;
    case 'DISPATCHED':
    case 'ACKNOWLEDGED':
      return 'Printer is preparing your document';
    case 'SUBMITTED_TO_CUPS':
    case 'PRINTING':
      return 'Printing started';
    case 'COMPLETED':
      return 'Printing completed';
    case 'PRINTER_OFFLINE':
      return 'Printer temporarily offline';
    case 'FAILED':
    case 'RECOVERY_REQUIRED':
      return 'Print failed — assistance required';
    case 'OUTCOME_UNCERTAIN':
      return 'Job sent to printer — please check if your document printed';
    case 'CANCELLED':
      return 'Job cancelled';
    default:
      return status;
  }
}

/**
 * Intelligent and safe printer selection strictly scoped to the job's organization.
 * Rejects cross-tenant routing and handles hardware capability matching.
 */
export async function dbSelectBestPrinterForJob(
  kioskId: string,
  isColor: boolean,
  isDuplex: boolean,
  organizationId?: string
): Promise<{ printer: DbPrinter | null; error?: string }> {
  if (!isConfigured()) return { printer: null, error: 'Database not configured' };

  let query = supabaseAdmin
    .from('printers')
    .select('*')
    .eq('kiosk_id', kioskId)
    .eq('enabled', true)
    .neq('status', 'OFFLINE');

  if (organizationId) {
    query = query.or(`organization_id.eq.${organizationId},organization_id.is.null`);
  }

  const { data: printers, error } = await query.order('priority', { ascending: true });

  if (error || !printers || printers.length === 0) {
    return { printer: null, error: 'No ready printers available for this kiosk.' };
  }

  const isReady = (p: DbPrinter) => p.status === 'READY';
  const isQueueable = (p: DbPrinter) => p.status === 'READY' || p.status === 'BUSY';

  // 1. Check Server-Side Routing Table for this kiosk
  const routing = await dbGetRouting(kioskId);
  let chosen: DbPrinter | undefined;

  if (isColor) {
    // A. Check Primary Color Printer (only prefer immediately if READY/idle)
    if (routing?.color_primary_printer_id) {
      const primary = printers.find((p) => p.id === routing.color_primary_printer_id);
      if (primary && isReady(primary) && (!isDuplex || primary.supports_duplex)) {
        chosen = primary;
      }
    }

    // B. Check Backup Color Printer (Immediate Load-Balancing / Failover when Primary is BUSY/offline)
    if (!chosen && routing?.auto_backup_enabled && routing.color_backup_printer_id) {
      const backup = printers.find((p) => p.id === routing.color_backup_printer_id);
      if (backup && backup.supports_color && isReady(backup) && (!isDuplex || backup.supports_duplex)) {
        chosen = backup;
      }
    }

    // C. Any idle READY Color printer on this kiosk
    if (!chosen) {
      chosen = printers.find((p) => p.supports_color && isReady(p) && (!isDuplex || p.supports_duplex));
    }

    // D. If all compatible Color printers are BUSY, queue on Primary (or any BUSY Color printer) in FIFO order
    if (!chosen && routing?.color_primary_printer_id) {
      const primary = printers.find((p) => p.id === routing.color_primary_printer_id);
      if (primary && isQueueable(primary) && (!isDuplex || primary.supports_duplex)) {
        chosen = primary;
      }
    }
    if (!chosen) {
      chosen = printers.find((p) => p.supports_color && isQueueable(p) && (!isDuplex || p.supports_duplex));
    }

    if (!chosen) {
      return {
        printer: null,
        error: isDuplex
          ? 'No color printer with two-sided (duplex) capability is currently ready.'
          : 'All color printers are currently offline, busy, or experiencing an error.',
      };
    }
  } else {
    // Monochrome print job
    // A. Check Primary B&W Printer (only prefer immediately if READY/idle)
    if (routing?.bw_primary_printer_id) {
      const primary = printers.find((p) => p.id === routing.bw_primary_printer_id);
      if (primary && isReady(primary) && (!isDuplex || primary.supports_duplex)) {
        chosen = primary;
      }
    }

    // B. Check Backup B&W Printer (Immediate Load-Balancing when Primary is BUSY/offline)
    if (!chosen && routing?.auto_backup_enabled && routing.bw_backup_printer_id) {
      const backup = printers.find((p) => p.id === routing.bw_backup_printer_id);
      if (backup && isReady(backup) && (!isDuplex || backup.supports_duplex)) {
        chosen = backup;
      }
    }

    // C. Any idle READY B&W printer
    if (!chosen) {
      chosen = printers.find((p) => !p.supports_color && isReady(p) && (!isDuplex || p.supports_duplex));
    }

    // D. Safe Color fallback for B&W job (if Color printer is READY and B&W printers are busy/offline)
    if (!chosen) {
      chosen = printers.find((p) => isReady(p) && (!isDuplex || p.supports_duplex));
    }

    // E. If all compatible printers are BUSY, queue on Primary (or any BUSY printer) in FIFO order
    if (!chosen && routing?.bw_primary_printer_id) {
      const primary = printers.find((p) => p.id === routing.bw_primary_printer_id);
      if (primary && isQueueable(primary) && (!isDuplex || primary.supports_duplex)) {
        chosen = primary;
      }
    }
    if (!chosen) {
      chosen =
        printers.find((p) => !p.supports_color && isQueueable(p) && (!isDuplex || p.supports_duplex)) ||
        printers.find((p) => isQueueable(p) && (!isDuplex || p.supports_duplex));
    }

    if (!chosen) {
      return {
        printer: null,
        error: isDuplex
          ? 'No printer with two-sided (duplex) capability is currently ready.'
          : 'All B&W printers are currently offline or out of paper/toner.',
      };
    }
  }

  return { printer: chosen as DbPrinter };
}
