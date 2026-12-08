import React, { useState, useEffect } from 'react';
import {
  Box,
  Flex,
  Typography,
  Button,
  Badge,
  Alert,
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  Loader,
} from '@strapi/design-system';
import {
  AUDIT_PERIOD_OPTIONS,
  DEFAULT_PLUGIN_TIMEZONE,
  AuditHistoryPeriod,
  AuditPeriodSelection,
  formatIsoInTimezone,
  getDefaultCustomSelection,
  getPeriodDisplayLabel,
  validateAndBuildAuditPeriodPayload,
} from '../utils/auditPeriod';

export interface DeleteConfirmationPreview {
  period: AuditHistoryPeriod;
  startDate: string;
  endDate: string;
  timeZone: string;
  eligibleCount: number;
  protectedCount: number;
  protectedBatchIds: string[];
}

export interface AuditDeletePreviewRecord {
  id?: any;
  documentId?: string;
  batchId: string;
  collectionTypes: string[];
  targetDocumentIds: string[];
  totalTargetDocuments: number;
  affectedAttributes: string[];
  totalAffectedAttributes: number;
  operationSource?: string | null;
  operationType?: string | null;
  userName?: string | null;
  userEmail?: string | null;
  executedAt?: string | null;
  createdAt?: string | null;
  auditStatus: 'Rolled Back' | 'Active (Applied)';
  isRolledBack: boolean;
  rolledBackAt?: string | null;
  rolledBackBy?: string | null;
  updatedCount?: number;
  skippedCount?: number;
  totalTargets?: number;
}

export interface AuditDeleteRecordsPagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

interface PeriodModalProps {
  isOpen: boolean;
  mode: 'filter' | 'delete';
  timeZone: string;
  initialPeriod?: AuditHistoryPeriod;
  loading?: boolean;
  onClose: () => void;
  onSubmit: (payload: { period: AuditHistoryPeriod; startDate?: string; endDate?: string }) => void;
}

export const AuditPeriodSelectorModal: React.FC<PeriodModalProps> = ({
  isOpen,
  mode,
  timeZone,
  initialPeriod = 'last_24_hours',
  loading = false,
  onClose,
  onSubmit,
}) => {
  const [selection, setSelection] = useState<AuditPeriodSelection>(() => ({
    ...getDefaultCustomSelection(timeZone),
    period: initialPeriod,
  }));
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSelection({
        ...getDefaultCustomSelection(timeZone),
        period: initialPeriod,
      });
      setValidationError(null);
    }
  }, [isOpen, initialPeriod, timeZone]);

  if (!isOpen) return null;

  const isDelete = mode === 'delete';

  const handleSelectOption = (period: AuditHistoryPeriod) => {
    if (loading) return;
    setValidationError(null);
    const next: AuditPeriodSelection = { ...selection, period };
    setSelection(next);

    if (period !== 'custom') {
      const check = validateAndBuildAuditPeriodPayload(next, timeZone);
      if (!check.valid) {
        setValidationError(check.error);
        return;
      }
      onSubmit(check.payload);
    }
  };

  const handleApplyCustom = () => {
    if (loading) return;
    const check = validateAndBuildAuditPeriodPayload({ ...selection, period: 'custom' }, timeZone);
    if (!check.valid) {
      setValidationError(check.error);
      return;
    }
    setValidationError(null);
    onSubmit(check.payload);
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(20, 20, 30, 0.65)',
        backdropFilter: 'blur(2px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 9999,
        padding: 16,
      }}
      onClick={() => !loading && onClose()}
    >
      <Box
        background="neutral0"
        hasRadius
        shadow="popupShadow"
        padding={6}
        style={{ maxWidth: 540, width: '100%' }}
        onClick={(e: React.MouseEvent) => e.stopPropagation()}
      >
        <Flex justifyContent="space-between" alignItems="center" marginBottom={2}>
          <Typography variant="beta" fontWeight="bold">
            {isDelete ? 'Delete Audit History' : 'View Audit History'}
          </Typography>
          <Badge backgroundColor="neutral150" textColor="neutral700">
            TZ: {timeZone || DEFAULT_PLUGIN_TIMEZONE}
          </Badge>
        </Flex>
        <Typography variant="pi" textColor="neutral600" display="block" marginBottom={4}>
          {isDelete
            ? 'Select the independent date period of completed audit history records to preview for permanent deletion.'
            : 'Filter the History Trail display period. Pending Batches are unaffected.'}
        </Typography>

        <Flex direction="column" alignItems="stretch" gap={2} marginBottom={4}>
          {AUDIT_PERIOD_OPTIONS.map((opt) => {
            const isSelected = selection.period === opt.value;
            return (
              <Button
                key={opt.value}
                variant={isSelected ? 'secondary' : 'tertiary'}
                fullWidth
                disabled={loading}
                onClick={() => handleSelectOption(opt.value)}
                style={{ justifyContent: 'flex-start' }}
              >
                {opt.label}
              </Button>
            );
          })}
        </Flex>

        {selection.period === 'custom' && (
          <Box
            padding={4}
            background="neutral100"
            hasRadius
            marginBottom={4}
            style={{ border: '1px solid #dcdce4' }}
          >
            <Typography variant="sigma" textColor="neutral700" display="block" marginBottom={3}>
              CUSTOM DATE &amp; TIME RANGE (MAX PREVIOUS 365 DAYS)
            </Typography>
            <Flex gap={3} wrap="wrap" marginBottom={3}>
              <Box style={{ flex: 1, minWidth: 160 }}>
                <Typography variant="pi" fontWeight="bold" display="block" marginBottom={1}>
                  Start Date
                </Typography>
                <input
                  type="date"
                  value={selection.startDateStr}
                  disabled={loading}
                  onChange={(e) => {
                    setValidationError(null);
                    setSelection((prev) => ({ ...prev, startDateStr: e.target.value }));
                  }}
                  style={{ width: '100%', padding: '8px', borderRadius: '4px', border: '1px solid #dcdce4' }}
                />
              </Box>
              <Box style={{ flex: 1, minWidth: 130 }}>
                <Typography variant="pi" fontWeight="bold" display="block" marginBottom={1}>
                  Start Time
                </Typography>
                <input
                  type="time"
                  value={selection.startTimeStr}
                  disabled={loading}
                  onChange={(e) => {
                    setValidationError(null);
                    setSelection((prev) => ({ ...prev, startTimeStr: e.target.value }));
                  }}
                  style={{ width: '100%', padding: '8px', borderRadius: '4px', border: '1px solid #dcdce4' }}
                />
              </Box>
            </Flex>
            <Flex gap={3} wrap="wrap">
              <Box style={{ flex: 1, minWidth: 160 }}>
                <Typography variant="pi" fontWeight="bold" display="block" marginBottom={1}>
                  End Date
                </Typography>
                <input
                  type="date"
                  value={selection.endDateStr}
                  disabled={loading}
                  onChange={(e) => {
                    setValidationError(null);
                    setSelection((prev) => ({ ...prev, endDateStr: e.target.value }));
                  }}
                  style={{ width: '100%', padding: '8px', borderRadius: '4px', border: '1px solid #dcdce4' }}
                />
              </Box>
              <Box style={{ flex: 1, minWidth: 130 }}>
                <Typography variant="pi" fontWeight="bold" display="block" marginBottom={1}>
                  End Time
                </Typography>
                <input
                  type="time"
                  value={selection.endTimeStr}
                  disabled={loading}
                  onChange={(e) => {
                    setValidationError(null);
                    setSelection((prev) => ({ ...prev, endTimeStr: e.target.value }));
                  }}
                  style={{ width: '100%', padding: '8px', borderRadius: '4px', border: '1px solid #dcdce4' }}
                />
              </Box>
            </Flex>
          </Box>
        )}

        {validationError && (
          <Alert variant="danger" title="Invalid Date Range" marginBottom={4}>
            {validationError}
          </Alert>
        )}

        <Flex justifyContent="flex-end" gap={2}>
          <Button variant="tertiary" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          {selection.period === 'custom' && (
            <Button
              variant={isDelete ? 'danger-light' : 'default'}
              loading={loading}
              disabled={loading}
              onClick={handleApplyCustom}
            >
              {isDelete ? 'Preview Matching Records' : 'Apply Filter'}
            </Button>
          )}
        </Flex>
      </Box>
    </div>
  );
};

interface DeleteConfirmProps {
  preview: DeleteConfirmationPreview | null;
  deleting: boolean;
  canPreview?: boolean;
  previewLoading?: boolean;
  onCancel: () => void;
  onPreview?: () => void;
  onConfirm: () => void;
}

export const AuditDeleteConfirmationModal: React.FC<DeleteConfirmProps> = ({
  preview,
  deleting,
  canPreview = true,
  previewLoading = false,
  onCancel,
  onPreview,
  onConfirm,
}) => {
  if (!preview) return null;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(20, 20, 30, 0.7)',
        backdropFilter: 'blur(2px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 10000,
        padding: 16,
      }}
      onClick={() => !deleting && onCancel()}
    >
      <Box
        background="neutral0"
        hasRadius
        shadow="popupShadow"
        padding={6}
        style={{ maxWidth: 560, width: '100%' }}
        onClick={(e: React.MouseEvent) => e.stopPropagation()}
      >
        <Typography variant="beta" fontWeight="bold" textColor="danger600" display="block" marginBottom={3}>
          Confirm Permanent Audit History Deletion
        </Typography>

        <Alert variant="danger" title="Permanent Action — Rollback Capability Will Be Lost" marginBottom={4}>
          Are you sure you want to permanently delete the selected audit history? Deleting these
          records will also permanently remove their associated rollback capability. This action
          cannot be undone.
        </Alert>

        <Box
          padding={4}
          background="neutral100"
          hasRadius
          marginBottom={4}
          style={{ border: '1px solid #dcdce4' }}
        >
          <Flex direction="column" alignItems="stretch" gap={2}>
            <Flex justifyContent="space-between">
              <Typography variant="pi" fontWeight="bold">Selected Period:</Typography>
              <Badge backgroundColor="neutral200" textColor="neutral800">
                {getPeriodDisplayLabel(preview.period)}
              </Badge>
            </Flex>
            <Flex justifyContent="space-between">
              <Typography variant="pi" fontWeight="bold">Start Date/Time:</Typography>
              <Typography variant="pi">
                {formatIsoInTimezone(preview.startDate, preview.timeZone)}
              </Typography>
            </Flex>
            <Flex justifyContent="space-between">
              <Typography variant="pi" fontWeight="bold">End Date/Time:</Typography>
              <Typography variant="pi">
                {formatIsoInTimezone(preview.endDate, preview.timeZone)}
              </Typography>
            </Flex>
            <Flex justifyContent="space-between" alignItems="center">
              <Typography variant="pi" fontWeight="bold">Records to Delete:</Typography>
              <Badge backgroundColor="danger100" textColor="danger700">
                {preview.eligibleCount} audit {preview.eligibleCount === 1 ? 'record' : 'records'}
              </Badge>
            </Flex>
            {preview.protectedCount > 0 && (
              <Flex justifyContent="space-between" alignItems="center">
                <Typography variant="pi" fontWeight="bold">Protected Active Operations:</Typography>
                <Badge backgroundColor="warning100" textColor="warning700">
                  {preview.protectedCount} excluded
                </Badge>
              </Flex>
            )}
          </Flex>
        </Box>

        <Flex justifyContent="flex-end" gap={2}>
          <Button variant="tertiary" onClick={onCancel} disabled={deleting}>
            Cancel
          </Button>
          {canPreview && onPreview && (
            <Button
              variant="secondary"
              loading={previewLoading}
              disabled={deleting || previewLoading || preview.eligibleCount === 0}
              onClick={onPreview}
            >
              Preview
            </Button>
          )}
          <Button
            variant="danger"
            loading={deleting}
            disabled={deleting}
            onClick={onConfirm}
          >
            Confirm Delete
          </Button>
        </Flex>
      </Box>
    </div>
  );
};

interface DeleteRecordsPreviewModalProps {
  isOpen: boolean;
  confirmationPreview: DeleteConfirmationPreview | null;
  records: AuditDeletePreviewRecord[];
  pagination: AuditDeleteRecordsPagination | null;
  loading: boolean;
  error: string | null;
  onPageChange: (page: number) => void;
  onClose: () => void;
}

export const AuditDeleteRecordsPreviewModal: React.FC<DeleteRecordsPreviewModalProps> = ({
  isOpen,
  confirmationPreview,
  records,
  pagination,
  loading,
  error,
  onPageChange,
  onClose,
}) => {
  if (!isOpen || !confirmationPreview) return null;

  const tz = confirmationPreview.timeZone || DEFAULT_PLUGIN_TIMEZONE;
  const totalMatching = pagination?.total ?? confirmationPreview.eligibleCount;
  const currentPage = pagination?.page ?? 1;
  const totalPages = pagination?.totalPages ?? 1;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(20, 20, 30, 0.72)',
        backdropFilter: 'blur(2px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 10001,
        padding: 16,
      }}
      onClick={() => onClose()}
    >
      <Box
        background="neutral0"
        hasRadius
        shadow="popupShadow"
        padding={6}
        style={{
          maxWidth: 980,
          width: '100%',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
        onClick={(e: React.MouseEvent) => e.stopPropagation()}
      >
        <Flex justifyContent="space-between" alignItems="center" marginBottom={3} wrap="wrap" gap={2}>
          <Box>
            <Typography variant="beta" fontWeight="bold" display="block">
              Preview Audit Records Scheduled for Deletion
            </Typography>
            <Typography variant="pi" textColor="neutral600">
              {getPeriodDisplayLabel(confirmationPreview.period)} ({formatIsoInTimezone(confirmationPreview.startDate, tz)} &mdash; {formatIsoInTimezone(confirmationPreview.endDate, tz)})
            </Typography>
          </Box>
          <Flex gap={2} alignItems="center">
            <Badge backgroundColor="danger100" textColor="danger700">
              {totalMatching} matching {totalMatching === 1 ? 'record' : 'records'}
            </Badge>
            {confirmationPreview.protectedCount > 0 && (
              <Badge backgroundColor="warning100" textColor="warning700">
                {confirmationPreview.protectedCount} active excluded
              </Badge>
            )}
          </Flex>
        </Flex>

        <Alert variant="default" title="Read-Only Preview" marginBottom={4}>
          Inspecting matching audit records will not modify or delete any data. Close this preview
          to return to the deletion confirmation dialog.
        </Alert>

        <Box style={{ flex: 1, overflowY: 'auto', overflowX: 'auto', minHeight: 160 }} marginBottom={4}>
          {loading ? (
            <Flex justifyContent="center" alignItems="center" padding={8}>
              <Loader>Loading matching audit records...</Loader>
            </Flex>
          ) : error ? (
            <Alert variant="danger" title="Preview Failed">
              {error}
            </Alert>
          ) : records.length === 0 ? (
            <Box padding={6} background="neutral100" hasRadius style={{ textAlign: 'center' }}>
              <Typography variant="omega" textColor="neutral600">
                No eligible audit records match the selected deletion criteria.
              </Typography>
            </Box>
          ) : (
            <Table colCount={6} rowCount={records.length + 1} style={{ width: '100%' }}>
              <Thead>
                <Tr>
                  <Th>
                    <Typography variant="sigma">Audit ID &amp; Date/Time</Typography>
                  </Th>
                  <Th>
                    <Typography variant="sigma">Source &amp; Type</Typography>
                  </Th>
                  <Th>
                    <Typography variant="sigma">Collection &amp; Entries</Typography>
                  </Th>
                  <Th>
                    <Typography variant="sigma">Affected Attributes</Typography>
                  </Th>
                  <Th>
                    <Typography variant="sigma">Executed By</Typography>
                  </Th>
                  <Th>
                    <Typography variant="sigma">Status</Typography>
                  </Th>
                </Tr>
              </Thead>
              <Tbody>
                {records.map((rec, idx) => {
                  const rowKey = rec.batchId || String(rec.documentId || rec.id || idx);
                  const execTimestamp = rec.executedAt || rec.createdAt;
                  const formattedTime = execTimestamp
                    ? formatIsoInTimezone(execTimestamp, tz)
                    : null;
                  const colSummary =
                    rec.collectionTypes.length > 0 ? rec.collectionTypes.join(', ') : null;
                  const extraDocs =
                    rec.totalTargetDocuments > rec.targetDocumentIds.length
                      ? rec.totalTargetDocuments - rec.targetDocumentIds.length
                      : 0;
                  const extraAttrs =
                    rec.totalAffectedAttributes > rec.affectedAttributes.length
                      ? rec.totalAffectedAttributes - rec.affectedAttributes.length
                      : 0;

                  return (
                    <Tr key={rowKey}>
                      <Td style={{ verticalAlign: 'top', minWidth: 160 }}>
                        <Typography variant="pi" fontWeight="bold" display="block" style={{ wordBreak: 'break-all' }}>
                          {rec.batchId || String(rec.documentId || rec.id)}
                        </Typography>
                        {rec.id !== undefined && rec.id !== null && String(rec.id) !== rec.batchId && (
                          <Typography variant="pi" textColor="neutral500" display="block">
                            ID: {String(rec.id)}
                          </Typography>
                        )}
                        {formattedTime && (
                          <Typography variant="pi" textColor="neutral600" display="block" style={{ marginTop: 2 }}>
                            {formattedTime}
                          </Typography>
                        )}
                      </Td>
                      <Td style={{ verticalAlign: 'top', minWidth: 140 }}>
                        <Flex direction="column" alignItems="flex-start" gap={1}>
                          {rec.operationSource && (
                            <Badge
                              backgroundColor={
                                rec.operationSource === 'CSV Import' ? 'secondary100' : 'primary100'
                              }
                              textColor={
                                rec.operationSource === 'CSV Import' ? 'secondary700' : 'primary700'
                              }
                            >
                              {rec.operationSource}
                            </Badge>
                          )}
                          {rec.operationType && (
                            <Typography variant="pi" textColor="neutral700">
                              {rec.operationType}
                            </Typography>
                          )}
                          {!rec.operationSource && !rec.operationType && (
                            <Typography variant="pi" textColor="neutral500">—</Typography>
                          )}
                        </Flex>
                      </Td>
                      <Td style={{ verticalAlign: 'top', minWidth: 180 }}>
                        {colSummary && (
                          <Typography variant="pi" fontWeight="semiBold" display="block">
                            {colSummary}
                          </Typography>
                        )}
                        {rec.targetDocumentIds.length > 0 && (
                          <Typography variant="pi" textColor="neutral600" display="block" style={{ wordBreak: 'break-all', marginTop: 2 }}>
                            {rec.targetDocumentIds.slice(0, 3).join(', ')}
                            {rec.targetDocumentIds.length > 3 || extraDocs > 0
                              ? ` (+${rec.totalTargetDocuments - Math.min(3, rec.targetDocumentIds.length)} more)`
                              : ''}
                          </Typography>
                        )}
                        {!colSummary && rec.targetDocumentIds.length === 0 && (
                          <Typography variant="pi" textColor="neutral500">—</Typography>
                        )}
                      </Td>
                      <Td style={{ verticalAlign: 'top', minWidth: 170 }}>
                        {rec.affectedAttributes.length > 0 ? (
                          <Typography variant="pi" display="block" style={{ wordBreak: 'break-word' }}>
                            {rec.affectedAttributes.join(', ')}
                            {extraAttrs > 0 ? ` (+${extraAttrs} more)` : ''}
                          </Typography>
                        ) : (
                          <Typography variant="pi" textColor="neutral500">—</Typography>
                        )}
                        {typeof rec.updatedCount === 'number' && (
                          <Typography variant="pi" textColor="neutral500" display="block" style={{ marginTop: 2 }}>
                            {rec.updatedCount} updated
                            {typeof rec.skippedCount === 'number' && rec.skippedCount > 0
                              ? `, ${rec.skippedCount} skipped`
                              : ''}
                          </Typography>
                        )}
                      </Td>
                      <Td style={{ verticalAlign: 'top', minWidth: 140 }}>
                        {rec.userName && (
                          <Typography variant="pi" fontWeight="semiBold" display="block">
                            {rec.userName}
                          </Typography>
                        )}
                        {rec.userEmail && (
                          <Typography variant="pi" textColor="neutral600" display="block" style={{ wordBreak: 'break-all' }}>
                            {rec.userEmail}
                          </Typography>
                        )}
                        {!rec.userName && !rec.userEmail && (
                          <Typography variant="pi" textColor="neutral500">—</Typography>
                        )}
                      </Td>
                      <Td style={{ verticalAlign: 'top', minWidth: 120 }}>
                        <Badge
                          backgroundColor={rec.isRolledBack ? 'neutral200' : 'success100'}
                          textColor={rec.isRolledBack ? 'neutral700' : 'success700'}
                        >
                          {rec.auditStatus}
                        </Badge>
                        {rec.isRolledBack && rec.rolledBackBy && (
                          <Typography variant="pi" textColor="neutral500" display="block" style={{ marginTop: 2 }}>
                            by {rec.rolledBackBy}
                          </Typography>
                        )}
                      </Td>
                    </Tr>
                  );
                })}
              </Tbody>
            </Table>
          )}
        </Box>

        <Flex justifyContent="space-between" alignItems="center" wrap="wrap" gap={2}>
          <Flex alignItems="center" gap={2}>
            {totalMatching > 0 && (
              <>
                <Typography variant="pi" textColor="neutral600">
                  Page {currentPage} of {totalPages} ({totalMatching} matching)
                </Typography>
                {totalPages > 1 && (
                  <Flex gap={1}>
                    <Button
                      variant="tertiary"
                      size="S"
                      disabled={loading || currentPage <= 1}
                      onClick={() => onPageChange(currentPage - 1)}
                    >
                      Previous
                    </Button>
                    <Button
                      variant="tertiary"
                      size="S"
                      disabled={loading || currentPage >= totalPages}
                      onClick={() => onPageChange(currentPage + 1)}
                    >
                      Next
                    </Button>
                  </Flex>
                )}
              </>
            )}
          </Flex>
          <Button variant="tertiary" onClick={onClose}>
            Close Preview
          </Button>
        </Flex>
      </Box>
    </div>
  );
};
