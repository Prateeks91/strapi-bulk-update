export interface AttributeMetaRich {
  depth: number;
  type: string;
  component?: string;
  isRelation?: boolean;
  customField?: string;
  options?: {
    scope?: string;
    disabledBehavior?: string;
    quotas?: Record<string, number>;
    items?: Array<{ value: string; label: string; maxAllowed?: number | null }>;
  };
  enumOptions?: string[];
  multiple?: boolean;
  repeatable?: boolean;
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
  regex?: string;
  required?: boolean;
  target?: string;
  relationType?: string;
  rootType?: string;
  rootRepeatable?: boolean;
}

export interface OccurrenceSegmentRef {
  key: string;
  index?: number;
  componentId?: number | string;
  componentUid?: string;
}

export interface EnumeratedClientOccurrence {
  occurrenceKey: string;
  displayPath: string;
  segments: OccurrenceSegmentRef[];
  value: any;
  componentUid?: string;
  componentName?: string;
  componentId?: number | string;
  index: number;
  isMissingIntermediate: boolean;
}

export interface GridOccurrenceEdit {
  occurrenceKey: string;
  displayPath: string;
  segments: OccurrenceSegmentRef[];
  originalValue: any;
  value: any;
  fieldType: string;
  validationError?: string | null;
  touchedAt: number;
}

export interface GridRecordEdits {
  uid: string;
  documentId: string;
  locale?: string;
  status?: string;
  publishedAt?: string | null;
  recordLabel: string;
  occurrences: Record<string, GridOccurrenceEdit>;
}

export type GridEditsState = Record<string, GridRecordEdits>;

export interface RelationOptionItem {
  documentId: string;
  label: string;
}

export interface MediaOptionItem {
  id: number;
  documentId?: string;
  name: string;
  url?: string;
  mime?: string;
}

export interface ValidationRuleMeta {
  id: string;
  name: string;
  enabled: boolean;
  collectionUid?: string;
  targetField?: string;
  quotas?: Record<string, number>;
  includeRichTextHtml?: boolean;
  richTextFields?: string[];
}

export function formatComponentNameFriendly(compUid?: string): string {
  if (!compUid) return 'Component';
  const name = compUid.includes('.') ? compUid.split('.')[1] : compUid;
  return name
    .split(/[-_]/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function parseAttrPathClient(path: string): {
  cleanPath: string;
  rootKey: string;
  subPath: string;
  targetComponentUid?: string;
  targetIndex?: number;
} {
  if (!path) return { cleanPath: '', rootKey: '', subPath: '' };
  const bracketMatch = path.match(/^([^.[]+)\[([^\]]+)\](?:\.(.+))?$/);
  if (bracketMatch) {
    const rootKey = bracketMatch[1];
    const selector = bracketMatch[2].trim();
    const subPath = bracketMatch[3] || '';
    const cleanPath = subPath ? `${rootKey}.${subPath}` : rootKey;
    if (/^\d+$/.test(selector)) {
      return { cleanPath, rootKey, subPath, targetIndex: parseInt(selector, 10) };
    }
    return { cleanPath, rootKey, subPath, targetComponentUid: selector };
  }

  const parts = path.split('.');
  return {
    cleanPath: path,
    rootKey: parts[0] || '',
    subPath: parts.slice(1).join('.'),
  };
}

export function buildOccurrenceKey(segments: OccurrenceSegmentRef[]): string {
  if (!segments || segments.length === 0) return '__scalar__';
  return segments
    .map((seg) => {
      if (seg.index !== undefined) {
        return seg.componentId !== undefined && seg.componentId !== null
          ? `${seg.key}[${seg.index}#${seg.componentId}]`
          : `${seg.key}[${seg.index}]`;
      }
      return seg.key;
    })
    .join('.');
}

export function buildReadablePath(segments: OccurrenceSegmentRef[]): string {
  if (!segments || segments.length === 0) return '';
  return segments
    .map((seg) => {
      if (seg.index !== undefined) {
        const label = seg.componentUid ? ` ${formatComponentNameFriendly(seg.componentUid)}` : '';
        return `${seg.key}[#${seg.index}${label}]`;
      }
      return seg.key;
    })
    .join('.');
}

function getDirectProp(obj: any, key: string): any {
  if (!obj || typeof obj !== 'object') return undefined;
  if (obj[key] !== undefined) return obj[key];
  const camel = key.replace(/_([a-z0-9])/g, (_, l) => l.toUpperCase());
  if (obj[camel] !== undefined) return obj[camel];
  const snake = key.replace(/([A-Z])/g, '_$1').toLowerCase();
  if (obj[snake] !== undefined) return obj[snake];
  return undefined;
}

function resolveTailExistsOrValue(obj: any, parts: string[]): any {
  let cur = obj;
  for (const p of parts) {
    if (cur === null || cur === undefined) return undefined;
    if (Array.isArray(cur)) {
      for (const item of cur) {
        const found = resolveTailExistsOrValue(item, parts.slice(parts.indexOf(p)));
        if (found !== undefined) return found;
      }
      return undefined;
    }
    cur = getDirectProp(cur, p);
  }
  return cur;
}

/**
 * Recursively enumerates all editable occurrences for `attrPath` inside `entry`,
 * spanning scalar fields, single components (even when intermediate is null),
 * repeatable components, dynamic zones, and deep nested component chains.
 */
export function enumerateClientOccurrences(
  entry: any,
  attrPath: string,
  availableAttributes?: string[],
  attrMeta?: AttributeMetaRich
): EnumeratedClientOccurrence[] {
  if (!entry || !attrPath) return [];
  const parsed = parseAttrPathClient(attrPath);
  const parts = parsed.cleanPath.split('.').filter(Boolean);
  if (parts.length === 0) return [];

  if (parts.length === 1 && !parsed.targetComponentUid && parsed.targetIndex === undefined) {
    const val = getDirectProp(entry, parts[0]);
    return [
      {
        occurrenceKey: '__scalar__',
        displayPath: parts[0],
        segments: [{ key: parts[0] }],
        value: val !== undefined ? val : null,
        index: 0,
        isMissingIntermediate: false,
      },
    ];
  }

  const results: EnumeratedClientOccurrence[] = [];

  function walk(
    currentVal: any,
    remainingParts: string[],
    segments: OccurrenceSegmentRef[],
    missingIntermediate: boolean,
    firstArrayIndex: number | undefined,
    resolvedCompUid: string | undefined,
    resolvedCompId: number | string | undefined,
    isRootLevel: boolean
  ) {
    if (remainingParts.length === 0) return;

    const [head, ...tail] = remainingParts;

    // Leaf attribute
    if (tail.length === 0) {
      const val = currentVal && typeof currentVal === 'object' ? getDirectProp(currentVal, head) : undefined;
      const nextSegs = [...segments, { key: head }];
      results.push({
        occurrenceKey: buildOccurrenceKey(nextSegs),
        displayPath: buildReadablePath(nextSegs),
        segments: nextSegs,
        value: val !== undefined ? val : null,
        componentUid: resolvedCompUid,
        componentName: resolvedCompUid ? formatComponentNameFriendly(resolvedCompUid) : undefined,
        componentId: resolvedCompId,
        index: firstArrayIndex ?? 0,
        isMissingIntermediate: missingIntermediate,
      });
      return;
    }

    const nextVal = currentVal && typeof currentVal === 'object' ? getDirectProp(currentVal, head) : undefined;

    const isExpectingRootArray =
      isRootLevel && (attrMeta?.rootType === 'dynamiczone' || attrMeta?.rootRepeatable);

    if (Array.isArray(nextVal)) {
      const subPath = tail.join('.');
      nextVal.forEach((item: any, idx: number) => {
        if (!item || typeof item !== 'object') return;
        if (isRootLevel && parsed.targetIndex !== undefined && idx !== parsed.targetIndex) return;
        if (isRootLevel && parsed.targetComponentUid && item.__component !== parsed.targetComponentUid) return;

        // If inside a dynamic zone (items carry __component), check block applicability
        if (item.__component && isRootLevel) {
          const scopedAttr = `${head}[${item.__component}].${subPath}`;
          const supportedBySchema = Array.isArray(availableAttributes) && availableAttributes.includes(scopedAttr);
          const presentInData = resolveTailExistsOrValue(item, tail) !== undefined;
          if (!supportedBySchema && !presentInData) {
            return;
          }
        }

        const seg: OccurrenceSegmentRef = {
          key: head,
          index: idx,
          componentId: item.id,
          componentUid: item.__component || (isRootLevel ? attrMeta?.component : undefined),
        };

        walk(
          item,
          tail,
          [...segments, seg],
          missingIntermediate,
          firstArrayIndex ?? idx,
          item.__component || resolvedCompUid,
          resolvedCompId ?? item.id,
          false
        );
      });
      return;
    }

    // If root array (DZ / repeatable) is currently empty/null, there are no item instances to edit
    if (isExpectingRootArray) {
      return;
    }

    // Single component or null intermediate object: continue descending so user can initialize it
    const isMissing = !nextVal || typeof nextVal !== 'object';
    const seg: OccurrenceSegmentRef = {
      key: head,
      componentId: !isMissing ? nextVal.id : undefined,
      componentUid: !isMissing && nextVal.__component ? nextVal.__component : undefined,
    };

    walk(
      isMissing ? undefined : nextVal,
      tail,
      [...segments, seg],
      missingIntermediate || isMissing,
      firstArrayIndex,
      resolvedCompUid,
      resolvedCompId,
      false
    );
  }

  walk(entry, parts, [], false, undefined, undefined, undefined, true);
  return results;
}

export function normalizeDisplayCompareValue(v: any): any {
  if (v === undefined || v === null) return null;
  if (typeof v === 'object' && v.isRelation) return v;
  return v;
}

export function areClientValuesEqual(a: any, b: any): boolean {
  const na = normalizeDisplayCompareValue(a);
  const nb = normalizeDisplayCompareValue(b);
  if (na === nb) return true;
  if (na === null || nb === null) return na === nb;
  if (typeof na === 'object' || typeof nb === 'object') {
    try {
      return JSON.stringify(na) === JSON.stringify(nb);
    } catch {
      return false;
    }
  }
  return String(na) === String(nb);
}

/**
 * Shared registry / lookup cache for relation labels across sessions.
 * Maps entity documentId or id to resolved display label.
 */
const relationLabelRegistry = new Map<string, string>();

export function registerRelationLabel(key: string | number, label: string): void {
  if (key !== undefined && key !== null && label && typeof label === 'string' && label.trim()) {
    relationLabelRegistry.set(String(key).trim(), label.trim());
  }
}

export function registerRelationOptions(
  options?: Array<{ documentId?: string; id?: any; label?: string }>
): void {
  if (Array.isArray(options)) {
    for (const opt of options) {
      if (opt && opt.label) {
        if (opt.documentId) registerRelationLabel(opt.documentId, opt.label);
        if (opt.id !== undefined && opt.id !== null) registerRelationLabel(opt.id, opt.label);
      }
    }
  }
}

export function getCachedRelationLabel(key?: any): string | undefined {
  if (key === undefined || key === null) return undefined;
  return relationLabelRegistry.get(String(key).trim());
}

/**
 * Resolves a human-readable display label for an entity or relation record.
 * Supports standard fields (name, title, authorName, label, heading, etc.),
 * compound names, custom non-system string attributes, registry lookups, and graceful fallbacks.
 */
export function resolveEntityLabel(
  item: any,
  options?: Array<{ documentId?: string; id?: any; label?: string }>
): string {
  if (item === undefined || item === null) return '';
  if (typeof item !== 'object') {
    const s = String(item).trim();
    if (options && Array.isArray(options)) {
      const match = options.find((o) => o.documentId === s || String(o.id) === s);
      if (match?.label) return match.label.trim();
    }
    const cached = getCachedRelationLabel(s);
    if (cached) return cached;
    return s;
  }
  if (item.label && typeof item.label === 'string' && item.label.trim()) {
    return item.label.trim();
  }
  const candidateFields = [
    'name',
    'title',
    'authorName',
    'label',
    'heading',
    'subject',
    'fullName',
    'username',
    'email',
    'slug',
  ];
  for (const field of candidateFields) {
    if (item[field] !== undefined && item[field] !== null && String(item[field]).trim() !== '') {
      const resolved = String(item[field]).trim();
      if (item.documentId) registerRelationLabel(item.documentId, resolved);
      if (item.id !== undefined && item.id !== null) registerRelationLabel(item.id, resolved);
      return resolved;
    }
  }
  if (item.firstname || item.lastname) {
    const fn = [item.firstname, item.lastname].filter(Boolean).join(' ').trim();
    if (fn) {
      if (item.documentId) registerRelationLabel(item.documentId, fn);
      if (item.id !== undefined && item.id !== null) registerRelationLabel(item.id, fn);
      return fn;
    }
  }
  const systemKeys = new Set([
    'id',
    'documentId',
    'createdAt',
    'updatedAt',
    'publishedAt',
    'locale',
    'createdBy',
    'updatedBy',
    '__component',
    'isRelation',
    'relationType',
    'targetUid',
    'targetDisplayName',
    'isMulti',
    'mode',
    'documentIds',
  ]);
  for (const [k, v] of Object.entries(item)) {
    if (!systemKeys.has(k) && typeof v === 'string' && v.trim() !== '') {
      const resolved = v.trim();
      if (item.documentId) registerRelationLabel(item.documentId, resolved);
      if (item.id !== undefined && item.id !== null) registerRelationLabel(item.id, resolved);
      return resolved;
    }
  }

  // Check if this entity's documentId or id has a known label in options or relationLabelRegistry
  if (item.documentId) {
    if (options && Array.isArray(options)) {
      const match = options.find((o) => o.documentId === item.documentId);
      if (match?.label) return match.label.trim();
    }
    const cached = getCachedRelationLabel(item.documentId);
    if (cached) return cached;
  }
  if (item.id !== undefined && item.id !== null) {
    if (options && Array.isArray(options)) {
      const match = options.find((o) => String(o.id) === String(item.id));
      if (match?.label) return match.label.trim();
    }
    const cached = getCachedRelationLabel(item.id);
    if (cached) return cached;
  }

  return item.documentId || (item.id !== undefined && item.id !== null ? `Entry #${item.id}` : JSON.stringify(item));
}

export function extractRelationEditCommand(rawVal: any, currentDisplayVal?: any, isMulti = false): {
  mode: 'set' | 'connect' | 'disconnect' | 'clear';
  documentIds: string[];
  label: string;
} {
  if (rawVal && typeof rawVal === 'object' && !Array.isArray(rawVal) && rawVal.mode) {
    return {
      mode: rawVal.mode,
      documentIds: Array.isArray(rawVal.documentIds) ? rawVal.documentIds : rawVal.documentId ? [rawVal.documentId] : [],
      label: rawVal.label || '',
    };
  }
  if (Array.isArray(rawVal)) {
    return {
      mode: 'set',
      documentIds: rawVal.map((r: any) => r?.documentId).filter(Boolean),
      label: rawVal.map((r: any) => resolveEntityLabel(r)).filter(Boolean).join(', '),
    };
  }
  if (rawVal && typeof rawVal === 'object' && rawVal.documentId) {
    return {
      mode: 'set',
      documentIds: [rawVal.documentId],
      label: resolveEntityLabel(rawVal),
    };
  }
  if (typeof rawVal === 'string') {
    try {
      const parsed = JSON.parse(rawVal);
      if (parsed && typeof parsed === 'object' && parsed.mode) {
        return {
          mode: parsed.mode,
          documentIds: Array.isArray(parsed.documentIds) ? parsed.documentIds : [],
          label: parsed.label || '',
        };
      }
    } catch {}
  }
  if (currentDisplayVal) {
    return extractRelationEditCommand(currentDisplayVal, undefined, isMulti);
  }
  return { mode: 'clear', documentIds: [], label: '' };
}

export function validateClientFieldValue(value: any, attrMeta?: AttributeMetaRich): string | null {
  if (!attrMeta) return null;
  const type = String(attrMeta.type || '').toLowerCase();

  const isEmpty = value === null || value === undefined || value === '';
  if (attrMeta.required && isEmpty && type !== 'boolean') {
    return 'Required field';
  }
  if (attrMeta.required && type === 'boolean' && (value === null || value === undefined || value === '')) {
    return 'Required boolean';
  }
  if (isEmpty) return null;

  switch (type) {
    case 'integer':
    case 'biginteger': {
      const s = String(value).trim();
      if (!/^-?\d+$/.test(s)) return 'Must be a valid integer';
      if (type === 'integer') {
        const n = Number(s);
        if (!Number.isSafeInteger(n)) return 'Integer out of range';
        if (typeof attrMeta.min === 'number' && n < attrMeta.min) return `Min ${attrMeta.min}`;
        if (typeof attrMeta.max === 'number' && n > attrMeta.max) return `Max ${attrMeta.max}`;
      }
      return null;
    }
    case 'float':
    case 'decimal': {
      const s = String(value).trim();
      if (!/^-?\d+(\.\d+)?$/.test(s)) return 'Must be a valid number';
      const n = Number(s);
      if (typeof attrMeta.min === 'number' && n < attrMeta.min) return `Min ${attrMeta.min}`;
      if (typeof attrMeta.max === 'number' && n > attrMeta.max) return `Max ${attrMeta.max}`;
      return null;
    }
    case 'boolean': {
      if (typeof value === 'boolean') return null;
      const lower = String(value).trim().toLowerCase();
      if (!['true', 'false', '1', '0'].includes(lower)) return 'Must be true or false';
      return null;
    }
    case 'enumeration': {
      if (Array.isArray(attrMeta.enumOptions) && !attrMeta.enumOptions.includes(String(value))) {
        return `Must be one of: ${attrMeta.enumOptions.join(', ')}`;
      }
      return null;
    }
    case 'email': {
      const s = String(value).trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return 'Invalid email';
      return null;
    }
    case 'uid': {
      const s = String(value).trim();
      if (!/^[A-Za-z0-9\-_.~]*$/.test(s)) return 'Invalid UID format';
      return null;
    }
    case 'json':
    case 'blocks': {
      if (typeof value === 'string') {
        try {
          const parsed = JSON.parse(value);
          if (type === 'blocks' && parsed !== null && !Array.isArray(parsed)) {
            return 'Blocks must be a JSON array';
          }
        } catch (err: any) {
          return `Invalid JSON: ${err.message}`;
        }
      } else if (type === 'blocks' && !Array.isArray(value)) {
        return 'Blocks must be an array';
      }
      return null;
    }
    case 'date':
    case 'datetime': {
      const d = new Date(String(value).trim());
      if (isNaN(d.getTime())) return 'Invalid date/datetime';
      return null;
    }
    case 'time': {
      if (!/^\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/.test(String(value).trim())) {
        return 'Invalid time (HH:mm or HH:mm:ss)';
      }
      return null;
    }
    default: {
      const str = typeof value === 'object' ? JSON.stringify(value) : String(value);
      if (typeof attrMeta.minLength === 'number' && str.length < attrMeta.minLength) {
        return `Min length ${attrMeta.minLength}`;
      }
      if (typeof attrMeta.maxLength === 'number' && str.length > attrMeta.maxLength) {
        return `Max length ${attrMeta.maxLength}`;
      }
      if (attrMeta.regex) {
        try {
          if (!new RegExp(attrMeta.regex).test(str)) return `Must match /${attrMeta.regex}/`;
        } catch {}
      }
      return null;
    }
  }
}

export function cleanRuleKey(str: string): string {
  return (str || '').replace(/[-_]/g, '').toLowerCase().trim();
}

export function matchesFieldRulePath(attrPath: string, targetField?: string): boolean {
  if (!attrPath || !targetField) return false;
  const cleanAttr = parseAttrPathClient(attrPath).cleanPath;
  const parts = cleanAttr.split('.').map(cleanRuleKey).filter(Boolean);
  const leaf = parts[parts.length - 1] || '';
  const targetClean = cleanRuleKey(targetField.replace(/^api::/i, ''));
  if (leaf === targetClean || cleanRuleKey(cleanAttr) === targetClean) return true;
  const tSegs = targetField.replace(/^api::/i, '').split('.').map(cleanRuleKey).filter(Boolean);
  if (tSegs.length === 1) return leaf === tSegs[0];
  return tSegs.every((t) => t === '*' || parts.includes(t));
}

/**
 * Computes real-time usage counts per quota value across all occurrences of `entry`
 * overlaid with unsaved `recordEdits`, excluding `excludeOccurrenceKey` for dropdown feedback.
 */
export function computeRecordQuotaUsage(
  entry: any,
  attrPath: string,
  excludeOccurrenceKey: string,
  recordEdits: GridRecordEdits | undefined,
  colAttributes: string[] | undefined,
  attrMeta: AttributeMetaRich | undefined,
  validationRules: ValidationRuleMeta[]
): { usageCounts: Record<string, number>; quotas: Record<string, number> } {
  const occs = enumerateClientOccurrences(entry, attrPath, colAttributes, attrMeta);
  const usageCounts: Record<string, number> = {};

  for (const occ of occs) {
    if (occ.occurrenceKey === excludeOccurrenceKey) continue;
    const edited = recordEdits?.occurrences?.[occ.occurrenceKey];
    const effectiveVal = edited ? edited.value : occ.value;
    if (effectiveVal !== undefined && effectiveVal !== null && String(effectiveVal).trim() !== '') {
      const k = String(effectiveVal).toLowerCase().trim();
      usageCounts[k] = (usageCounts[k] || 0) + 1;
    }
  }

  const quotas: Record<string, number> = {};
  if (attrMeta?.options?.items) {
    for (const item of attrMeta.options.items) {
      if (typeof item.maxAllowed === 'number' && item.maxAllowed > 0) {
        quotas[item.value.toLowerCase().trim()] = item.maxAllowed;
      }
    }
  }
  if (attrMeta?.options?.quotas) {
    for (const [k, v] of Object.entries(attrMeta.options.quotas)) {
      if (typeof v === 'number' && v > 0) quotas[k.toLowerCase().trim()] = v;
    }
  }
  for (const rule of validationRules || []) {
    if (!rule.enabled) continue;
    if (rule.targetField && !matchesFieldRulePath(attrPath, rule.targetField)) continue;
    for (const [k, v] of Object.entries(rule.quotas || {})) {
      if (typeof v === 'number' && v > 0) quotas[k.toLowerCase().trim()] = v;
    }
  }

  return { usageCounts, quotas };
}

export function serializeGridTargets(
  gridEdits: GridEditsState,
  selectedEntries: Record<string, boolean>,
  collectionPages: Record<string, any> = {},
  attrMeta?: AttributeMetaRich
): {
  targets: any[];
  totalEditCount: number;
  hasValidationErrors: boolean;
} {
  const targets: any[] = [];
  let totalEditCount = 0;
  let hasValidationErrors = false;

  for (const [key, rec] of Object.entries(gridEdits)) {
    if (!selectedEntries[key]) continue;
    const occEntries = Object.values(rec.occurrences || {});
    if (occEntries.length === 0) continue;

    for (const occ of occEntries) {
      if (occ.validationError) {
        hasValidationErrors = true;
      }
    }

    const colPage = collectionPages[rec.uid];
    const cachedEntry = colPage?.entries?.find((e: any) => e.documentId === rec.documentId);

    const targetObj: any = {
      uid: rec.uid,
      documentId: rec.documentId,
      status: cachedEntry?.status ?? rec.status,
      publishedAt: cachedEntry?.publishedAt ?? rec.publishedAt,
      locale: cachedEntry?.locale ?? rec.locale,
    };

    const isScalarOnly = occEntries.length === 1 && occEntries[0].occurrenceKey === '__scalar__' && !attrMeta?.rootType;
    if (isScalarOnly) {
      targetObj.overrideValue = occEntries[0].value;
      totalEditCount += 1;
    } else {
      targetObj.occurrenceUpdates = occEntries.map((occ) => ({
        occurrenceKey: occ.occurrenceKey,
        segments: occ.segments,
        dynamicZoneIndex: occ.segments?.[0]?.index,
        componentId: occ.segments?.find((s) => s.componentId !== undefined)?.componentId,
        componentUid: occ.segments?.find((s) => s.componentUid)?.componentUid,
        value: occ.value,
      }));
      totalEditCount += occEntries.length;
    }

    targets.push(targetObj);
  }

  return { targets, totalEditCount, hasValidationErrors };
}

export interface DynamicZoneItemMatch {
  index: number;
  componentUid?: string;
  componentName?: string;
  componentId?: number | string;
  value: any;
  path: string;
}

/**
 * Parses dynamic zone dot or bracket notation paths:
 * e.g. "blocks.title", "blocks[shared.heading].title", or "blocks[0].title"
 */
export function parseDynamicZonePath(path: string): {
  cleanPath: string;
  rootKey: string;
  subPath: string;
  targetComponentUid?: string;
  targetIndex?: number;
} {
  if (!path) return { cleanPath: '', rootKey: '', subPath: '' };
  const bracketMatch = path.match(/^([^.[]+)\[([^\]]+)\]\.(.+)$/);
  if (bracketMatch) {
    const rootKey = bracketMatch[1];
    const selector = bracketMatch[2];
    const subPath = bracketMatch[3];
    const cleanPath = `${rootKey}.${subPath}`;
    if (/^\d+$/.test(selector)) {
      return { cleanPath, rootKey, subPath, targetIndex: parseInt(selector, 10) };
    }
    return { cleanPath, rootKey, subPath, targetComponentUid: selector };
  }

  const parts = path.split('.');
  return {
    cleanPath: path,
    rootKey: parts[0] || '',
    subPath: parts.slice(1).join('.'),
  };
}

/**
 * Formats a component UID into a friendly readable label (e.g. "shared.featured-section" -> "Featured Section")
 */
export function formatComponentName(compUid?: string): string {
  if (!compUid) return 'Component';
  const name = compUid.includes('.') ? compUid.split('.')[1] : compUid;
  return name
    .split(/[-_]/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/**
 * Robust property value resolver matching direct key, snake_case <-> camelCase aliases,
 * and case-insensitive fallback.
 */
export function getPropertyValue(target: any, key: string): any {
  if (!target || typeof target !== 'object' || !key) return undefined;

  if (target[key] !== undefined && target[key] !== null) return target[key];

  const camelKey = key.replace(/_([a-z0-9])/g, (_, letter) => letter.toUpperCase());
  if (target[camelKey] !== undefined && target[camelKey] !== null) return target[camelKey];

  const snakeKey = key.replace(/([A-Z])/g, '_$1').toLowerCase();
  if (target[snakeKey] !== undefined && target[snakeKey] !== null) return target[snakeKey];

  const lowerKey = key.toLowerCase();
  const lowerNoUnderscore = lowerKey.replace(/_/g, '');
  const matchedKey = Object.keys(target).find((k) => {
    const kLower = k.toLowerCase();
    return kLower === lowerKey || kLower.replace(/_/g, '') === lowerNoUnderscore;
  });
  if (matchedKey && target[matchedKey] !== undefined && target[matchedKey] !== null) {
    return target[matchedKey];
  }

  if (key in target) return target[key];
  if (camelKey in target) return target[camelKey];
  if (snakeKey in target) return target[snakeKey];

  return undefined;
}

/**
 * Safely resolves a nested dot-notation property across objects and dynamic zone / repeatable component arrays.
 */
export function getNestedValue(obj: any, path: string): any {
  if (!obj || !path) return undefined;
  const parsed = parseDynamicZonePath(path);
  const parts = parsed.cleanPath.split('.');

  function extract(current: any, remainingParts: string[]): any {
    if (current === undefined || current === null) return undefined;
    if (remainingParts.length === 0) return current;

    const [head, ...tail] = remainingParts;

    if (Array.isArray(current)) {
      if (/^\d+$/.test(head)) {
        return extract(current[parseInt(head, 10)], tail);
      }
      for (let idx = 0; idx < current.length; idx++) {
        const item = current[idx];
        if (parsed.targetIndex !== undefined && idx !== parsed.targetIndex) continue;
        if (parsed.targetComponentUid && item?.__component !== parsed.targetComponentUid) continue;
        const found = extract(getPropertyValue(item, head), tail);
        if (found !== undefined && found !== null) return found;
      }
      return undefined;
    }

    return extract(getPropertyValue(current, head), tail);
  }

  return extract(obj, parts);
}

/**
 * Extracts all matching instances of a nested property across dynamic zone components or repeatable arrays.
 */
export function getAllNestedValues(
  obj: any,
  path: string,
  availableAttributes?: string[]
): DynamicZoneItemMatch[] {
  if (!obj || !path) return [];
  const parsed = parseDynamicZonePath(path);
  const parts = parsed.cleanPath.split('.');
  const [head, ...tail] = parts;

  const rootTarget = getPropertyValue(obj, head);
  if (rootTarget === undefined || rootTarget === null) return [];

  // If rootTarget is an Array (Dynamic Zone or Repeatable Component)
  if (Array.isArray(rootTarget)) {
    const results: DynamicZoneItemMatch[] = [];
    rootTarget.forEach((item, idx) => {
      if (!item || typeof item !== 'object') return;
      if (parsed.targetIndex !== undefined && idx !== parsed.targetIndex) return;
      const itemComp = item.__component;
      const targetComp = parsed.targetComponentUid;
      const compMatches =
        !targetComp ||
        itemComp === targetComp ||
        (itemComp && (
          itemComp.toLowerCase() === targetComp.toLowerCase() ||
          itemComp.split('.')[1]?.toLowerCase() === targetComp.toLowerCase() ||
          itemComp.toLowerCase().replace(/[-_]/g, '') === targetComp.toLowerCase().replace(/[-_]/g, '')
        ));
      if (!compMatches) return;

      const subPath = tail.join('.');
      const scopedPath = item.__component ? `${head}[${item.__component}].${subPath}` : '';
      const isSupported = availableAttributes ? availableAttributes.includes(scopedPath) : false;

      // If tail contains nested array/components, resolve all sub-matches recursively
      if (tail.length > 0) {
        const subMatches = getAllNestedValues(item, subPath, availableAttributes);
        if (subMatches.length > 0) {
          subMatches.forEach((sm) => {
            results.push({
              index: idx,
              componentUid: item.__component || sm.componentUid,
              componentName: item.__component ? formatComponentName(item.__component) : sm.componentName,
              componentId: item.id !== undefined && item.id !== null ? item.id : sm.componentId,
              value: sm.value,
              path: `${head}[#${idx}${item.__component ? ` ${formatComponentName(item.__component)}` : ''}].${sm.path}`,
            });
          });
          return;
        }
      }

      const subVal = tail.length > 0 ? getNestedValue(item, subPath) : item;
      if (subVal !== undefined || isSupported) {
        results.push({
          index: idx,
          componentUid: item.__component,
          componentName: formatComponentName(item.__component),
          componentId: item.id !== undefined && item.id !== null ? item.id : undefined,
          value: subVal !== undefined ? subVal : null,
          path: `${head}[#${idx}${item.__component ? ` ${formatComponentName(item.__component)}` : ''}].${subPath}`,
        });
      }
    });
    return results;
  }

  // If rootTarget is an object and tail has remaining parts, recurse into nested objects to find array occurrences
  if (typeof rootTarget === 'object' && tail.length > 0) {
    const subMatches = getAllNestedValues(rootTarget, tail.join('.'), availableAttributes);
    if (subMatches.length > 0) {
      return subMatches.map((sm) => ({
        ...sm,
        path: `${head}.${sm.path}`,
      }));
    }
  }

  // Not an array, standard object resolution
  const singleVal = getNestedValue(obj, parsed.cleanPath);
  if (singleVal !== undefined) {
    return [
      {
        index: 0,
        value: singleVal,
        path: parsed.cleanPath,
      },
    ];
  }

  return [];
}

export interface ColumnDef {
  key: string;
  label: string;
  sortable?: boolean;
  isPermanent?: boolean;
  defaultVisible: boolean;
}

export interface CollectionModelLike {
  uid: string;
  isSingleType?: boolean;
  draftAndPublish?: boolean;
  attributes: string[];
}

export function formatAttributeHeaderLabel(attr: string): string {
  if (!attr) return '';
  if (attr === 'updated_at' || attr === 'updatedAt') return 'Updated At';
  if (attr === 'created_at' || attr === 'createdAt') return 'Created At';
  if (attr === 'published_at' || attr === 'publishedAt') return 'Published At';

  const bracketMatch = attr.match(/^([^.[]+)\[([^\]]+)\](?:\.(.+))?$/);
  if (bracketMatch) {
    const root = bracketMatch[1].replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase());
    const comp = formatComponentName(bracketMatch[2]);
    const sub = bracketMatch[3]
      ? bracketMatch[3].split('.').map((s) => s.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase())).join(' > ')
      : '';
    return sub ? `${root} [${comp}] > ${sub}` : `${root} [${comp}]`;
  }
  if (attr.includes('.')) {
    return attr
      .split('.')
      .map((s) => s.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase()))
      .join(' > ');
  }
  return attr.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase());
}

export interface RelationMetaLike {
  isRelation: boolean;
  relationType: string;
  targetUid: string;
  targetDisplayName: string;
  isMulti: boolean;
}

export function resolveEffectiveRelationMeta(
  attr?: string,
  colRelations?: Record<string, RelationMetaLike>,
  globalRelationsMeta?: Record<string, RelationMetaLike>
): RelationMetaLike | undefined {
  if (!attr) return undefined;
  const rels = colRelations;
  if (rels) {
    // 1. Direct key match
    if (rels[attr]) return rels[attr];

    // 2. Normalized alphanumeric match
    const norm = attr.toLowerCase().replace(/[-_ /]/g, '');
    for (const k of Object.keys(rels)) {
      if (k.toLowerCase().replace(/[-_ /]/g, '') === norm) return rels[k];
    }

    // 3. Prefix match
    for (const k of Object.keys(rels)) {
      if (k.startsWith(`${attr}.`) || k.toLowerCase().startsWith(`${attr.toLowerCase()}.`)) {
        return rels[k];
      }
    }

    // 4. Bracketed component-scoped dynamic zone match (e.g. dynamic_zone[sections.expert-banner].author)
    const attrLeaf = attr.includes('.') ? attr.split('.').pop()! : '';
    for (const [k, rel] of Object.entries(rels)) {
      const bracketMatch = k.match(/\[([^\]]+)\](?:\.(.+))?/);
      if (bracketMatch) {
        const compUid = bracketMatch[1];
        const compClean = compUid.includes('.') ? compUid.split('.')[1] : compUid;
        const normComp = compClean.toLowerCase().replace(/[-_ /]/g, '');
        const subPath = bracketMatch[2] || '';
        const normSub = subPath.toLowerCase().replace(/[-_ /]/g, '');

        if (
          normComp === norm ||
          compUid.toLowerCase() === attr.toLowerCase() ||
          compClean.toLowerCase() === attr.toLowerCase() ||
          (attrLeaf && normSub === attrLeaf.toLowerCase().replace(/[-_ /]/g, '') && (norm.includes(normComp) || attr.toLowerCase().includes(compUid.toLowerCase())))
        ) {
          return rel;
        }
      }
    }

    // 5. Sub-path match (e.g. attr = 'author' -> matches 'dynamic_zone.author')
    for (const [k, rel] of Object.entries(rels)) {
      if (k.endsWith(`.${attr}`) || k.toLowerCase().endsWith(`.${attr.toLowerCase()}`)) {
        return rel;
      }
    }
  }

  if (globalRelationsMeta) {
    if (globalRelationsMeta[attr]) return globalRelationsMeta[attr];
    const norm = attr.toLowerCase().replace(/[-_ /]/g, '');
    for (const k of Object.keys(globalRelationsMeta)) {
      if (k.toLowerCase().replace(/[-_ /]/g, '') === norm) return globalRelationsMeta[k];
    }
  }

  return undefined;
}

/**
 * Flat helper: Generates the list of available columns for a given collection model.
 * Zero deep nesting: returns a flat array of ColumnDef.
 */
export function getAvailableColumnsForCollection(
  col: CollectionModelLike,
  selectedAttribute: string,
  searchAttribute?: string
): ColumnDef[] {
  const cols: ColumnDef[] = [
    {
      key: 'select',
      label: 'Select',
      isPermanent: true,
      defaultVisible: true,
    },
    {
      key: 'identifier',
      label: 'Identifier',
      sortable: !col.isSingleType,
      defaultVisible: true,
    },
  ];

  // Schema-specific attributes
  const candidateAttrs = col.attributes || [];
  candidateAttrs.forEach((attr) => {
    if (attr === 'name' || attr === 'title' || attr === selectedAttribute || (searchAttribute && attr === searchAttribute)) {
      return;
    }
    const formattedLabel = formatAttributeHeaderLabel(attr);

    cols.push({
      key: `attr_${attr}`,
      label: formattedLabel,
      sortable: !col.isSingleType,
      defaultVisible: ['department', 'email', 'location', 'updated_at', 'updatedAt'].includes(attr),
    });
  });

  // Ensure system timestamp columns are available to show/hide in the column picker if not already present
  const hasUpdatedAt = candidateAttrs.some((a) => a === 'updatedAt' || a === 'updated_at');
  const hasCreatedAt = candidateAttrs.some((a) => a === 'createdAt' || a === 'created_at');
  const hasPublishedAt = candidateAttrs.some((a) => a === 'publishedAt' || a === 'published_at');

  if (!hasUpdatedAt) {
    cols.push({
      key: 'attr_updatedAt',
      label: 'Updated At',
      sortable: !col.isSingleType,
      defaultVisible: false,
    });
  }
  if (!hasCreatedAt) {
    cols.push({
      key: 'attr_createdAt',
      label: 'Created At',
      sortable: !col.isSingleType,
      defaultVisible: false,
    });
  }
  if (!hasPublishedAt && col.draftAndPublish) {
    cols.push({
      key: 'attr_publishedAt',
      label: 'Published At',
      sortable: !col.isSingleType,
      defaultVisible: false,
    });
  }

  // Dedicated search attribute column if searchAttribute differs from selectedAttribute
  if (searchAttribute && searchAttribute !== selectedAttribute) {
    const formattedSearchLabel = formatAttributeHeaderLabel(searchAttribute);

    cols.push({
      key: 'search_attr',
      label: `Search: "${formattedSearchLabel}"`,
      sortable: !col.isSingleType && col.attributes.includes(searchAttribute),
      defaultVisible: true,
    });
  }

  // Current Value & Target Updated Value columns (only if an update attribute has been selected)
  if (selectedAttribute && selectedAttribute.trim()) {
    const formattedTargetLabel = formatAttributeHeaderLabel(selectedAttribute);

    cols.push({
      key: 'current_attr',
      label: `Current Value: "${formattedTargetLabel}"`,
      sortable: !col.isSingleType && col.attributes.includes(selectedAttribute),
      defaultVisible: true,
    });

    cols.push({
      key: 'target_attr',
      label: `Target Updated Value: "${formattedTargetLabel}"`,
      sortable: !col.isSingleType && col.attributes.includes(selectedAttribute),
      defaultVisible: true,
    });
  }

  // Status column
  cols.push({
    key: 'status',
    label: 'Status',
    sortable: false,
    defaultVisible: true,
  });

  return cols;
}

/**
 * Generates the list of available columns for CSV export for a given collection model.
 * Includes permanent record identifiers (documentId, slug) and all schema attributes (scalar and nested).
 * Sets root scalar attributes defaultVisible while keeping nested paths opt-in/toggleable.
 */
export function getAvailableColumnsForCsvExport(col: CollectionModelLike): ColumnDef[] {
  const cols: ColumnDef[] = [
    {
      key: 'documentId',
      label: 'Document ID',
      isPermanent: true,
      defaultVisible: true,
    },
    {
      key: 'slug',
      label: 'Slug',
      isPermanent: true,
      defaultVisible: true,
    },
  ];

  const candidateAttrs = col.attributes || [];
  candidateAttrs.forEach((attr) => {
    if (attr === 'documentId' || attr === 'slug') {
      return;
    }

    let formattedLabel = attr;
    if (attr === 'updated_at' || attr === 'updatedAt') {
      formattedLabel = 'Updated At';
    } else if (attr === 'created_at' || attr === 'createdAt') {
      formattedLabel = 'Created At';
    } else if (attr === 'published_at' || attr === 'publishedAt') {
      formattedLabel = 'Published At';
    } else {
      const bracketMatch = attr.match(/^([^.[]+)\[([^\]]+)\]\.(.+)$/);
      if (bracketMatch) {
        const root = bracketMatch[1].charAt(0).toUpperCase() + bracketMatch[1].slice(1);
        const comp = formatComponentName(bracketMatch[2]);
        const sub = bracketMatch[3].split('.').map((s) => s.charAt(0).toUpperCase() + s.slice(1)).join(' > ');
        formattedLabel = `${root} [${comp}] > ${sub}`;
      } else if (attr.includes('.')) {
        formattedLabel = attr.split('.').map((s) => s.charAt(0).toUpperCase() + s.slice(1)).join(' > ');
      } else {
        formattedLabel = attr.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase());
      }
    }

    const isNested = attr.includes('.');
    const key = `attr_${attr}`;
    if (!cols.some((c) => c.key === key)) {
      cols.push({
        key,
        label: formattedLabel,
        sortable: !col.isSingleType,
        defaultVisible: false,
      });
    }
  });

  // Ensure system timestamp columns are present
  const hasUpdatedAt = candidateAttrs.some((a) => a === 'updatedAt' || a === 'updated_at');
  const hasCreatedAt = candidateAttrs.some((a) => a === 'createdAt' || a === 'created_at');
  const hasPublishedAt = candidateAttrs.some((a) => a === 'publishedAt' || a === 'published_at');

  if (!hasUpdatedAt && !cols.some((c) => c.key === 'attr_updatedAt')) {
    cols.push({
      key: 'attr_updatedAt',
      label: 'Updated At',
      sortable: !col.isSingleType,
      defaultVisible: false,
    });
  }
  if (!hasCreatedAt && !cols.some((c) => c.key === 'attr_createdAt')) {
    cols.push({
      key: 'attr_createdAt',
      label: 'Created At',
      sortable: !col.isSingleType,
      defaultVisible: false,
    });
  }
  if (!hasPublishedAt && col.draftAndPublish && !cols.some((c) => c.key === 'attr_publishedAt')) {
    cols.push({
      key: 'attr_publishedAt',
      label: 'Published At',
      sortable: !col.isSingleType,
      defaultVisible: false,
    });
  }

  return cols;
}

/**
 * Formats a value safely and completely for tooltip display on hover.
 * Handles null, undefined, empty strings, numbers, booleans, arrays, objects (formatted JSON), and long strings.
 */
export function formatFullTooltipValue(val: any): string {
  if (val === undefined || val === null || val === '') {
    return '(empty / not set)';
  }
  if (typeof val === 'boolean') {
    return String(val);
  }
  if (typeof val === 'number') {
    return String(val);
  }
  if (val instanceof Date) {
    return isNaN(val.getTime()) ? '(invalid date)' : val.toISOString();
  }
  if (typeof val === 'string') {
    const cached = getCachedRelationLabel(val);
    if (cached) return cached;
    return val;
  }
  if (Array.isArray(val)) {
    if (val.length === 0) return '(empty array)';
    return val
      .map((item) =>
        typeof item === 'object' && item !== null
          ? resolveEntityLabel(item)
          : getCachedRelationLabel(item) || String(item)
      )
      .join(', ');
  }
  if (typeof val === 'object') {
    if (val.isRelation && val.display) return val.display;
    if (val.documentId || val.authorName || val.name || val.title) {
      return resolveEntityLabel(val);
    }
    try {
      return JSON.stringify(val, null, 2);
    } catch {
      return String(val);
    }
  }
  return String(val);
}

/**
 * Resolves the complete cell value string for display in the hover tooltip.
 */
export function getCellTooltipText(
  colDef: { key: string; label?: string },
  entry: any,
  colAttributes?: string[],
  selectedAttribute?: string,
  searchAttribute?: string,
  recordEdits?: any
): string | undefined {
  if (!colDef || !entry) return undefined;

  switch (colDef.key) {
    case 'select':
      return undefined;

    case 'identifier': {
      const mainText = resolveEntityLabel(entry) || `Entry #${entry.id || entry.documentId}`;
      const parts = [String(mainText)];
      if (entry.documentId) parts.push(`Document ID: ${entry.documentId}`);
      if (entry.id && String(entry.id) !== String(entry.documentId)) parts.push(`ID: ${entry.id}`);
      if (entry.email) parts.push(`Email: ${entry.email}`);
      return parts.join('\n');
    }

    case 'status': {
      if (selectedAttribute && colAttributes && !colAttributes.includes(selectedAttribute)) {
        return 'Status: Ignored (absent in schema)';
      }
      return undefined;
    }

    case 'current_attr': {
      if (!selectedAttribute) return undefined;
      const rootKey = selectedAttribute.split('[')[0].split('.')[0];
      const hasSchemaAttr = !colAttributes || colAttributes.includes(selectedAttribute) || colAttributes.includes(rootKey);
      if (!hasSchemaAttr) {
        return 'Ignored (absent in schema)';
      }
      const matches = getAllNestedValues(entry, selectedAttribute, colAttributes);
      if (matches.length === 0) return '(empty / not set)';
      if (matches.length === 1 && !matches[0].componentUid && !matches[0].path.includes('[#')) {
        return formatFullTooltipValue(matches[0].value);
      }
      return matches
        .map((m) => {
          const compLabel = m.componentName
            ? `#${m.index} ${m.componentName}${m.componentId !== undefined ? ` (id: ${m.componentId})` : ''}`
            : `#${m.index}`;
          const valStr = formatFullTooltipValue(m.value);
          return `${compLabel}: ${valStr}`;
        })
        .join('\n\n');
    }

    case 'target_attr': {
      if (!selectedAttribute) return undefined;
      const rootKey = selectedAttribute.split('[')[0].split('.')[0];
      const hasSchemaAttr = !colAttributes || colAttributes.includes(selectedAttribute) || colAttributes.includes(rootKey);
      if (!hasSchemaAttr) {
        return 'Ignored (absent in schema)';
      }
      // If user has edited values in gridEditMode, reflect the target edited value in the tooltip
      if (recordEdits?.occurrences) {
        const occEntries = Object.entries(recordEdits.occurrences);
        if (occEntries.length > 0) {
          return occEntries
            .map(([occKey, editObj]: [string, any]) => {
              const valStr = formatFullTooltipValue(editObj?.value);
              return `Target [${occKey}]: ${valStr}${editObj?.validationError ? ` (Error: ${editObj.validationError})` : ''}`;
            })
            .join('\n\n');
        }
      }
      // Otherwise baseline target matches original value
      const matches = getAllNestedValues(entry, selectedAttribute, colAttributes);
      if (matches.length === 0) return '(empty / not set)';
      if (matches.length === 1 && !matches[0].componentUid && !matches[0].path.includes('[#')) {
        return formatFullTooltipValue(matches[0].value);
      }
      return matches
        .map((m) => {
          const compLabel = m.componentName
            ? `#${m.index} ${m.componentName}${m.componentId !== undefined ? ` (id: ${m.componentId})` : ''}`
            : `#${m.index}`;
          const valStr = formatFullTooltipValue(m.value);
          return `${compLabel}: ${valStr}`;
        })
        .join('\n\n');
    }

    case 'search_attr': {
      if (!searchAttribute) return undefined;
      const rootKey = searchAttribute.split('[')[0].split('.')[0];
      const hasSchemaAttr = !colAttributes || colAttributes.includes(searchAttribute) || colAttributes.includes(rootKey);
      if (!hasSchemaAttr) {
        return 'Ignored (absent in schema)';
      }
      const matches = getAllNestedValues(entry, searchAttribute, colAttributes);
      if (matches.length === 0) return '(empty / not set)';
      if (matches.length === 1 && !matches[0].componentUid && !matches[0].path.includes('[#')) {
        return formatFullTooltipValue(matches[0].value);
      }
      return matches
        .map((m) => {
          const compLabel = m.componentName
            ? `#${m.index} ${m.componentName}${m.componentId !== undefined ? ` (id: ${m.componentId})` : ''}`
            : `#${m.index}`;
          const valStr = formatFullTooltipValue(m.value);
          return `${compLabel}: ${valStr}`;
        })
        .join('\n\n');
    }

    default: {
      const attrName = colDef.key.replace('attr_', '');
      const matches = getAllNestedValues(entry, attrName, colAttributes);
      if (matches.length === 0) return '(empty / not set)';
      if (matches.length === 1 && !matches[0].componentUid && !matches[0].path.includes('[#')) {
        return formatFullTooltipValue(matches[0].value);
      }
      return matches
        .map((m) => {
          const compLabel = m.componentName
            ? `#${m.index} ${m.componentName}${m.componentId !== undefined ? ` (id: ${m.componentId})` : ''}`
            : `#${m.index}`;
          const valStr = formatFullTooltipValue(m.value);
          return `${compLabel}: ${valStr}`;
        })
        .join('\n\n');
    }
  }
}
