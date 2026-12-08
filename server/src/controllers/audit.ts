import type { Core } from '@strapi/strapi';

export default ({ strapi }: { strapi: Core.Strapi }) => ({
  async getHistory(ctx: any) {
    try {
      const service = strapi.plugin('bulk-updater').service('audit');
      const data = await service.getHistory();
      ctx.body = data;
    } catch (err: any) {
      ctx.status = 500;
      ctx.body = { success: false, error: err.message };
    }
  },

  async getFilteredHistory(ctx: any) {
    try {
      const { period, startDate, endDate } = ctx.query || {};
      const service = strapi.plugin('bulk-updater').service('audit');
      const data = await service.getFilteredHistory({ period, startDate, endDate });
      ctx.body = data;
    } catch (err: any) {
      ctx.status = 400;
      ctx.body = { success: false, error: err.message };
    }
  },

  async previewDeleteHistory(ctx: any) {
    try {
      const { period, startDate, endDate, includeRecords, page, pageSize } =
        ctx.request?.body || {};
      const service = strapi.plugin('bulk-updater').service('audit');
      const result = await service.previewDeleteHistory({
        period,
        startDate,
        endDate,
        includeRecords: Boolean(includeRecords),
        page,
        pageSize,
      });
      ctx.body = result;
    } catch (err: any) {
      ctx.status = 400;
      ctx.body = { success: false, error: err.message };
    }
  },

  async deleteHistory(ctx: any) {
    try {
      const { period, startDate, endDate } = ctx.request?.body || {};
      const service = strapi.plugin('bulk-updater').service('audit');
      const currentUser = ctx.state.user;
      const result = await service.deleteHistoryByPeriod(
        { period, startDate, endDate },
        currentUser
      );
      ctx.body = result;
    } catch (err: any) {
      ctx.status = 400;
      ctx.body = { success: false, error: err.message };
    }
  },

  async rollback(ctx: any) {
    try {
      const { batchId } = ctx.params;
      const service = strapi.plugin('bulk-updater').service('audit');
      const currentUser = ctx.state.user;
      const confirmOverwrite = Boolean(ctx.request?.body?.confirmOverwrite);
      const result = await service.rollbackBatch(batchId, currentUser, { confirmOverwrite });
      ctx.body = result;
    } catch (err: any) {
      ctx.status = 400;
      ctx.body = { success: false, error: err.message };
    }
  },
});
