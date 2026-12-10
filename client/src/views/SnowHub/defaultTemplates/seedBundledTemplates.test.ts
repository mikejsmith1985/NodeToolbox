// seedBundledTemplates.test.ts — Proves a new install gets the bundled default templates, and that seeding never
// overrides, duplicates, resurrects, or overfills a user's own templates.

import { describe, expect, it } from 'vitest';

import type { CrgTemplate, CtaskTemplate } from '../hooks/useCrgState.ts';
import { MAX_TEMPLATES } from '../hooks/useCrgTemplates.ts';
import { BUNDLED_TEMPLATE_LIBRARY } from './bundledTemplateLibrary.ts';
import { SEEDED_TEMPLATE_NAMES_STORAGE_KEY, seedBundledTemplates } from './seedBundledTemplates.ts';

const CRG_KEY = 'ntbx-crg-templates';
const CTASK_KEY = 'ntbx-ctask-templates';
const REFERENCE = { sysId: 'grp-1', displayName: 'Payments' };
const BLANK = { sysId: '', displayName: '' };
const FIXED_TIME = new Date('2026-12-09T12:00:00.000Z');

function buildTemplate(id: string, name: string, ctaskTemplateIds: string[] = []): CrgTemplate {
  return {
    id, name, createdAt: '',
    chgBasicInfo: {
      category: 'software', changeType: 'normal', environment: '', requestedBy: BLANK, configItem: REFERENCE, assignmentGroup: REFERENCE,
      assignedTo: BLANK, changeManager: BLANK, tester: BLANK, serviceManager: BLANK, isExpedited: false,
    },
    chgPlanningAssessment: {
      impact: '3', systemAvailabilityImplication: '', hasBeenTested: 'yes', impactedPersonsAware: '', hasBeenPerformedPreviously: '',
      successProbability: '', canBeBackedOut: '',
    },
    chgPlanningContent: { implementationPlan: '1. Deploy', backoutPlan: '1. Roll back', testPlan: '1. Smoke' },
    ctaskTemplateIds,
  };
}

function buildTask(id: string, name: string): CtaskTemplate {
  return {
    id, name, createdAt: '', shortDescription: name, description: '', assignmentGroup: REFERENCE, assignedTo: BLANK,
    plannedStartDate: '', plannedEndDate: '', closeNotes: '',
  };
}

function buildLibrary(templates: CrgTemplate[], ctaskTemplates: CtaskTemplate[]) {
  return { version: 1, kind: 'templateLibrary', templates, ctaskTemplates };
}

/** A Map-backed stand-in for localStorage. */
function buildStorage(initialValues: Record<string, unknown> = {}) {
  const storedValues = new Map(Object.entries(initialValues).map(([storageKey, value]) => [storageKey, JSON.stringify(value)]));
  return {
    getItem: (storageKey: string) => storedValues.get(storageKey) ?? null,
    setItem: (storageKey: string, value: string) => { storedValues.set(storageKey, value); },
    readJson: <ValueShape>(storageKey: string): ValueShape => JSON.parse(storedValues.get(storageKey) ?? 'null') as ValueShape,
  };
}

function seedInto(storage: ReturnType<typeof buildStorage>, bundledLibrary: unknown) {
  let nextIdNumber = 0;
  return seedBundledTemplates({ storage, bundledLibrary, createId: () => `seeded-${++nextIdNumber}`, now: () => FIXED_TIME });
}

const DEFAULT_LIBRARY = buildLibrary(
  [buildTemplate('tpl-a', 'Monthly release', ['task-a', 'task-b']), buildTemplate('tpl-b', 'Hotfix')],
  [buildTask('task-a', 'Deploy to PRD'), buildTask('task-b', 'Business checkout')],
);

describe('seedBundledTemplates', () => {
  it('gives a new install every bundled template, in order, with its task links rebuilt', () => {
    const storage = buildStorage();
    const outcome = seedInto(storage, DEFAULT_LIBRARY);

    expect(outcome.addedTemplateNames).toEqual(['Monthly release', 'Hotfix']);
    const savedTemplates = storage.readJson<CrgTemplate[]>(CRG_KEY);
    const savedTasks = storage.readJson<CtaskTemplate[]>(CTASK_KEY);
    expect(savedTemplates.map((template) => template.name)).toEqual(['Monthly release', 'Hotfix']);
    expect(savedTasks.map((task) => task.name)).toEqual(['Deploy to PRD', 'Business checkout']);
    expect(savedTemplates[0].ctaskTemplateIds).toEqual(savedTasks.map((task) => task.id));
    expect(savedTemplates[0].createdAt).toBe(FIXED_TIME.toISOString());
  });

  it('changes nothing on a second start', () => {
    const storage = buildStorage();
    seedInto(storage, DEFAULT_LIBRARY);
    const outcome = seedInto(storage, DEFAULT_LIBRARY);
    expect(outcome).toEqual({ addedTemplateNames: [], addedTaskNames: [] });
    expect(storage.readJson<CrgTemplate[]>(CRG_KEY)).toHaveLength(2);
  });

  it('leaves a same-named template of the user alone and keeps the user’s templates on top', () => {
    const usersOwn = { ...buildTemplate('mine', 'hotfix'), chgPlanningContent: { implementationPlan: 'Mine', backoutPlan: '', testPlan: '' } };
    const storage = buildStorage({ [CRG_KEY]: [usersOwn] });
    seedInto(storage, DEFAULT_LIBRARY);
    const savedTemplates = storage.readJson<CrgTemplate[]>(CRG_KEY);
    expect(savedTemplates.map((template) => template.name)).toEqual(['hotfix', 'Monthly release']);
    expect(savedTemplates[0].chgPlanningContent.implementationPlan).toBe('Mine');
  });

  it('does not bring back a default the user deleted', () => {
    const storage = buildStorage();
    seedInto(storage, DEFAULT_LIBRARY);
    storage.setItem(CRG_KEY, JSON.stringify(storage.readJson<CrgTemplate[]>(CRG_KEY).filter((template) => template.name !== 'Hotfix')));
    seedInto(storage, DEFAULT_LIBRARY);
    expect(storage.readJson<CrgTemplate[]>(CRG_KEY).map((template) => template.name)).toEqual(['Monthly release']);
  });

  it('adds only the new defaults when a later release bundles more', () => {
    const storage = buildStorage();
    seedInto(storage, DEFAULT_LIBRARY);
    const laterLibrary = buildLibrary([...DEFAULT_LIBRARY.templates, buildTemplate('tpl-c', 'Emergency')], DEFAULT_LIBRARY.ctaskTemplates);
    const outcome = seedInto(storage, laterLibrary);
    expect(outcome.addedTemplateNames).toEqual(['Emergency']);
    expect(storage.readJson<CrgTemplate[]>(CRG_KEY)).toHaveLength(3);
    expect(storage.readJson<CtaskTemplate[]>(CTASK_KEY)).toHaveLength(2);
  });

  it('never overfills the store, and offers what did not fit again once there is room', () => {
    const fullStore = Array.from({ length: MAX_TEMPLATES }, (_, index) => buildTemplate(`mine-${index}`, `Mine ${index}`));
    const storage = buildStorage({ [CRG_KEY]: fullStore });
    expect(seedInto(storage, DEFAULT_LIBRARY).addedTemplateNames).toEqual([]);
    expect(storage.readJson<CrgTemplate[]>(CRG_KEY)).toHaveLength(MAX_TEMPLATES);

    storage.setItem(CRG_KEY, JSON.stringify(fullStore.slice(1)));
    expect(seedInto(storage, DEFAULT_LIBRARY).addedTemplateNames).toEqual(['Monthly release']);
  });

  it('does nothing for an empty or damaged bundle and never throws on damaged storage', () => {
    const storage = buildStorage();
    expect(seedInto(storage, buildLibrary([], []))).toEqual({ addedTemplateNames: [], addedTaskNames: [] });
    expect(seedInto(storage, { kind: 'nonsense' })).toEqual({ addedTemplateNames: [], addedTaskNames: [] });
    storage.setItem(CRG_KEY, '{not json');
    storage.setItem(SEEDED_TEMPLATE_NAMES_STORAGE_KEY, '{not json');
    expect(seedInto(storage, DEFAULT_LIBRARY).addedTemplateNames).toEqual(['Monthly release', 'Hotfix']);
  });
});

describe('the bundled default set', () => {
  it('seeds both deployment templates into a new install with every linked task, under its own name', () => {
    const storage = buildStorage();
    const outcome = seedInto(storage, BUNDLED_TEMPLATE_LIBRARY);
    expect(outcome.addedTemplateNames).toEqual(['CUC Standard Deployment', 'Transformers Deployment']);
    const savedTemplates = storage.readJson<CrgTemplate[]>(CRG_KEY);
    const savedTasks = storage.readJson<CtaskTemplate[]>(CTASK_KEY);
    expect(savedTasks).toHaveLength(8);
    expect(savedTasks.some((task) => task.name.includes('(shared'))).toBe(false);
    const taskIds = new Set(savedTasks.map((task) => task.id));
    expect(savedTemplates.map((template) => template.ctaskTemplateIds?.length)).toEqual([4, 5]);
    expect(savedTemplates.every((template) => (template.ctaskTemplateIds ?? []).every((taskId) => taskIds.has(taskId)))).toBe(true);
  });
});
