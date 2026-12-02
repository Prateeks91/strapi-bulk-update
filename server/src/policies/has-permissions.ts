import { PERMISSIONS } from '../constants/permissions';

export interface HasPermissionsPolicyConfig {
  actions: string[];
  mode?: 'all' | 'any';
  enforceBatchUpdateExecutionMode?: boolean;
  enforceCsvSubmitExecutionMode?: boolean;
}

export const BATCH_UPDATE_POLICY_CONFIG: HasPermissionsPolicyConfig = {
  actions: [
    PERMISSIONS.workspaceExecute,
    PERMISSIONS.workspaceSubmitForChecker,
    PERMISSIONS.workspaceForceRunNow,
    PERMISSIONS.workspaceQueueForOffPeak,
    PERMISSIONS.workspaceProceedToExecute,
  ],
  mode: 'any',
  enforceBatchUpdateExecutionMode: true,
};

export const CSV_SUBMIT_BATCH_POLICY_CONFIG: HasPermissionsPolicyConfig = {
  actions: [
    PERMISSIONS.csvImport,
    PERMISSIONS.csvSubmitForChecker,
    PERMISSIONS.csvForceRunNow,
    PERMISSIONS.csvQueueForOffPeak,
  ],
  mode: 'any',
  enforceCsvSubmitExecutionMode: true,
};

const WORKSPACE_MODE_PERMISSIONS: Record<'maker_checker' | 'queue_offpeak' | 'immediate', string> = {
  maker_checker: PERMISSIONS.workspaceSubmitForChecker,
  queue_offpeak: PERMISSIONS.workspaceQueueForOffPeak,
  immediate: PERMISSIONS.workspaceForceRunNow,
};

const CSV_MODE_PERMISSIONS: Record<'maker_checker' | 'queue_offpeak' | 'immediate', string> = {
  maker_checker: PERMISSIONS.csvSubmitForChecker,
  queue_offpeak: PERMISSIONS.csvQueueForOffPeak,
  immediate: PERMISSIONS.csvForceRunNow,
};

function resolveExecutionModeRequiredPermissions(
  body: any,
  modePermissionMap: Record<'maker_checker' | 'queue_offpeak' | 'immediate', string>,
  checkPreviewOrigin: boolean
): {
  valid: boolean;
  actions: string[];
  reason?: string;
} {
  const rawMode = body?.executionMode;
  const effectiveMode = rawMode === undefined ? 'immediate' : rawMode;

  if (
    typeof effectiveMode !== 'string' ||
    !['maker_checker', 'queue_offpeak', 'immediate'].includes(effectiveMode)
  ) {
    return {
      valid: false,
      actions: [],
      reason: `Unsupported or unauthorized execution mode "${String(rawMode)}".`,
    };
  }

  const required: string[] = [
    modePermissionMap[effectiveMode as 'maker_checker' | 'queue_offpeak' | 'immediate'],
  ];

  if (checkPreviewOrigin) {
    const isPreviewInitiated =
      body?.initiatedFromPreview === true ||
      body?.initiatedFromPreview === 'true' ||
      body?.source === 'preview' ||
      body?.executionSource === 'preview';

    if (isPreviewInitiated) {
      required.push(PERMISSIONS.workspaceProceedToExecute);
    }
  }

  return { valid: true, actions: required };
}

/**
 * Resolves exact required permissions for a POST /bulk-updater/batch-update payload.
 * Prevents mode spoofing or omitting executionMode to bypass granular permissions.
 */
export function resolveBatchUpdateRequiredPermissions(body: any): {
  valid: boolean;
  actions: string[];
  reason?: string;
} {
  return resolveExecutionModeRequiredPermissions(body, WORKSPACE_MODE_PERMISSIONS, true);
}

/**
 * Resolves exact required permissions for a POST /bulk-updater/csv/submit-batch payload.
 * Prevents mode spoofing or omitting executionMode to bypass granular CSV permissions.
 */
export function resolveCsvSubmitRequiredPermissions(body: any): {
  valid: boolean;
  actions: string[];
  reason?: string;
} {
  return resolveExecutionModeRequiredPermissions(body, CSV_MODE_PERMISSIONS, false);
}

function setForbiddenResponse(ctx: any, message = 'You do not have permission to perform this action.') {
  if (ctx) {
    ctx.status = 403;
    ctx.body = {
      data: null,
      error: {
        status: 403,
        name: 'ForbiddenError',
        message,
      },
    };
  }
}

/**
 * Granular RBAC policy for Strapi 5 Bulk Updater plugin.
 *
 * Supports:
 * - Single action checks
 * - Multiple actions with 'all' (AND) or 'any' (OR) logic
 * - Super admin automatic bypass (Strapi 5 admin super admin)
 * - CASL Ability (userAbility.can)
 * - Permissions list fallback (for standalone / mock execution)
 * - Payload-aware batch-update execution mode enforcement
 */
export const hasPermissionsPolicy = (policyContext: any, config: any, { strapi }: { strapi?: any } = {}) => {
  const ctx = policyContext?.isSelect ? policyContext : (policyContext?.context || policyContext);

  let actions: string[] = [];
  let mode: 'all' | 'any' = 'all';
  let enforceBatchMode = false;
  let enforceCsvMode = false;

  if (Array.isArray(config)) {
    actions = config;
  } else if (config && typeof config === 'object') {
    actions = Array.isArray(config.actions) ? config.actions : [];
    if (config.mode === 'any') {
      mode = 'any';
    }
    enforceBatchMode = Boolean(config.enforceBatchUpdateExecutionMode);
    enforceCsvMode = Boolean(config.enforceCsvSubmitExecutionMode);
  } else if (typeof config === 'string') {
    actions = [config];
  }

  const user = ctx?.state?.user;
  const userAbility = ctx?.state?.userAbility;

  // 1. Super Admin universal bypass (Strapi 5 admin super admin)
  const isSuperAdmin = Boolean(
    user?.isSuperAdmin === true ||
    (Array.isArray(user?.roles) &&
      user.roles.some((r: any) => r?.code === 'strapi-super-admin' || r?.name === 'Super Admin'))
  );

  if (isSuperAdmin) {
    return true;
  }

  // If payload-aware batch-update or csv submit mode enforcement is enabled, resolve exact mode permissions
  let batchModeActions: string[] | null = null;
  if (enforceBatchMode || enforceCsvMode) {
    const resolved = enforceCsvMode
      ? resolveCsvSubmitRequiredPermissions(ctx?.request?.body)
      : resolveBatchUpdateRequiredPermissions(ctx?.request?.body);
    if (!resolved.valid) {
      setForbiddenResponse(ctx, resolved.reason || 'You do not have permission to perform this action.');
      return false;
    }
    batchModeActions = resolved.actions;
  }

  // If no action required, allow through
  if ((!actions || actions.length === 0) && (!batchModeActions || batchModeActions.length === 0)) {
    return true;
  }

  const evaluateActions = (reqActions: string[], evalMode: 'all' | 'any'): boolean => {
    if (!reqActions || reqActions.length === 0) return true;

    // 2. CASL Ability check (standard Strapi 5 Admin auth)
    if (userAbility && typeof userAbility.can === 'function') {
      if (userAbility.can('manage', 'all') || userAbility.can('*')) {
        return true;
      }
      return evalMode === 'any'
        ? reqActions.some((act) => userAbility.can(act))
        : reqActions.every((act) => userAbility.can(act));
    }

    // 3. Fallback permission check (for mock / service context)
    const permissions: string[] = Array.isArray(ctx?.state?.permissions)
      ? ctx.state.permissions
      : Array.isArray(user?.permissions)
      ? user.permissions.map((p: any) => (typeof p === 'string' ? p : p?.action)).filter(Boolean)
      : [];

    if (permissions.includes('*') || permissions.includes('admin::all')) {
      return true;
    }

    return evalMode === 'any'
      ? reqActions.some((act) => permissions.includes(act))
      : reqActions.every((act) => permissions.includes(act));
  };

  const baseAllowed = evaluateActions(actions, mode);
  if (!baseAllowed) {
    setForbiddenResponse(ctx);
    return false;
  }

  if (batchModeActions && !evaluateActions(batchModeActions, 'all')) {
    setForbiddenResponse(
      ctx,
      `You do not have permission to perform this batch update action (required: ${batchModeActions.join(', ')}).`
    );
    return false;
  }

  return true;
};

export default hasPermissionsPolicy;
