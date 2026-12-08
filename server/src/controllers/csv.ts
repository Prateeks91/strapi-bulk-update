import type { Core } from '@strapi/strapi';
import { formatErrorWithCause, isFetchFailedError } from '../services/error-utils';
import { PERMISSIONS } from '../constants/permissions';
import { CSV_SUBMIT_BATCH_POLICY_CONFIG, hasPermissionsPolicy } from '../policies/has-permissions';

function ensureCsvAuthorized(ctx: any, policyConfig: any, strapi: Core.Strapi): boolean {
  const hasAuthContext = Boolean(
    ctx?.state?.userAbility ||
    Array.isArray(ctx?.state?.permissions) ||
    Array.isArray(ctx?.state?.user?.permissions) ||
    ctx?.state?.user?.isSuperAdmin !== undefined
  );
  if (!hasAuthContext) return true;
  return hasPermissionsPolicy(ctx, policyConfig, { strapi });
}

export default ({ strapi }: { strapi: Core.Strapi }) => ({
  async getTemplate(ctx: any) {
    try {
      const { uid } = ctx.params;
      const csvService = strapi.plugin('bulk-updater').service('csv');
      const result = await csvService.getTemplateCsv(uid);
      ctx.body = {
        success: true,
        filename: result.filename,
        csvContent: result.csvContent,
        headers: result.headers,
      };
    } catch (err: any) {
      ctx.status = 500;
      ctx.body = { success: false, error: err.message };
    }
  },

  async exportCollection(ctx: any) {
    try {
      const { uid } = ctx.params;
      const {
        search,
        attribute,
        searchAttribute,
        filterOperator,
        filterQuery,
        limit,
        documentIds,
        exportMode,
        selectedColumns,
      } = ({
        ...(ctx.query || {}),
        ...(ctx.request?.body || {}),
      }) as Record<string, any>;
      const csvService = strapi.plugin('bulk-updater').service('csv');

      let parsedDocIds: string[] | undefined;
      if (documentIds) {
        parsedDocIds = Array.isArray(documentIds)
          ? documentIds
          : String(documentIds)
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);
      }

      let parsedSelectedColumns: string[] | undefined;
      if (selectedColumns) {
        parsedSelectedColumns = Array.isArray(selectedColumns)
          ? selectedColumns
          : String(selectedColumns)
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);
      }

      const result = await csvService.exportCollectionCsv(uid, {
        search: search ? String(search) : undefined,
        attribute: attribute ? String(attribute) : undefined,
        searchAttribute: searchAttribute ? String(searchAttribute) : undefined,
        filterOperator: filterOperator ? String(filterOperator) : undefined,
        filterQuery: filterQuery !== undefined ? String(filterQuery) : undefined,
        limit: limit ? Number(limit) : undefined,
        documentIds: parsedDocIds,
        exportMode: exportMode ? String(exportMode) : undefined,
        selectedColumns: parsedSelectedColumns,
      });

      ctx.body = {
        success: true,
        filename: result.filename,
        csvContent: result.csvContent,
        count: result.count,
        fields: result.fields,
      };
    } catch (err: any) {
      ctx.status = 500;
      ctx.body = { success: false, error: err.message };
    }
  },

  async exportBulk(ctx: any) {
    try {
      const { selectedEntries, selectedColumns } = ctx.request.body || {};
      const csvService = strapi.plugin('bulk-updater').service('csv');
      let parsedSelectedColumns: string[] | undefined;
      if (selectedColumns) {
        parsedSelectedColumns = Array.isArray(selectedColumns)
          ? selectedColumns
          : String(selectedColumns)
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);
      }
      const result = await csvService.exportBulkCsv(selectedEntries, {
        selectedColumns: parsedSelectedColumns,
      });

      ctx.body = {
        success: true,
        filename: result.filename,
        csvContent: result.csvContent,
        count: result.count,
        isMultiCollection: result.isMultiCollection,
      };
    } catch (err: any) {
      ctx.status = 500;
      ctx.body = { success: false, error: err.message };
    }
  },

  async exportViolations(ctx: any) {
    try {
      const { ruleId } = ctx.params;
      const csvService = strapi.plugin('bulk-updater').service('csv');
      const result = await csvService.exportViolationsCsv(ruleId);

      ctx.body = {
        success: true,
        filename: result.filename,
        csvContent: result.csvContent,
        count: result.count,
        ruleName: result.ruleName,
      };
    } catch (err: any) {
      ctx.status = 500;
      ctx.body = { success: false, error: err.message };
    }
  },

  async importCsv(ctx: any) {
    try {
      if (!ensureCsvAuthorized(ctx, { actions: [PERMISSIONS.csvForceRunNow] }, strapi)) {
        return;
      }
      const { uid, csvText, mode, publish, publishStrategy, unreviewedConsent } = ctx.request.body;
      if (!uid) {
        ctx.status = 400;
        ctx.body = { success: false, error: 'Target collection UID is required.' };
        return;
      }
      if (!csvText || typeof csvText !== 'string') {
        ctx.status = 400;
        ctx.body = { success: false, error: 'CSV content is required.' };
        return;
      }

      const csvService = strapi.plugin('bulk-updater').service('csv');
      const result = await csvService.importCsv(uid, csvText, {
        mode: mode === 'update' ? 'update' : mode === 'create_or_override' ? 'create_or_override' : 'auto',
        publish: publish !== false,
        publishStrategy: publishStrategy === 'all' ? 'all' : 'safe',
        unreviewedConsent: Boolean(unreviewedConsent),
        user: ctx.state.user,
      });

      ctx.body = result;
    } catch (err: any) {
      const formatted = formatErrorWithCause(err, 'CSV import failed');
      strapi.log?.error?.(`[bulk-updater] POST /csv/import error: ${formatted}`);
      ctx.status = isFetchFailedError(err) ? 502 : 500;
      ctx.body = { success: false, error: formatted };
    }
  },

  async importChunk(ctx: any) {
    try {
      if (!ensureCsvAuthorized(ctx, { actions: [PERMISSIONS.csvForceRunNow] }, strapi)) {
        return;
      }
      const { uid, rows, batchId, isFirstChunk, isLastChunk, startRowNumber, mode, publish, publishStrategy, unreviewedConsent, originalHeaders } = ctx.request.body;
      if (!uid) {
        ctx.status = 400;
        ctx.body = { success: false, error: 'Target collection UID is required.' };
        return;
      }
      if (!Array.isArray(rows)) {
        ctx.status = 400;
        ctx.body = { success: false, error: 'Rows array is required.' };
        return;
      }

      const csvService = strapi.plugin('bulk-updater').service('csv');
      const result = await csvService.importChunk(uid, rows, {
        batchId: batchId ? String(batchId) : undefined,
        isFirstChunk: Boolean(isFirstChunk),
        isLastChunk: Boolean(isLastChunk),
        startRowNumber: typeof startRowNumber === 'number' ? startRowNumber : undefined,
        mode: mode === 'update' ? 'update' : mode === 'create_or_override' ? 'create_or_override' : 'auto',
        publish: publish !== false,
        publishStrategy: publishStrategy === 'all' ? 'all' : 'safe',
        unreviewedConsent: Boolean(unreviewedConsent),
        originalHeaders: Array.isArray(originalHeaders) ? originalHeaders.map(String) : undefined,
        user: ctx.state.user,
      });

      ctx.body = result;
    } catch (err: any) {
      const formatted = formatErrorWithCause(err, 'CSV chunk import failed');
      strapi.log?.error?.(`[bulk-updater] POST /csv/import-chunk error: ${formatted}`);
      ctx.status = isFetchFailedError(err) ? 502 : 500;
      ctx.body = { success: false, error: formatted };
    }
  },

  async validatePreflight(ctx: any) {
    try {
      if (!ensureCsvAuthorized(ctx, { actions: [PERMISSIONS.csvPreFlightDryRun] }, strapi)) {
        return;
      }
      const { uid, rows, mode, originalHeaders } = ctx.request.body;
      if (!uid) {
        ctx.status = 400;
        ctx.body = { success: false, error: 'Target collection UID is required.' };
        return;
      }
      if (!Array.isArray(rows)) {
        ctx.status = 400;
        ctx.body = { success: false, error: 'Rows array is required.' };
        return;
      }

      const csvService = strapi.plugin('bulk-updater').service('csv');
      const result = await csvService.validatePreflight(uid, rows, {
        mode: mode === 'update' ? 'update' : mode === 'create_or_override' ? 'create_or_override' : 'auto',
        originalHeaders: Array.isArray(originalHeaders) ? originalHeaders.map(String) : undefined,
      });

      ctx.body = result;
    } catch (err: any) {
      ctx.status = 500;
      ctx.body = { success: false, error: err.message };
    }
  },

  async validatePreflightChunk(ctx: any) {
    try {
      if (!ensureCsvAuthorized(ctx, { actions: [PERMISSIONS.csvPreFlightDryRun] }, strapi)) {
        return;
      }
      const { uid, rows, sessionId, chunkIndex, isFirstChunk, isLastChunk, mode, originalHeaders } = ctx.request.body;
      if (!uid) {
        ctx.status = 400;
        ctx.body = { success: false, error: 'Target collection UID is required.' };
        return;
      }
      if (!Array.isArray(rows)) {
        ctx.status = 400;
        ctx.body = { success: false, error: 'Rows array is required.' };
        return;
      }

      const csvService = strapi.plugin('bulk-updater').service('csv');
      const result = await csvService.validatePreflightChunk(uid, rows, {
        sessionId: sessionId ? String(sessionId) : undefined,
        chunkIndex: typeof chunkIndex === 'number' ? chunkIndex : undefined,
        isFirstChunk: Boolean(isFirstChunk),
        isLastChunk: Boolean(isLastChunk),
        mode: mode === 'update' ? 'update' : mode === 'create_or_override' ? 'create_or_override' : 'auto',
        originalHeaders: Array.isArray(originalHeaders) ? originalHeaders.map(String) : undefined,
      });

      ctx.body = result;
    } catch (err: any) {
      ctx.status = 500;
      ctx.body = { success: false, error: err.message };
    }
  },

  async submitBatch(ctx: any) {
    try {
      if (!ensureCsvAuthorized(ctx, CSV_SUBMIT_BATCH_POLICY_CONFIG, strapi)) {
        return;
      }
      const { uid, rows, executionMode, makerNotes, forceImmediate, mode, publish, publishStrategy, unreviewedConsent, unreviewedCount } = ctx.request.body;
      if (!uid) {
        ctx.status = 400;
        ctx.body = { success: false, error: 'Target collection UID is required.' };
        return;
      }
      if (!Array.isArray(rows)) {
        ctx.status = 400;
        ctx.body = { success: false, error: 'Rows array is required.' };
        return;
      }

      const csvService = strapi.plugin('bulk-updater').service('csv');
      const result = await csvService.submitBatch(uid, rows, {
        executionMode,
        makerNotes,
        forceImmediate: Boolean(forceImmediate),
        mode: mode === 'update' ? 'update' : mode === 'create_or_override' ? 'create_or_override' : 'auto',
        publish: publish !== false,
        publishStrategy: publishStrategy === 'all' ? 'all' : 'safe',
        unreviewedConsent: Boolean(unreviewedConsent),
        unreviewedCount: typeof unreviewedCount === 'number' ? unreviewedCount : 0,
        user: ctx.state.user,
      });

      ctx.body = result;
    } catch (err: any) {
      const formatted = formatErrorWithCause(err, 'CSV batch submission failed');
      strapi.log?.error?.(`[bulk-updater] POST /csv/submit-batch error: ${formatted}`);
      ctx.status = isFetchFailedError(err) ? 502 : 500;
      ctx.body = { success: false, error: formatted };
    }
  },

  async submitBatchChunk(ctx: any) {
    try {
      if (!ensureCsvAuthorized(ctx, CSV_SUBMIT_BATCH_POLICY_CONFIG, strapi)) {
        return;
      }
      const {
        uid,
        rows,
        sessionId,
        chunkIndex,
        isFirstChunk,
        isLastChunk,
        executionMode,
        makerNotes,
        forceImmediate,
        mode,
        publish,
        publishStrategy,
        unreviewedConsent,
        unreviewedCount,
        originalHeaders,
      } = ctx.request.body;
      if (!uid) {
        ctx.status = 400;
        ctx.body = { success: false, error: 'Target collection UID is required.' };
        return;
      }
      if (!Array.isArray(rows)) {
        ctx.status = 400;
        ctx.body = { success: false, error: 'Rows array is required.' };
        return;
      }

      const csvService = strapi.plugin('bulk-updater').service('csv');
      const result = await csvService.submitBatchChunk(uid, rows, {
        sessionId: sessionId ? String(sessionId) : undefined,
        chunkIndex: typeof chunkIndex === 'number' ? chunkIndex : undefined,
        isFirstChunk: Boolean(isFirstChunk),
        isLastChunk: Boolean(isLastChunk),
        executionMode,
        makerNotes,
        forceImmediate: Boolean(forceImmediate),
        mode: mode === 'update' ? 'update' : mode === 'create_or_override' ? 'create_or_override' : 'auto',
        publish: publish !== false,
        publishStrategy: publishStrategy === 'all' ? 'all' : 'safe',
        unreviewedConsent: Boolean(unreviewedConsent),
        unreviewedCount: typeof unreviewedCount === 'number' ? unreviewedCount : 0,
        originalHeaders: Array.isArray(originalHeaders) ? originalHeaders.map(String) : undefined,
        user: ctx.state.user,
      });

      ctx.body = result;
    } catch (err: any) {
      const formatted = formatErrorWithCause(err, 'CSV chunk batch submission failed');
      strapi.log?.error?.(`[bulk-updater] POST /csv/submit-batch-chunk error: ${formatted}`);
      ctx.status = isFetchFailedError(err) ? 502 : 500;
      ctx.body = { success: false, error: formatted };
    }
  },
});
