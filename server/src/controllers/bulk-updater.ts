import type { Core } from '@strapi/strapi';
import { formatErrorWithCause, isFetchFailedError } from '../services/error-utils';
import { BATCH_UPDATE_POLICY_CONFIG, hasPermissionsPolicy } from '../policies/has-permissions';

export default ({ strapi }: { strapi: Core.Strapi }) => ({
  async getModels(ctx: any) {
    try {
      const service = strapi.plugin('bulk-updater').service('bulkUpdater');
      const data = await service.getModels();

      if (data?.etag) {
        ctx.set('ETag', data.etag);
        ctx.set('Cache-Control', 'private, no-cache');
      }

      ctx.body = data;
    } catch (err: any) {
      ctx.status = 500;
      ctx.body = { success: false, error: err.message };
    }
  },

  async getCollectionEntries(ctx: any) {
    try {
      const { uid } = ctx.params;
      const { page, pageSize, attribute, searchAttribute, filterOperator, filterQuery, search, sortField, sortOrder } = ctx.query;
      const service = strapi.plugin('bulk-updater').service('bulkUpdater');
      const data = await service.getCollectionEntries(uid, {
        page: page ? Number(page) : 1,
        pageSize: pageSize ? Number(pageSize) : 10,
        attribute: attribute ? String(attribute) : undefined,
        searchAttribute: searchAttribute ? String(searchAttribute) : undefined,
        filterOperator: filterOperator ? String(filterOperator) : undefined,
        filterQuery: filterQuery !== undefined ? String(filterQuery) : undefined,
        search: search ? String(search) : undefined,
        sortField: sortField ? String(sortField) : undefined,
        sortOrder: sortOrder === 'asc' ? 'asc' : 'desc',
      });

      if (data?.etag) {
        ctx.set('ETag', data.etag);
        ctx.set('Cache-Control', 'private, no-cache');
      }

      ctx.body = { success: true, status: 'success', ...data };
    } catch (err: any) {
      ctx.status = 500;
      ctx.body = { success: false, status: 'error', error: err.message };
    }
  },

  async getRelationOptions(ctx: any) {
    try {
      const { targetUid } = ctx.query;
      if (!targetUid) {
        ctx.status = 400;
        ctx.body = { success: false, error: 'targetUid is required' };
        return;
      }
      const service = strapi.plugin('bulk-updater').service('bulkUpdater');
      const data = await service.getRelationOptions(String(targetUid));
      ctx.body = { success: true, ...data };
    } catch (err: any) {
      ctx.status = 500;
      ctx.body = { success: false, error: err.message };
    }
  },

  async getMediaOptions(ctx: any) {
    try {
      const { search } = ctx.query;
      const service = strapi.plugin('bulk-updater').service('bulkUpdater');
      const data = await service.getMediaOptions(search ? String(search) : undefined);
      ctx.body = { success: true, ...data };
    } catch (err: any) {
      ctx.status = 500;
      ctx.body = { success: false, error: err.message };
    }
  },

  async batchUpdate(ctx: any) {
    try {
      const service = strapi.plugin('bulk-updater').service('bulkUpdater');
      const currentUser = ctx.state.user;
      const hasAuthContext = Boolean(
        ctx?.state?.userAbility ||
        Array.isArray(ctx?.state?.permissions) ||
        Array.isArray(ctx?.state?.user?.permissions) ||
        ctx?.state?.user?.isSuperAdmin !== undefined
      );
      if (hasAuthContext && !hasPermissionsPolicy(ctx, BATCH_UPDATE_POLICY_CONFIG, { strapi })) {
        return;
      }
      const result = await service.batchUpdate(ctx.request.body || {}, currentUser);
      ctx.body = result;
    } catch (err: any) {
      const formatted = formatErrorWithCause(err, 'Batch update failed');
      strapi.log?.error?.(`[bulk-updater] POST /batch-update error: ${formatted}`);
      ctx.status = isFetchFailedError(err) ? 502 : 400;
      ctx.body = { success: false, error: formatted };
    }
  },

  async batchPublish(ctx: any) {
    try {
      const service = strapi.plugin('bulk-updater').service('bulkUpdater');
      const currentUser = ctx.state.user;
      const result = await service.batchPublish(ctx.request.body || {}, currentUser);
      ctx.body = result;
    } catch (err: any) {
      const formatted = formatErrorWithCause(err, 'Batch publish failed');
      strapi.log?.error?.(`[bulk-updater] POST /batch-publish error: ${formatted}`);
      ctx.status = isFetchFailedError(err) ? 502 : 400;
      ctx.body = { success: false, error: formatted };
    }
  },

  async previewBatch(ctx: any) {
    try {
      const service = strapi.plugin('bulk-updater').service('bulkUpdater');
      const result = await service.previewBatch(ctx.request.body || {});
      ctx.body = result;
    } catch (err: any) {
      ctx.status = 400;
      ctx.body = { success: false, error: err.message };
    }
  },

  async getPendingBatches(ctx: any) {
    try {
      const service = strapi.plugin('bulk-updater').service('bulkUpdater');
      const result = await service.getPendingBatches();
      ctx.body = result;
    } catch (err: any) {
      ctx.status = 500;
      ctx.body = { success: false, error: err.message };
    }
  },

  async approveBatch(ctx: any) {
    try {
      const { batchId } = ctx.params;
      const { executeImmediately = true } = ctx.request.body || {};
      const service = strapi.plugin('bulk-updater').service('bulkUpdater');
      const currentUser = ctx.state.user;
      const result = await service.approveBatch(batchId, currentUser, { executeImmediately });
      ctx.body = result;
    } catch (err: any) {
      const formatted = formatErrorWithCause(err, 'Batch approval failed');
      strapi.log?.error?.(`[bulk-updater] POST /batches/${ctx.params?.batchId}/approve error: ${formatted}`);
      ctx.status = isFetchFailedError(err) ? 502 : 400;
      ctx.body = { success: false, error: formatted };
    }
  },

  async rejectBatch(ctx: any) {
    try {
      const { batchId } = ctx.params;
      const { reason } = ctx.request.body || {};
      const service = strapi.plugin('bulk-updater').service('bulkUpdater');
      const currentUser = ctx.state.user;
      const result = await service.rejectBatch(batchId, currentUser, reason);
      ctx.body = result;
    } catch (err: any) {
      ctx.status = 400;
      ctx.body = { success: false, error: err.message };
    }
  },

  async executeNow(ctx: any) {
    try {
      const { batchId } = ctx.params;
      const service = strapi.plugin('bulk-updater').service('bulkUpdater');
      const currentUser = ctx.state.user;
      const result = await service.executeNow(batchId, currentUser);
      ctx.body = result;
    } catch (err: any) {
      const formatted = formatErrorWithCause(err, 'Batch execution failed');
      strapi.log?.error?.(`[bulk-updater] POST /batches/${ctx.params?.batchId}/execute-now error: ${formatted}`);
      ctx.status = isFetchFailedError(err) ? 502 : 400;
      ctx.body = { success: false, error: formatted };
    }
  },

  async getBatchStatus(ctx: any) {
    try {
      const { batchId } = ctx.params;
      const service = strapi.plugin('bulk-updater').service('bulkUpdater');
      const result = await service.getBatchStatus(batchId);
      ctx.body = result;
    } catch (err: any) {
      ctx.status = 404;
      ctx.body = { success: false, error: err.message };
    }
  },

  async getBatchReport(ctx: any) {
    try {
      const { batchId } = ctx.params;
      const { format = 'csv' } = ctx.query;
      const service = strapi.plugin('bulk-updater').service('bulkUpdater');
      const result = await service.getBatchReport(batchId, format);
      ctx.body = result;
    } catch (err: any) {
      ctx.status = 500;
      ctx.body = { success: false, error: err.message };
    }
  },

  async getPendingBatchDiffs(ctx: any) {
    try {
      const { batchId } = ctx.params;
      const service = strapi.plugin('bulk-updater').service('bulkUpdater');
      const result = await service.getPendingBatchDiffs(batchId);
      ctx.body = result;
    } catch (err: any) {
      ctx.status = err.message?.includes('not found') ? 404 : 500;
      ctx.body = { success: false, error: err.message };
    }
  },

  async exportPendingBatchDiffs(ctx: any) {
    try {
      const { batchId } = ctx.params;
      const service = strapi.plugin('bulk-updater').service('bulkUpdater');
      const result = await service.getPendingBatchDiffsCsv(batchId);
      ctx.body = result;
    } catch (err: any) {
      ctx.status = err.message?.includes('not found') ? 404 : 500;
      ctx.body = { success: false, error: err.message };
    }
  },

  async getRecentBatches(ctx: any) {
    try {
      const service = strapi.plugin('bulk-updater').service('bulkUpdater');
      const result = await service.getRecentBatches();
      ctx.body = result;
    } catch (err: any) {
      ctx.status = 500;
      ctx.body = { success: false, error: err.message };
    }
  },
});
