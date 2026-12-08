/**
 * GET /api/scans/:id/report
 * All report links are public read capabilities, including historical and monitored
 * scans. Management actions still require owner/admin authorization.
 */
import { generateReport } from '../../../_lib/report.js';
import { corsJson } from '../../../_lib/response.js';
import { canManageScan } from '../../../_lib/scan-access.js';

export async function onRequestGet({ params, request, env }) {
  const { id: scanId } = params;

  const scan = await env.DB.prepare('SELECT * FROM scans WHERE id = ?').bind(scanId).first();

  if (!scan) {
    return corsJson(request, env, { error: 'Not found' }, 404);
  }

  if (scan.status !== 'complete') {
    return corsJson(request, env, { error: 'Report not ready', status: scan.status }, 202);
  }

  const siteId = scan.site_id || null;
  const permissions = {
    canEmail: scan.access_scope === 'public',
    canSuppress: !!siteId && await canManageScan(request, env, scan),
  };

  // For monitored-site reports, always apply live suppression overlay (skip cache for response)
  // For one-off scans, use cached report if available
  if (!siteId) {
    const cached = await env.DB.prepare(
      `SELECT rendered_summary_json FROM reports WHERE scan_id = ? AND report_type = 'browser'`
    ).bind(scanId).first();

    if (cached?.rendered_summary_json) {
      return corsJson(request, env, { ...JSON.parse(cached.rendered_summary_json), ...permissions });
    }
  }

  // Generate (or regenerate with live overlay for monitored sites)
  const summary = await generateReport(env, scanId, scan, null, null, siteId);
  return corsJson(request, env, { ...summary, ...permissions });
}
