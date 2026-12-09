// seedBundledTemplates.ts — Adds the bundled default CHG and CTASK templates to this browser's template stores at start.
//
// Toolbox and the SNow Wizard keep templates in their own browser storage, so a new install starts empty. This gives
// every install the owner's standard set instead. It reuses the same reader and importer as "export all" → "import",
// so a bundled file is checked exactly like one a user imports. Rules, so it never gets in anyone's way:
//   - a template whose name the user already has is left alone (theirs wins);
//   - a default is offered once per install, so one the user deletes does not come back next start;
//   - defaults go to the END of the list, so the user's own templates stay on top and are evicted last;
//   - nothing is saved past the stores' limits; anything that did not fit is offered again once there is room.

import {
  decodeTemplateLibraryShare, importSharedLibrary, type SharedTemplateLibraryPayload,
} from '../../../snowWizard/change/templateLibraryShare.ts';
import type { CrgTemplate, CtaskTemplate } from '../hooks/useCrgState.ts';
import { MAX_TEMPLATES } from '../hooks/useCrgTemplates.ts';
import { MAX_CTASK_TEMPLATES } from '../hooks/useCtaskTemplates.ts';
import { BUNDLED_TEMPLATE_LIBRARY } from './bundledTemplateLibrary.ts';

// The same keys useCrgTemplates and useCtaskTemplates read, so seeded templates are ordinary saved templates.
const CRG_TEMPLATES_STORAGE_KEY = 'ntbx-crg-templates';
const CTASK_TEMPLATES_STORAGE_KEY = 'ntbx-ctask-templates';
/** Names of the defaults this install has already been offered, so a deleted default is not re-added. */
export const SEEDED_TEMPLATE_NAMES_STORAGE_KEY = 'ntbx-bundled-templates-seeded';

/** The default names an install has been offered so far. */
interface SeededTemplateNames {
  templateNames: string[];
  taskNames: string[];
}

/** What one seeding pass added. */
export interface SeedBundledTemplatesOutcome {
  addedTemplateNames: string[];
  addedTaskNames: string[];
}

/** What seeding needs from the outside: where to store, the library to seed, and how to stamp new records. */
export interface SeedBundledTemplatesOptions {
  storage: Pick<Storage, 'getItem' | 'setItem'>;
  bundledLibrary?: unknown;
  createId?: () => string;
  now?: () => Date;
}

const NOTHING_ADDED: SeedBundledTemplatesOutcome = { addedTemplateNames: [], addedTaskNames: [] };
const nameKey = (name: string) => name.trim().toLowerCase();

// ── Storage reads (never throw: damaged storage means "nothing there") ──

function readStoredArray<RecordShape>(storage: SeedBundledTemplatesOptions['storage'], storageKey: string): RecordShape[] {
  try {
    const parsedValue = JSON.parse(storage.getItem(storageKey) ?? '[]') as unknown;
    return Array.isArray(parsedValue) ? (parsedValue as RecordShape[]) : [];
  } catch {
    return [];
  }
}

function readSeededNames(storage: SeedBundledTemplatesOptions['storage']): SeededTemplateNames {
  try {
    const parsedValue = JSON.parse(storage.getItem(SEEDED_TEMPLATE_NAMES_STORAGE_KEY) ?? '{}') as Partial<SeededTemplateNames>;
    return {
      templateNames: Array.isArray(parsedValue.templateNames) ? parsedValue.templateNames : [],
      taskNames: Array.isArray(parsedValue.taskNames) ? parsedValue.taskNames : [],
    };
  } catch {
    return { templateNames: [], taskNames: [] };
  }
}

// ── Choosing what to offer ──

/**
 * Leaves out defaults this install was already offered. A task already offered is still kept when a newly offered
 * template links to it, so that template arrives with its tasks rather than without them.
 */
function selectNotYetOffered(payload: SharedTemplateLibraryPayload, seeded: SeededTemplateNames): SharedTemplateLibraryPayload {
  const offeredTemplateNames = new Set(seeded.templateNames.map(nameKey));
  const offeredTaskNames = new Set(seeded.taskNames.map(nameKey));
  const templates = payload.templates.filter((template) => !offeredTemplateNames.has(nameKey(template.name)));
  const linkedTaskIds = new Set(templates.flatMap((template) => template.ctaskTemplateIds ?? []));
  const ctaskTemplates = payload.ctaskTemplates.filter((task) => linkedTaskIds.has(task.id) || !offeredTaskNames.has(nameKey(task.name)));
  return { ...payload, templates, ctaskTemplates };
}

function mergeNames(previousNames: readonly string[], newNames: readonly string[]): string[] {
  const knownKeys = new Set(previousNames.map(nameKey));
  return [...previousNames, ...newNames.filter((name) => !knownKeys.has(nameKey(name)))];
}

// ── Seeding ──

/**
 * Adds every bundled default this install has not been offered yet, and records what was offered.
 * Safe to call on every start: once everything has been offered it changes nothing.
 */
export function seedBundledTemplates(options: SeedBundledTemplatesOptions): SeedBundledTemplatesOutcome {
  const { storage, bundledLibrary = BUNDLED_TEMPLATE_LIBRARY, createId = () => crypto.randomUUID(), now = () => new Date() } = options;
  const decoded = decodeTemplateLibraryShare(JSON.stringify(bundledLibrary));
  if (!decoded.isValid) return NOTHING_ADDED;
  const seeded = readSeededNames(storage);
  const offeredPayload = selectNotYetOffered(decoded.payload, seeded);
  if (offeredPayload.templates.length === 0 && offeredPayload.ctaskTemplates.length === 0) return NOTHING_ADDED;

  const existingTemplates = readStoredArray<CrgTemplate>(storage, CRG_TEMPLATES_STORAGE_KEY);
  const existingTasks = readStoredArray<CtaskTemplate>(storage, CTASK_TEMPLATES_STORAGE_KEY);
  // The importer saves last-first "to the top", so unshifting here leaves these in the bundled order.
  const addedTemplates: CrgTemplate[] = [];
  const addedTasks: CtaskTemplate[] = [];
  const createdAt = now().toISOString();
  const outcome = importSharedLibrary(offeredPayload, {
    existingTemplateNames: existingTemplates.map((template) => template.name),
    existingTasks: existingTasks.map((task) => ({ id: task.id, name: task.name })),
    templateRoom: Math.max(0, MAX_TEMPLATES - existingTemplates.length),
    taskRoom: Math.max(0, MAX_CTASK_TEMPLATES - existingTasks.length),
    saveCrgTemplate: (name, templateData) => {
      const id = createId();
      addedTemplates.unshift({ ...templateData, id, name, createdAt });
      return id;
    },
    saveCtaskTemplate: (name, templateData) => {
      const id = createId();
      addedTasks.unshift({ ...templateData, id, name, createdAt });
      return id;
    },
  });

  if (addedTemplates.length > 0) storage.setItem(CRG_TEMPLATES_STORAGE_KEY, JSON.stringify([...existingTemplates, ...addedTemplates]));
  if (addedTasks.length > 0) storage.setItem(CTASK_TEMPLATES_STORAGE_KEY, JSON.stringify([...existingTasks, ...addedTasks]));
  // A name the user already had counts as offered; one with no room does not, so it is tried again later.
  storage.setItem(SEEDED_TEMPLATE_NAMES_STORAGE_KEY, JSON.stringify({
    templateNames: mergeNames(seeded.templateNames, [...outcome.addedTemplateNames, ...outcome.alreadyThereTemplateNames]),
    taskNames: mergeNames(seeded.taskNames, [...outcome.addedTaskNames, ...outcome.alreadyThereTaskNames]),
  } satisfies SeededTemplateNames));
  return { addedTemplateNames: outcome.addedTemplateNames, addedTaskNames: outcome.addedTaskNames };
}

/** Seeds this browser's own storage; called once at start, before any screen reads its templates. Never throws. */
export function seedBundledTemplatesIntoBrowser(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    seedBundledTemplates({ storage: window.localStorage });
  } catch {
    // Defaults are a convenience: a blocked or full storage must never stop the app starting.
  }
}
