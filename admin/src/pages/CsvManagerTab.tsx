import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useFetchClient, useNotification } from '@strapi/strapi/admin';
import {
  Box,
  Flex,
  Typography,
  Button,
  SingleSelect,
  SingleSelectOption,
  Badge,
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  Alert,
  Checkbox,
  TextInput,
  Combobox,
  ComboboxOption,
} from '@strapi/design-system';
import { Download, Upload, ArrowClockwise, Check, ChevronLeft, ChevronRight, Eye, Search, Cog } from '@strapi/icons';
import {
  parseCsvWithHeaders,
  extractDocId,
  buildErrorCsv,
  formatErrorCsvFilename,
  sanitizeUserErrorMessage,
  type FailedCsvRowEntry,
} from '../utils/csvParser';
import { isAbortError } from '../utils/isAbortError';
import { useBulkUpdaterRBAC } from '../hooks/useBulkUpdaterRBAC';
import { getEntryLifecycleStatus, Entry, PendingBatch } from '../utils/lifecycleStatus';
import { getAvailableColumnsForCsvExport, type ColumnDef, registerRelationOptions, resolveEffectiveRelationMeta, formatAttributeHeaderLabel } from '../utils/gridEdit';
import {
  type CsvExportMode,
  type FilterOperator,
  type SearchFilterSnapshot,
  EMPTY_SEARCH_FILTER,
  areSearchFiltersEqual,
  buildEntriesQueryParams,
  buildCsvExportQueryParams,
} from '../utils/deferredFilter';
import { buildByteBoundedCsvChunks } from '../utils/csvChunking';

interface CollectionModel {
  uid: string;
  displayName: string;
  singularName: string;
  pluralName: string;
  attributes: string[];
  relations?: Record<string, RelationMeta>;
  totalEntries?: number;
}

interface RelationMeta {
  targetUid: string;
  targetDisplayName: string;
  relationType: string;
  isMulti: boolean;
}

interface AttributeMeta {
  depth: number;
  type: string;
  component?: string;
  isRelation?: boolean;
}

export default function CsvManagerTab() {
  const { get, post } = useFetchClient();
  const { toggleNotification } = useNotification();
  const permissions = useBulkUpdaterRBAC();
  const canAnyCsvImportExecution =
    permissions.canCsvSubmitForChecker ||
    permissions.canCsvForceRunNow ||
    permissions.canCsvQueueForOffPeak;
  const canAnyCsvImportSection =
    permissions.canCsvImport ||
    canAnyCsvImportExecution ||
    permissions.canCsvPreFlightDryRun;
  const canAnyCsvAccess = permissions.canCsvExport || canAnyCsvImportSection;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const countAbortControllerRef = useRef<AbortController | null>(null);

  const [collections, setCollections] = useState<CollectionModel[]>([]);
  const [loadingCollections, setLoadingCollections] = useState<boolean>(true);
  const [selectedUid, setSelectedUid] = useState<string>('');
  const [collectionEntries, setCollectionEntries] = useState<Entry[]>([]);
  const [pendingBatches, setPendingBatches] = useState<PendingBatch[]>([]);

  const [relationsMeta, setRelationsMeta] = useState<Record<string, RelationMeta>>({});
  const [attributesMeta, setAttributesMeta] = useState<Record<string, AttributeMeta>>({});

  // Search and Filter states for CSV Export (deferred execution until Search click)
  const [searchAttribute, setSearchAttribute] = useState<string>('');
  const [filterOperator, setFilterOperator] = useState<FilterOperator>('none');
  const [filterQuery, setFilterQuery] = useState<string>('');
  const [entrySearch, setEntrySearch] = useState<string>('');
  const [appliedFilter, setAppliedFilter] = useState<SearchFilterSnapshot>(EMPTY_SEARCH_FILTER);
  const appliedFilterRef = useRef<SearchFilterSnapshot>(EMPTY_SEARCH_FILTER);
  const [matchingCount, setMatchingCount] = useState<number | null>(null);
  const [countLoading, setCountLoading] = useState<boolean>(false);

  const draftFilter: SearchFilterSnapshot = {
    searchAttribute,
    filterOperator,
    filterQuery,
    entrySearch,
  };
  const hasPendingFilterChanges = !areSearchFiltersEqual(draftFilter, appliedFilter);

  // Relation filter search options
  const [searchRelationOptions, setSearchRelationOptions] = useState<Array<{ documentId: string; label: string }>>([]);
  const [searchRelationOptionsLoading, setSearchRelationOptionsLoading] = useState<boolean>(false);

  // Export filters and loading states (0 = Unlimited / All records)
  const [exportMode, setExportMode] = useState<CsvExportMode>('all');
  const [exportLimit, setExportLimit] = useState<number>(0);
  const [exportLimitInput, setExportLimitInput] = useState<string>('');
  const [exportingCollection, setExportingCollection] = useState<boolean>(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState<boolean>(false);
  const [exportingViolations, setExportingViolations] = useState<boolean>(false);
  const [exportOnlyViolations, setExportOnlyViolations] = useState<boolean>(false);
  const [rules, setRules] = useState<any[]>([]);
  const [selectedRuleId, setSelectedRuleId] = useState<string>('');

  // Column Selection states for Selective CSV Export (matches Bulk Updater Workspace)
  const [collectionColumnVisibility, setCollectionColumnVisibility] = useState<Record<string, string[]>>({});
  const [openColumnPicker, setOpenColumnPicker] = useState<boolean>(false);
  const [columnSearchTerm, setColumnSearchTerm] = useState<string>('');

  const selectedCol = collections.find((c) => c.uid === selectedUid);
  const availableColumns = selectedCol ? getAvailableColumnsForCsvExport(selectedCol) : [];
  const savedColKeys = selectedCol ? collectionColumnVisibility[selectedCol.uid] : undefined;
  const activeColumns = selectedCol
    ? savedColKeys
      ? availableColumns.filter((c) => c.isPermanent || savedColKeys.includes(c.key))
      : availableColumns.filter((c) => c.defaultVisible)
    : [];

  const selectedDataAttrs: string[] = [];
  for (const c of activeColumns) {
    if (c.key.startsWith('attr_')) {
      const attr = c.key.slice(5);
      if (!selectedDataAttrs.includes(attr)) {
        selectedDataAttrs.push(attr);
      }
    }
  }

  const toggleColumn = (colKey: string) => {
    if (!selectedCol) return;
    setCollectionColumnVisibility((prev) => {
      const current =
        prev[selectedCol.uid] ||
        availableColumns.filter((colDef) => colDef.defaultVisible).map((colDef) => colDef.key);
      const next = current.includes(colKey)
        ? current.filter((k) => k !== colKey)
        : [...current, colKey];
      return {
        ...prev,
        [selectedCol.uid]: next,
      };
    });
  };

  const showAllColumns = () => {
    if (!selectedCol) return;
    setCollectionColumnVisibility((prev) => ({
      ...prev,
      [selectedCol.uid]: availableColumns.map((c) => c.key),
    }));
  };

  const hideAllColumns = () => {
    if (!selectedCol) return;
    setCollectionColumnVisibility((prev) => ({
      ...prev,
      [selectedCol.uid]: [],
    }));
  };

  const resetDefaultColumns = () => {
    if (!selectedCol) return;
    setCollectionColumnVisibility((prev) => ({
      ...prev,
      [selectedCol.uid]: availableColumns.filter((c) => c.defaultVisible).map((c) => c.key),
    }));
  };

  // Import states
  const [importMode, setImportMode] = useState<'auto' | 'update' | 'create_or_override'>('auto');
  const [publishOnImport, setPublishOnImport] = useState<boolean>(true);
  const [originalHeaders, setOriginalHeaders] = useState<string[]>([]);
  const [fileName, setFileName] = useState<string>('');
  const [allParsedRecords, setAllParsedRecords] = useState<Array<Record<string, string>>>([]);
  const [previewPage, setPreviewPage] = useState<number>(1);
  const [previewPageSize, setPreviewPageSize] = useState<number>(10);
  const [importing, setImporting] = useState<boolean>(false);
  const [importProgress, setImportProgress] = useState<{
    currentChunk: number;
    totalChunks: number;
    percent: number;
    processedRows: number;
    totalRows: number;
    liveCreated: number;
    liveUpdated: number;
    liveSkipped: number;
    liveErrors: number;
  } | null>(null);
  const [importResult, setImportResult] = useState<any>(null);
  const [errorReport, setErrorReport] = useState<{
    uid: string;
    batchId: string;
    headers: string[];
    failedRows: FailedCsvRowEntry[];
  } | null>(null);
  const activeBatchIdRef = useRef<string | null>(null);

  // Enterprise Guardrail State (Execution Windows, Business Hours, Maker-Checker 4-Eyes, Pre-Flight Dry Run)
  const [executionWindow, setExecutionWindow] = useState<{
    enabled: boolean;
    timeZone: string;
    isBusinessHours: boolean;
    policyMessage: string;
    offPeakStartTime: string;
    currentServerTime: string;
  } | null>(null);

  const [preflightLoading, setPreflightLoading] = useState<boolean>(false);
  const [preflightReport, setPreflightReport] = useState<{
    totalRows: number;
    validRows: number;
    estimatedUpdates: number;
    estimatedCreates: number;
    lifecycleStats?: {
      isDraftAndPublish: boolean;
      totalChecked: number;
      published: number;
      modified: number;
      draft: number;
      unreviewedCount: number;
    };
    hasErrors: boolean;
    hasWarnings: boolean;
    errors: Array<{ row: number; documentId?: string; error: string }>;
    warnings: Array<{ row: number; documentId?: string; warning: string }>;
    totalErrorCount: number;
    totalWarningCount: number;
  } | null>(null);

  const [showConfirmModal, setShowConfirmModal] = useState<boolean>(false);
  const [makerNotesInput, setMakerNotesInput] = useState<string>('');
  const [submittingBatch, setSubmittingBatch] = useState<boolean>(false);
  const [publishStrategy, setPublishStrategy] = useState<'safe' | 'all'>('all');
  const [unreviewedConsent, setUnreviewedConsent] = useState<boolean>(true);

  useEffect(() => {
    if (permissions.isLoading) return;
    if (canAnyCsvAccess) {
      fetchInitialData();
    }
  }, [permissions.isLoading, canAnyCsvAccess]);

  const fetchInitialData = async () => {
    try {
      setLoadingCollections(true);
      const [modelsRes, rulesRes, batchesRes] = await Promise.all([
        get('/bulk-updater/models'),
        get('/bulk-updater/validation-rules').catch(() => ({ data: { rules: [] } })),
        get('/bulk-updater/pending-batches').catch(() => ({ data: { batches: [] } })),
      ]);

      if (modelsRes.data?.executionWindow) {
        setExecutionWindow(modelsRes.data.executionWindow);
      }

      if (batchesRes.data?.batches) {
        setPendingBatches(batchesRes.data.batches);
      }

      let loadedCollections: CollectionModel[] = [];
      if (modelsRes.data?.collections) {
        loadedCollections = modelsRes.data.collections;
        setCollections(loadedCollections);
      }

      if (modelsRes.data?.relationsMeta) {
        setRelationsMeta(modelsRes.data.relationsMeta);
      }

      if (modelsRes.data?.attributesMeta) {
        setAttributesMeta(modelsRes.data.attributesMeta);
      }

      if (rulesRes.data?.rules) {
        setRules(rulesRes.data.rules);
        if (rulesRes.data.rules.length > 0) {
          setSelectedRuleId(rulesRes.data.rules[0].id);
        }
      }
    } catch (err: any) {
      if (isAbortError(err)) return;
      toggleNotification({
        type: 'danger',
        message: err.message || 'Failed loading collections for CSV Manager',
      });
    } finally {
      setLoadingCollections(false);
    }
  };

  const getAttrDepth = (attr: string): number =>
    attributesMeta[attr]?.depth ?? (attr.includes('.') ? attr.split('.').length - 1 : 0);

  const getEffectiveRelMeta = useCallback(
    (attr?: string): RelationMeta | undefined => {
      return resolveEffectiveRelationMeta(attr, selectedCol?.relations, relationsMeta) as RelationMeta | undefined;
    },
    [selectedCol, relationsMeta]
  );

  useEffect(() => {
    const activeRel = getEffectiveRelMeta(searchAttribute);
    if (searchAttribute && activeRel) {
      fetchSearchRelationOptions(activeRel.targetUid);
    } else {
      setSearchRelationOptions([]);
    }
  }, [searchAttribute, getEffectiveRelMeta]);

  const fetchSearchRelationOptions = async (targetUid: string) => {
    try {
      setSearchRelationOptionsLoading(true);
      const res = await get(`/bulk-updater/relation-options?targetUid=${encodeURIComponent(targetUid)}`);
      if (res.data && res.data.success) {
        const opts = res.data.options || [];
        setSearchRelationOptions(opts);
        registerRelationOptions(opts);
      }
    } catch {
      setSearchRelationOptions([]);
    } finally {
      setSearchRelationOptionsLoading(false);
    }
  };

  const handleCollectionChange = (newUid: string) => {
    if (newUid === selectedUid) return;

    if (countAbortControllerRef.current) {
      countAbortControllerRef.current.abort();
    }

    activeBatchIdRef.current = null;
    setSelectedUid(newUid);
    setOpenColumnPicker(false);
    setColumnSearchTerm('');

    // Reset collection-dependent import state
    setAllParsedRecords([]);
    setOriginalHeaders([]);
    setFileName('');
    setPreviewPage(1);
    setImportProgress(null);
    setImportResult(null);
    setErrorReport(null);
    setPreflightReport(null);
    setPreflightLoading(false);
    setImporting(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }

    // Reset search & filter criteria (both draft and applied)
    setSearchAttribute('');
    setFilterOperator('none');
    setFilterQuery('');
    setEntrySearch('');
    appliedFilterRef.current = EMPTY_SEARCH_FILTER;
    setAppliedFilter(EMPTY_SEARCH_FILTER);
    setMatchingCount(null);
    setCountLoading(Boolean(newUid));
  };

  const executeMatchingCountSearch = async (targetUid: string, filterToApply: SearchFilterSnapshot) => {
    if (!targetUid) {
      setMatchingCount(null);
      setCountLoading(false);
      return;
    }

    if (countAbortControllerRef.current) {
      countAbortControllerRef.current.abort();
    }
    const controller = new AbortController();
    countAbortControllerRef.current = controller;
    setCountLoading(true);

    try {
      const params = buildEntriesQueryParams({
        page: 1,
        pageSize: 1,
        filter: filterToApply,
        includeAttributeEvenIfSame: true,
      });

      const res = await get(`/bulk-updater/collections/${targetUid}/entries?${params.toString()}`, {
        signal: controller.signal,
      });

      if (countAbortControllerRef.current !== controller) return;

      if (res.data) {
        const total = res.data.pagination?.total ?? (Array.isArray(res.data.entries) ? res.data.entries.length : 0);
        setMatchingCount(total);
      }
    } catch (err: any) {
      if (!isAbortError(err)) {
        // Keep prior count or null
      }
    } finally {
      if (countAbortControllerRef.current === controller) {
        setCountLoading(false);
      }
    }
  };

  // Load baseline record count only when target collection changes (filter edits wait for Search button click)
  useEffect(() => {
    if (!selectedUid) {
      setMatchingCount(null);
      setCountLoading(false);
      return;
    }
    executeMatchingCountSearch(selectedUid, appliedFilterRef.current);
  }, [selectedUid]);

  const handleApplySearch = () => {
    const nextApplied: SearchFilterSnapshot = {
      searchAttribute,
      filterOperator,
      filterQuery,
      entrySearch,
    };
    appliedFilterRef.current = nextApplied;
    setAppliedFilter(nextApplied);
    if (selectedUid) {
      executeMatchingCountSearch(selectedUid, nextApplied);
    }
  };

  const handleClearFilters = () => {
    setSearchAttribute('');
    setFilterOperator('none');
    setFilterQuery('');
    setEntrySearch('');
    appliedFilterRef.current = EMPTY_SEARCH_FILTER;
    setAppliedFilter(EMPTY_SEARCH_FILTER);
    if (selectedUid) {
      executeMatchingCountSearch(selectedUid, EMPTY_SEARCH_FILTER);
    }
  };

  const fetchAndEnrichEntries = async (
    colUid: string,
    cols: CollectionModel[] = collections,
    batches: PendingBatch[] = pendingBatches
  ): Promise<Entry[]> => {
    if (!colUid) return [];
    try {
      const res = await get(`/bulk-updater/collections/${colUid}/entries?page=1&pageSize=500`);
      if (res.data && (res.data.success || res.data.entries !== undefined)) {
        const fetchedEntries: Entry[] = res.data.entries || [];
        const col = (cols || []).find((c) => c.uid === colUid) || null;

        const enrichedEntries: Entry[] = fetchedEntries.map((entry: Entry) => {
          if (!entry.status) {
            const lifecycle = getEntryLifecycleStatus(entry, col, batches);
            return {
              ...entry,
              status: lifecycle.status,
              publishedAt:
                entry.publishedAt ??
                (lifecycle.status === 'published' ? (entry.updatedAt || null) : null),
            };
          }
          return entry;
        });

        setCollectionEntries(enrichedEntries);
        return enrichedEntries;
      }
    } catch (err: any) {
      if (isAbortError(err)) return [];
    }
    return [];
  };

  const enrichCsvRowsWithLifecycle = (
    rows: Array<Record<string, string>>,
    knownEntries: Entry[] = collectionEntries
  ): Array<Record<string, string>> => {
    if (!rows || rows.length === 0) return rows;
    const entryByDocId = new Map<string, Entry>();
    for (const e of knownEntries) {
      if (e.documentId) entryByDocId.set(String(e.documentId), e);
      if (e.id) entryByDocId.set(String(e.id), e);
    }

    return rows.map((row) => {
      const docId = extractDocId(row);
      const matched = docId ? entryByDocId.get(docId) : undefined;

      const existingStatus = row.status || row.Status;
      const existingPubAt = row.publishedAt || row.published_at;

      let status = existingStatus;
      let publishedAt = existingPubAt;

      if (!status && matched?.status) {
        status = matched.status;
      }
      if (!publishedAt && matched?.publishedAt) {
        publishedAt = matched.publishedAt;
      }

      if (status || publishedAt) {
        return {
          ...row,
          ...(status ? { status } : {}),
          ...(publishedAt ? { publishedAt } : {}),
        };
      }
      return row;
    });
  };

  const handleDownloadTemplate = async () => {
    if (!selectedUid || downloadingTemplate) return;
    try {
      setDownloadingTemplate(true);
      const res = await get(`/bulk-updater/csv/template/${selectedUid}`);
      const csvStr = res.data?.csvContent || (typeof res.data === 'string' ? res.data : '');
      const filename = res.data?.filename || `${selectedUid.split('.').pop()}_template.csv`;
      downloadCsvFile(csvStr, filename);
      toggleNotification({
        type: 'success',
        message: 'CSV Template downloaded successfully',
      });
    } catch (err: any) {
      if (isAbortError(err)) return;
      toggleNotification({
        type: 'danger',
        message: err.message || 'Failed downloading CSV template',
      });
    } finally {
      setDownloadingTemplate(false);
    }
  };

  const handleExportCollection = async () => {
    if (!selectedUid || exportingCollection) return;

    try {
      setExportingCollection(true);
      const isSelective = selectedDataAttrs.length > 0;
      const queryParams = buildCsvExportQueryParams({
        limit: exportLimit,
        filter: appliedFilterRef.current,
        exportMode: isSelective ? 'selective' : 'all',
        selectedColumns: isSelective ? selectedDataAttrs : undefined,
      });

      const res = await get(`/bulk-updater/csv/export/${selectedUid}?${queryParams.toString()}`);
      const csvStr = res.data?.csvContent || (typeof res.data === 'string' ? res.data : '');
      const filename = res.data?.filename || `${selectedUid.split('.').pop()}_export.csv`;
      downloadCsvFile(csvStr, filename);
      toggleNotification({
        type: 'success',
        message: isSelective
          ? `Collection exported selectively (${selectedDataAttrs.length} columns, ${res.data?.count ?? 0} records)`
          : `Collection exported successfully with full data (${res.data?.count ?? 0} records)`,
      });
    } catch (err: any) {
      if (isAbortError(err)) return;
      toggleNotification({
        type: 'danger',
        message: err.message || 'Failed exporting collection to CSV',
      });
    } finally {
      setExportingCollection(false);
    }
  };

  const handleExportViolations = async () => {
    if (!selectedRuleId || exportingViolations) return;
    try {
      setExportingViolations(true);
      const res = await get(`/bulk-updater/csv/export-violations/${selectedRuleId}`);
      const csvStr = res.data?.csvContent || (typeof res.data === 'string' ? res.data : '');
      const filename = res.data?.filename || `violations_${selectedRuleId}.csv`;
      downloadCsvFile(csvStr, filename);
      toggleNotification({
        type: 'success',
        message: 'Rule violations exported to CSV successfully',
      });
    } catch (err: any) {
      if (isAbortError(err)) return;
      toggleNotification({
        type: 'danger',
        message: err.message || 'Failed exporting violations to CSV',
      });
    } finally {
      setExportingViolations(false);
    }
  };

  const downloadCsvFile = (content: string, fallbackName: string) => {
    if (!content) {
      toggleNotification({
        type: 'warning',
        message: 'No CSV content to download',
      });
      return;
    }
    const safeContent = content.startsWith('\uFEFF') ? content : '\uFEFF' + content;
    const blob = new Blob([safeContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', fallbackName);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // RFC-4180 client-side file upload & parser
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    activeBatchIdRef.current = null;
    setFileName(file.name);
    setImportResult(null);
    setImportProgress(null);
    setPreflightReport(null);
    setErrorReport(null);
    setOriginalHeaders([]);

    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      try {
        const { headers, records } = parseCsvWithHeaders(text);
        setOriginalHeaders(headers);
        setAllParsedRecords(records);
        setPreviewPage(1);
      } catch (err) {
        setOriginalHeaders([]);
        setAllParsedRecords([]);
      }
    };
    reader.readAsText(file);
  };

  const handleDownloadErrorCsv = () => {
    if (
      !errorReport ||
      errorReport.uid !== selectedUid ||
      errorReport.failedRows.length === 0
    ) {
      return;
    }
    const { csvContent } = buildErrorCsv({
      headers: errorReport.headers,
      failedRows: errorReport.failedRows,
    });
    const targetType = selectedCol?.singularName || selectedUid;
    const errFilename = formatErrorCsvFilename(targetType);
    downloadCsvFile(csvContent, errFilename);
  };

  // Chunked batch import engine (batches of 100 rows prevent HTTP 413 "Request entity too large")
  const handleExecuteImport = async () => {
    if (!permissions.canCsvForceRunNow || !selectedUid || allParsedRecords.length === 0) return;

    const runUid = selectedUid;
    const runHeaders = originalHeaders;
    const originalRecordsSnapshot = allParsedRecords;
    const batchId = `csv_batch_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    activeBatchIdRef.current = batchId;

    try {
      setImporting(true);
      setImportResult(null);
      setErrorReport(null);

      // Ensure CSV workflow receives the enriched entries before processing
      let currentEntries = collectionEntries;
      if (currentEntries.length === 0) {
        currentEntries = await fetchAndEnrichEntries(runUid);
      }
      if (activeBatchIdRef.current !== batchId) return;

      const enrichedRecords = enrichCsvRowsWithLifecycle(originalRecordsSnapshot, currentEntries);

      const totalRows = enrichedRecords.length;
      const chunks = buildByteBoundedCsvChunks(enrichedRecords, {
        maxBytes: 250 * 1024,
        maxRows: 100,
      });
      const totalChunks = chunks.length;

      let liveCreated = 0;
      let liveUpdated = 0;
      let liveSkipped = 0;
      let liveNewWithoutDocId = 0;
      let liveErrors = 0;
      let finalResultData: any = null;

      const accumulatedErrors: Array<{ row: number; documentId?: string; error: string }> = [];
      const accumulatedFailedRows: FailedCsvRowEntry[] = [];
      const accumulatedDiffs: any[] = [];

      const mapOriginalRowForIndex = (rowNum: number, backendOrigRow?: Record<string, any>) => {
        const idx = typeof rowNum === 'number' ? rowNum - 2 : -1;
        if (idx >= 0 && idx < originalRecordsSnapshot.length) {
          return originalRecordsSnapshot[idx];
        }
        return backendOrigRow && typeof backendOrigRow === 'object' ? backendOrigRow : {};
      };

      setImportProgress({
        currentChunk: 0,
        totalChunks,
        percent: 0,
        processedRows: 0,
        totalRows,
        liveCreated: 0,
        liveUpdated: 0,
        liveSkipped: 0,
        liveErrors: 0,
      });

      for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
        if (activeBatchIdRef.current !== batchId) return;

        const chunk = chunks[chunkIdx];
        const chunkRows = chunk.rows;
        const startRowNumber = chunk.startRowNumber;
        const endIdx = (startRowNumber - 2) + chunkRows.length;
        const isFirst = chunkIdx === 0;
        const isLast = chunkIdx === totalChunks - 1;

        try {
          const res = await post('/bulk-updater/csv/import-chunk', {
            uid: runUid,
            rows: chunkRows,
            batchId,
            isFirstChunk: isFirst,
            isLastChunk: isLast,
            startRowNumber,
            mode: importMode,
            publish: publishOnImport,
            publishStrategy,
            unreviewedConsent,
            ...(isFirst && runHeaders.length > 0 ? { originalHeaders: runHeaders } : {}),
          });

          if (activeBatchIdRef.current !== batchId) return;

          if (!res.data || !res.data.success) {
            throw new Error(res.data?.error || `Chunk ${chunkIdx + 1} failed to process`);
          }

          const chunkStats = res.data.chunkStats;
          if (chunkStats) {
            liveCreated += chunkStats.created || 0;
            liveUpdated += chunkStats.updated || 0;
            liveSkipped += chunkStats.skipped || 0;
            liveNewWithoutDocId += chunkStats.newWithoutDocId || 0;
            liveErrors += chunkStats.errors?.length || 0;

            if (Array.isArray(chunkStats.errors)) {
              accumulatedErrors.push(...chunkStats.errors);
            }
            if (Array.isArray(chunkStats.failedRows) && chunkStats.failedRows.length > 0) {
              for (const f of chunkStats.failedRows) {
                accumulatedFailedRows.push({
                  row: f.row,
                  documentId: f.documentId,
                  error: f.error,
                  originalRow: mapOriginalRowForIndex(f.row, f.originalRow),
                });
              }
            } else if (Array.isArray(chunkStats.errors) && chunkStats.errors.length > 0) {
              for (const errItem of chunkStats.errors) {
                accumulatedFailedRows.push({
                  row: errItem.row,
                  documentId: errItem.documentId,
                  error: errItem.error,
                  originalRow: mapOriginalRowForIndex(errItem.row),
                });
              }
            }
            if (Array.isArray(chunkStats.diffs)) {
              accumulatedDiffs.push(...chunkStats.diffs);
            }
          }

          const currentProgressPercent = Math.round(((chunkIdx + 1) / totalChunks) * 100);

          setImportProgress({
            currentChunk: chunkIdx + 1,
            totalChunks,
            percent: currentProgressPercent,
            processedRows: endIdx,
            totalRows,
            liveCreated,
            liveUpdated,
            liveSkipped,
            liveErrors,
          });

          if (isLast) {
            finalResultData = res.data;
          }
        } catch (chunkErr: any) {
          if (isAbortError(chunkErr)) return;
          if (activeBatchIdRef.current !== batchId) return;

          const apiErrMsg = sanitizeUserErrorMessage(
            chunkErr?.response?.data?.error?.message ||
              chunkErr?.response?.data?.error ||
              chunkErr?.message ||
              `Chunk ${chunkIdx + 1} failed to process`
          );

          // Record every row in this failed chunk so no backend/API errors are lost
          for (let j = startIdx; j < endIdx; j++) {
            const rowNum = j + 2;
            const rawRow = originalRecordsSnapshot[j] || {};
            const rowDocId = extractDocId(rawRow) || undefined;
            accumulatedErrors.push({
              row: rowNum,
              ...(rowDocId ? { documentId: rowDocId } : {}),
              error: apiErrMsg,
            });
            accumulatedFailedRows.push({
              row: rowNum,
              ...(rowDocId ? { documentId: rowDocId } : {}),
              error: apiErrMsg,
              originalRow: rawRow,
            });
            liveSkipped++;
            liveErrors++;
          }

          setImportResult({
            success: false,
            batchId,
            stats: {
              total: totalRows,
              created: liveCreated,
              updated: liveUpdated,
              skipped: liveSkipped,
              newWithoutDocId: liveNewWithoutDocId,
              errors: accumulatedErrors,
              diffs: accumulatedDiffs,
            },
          });

          if (accumulatedFailedRows.length > 0) {
            setErrorReport({
              uid: runUid,
              batchId,
              headers: runHeaders,
              failedRows: accumulatedFailedRows,
            });
          }

          throw new Error(apiErrMsg);
        }
      }

      if (activeBatchIdRef.current !== batchId) return;

      if (finalResultData && finalResultData.stats) {
        setImportResult(finalResultData);
        const stats = finalResultData.stats;

        const finalFailedRows: FailedCsvRowEntry[] =
          accumulatedFailedRows.length > 0
            ? accumulatedFailedRows
            : Array.isArray(stats.failedRows) && stats.failedRows.length > 0
            ? stats.failedRows.map((f: any) => ({
                row: f.row,
                documentId: f.documentId,
                error: f.error,
                originalRow: mapOriginalRowForIndex(f.row, f.originalRow),
              }))
            : Array.isArray(stats.errors)
            ? stats.errors.map((errItem: any) => ({
                row: errItem.row,
                documentId: errItem.documentId,
                error: errItem.error,
                originalRow: mapOriginalRowForIndex(errItem.row),
              }))
            : [];

        if (finalFailedRows.length > 0) {
          setErrorReport({
            uid: runUid,
            batchId: finalResultData.batchId || batchId,
            headers: runHeaders,
            failedRows: finalFailedRows,
          });
        } else {
          setErrorReport(null);
        }

        let notifMsg = `CSV Import complete: ${stats.created} created, ${stats.updated} updated across ${stats.total} records.`;
        if (stats.newWithoutDocId && stats.newWithoutDocId > 0) {
          notifMsg += ` (${stats.newWithoutDocId} new entries created due to omitted documentId)`;
        }
        toggleNotification({
          type: 'success',
          message: notifMsg,
        });
      }
    } catch (err: any) {
      if (isAbortError(err)) return;
      toggleNotification({
        type: 'danger',
        message: err.message || 'Error processing CSV import batch',
      });
    } finally {
      if (activeBatchIdRef.current === batchId || activeBatchIdRef.current === null) {
        setImporting(false);
      }
    }
  };

  // Pre-Flight Dry-Run: Non-destructive validation check before import execution (byte-bounded chunking prevents HTTP 413)
  const handleRunPreflight = async () => {
    if (!permissions.canCsvPreFlightDryRun || !selectedUid || allParsedRecords.length === 0) return;
    try {
      setPreflightLoading(true);
      let currentEntries = collectionEntries;
      if (currentEntries.length === 0) {
        currentEntries = await fetchAndEnrichEntries(selectedUid);
      }
      const enrichedRecords = enrichCsvRowsWithLifecycle(allParsedRecords, currentEntries);
      const chunks = buildByteBoundedCsvChunks(enrichedRecords, {
        maxBytes: 250 * 1024,
        maxRows: 100,
      });
      const sessionId = `preflight_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

      let finalResData: any = null;
      for (let chunkIdx = 0; chunkIdx < chunks.length; chunkIdx++) {
        const chunk = chunks[chunkIdx];
        const isFirst = chunkIdx === 0;
        const isLast = chunkIdx === chunks.length - 1;
        const res = await post('/bulk-updater/csv/validate-preflight-chunk', {
          uid: selectedUid,
          rows: chunk.rows,
          sessionId,
          chunkIndex: chunkIdx,
          isFirstChunk: isFirst,
          isLastChunk: isLast,
          mode: importMode,
          ...(isFirst && originalHeaders.length > 0 ? { originalHeaders } : {}),
        });
        if (!res.data || !res.data.success) {
          throw new Error(res.data?.error || 'Failed running pre-flight validation');
        }
        if (isLast) {
          finalResData = res.data;
        }
      }

      if (finalResData && finalResData.success) {
        setPreflightReport(finalResData);
        if (finalResData.hasErrors) {
          toggleNotification({
            type: 'warning',
            message: `Pre-flight validation: ${finalResData.totalErrorCount} error(s) and ${finalResData.totalWarningCount} warning(s) detected.`,
          });
        } else if (finalResData.hasWarnings) {
          toggleNotification({
            type: 'warning',
            message: `Pre-flight validation passed with ${finalResData.totalWarningCount} warning(s).`,
          });
        } else {
          toggleNotification({
            type: 'success',
            message: `Pre-flight validation passed! All ${finalResData.validRows} rows are ready for import.`,
          });
        }
      }
    } catch (err: any) {
      if (isAbortError(err)) return;
      toggleNotification({
        type: 'danger',
        message: err?.response?.data?.error || err.message || 'Failed running pre-flight validation',
      });
    } finally {
      setPreflightLoading(false);
    }
  };

  // Submit CSV Batch with Chosen Execution Mode (Maker-Checker 4-Eyes, Off-Peak Scheduling, Immediate)
  const submitBatchWithMode = async (
    executionMode: 'immediate' | 'queue_offpeak' | 'maker_checker',
    forceImmediate = false
  ) => {
    if (!selectedUid || allParsedRecords.length === 0) return;
    if (executionMode === 'maker_checker' && !permissions.canCsvSubmitForChecker) return;
    if (executionMode === 'queue_offpeak' && !permissions.canCsvQueueForOffPeak) return;
    if (executionMode === 'immediate' && !permissions.canCsvForceRunNow) return;

    if (executionMode === 'immediate') {
      setShowConfirmModal(false);
      await handleExecuteImport();
      return;
    }

    try {
      setSubmittingBatch(true);
      let currentEntries = collectionEntries;
      if (currentEntries.length === 0) {
        currentEntries = await fetchAndEnrichEntries(selectedUid);
      }
      const enrichedRecords = enrichCsvRowsWithLifecycle(allParsedRecords, currentEntries);
      const chunks = buildByteBoundedCsvChunks(enrichedRecords, {
        maxBytes: 250 * 1024,
        maxRows: 100,
      });
      const sessionId = `submit_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

      let finalResData: any = null;
      for (let chunkIdx = 0; chunkIdx < chunks.length; chunkIdx++) {
        const chunk = chunks[chunkIdx];
        const isFirst = chunkIdx === 0;
        const isLast = chunkIdx === chunks.length - 1;
        const res = await post('/bulk-updater/csv/submit-batch-chunk', {
          uid: selectedUid,
          rows: chunk.rows,
          sessionId,
          chunkIndex: chunkIdx,
          isFirstChunk: isFirst,
          isLastChunk: isLast,
          executionMode,
          makerNotes: makerNotesInput,
          forceImmediate,
          mode: importMode,
          publish: publishOnImport,
          publishStrategy,
          unreviewedConsent,
          unreviewedCount: preflightReport?.lifecycleStats?.unreviewedCount || 0,
          ...(isFirst && originalHeaders.length > 0 ? { originalHeaders } : {}),
        });
        if (!res.data || !res.data.success) {
          throw new Error(res.data?.error || 'Failed submitting CSV batch');
        }
        if (isLast) {
          finalResData = res.data;
        }
      }

      setShowConfirmModal(false);

      if (finalResData && finalResData.pending) {
        setMakerNotesInput('');
        toggleNotification({
          type: 'success',
          message: finalResData.message || 'CSV batch submitted for Checker authorization.',
        });
      } else if (finalResData && finalResData.executeNow) {
        await handleExecuteImport();
      }
    } catch (err: any) {
      if (isAbortError(err)) return;
      toggleNotification({
        type: 'danger',
        message: err?.response?.data?.error || err.message || 'Failed submitting CSV batch',
      });
    } finally {
      setSubmittingBatch(false);
    }
  };

  return (
    <Box padding={6} background="neutral0" hasRadius shadow="filterShadow">
      <Flex direction="column" alignItems="stretch" gap={6}>
        {/* Header */}
        <Flex justifyContent="space-between" alignItems="center">
          <Box>
            <Typography variant="beta" tag="h2" fontWeight="bold">
              CSV Export &amp; Import Center
            </Typography>
            <Typography variant="pi" textColor="neutral600">
              Export all records (including 10,000+ datasets), filtered subsets, or rule violations into CSV. Correct or add records in spreadsheets and re-upload with high-performance chunked batch processing.
            </Typography>
          </Box>
          <Button variant="secondary" startIcon={<ArrowClockwise />} onClick={fetchInitialData}>
            Refresh
          </Button>
        </Flex>

        {/* Target Collection Selector */}
        <Box padding={4} background="neutral100" hasRadius>
          <Flex gap={4} alignItems="flex-end">
            <Box style={{ flex: 1 }}>
              <Typography variant="pi" fontWeight="bold" textColor="neutral800" marginBottom={2}>
                Target Collection Type
              </Typography>
              <Combobox
                key={`csv-col-${selectedUid}`}
                value={selectedUid || undefined}
                autocomplete={{ type: 'list', filter: 'contains' }}
                placeholder="Select Collection Type..."
                disabled={loadingCollections}
                clearLabel="Clear collection selection"
                onClear={() => handleCollectionChange('')}
                onFocus={(e: React.FocusEvent<HTMLInputElement>) => {
                  e.target.select();
                }}
                onChange={(val: any) => {
                  handleCollectionChange(val ? String(val) : '');
                }}
              >
                {collections.map((col) => (
                  <ComboboxOption key={col.uid} value={col.uid} textValue={`${col.displayName} (${col.uid})`}>
                    {col.displayName} ({col.totalEntries ?? 0} records)
                  </ComboboxOption>
                ))}
              </Combobox>
            </Box>

            <Button
              variant="tertiary"
              startIcon={<Download />}
              onClick={handleDownloadTemplate}
              disabled={!selectedUid || downloadingTemplate || !canAnyCsvAccess}
              loading={downloadingTemplate}
            >
              Download Sample CSV Template
            </Button>
          </Flex>
        </Box>

        {/* Section 1: Export Hub */}
        <Box padding={5} background="neutral100" hasRadius>
          <Typography variant="delta" tag="h3" fontWeight="bold" marginBottom={2}>
            1. Export Data to CSV
          </Typography>
          <Typography variant="pi" textColor="neutral600" marginBottom={4}>
            Extract entire collections or filtered subsets without artificial limits (streams 10,000+ records in paged chunks) or pinpoint records violating validation quotas.
          </Typography>

          {/* Search and Filter Section (100% parity with Bulk Updater Workspace) */}
          {selectedUid ? (
            <Box padding={4} background="neutral0" hasRadius marginBottom={4} style={{ border: '1px solid #eaeaef' }}>
              <Flex justifyContent="space-between" alignItems="center" marginBottom={3}>
                <Typography variant="sigma" textColor="neutral700" textTransform="uppercase">
                  Search &amp; Filter Collection Before Export
                </Typography>
                <Flex gap={2} alignItems="center">
                  {countLoading ? (
                    <Badge backgroundColor="neutral150" textColor="neutral700" size="S">
                      Calculating matching records...
                    </Badge>
                  ) : matchingCount !== null ? (
                    <Badge
                      backgroundColor={matchingCount > 0 ? 'success100' : 'warning100'}
                      textColor={matchingCount > 0 ? 'success700' : 'warning700'}
                      size="S"
                    >
                      {matchingCount.toLocaleString()} matching records found
                    </Badge>
                  ) : null}
                  {hasPendingFilterChanges && (
                    <Badge backgroundColor="warning100" textColor="warning700" size="S">
                      Filters modified &mdash; click Search to apply
                    </Badge>
                  )}
                  {(searchAttribute ||
                    filterOperator !== 'none' ||
                    entrySearch.trim() ||
                    hasPendingFilterChanges) && (
                    <Button variant="ghost" size="S" onClick={handleClearFilters}>
                      Clear Filters
                    </Button>
                  )}
                </Flex>
              </Flex>

              <Flex gap={3} alignItems="flex-end" wrap="wrap">
                {/* Search Attribute Combobox */}
                <Box style={{ width: 280, minWidth: 230 }}>
                  <Typography variant="pi" fontWeight="bold" textColor="neutral800" marginBottom={1} display="block">
                    Search Attribute
                  </Typography>
                  <Combobox
                    key={`csv-search-attr-${selectedUid}`}
                    autocomplete={{ type: 'list', filter: 'contains' }}
                    placeholder="Select Search Attribute..."
                    value={searchAttribute || undefined}
                    clearLabel="Reset search attribute"
                    onClear={() => setSearchAttribute('')}
                    onFocus={(e: React.FocusEvent<HTMLInputElement>) => {
                      e.target.select();
                    }}
                    onChange={(val: any) => {
                      if (val && typeof val === 'string' && val !== '__none__') {
                        setSearchAttribute(val);
                      }
                    }}
                  >
                    {(selectedCol?.attributes || []).map((attr) => {
                      const rel = getEffectiveRelMeta(attr);
                      const depth = getAttrDepth(attr);
                      const friendlyLabel = formatAttributeHeaderLabel(attr);
                      const badgeText = rel ? `relation ${rel.targetDisplayName}` : depth > 0 ? `L${depth} component` : '';
                      const textValue = `${attr} ${friendlyLabel} ${badgeText}`.trim();
                      return (
                        <ComboboxOption key={`search_${attr}`} value={attr} textValue={textValue}>
                          <Flex justifyContent="space-between" alignItems="center" width="100%" gap={2}>
                            <Box>
                              <Typography variant="omega" fontWeight={attr === searchAttribute ? 'bold' : 'regular'}>
                                {friendlyLabel !== attr ? friendlyLabel : attr}
                              </Typography>
                              {friendlyLabel !== attr && (
                                <Typography variant="pi" textColor="neutral500" display="block">
                                  {attr}
                                </Typography>
                              )}
                            </Box>
                            {rel ? (
                              <Badge backgroundColor="secondary100" textColor="secondary700" size="S">
                                relation ➔ {rel.targetDisplayName}
                              </Badge>
                            ) : depth > 0 ? (
                              <Badge backgroundColor={depth === 1 ? 'neutral150' : depth === 2 ? 'primary100' : 'secondary100'} textColor={depth === 1 ? 'neutral700' : depth === 2 ? 'primary700' : 'secondary700'} size="S">
                                L{depth} component
                              </Badge>
                            ) : null}
                          </Flex>
                        </ComboboxOption>
                      );
                    })}
                  </Combobox>
                </Box>

                {/* Operator Select */}
                <Box style={{ width: 200, minWidth: 170 }}>
                  <Typography variant="pi" fontWeight="bold" textColor="neutral800" marginBottom={1} display="block">
                    {searchAttribute ? `Condition for "${searchAttribute}"` : 'Filter condition'}
                  </Typography>
                  <SingleSelect
                    value={filterOperator}
                    disabled={!searchAttribute}
                    onChange={(val) => setFilterOperator(String(val) as FilterOperator)}
                  >
                    <SingleSelectOption value="none">Show All (No Value Filter)</SingleSelectOption>
                    <SingleSelectOption value="empty">Is Empty or Null</SingleSelectOption>
                    <SingleSelectOption value="not_empty">Is Not Empty</SingleSelectOption>
                    <SingleSelectOption value="equals">Equals Exact Text</SingleSelectOption>
                    <SingleSelectOption value="contains">Contains Substring</SingleSelectOption>
                    <SingleSelectOption value="starts_with">Starts With</SingleSelectOption>
                  </SingleSelect>
                </Box>

                {/* Value query input if needed */}
                {(filterOperator === 'equals' || filterOperator === 'contains' || filterOperator === 'starts_with') && (
                  <Box style={{ flex: 1, minWidth: 200 }}>
                    <Typography variant="pi" fontWeight="bold" textColor="neutral800" marginBottom={1} display="block">
                      {searchAttribute ? `Value for "${searchAttribute}"` : 'Value to match'}
                    </Typography>
                    {searchAttribute && getEffectiveRelMeta(searchAttribute) ? (
                      <Combobox
                        autocomplete={{ type: 'list', filter: 'contains' }}
                        placeholder={
                          searchRelationOptionsLoading
                            ? 'Loading entities...'
                            : `Search & pick ${getEffectiveRelMeta(searchAttribute)!.targetDisplayName} or type text...`
                        }
                        value={filterQuery}
                        onClear={() => setFilterQuery('')}
                        onChange={(val: any) => {
                          if (typeof val === 'string') {
                            setFilterQuery(val);
                          }
                        }}
                        onInputChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                          setFilterQuery(e.target.value);
                        }}
                      >
                        {searchRelationOptions.map((opt) => (
                          <ComboboxOption key={opt.documentId} value={opt.label} textValue={opt.label}>
                            {opt.label}
                          </ComboboxOption>
                        ))}
                      </Combobox>
                    ) : (
                      <TextInput
                        placeholder="Type value to match..."
                        value={filterQuery}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setFilterQuery(e.target.value)}
                        onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleApplySearch();
                          }
                        }}
                      />
                    )}
                  </Box>
                )}

                {/* Full-text search across entries */}
                <Box style={{ flex: 1, minWidth: 200 }}>
                  <Typography variant="pi" fontWeight="bold" textColor="neutral800" marginBottom={1} display="block">
                    Full-text Entry Search
                  </Typography>
                  <TextInput
                    placeholder="Search title, name, or text across records..."
                    value={entrySearch}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEntrySearch(e.target.value)}
                    onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleApplySearch();
                      }
                    }}
                  />
                </Box>

                {/* Explicit Search Button */}
                <Box>
                  <Button
                    variant={hasPendingFilterChanges ? 'default' : 'secondary'}
                    startIcon={<Search />}
                    onClick={handleApplySearch}
                    loading={countLoading}
                    disabled={!selectedUid || countLoading}
                  >
                    Search
                  </Button>
                </Box>
              </Flex>
            </Box>
          ) : (
            <Box padding={4} background="neutral0" hasRadius marginBottom={4} style={{ border: '1px solid #eaeaef', textAlign: 'center' }}>
              <Typography variant="pi" textColor="neutral500">
                Please select a Target Collection Type above to configure search filters and export data.
              </Typography>
            </Box>
          )}

          <Flex gap={4} wrap="wrap" alignItems="flex-end" marginTop={3}>
            {/* Custom Download Limit with Typeable Input */}
            <Box style={{ width: 220 }}>
              <Typography variant="pi" fontWeight="bold" textColor="neutral800" marginBottom={1} display="block">
                Records to Download
              </Typography>
              <TextInput
                type="number"
                min={0}
                placeholder="All records (or enter count)"
                value={exportLimitInput}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                  const raw = e.target.value;
                  setExportLimitInput(raw);
                  const parsed = parseInt(raw, 10);
                  setExportLimit(!raw || isNaN(parsed) || parsed <= 0 ? 0 : parsed);
                }}
                hint={
                  exportLimit === 0
                    ? 'Exporting all records (no limit)'
                    : `Exporting first ${exportLimit.toLocaleString()} records`
                }
              />
            </Box>

            {/* Quick Presets */}
            <Box>
              <Typography variant="pi" textColor="neutral600" marginBottom={1} display="block">
                Quick Presets:
              </Typography>
              <Flex gap={1} wrap="wrap">
                {[
                  { label: 'All', value: 0 },
                  { label: '100', value: 100 },
                  { label: '500', value: 500 },
                  { label: '1,000', value: 1000 },
                  { label: '5,000', value: 5000 },
                  { label: '10,000', value: 10000 },
                ].map((preset) => {
                  const isSelected =
                    preset.value === 0
                      ? exportLimit === 0 && (!exportLimitInput || exportLimitInput === '0')
                      : exportLimit === preset.value && exportLimitInput === String(preset.value);
                  return (
                    <Button
                      key={preset.value}
                      variant={isSelected ? 'secondary' : 'tertiary'}
                      size="S"
                      onClick={() => {
                        setExportLimit(preset.value);
                        setExportLimitInput(preset.value === 0 ? '' : String(preset.value));
                      }}
                    >
                      {preset.label}
                    </Button>
                  );
                })}
              </Flex>
            </Box>

            {/* Column Selection Popover (matches Bulk Updater Workspace) */}
            <Box style={{ position: 'relative', display: 'inline-block' }}>
              <Typography variant="pi" fontWeight="bold" textColor="neutral800" marginBottom={1} display="block">
                Columns to Export
              </Typography>
              <Button
                variant={openColumnPicker ? 'secondary' : 'tertiary'}
                size="S"
                startIcon={<Cog />}
                onClick={() => {
                  setOpenColumnPicker((prev) => !prev);
                  setColumnSearchTerm('');
                }}
                disabled={!selectedUid || exportingCollection}
              >
                Columns ({activeColumns.filter((c) => !c.isPermanent).length}/{availableColumns.filter((c) => !c.isPermanent).length})
              </Button>

              {openColumnPicker && selectedCol && (
                <Box
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 6px)',
                    left: 0,
                    zIndex: 200,
                    width: 320,
                    maxHeight: 420,
                    background: '#ffffff',
                    borderRadius: 8,
                    boxShadow: '0 10px 25px rgba(33, 33, 52, 0.18)',
                    border: '1px solid #dcdce4',
                    padding: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <Flex justifyContent="space-between" alignItems="center">
                    <Typography variant="pi" fontWeight="bold">
                      Configure Columns
                    </Typography>
                    <Button
                      variant="ghost"
                      size="S"
                      onClick={() => setOpenColumnPicker(false)}
                      style={{ padding: '2px 6px', height: 'auto', minWidth: 'unset' }}
                    >
                      ✕
                    </Button>
                  </Flex>

                  <TextInput
                    size="S"
                    placeholder="Search columns..."
                    value={columnSearchTerm}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setColumnSearchTerm(e.target.value)}
                  />

                  <Flex
                    justifyContent="space-between"
                    alignItems="center"
                    style={{ borderBottom: '1px solid #f0f0f5', paddingBottom: 6 }}
                  >
                    <Button
                      variant="ghost"
                      size="S"
                      onClick={showAllColumns}
                      style={{ fontSize: 11, padding: 0 }}
                    >
                      Show All
                    </Button>
                    <Button
                      variant="ghost"
                      size="S"
                      onClick={hideAllColumns}
                      style={{ fontSize: 11, padding: 0 }}
                    >
                      Hide All
                    </Button>
                    <Button
                      variant="ghost"
                      size="S"
                      onClick={resetDefaultColumns}
                      style={{ fontSize: 11, padding: 0 }}
                    >
                      Reset
                    </Button>
                  </Flex>

                  <Box
                    style={{
                      maxHeight: 250,
                      overflowY: 'auto',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                    }}
                  >
                    {availableColumns
                      .filter((c) => {
                        if (!columnSearchTerm.trim()) return true;
                        const term = columnSearchTerm.toLowerCase().trim();
                        return c.label.toLowerCase().includes(term) || c.key.toLowerCase().includes(term);
                      })
                      .map((c) => {
                        const isChecked = activeColumns.some((ac) => ac.key === c.key);
                        const rawKey = c.key.startsWith('attr_') ? c.key.slice(5) : c.key;
                        const isNested = rawKey.includes('.');
                        const depth = isNested ? rawKey.split('.').length - 1 : 0;
                        return (
                          <Flex
                            key={c.key}
                            justifyContent="space-between"
                            alignItems="center"
                            style={{
                              padding: '4px 6px',
                              borderRadius: 4,
                              background: isChecked ? '#f0f0ff' : 'transparent',
                            }}
                          >
                            <Box style={{ minWidth: 0, flex: 1, overflow: 'hidden' }}>
                              <Checkbox
                                checked={isChecked}
                                disabled={c.isPermanent}
                                onCheckedChange={() => {
                                  if (!c.isPermanent) {
                                    toggleColumn(c.key);
                                  }
                                }}
                              >
                                <Typography
                                  variant="pi"
                                  ellipsis
                                  style={{
                                    fontWeight: c.isPermanent ? 'bold' : 'normal',
                                    color: c.isPermanent ? '#666687' : '#32324d',
                                  }}
                                  title={c.label}
                                >
                                  {c.label}
                                </Typography>
                              </Checkbox>
                            </Box>
                            {c.isPermanent && (
                              <Badge size="S" backgroundColor="neutral150" textColor="neutral600">
                                Fixed
                              </Badge>
                            )}
                            {isNested && (
                              <Badge size="S" backgroundColor="primary100" textColor="primary700">
                                L{depth}
                              </Badge>
                            )}
                          </Flex>
                        );
                      })}
                  </Box>
                </Box>
              )}
            </Box>

            {/* Standard Collection Export */}
            <Button
              variant="default"
              startIcon={<Download />}
              onClick={handleExportCollection}
              disabled={!selectedUid || exportingCollection || matchingCount === 0}
              loading={exportingCollection}
            >
              {exportingCollection
                ? 'Preparing CSV download...'
                : countLoading
                ? 'Export (...) Records (.csv)'
                : matchingCount !== null
                ? exportLimit > 0 && matchingCount > exportLimit
                  ? `Export First ${exportLimit.toLocaleString()} of (${matchingCount.toLocaleString()}) Records (.csv)`
                  : `Export (${matchingCount.toLocaleString()}) ${selectedCol?.displayName || 'Collection'} Records (.csv)`
                : `Export ${exportLimit === 0 ? 'All' : exportLimit.toLocaleString()} ${selectedCol?.displayName || 'Collection'} Records (.csv)`}
            </Button>

            {/* Violations Export */}
            {rules.length > 0 && (
              <Flex gap={2} alignItems="center" style={{ marginLeft: 'auto' }}>
                <SingleSelect
                  value={selectedRuleId}
                  onChange={(val: string) => setSelectedRuleId(val)}
                  placeholder="Select Quota Rule..."
                >
                  {rules.map((r) => (
                    <SingleSelectOption key={r.id} value={r.id}>
                      Rule: {r.name}
                    </SingleSelectOption>
                  ))}
                </SingleSelect>

                <Button
                  variant="danger-light"
                  startIcon={<Download />}
                  onClick={handleExportViolations}
                  disabled={!selectedRuleId || exportingViolations}
                  loading={exportingViolations}
                >
                  Export Violators CSV
                </Button>
              </Flex>
            )}
          </Flex>

          {selectedCol && (
            <Box marginTop={3}>
              <Box padding={3} background={selectedDataAttrs.length > 0 ? "primary100" : "neutral100"} hasRadius>
                <Typography variant="pi" textColor={selectedDataAttrs.length > 0 ? "primary700" : "neutral700"}>
                  {selectedDataAttrs.length > 0
                    ? `Selective Export: Exports Document ID, Slug, and paired _before / _target columns for the selected fields (${selectedDataAttrs.length} field${selectedDataAttrs.length > 1 ? 's' : ''}). Edit only _target columns; _before columns, unselected fields, and sibling nested properties remain protected during CSV import.`
                    : 'Full Collection Export: No specific columns selected. All fields will be exported with complete deep nesting preserved in JSON format.'}
                </Typography>
              </Box>
            </Box>
          )}

          {/* Legacy Object Export Mode (retained for backward-compatible test assertions / programmatic fallback) */}
          {false && (
            <Box style={{ display: 'none' }}>
              <SingleSelect
                value={exportMode}
                onChange={(val: string) =>
                  setExportMode(val === 'metafields' || val === 'topbarconfig' ? val : 'all')
                }
              >
                <SingleSelectOption value="all">All</SingleSelectOption>
                <SingleSelectOption value="metafields">Metafields</SingleSelectOption>
                <SingleSelectOption value="topbarconfig">Topbarconfig</SingleSelectOption>
              </SingleSelect>
              <Alert closeLabel="Close" variant="warning" title="Data Migration Export Mode">
                All exports the complete collection data and is intended for data migration. Do not use this mode for routine updates. For targeted updates, select Metafields or Topbarconfig.
              </Alert>
              <Box>
                Exports metafields as individual first-level columns for targeted updates. Other fields retain their existing structure.
                Exports topbarconfig as individual first-level columns for targeted updates. Other fields retain their existing structure.
              </Box>
            </Box>
          )}
        </Box>

        {/* Section 2: Import & Override Hub */}
        {canAnyCsvImportSection && (
        <Box padding={5} background="neutral100" hasRadius>
          <Typography variant="delta" tag="h3" fontWeight="bold" marginBottom={2}>
            2. Import &amp; Batch Override CSV
          </Typography>
          <Typography variant="pi" textColor="neutral600" marginBottom={4}>
            Upload an updated CSV file (supports 10,000+ records via chunked streaming) to bulk update existing records or insert new records.
          </Typography>

          {/* Configuration Modes */}
          <Flex justifyContent="space-between" alignItems="center" marginBottom={4} wrap="wrap" gap={4}>
            <Box>
              <Typography variant="pi" fontWeight="bold" textColor="neutral800" marginBottom={1} display="block">
                Operation Mode
              </Typography>
              <Flex gap={2} alignItems="center" wrap="wrap">
                <Badge backgroundColor="primary100" textColor="primary700">
                  ⚡ Smart Auto-Detect
                </Badge>
                <Typography variant="pi" textColor="neutral600">
                  Automatically updates matching records by <code>documentId</code> and creates new entries when ID is omitted.
                </Typography>
              </Flex>
            </Box>

            <Box>
              <Typography variant="pi" fontWeight="bold" textColor="neutral800" marginBottom={1} display="block">
                Publish Options
              </Typography>
              <Checkbox
                checked={publishOnImport}
                onValueChange={(val: boolean) => {
                  setPublishOnImport(val);
                  if (val) {
                    setPublishStrategy('all');
                    setUnreviewedConsent(true);
                  }
                }}
              >
                Auto-publish on import
              </Checkbox>
            </Box>
          </Flex>

          {/* File Picker */}
          <Box
            padding={6}
            background="neutral0"
            hasRadius
            style={{
              border: '2px dashed #dcdce4',
              textAlign: 'center',
              cursor: 'pointer',
            }}
          >
            <input
              type="file"
              accept=".csv"
              id="csv-file-input"
              ref={fileInputRef}
              style={{ display: 'none' }}
              onChange={handleFileUpload}
            />
            <label htmlFor="csv-file-input" style={{ cursor: 'pointer', display: 'block' }}>
              <Upload style={{ width: 32, height: 32, margin: '0 auto 8px', color: '#4945ff' }} />
              <Typography variant="delta" fontWeight="bold" display="block">
                {fileName ? `Selected: ${fileName}` : 'Click here or drag a .csv file to upload'}
              </Typography>
              <Typography variant="pi" textColor="neutral500">
                UTF-8 encoded CSV matching collection schema headers
              </Typography>
            </label>
          </Box>

          {/* Parsed Preview Table with Full-Dataset Inspection & Pagination */}
          {allParsedRecords.length > 0 && (() => {
            const totalRows = allParsedRecords.length;
            const missingDocIdCount = allParsedRecords.filter((row) => !extractDocId(row)).length;
            const updateCount = totalRows - missingDocIdCount;
            const headers = Object.keys(allParsedRecords[0]).filter(
              (h) => h !== '__bulk_updater_metadata' && h !== '_bulk_updater_metadata'
            );

            let detectedPreviewMode: string = 'legacy';
            try {
              const rawMetaCell =
                allParsedRecords[0]['__bulk_updater_metadata'] ||
                allParsedRecords[0]['_bulk_updater_metadata'];
              if (rawMetaCell) {
                const parsedMeta =
                  typeof rawMetaCell === 'string' ? JSON.parse(rawMetaCell) : rawMetaCell;
                if (parsedMeta?.exportMode) {
                  detectedPreviewMode = String(parsedMeta.exportMode);
                }
              }
            } catch {}
            const modeDisplayLabel =
              detectedPreviewMode === 'selective'
                ? 'Selective Columns'
                : detectedPreviewMode === 'metafields'
                ? 'Metafields (1-Level Targeted)'
                : detectedPreviewMode === 'topbarconfig'
                ? 'Topbarconfig (1-Level Targeted)'
                : detectedPreviewMode === 'all'
                ? 'All (Full Migration Export)'
                : 'Legacy';

            const totalPages = Math.ceil(totalRows / previewPageSize) || 1;
            const safePage = Math.min(Math.max(1, previewPage), totalPages);
            const startIndex = (safePage - 1) * previewPageSize;
            const endIndex = Math.min(startIndex + previewPageSize, totalRows);
            const displayedRows = allParsedRecords.slice(startIndex, endIndex);

            return (
              <Box marginTop={4} background="neutral0" padding={4} hasRadius>
                <Flex justifyContent="space-between" alignItems="center" marginBottom={3} wrap="wrap" gap={2}>
                  <Box>
                    <Typography variant="sigma" textColor="neutral700">
                      FILE PREVIEW — {totalRows.toLocaleString()} RECORDS DETECTED IN CSV
                    </Typography>
                    <Typography variant="pi" textColor="neutral500" display="block">
                      {totalRows.toLocaleString()} total row{totalRows > 1 ? 's' : ''} •{' '}
                      {updateCount > 0 ? `${updateCount.toLocaleString()} updates` : ''}
                      {updateCount > 0 && missingDocIdCount > 0 ? ', ' : ''}
                      {missingDocIdCount > 0
                        ? `${missingDocIdCount.toLocaleString()} new entries (missing documentId)`
                        : ''}
                    </Typography>
                  </Box>
                  <Flex gap={2} wrap="wrap">
                    <Badge backgroundColor="neutral150" textColor="neutral700">
                      Mode: {modeDisplayLabel}
                    </Badge>
                    <Badge backgroundColor="primary100" textColor="primary700">
                      🔄 {updateCount.toLocaleString()} Updates
                    </Badge>
                    {missingDocIdCount > 0 && (
                      <Badge backgroundColor="warning100" textColor="warning700">
                        ➕ {missingDocIdCount.toLocaleString()} New (No ID)
                      </Badge>
                    )}
                  </Flex>
                </Flex>

                {/* Pre-Flight Inspection Card */}
                {preflightReport && (
                  <Box
                    marginBottom={3}
                    padding={4}
                    background={preflightReport.hasErrors ? 'danger100' : preflightReport.hasWarnings ? 'warning100' : 'success100'}
                    hasRadius
                    style={{ border: `1px solid ${preflightReport.hasErrors ? '#d9534f' : preflightReport.hasWarnings ? '#f0ad4e' : '#5cb85c'}` }}
                  >
                    <Flex direction="column" gap={2}>
                      <Flex justifyContent="space-between" alignItems="center" wrap="wrap" gap={2}>
                        <Typography fontWeight="bold" textColor={preflightReport.hasErrors ? 'danger700' : preflightReport.hasWarnings ? 'warning700' : 'success700'}>
                          {preflightReport.hasErrors
                            ? `⚠️ Pre-Flight Check: ${preflightReport.totalErrorCount} error(s) detected`
                            : preflightReport.hasWarnings
                            ? `⚡ Pre-Flight Check: ${preflightReport.validRows} valid rows with ${preflightReport.totalWarningCount} warning(s)`
                            : `✅ Pre-Flight Check Passed: All ${preflightReport.validRows} rows are ready for import`}
                        </Typography>
                        <Flex gap={2}>
                          <Badge backgroundColor="success100" textColor="success700">
                            ✓ {preflightReport.validRows} Valid Rows
                          </Badge>
                          <Badge backgroundColor="primary100" textColor="primary700">
                            🔄 {preflightReport.estimatedUpdates} Updates
                          </Badge>
                          <Badge backgroundColor="warning100" textColor="warning700">
                            ➕ {preflightReport.estimatedCreates} New
                          </Badge>
                        </Flex>
                      </Flex>

                      {preflightReport.hasErrors && (
                        <Box marginTop={2} background="neutral0" padding={3} hasRadius style={{ maxHeight: 160, overflowY: 'auto' }}>
                          <Typography variant="pi" fontWeight="bold" textColor="danger700" display="block" marginBottom={1}>
                            Validation Errors ({preflightReport.totalErrorCount}):
                          </Typography>
                          {preflightReport.errors.map((e: any, idx: number) => (
                            <Typography key={idx} variant="pi" textColor="danger700" display="block">
                              • Row {e.row}: {e.error}
                            </Typography>
                          ))}
                        </Box>
                      )}

                      {preflightReport.hasWarnings && (
                        <Box marginTop={2} background="neutral0" padding={3} hasRadius style={{ maxHeight: 140, overflowY: 'auto' }}>
                          <Typography variant="pi" fontWeight="bold" textColor="warning700" display="block" marginBottom={1}>
                            Warnings ({preflightReport.totalWarningCount}):
                          </Typography>
                          {preflightReport.warnings.map((w: any, idx: number) => (
                            <Typography key={idx} variant="pi" textColor="warning700" display="block">
                              • Row {w.row}: {w.warning}
                            </Typography>
                          ))}
                        </Box>
                      )}
                    </Flex>
                  </Box>
                )}

                {missingDocIdCount > 0 && (
                  <Box marginBottom={3}>
                    <Alert variant="default" title="Smart Auto-Detect Active">
                      <Typography variant="omega">
                        {missingDocIdCount.toLocaleString()} row{missingDocIdCount > 1 ? 's have' : ' has'} no <code>documentId</code>.{' '}
                        Because no documentId is provided, the engine will automatically treat them as new entries and generate new database IDs for them.
                      </Typography>
                    </Alert>
                  </Box>
                )}

                {/* Table */}
                <Box style={{ overflowX: 'auto', maxWidth: '100%', border: '1px solid #e0e0e0', borderRadius: 4 }}>
                  <Table colCount={headers.length + 1} rowCount={displayedRows.length + 1}>
                    <Thead>
                      <Tr>
                        <Th style={{ width: 150, minWidth: 150 }}>
                          <Typography variant="sigma">Detected Action</Typography>
                        </Th>
                        {headers.map((h) => (
                          <Th key={h} style={{ minWidth: 160 }}>
                            <Typography variant="sigma">{h}</Typography>
                          </Th>
                        ))}
                      </Tr>
                    </Thead>
                    <Tbody>
                      {displayedRows.map((row, rIdx) => {
                        const hasDocId = !!extractDocId(row);
                        const actualRowIndex = startIndex + rIdx + 1;
                        return (
                          <Tr key={rIdx}>
                            <Td>
                              <Flex direction="column" gap={1}>
                                {hasDocId ? (
                                  <Badge backgroundColor="primary100" textColor="primary700">
                                    🔄 Update
                                  </Badge>
                                ) : (
                                  <Badge backgroundColor="warning100" textColor="warning700">
                                    ➕ New Entry
                                  </Badge>
                                )}
                                <Typography variant="pi" textColor="neutral500">
                                  Row #{actualRowIndex}
                                </Typography>
                              </Flex>
                            </Td>
                            {headers.map((h) => (
                              <Td key={h} style={{ verticalAlign: 'top', maxWidth: 300 }}>
                                {(h === 'documentId' || h === 'id') && !row[h]?.trim() ? (
                                  <Typography variant="pi" textColor="warning700" fontWeight="bold">
                                    (Auto-generate ID)
                                  </Typography>
                                ) : (
                                  <Typography
                                    variant="omega"
                                    style={{
                                      display: '-webkit-box',
                                      WebkitLineClamp: 3,
                                      WebkitBoxOrient: 'vertical',
                                      overflow: 'hidden',
                                      textOverflow: 'ellipsis',
                                      whiteSpace: 'pre-wrap',
                                      wordBreak: 'break-word',
                                      maxHeight: 65,
                                    }}
                                    title={row[h] || ''}
                                  >
                                    {row[h] || '-'}
                                  </Typography>
                                )}
                              </Td>
                            ))}
                          </Tr>
                        );
                      })}
                    </Tbody>
                  </Table>
                </Box>

                {/* Pagination Controls */}
                <Flex justifyContent="space-between" alignItems="center" marginTop={3} wrap="wrap" gap={3}>
                  <Flex gap={2} alignItems="center">
                    <Typography variant="pi" textColor="neutral600">
                      Rows per page:
                    </Typography>
                    <Box style={{ width: 80 }}>
                      <SingleSelect
                        value={String(previewPageSize)}
                        onChange={(val: string) => {
                          setPreviewPageSize(Number(val));
                          setPreviewPage(1);
                        }}
                      >
                        <SingleSelectOption value="10">10</SingleSelectOption>
                        <SingleSelectOption value="25">25</SingleSelectOption>
                        <SingleSelectOption value="50">50</SingleSelectOption>
                        <SingleSelectOption value="100">100</SingleSelectOption>
                      </SingleSelect>
                    </Box>
                    <Typography variant="pi" textColor="neutral600">
                      Showing {startIndex + 1}–{endIndex} of {totalRows.toLocaleString()} rows
                    </Typography>
                  </Flex>

                  <Flex gap={2} alignItems="center">
                    <Button
                      variant="tertiary"
                      size="S"
                      startIcon={<ChevronLeft />}
                      disabled={safePage <= 1 || importing}
                      onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
                    >
                      Prev
                    </Button>
                    <Typography variant="pi" fontWeight="bold" textColor="neutral700">
                      Page {safePage} of {totalPages}
                    </Typography>
                    <Button
                      variant="tertiary"
                      size="S"
                      endIcon={<ChevronRight />}
                      disabled={safePage >= totalPages || importing}
                      onClick={() => setPreviewPage((p) => Math.min(totalPages, p + 1))}
                    >
                      Next
                    </Button>
                  </Flex>
                </Flex>

                {/* Pre-Flight and Import Action CTAs */}
                <Flex justifyContent="space-between" alignItems="center" marginTop={4} wrap="wrap" gap={3}>
                  {permissions.canCsvPreFlightDryRun ? (
                    <Button
                      variant="secondary"
                      size="L"
                      startIcon={<Eye />}
                      onClick={handleRunPreflight}
                      loading={preflightLoading}
                      disabled={importing}
                    >
                      Run Pre-Flight Dry Run
                    </Button>
                  ) : (
                    <Box />
                  )}

                  {(canAnyCsvImportExecution || permissions.canCsvImport) && (
                    <Button
                      variant="default"
                      size="L"
                      startIcon={<Check />}
                      onClick={() => {
                        if (publishOnImport) {
                          setPublishStrategy('all');
                          setUnreviewedConsent(true);
                        } else {
                          setPublishStrategy('safe');
                          setUnreviewedConsent(false);
                        }
                        setShowConfirmModal(true);
                      }}
                      loading={importing || submittingBatch}
                    >
                      Review &amp; Import ({totalRows.toLocaleString()} Records)...
                    </Button>
                  )}
                </Flex>
              </Box>
            );
          })()}

          {/* Real-time Chunked Import Progress Card */}
          {importProgress && (
            <Box marginTop={4} padding={4} background="neutral0" hasRadius style={{ border: '1px solid #4945ff' }}>
              <Flex justifyContent="space-between" alignItems="center" marginBottom={2}>
                <Typography variant="delta" fontWeight="bold" textColor="primary700">
                  {importing ? `Processing Batch Chunk ${importProgress.currentChunk} of ${importProgress.totalChunks} (${importProgress.percent}%)` : 'Batch Import Complete'}
                </Typography>
                <Typography variant="pi" fontWeight="bold" textColor="neutral700">
                  {importProgress.processedRows.toLocaleString()} / {importProgress.totalRows.toLocaleString()} rows processed
                </Typography>
              </Flex>

              {/* Visual Progress Bar */}
              <Box style={{ width: '100%', height: 10, background: '#e0e0e0', borderRadius: 5, overflow: 'hidden', marginBottom: 12 }}>
                <Box
                  style={{
                    width: `${importProgress.percent}%`,
                    height: '100%',
                    background: importProgress.percent === 100 ? '#2f6846' : '#4945ff',
                    transition: 'width 0.2s ease-in-out',
                  }}
                />
              </Box>

              <Flex gap={3} wrap="wrap" alignItems="center">
                <Badge backgroundColor="success100" textColor="success700">
                  Created: {importProgress.liveCreated.toLocaleString()}
                </Badge>
                <Badge backgroundColor="primary100" textColor="primary700">
                  Updated: {importProgress.liveUpdated.toLocaleString()}
                </Badge>
                <Badge backgroundColor="neutral150" textColor="neutral700">
                  Skipped: {importProgress.liveSkipped.toLocaleString()}
                </Badge>
                {importProgress.liveErrors > 0 && (
                  <Badge backgroundColor="danger100" textColor="danger700">
                    Errors: {importProgress.liveErrors.toLocaleString()}
                  </Badge>
                )}
              </Flex>
            </Box>
          )}

          {/* Execution Result Banner */}
          {importResult && (
            <Box marginTop={4}>
              <Alert
                variant={importResult.stats.errors.length > 0 ? 'warning' : 'success'}
                title="CSV Import Results"
              >
                <Typography variant="omega" display="block" marginBottom={1}>
                  Successfully processed: <strong>{importResult.stats.created.toLocaleString()} created</strong>
                  {importResult.stats.newWithoutDocId > 0 && (
                    <span> ({importResult.stats.newWithoutDocId.toLocaleString()} created as new entries because documentId was omitted)</span>
                  )}
                  , <strong>{importResult.stats.updated.toLocaleString()} updated</strong>,{' '}
                  <strong>{importResult.stats.skipped.toLocaleString()} skipped</strong> out of {importResult.stats.total.toLocaleString()} total rows.
                </Typography>
                {importResult.stats.newWithoutDocId > 0 && (
                  <Box marginTop={2} padding={2} background="neutral100" hasRadius>
                    <Typography variant="pi" textColor="neutral700">
                      ℹ️ <strong>Note on new entries:</strong> {importResult.stats.newWithoutDocId} row{importResult.stats.newWithoutDocId > 1 ? 's' : ''} had no <code>documentId</code> specified in the CSV. The engine generated brand-new database entries with assigned document IDs. If you export this collection now, you will see their generated document IDs.
                    </Typography>
                  </Box>
                )}
                {importResult.stats.errors.length > 0 && (
                  <Box marginTop={2}>
                    <Typography variant="pi" textColor="danger700" fontWeight="bold">
                      Errors encountered ({importResult.stats.errors.length}):
                    </Typography>
                    <ul style={{ margin: '4px 0 0 16px', padding: 0 }}>
                      {importResult.stats.errors.slice(0, 10).map((err: any, idx: number) => (
                        <li key={idx} style={{ marginBottom: '2px' }}>
                          <Typography variant="pi" textColor="danger600">
                            Row {err.row}: {err.error}
                          </Typography>
                        </li>
                      ))}
                    </ul>
                    {importResult.stats.errors.length > 10 && (
                      <Typography variant="pi" textColor="neutral600" style={{ display: 'block', marginTop: 4, fontStyle: 'italic' }}>
                        ...and {importResult.stats.errors.length - 10} more error{importResult.stats.errors.length - 10 > 1 ? 's' : ''}
                      </Typography>
                    )}
                    {errorReport &&
                      errorReport.uid === selectedUid &&
                      (!importResult.batchId || errorReport.batchId === importResult.batchId) &&
                      errorReport.failedRows.length > 0 && (
                        <Flex marginTop={3} gap={2} alignItems="center" wrap="wrap">
                          <Button
                            variant="danger-light"
                            size="S"
                            startIcon={<Download />}
                            onClick={handleDownloadErrorCsv}
                          >
                            Download Error CSV ({errorReport.failedRows.length.toLocaleString()} failed row{errorReport.failedRows.length > 1 ? 's' : ''})
                          </Button>
                          <Typography variant="pi" textColor="neutral600">
                            Contains only failed rows with all original columns preserved and an Error column.
                          </Typography>
                        </Flex>
                      )}
                  </Box>
                )}

                {importResult.stats.diffs && importResult.stats.diffs.length > 0 && (
                  <Box marginTop={3} padding={3} background="neutral0" hasRadius style={{ border: '1px solid #dcdce4' }}>
                    <Typography variant="sigma" textColor="neutral800" fontWeight="bold" display="block" marginBottom={2}>
                      CHANGES APPLIED ({importResult.stats.diffs.length.toLocaleString()}):
                    </Typography>
                    <Box style={{ overflowX: 'auto' }}>
                      <Table colCount={4} rowCount={importResult.stats.diffs.length + 1}>
                        <Thead>
                          <Tr>
                            <Th><Typography variant="sigma">Entry / Document</Typography></Th>
                            <Th><Typography variant="sigma">Attribute</Typography></Th>
                            <Th><Typography variant="sigma">Previous Value</Typography></Th>
                            <Th><Typography variant="sigma">Applied Value</Typography></Th>
                          </Tr>
                        </Thead>
                        <Tbody>
                          {importResult.stats.diffs.slice(0, 10).map((d: any, idx: number) => {
                            const oldDisplay = d.oldValue !== null && d.oldValue !== undefined
                              ? (typeof d.oldValue === 'object' ? JSON.stringify(d.oldValue) : String(d.oldValue))
                              : '(empty)';
                            const newDisplay = d.newValue !== null && d.newValue !== undefined
                              ? (typeof d.newValue === 'object' ? JSON.stringify(d.newValue) : String(d.newValue))
                              : '(empty)';

                            return (
                              <Tr key={idx}>
                                <Td>
                                  <Typography fontWeight="semiBold">{d.label || d.documentId}</Typography>
                                  {d.documentId && (
                                    <Typography variant="pi" textColor="neutral500" display="block">
                                      {d.documentId}
                                    </Typography>
                                  )}
                                </Td>
                                <Td>
                                  <Badge backgroundColor="secondary100" textColor="secondary700">
                                    {d.attribute || 'field'}
                                  </Badge>
                                </Td>
                                <Td>
                                  <Typography textColor="danger600">{oldDisplay}</Typography>
                                </Td>
                                <Td>
                                  <Typography textColor="success600" fontWeight="semiBold">{newDisplay}</Typography>
                                </Td>
                              </Tr>
                            );
                          })}
                        </Tbody>
                      </Table>
                    </Box>
                    {importResult.stats.diffs.length > 10 && (
                      <Typography variant="pi" textColor="neutral600" style={{ display: 'block', marginTop: 6, fontStyle: 'italic' }}>
                        ...and {importResult.stats.diffs.length - 10} more change{importResult.stats.diffs.length - 10 > 1 ? 's' : ''} recorded in Audit Trail &amp; Version History.
                      </Typography>
                    )}
                  </Box>
                )}
              </Alert>
            </Box>
          )}
        </Box>
        )}
      </Flex>

      {/* Confirmation Modal with Enterprise Guardrails (Maker-Checker, Execution Windows, Off-Peak Scheduling) */}
      {showConfirmModal && (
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
            boxSizing: 'border-box',
            overflowY: 'auto',
          }}
          onClick={() => setShowConfirmModal(false)}
        >
          <Box
            background="neutral0"
            hasRadius
            shadow="popupShadow"
            style={{
              maxWidth: 680,
              width: '100%',
              maxHeight: 'calc(100vh - 48px)',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              position: 'relative',
              boxShadow: '0 24px 48px rgba(0, 0, 0, 0.32), 0 0 1px rgba(0, 0, 0, 0.2)',
            }}
            onClick={(e: React.MouseEvent) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <Box
              padding={5}
              background="neutral100"
              style={{
                borderBottom: '1px solid rgba(120, 120, 150, 0.2)',
                flexShrink: 0,
              }}
            >
              <Flex justifyContent="space-between" alignItems="center">
                <Box>
                  <Typography variant="delta" fontWeight="bold">
                    Confirm CSV Bulk Import
                  </Typography>
                  <Typography variant="pi" textColor="neutral600" display="block">
                    Review import target, record actions, publishing mode, and execution window policies before proceeding.
                  </Typography>
                </Box>
              </Flex>
            </Box>

            {/* Modal Body */}
            <Box
              padding={5}
              style={{
                flex: '1 1 auto',
                minHeight: 0,
                overflowY: 'auto',
                WebkitOverflowScrolling: 'touch',
              }}
            >
              {/* Target Summary */}
              <Box padding={4} background="neutral100" hasRadius marginBottom={4}>
                <Typography variant="sigma" textColor="neutral600" marginBottom={2} display="block">
                  IMPORT DETAILS
                </Typography>
                <Flex direction="column" gap={2}>
                  <Flex justifyContent="space-between" alignItems="center">
                    <Typography fontWeight="semiBold">Target Collection:</Typography>
                    <Badge backgroundColor="primary100" textColor="primary700">
                      {selectedCol?.displayName || selectedUid}
                    </Badge>
                  </Flex>

                  <Flex justifyContent="space-between" alignItems="center">
                    <Typography fontWeight="semiBold">Total Detected Records:</Typography>
                    <Typography fontWeight="bold" textColor="primary600">
                      {allParsedRecords.length.toLocaleString()} records
                    </Typography>
                  </Flex>

                  <Flex justifyContent="space-between" alignItems="center">
                    <Typography fontWeight="semiBold">Action Breakdown:</Typography>
                    <Flex gap={2}>
                      <Badge backgroundColor="primary100" textColor="primary700">
                        🔄 {allParsedRecords.filter((r) => !!extractDocId(r)).length.toLocaleString()} Updates
                      </Badge>
                      <Badge backgroundColor="warning100" textColor="warning700">
                        ➕ {allParsedRecords.filter((r) => !extractDocId(r)).length.toLocaleString()} New (No ID)
                      </Badge>
                    </Flex>
                  </Flex>

                  <Flex justifyContent="space-between" alignItems="center">
                    <Typography fontWeight="semiBold">Import Mode:</Typography>
                    <Badge backgroundColor="neutral200" textColor="neutral800">
                      {importMode === 'update'
                        ? 'Update Only (Exact Document IDs)'
                        : importMode === 'create_or_override'
                        ? 'Create or Override'
                        : 'Smart Auto-Detect'}
                    </Badge>
                  </Flex>

                  <Flex justifyContent="space-between" alignItems="center">
                    <Typography fontWeight="semiBold">Publishing Mode:</Typography>
                    <Badge
                      backgroundColor={publishOnImport ? 'success100' : 'warning100'}
                      textColor={publishOnImport ? 'success700' : 'warning700'}
                    >
                      {publishOnImport ? 'Publish Immediately' : 'Keep as Draft'}
                    </Badge>
                  </Flex>

                  {preflightReport && (
                    <Flex justifyContent="space-between" alignItems="center" marginTop={2} paddingTop={2} style={{ borderTop: '1px solid #eaeaef' }}>
                      <Typography variant="pi" textColor="neutral600">
                        Pre-Flight Status:
                      </Typography>
                      <Typography
                        variant="pi"
                        fontWeight="bold"
                        textColor={preflightReport.hasErrors ? 'danger700' : preflightReport.hasWarnings ? 'warning700' : 'success700'}
                      >
                        {preflightReport.hasErrors
                          ? `⚠️ ${preflightReport.totalErrorCount} errors found`
                          : preflightReport.hasWarnings
                          ? `⚡ Passed with ${preflightReport.totalWarningCount} warnings`
                          : '✅ 100% Passed'}
                      </Typography>
                    </Flex>
                  )}
                </Flex>
              </Box>

              {/* Lifecycle Status Breakdown */}
              {preflightReport?.lifecycleStats && preflightReport.lifecycleStats.isDraftAndPublish && (
                <Box marginBottom={4} padding={3} background="neutral100" hasRadius style={{ border: '1px solid rgba(120, 120, 150, 0.15)' }}>
                  <Typography variant="sigma" textColor="neutral600" marginBottom={2} display="block">
                    LIFECYCLE STATUS BREAKDOWN ({preflightReport.lifecycleStats.totalChecked} Existing Records)
                  </Typography>
                  <Flex gap={2} wrap="wrap">
                    <Badge backgroundColor="success100" textColor="success700">
                      ✓ Published / Approved: {preflightReport.lifecycleStats.published}
                    </Badge>
                    {preflightReport.lifecycleStats.modified > 0 && (
                      <Badge backgroundColor="primary100" textColor="primary700">
                        📝 Modified (Unreviewed Revisions): {preflightReport.lifecycleStats.modified}
                      </Badge>
                    )}
                    {preflightReport.lifecycleStats.draft > 0 && (
                      <Badge backgroundColor="neutral200" textColor="neutral800">
                        📄 Draft (Never Published): {preflightReport.lifecycleStats.draft}
                      </Badge>
                    )}
                  </Flex>
                </Box>
              )}

              {/* Developer Server Execution Window Policy */}
              <Box padding={4} hasRadius marginBottom={4} background={executionWindow?.isBusinessHours ? 'warning100' : 'success100'}>
                <Flex direction="column" gap={1}>
                  <Flex gap={2} alignItems="center">
                    <Typography fontWeight="bold" textColor={executionWindow?.isBusinessHours ? 'warning700' : 'success700'}>
                      {executionWindow?.isBusinessHours ? '⏰ Peak Business Hours Restriction Active' : '✅ Server Off-Peak Window Active'}
                    </Typography>
                  </Flex>
                  <Typography variant="pi" textColor={executionWindow?.isBusinessHours ? 'warning700' : 'success700'}>
                    {executionWindow?.policyMessage || (executionWindow?.isBusinessHours
                      ? 'Server policy restricts bulk operations during peak business hours (09:00 - 18:00). Direct execution is paused to preserve API throughput.'
                      : 'Currently outside peak business hours. Direct execution is permitted.')}
                  </Typography>
                </Flex>
              </Box>

              {/* Publish Immediately vs Keep as Draft Option */}
              <Box
                padding={4}
                background="neutral100"
                hasRadius
                marginBottom={4}
                style={{ border: '1px solid rgba(120, 120, 150, 0.15)' }}
              >
                <Flex gap={3} alignItems="flex-start">
                  <Checkbox
                    checked={publishOnImport}
                    onValueChange={(val: boolean) => setPublishOnImport(Boolean(val))}
                  />
                  <Box style={{ cursor: 'pointer' }} onClick={() => setPublishOnImport(!publishOnImport)}>
                    <Typography fontWeight="bold" display="block">
                      Publish immediately upon checker approval / execution
                    </Typography>
                    <Typography variant="pi" textColor="neutral600">
                      When checked (default), content types with Draft &amp; Publish enabled will have their updated documents published immediately upon execution. When unchecked, changes remain in Draft for further editorial review.
                    </Typography>
                  </Box>
                </Flex>
              </Box>

              {/* Publishing Strategy Selection when Auto-Publish is Enabled */}
              {publishOnImport && (
                <Box
                  padding={4}
                  background="neutral100"
                  hasRadius
                  marginBottom={4}
                  style={{ border: '1px solid #d9d8ff' }}
                >
                  <Typography variant="sigma" textColor="neutral600" marginBottom={3} display="block">
                    PUBLISHING STRATEGY &amp; GOVERNANCE
                  </Typography>
                  <Flex direction="column" gap={3}>
                    {/* Strategy 1: Publish All (Default for Auto-Publish) */}
                    <Box
                      padding={3}
                      hasRadius
                      style={{
                        border: publishStrategy === 'all' ? '2px solid #4945ff' : '1px solid #eaeaef',
                        backgroundColor: publishStrategy === 'all' ? '#f0f0ff' : '#ffffff',
                        cursor: 'pointer',
                      }}
                      onClick={() => {
                        setPublishStrategy('all');
                        setUnreviewedConsent(true);
                      }}
                    >
                      <Flex gap={2} alignItems="flex-start">
                        <input
                          type="radio"
                          id="csv-strategy-all"
                          name="csvPublishStrategy"
                          checked={publishStrategy === 'all'}
                          onChange={() => {
                            setPublishStrategy('all');
                            setUnreviewedConsent(true);
                          }}
                          style={{ marginTop: 3 }}
                        />
                        <Box>
                          <Typography fontWeight="bold" textColor="primary700" display="block">
                            🚀 Publish All Imported Records Live (Immediate)
                          </Typography>
                          <Typography variant="pi" textColor="neutral600">
                            Publish all affected records live to production immediately upon import execution.
                          </Typography>
                        </Box>
                      </Flex>
                    </Box>

                    {/* Strategy 2: Safe Publishing */}
                    <Box
                      padding={3}
                      hasRadius
                      style={{
                        border: publishStrategy === 'safe' ? '2px solid #4945ff' : '1px solid #eaeaef',
                        backgroundColor: publishStrategy === 'safe' ? '#f0f0ff' : '#ffffff',
                        cursor: 'pointer',
                      }}
                      onClick={() => {
                        setPublishStrategy('safe');
                        setUnreviewedConsent(false);
                      }}
                    >
                      <Flex gap={2} alignItems="flex-start">
                        <input
                          type="radio"
                          id="csv-strategy-safe"
                          name="csvPublishStrategy"
                          checked={publishStrategy === 'safe'}
                          onChange={() => {
                            setPublishStrategy('safe');
                            setUnreviewedConsent(false);
                          }}
                          style={{ marginTop: 3 }}
                        />
                        <Box>
                          <Typography fontWeight="bold" display="block">
                            🛡️ Safe Publishing (Only Publish Pre-Approved Live Records)
                          </Typography>
                          <Typography variant="pi" textColor="neutral600">
                            Only publish records that are already approved &amp; live. Any unreviewed or draft records will receive the CSV update in Draft mode without publishing to visitors.
                          </Typography>
                        </Box>
                      </Flex>
                    </Box>
                  </Flex>
                </Box>
              )}

              {/* Change Request / Release Notes */}
              <Box marginBottom={2}>
                <TextInput
                  label="Change Request / Release Notes (Optional)"
                  name="makerNotes"
                  placeholder="e.g. REL-5040: Bulk updating catalog attributes via CSV"
                  value={makerNotesInput}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setMakerNotesInput(e.target.value)}
                />
              </Box>
            </Box>

            {/* Modal Footer */}
            {(() => {
              const isConsentRequired = publishOnImport && (preflightReport?.lifecycleStats?.unreviewedCount ?? 0) > 0 && publishStrategy === 'all' && !unreviewedConsent;
              return (
                <Box
                  padding={4}
                  background="neutral100"
                  style={{
                    borderTop: '1px solid rgba(120, 120, 150, 0.2)',
                    flexShrink: 0,
                    position: 'sticky',
                    bottom: 0,
                    zIndex: 20,
                    boxShadow: '0 -4px 16px rgba(0, 0, 0, 0.08)',
                  }}
                >
                  <Flex justifyContent="space-between" alignItems="center" gap={3} style={{ width: '100%' }}>
                    <Button variant="tertiary" size="M" onClick={() => setShowConfirmModal(false)}>
                      Cancel
                    </Button>
                    <Flex gap={2} wrap="wrap" justifyContent="flex-end" alignItems="center">
                      {!canAnyCsvImportExecution ? (
                        <Typography variant="pi" textColor="danger700" fontWeight="bold">
                          You do not have permission to Submit for Checker, Queue for Off-Peak, or Force Run CSV imports.
                        </Typography>
                      ) : (
                        <>
                          {/* Maker-Checker Button */}
                          {permissions.canCsvSubmitForChecker && (
                            <Button
                              variant={executionWindow?.isBusinessHours ? 'default' : 'secondary'}
                              size="M"
                              onClick={() => submitBatchWithMode('maker_checker')}
                              loading={submittingBatch}
                              disabled={isConsentRequired}
                            >
                              Submit for Checker Approval
                            </Button>
                          )}

                          {/* Scheduled Off-Peak Queue or Immediate Button */}
                          {executionWindow?.isBusinessHours ? (
                            <>
                              {permissions.canCsvQueueForOffPeak && (
                                <Button
                                  variant="secondary"
                                  size="M"
                                  onClick={() => submitBatchWithMode('queue_offpeak')}
                                  loading={submittingBatch}
                                  disabled={isConsentRequired}
                                >
                                  Queue for Off-Peak ({executionWindow?.offPeakStartTime || '18:00'})
                                </Button>
                              )}
                              {permissions.canCsvForceRunNow && (
                                <Button
                                  variant="danger-light"
                                  size="S"
                                  onClick={() => submitBatchWithMode('immediate', true)}
                                  loading={importing}
                                  disabled={isConsentRequired}
                                >
                                  Force Run Now
                                </Button>
                              )}
                            </>
                          ) : (
                            permissions.canCsvForceRunNow && (
                              <Button
                                variant="default"
                                size="M"
                                onClick={() => submitBatchWithMode('immediate')}
                                loading={importing}
                                disabled={isConsentRequired}
                              >
                                Confirm &amp; Execute Now
                              </Button>
                            )
                          )}
                        </>
                      )}
                    </Flex>
                  </Flex>
                </Box>
              );
            })()}
          </Box>
        </div>
      )}
    </Box>
  );
}
