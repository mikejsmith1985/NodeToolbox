// useCrgState — State management for the six-step Change Request Generator workflow.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { jiraGet } from '../../../services/jiraApi.ts';
import { snowFetch } from '../../../services/snowApi.ts';
import { CRG_WIZARD_STORAGE_KEY } from './crgStorageKeys.ts';
import { inferEnvironmentKeyFromValue } from './environmentKeyInference.ts';
import { listStagedCtasksToCreate, type AdoptedCtaskRole } from './ctaskDuplicates.ts';
import {
  applyDurationBlock,
  normalizeEstimates,
  readEstimatesFromText,
  rollUpEstimates,
  type DurationEstimates,
} from '../ctaskDurations.ts';
import type { JiraIssue } from '../../../types/jira.ts';
import { useCrgSubmissionDebugStore } from '../../../hooks/useCrgSubmissionDebugStore.ts';
import { ISSUE_LIST_HEADING } from '../chgFormula/changeIssueList.ts';
import { extractChoiceValue, extractSnowReference, extractStringValue } from './snowFieldValues.ts';
import { createPlannedOutage } from '../outage/changeOutageRecord.ts';
import { linkProblemsToNewChange } from '../problems/changeProblems.ts';
import { fetchReviewedCtasks, saveCtaskPlannedDates } from '../chgFormula/ctaskReviewApi.ts';
import { scheduleCreatedCtasks, toFormUtcFromApi, type CtaskTimelinePlanStep } from '../chgFormula/createdCtaskTimeline.ts';
import { EMPTY_CHANGE_TASK_DEFAULTS, resolveCtaskPlannedWindow, type ChangeTaskDefaults } from '../ctaskParentDefaults.ts';
import {
  filterStagedCtasksForEnvironment,
  type CtaskEnvironmentPlan,
  type PlanEnvironmentKey,
} from '../../../snowWizard/change/ctaskEnvironmentPlan.ts';
import { CONFLICT_RESOLUTION_FIELD_NAME, DEFAULT_CONFLICT_RESOLUTION_TEXT, readConflictResolutionOrDefault } from '../conflictResolution.ts';

// Step 3 was added (Change Details) so the wizard now runs 1 through 6.
type CrgStep = 1 | 2 | 3 | 4 | 5 | 6;
// How the user wants to pull issues in Step 1: by project key + fix version, or a raw JQL query.
type FetchMode = 'project' | 'jql';
type GeneratedFieldKey = 'shortDescription' | 'description' | 'justification' | 'riskImpact' | 'conflictResolution';
export type EnvironmentKey = 'rel' | 'prd' | 'pfix';
export type EnvironmentValueByKey = Partial<Record<EnvironmentKey, string>>;

interface EnvironmentConfig {
  isEnabled: boolean;
  plannedStartDate: string;
  plannedEndDate: string;
  configItem: SnowReference;
  impactedPersonsAware: string;
  /** The SNow u_environment value specific to this environment card. Replaces the old global selector. */
  snowEnvironmentValue: string;
}

/**
 * A reference to a ServiceNow record (user, group, or CI) identified by its sys_id
 * and surfaced to the user via a human-readable display name.
 */
// The ServiceNow field readers live in their own module (no import of this hook), so modules this hook
// imports can use them without an import cycle. Re-exported for every existing importer.
export { extractChoiceValue, extractSnowReference, extractStringValue };

export interface SnowReference {
  sysId: string;
  displayName: string;
}

/**
 * All fields shown on the "Basic Change Info" section of a SNow Change Request (step 3).
 * Standard SNow field names are noted as comments for reference when submitting the form.
 */
export interface ChgBasicInfo {
  category: string;           // SNow field: category   (e.g. software/hardware)
  changeType: string;         // SNow field: type        (normal/standard/emergency)
  environment: string;        // SNow field: u_environment, mapped on the Environments step.
  requestedBy: SnowReference; // SNow field: requested_by
  configItem: SnowReference;  // SNow field: cmdb_ci
  assignmentGroup: SnowReference; // SNow field: assignment_group
  assignedTo: SnowReference;      // SNow field: assigned_to
  changeManager: SnowReference;   // SNow field: change_manager
  tester: SnowReference;          // SNow field: u_tester
  serviceManager: SnowReference;  // SNow field: u_service_manager
  isExpedited: boolean;           // SNow field: u_expedited
}

/**
 * Assessment dropdown fields on the "Planning" tab of a SNow Change Request (step 4).
 * These are typically custom u_ fields; names here follow common enterprise conventions.
 */
export interface ChgPlanningAssessment {
  impact: string;                         // SNow field: impact (1/2/3)
  systemAvailabilityImplication: string;  // SNow field: u_availability_impact
  hasBeenTested: string;                  // SNow field: u_change_tested
  impactedPersonsAware: string;           // Legacy fallback for SNow field: u_impacted_persons_aware
  hasBeenPerformedPreviously: string;     // SNow field: u_performed_previously
  successProbability: string;             // SNow field: u_success_probability
  canBeBackedOut: string;                 // SNow field: u_can_be_backed_out
}

/**
 * Long-form text fields on the "Planning" tab of a SNow Change Request (step 4).
 * These are standard SNow change_request table fields.
 */
export interface ChgPlanningContent {
  implementationPlan: string; // SNow field: implementation_plan
  backoutPlan: string;        // SNow field: backout_plan
  testPlan: string;           // SNow field: test_plan
}

/**
 * User-configurable pieces for the generated CHG short description.
 * Final format: "Application - Team - Change Details".
 */
export interface ShortDescriptionConfig {
  application: string;
  team: string;
  changeDetailsOverride: string;
}

/**
 * A field discovered from a real ServiceNow CHG. The Configuration tab can pin
 * these exact API-name/value pairs when a ServiceNow instance uses custom fields
 * that are not part of the standard wizard.
 */
export interface InspectedSnowField {
  fieldName: string;
  displayValue: string;
  storedValue: string;
}

const EMPTY_VALUE = '';
const EMPTY_FETCH_ERROR = null;
const REQUIRED_FIELDS_MESSAGE = 'Project key and fix version are required.';
/** Shown when Create CHG is attempted with no environment enabled; environments are required. */
/** Human-readable labels for the three environment cards, used in validation messages. */
const ENVIRONMENT_LABEL_BY_KEY: Record<EnvironmentKey, string> = { rel: 'REL', prd: 'PRD', pfix: 'PFIX' };

/**
 * Lists every ENABLED environment whose planned end date is not after its planned start date.
 * ServiceNow rejects such a change with an unhelpful 403 (GH #282), so the wizard flags the
 * ordering before anything is submitted. Environments with either date blank are skipped —
 * requiring the dates at all remains ServiceNow's own concern.
 */
export function listEnvironmentDateOrderErrors(
  environments: Pick<CrgState, 'relEnvironment' | 'prdEnvironment' | 'pfixEnvironment'>,
): string[] {
  const environmentEntries: Array<[EnvironmentKey, EnvironmentConfig]> = [
    ['rel', environments.relEnvironment],
    ['prd', environments.prdEnvironment],
    ['pfix', environments.pfixEnvironment],
  ];

  const orderErrors: string[] = [];
  for (const [environmentKey, environmentConfig] of environmentEntries) {
    if (!environmentConfig.isEnabled) continue;
    if (!environmentConfig.plannedStartDate || !environmentConfig.plannedEndDate) continue;
    // datetime-local strings (YYYY-MM-DDTHH:mm) compare correctly as plain strings.
    if (environmentConfig.plannedEndDate <= environmentConfig.plannedStartDate) {
      orderErrors.push(
        `${ENVIRONMENT_LABEL_BY_KEY[environmentKey]}: the planned end date is on or before the planned start date — it must be after.`,
      );
    }
  }
  return orderErrors;
}

export const NO_ENABLED_ENVIRONMENT_MESSAGE =
  'Error: Enable at least one environment on the Environments step before creating a change request. No changes were created.';
const REQUIRED_JQL_MESSAGE = 'A JQL query is required.';
const FETCH_FAILURE_MESSAGE = 'Failed to fetch issues';
const DEFAULT_MAX_RESULTS = 100;
/** The Jira fields every CHG prompt reads from a story: summary, status, description and acceptance criteria. */
export const CRG_ISSUE_FIELD_LIST = 'summary,status,priority,issuetype,assignee,description,customfield_10200';
const CTASK_DEFAULT_SHORT_DESCRIPTION = 'Change task';
const AUTO_IMPLEMENTATION_CTASK_PREFIX = 'Enrollment - AWS';
const AUTO_TECHNICAL_CHECKOUT_CTASK_SHORT_DESCRIPTION = 'Technical Checkout';
const ENVIRONMENT_SUBMISSION_ORDER: EnvironmentKey[] = ['rel', 'prd', 'pfix'];
const AUTO_TECHNICAL_CHECKOUT_CTASK_DESCRIPTION = [
  'Objective:',
  'Validate the technical integrity and health of the live environment following a code promotion using CLI tools and GitHub deployment history.',
  '',
  'Tasks:',
  '',
  'Version Verification: Confirm the active environment is running the correct build by checking GitHub deployment tags or querying a /version endpoint.',
  '',
  'Service Health Checks: Use console tools or cURL to probe production endpoints and verify core services return 200 OK.',
  '',
  'Database Write Validation: Verify migration scripts executed successfully and that new records are being written correctly.',
  '',
  'Log & Error Monitoring: Review real-time application logs for anomalies, exceptions, or connection timeouts immediately following traffic shift.',
  '',
  'Success Criteria:',
  'Deployment is technically verified when the system version is confirmed, database connectivity is stable, and logs show zero critical errors post-launch.',
].join('\n');
const CTASK_CLONE_FIELDS = [
  'number', 'short_description', 'description', 'assignment_group', 'assigned_to',
  'planned_start_date', 'planned_end_date', 'close_notes', 'change_task_type',
].join(',');
// Upper bound on how many of a cloned CHG's change tasks to copy. A single change never
// realistically has more tasks than this, so it doubles as a safety cap on the query.
const CLONED_CTASK_FETCH_LIMIT = 100;
const SNOW_DATE_TIME_INPUT_PATTERN = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::\d{2})?/;
const INSPECTED_FIELD_SKIP_LIST = new Set([
  'sys_id', 'sys_created_by', 'sys_created_on', 'sys_updated_by', 'sys_updated_on',
  'sys_class_name', 'sys_domain', 'sys_mod_count', 'sys_tags', 'watch_list', 'work_notes_list',
  'number', 'short_description', 'description', 'justification', 'risk_impact_analysis', 'u_conflict_resolution',
  'category', 'type', 'u_environment', 'requested_by', 'cmdb_ci', 'assignment_group',
  'assigned_to', 'change_manager', 'u_tester', 'u_service_manager', 'u_expedited',
  'impact', 'u_availability_impact', 'u_change_tested', 'u_impacted_persons_aware',
  'u_performed_previously', 'u_success_probability', 'u_can_be_backed_out',
  'implementation_plan', 'backout_plan', 'test_plan', 'planned_start_date', 'planned_end_date',
]);

// The default draft slot lives in crgStorageKeys.ts as CRG_WIZARD_STORAGE_KEY; a rebuild
// (feature 033) overrides it per change — see the storageKey option on useCrgState.
const SHORT_DESCRIPTION_CONFIG_STORAGE_KEY = 'ntbx-crg-short-description-config';
const CHANGE_MANAGER_ALIAS_FIELD_NAMES = ['change_manager', 'u_change_manager'] as const;
const USER_LOOKUP_RESULT_FIELDS = 'sys_id';
const PLANNING_ASSESSMENT_ALIAS_FIELD_NAMES_BY_STATE_KEY: Record<keyof ChgPlanningAssessment, readonly string[]> = {
  impact: ['u_impact', 'impact'],
  systemAvailabilityImplication: ['u_implications_of_system_availability', 'u_availability_impact'],
  hasBeenTested: ['u_has_this_change_been_tested', 'u_change_tested'],
  impactedPersonsAware: ['u_are_impacted_persons_aware_prepared_for_test_checkout', 'u_impacted_persons_aware'],
  hasBeenPerformedPreviously: ['u_has_change_been_performed_previously', 'u_performed_previously'],
  successProbability: ['u_assessment_of_success_probability', 'u_success_probability'],
  canBeBackedOut: ['u_can_change_be_backed_out', 'u_can_be_backed_out'],
};
const PLANNING_CONTENT_ALIAS_FIELD_NAMES_BY_STATE_KEY: Record<keyof ChgPlanningContent, readonly string[]> = {
  implementationPlan: ['implementation_plan'],
  backoutPlan: ['backout_plan'],
  testPlan: ['test_plan'],
};

// All reference field lookup fields requested when cloning a CHG from SNow.
// A blank SNow reference used as a default value for all reference fields.
const EMPTY_SNOW_REFERENCE: SnowReference = { sysId: '', displayName: '' };

function createDefaultEnvironmentConfig(): EnvironmentConfig {
  return {
    isEnabled: false,
    plannedStartDate: EMPTY_VALUE,
    plannedEndDate: EMPTY_VALUE,
    configItem: { ...EMPTY_SNOW_REFERENCE },
    impactedPersonsAware: EMPTY_VALUE,
    snowEnvironmentValue: EMPTY_VALUE,
  };
}

function createDefaultChgBasicInfo(): ChgBasicInfo {
  return {
    category:        EMPTY_VALUE,
    changeType:      EMPTY_VALUE,
    environment:     EMPTY_VALUE,
    requestedBy:     { ...EMPTY_SNOW_REFERENCE },
    configItem:      { ...EMPTY_SNOW_REFERENCE },
    assignmentGroup: { ...EMPTY_SNOW_REFERENCE },
    assignedTo:      { ...EMPTY_SNOW_REFERENCE },
    changeManager:   { ...EMPTY_SNOW_REFERENCE },
    tester:          { ...EMPTY_SNOW_REFERENCE },
    serviceManager:  { ...EMPTY_SNOW_REFERENCE },
    isExpedited:     false,
  };
}

function createDefaultChgPlanningAssessment(): ChgPlanningAssessment {
  return {
    impact:                        EMPTY_VALUE,
    systemAvailabilityImplication: EMPTY_VALUE,
    hasBeenTested:                 EMPTY_VALUE,
    impactedPersonsAware:          EMPTY_VALUE,
    hasBeenPerformedPreviously:    EMPTY_VALUE,
    successProbability:            EMPTY_VALUE,
    canBeBackedOut:                EMPTY_VALUE,
  };
}

function createDefaultChgPlanningContent(): ChgPlanningContent {
  return {
    implementationPlan: EMPTY_VALUE,
    backoutPlan:        EMPTY_VALUE,
    testPlan:           EMPTY_VALUE,
  };
}

function createDefaultShortDescriptionConfig(): ShortDescriptionConfig {
  return {
    application: EMPTY_VALUE,
    team: EMPTY_VALUE,
    changeDetailsOverride: EMPTY_VALUE,
  };
}

function loadShortDescriptionConfigFromStorage(): ShortDescriptionConfig {
  try {
    const storedJson = localStorage.getItem(SHORT_DESCRIPTION_CONFIG_STORAGE_KEY);
    if (!storedJson) {
      return createDefaultShortDescriptionConfig();
    }
    const parsedConfig = JSON.parse(storedJson) as Partial<ShortDescriptionConfig>;
    return mergeShortDescriptionConfig(createDefaultShortDescriptionConfig(), parsedConfig as ShortDescriptionConfig);
  } catch {
    return createDefaultShortDescriptionConfig();
  }
}

function saveShortDescriptionConfigToStorage(shortDescriptionConfig: ShortDescriptionConfig): void {
  try {
    localStorage.setItem(SHORT_DESCRIPTION_CONFIG_STORAGE_KEY, JSON.stringify(shortDescriptionConfig));
  } catch {
    // Best-effort persistence only — CHG generation still works when storage is unavailable.
  }
}

function resolveTemplateShortDescriptionValue(
  templateValue: string | undefined,
  fallbackValue: string,
): string {
  if (typeof templateValue !== 'string') {
    return fallbackValue;
  }
  return templateValue.trim() ? templateValue : fallbackValue;
}

function mergeShortDescriptionConfig(
  currentConfig: ShortDescriptionConfig,
  templateConfig: ShortDescriptionConfig | undefined,
): ShortDescriptionConfig {
  if (!templateConfig) {
    return currentConfig;
  }

  return {
    application: resolveTemplateShortDescriptionValue(templateConfig.application, currentConfig.application),
    team: resolveTemplateShortDescriptionValue(templateConfig.team, currentConfig.team),
    changeDetailsOverride: resolveTemplateShortDescriptionValue(
      templateConfig.changeDetailsOverride,
      currentConfig.changeDetailsOverride,
    ),
  };
}

/**
 * A saved set of CHG field values that can be applied with a single click.
 * Stores all dropdown selections and planning content so repeat changes
 * (e.g. the same team's recurring release) don't need to be re-entered each time.
 */
export interface CrgTemplate {
  id: string;
  name: string;
  createdAt: string;
  /** Optional for backward compatibility with templates saved before short-description config was added. */
  shortDescriptionConfig?: ShortDescriptionConfig;
  chgBasicInfo: ChgBasicInfo;
  chgPlanningAssessment: ChgPlanningAssessment;
  chgPlanningContent: ChgPlanningContent;
  /** Optional for backward compatibility with templates saved before custom SNow field pins. */
  customSnowFields?: Record<string, string>;
  /** Optional for backward compatibility with templates saved before environment scheduling was added. */
  relEnvironment?: EnvironmentConfig;
  prdEnvironment?: EnvironmentConfig;
  pfixEnvironment?: EnvironmentConfig;
  /**
   * IDs of the CTASK templates linked to this CHG template. Applying the CHG
   * template auto-stages these CTASKs so they are created with the change.
   * Optional for backward compatibility with templates saved before linking existed.
   */
  ctaskTemplateIds?: string[];
  /**
   * When true, creating the CHG updates the CTASKs ServiceNow auto-generated (one per
   * staged CTASK, paired by list order) and only creates new records for the staged
   * CTASKs beyond the auto-generated count — instead of always creating new ones.
   * Used for teams whose change process auto-spawns CTASKs. Optional/false by default.
   */
  reconcileAutoCtasks?: boolean;
}

/** How a task runs against the others: after the one before it, on stand-by for the whole window, or at the same time as another. */
export type TaskRunMode = 'inOrder' | 'wholeWindow' | 'alongside';

/** Where a task sits in its change's window (GH #475: some tasks run in parallel, some are only for awareness, some wait for a time). */
export interface TaskTimelinePlacement {
  runMode: TaskRunMode;
  /** For 'alongside': the short description of the task it runs with (a title survives copying a template; an id does not). */
  alongsideTaskTitle?: string;
  /** The earliest the task may start, "HH:mm" on the window's own clock; absent or blank for none. */
  notBeforeTime?: string;
}

/**
 * Reusable ServiceNow Change Task template.
 * These templates become CTASK records linked to a CHG during creation or append flows.
 */
export interface CtaskTemplate {
  id: string;
  name: string;
  createdAt: string;
  shortDescription: string;
  description: string;
  assignmentGroup: SnowReference;
  assignedTo: SnowReference;
  plannedStartDate: string;
  plannedEndDate: string;
  closeNotes: string;
  /**
   * The ServiceNow change_task_type value ("planning", "implementation", "testing", …), picked from ServiceNow's
   * own choice list. Optional because templates saved before it existed carry none; then ServiceNow's default applies.
   */
  changeTaskType?: string;
  /**
   * When the CTASK runs, relative to its change: minutes after the change starts, and how long it runs. A
   * template is reused across changes, so this is placed onto each change's window instead of fixed dates.
   * Blank means "with the change" / "to the change's end".
   */
  startOffsetMinutes?: string;
  durationMinutes?: string;
  /**
   * How long implementation, post-deployment validation and backout are each expected to take. Optional because
   * templates saved before the CAB asked for these carry none; every read goes through normalizeEstimates.
   */
  durationEstimates?: DurationEstimates;
  /**
   * Where the SNow Wizard places the task in its change's window: one after another (the default), on stand-by across
   * the whole window, or alongside another task, and never before a stated time. Optional: absent means one after another.
   */
  timelinePlacement?: TaskTimelinePlacement;
  /**
   * When a queued CTASK was auto-staged from a CHG template's link, this records
   * the source CTASK-template id so re-applying the same template does not stack
   * duplicate copies. Absent on saved templates and manually added CTASKs.
   */
  sourceTemplateId?: string;
  /**
   * Which environments' changes this task goes on (the SNow Wizard raises one change per environment). Absent means
   * every environment the change uses. Toolbox's own create ignores it unless a CTASK environment plan is passed.
   */
  environmentKeys?: PlanEnvironmentKey[];
}

/** Editable CTASK fields stored in a reusable template before ids and metadata are assigned. */
export type CtaskTemplateData = Omit<CtaskTemplate, 'id' | 'name' | 'createdAt'>;

export interface ChgSubmissionDebug {
  operation: 'create' | 'update';
  targetChgNumber: string;
  requestPayloadJson: string;
  operationResponseJson: string;
  verificationRecordJson: string;
  mismatchMessages: string[];
}

/**
 * Shape stored in localStorage — identical to CrgState minus transient/computed fields.
 * `selectedIssueKeys` is stored as a plain array because Set is not JSON-serialisable.
 */
type PersistedCrgState = Omit<
  CrgState,
  'availableFixVersions' | 'isFetchingIssues' | 'fetchError' | 'fetchNotice' |
  'isCloning' | 'cloneError' | 'isSubmitting' | 'submitResult' | 'submissionDebug' | 'selectedIssueKeys'
> & {
  selectedIssueKeys: string[];
};

export interface CrgState {
  currentStep: CrgStep;
  fetchMode: FetchMode;
  projectKey: string;
  fixVersion: string;
  /** Raw JQL entered by the user when fetchMode is 'jql'. */
  customJql: string;
  availableFixVersions: string[];
  fetchedIssues: JiraIssue[];
  selectedIssueKeys: Set<string>;
  isFetchingIssues: boolean;
  fetchError: string | null;
  /** Outcome of the last additive fetch (e.g. "Added 2 issue(s)…"); null when not applicable. */
  fetchNotice: string | null;
  /** CHG number the user wants to pre-fill from (e.g. "CHG0001234"). */
  cloneChgNumber: string;
  isCloning: boolean;
  cloneError: string | null;
  // Step 3: Basic Change Info
  chgBasicInfo: ChgBasicInfo;
  // Step 4: Generated / editable content
  generatedShortDescription: string;
  generatedDescription: string;
  generatedJustification: string;
  generatedRiskImpact: string;
  /** SNow field: u_conflict_resolution ("Conflict Resolution"); starts with the team's standard wording. */
  generatedConflictResolution: string;
  shortDescriptionConfig: ShortDescriptionConfig;
  // Step 4: Planning assessment dropdowns
  chgPlanningAssessment: ChgPlanningAssessment;
  // Step 4: Planning long-form text areas
  chgPlanningContent: ChgPlanningContent;
  /** Exact SNow API fields pinned from Configuration for instance-specific payload parity. */
  customSnowFields: Record<string, string>;
  /** Full readable field list from the most recently loaded CHG. */
  inspectedSnowFields: InspectedSnowField[];
  // Step 5: Environment schedule
  relEnvironment: EnvironmentConfig;
  prdEnvironment: EnvironmentConfig;
  pfixEnvironment: EnvironmentConfig;
  /** CTASKs selected from templates and queued for CHG creation or append. */
  changeTasks: CtaskTemplate[];
  /** IDs of CTASK templates linked to the current CHG template (the editable link set). */
  ctaskTemplateIds: string[];
  /** When true, reconcile staged CTASKs with ServiceNow's auto-created ones on CHG create. */
  reconcileAutoCtasks: boolean;
  /** The CTASK order of operations planned with AI Assist before create — each new change's tasks are dated from it. */
  ctaskTimelinePlan: CtaskTimelinePlanStep[];
  isSubmitting: boolean;
  submitResult: string | null;
  submissionDebug: ChgSubmissionDebug | null;
}

interface CrgActions {
  setFetchMode: (fetchMode: FetchMode) => void;
  setProjectKey: (projectKey: string) => void;
  setFixVersion: (fixVersion: string) => void;
  setCustomJql: (customJql: string) => void;
  fetchIssues: () => Promise<void>;
  /** Runs the active fetch mode's search and APPENDS the results, never discarding loaded issues. */
  addIssues: () => Promise<void>;
  toggleIssueSelection: (issueKey: string) => void;
  selectAllIssues: (shouldSelectAllIssues: boolean) => void;
  generateDocs: () => void;
  updateGeneratedField: (fieldName: GeneratedFieldKey, value: string) => void;
  setShortDescriptionConfig: (update: Partial<ShortDescriptionConfig>) => void;
  setChgBasicInfo: (update: Partial<ChgBasicInfo>) => void;
  setChgPlanningAssessment: (update: Partial<ChgPlanningAssessment>) => void;
  setChgPlanningContent: (update: Partial<ChgPlanningContent>) => void;
  pinCustomSnowField: (fieldName: string, fieldValue: string) => void;
  removeCustomSnowField: (fieldName: string) => void;
  setCloneChgNumber: (chgNumber: string) => void;
  /** Fetches a SNow CHG by number and pre-populates all form fields with its values. */
  cloneFromChg: () => Promise<void>;
  /** Lays an already-fetched CHG onto this draft without leaving the current step (the template editor's "edit first"). */
  loadChgSnapshot: (chgSnapshot: ChgSnapshot) => void;
  /**
   * Applies a saved template's field values to the current form state. When the
   * template links CTASK templates, the matching entries from availableCtaskTemplates
   * are auto-staged into the change-task list (pre-filled, still editable).
   */
  applyTemplate: (template: CrgTemplate, availableCtaskTemplates?: CtaskTemplate[]) => void;
  addChangeTask: (template: CtaskTemplate) => void;
  /** Adds Jira issues already read to the loaded list, selected (SNow Wizard: the issues an existing change names). */
  adoptIssues: (issues: JiraIssue[]) => void;
  removeChangeTask: (taskId: string) => void;
  /** Edits a staged CTASK in place — the list is editable, not just add-and-delete. */
  updateChangeTask: (taskId: string, taskData: CtaskTemplateData) => void;
  /** Copies a staged CTASK directly beneath itself, for the near-identical task next door. */
  duplicateChangeTask: (taskId: string) => void;
  /** Moves a staged CTASK one place up (-1) or down (+1); the order is the order tasks are written in. */
  moveChangeTask: (taskId: string, offset: -1 | 1) => void;
  /** Sets which CTASK templates are linked to the CHG template currently being edited. */
  setLinkedCtaskTemplateIds: (ctaskTemplateIds: string[]) => void;
  /** Toggles whether CHG creation reconciles staged CTASKs with auto-created ones. */
  setReconcileAutoCtasks: (reconcileAutoCtasks: boolean) => void;
  /** Keeps the CTASK timeline planned with AI Assist, for the change about to be created. */
  setCtaskTimelinePlan: (ctaskTimelinePlan: CtaskTimelinePlanStep[]) => void;
  appendTasksToExistingChg: (chgNumber: string) => Promise<void>;
  updateExistingChg: (chgNumber: string, options?: UpdateExistingChgOptions) => Promise<void>;
  cloneCtaskTemplate: (ctaskNumber: string) => Promise<CtaskTemplateData>;
  updateEnvironment: (environmentKey: EnvironmentKey, update: Partial<EnvironmentConfig>) => void;
  goToStep: (step: CrgStep) => void;
  reset: () => void;
  /** POSTs all CHG fields to ServiceNow and stores the resulting CHG number. */
  createChg: (environmentValueByKey?: EnvironmentValueByKey, options?: CreateChgOptions) => Promise<void>;
}

/** Options accepted when creating changes. Every one is optional; leaving them out keeps today's behaviour. */
export interface CreateChgOptions {
  /**
   * Which staged CTASKs belong on which environment's change (SNow Wizard, spec 040). Absent ⇒ every staged CTASK
   * is created on every environment's change, exactly as before.
   */
  ctaskEnvironmentPlan?: CtaskEnvironmentPlan;
  /**
   * Overrides the draft's own reconcile preference for this create: true makes each environment's staged CTASKs
   * update the ones ServiceNow made by itself (paired in list order) and create only the rest. Absent ⇒ the
   * draft's `reconcileAutoCtasks` decides, exactly as before.
   */
  reconcileAutoCtasks?: boolean;
  /**
   * Keeps the draft after a successful create instead of clearing it for the next change. The SNow Wizard creates its
   * changes part-way through a job and goes on writing them (spec 040, create-first), so clearing would wipe the job.
   * Absent ⇒ the draft is cleared, exactly as before.
   */
  shouldKeepDraft?: boolean;
}

/** Options accepted by the CRG state hook. */
export interface UseCrgStateOptions {
  /**
   * Which localStorage slot holds this instance's draft. Defaults to the Create wizard's slot.
   * A rebuild passes a per-change slot so it neither inherits nor overwrites the wizard's draft.
   */
  storageKey?: string;
}

/** Options accepted when updating a change that already exists. */
export interface UpdateExistingChgOptions {
  /**
   * True when the update is a full rebuild rather than a manual field patch. A rebuild replaces
   * the whole change, so it is held to the stricter one-environment rule and clears its draft
   * once the write succeeds.
   */
  isRebuild?: boolean;
}

interface AutoCreatedChangeTaskRecord {
  sys_id: unknown;
  number?: unknown;
}

interface ChangeSubmissionTarget {
  environmentKey: EnvironmentKey | null;
  environmentLabel: string | null;
  environmentValue: string;
  configItem: SnowReference;
  impactedPersonsAware: string;
  plannedStartDate: string;
  plannedEndDate: string;
}

interface CreatedChangeRecord {
  environmentLabel: string | null;
  changeNumber: string;
  /** The change's record id and environment — the PRBs its issues mention are linked to the Production one. */
  changeSysId?: string;
  environmentKey?: EnvironmentKey | null;
  /** The planned outage created with a Production change. */
  outageNumber?: string;
  /** Why a Production change's outage could not be created — the change itself still was. */
  outageFailure?: string;
  /** Why the change's CTASKs could not be dated — the change and its tasks still exist. */
  timelineFailure?: string;
}

/**
 * Dates the new change's CTASKs back to back from its planned start: the AI-planned order and minutes when there
 * is a plan, else each task's own estimates. A failure is returned, not thrown — the change exists either way, and
 * the timeline can still be planned on Modify's Review & Save.
 */
async function dateCreatedChangeTasks(
  changeSysId: string,
  changeSubmissionTarget: ChangeSubmissionTarget,
  ctaskTimelinePlan: readonly CtaskTimelinePlanStep[],
): Promise<Pick<CreatedChangeRecord, 'timelineFailure'>> {
  const windowStartUtc = toFormUtcFromApi(formatSnowDateTimeForApi(changeSubmissionTarget.plannedStartDate));
  if (windowStartUtc === '') {
    return {};
  }
  try {
    const schedule = scheduleCreatedCtasks(await fetchReviewedCtasks(changeSysId), ctaskTimelinePlan, windowStartUtc);
    for (const scheduledTask of schedule) {
      await saveCtaskPlannedDates(scheduledTask.ctask, scheduledTask.startUtc, scheduledTask.endUtc);
    }
    return {};
  } catch (unknownError) {
    return { timelineFailure: unknownError instanceof Error ? unknownError.message : 'ServiceNow did not take the dates' };
  }
}

// Production changes are approved only with an outage record, so they are created with a planned one.
const PRODUCTION_OUTAGE_ENVIRONMENT_KEYS = new Set(['prd', 'pfix']);

/**
 * Creates the planned outage for a Production change, on that change's CI and window. A failure is returned, not
 * thrown: the change exists either way, and the outage can still be created from Modify's Review & Save.
 */
async function createOutageForProductionChange(
  changeSysId: string,
  changeSubmissionTarget: ChangeSubmissionTarget,
  shortDescription: string,
): Promise<Pick<CreatedChangeRecord, 'outageNumber' | 'outageFailure'>> {
  if (!PRODUCTION_OUTAGE_ENVIRONMENT_KEYS.has(changeSubmissionTarget.environmentKey ?? '')) {
    return {};
  }
  try {
    const outageNumber = await createPlannedOutage({
      changeSysId,
      configItemSysId: changeSubmissionTarget.configItem.sysId,
      shortDescription,
      plannedStartUtc: formatSnowDateTimeForApi(changeSubmissionTarget.plannedStartDate),
      plannedEndUtc: formatSnowDateTimeForApi(changeSubmissionTarget.plannedEndDate),
    });
    return { outageNumber: outageNumber || 'created' };
  } catch (unknownError) {
    return { outageFailure: unknownError instanceof Error ? unknownError.message : 'ServiceNow did not create it' };
  }
}

/**
 * Returns a clean default state — no data carried over from any previous session.
 * Used when the user explicitly resets the wizard.
 */
function createDefaultCrgState(): CrgState {
  return {
    currentStep: 1,
    fetchMode: 'project',
    projectKey: EMPTY_VALUE,
    fixVersion: EMPTY_VALUE,
    customJql: EMPTY_VALUE,
    availableFixVersions: [],
    fetchedIssues: [],
    selectedIssueKeys: new Set<string>(),
    isFetchingIssues: false,
    fetchError: EMPTY_FETCH_ERROR,
    fetchNotice: null,
    cloneChgNumber: EMPTY_VALUE,
    isCloning: false,
    cloneError: null,
    chgBasicInfo: createDefaultChgBasicInfo(),
    generatedShortDescription: EMPTY_VALUE,
    generatedDescription: EMPTY_VALUE,
    generatedJustification: EMPTY_VALUE,
    generatedRiskImpact: EMPTY_VALUE,
    generatedConflictResolution: DEFAULT_CONFLICT_RESOLUTION_TEXT,
    shortDescriptionConfig: loadShortDescriptionConfigFromStorage(),
    chgPlanningAssessment: createDefaultChgPlanningAssessment(),
    chgPlanningContent: createDefaultChgPlanningContent(),
    customSnowFields: {},
    inspectedSnowFields: [],
    relEnvironment: createDefaultEnvironmentConfig(),
    prdEnvironment: createDefaultEnvironmentConfig(),
    pfixEnvironment: createDefaultEnvironmentConfig(),
    changeTasks: [],
    ctaskTemplateIds: [],
    reconcileAutoCtasks: false,
    ctaskTimelinePlan: [],
    isSubmitting: false,
    submitResult: null,
    submissionDebug: null,
  };
}

/**
 * Stages the CTASK templates linked to a CHG template into the change-task queue.
 *
 * Each linked template is appended as a fresh queued CTASK (its own runtime id) tagged
 * with `sourceTemplateId` so the same link is not staged twice. Already-staged links and
 * unresolved ids (a linked template the user has since deleted) are skipped, so the result
 * is the existing queue plus any newly linked CTASKs — pre-filled but fully editable.
 *
 * @param existingTasks          - CTASKs already queued in the form.
 * @param linkedCtaskTemplateIds - IDs the CHG template links to.
 * @param availableCtaskTemplates - The user's current CTASK templates to resolve ids against.
 * @returns The new change-task queue.
 */
function stageLinkedCtasks(
  existingTasks: CtaskTemplate[],
  linkedCtaskTemplateIds: string[],
  availableCtaskTemplates: CtaskTemplate[],
): CtaskTemplate[] {
  const alreadyStagedSourceIds = new Set(
    existingTasks.map((task) => task.sourceTemplateId).filter(Boolean) as string[],
  );

  const newlyStaged: CtaskTemplate[] = [];
  for (const ctaskTemplateId of linkedCtaskTemplateIds) {
    if (alreadyStagedSourceIds.has(ctaskTemplateId)) {
      continue; // this link is already in the queue — don't duplicate it
    }
    const sourceTemplate = availableCtaskTemplates.find((template) => template.id === ctaskTemplateId);
    if (!sourceTemplate) {
      continue; // linked template was deleted — nothing to stage
    }
    newlyStaged.push({ ...sourceTemplate, id: crypto.randomUUID(), sourceTemplateId: ctaskTemplateId });
  }

  return [...existingTasks, ...newlyStaged];
}

function mergeEnvironmentConfig(
  environmentConfig: Partial<EnvironmentConfig> | undefined,
): EnvironmentConfig {
  return {
    ...createDefaultEnvironmentConfig(),
    ...environmentConfig,
    configItem: {
      ...EMPTY_SNOW_REFERENCE,
      ...(environmentConfig?.configItem ?? {}),
    },
  };
}

/**
 * Restores a saved environment card without re-ticking its Enabled checkbox.
 *
 * Which environments a change targets is a decision that belongs to the change being written,
 * not to the browser. Carrying the tick across a reload made whichever environment was last
 * enabled look like a permanent default nobody could clear (user report: PFIX, the least-used
 * environment, arrived pre-selected every time). Everything the user typed — dates, config
 * item, SNow environment value — is still restored; only the tick starts clean.
 */
function restorePersistedEnvironmentConfig(
  environmentConfig: Partial<EnvironmentConfig> | undefined,
): EnvironmentConfig {
  return {
    ...mergeEnvironmentConfig(environmentConfig),
    isEnabled: false,
  };
}

/**
 * Reads persisted CRG progress from localStorage and converts stored arrays back to Sets.
 * Returns an empty object when nothing is stored or if the stored data is invalid.
 */
function loadPersistedCrgState(storageKey: string): Partial<CrgState> {
  try {
    const stored = localStorage.getItem(storageKey);
    if (!stored) return {};

    const parsed = JSON.parse(stored) as Partial<PersistedCrgState>;
    return {
      ...parsed,
      // Set is not JSON-serialisable — it is stored as a plain array and restored here.
      selectedIssueKeys: new Set<string>(parsed.selectedIssueKeys ?? []),
    };
  } catch {
    // Corrupted data or JSON.parse failure — start fresh rather than crashing.
    return {};
  }
}

/**
 * Creates the initial wizard state, merging clean defaults with any persisted progress.
 * Transient loading/error/result flags are always reset regardless of what was stored.
 */
function createInitialCrgState(storageKey: string): CrgState {
  const persisted = loadPersistedCrgState(storageKey);
  const persistedShortDescriptionConfig = loadShortDescriptionConfigFromStorage();
  return {
    ...createDefaultCrgState(),
    ...persisted,
    shortDescriptionConfig: mergeShortDescriptionConfig(
      persistedShortDescriptionConfig,
      persisted.shortDescriptionConfig,
    ),
    // Environment ticks never survive a reload — see restorePersistedEnvironmentConfig.
    relEnvironment: restorePersistedEnvironmentConfig(persisted.relEnvironment),
    prdEnvironment: restorePersistedEnvironmentConfig(persisted.prdEnvironment),
    pfixEnvironment: restorePersistedEnvironmentConfig(persisted.pfixEnvironment),
    // Always reset transient flags — these should not survive a page reload.
    availableFixVersions: [],
    isFetchingIssues: false,
    fetchError: EMPTY_FETCH_ERROR,
    isCloning: false,
    cloneError: null,
    isSubmitting: false,
    submitResult: null,
  };
}

// ── SNow field extraction helpers (used when cloning from an existing CHG) ──

function extractSnowReferenceFromFieldAliases(
  record: Record<string, unknown>,
  fieldAliases: readonly string[],
): SnowReference {
  for (const fieldAlias of fieldAliases) {
    const extractedReference = extractSnowReference(record[fieldAlias]);
    if (extractedReference.sysId || extractedReference.displayName) {
      return extractedReference;
    }
  }
  return { ...EMPTY_SNOW_REFERENCE };
}

function extractInspectableFieldValue(field: unknown): { displayValue: string; storedValue: string } {
  if (field && typeof field === 'object') {
    const snowField = field as Record<string, unknown>;
    const displayValue = String(snowField.display_value || snowField.value || EMPTY_VALUE).trim();
    const storedValue = String(snowField.value ?? EMPTY_VALUE).trim();
    return { displayValue, storedValue };
  }

  const fieldValue = field === null || field === undefined ? EMPTY_VALUE : String(field).trim();
  return { displayValue: fieldValue, storedValue: fieldValue };
}

function buildInspectedSnowFields(chgRecord: Record<string, unknown>): InspectedSnowField[] {
  return Object.entries(chgRecord)
    .filter(([fieldName, fieldValue]) => !INSPECTED_FIELD_SKIP_LIST.has(fieldName) && fieldValue !== null && fieldValue !== EMPTY_VALUE)
    .map(([fieldName, fieldValue]) => ({
      fieldName,
      ...extractInspectableFieldValue(fieldValue),
    }))
    .filter((inspectedField) => inspectedField.storedValue.length > 0 || inspectedField.displayValue.length > 0)
    .sort((leftField, rightField) => leftField.fieldName.localeCompare(rightField.fieldName));
}

function extractReferenceSysId(field: unknown): string {
  if (typeof field === 'string') return field;
  if (field && typeof field === 'object') {
    const snowField = field as Record<string, unknown>;
    return String(snowField.value ?? EMPTY_VALUE);
  }
  return EMPTY_VALUE;
}

/**
 * The change_task record for one staged CTASK. Its CI is always the change's, and its planned window is the
 * template's only when that sits inside the change's window (see ctaskParentDefaults.ts).
 */
function buildChangeTaskPayload(
  changeSysId: string,
  template: CtaskTemplate,
  changeDefaults: ChangeTaskDefaults = EMPTY_CHANGE_TASK_DEFAULTS,
): Record<string, unknown> {
  const ctaskPayload: Record<string, unknown> = {
    change_request:     changeSysId,
    short_description:  template.shortDescription || template.name || CTASK_DEFAULT_SHORT_DESCRIPTION,
  };
  const plannedWindow = resolveCtaskPlannedWindow(template, changeDefaults);

  // Every CTASK carries the estimated-duration block the CAB asks for, whether or not anyone filled it in —
  // an unestimated phase reads "not estimated", which is the question being asked rather than a silent gap.
  const describedWork = applyDurationBlock(
    template.description,
    normalizeEstimates(template.durationEstimates),
    plannedWindow.plannedStartDate,
    plannedWindow.plannedEndDate,
  );
  ctaskPayload.description = describedWork;
  if (changeDefaults.configItemSysId) ctaskPayload.cmdb_ci = changeDefaults.configItemSysId;
  if (template.changeTaskType) ctaskPayload.change_task_type = template.changeTaskType;
  if (template.assignmentGroup.sysId) ctaskPayload.assignment_group = template.assignmentGroup.sysId;
  if (template.assignedTo.sysId) ctaskPayload.assigned_to = template.assignedTo.sysId;
  if (plannedWindow.plannedStartDate) ctaskPayload.planned_start_date = formatSnowDateTimeForApi(plannedWindow.plannedStartDate);
  if (plannedWindow.plannedEndDate) ctaskPayload.planned_end_date = formatSnowDateTimeForApi(plannedWindow.plannedEndDate);
  if (template.closeNotes) ctaskPayload.close_notes = template.closeNotes;

  return ctaskPayload;
}

/**
 * Turns the value ServiceNow stores into the wall clock the operator should see.
 *
 * The Table API's internal value for a glide_date_time is UTC, and the form shows the operator's
 * own clock — so it is converted, not just reshaped. The two halves of this round trip have to move
 * the same amount in opposite directions; a fix to one alone would make loading a change and saving
 * it straight back shift its window every time.
 */
function normalizeSnowDateTimeForInput(field: unknown): string {
  const snowDateTime = extractChoiceValue(field) || extractStringValue(field);
  if (!snowDateTime) return EMPTY_VALUE;

  const dateTimeMatch = SNOW_DATE_TIME_INPUT_PATTERN.exec(snowDateTime);
  if (!dateTimeMatch) return snowDateTime;

  const utcInstant = new Date(`${dateTimeMatch[1]}T${dateTimeMatch[2]}:00Z`);
  if (Number.isNaN(utcInstant.getTime())) return snowDateTime;

  return formatLocalDateTimeInput(utcInstant);
}

/** Renders an instant as the `YYYY-MM-DDTHH:mm` a datetime-local input expects, in local time. */
function formatLocalDateTimeInput(instant: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${instant.getFullYear()}-${pad(instant.getMonth() + 1)}-${pad(instant.getDate())}`
    + `T${pad(instant.getHours())}:${pad(instant.getMinutes())}`;
}

// Matches the HTML datetime-local input shape (and tolerates a space separator or
// pre-existing seconds) so we can re-serialize it into ServiceNow's canonical format.
const SNOW_API_DATE_TIME_PATTERN = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2})?$/;

/**
 * Converts a date-time from the form's datetime-local format (e.g. "2026-07-02T14:00")
 * into the format the ServiceNow Table API expects for glide_date_time fields:
 * "YYYY-MM-DD HH:MM:SS" (space separator, seconds always present). Without this, the
 * API silently drops the value on insert, leaving Planned start/end date empty.
 *
 * The value is converted from the operator's local clock to UTC, because ServiceNow reads a bare
 * datetime as UTC and then displays it in the user's profile timezone. It used to be sent as typed,
 * which is why a change scheduled for 1pm showed up in ServiceNow at 9am — four hours adrift, and
 * invisible from inside Toolbox because the read path was unconverted in exactly the same way.
 *
 * Unrecognized or empty input passes through untouched so we never fabricate a date.
 */
export function formatSnowDateTimeForApi(inputValue: string): string {
  const trimmedValue = (inputValue || '').trim();
  if (!trimmedValue) return '';

  const dateTimeMatch = SNOW_API_DATE_TIME_PATTERN.exec(trimmedValue);
  if (!dateTimeMatch) return trimmedValue;

  const [, datePart, hoursAndMinutes, secondsPart] = dateTimeMatch;
  // The operator typed their own wall clock; ServiceNow reads a bare datetime as UTC and then
  // renders it in their profile timezone. Sending it unconverted is why a change scheduled for 1pm
  // appeared in ServiceNow at 9am (GH #375) — the value was never wrong, only never converted.
  const localInstant = new Date(`${datePart}T${hoursAndMinutes}${secondsPart || ':00'}`);
  if (Number.isNaN(localInstant.getTime())) {
    return `${datePart} ${hoursAndMinutes}${secondsPart || ':00'}`;
  }
  return localInstant.toISOString().slice(0, 19).replace('T', ' ');
}

function buildCtaskTemplateDataFromRecord(ctaskRecord: Record<string, unknown>): CtaskTemplateData {
  const recordDescription = extractStringValue(ctaskRecord.description);

  return {
    shortDescription: extractStringValue(ctaskRecord.short_description),
    description:      recordDescription,
    // A CTASK cloned out of ServiceNow carries its estimates only as text in the description; read them back so
    // re-submitting keeps the numbers an engineer already recorded instead of resetting them to "not estimated".
    durationEstimates: readEstimatesFromText(recordDescription),
    assignmentGroup:  extractSnowReference(ctaskRecord.assignment_group),
    assignedTo:       extractSnowReference(ctaskRecord.assigned_to),
    plannedStartDate: normalizeSnowDateTimeForInput(ctaskRecord.planned_start_date),
    plannedEndDate:   normalizeSnowDateTimeForInput(ctaskRecord.planned_end_date),
    closeNotes:       extractStringValue(ctaskRecord.close_notes),
    changeTaskType:   extractChoiceValue(ctaskRecord.change_task_type),
  };
}

/** What ServiceNow handed back for one created change_task, read off the POST response. */
export interface CreatedChangeTaskRecord {
  sysId: string;
  number: string;
  /** sys_id of the change ServiceNow actually stored on the task; '' when it was left detached. */
  changeRequestSysId: string;
}

/** One change_task as the attached-tasks read-back lists it. */
export interface AttachedChangeTaskRecord {
  sysId: string;
  number: string;
}

const CHANGE_TASK_TABLE_PATH = '/api/now/table/change_task';
/** The change_request fields a new CTASK inherits from: its CI and planned window. */
const CHANGE_TASK_DEFAULT_FIELDS = 'cmdb_ci,start_date,end_date';
/** A change carries a handful of tasks; this bound only guards against a runaway query. */
const ATTACHED_CHANGE_TASK_FETCH_LIMIT = 200;
/** How much of an unexpected reply to quote back when ServiceNow answered OK without a record. */
const UNEXPECTED_REPLY_PREVIEW_LENGTH = 200;

/** Returns the single record a Table API create/read reply carries, or null when it carries none. */
function readRecordFromTableReply(replyData: unknown): Record<string, unknown> | null {
  if (typeof replyData !== 'object' || replyData === null) return null;
  const replyRecord = (replyData as { result?: unknown }).result;
  if (typeof replyRecord !== 'object' || replyRecord === null || Array.isArray(replyRecord)) return null;
  return replyRecord as Record<string, unknown>;
}

/** Quotes the start of a reply that was not a record, so the operator can see what came back. */
function describeUnexpectedReply(replyData: unknown): string {
  const replyText = typeof replyData === 'string' ? replyData : JSON.stringify(replyData ?? null);
  return replyText.slice(0, UNEXPECTED_REPLY_PREVIEW_LENGTH);
}

/**
 * Creates one change_task under the given change and returns the record ServiceNow says it
 * created. A 2xx that carries no record (a sign-in page, an empty body) is an error, not a
 * success — the status code alone proved nothing (GH #377).
 *
 * @param changeSysId - sys_id of the change_request the task belongs to.
 * @param template    - The staged CTASK to create.
 * @param changeDefaults - The change's CI and planned window, which the task inherits.
 * @returns The created task's sys_id, number, and the change ServiceNow stored on it.
 */
export async function createChangeTask(
  changeSysId: string,
  template: CtaskTemplate,
  changeDefaults: ChangeTaskDefaults = EMPTY_CHANGE_TASK_DEFAULTS,
): Promise<CreatedChangeTaskRecord> {
  const replyData = await snowFetch<unknown>(
    CHANGE_TASK_TABLE_PATH,
    {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(buildChangeTaskPayload(changeSysId, template, changeDefaults)),
    },
  );

  const createdRecord = readRecordFromTableReply(replyData);
  if (!createdRecord) {
    throw new Error(
      'ServiceNow accepted the change_task request but returned no task record: '
      + describeUnexpectedReply(replyData),
    );
  }

  return {
    sysId:              extractReferenceSysId(createdRecord.sys_id),
    number:             extractStringValue(createdRecord.number),
    changeRequestSysId: extractReferenceSysId(createdRecord.change_request),
  };
}

/**
 * Creates one change_task record per staged CTASK under the given change.
 *
 * Shared by the CHG creation flows here and by Modify Change (GH #377), so both surfaces
 * write the identical payload — a CTASK added to an existing CHG must look exactly like
 * one created with a new CHG.
 *
 * @param changeSysId - sys_id of the change_request the tasks belong to.
 * @param templates   - The staged CTASKs, created in list order.
 * @param changeDefaults - The change's CI and planned window, which every task inherits.
 * @returns The number of tasks created.
 */
export async function createChangeTasks(
  changeSysId: string,
  templates: CtaskTemplate[],
  changeDefaults: ChangeTaskDefaults = EMPTY_CHANGE_TASK_DEFAULTS,
): Promise<number> {
  for (const template of templates) {
    await createChangeTask(changeSysId, template, changeDefaults);
  }

  return templates.length;
}

/**
 * Rewrites one change_task that already exists with a staged CTASK's values — the same payload a new task gets, so
 * an edited task carries the change's CI and a window inside the change's, exactly like one created with it.
 *
 * @param changeTaskSysId - sys_id of the change_task to rewrite.
 * @param changeSysId - sys_id of the change_request the task belongs to.
 * @param template - The staged CTASK holding the values to write.
 * @param changeDefaults - The change's CI and planned window, which the task inherits.
 */
export async function updateChangeTaskRecord(
  changeTaskSysId: string,
  changeSysId: string,
  template: CtaskTemplate,
  changeDefaults: ChangeTaskDefaults = EMPTY_CHANGE_TASK_DEFAULTS,
): Promise<void> {
  await patchChangeTaskBySysId(changeTaskSysId, buildChangeTaskPayload(changeSysId, template, changeDefaults));
}

/**
 * Lists the change_tasks ServiceNow itself says are attached to a change — the read-back that
 * turns "ServiceNow answered 201" into proof the task is on the change (GH #377).
 *
 * @param changeSysId - sys_id of the change_request to list tasks for.
 * @returns Each attached task's sys_id and number; empty when ServiceNow lists none.
 */
export async function fetchChangeTasksAttachedToChange(changeSysId: string): Promise<AttachedChangeTaskRecord[]> {
  const encodedQuery = encodeURIComponent(`change_request=${changeSysId}`);
  const replyData = await snowFetch<{ result?: unknown }>(
    `${CHANGE_TASK_TABLE_PATH}?sysparm_query=${encodedQuery}&sysparm_fields=sys_id,number&sysparm_limit=${ATTACHED_CHANGE_TASK_FETCH_LIMIT}`,
    { method: 'GET' },
  );
  const taskRecords = replyData?.result;
  if (!Array.isArray(taskRecords)) return [];

  return taskRecords.map((taskRecord) => {
    const taskFields = (taskRecord ?? {}) as Record<string, unknown>;
    return { sysId: extractReferenceSysId(taskFields.sys_id), number: extractStringValue(taskFields.number) };
  });
}

/**
 * Converts a ServiceNow change_task record into a staged CTASK ready for creation.
 * Used when cloning a CHG so the source change's tasks are reproduced and can overwrite
 * ServiceNow's auto-created CTASKs. The source CTASK number becomes the staged name so the
 * user recognizes each task on the review step.
 */
function buildStagedChangeTaskFromRecord(ctaskRecord: Record<string, unknown>): CtaskTemplate {
  const ctaskData = buildCtaskTemplateDataFromRecord(ctaskRecord);
  const sourceCtaskNumber = extractStringValue(ctaskRecord.number);
  return {
    ...ctaskData,
    id:        crypto.randomUUID(),
    name:      sourceCtaskNumber || ctaskData.shortDescription || CTASK_DEFAULT_SHORT_DESCRIPTION,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Fetches every change task belonging to the source CHG so a clone reproduces the change in full.
 * Copies all tasks regardless of state (a verbatim clone), ordered by creation time so the staged
 * list matches the original. Returns an empty list when the source CHG has no resolvable sys_id.
 *
 * @param sourceChgSysId - sys_id of the CHG being cloned.
 */
async function fetchClonedChangeTasks(sourceChgSysId: string): Promise<CtaskTemplate[]> {
  if (!sourceChgSysId) return [];

  const encodedQuery = encodeURIComponent(`change_request=${sourceChgSysId}^ORDERBYsys_created_on`);
  const responseData = await snowFetch<{ result: Record<string, unknown>[] }>(
    `/api/now/table/change_task?sysparm_query=${encodedQuery}&sysparm_fields=${CTASK_CLONE_FIELDS}&sysparm_display_value=all&sysparm_limit=${CLONED_CTASK_FETCH_LIMIT}`,
  );

  return (responseData?.result ?? []).map(buildStagedChangeTaskFromRecord);
}

/** The change's CI and planned window, read off a change_request row (UTC values become the form's local clock). */
function readChangeTaskDefaultsFromRecord(changeRecord: Record<string, unknown> | undefined): ChangeTaskDefaults {
  if (!changeRecord) return EMPTY_CHANGE_TASK_DEFAULTS;
  return {
    configItemSysId:  extractReferenceSysId(changeRecord.cmdb_ci),
    plannedStartDate: normalizeSnowDateTimeForInput(changeRecord.start_date),
    plannedEndDate:   normalizeSnowDateTimeForInput(changeRecord.end_date),
  };
}

/**
 * Reads the change's CI and planned window straight from the change record, so a CTASK added to an existing
 * change inherits them. A failed read gives no defaults rather than blocking the CTASK.
 */
export async function fetchChangeTaskDefaults(changeSysId: string): Promise<ChangeTaskDefaults> {
  try {
    const replyData = await snowFetch<unknown>(
      `/api/now/table/change_request/${encodeURIComponent(changeSysId)}?sysparm_fields=${CHANGE_TASK_DEFAULT_FIELDS}&sysparm_display_value=false`,
    );
    return readChangeTaskDefaultsFromRecord(readRecordFromTableReply(replyData) ?? undefined);
  } catch {
    return EMPTY_CHANGE_TASK_DEFAULTS;
  }
}

/** Finds a change by number with the CI and window its CTASKs inherit, in one read. */
async function fetchChangeTaskTargetByNumber(changeNumber: string): Promise<{ changeSysId: string; changeDefaults: ChangeTaskDefaults }> {
  const normalizedChangeNumber = changeNumber.trim().toUpperCase();
  const encodedQuery = encodeURIComponent(`number=${normalizedChangeNumber}`);
  const responseData = await snowFetch<{ result: Array<Record<string, unknown>> }>(
    `/api/now/table/change_request?sysparm_query=${encodedQuery}&sysparm_fields=sys_id,${CHANGE_TASK_DEFAULT_FIELDS}&sysparm_limit=1`,
  );
  const changeRecord = responseData.result[0];
  const changeSysId = extractReferenceSysId(changeRecord?.sys_id);
  if (!changeSysId) {
    throw new Error(`${normalizedChangeNumber} was not found in ServiceNow.`);
  }
  return { changeSysId, changeDefaults: readChangeTaskDefaultsFromRecord(changeRecord) };
}

async function fetchChangeSysIdByNumber(changeNumber: string): Promise<string> {
  const normalizedChangeNumber = changeNumber.trim().toUpperCase();
  const encodedQuery = encodeURIComponent(`number=${normalizedChangeNumber}`);
  const responseData = await snowFetch<{ result: Array<{ sys_id: unknown }> }>(
    `/api/now/table/change_request?sysparm_query=${encodedQuery}&sysparm_fields=sys_id&sysparm_limit=1`,
  );
  const changeSysId = extractReferenceSysId(responseData.result[0]?.sys_id);
  if (!changeSysId) {
    throw new Error(`${normalizedChangeNumber} was not found in ServiceNow.`);
  }
  return changeSysId;
}

function buildChangeRequestPayload(
  state: CrgState,
  changeSubmissionTarget: ChangeSubmissionTarget,
): Record<string, unknown> {
  const changeRequestPayload: Record<string, unknown> = {
    ...state.customSnowFields,
    short_description:    state.generatedShortDescription,
    description:          state.generatedDescription,
    justification:        state.generatedJustification,
    risk_impact_analysis: state.generatedRiskImpact,
  };
  if (state.generatedConflictResolution.trim()) changeRequestPayload[CONFLICT_RESOLUTION_FIELD_NAME] = state.generatedConflictResolution;

  if (state.chgBasicInfo.category)     changeRequestPayload.category      = state.chgBasicInfo.category;
  if (state.chgBasicInfo.changeType)   changeRequestPayload.type          = state.chgBasicInfo.changeType;
  if (changeSubmissionTarget.environmentValue)  changeRequestPayload.u_environment = changeSubmissionTarget.environmentValue;
  if (state.chgBasicInfo.isExpedited)  changeRequestPayload.u_expedited   = true;

  if (state.chgBasicInfo.requestedBy.sysId)     changeRequestPayload.requested_by      = state.chgBasicInfo.requestedBy.sysId;
  if (changeSubmissionTarget.configItem.sysId)  changeRequestPayload.cmdb_ci           = changeSubmissionTarget.configItem.sysId;
  if (state.chgBasicInfo.assignmentGroup.sysId) changeRequestPayload.assignment_group  = state.chgBasicInfo.assignmentGroup.sysId;
  if (state.chgBasicInfo.assignedTo.sysId)      changeRequestPayload.assigned_to       = state.chgBasicInfo.assignedTo.sysId;
  if (state.chgBasicInfo.tester.sysId)          changeRequestPayload.u_tester          = state.chgBasicInfo.tester.sysId;
  if (state.chgBasicInfo.serviceManager.sysId)  changeRequestPayload.u_service_manager = state.chgBasicInfo.serviceManager.sysId;
  // The change_request table exposes the requested change window as start_date/end_date
  // (the form labels them "Planned start/end date"). planned_start_date/planned_end_date
  // only exist on change_task, so writing them here is silently dropped by the Table API.
  // Values are reformatted to ServiceNow's "YYYY-MM-DD HH:MM:SS" so the API doesn't drop them.
  if (changeSubmissionTarget.plannedStartDate)  changeRequestPayload.start_date = formatSnowDateTimeForApi(changeSubmissionTarget.plannedStartDate);
  if (changeSubmissionTarget.plannedEndDate)    changeRequestPayload.end_date   = formatSnowDateTimeForApi(changeSubmissionTarget.plannedEndDate);

  if (state.chgPlanningAssessment.impact)                        changeRequestPayload.impact                  = state.chgPlanningAssessment.impact;
  if (state.chgPlanningAssessment.systemAvailabilityImplication) changeRequestPayload.u_availability_impact   = state.chgPlanningAssessment.systemAvailabilityImplication;
  if (state.chgPlanningAssessment.hasBeenTested)                 changeRequestPayload.u_change_tested         = state.chgPlanningAssessment.hasBeenTested;
  if (changeSubmissionTarget.impactedPersonsAware)               changeRequestPayload.u_impacted_persons_aware = changeSubmissionTarget.impactedPersonsAware;
  if (state.chgPlanningAssessment.hasBeenPerformedPreviously)    changeRequestPayload.u_performed_previously  = state.chgPlanningAssessment.hasBeenPerformedPreviously;
  if (state.chgPlanningAssessment.successProbability)            changeRequestPayload.u_success_probability    = state.chgPlanningAssessment.successProbability;
  if (state.chgPlanningAssessment.canBeBackedOut)                changeRequestPayload.u_can_be_backed_out     = state.chgPlanningAssessment.canBeBackedOut;

  // The change as a whole carries the same estimated-duration block, rolled up from its CTASKs and checked against
  // the window this submission is actually asking for — so the approver sees on the CHG what they asked each CTASK
  // to state, without anyone typing a second set of numbers that could disagree with the first.
  const implementationPlanWithDurations = applyDurationBlock(
    state.chgPlanningContent.implementationPlan,
    rollUpEstimates(state.changeTasks.map((changeTask) => changeTask.durationEstimates)),
    changeSubmissionTarget.plannedStartDate,
    changeSubmissionTarget.plannedEndDate,
  );
  changeRequestPayload.implementation_plan = implementationPlanWithDurations;
  if (state.chgPlanningContent.backoutPlan)        changeRequestPayload.backout_plan        = state.chgPlanningContent.backoutPlan;
  if (state.chgPlanningContent.testPlan)           changeRequestPayload.test_plan           = state.chgPlanningContent.testPlan;
  applyDynamicPlanningAliasValues(
    changeRequestPayload,
    state,
    changeSubmissionTarget.impactedPersonsAware,
    implementationPlanWithDurations,
  );

  return changeRequestPayload;
}

function serializeDebugValue(debugValue: unknown): string {
  try {
    return JSON.stringify(debugValue, null, 2);
  } catch {
    return String(debugValue);
  }
}

async function fetchChangeRecordByNumber(changeNumber: string): Promise<Record<string, unknown> | null> {
  const normalizedChangeNumber = changeNumber.trim().toUpperCase();
  const encodedQuery = encodeURIComponent(`number=${normalizedChangeNumber}`);
  const responseData = await snowFetch<{ result?: unknown }>(
    `/api/now/table/change_request?sysparm_query=${encodedQuery}&sysparm_limit=1&sysparm_display_value=all`,
  );

  if (!Array.isArray(responseData.result)) {
    return null;
  }
  const matchedChangeRecord = responseData.result[0];
  return matchedChangeRecord && typeof matchedChangeRecord === 'object'
    ? matchedChangeRecord as Record<string, unknown>
    : null;
}

function areNormalizedValuesEqual(leftValue: string, rightValue: string): boolean {
  return leftValue.trim().toLowerCase() === rightValue.trim().toLowerCase();
}

function resolveRecordFieldValue(record: Record<string, unknown>, fieldAliases: readonly string[]): string {
  for (const fieldAlias of fieldAliases) {
    const resolvedChoiceValue = extractChoiceValue(record[fieldAlias]);
    if (resolvedChoiceValue.trim()) {
      return resolvedChoiceValue.trim();
    }
  }
  return EMPTY_VALUE;
}

/** Resolves a cloned long-text planning field by trying each alias and taking the first populated one. */
function resolveRecordTextFieldValue(record: Record<string, unknown>, fieldAliases: readonly string[]): string {
  for (const fieldAlias of fieldAliases) {
    const resolvedTextValue = extractStringValue(record[fieldAlias]);
    if (resolvedTextValue.trim()) {
      return resolvedTextValue;
    }
  }
  return EMPTY_VALUE;
}

/**
 * Reads every planning-assessment choice from a cloned CHG using each field's known aliases.
 * The submit side writes the value to all aliases, but instances differ on which column actually
 * exists, so the clone must try each alias and take the first populated one — otherwise a value
 * stored under the non-default alias silently drops on clone.
 */
function buildClonedPlanningAssessment(chgRecord: Record<string, unknown>): ChgPlanningAssessment {
  const clonedAssessment = {} as ChgPlanningAssessment;
  for (const [assessmentKey, fieldAliases] of Object.entries(PLANNING_ASSESSMENT_ALIAS_FIELD_NAMES_BY_STATE_KEY)) {
    clonedAssessment[assessmentKey as keyof ChgPlanningAssessment] = resolveRecordFieldValue(chgRecord, fieldAliases);
  }
  return clonedAssessment;
}

/** Reads every planning-content text area from a cloned CHG using each field's known aliases. */
function buildClonedPlanningContent(chgRecord: Record<string, unknown>): ChgPlanningContent {
  const clonedContent = {} as ChgPlanningContent;
  for (const [contentKey, fieldAliases] of Object.entries(PLANNING_CONTENT_ALIAS_FIELD_NAMES_BY_STATE_KEY)) {
    clonedContent[contentKey as keyof ChgPlanningContent] = resolveRecordTextFieldValue(chgRecord, fieldAliases);
  }
  return clonedContent;
}

function buildSubmissionMismatchMessages(state: CrgState, verifiedChangeRecord: Record<string, unknown>): string[] {
  const mismatchMessages: string[] = [];
  const expectedPlanningAssessmentValues: Record<keyof ChgPlanningAssessment, string> = {
    impact: state.chgPlanningAssessment.impact,
    systemAvailabilityImplication: state.chgPlanningAssessment.systemAvailabilityImplication,
    hasBeenTested: state.chgPlanningAssessment.hasBeenTested,
    impactedPersonsAware: readPrimaryChangeSubmissionTarget(state).impactedPersonsAware,
    hasBeenPerformedPreviously: state.chgPlanningAssessment.hasBeenPerformedPreviously,
    successProbability: state.chgPlanningAssessment.successProbability,
    canBeBackedOut: state.chgPlanningAssessment.canBeBackedOut,
  };

  for (const [planningAssessmentKey, fieldAliases] of Object.entries(PLANNING_ASSESSMENT_ALIAS_FIELD_NAMES_BY_STATE_KEY)) {
    const expectedValue = expectedPlanningAssessmentValues[planningAssessmentKey as keyof ChgPlanningAssessment].trim();
    if (!expectedValue) {
      continue;
    }
    const actualValue = resolveRecordFieldValue(verifiedChangeRecord, fieldAliases);
    if (!actualValue) {
      mismatchMessages.push(`${planningAssessmentKey}: expected "${expectedValue}" but no value was returned from SNow.`);
      continue;
    }
    if (!areNormalizedValuesEqual(expectedValue, actualValue)) {
      mismatchMessages.push(`${planningAssessmentKey}: expected "${expectedValue}" but SNow returned "${actualValue}".`);
    }
  }

  const expectedChangeManager = state.chgBasicInfo.changeManager;
  if (expectedChangeManager.sysId.trim() || expectedChangeManager.displayName.trim()) {
    const actualChangeManager = extractSnowReferenceFromFieldAliases(verifiedChangeRecord, CHANGE_MANAGER_ALIAS_FIELD_NAMES);
    if (expectedChangeManager.sysId.trim() && !areNormalizedValuesEqual(expectedChangeManager.sysId, actualChangeManager.sysId)) {
      mismatchMessages.push(`changeManager sys_id: expected "${expectedChangeManager.sysId}" but SNow returned "${actualChangeManager.sysId || 'empty'}".`);
    }
    if (expectedChangeManager.displayName.trim() && !areNormalizedValuesEqual(expectedChangeManager.displayName, actualChangeManager.displayName)) {
      mismatchMessages.push(`changeManager display: expected "${expectedChangeManager.displayName}" but SNow returned "${actualChangeManager.displayName || 'empty'}".`);
    }
  }

  return mismatchMessages;
}

function buildSubmissionDebugData(
  operation: 'create' | 'update',
  targetChgNumber: string,
  requestPayload: Record<string, unknown>,
  operationResponse: unknown,
  verificationRecord: Record<string, unknown> | null,
  mismatchMessages: string[],
): ChgSubmissionDebug {
  return {
    operation,
    targetChgNumber,
    requestPayloadJson: serializeDebugValue(requestPayload),
    operationResponseJson: serializeDebugValue(operationResponse),
    verificationRecordJson: serializeDebugValue(verificationRecord),
    mismatchMessages,
  };
}

async function resolveUserSysIdByDisplayName(userDisplayName: string): Promise<string> {
  const normalizedUserDisplayName = userDisplayName.trim();
  if (!normalizedUserDisplayName) {
    return EMPTY_VALUE;
  }

  const encodedLookupQuery = encodeURIComponent(`name=${normalizedUserDisplayName}`);
  const userLookupResponse = await snowFetch<{ result: Array<{ sys_id: unknown }> }>(
    `/api/now/table/sys_user?sysparm_query=${encodedLookupQuery}&sysparm_fields=${USER_LOOKUP_RESULT_FIELDS}&sysparm_limit=1`,
  );
  const matchedUserSysId = extractReferenceSysId(userLookupResponse.result[0]?.sys_id);
  return matchedUserSysId;
}

async function resolveChangeManagerSubmissionValue(changeManager: SnowReference): Promise<string> {
  if (changeManager.sysId.trim()) {
    return changeManager.sysId.trim();
  }
  if (!changeManager.displayName.trim()) {
    return EMPTY_VALUE;
  }

  return resolveUserSysIdByDisplayName(changeManager.displayName);
}

/**
 * Writes every known alias for each planning field into the payload.
 * SNow silently ignores field names it doesn't recognise, so sending all
 * aliases is safe and guarantees the correct field is populated regardless
 * of which non-standard column name the target instance happens to use.
 */
function applyDynamicPlanningAliasValues(
  changeRequestPayload: Record<string, unknown>,
  state: CrgState,
  impactedPersonsAwareOverride?: string,
  /**
   * The implementation plan as it should actually be written — the typed plan plus the estimated-duration block.
   * This writer runs last and writes every alias, so without the override it would put the plain plan back over
   * the block and the approver would never see the estimates on the CHG.
   */
  implementationPlanOverride?: string,
): void {
  const mappedImpactedPersonsAware = (impactedPersonsAwareOverride ?? readPrimaryChangeSubmissionTarget(state).impactedPersonsAware).trim();
  const planningAssessmentValueByKey: Record<keyof ChgPlanningAssessment, string> = {
    impact: state.chgPlanningAssessment.impact,
    systemAvailabilityImplication: state.chgPlanningAssessment.systemAvailabilityImplication,
    hasBeenTested: state.chgPlanningAssessment.hasBeenTested,
    impactedPersonsAware: mappedImpactedPersonsAware,
    hasBeenPerformedPreviously: state.chgPlanningAssessment.hasBeenPerformedPreviously,
    successProbability: state.chgPlanningAssessment.successProbability,
    canBeBackedOut: state.chgPlanningAssessment.canBeBackedOut,
  };

  for (const [assessmentKey, apiFieldNames] of Object.entries(PLANNING_ASSESSMENT_ALIAS_FIELD_NAMES_BY_STATE_KEY)) {
    const planningAssessmentValue = planningAssessmentValueByKey[assessmentKey as keyof ChgPlanningAssessment].trim();
    if (!planningAssessmentValue) continue;
    // Write to every known alias — SNow ignores fields it doesn't recognise
    for (const apiFieldName of apiFieldNames) {
      changeRequestPayload[apiFieldName] = planningAssessmentValue;
    }
  }

  const planningContentValueByKey: Record<keyof ChgPlanningContent, string> = {
    implementationPlan: implementationPlanOverride ?? state.chgPlanningContent.implementationPlan,
    backoutPlan:        state.chgPlanningContent.backoutPlan,
    testPlan:           state.chgPlanningContent.testPlan,
  };

  for (const [contentKey, apiFieldNames] of Object.entries(PLANNING_CONTENT_ALIAS_FIELD_NAMES_BY_STATE_KEY)) {
    const planningContentValue = planningContentValueByKey[contentKey as keyof ChgPlanningContent].trim();
    if (!planningContentValue) continue;
    // Write to every known alias — SNow ignores fields it doesn't recognise
    for (const apiFieldName of apiFieldNames) {
      changeRequestPayload[apiFieldName] = planningContentValue;
    }
  }
}

function formatCtaskCount(count: number): string {
  return count === 1 ? '1 CTASK' : `${count} CTASKs`;
}

function formatCreatedChangeSummary(
  createdChangeRecords: CreatedChangeRecord[],
  queuedTaskCount: number,
): string {
  return `${formatCreatedChangeList(createdChangeRecords, queuedTaskCount)}${formatOutageFailures(createdChangeRecords)}`
    + formatTimelineFailures(createdChangeRecords);
}

/** The created changes, with each Production change's outage beside it. */
function formatCreatedChangeList(createdChangeRecords: CreatedChangeRecord[], queuedTaskCount: number): string {
  if (createdChangeRecords.length === 1) {
    const onlyCreatedChange = createdChangeRecords[0];
    if (!onlyCreatedChange) {
      return 'CHG created';
    }
    const outageText = onlyCreatedChange.outageNumber ? ` and outage ${onlyCreatedChange.outageNumber}` : '';
    return queuedTaskCount > 0
      ? `${onlyCreatedChange.changeNumber} created with ${formatCtaskCount(queuedTaskCount)}${outageText}`
      : `${onlyCreatedChange.changeNumber} created${outageText}`;
  }

  const createdChangeList = createdChangeRecords
    .map((createdChangeRecord) => {
      const changeLabel = createdChangeRecord.environmentLabel
        ? `${createdChangeRecord.environmentLabel} ${createdChangeRecord.changeNumber}`
        : createdChangeRecord.changeNumber;
      return createdChangeRecord.outageNumber ? `${changeLabel} (outage ${createdChangeRecord.outageNumber})` : changeLabel;
    })
    .join(', ');

  return queuedTaskCount > 0
    ? `${createdChangeRecords.length} CHGs created with ${formatCtaskCount(queuedTaskCount)} each: ${createdChangeList}`
    : `${createdChangeRecords.length} CHGs created: ${createdChangeList}`;
}

/**
 * Links the PRBs the change's Jira issues mention to the change that fixes them. A problem holds one change, so
 * when several are created (REL, PRD…) the Production one takes them. Returns the note for the result line; a
 * failure is reported there, never thrown — the changes exist either way and Modify can link them later.
 */
async function linkProblemsToCreatedChanges(createdChangeRecords: readonly CreatedChangeRecord[], issueKeys: readonly string[]): Promise<string> {
  const targetChange = createdChangeRecords.find((createdChangeRecord) => PRODUCTION_OUTAGE_ENVIRONMENT_KEYS.has(createdChangeRecord.environmentKey ?? ''))
    ?? createdChangeRecords[0];
  if (!targetChange?.changeSysId) {
    return '';
  }
  try {
    const { linkedNumbers, skipped } = await linkProblemsToNewChange(targetChange.changeSysId, issueKeys);
    return [
      ...(linkedNumbers.length > 0 ? [`${linkedNumbers.join(', ')} linked to ${targetChange.changeNumber}`] : []),
      ...skipped.map((skippedPrb) => `${skippedPrb.prbNumber} not linked (${skippedPrb.reason})`),
    ].map((notePart) => `; ${notePart}`).join('');
  } catch (unknownError) {
    const errorMessage = unknownError instanceof Error ? unknownError.message : 'ServiceNow refused the link';
    return `; the PRBs were not linked (${errorMessage}) — link them in Modify Existing CHG → Review & Save`;
  }
}

/** Each change whose CTASKs could not be dated, and where to plan them — or '' when none failed. */
function formatTimelineFailures(createdChangeRecords: CreatedChangeRecord[]): string {
  return createdChangeRecords
    .filter((createdChangeRecord) => createdChangeRecord.timelineFailure)
    .map((createdChangeRecord) => `; ${createdChangeRecord.changeNumber}: the CTASK dates were not set `
      + `(${createdChangeRecord.timelineFailure}) — plan them in Modify Existing CHG → Review & Save`)
    .join('');
}

/** Each Production change whose outage could not be created, and where to create it — or '' when none failed. */
function formatOutageFailures(createdChangeRecords: CreatedChangeRecord[]): string {
  const isOnlyChange = createdChangeRecords.length === 1;
  return createdChangeRecords
    .filter((createdChangeRecord) => createdChangeRecord.outageFailure)
    .map((createdChangeRecord) => `; ${isOnlyChange ? '' : `${createdChangeRecord.changeNumber}: `}the outage record was not `
      + `created (${createdChangeRecord.outageFailure}) — create it in Modify Existing CHG → Review & Save`)
    .join('');
}

function resolveAutoCreatedCtaskEnvironmentLabel(state: CrgState, environmentKey: EnvironmentKey | null): string {
  if (environmentKey) {
    return readEnvironmentLabel(environmentKey);
  }

  const normalizedEnvironmentValue = state.chgBasicInfo.environment.trim().toUpperCase();
  if (normalizedEnvironmentValue.includes('PFIX')) return 'PFIX';
  if (normalizedEnvironmentValue.includes('PRD') || normalizedEnvironmentValue.includes('PROD')) return 'PRD';
  if (normalizedEnvironmentValue.includes('REL') || normalizedEnvironmentValue.includes('RELEASE')) return 'REL';
  return 'ENV';
}

/**
 * The CTASKs ServiceNow creates itself on a new change — the Implementation task (renamed per environment) and the
 * Technical Checkout this builder fills in. They exist on every change built without reconcile mode, so prompts must
 * see them: with none staged, the assistant otherwise concluded the change had no tasks at all (GH #415).
 */
export function describeAutoCreatedChangeTasks(
  state: Pick<CrgState, 'reconcileAutoCtasks' | 'shortDescriptionConfig'>,
): Array<{ label: string; description: string }> {
  if (state.reconcileAutoCtasks) {
    return [];
  }
  return [
    { label: `${resolveImplementationCtaskPrefix(state)} - <environment> (Implementation, created by ServiceNow)`, description: '' },
    { label: `${AUTO_TECHNICAL_CHECKOUT_CTASK_SHORT_DESCRIPTION} (created by ServiceNow)`, description: AUTO_TECHNICAL_CHECKOUT_CTASK_DESCRIPTION },
  ];
}

function resolveImplementationCtaskPrefix(state: Pick<CrgState, 'shortDescriptionConfig'>): string {
  const configuredApplicationName = state.shortDescriptionConfig.application.trim();
  if (!configuredApplicationName) return AUTO_IMPLEMENTATION_CTASK_PREFIX;
  return `${configuredApplicationName} - AWS`;
}

async function fetchAutoCreatedChangeTasks(changeSysId: string): Promise<AutoCreatedChangeTaskRecord[]> {
  const encodedQuery = encodeURIComponent(`change_request=${changeSysId}`);
  const responseData = await snowFetch<{ result?: unknown }>(
    `/api/now/table/change_task?sysparm_query=${encodedQuery}&sysparm_orderby=sys_created_on&sysparm_fields=sys_id,number,short_description&sysparm_limit=10`,
    { method: 'GET' },
  );
  return Array.isArray(responseData.result) ? responseData.result as AutoCreatedChangeTaskRecord[] : [];
}

async function patchChangeTaskBySysId(changeTaskSysId: string, patchBody: Record<string, unknown>): Promise<void> {
  await snowFetch(
    `/api/now/table/change_task/${changeTaskSysId}`,
    {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(patchBody),
    },
  );
}

/** How many times to re-check for auto-created CTASKs before reconciling. */
const AUTO_CTASK_POLL_ATTEMPTS = 6;
/** Delay between auto-created CTASK polls (ms) — long enough for an async SNow workflow. */
const AUTO_CTASK_POLL_DELAY_MS = 1500;

/** Resolves after the given delay. Extracted so reconcile polling is injectable in tests. */
function delayMs(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * Re-reads the auto-created CTASKs until their count holds steady across two polls
 * (or attempts run out). ServiceNow may spawn them via an async workflow a moment
 * after the CHG is inserted, so a single read can miss some or catch a partial set.
 *
 * @param changeSysId - The new CHG's sys_id.
 * @param sleep       - Delay function (overridable in tests to avoid real waits).
 * @returns The auto-created CTASK records, ordered by creation time.
 */
async function fetchAutoCreatedChangeTasksStable(
  changeSysId: string,
  sleep: (milliseconds: number) => Promise<void> = delayMs,
): Promise<AutoCreatedChangeTaskRecord[]> {
  let latestTasks: AutoCreatedChangeTaskRecord[] = [];
  let previousCount = -1;

  for (let attempt = 0; attempt < AUTO_CTASK_POLL_ATTEMPTS; attempt += 1) {
    latestTasks = await fetchAutoCreatedChangeTasks(changeSysId);
    // A non-zero count that matched the previous poll means creation has settled.
    if (latestTasks.length > 0 && latestTasks.length === previousCount) {
      return latestTasks;
    }
    previousCount = latestTasks.length;
    if (attempt < AUTO_CTASK_POLL_ATTEMPTS - 1) {
      await sleep(AUTO_CTASK_POLL_DELAY_MS);
    }
  }

  return latestTasks;
}

/**
 * Reconciles staged CTASKs with the ones ServiceNow auto-created for a new CHG:
 * updates the auto-created records in place (paired by list order) and creates new
 * records only for staged CTASKs beyond the auto-created count. Any auto-created
 * CTASKs beyond the staged count are left untouched.
 *
 * @param changeSysId - The new CHG's sys_id.
 * @param stagedTasks - The CTASKs queued from the linked templates, in order.
 * @param sleep       - Delay function for the poll (overridable in tests).
 * @param changeDefaults - The change's CI and planned window, which every task inherits.
 * @returns The number of staged CTASKs processed (updated + created).
 */
export async function reconcileStagedChangeTasks(
  changeSysId: string,
  stagedTasks: CtaskTemplate[],
  sleep: (milliseconds: number) => Promise<void> = delayMs,
  changeDefaults: ChangeTaskDefaults = EMPTY_CHANGE_TASK_DEFAULTS,
): Promise<number> {
  if (stagedTasks.length === 0) {
    return 0;
  }

  const autoCreatedTasks = await fetchAutoCreatedChangeTasksStable(changeSysId, sleep);
  const updateCount = Math.min(autoCreatedTasks.length, stagedTasks.length);

  // Update the auto-created CTASKs in place to match the first staged templates.
  for (let index = 0; index < updateCount; index += 1) {
    const autoCreatedSysId = extractReferenceSysId(autoCreatedTasks[index]?.sys_id);
    if (autoCreatedSysId) {
      await patchChangeTaskBySysId(autoCreatedSysId, buildChangeTaskPayload(changeSysId, stagedTasks[index], changeDefaults));
    }
  }

  // Create new CTASKs for any staged templates beyond the auto-created count.
  const remainingTasks = stagedTasks.slice(updateCount);
  if (remainingTasks.length > 0) {
    await createChangeTasks(changeSysId, remainingTasks, changeDefaults);
  }

  return stagedTasks.length;
}

/**
 * Renames the CTASKs ServiceNow auto-created to the team's convention for this change.
 *
 * Returns the roles it actually renamed. The caller needs that to avoid creating a staged copy of a
 * task that now exists — which is how a single PFIX change ended up with two Implementations and two
 * Technical Checkouts (GH #376). ServiceNow does not always spawn both, so this reports what it
 * found rather than what it expected.
 */
async function updateAutoCreatedChangeTasks(
  changeSysId: string,
  state: CrgState,
  environmentKey: EnvironmentKey | null,
): Promise<AdoptedCtaskRole[]> {
  const autoCreatedTasks = await fetchAutoCreatedChangeTasks(changeSysId);
  if (autoCreatedTasks.length === 0) {
    return [];
  }

  const adoptedRoles: AdoptedCtaskRole[] = [];

  const implementationTaskSysId = extractReferenceSysId(autoCreatedTasks[0]?.sys_id);
  if (implementationTaskSysId) {
    const environmentLabel = resolveAutoCreatedCtaskEnvironmentLabel(state, environmentKey);
    const implementationTaskPrefix = resolveImplementationCtaskPrefix(state);
    await patchChangeTaskBySysId(implementationTaskSysId, {
      short_description: `${implementationTaskPrefix} - ${environmentLabel}`,
    });
    adoptedRoles.push('implementation');
  }

  const technicalCheckoutTaskSysId = extractReferenceSysId(autoCreatedTasks[1]?.sys_id);
  if (technicalCheckoutTaskSysId) {
    await patchChangeTaskBySysId(technicalCheckoutTaskSysId, {
      short_description: AUTO_TECHNICAL_CHECKOUT_CTASK_SHORT_DESCRIPTION,
      description:       AUTO_TECHNICAL_CHECKOUT_CTASK_DESCRIPTION,
    });
    adoptedRoles.push('technicalCheckout');
  }

  return adoptedRoles;
}

function buildProjectSearchPath(projectKey: string, fixVersion: string): string {
  const jql = `project = "${projectKey}" AND fixVersion = "${fixVersion}" ORDER BY priority ASC`;
  const encodedJql = encodeURIComponent(jql);
  return `/rest/api/2/search?jql=${encodedJql}&maxResults=${DEFAULT_MAX_RESULTS}&fields=${CRG_ISSUE_FIELD_LIST}`;
}

/**
 * Builds the Jira search API path for a raw JQL query string provided by the user.
 */
function buildJqlSearchPath(customJql: string): string {
  const encodedJql = encodeURIComponent(customJql);
  return `/rest/api/2/search?jql=${encodedJql}&maxResults=${DEFAULT_MAX_RESULTS}&fields=${CRG_ISSUE_FIELD_LIST}`;
}

function buildIssueList(selectedIssues: JiraIssue[]): string {
  return selectedIssues
    .map((jiraIssue) => `- [${jiraIssue.key}] ${jiraIssue.fields.summary}`)
    .join('\n');
}

/**
 * Returns a human-readable release label used in generated doc fields.
 * In project mode this is "PROJECT VERSION"; in JQL mode it describes the query result count
 * since there is no canonical version string to reference.
 */
function buildReleaseLabel(fetchMode: FetchMode, projectKey: string, fixVersion: string, issueCount: number): string {
  if (fetchMode === 'jql') {
    return `custom JQL query (${issueCount} issue(s))`;
  }
  return `${projectKey} ${fixVersion}`;
}

function buildIssueTypeLabel(issueTypeName: string, issueTypeCount: number): string {
  if (issueTypeCount === 1) {
    return issueTypeName;
  }
  if (issueTypeName.endsWith('y')) {
    return `${issueTypeName.slice(0, -1)}ies`;
  }
  if (issueTypeName.endsWith('s')) {
    return issueTypeName;
  }
  return `${issueTypeName}s`;
}

function buildIssueTypeSummary(selectedIssues: JiraIssue[]): string {
  if (selectedIssues.length === 0) {
    return '0 Issues';
  }

  const issueTypeCountByName = new Map<string, number>();
  for (const selectedIssue of selectedIssues) {
    const issueTypeName = selectedIssue.fields.issuetype?.name?.trim() || 'Issue';
    issueTypeCountByName.set(issueTypeName, (issueTypeCountByName.get(issueTypeName) ?? 0) + 1);
  }

  return [...issueTypeCountByName.entries()]
    .sort((leftEntry, rightEntry) => rightEntry[1] - leftEntry[1] || leftEntry[0].localeCompare(rightEntry[0]))
    .map(([issueTypeName, issueTypeCount]) => `${issueTypeCount} ${buildIssueTypeLabel(issueTypeName, issueTypeCount)}`)
    .join(' ');
}

function buildAutoChangeDetails(fetchMode: FetchMode, fixVersion: string, selectedIssues: JiraIssue[]): string {
  const normalizedFixVersion = fixVersion.trim();
  if (fetchMode === 'project' && normalizedFixVersion) {
    return normalizedFixVersion;
  }
  return buildIssueTypeSummary(selectedIssues);
}

function buildGeneratedShortDescription(
  shortDescriptionConfig: ShortDescriptionConfig,
  fetchMode: FetchMode,
  projectKey: string,
  fixVersion: string,
  selectedIssues: JiraIssue[],
): string {
  const shortDescriptionApplication = shortDescriptionConfig.application.trim() || projectKey.trim() || 'Application';
  const shortDescriptionTeam = shortDescriptionConfig.team.trim() || 'Team';
  const shortDescriptionDetails = shortDescriptionConfig.changeDetailsOverride.trim()
    || buildAutoChangeDetails(fetchMode, fixVersion, selectedIssues);

  return `${shortDescriptionApplication} - ${shortDescriptionTeam} - ${shortDescriptionDetails}`;
}

function getGeneratedStateKey(fieldName: GeneratedFieldKey) {
  const generatedFieldMap = {
    shortDescription: 'generatedShortDescription',
    description:      'generatedDescription',
    justification:    'generatedJustification',
    riskImpact:       'generatedRiskImpact',
    conflictResolution: 'generatedConflictResolution',
  } as const;
  return generatedFieldMap[fieldName];
}

function getEnvironmentStateKey(environmentKey: EnvironmentKey) {
  const environmentStateKeyMap = {
    rel:  'relEnvironment',
    prd:  'prdEnvironment',
    pfix: 'pfixEnvironment',
  } as const;
  return environmentStateKeyMap[environmentKey];
}


function readEnabledEnvironmentKeys(state: CrgState): EnvironmentKey[] {
  return ENVIRONMENT_SUBMISSION_ORDER.filter((environmentKey) => state[getEnvironmentStateKey(environmentKey)].isEnabled);
}

function readEnvironmentLabel(environmentKey: EnvironmentKey): string {
  return environmentKey.toUpperCase();
}

/**
 * Explains why a rebuild cannot be saved yet, or returns null when it is safe to write.
 *
 * Framework-First drift (feature 033): creating a change fans out — one CHG per enabled
 * environment — while updating one takes only the first target and discards the rest. That
 * ambiguity is harmless when someone is patching a couple of fields by hand, but a rebuild
 * replaces the entire change, so quietly dropping an environment would mean the saved change
 * no longer describes the release. A rebuild therefore refuses rather than guesses.
 *
 * @param state - The rebuild's current wizard state.
 * @returns A message to show the operator, or null when exactly one environment is enabled.
 */
export function listRebuildEnvironmentRefusal(state: CrgState): string | null {
  const enabledEnvironmentKeys = readEnabledEnvironmentKeys(state);
  if (enabledEnvironmentKeys.length === 0) {
    return NO_ENABLED_ENVIRONMENT_MESSAGE;
  }
  if (enabledEnvironmentKeys.length === 1) {
    return null;
  }

  const enabledEnvironmentLabels = enabledEnvironmentKeys.map(readEnvironmentLabel).join(' and ');
  return `${enabledEnvironmentLabels} are both enabled, but a rebuild writes to one change number. `
    + 'Enable only the environment this change covers, then update again.';
}

function buildChangeSubmissionTargets(
  state: CrgState,
  environmentValueByKey: EnvironmentValueByKey = {},
): ChangeSubmissionTarget[] {
  const enabledEnvironmentKeys = readEnabledEnvironmentKeys(state);
  if (enabledEnvironmentKeys.length === 0) {
    return [{
      environmentKey: null,
      environmentLabel: null,
      environmentValue: state.chgBasicInfo.environment,
      configItem: state.chgBasicInfo.configItem,
      impactedPersonsAware: state.chgPlanningAssessment.impactedPersonsAware,
      plannedStartDate: EMPTY_VALUE,
      plannedEndDate: EMPTY_VALUE,
    }];
  }

  return enabledEnvironmentKeys.map((environmentKey) => buildEnvironmentSubmissionTarget(state, environmentKey, environmentValueByKey));
}

/** One environment's change as it is submitted: its own environment value, CI, window and impacted-persons answer. */
function buildEnvironmentSubmissionTarget(
  state: CrgState,
  environmentKey: EnvironmentKey,
  environmentValueByKey: EnvironmentValueByKey,
): ChangeSubmissionTarget {
  const environmentState = state[getEnvironmentStateKey(environmentKey)];
  return {
    environmentKey,
    environmentLabel: readEnvironmentLabel(environmentKey),
    environmentValue: environmentState.snowEnvironmentValue.trim() || environmentValueByKey[environmentKey]?.trim() || state.chgBasicInfo.environment,
    configItem: environmentState.configItem.sysId ? environmentState.configItem : state.chgBasicInfo.configItem,
    impactedPersonsAware: environmentState.impactedPersonsAware.trim() || state.chgPlanningAssessment.impactedPersonsAware,
    plannedStartDate: environmentState.plannedStartDate,
    plannedEndDate: environmentState.plannedEndDate,
  };
}

/**
 * The change_request fields one environment's change is created with, built exactly as createChg builds them.
 * Exported for the SNow Wizard (feature 040), which creates the changes first and writes the finished text to each
 * one afterwards, so its CHG and CTASK numbers can be quoted; updateExistingChg cannot serve, because it writes only
 * the first environment's values. Toolbox's own create and update paths are unchanged.
 */
export function buildEnvironmentChangePayload(
  state: CrgState,
  environmentKey: EnvironmentKey,
  environmentValueByKey: EnvironmentValueByKey = {},
): Record<string, unknown> {
  return buildChangeRequestPayload(state, buildEnvironmentSubmissionTarget(state, environmentKey, environmentValueByKey));
}

function readPrimaryChangeSubmissionTarget(state: CrgState): ChangeSubmissionTarget {
  const primaryChangeSubmissionTarget = buildChangeSubmissionTargets(state)[0];
  if (!primaryChangeSubmissionTarget) {
    return {
      environmentKey: null,
      environmentLabel: null,
      environmentValue: state.chgBasicInfo.environment,
      configItem: state.chgBasicInfo.configItem,
      impactedPersonsAware: state.chgPlanningAssessment.impactedPersonsAware,
      plannedStartDate: EMPTY_VALUE,
      plannedEndDate: EMPTY_VALUE,
    };
  }

  return primaryChangeSubmissionTarget;
}

function buildClonedEnvironmentState(
  previousState: CrgState,
  clonedEnvironmentValue: string,
  clonedConfigItem: SnowReference,
  clonedImpactedPersonsAware: string,
): Pick<CrgState, 'relEnvironment' | 'prdEnvironment' | 'pfixEnvironment'> {
  const nextEnvironmentState = {
    relEnvironment:  { ...previousState.relEnvironment },
    prdEnvironment:  { ...previousState.prdEnvironment },
    pfixEnvironment: { ...previousState.pfixEnvironment },
  };
  const matchedEnvironmentKey = inferEnvironmentKeyFromValue(clonedEnvironmentValue);

  if (!matchedEnvironmentKey) {
    return nextEnvironmentState;
  }

  const matchedEnvironmentStateKey = getEnvironmentStateKey(matchedEnvironmentKey);
  nextEnvironmentState[matchedEnvironmentStateKey] = {
    ...nextEnvironmentState[matchedEnvironmentStateKey],
    isEnabled: true,
    configItem: clonedConfigItem,
    impactedPersonsAware: clonedImpactedPersonsAware,
  };

  return nextEnvironmentState;
}

/**
 * Everything a CHG in ServiceNow carries that a draft (or a template) can reuse: its record, read once, and its
 * change tasks. Fetched by fetchChgSnapshot and laid onto a draft by applyChgSnapshot, so cloning a change and
 * turning a change into a template read the very same fields.
 */
export interface ChgSnapshot {
  chgRecord: Record<string, unknown>;
  changeTasks: CtaskTemplate[];
}

/**
 * Reads a CHG and its change tasks from ServiceNow by number. Uses sysparm_display_value=all to get both sys_id
 * (needed for submission) and display name (shown in the UI) in one request. Returns null when no CHG has the number.
 */
export async function fetchChgSnapshot(chgNumber: string): Promise<ChgSnapshot | null> {
  const encodedNumber = encodeURIComponent(chgNumber.trim());
  const response = await snowFetch<{ result: Record<string, unknown>[] }>(
    `/api/now/table/change_request?sysparm_query=number%3D${encodedNumber}&sysparm_limit=1&sysparm_display_value=all`,
  );
  const chgRecord = response.result?.[0];
  if (!chgRecord) return null;

  // A clone reproduces the whole change, so copy its CTASKs too and overwrite ServiceNow's
  // auto-created ones on create — this is what makes cloning better than the native SNow copy.
  const changeTasks = await fetchClonedChangeTasks(extractReferenceSysId(chgRecord.sys_id));
  return { chgRecord, changeTasks };
}

/** Lays a fetched CHG onto a draft: every reusable field, its environment and its change tasks. */
export function applyChgSnapshot(previousState: CrgState, chgSnapshot: ChgSnapshot): CrgState {
  const chg = chgSnapshot.chgRecord;
  const clonedEnvironmentValue = extractChoiceValue(chg.u_environment);
  const clonedConfigItem = extractSnowReference(chg.cmdb_ci);
  // Read planning fields through their alias lists so values stored under this instance's
  // column names carry over — the same resolution the submit and verify paths already use.
  const clonedPlanningAssessment = buildClonedPlanningAssessment(chg);
  const clonedPlanningContent = buildClonedPlanningContent(chg);
  const clonedImpactedPersonsAware = clonedPlanningAssessment.impactedPersonsAware;
  const clonedChangeManager = extractSnowReferenceFromFieldAliases(chg, CHANGE_MANAGER_ALIAS_FIELD_NAMES);

  return {
    ...previousState,
    changeTasks: chgSnapshot.changeTasks,
    reconcileAutoCtasks: true,
    inspectedSnowFields: buildInspectedSnowFields(chg),
    generatedShortDescription: extractStringValue(chg.short_description),
    generatedDescription:      extractStringValue(chg.description),
    generatedJustification:    extractStringValue(chg.justification),
    generatedRiskImpact:       extractStringValue(chg.risk_impact_analysis),
    generatedConflictResolution: readConflictResolutionOrDefault(extractStringValue(chg[CONFLICT_RESOLUTION_FIELD_NAME])),
    chgBasicInfo: {
      category:        extractChoiceValue(chg.category),
      changeType:      extractChoiceValue(chg.type),
      environment:     clonedEnvironmentValue,
      requestedBy:     extractSnowReference(chg.requested_by),
      configItem:      clonedConfigItem,
      assignmentGroup: extractSnowReference(chg.assignment_group),
      assignedTo:      extractSnowReference(chg.assigned_to),
      changeManager:   clonedChangeManager,
      tester:          extractSnowReference(chg.u_tester),
      serviceManager:  extractSnowReference(chg.u_service_manager),
      isExpedited:     extractChoiceValue(chg.u_expedited) === 'true',
    },
    ...buildClonedEnvironmentState(previousState, clonedEnvironmentValue, clonedConfigItem, clonedImpactedPersonsAware),
    chgPlanningAssessment: clonedPlanningAssessment,
    chgPlanningContent: clonedPlanningContent,
  };
}

/** A fresh, empty draft — the base a template built straight from a ticket is laid onto. */
export function buildEmptyCrgDraft(): CrgState {
  return createDefaultCrgState();
}

/**
 * Reads one existing ServiceNow CTASK by number as template fields. Throws a readable error when the number is blank,
 * the CTASK does not exist, or ServiceNow refuses the read.
 */
export async function fetchCtaskAsTemplateData(ctaskNumber: string): Promise<CtaskTemplateData> {
  const normalizedCtaskNumber = ctaskNumber.trim().toUpperCase();
  if (!normalizedCtaskNumber) {
    throw new Error('Enter a CTASK number before cloning a template.');
  }

  let ctaskRecord: Record<string, unknown> | undefined;
  try {
    const encodedQuery = encodeURIComponent(`number=${normalizedCtaskNumber}`);
    const responseData = await snowFetch<{ result: Record<string, unknown>[] }>(
      `/api/now/table/change_task?sysparm_query=${encodedQuery}&sysparm_limit=1&sysparm_fields=${CTASK_CLONE_FIELDS}&sysparm_display_value=all`,
    );
    ctaskRecord = responseData.result?.[0];
  } catch (unknownError) {
    const errorMessage = unknownError instanceof Error ? unknownError.message : 'CTASK clone failed';
    if (errorMessage.includes('401')) {
      throw new Error('SNow returned 401 while cloning the CTASK. Refresh a full ServiceNow form or list page, click the latest Toolbox Relay bookmarklet, then try again.', {
        cause: unknownError,
      });
    }
    throw new Error(errorMessage, { cause: unknownError });
  }

  if (!ctaskRecord) {
    throw new Error(`${normalizedCtaskNumber} was not found in ServiceNow.`);
  }

  return buildCtaskTemplateDataFromRecord(ctaskRecord);
}


/**
 * Manages the Change Request Generator wizard state so the tab can guide users
 * from Jira issue lookup all the way through final ServiceNow submission.
 * The wizard follows a six-step flow:
 *  1. Fetch Issues → 2. Review Issues → 3. Change Details →
 *  4. Planning & Content → 5. Environments → 6. Review & Create
 */
export function useCrgState(options?: UseCrgStateOptions): { state: CrgState; actions: CrgActions } {
  // Framework-First drift (feature 033): the hook hard-coded one global localStorage slot and
  // offered no scoping seam. A rebuild runs this same wizard against an existing change, so
  // without its own slot it would inherit the operator's in-progress Create draft and overwrite
  // it on the first keystroke. Scoping by key also makes "a rebuild is bound to the change it
  // started from" a structural fact rather than a runtime check that can be forgotten.
  const draftStorageKey = options?.storageKey ?? CRG_WIZARD_STORAGE_KEY;
  const [state, setState] = useState<CrgState>(() => createInitialCrgState(draftStorageKey));

  // Tracks when reset() was just called so the persistence effect doesn't immediately
  // re-write the cleared localStorage entry with default values.
  const justResetRef = useRef(false);
  // True after a create that asked to keep its draft (SNow Wizard), so the draft goes on being saved for a reload.
  const isDraftKeptAfterCreateRef = useRef(false);

  // ── Persistence — sync non-ephemeral wizard progress to localStorage ──
  // This ensures users can reconnect the SNow relay (which navigates away and back)
  // without losing any data they had already entered.
  useEffect(() => {
    // Skip writing defaults back to localStorage right after an explicit reset.
    if (justResetRef.current) {
      justResetRef.current = false;
      return;
    }

    if (state.submitResult?.endsWith(' created') && !isDraftKeptAfterCreateRef.current) {
      try { localStorage.removeItem(draftStorageKey); } catch { /* non-fatal */ }
      return;
    }

    const persistedState: PersistedCrgState = {
      currentStep:               state.currentStep,
      fetchMode:                 state.fetchMode,
      projectKey:                state.projectKey,
      fixVersion:                state.fixVersion,
      customJql:                 state.customJql,
      fetchedIssues:             state.fetchedIssues,
      selectedIssueKeys:         [...state.selectedIssueKeys],
      cloneChgNumber:            state.cloneChgNumber,
      chgBasicInfo:              state.chgBasicInfo,
      generatedShortDescription: state.generatedShortDescription,
      generatedDescription:      state.generatedDescription,
      generatedJustification:    state.generatedJustification,
      generatedRiskImpact:       state.generatedRiskImpact,
      generatedConflictResolution: state.generatedConflictResolution,
      shortDescriptionConfig:    state.shortDescriptionConfig,
      chgPlanningAssessment:     state.chgPlanningAssessment,
      chgPlanningContent:        state.chgPlanningContent,
      customSnowFields:          state.customSnowFields,
      inspectedSnowFields:       state.inspectedSnowFields,
      relEnvironment:            state.relEnvironment,
      prdEnvironment:            state.prdEnvironment,
      pfixEnvironment:           state.pfixEnvironment,
      changeTasks:               state.changeTasks,
      ctaskTemplateIds:          state.ctaskTemplateIds,
      reconcileAutoCtasks:       state.reconcileAutoCtasks,
      ctaskTimelinePlan:         state.ctaskTimelinePlan,
    };

    try {
      localStorage.setItem(draftStorageKey, JSON.stringify(persistedState));
    } catch {
      // Non-fatal — persistence fails gracefully (private mode, storage quota, etc.).
    }
  }, [state, draftStorageKey]);

  useEffect(() => {
    saveShortDescriptionConfigToStorage(state.shortDescriptionConfig);
  }, [state.shortDescriptionConfig]);

  const setFetchMode = useCallback((fetchMode: FetchMode) => {
    // Switching modes clears any previous fetch error so the user starts fresh with the new input method.
    setState((previousState) => ({ ...previousState, fetchMode, fetchError: EMPTY_FETCH_ERROR }));
  }, []);

  const setProjectKey = useCallback((projectKey: string) => {
    setState((previousState) => ({ ...previousState, projectKey: projectKey.toUpperCase() }));
  }, []);

  const setFixVersion = useCallback((fixVersion: string) => {
    setState((previousState) => ({ ...previousState, fixVersion }));
  }, []);

  const setCustomJql = useCallback((customJql: string) => {
    setState((previousState) => ({ ...previousState, customJql }));
  }, []);

  useEffect(() => {
    let isCancelled = false;
    let resetFixVersionsTimeoutId: number | null = null;

    if (!state.projectKey) {
      resetFixVersionsTimeoutId = window.setTimeout(() => {
        setState((previousState) => ({ ...previousState, availableFixVersions: [] }));
      }, 0);
      return () => {
        if (resetFixVersionsTimeoutId !== null) {
          window.clearTimeout(resetFixVersionsTimeoutId);
        }
        isCancelled = true;
      };
    }

    void jiraGet<{ id: string; name: string; released: boolean }[]>(
      `/rest/api/2/project/${state.projectKey}/versions`,
    )
      .then((versions) => {
        if (isCancelled) return;
        setState((previousState) => ({
          ...previousState,
          // Only unreleased versions are relevant for a Change Request — a release
          // that has already shipped should not be deployed again via a new CHG.
          availableFixVersions: versions
            .filter((version) => !version.released)
            .map((version) => version.name),
        }));
      })
      .catch(() => {
        if (isCancelled) return;
        setState((previousState) => ({ ...previousState, availableFixVersions: [] }));
      });

    return () => {
      if (resetFixVersionsTimeoutId !== null) {
        window.clearTimeout(resetFixVersionsTimeoutId);
      }
      isCancelled = true;
    };
  }, [state.projectKey]);

  // Runs the active fetch mode's Jira search — shared by the replacing fetch and the
  // additive fetch so validation, loading state, and error handling stay identical.
  // Returns the found issues, or null when validation failed or the search errored
  // (the error/loading state has already been written in that case).
  const runIssueSearch = useCallback(async (): Promise<JiraIssue[] | null> => {
    if (state.fetchMode === 'project' && (!state.projectKey || !state.fixVersion)) {
      setState((previousState) => ({ ...previousState, fetchError: REQUIRED_FIELDS_MESSAGE }));
      return null;
    }
    if (state.fetchMode === 'jql' && !state.customJql.trim()) {
      setState((previousState) => ({ ...previousState, fetchError: REQUIRED_JQL_MESSAGE }));
      return null;
    }

    setState((previousState) => ({ ...previousState, isFetchingIssues: true, fetchError: EMPTY_FETCH_ERROR, fetchNotice: null }));

    try {
      const searchPath = state.fetchMode === 'jql'
        ? buildJqlSearchPath(state.customJql)
        : buildProjectSearchPath(state.projectKey, state.fixVersion);
      const searchResponse = await jiraGet<{ issues: JiraIssue[] }>(searchPath);
      return searchResponse.issues;
    } catch (unknownError) {
      const fetchError = unknownError instanceof Error ? unknownError.message : FETCH_FAILURE_MESSAGE;
      setState((previousState) => ({ ...previousState, isFetchingIssues: false, fetchError }));
      return null;
    }
  }, [state.customJql, state.fetchMode, state.fixVersion, state.projectKey]);

  const fetchIssues = useCallback(async () => {
    const foundIssues = await runIssueSearch();
    if (foundIssues === null) return;

    setState((previousState) => ({
      ...previousState,
      fetchedIssues: foundIssues,
      selectedIssueKeys: new Set(foundIssues.map((jiraIssue) => jiraIssue.key)),
      isFetchingIssues: false,
      currentStep: 2,
    }));
  }, [runIssueSearch]);

  // Additive fetch: appends results to what is already loaded (deduplicated by issue key)
  // and selects only the newly added issues — existing issues keep their selection state.
  // Lets a release pull in the odd story that does not share the main release's fixVersion.
  const addIssues = useCallback(async () => {
    const foundIssues = await runIssueSearch();
    if (foundIssues === null) return;

    setState((previousState) => {
      const loadedIssueKeys = new Set(previousState.fetchedIssues.map((jiraIssue) => jiraIssue.key));
      const newIssues = foundIssues.filter((jiraIssue) => !loadedIssueKeys.has(jiraIssue.key));
      const nextSelectedIssueKeys = new Set(previousState.selectedIssueKeys);
      newIssues.forEach((jiraIssue) => nextSelectedIssueKeys.add(jiraIssue.key));

      const fetchNotice = foundIssues.length === 0
        ? 'The search returned no issues — nothing was added.'
        : newIssues.length > 0
          ? `Added ${newIssues.length} issue(s) to the ${previousState.fetchedIssues.length} already loaded.`
          : `No new issues — all ${foundIssues.length} result(s) were already loaded.`;

      return {
        ...previousState,
        fetchedIssues: [...previousState.fetchedIssues, ...newIssues],
        selectedIssueKeys: nextSelectedIssueKeys,
        isFetchingIssues: false,
        // Only jump to the review step when something actually changed.
        currentStep: newIssues.length > 0 ? 2 : previousState.currentStep,
        fetchNotice,
      };
    });
  }, [runIssueSearch]);

  const toggleIssueSelection = useCallback((issueKey: string) => {
    setState((previousState) => {
      const nextSelectedIssueKeys = new Set(previousState.selectedIssueKeys);
      if (nextSelectedIssueKeys.has(issueKey)) {
        nextSelectedIssueKeys.delete(issueKey);
      } else {
        nextSelectedIssueKeys.add(issueKey);
      }
      return { ...previousState, selectedIssueKeys: nextSelectedIssueKeys };
    });
  }, []);

  const selectAllIssues = useCallback((shouldSelectAllIssues: boolean) => {
    setState((previousState) => ({
      ...previousState,
      selectedIssueKeys: shouldSelectAllIssues
        ? new Set(previousState.fetchedIssues.map((jiraIssue) => jiraIssue.key))
        : new Set<string>(),
    }));
  }, []);

  const generateDocs = useCallback(() => {
    setState((previousState) => {
      const selectedIssues = previousState.fetchedIssues.filter((jiraIssue) =>
        previousState.selectedIssueKeys.has(jiraIssue.key),
      );
      const issueList = buildIssueList(selectedIssues);
      const releaseLabel = buildReleaseLabel(
        previousState.fetchMode,
        previousState.projectKey,
        previousState.fixVersion,
        selectedIssues.length,
      );
      const generatedShortDescription = buildGeneratedShortDescription(
        previousState.shortDescriptionConfig,
        previousState.fetchMode,
        previousState.projectKey,
        previousState.fixVersion,
        selectedIssues,
      );

      return {
        ...previousState,
        generatedShortDescription,
        generatedDescription:      `${ISSUE_LIST_HEADING}\n\n${issueList}`,
        generatedJustification:    `Planned release of ${releaseLabel} containing ${selectedIssues.length} issue(s).`,
        generatedRiskImpact:       `Standard deployment risk. ${selectedIssues.length} issue(s) included. Follow standard runbook.`,
        // Advance to Change Details (step 3) so the user can fill in basic info before editing docs.
        currentStep: 3,
      };
    });
  }, []);

  const updateGeneratedField = useCallback((fieldName: GeneratedFieldKey, value: string) => {
    const generatedStateKey = getGeneratedStateKey(fieldName);
    setState((previousState) => ({ ...previousState, [generatedStateKey]: value }));
  }, []);

  const setShortDescriptionConfig = useCallback((update: Partial<ShortDescriptionConfig>) => {
    setState((previousState) => ({
      ...previousState,
      shortDescriptionConfig: { ...previousState.shortDescriptionConfig, ...update },
    }));
  }, []);

  const setChgBasicInfo = useCallback((update: Partial<ChgBasicInfo>) => {
    setState((previousState) => ({
      ...previousState,
      chgBasicInfo: { ...previousState.chgBasicInfo, ...update },
    }));
  }, []);

  const setChgPlanningAssessment = useCallback((update: Partial<ChgPlanningAssessment>) => {
    setState((previousState) => ({
      ...previousState,
      chgPlanningAssessment: { ...previousState.chgPlanningAssessment, ...update },
    }));
  }, []);

  const setChgPlanningContent = useCallback((update: Partial<ChgPlanningContent>) => {
    setState((previousState) => ({
      ...previousState,
      chgPlanningContent: { ...previousState.chgPlanningContent, ...update },
    }));
  }, []);

  const pinCustomSnowField = useCallback((fieldName: string, fieldValue: string) => {
    const normalizedFieldName = fieldName.trim();
    const normalizedFieldValue = fieldValue.trim();
    if (!normalizedFieldName || !normalizedFieldValue) {
      return;
    }

    setState((previousState) => ({
      ...previousState,
      customSnowFields: {
        ...previousState.customSnowFields,
        [normalizedFieldName]: normalizedFieldValue,
      },
    }));
  }, []);

  const removeCustomSnowField = useCallback((fieldName: string) => {
    setState((previousState) => {
      const remainingCustomSnowFields = { ...previousState.customSnowFields };
      delete remainingCustomSnowFields[fieldName];
      return {
        ...previousState,
        customSnowFields: remainingCustomSnowFields,
      };
    });
  }, []);

  const setCloneChgNumber = useCallback((chgNumber: string) => {
    setState((previousState) => ({ ...previousState, cloneChgNumber: chgNumber }));
  }, []);

  /**
   * Fetches an existing SNow CHG by number and pre-populates all form fields so
   * the user can use it as a template.  Uses sysparm_display_value=all to get both
   * sys_id (needed for submission) and display name (shown in the UI) in one request.
   */
  const cloneFromChg = useCallback(async () => {
    const chgNumber = state.cloneChgNumber.trim();
    if (!chgNumber) return;

    setState((previousState) => ({ ...previousState, isCloning: true, cloneError: null }));

    try {
      const chgSnapshot = await fetchChgSnapshot(chgNumber);
      if (!chgSnapshot) {
        setState((previousState) => ({
          ...previousState,
          isCloning: false,
          cloneError: `No CHG found with number: ${chgNumber}`,
        }));
        return;
      }
      // Cloning is not templating: land on Review & Create with the change fully reproduced.
      setState((previousState) => ({
        ...applyChgSnapshot(previousState, chgSnapshot),
        isCloning: false,
        cloneError: null,
        currentStep: 6,
      }));
    } catch (unknownError) {
      let errorMessage = unknownError instanceof Error ? unknownError.message : 'Failed to load CHG';
      if (errorMessage.includes('401')) {
        errorMessage = 'SNow returned 401 — the relay is connected, but ServiceNow rejected the relayed API call. Refresh a full ServiceNow form or list page, click the latest Toolbox Relay bookmarklet, then try again.';
      }
      setState((previousState) => ({ ...previousState, isCloning: false, cloneError: errorMessage }));
    }
  }, [state.cloneChgNumber]);

  const loadChgSnapshot = useCallback((chgSnapshot: ChgSnapshot) => {
    setState((previousState) => applyChgSnapshot(previousState, chgSnapshot));
  }, []);

  /**
   * Applies a saved CRG template to the current form state, filling all dropdowns
   * and planning content fields so the user only needs to adjust what's different.
   */
  const applyTemplate = useCallback((template: CrgTemplate, availableCtaskTemplates: CtaskTemplate[] = []) => {
    const linkedCtaskTemplateIds = template.ctaskTemplateIds ?? [];

    setState((previousState) => ({
      ...previousState,
      chgBasicInfo:          { ...template.chgBasicInfo },
      shortDescriptionConfig: mergeShortDescriptionConfig(
        previousState.shortDescriptionConfig,
        template.shortDescriptionConfig,
      ),
      chgPlanningAssessment: { ...template.chgPlanningAssessment },
      chgPlanningContent:    { ...template.chgPlanningContent },
      customSnowFields:      { ...(template.customSnowFields ?? previousState.customSnowFields) },
      relEnvironment:        template.relEnvironment ? mergeEnvironmentConfig(template.relEnvironment) : previousState.relEnvironment,
      prdEnvironment:        template.prdEnvironment ? mergeEnvironmentConfig(template.prdEnvironment) : previousState.prdEnvironment,
      pfixEnvironment:       template.pfixEnvironment ? mergeEnvironmentConfig(template.pfixEnvironment) : previousState.pfixEnvironment,
      // Remember the link set so it round-trips when the user re-saves this CHG template.
      ctaskTemplateIds:      linkedCtaskTemplateIds,
      // Carry the template's reconcile preference into the working form.
      reconcileAutoCtasks:   template.reconcileAutoCtasks ?? false,
      // Pre-fill the linked CTASKs (still editable). Skip any already staged from the
      // same source template so re-applying the CHG template doesn't stack duplicates.
      changeTasks:           stageLinkedCtasks(previousState.changeTasks, linkedCtaskTemplateIds, availableCtaskTemplates),
    }));
  }, []);

  const setLinkedCtaskTemplateIds = useCallback((ctaskTemplateIds: string[]) => {
    setState((previousState) => ({ ...previousState, ctaskTemplateIds }));
  }, []);

  const setReconcileAutoCtasks = useCallback((reconcileAutoCtasks: boolean) => {
    setState((previousState) => ({ ...previousState, reconcileAutoCtasks }));
  }, []);

  const setCtaskTimelinePlan = useCallback((ctaskTimelinePlan: CtaskTimelinePlanStep[]) => {
    setState((previousState) => ({ ...previousState, ctaskTimelinePlan }));
  }, []);

  const addChangeTask = useCallback((template: CtaskTemplate) => {
    const queuedTask: CtaskTemplate = {
      ...template,
      id: crypto.randomUUID(),
    };

    setState((previousState) => ({
      ...previousState,
      changeTasks: [...previousState.changeTasks, queuedTask],
    }));
  }, []);

  const adoptIssues = useCallback((issues: JiraIssue[]) => {
    setState((previousState) => {
      const loadedIssueKeys = new Set(previousState.fetchedIssues.map((jiraIssue) => jiraIssue.key));
      const newIssues = issues.filter((jiraIssue) => !loadedIssueKeys.has(jiraIssue.key));
      const nextSelectedIssueKeys = new Set(previousState.selectedIssueKeys);
      issues.forEach((jiraIssue) => nextSelectedIssueKeys.add(jiraIssue.key));
      return { ...previousState, fetchedIssues: [...previousState.fetchedIssues, ...newIssues], selectedIssueKeys: nextSelectedIssueKeys };
    });
  }, []);

  const removeChangeTask = useCallback((taskId: string) => {
    setState((previousState) => ({
      ...previousState,
      changeTasks: previousState.changeTasks.filter((task) => task.id !== taskId),
    }));
  }, []);

  /** Edits one staged CTASK in place, so a task can be corrected without deleting and re-adding it. */
  const updateChangeTask = useCallback((taskId: string, taskData: CtaskTemplateData) => {
    setState((previousState) => ({
      ...previousState,
      changeTasks: previousState.changeTasks.map((task) => (
        task.id === taskId ? { ...task, ...taskData, id: task.id, name: task.name, createdAt: task.createdAt } : task
      )),
    }));
  }, []);

  /**
   * Copies a staged CTASK, placing the copy directly after it.
   *
   * The copy deliberately drops sourceTemplateId: it is a task of its own now, and leaving the link would make
   * re-applying the CHG template treat the copy as the template's already-staged instance.
   */
  const duplicateChangeTask = useCallback((taskId: string) => {
    setState((previousState) => {
      const sourceIndex = previousState.changeTasks.findIndex((task) => task.id === taskId);
      if (sourceIndex === -1) {
        return previousState;
      }
      const sourceTask = previousState.changeTasks[sourceIndex];
      const copiedTask: CtaskTemplate = {
        ...sourceTask,
        id: crypto.randomUUID(),
        shortDescription: sourceTask.shortDescription ? `${sourceTask.shortDescription} (copy)` : sourceTask.shortDescription,
        sourceTemplateId: undefined,
      };
      const nextChangeTasks = [...previousState.changeTasks];
      nextChangeTasks.splice(sourceIndex + 1, 0, copiedTask);
      return { ...previousState, changeTasks: nextChangeTasks };
    });
  }, []);

  const moveChangeTask = useCallback((taskId: string, offset: -1 | 1) => {
    setState((previousState) => {
      const sourceIndex = previousState.changeTasks.findIndex((task) => task.id === taskId);
      const targetIndex = sourceIndex + offset;
      if (sourceIndex === -1 || targetIndex < 0 || targetIndex >= previousState.changeTasks.length) return previousState;
      const nextChangeTasks = [...previousState.changeTasks];
      [nextChangeTasks[sourceIndex], nextChangeTasks[targetIndex]] = [nextChangeTasks[targetIndex], nextChangeTasks[sourceIndex]];
      return { ...previousState, changeTasks: nextChangeTasks };
    });
  }, []);

  const appendTasksToExistingChg = useCallback(async (chgNumber: string) => {
    const normalizedChangeNumber = chgNumber.trim().toUpperCase();
    if (!normalizedChangeNumber) {
      setState((previousState) => ({ ...previousState, submitResult: 'Error: Enter a CHG number before appending CTASKs.' }));
      return;
    }
    if (state.changeTasks.length === 0) {
      setState((previousState) => ({ ...previousState, submitResult: 'Error: Add at least one CTASK before appending.' }));
      return;
    }

    setState((previousState) => ({
      ...previousState,
      isSubmitting: true,
      submitResult: null,
      submissionDebug: null,
    }));
    try {
      const { changeSysId, changeDefaults } = await fetchChangeTaskTargetByNumber(normalizedChangeNumber);
      await createChangeTasks(changeSysId, state.changeTasks, changeDefaults);
      setState((previousState) => ({
        ...previousState,
        isSubmitting: false,
        submitResult: `${formatCtaskCount(state.changeTasks.length)} appended to ${normalizedChangeNumber}`,
      }));
    } catch (unknownError) {
      const errorMessage = unknownError instanceof Error ? unknownError.message : 'CTASK append failed';
      setState((previousState) => ({
        ...previousState,
        isSubmitting: false,
        submitResult: 'Error: ' + errorMessage,
      }));
    }
  }, [state.changeTasks]);

  const updateExistingChg = useCallback(async (chgNumber: string, options?: UpdateExistingChgOptions) => {
    const normalizedChangeNumber = chgNumber.trim().toUpperCase();
    if (!normalizedChangeNumber) {
      setState((previousState) => ({ ...previousState, submitResult: 'Error: Enter a CHG number before updating.' }));
      return;
    }

    // A rebuild replaces the whole change, so an ambiguous environment selection cannot be
    // tolerated the way it is for the manual "Update Existing CHG" button — see the guard's
    // own comment for why silently keeping the first environment would lose data.
    const rebuildRefusalMessage = options?.isRebuild
      ? listRebuildEnvironmentRefusal(state)
      : null;
    if (rebuildRefusalMessage) {
      setState((previousState) => ({
        ...previousState,
        isSubmitting: false,
        submitResult: rebuildRefusalMessage,
        submissionDebug: null,
      }));
      return;
    }

    setState((previousState) => ({ ...previousState, isSubmitting: true, submitResult: null }));

    try {
      const changeSysId = await fetchChangeSysIdByNumber(normalizedChangeNumber);
      const changeRequestPayload = buildChangeRequestPayload(state, readPrimaryChangeSubmissionTarget(state));
      const resolvedChangeManagerSysId = await resolveChangeManagerSubmissionValue(state.chgBasicInfo.changeManager);
      if (resolvedChangeManagerSysId) {
        // Write to both canonical and instance-specific alias so either field name is populated
        changeRequestPayload.change_manager   = resolvedChangeManagerSysId;
        changeRequestPayload.u_change_manager = resolvedChangeManagerSysId;
      }
      const patchResponse = await snowFetch(
        `/api/now/table/change_request/${changeSysId}`,
        {
          method:  'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify(changeRequestPayload),
        },
      );
      const verifiedChangeRecord = await fetchChangeRecordByNumber(normalizedChangeNumber);
      const mismatchMessages = verifiedChangeRecord
        ? buildSubmissionMismatchMessages(state, verifiedChangeRecord)
        : ['Unable to verify updated CHG record after PATCH.'];
      const submissionDebug = buildSubmissionDebugData(
        'update',
        normalizedChangeNumber,
        changeRequestPayload,
        patchResponse,
        verifiedChangeRecord,
        mismatchMessages,
      );
      const updateResultMessage = mismatchMessages.length === 0
        ? `${normalizedChangeNumber} updated`
        : `${normalizedChangeNumber} updated with verification warnings (${mismatchMessages.length})`;

      useCrgSubmissionDebugStore.getState().updateLastSubmissionDebug(submissionDebug);
      // A rebuild's draft exists only to survive a relay reconnect mid-build; once it has been
      // written to the change, keeping it would resurrect stale scope on the next rebuild.
      if (options?.isRebuild) {
        justResetRef.current = true;
        try { localStorage.removeItem(draftStorageKey); } catch { /* non-fatal */ }
      }
      setState((previousState) => ({
        ...previousState,
        isSubmitting: false,
        currentStep: 6,
        submitResult: updateResultMessage,
        submissionDebug,
      }));
    } catch (unknownError) {
      const errorMessage = unknownError instanceof Error ? unknownError.message : 'CHG update failed';
      useCrgSubmissionDebugStore.getState().updateLastSubmissionDebug(null);
      setState((previousState) => ({
        ...previousState,
        isSubmitting: false,
        currentStep: 6,
        submitResult: 'Error: ' + errorMessage,
        submissionDebug: null,
      }));
    }
  }, [state, draftStorageKey]);

  const cloneCtaskTemplate = useCallback((ctaskNumber: string): Promise<CtaskTemplateData> => fetchCtaskAsTemplateData(ctaskNumber), []);

  const updateEnvironment = useCallback((environmentKey: EnvironmentKey, update: Partial<EnvironmentConfig>) => {
    const environmentStateKey = getEnvironmentStateKey(environmentKey);
    setState((previousState) => ({
      ...previousState,
      [environmentStateKey]: { ...previousState[environmentStateKey], ...update },
    }));
  }, []);

  const goToStep = useCallback((step: CrgStep) => {
    setState((previousState) => ({ ...previousState, currentStep: step }));
  }, []);

  const reset = useCallback(() => {
    // Signal the persistence effect to skip its next run — we don't want default values
    // immediately written back to localStorage after an explicit reset.
    justResetRef.current = true;
    try { localStorage.removeItem(draftStorageKey); } catch { /* non-fatal */ }
    setState(createDefaultCrgState());
  }, [draftStorageKey]);

  /**
   * Creates a ServiceNow Change Request using all collected CHG fields.
   * Uses the browser relay (bookmarklet must be active on the SNow tab).
   * Optional fields (empty strings, unselected refs) are omitted from the
   * payload to avoid SNow validation errors on non-required fields.
   */
  const createChg = useCallback(async (environmentValueByKey: EnvironmentValueByKey = {}, options?: CreateChgOptions) => {
    // Environments are required: a release must target at least one enabled environment. Without this
    // guard the wizard silently created a single "no environment" change request, so a user who never
    // enabled an environment on the Environments step ended up with unexpected CHGs (GH report).
    if (readEnabledEnvironmentKeys(state).length === 0) {
      setState((previousState) => ({
        ...previousState,
        isSubmitting: false,
        submitResult: NO_ENABLED_ENVIRONMENT_MESSAGE,
        submissionDebug: null,
      }));
      return;
    }

    // End-before-start reaches ServiceNow as an unhelpful 403 (GH #282) — catch it here instead.
    const environmentDateErrors = listEnvironmentDateOrderErrors(state);
    if (environmentDateErrors.length > 0) {
      setState((previousState) => ({
        ...previousState,
        isSubmitting: false,
        submitResult: environmentDateErrors.join(' '),
        submissionDebug: null,
      }));
      return;
    }

    setState((previousState) => ({
      ...previousState,
      isSubmitting: true,
      submitResult: null,
      submissionDebug: null,
    }));
    const changeSubmissionTargets = buildChangeSubmissionTargets(state, environmentValueByKey);
    const createdChangeRecords: CreatedChangeRecord[] = [];
    let latestSubmissionDebug: ChgSubmissionDebug | null = null;

    try {
      const resolvedChangeManagerSysId = await resolveChangeManagerSubmissionValue(state.chgBasicInfo.changeManager);
      for (const changeSubmissionTarget of changeSubmissionTargets) {
        const chgPayload = buildChangeRequestPayload(state, changeSubmissionTarget);
        if (resolvedChangeManagerSysId) {
          // Write to both canonical and instance-specific alias so either field name is populated
          chgPayload.change_manager   = resolvedChangeManagerSysId;
          chgPayload.u_change_manager = resolvedChangeManagerSysId;
        }

        const responseData = await snowFetch<{ result: { number: string; sys_id?: unknown } }>(
          '/api/now/table/change_request',
          {
            method:  'POST',
            headers: { 'Content-Type': 'application/json' },
            body:    JSON.stringify(chgPayload),
          },
        );

        const changeNumber = responseData.result.number;
        const changeSysId = extractReferenceSysId(responseData.result.sys_id) || await fetchChangeSysIdByNumber(changeNumber);
        const createdChangeRecord: CreatedChangeRecord = {
          environmentLabel: changeSubmissionTarget.environmentLabel,
          changeNumber,
          changeSysId,
          environmentKey: changeSubmissionTarget.environmentKey,
        };
        createdChangeRecords.push(createdChangeRecord);
        const ctaskChangeDefaults: ChangeTaskDefaults = {
          configItemSysId:  changeSubmissionTarget.configItem.sysId,
          plannedStartDate: changeSubmissionTarget.plannedStartDate,
          plannedEndDate:   changeSubmissionTarget.plannedEndDate,
        };

        // Framework-First drift (feature 040, drift 1): the create path staged the same CTASKs on every
        // environment's change, but Business Checkout belongs on Production and not on REL. Rather than fork
        // this release-critical loop into the SNow Wizard, an optional plan narrows the staged list per
        // target. With no plan (every Toolbox caller) the filter returns the very same list, so behaviour is
        // byte-identical.
        const targetChangeTasks = changeSubmissionTarget.environmentLabel
          ? filterStagedCtasksForEnvironment(state.changeTasks, options?.ctaskEnvironmentPlan, changeSubmissionTarget.environmentLabel as PlanEnvironmentKey)
          : state.changeTasks;

        // Reconcile mode (per-template): update the CTASKs ServiceNow auto-created to
        // match the staged ones by order, then create the remainder — for teams whose
        // change process auto-spawns CTASKs.
        if (options?.reconcileAutoCtasks ?? state.reconcileAutoCtasks) {
          try {
            await reconcileStagedChangeTasks(changeSysId, targetChangeTasks, undefined, ctaskChangeDefaults);
          } catch (unknownError) {
            const errorMessage = unknownError instanceof Error ? unknownError.message : 'CTASK reconcile failed';
            throw new Error(`${changeNumber} created, but reconciling CTASKs did not fully complete. Check ServiceNow before retrying: ${errorMessage}`, {
              cause: unknownError,
            });
          }
        } else {
          // Default mode: the team-specific auto-CTASK rename, then create the staged tasks that
          // the rename did not already account for.
          let adoptedCtaskRoles: AdoptedCtaskRole[] = [];
          try {
            adoptedCtaskRoles = await updateAutoCreatedChangeTasks(changeSysId, state, changeSubmissionTarget.environmentKey);
          } catch (unknownError) {
            const errorMessage = unknownError instanceof Error ? unknownError.message : 'Auto-created CTASK updates failed';
            throw new Error(`${changeNumber} created, but auto-created CTASK updates failed. Check ServiceNow before retrying: ${errorMessage}`, {
              cause: unknownError,
            });
          }

          // A staged Implementation or Technical Checkout is the SAME task ServiceNow already made
          // and the rename above just corrected. Creating it again is what produced the duplicate
          // pair, one of them still naming a previous release's environment (GH #376).
          const ctasksToCreate = listStagedCtasksToCreate(
            targetChangeTasks,
            adoptedCtaskRoles,
            resolveImplementationCtaskPrefix(state),
          );
          if (ctasksToCreate.length > 0) {
            try {
              await createChangeTasks(changeSysId, ctasksToCreate, ctaskChangeDefaults);
            } catch (unknownError) {
              const errorMessage = unknownError instanceof Error ? unknownError.message : 'CTASK creation failed';
              const taskLabel = formatCtaskCount(ctasksToCreate.length);
              throw new Error(`${changeNumber} created, but ${taskLabel} did not fully complete. Check ServiceNow before retrying: ${errorMessage}`, {
                cause: unknownError,
              });
            }
          }
        }

        Object.assign(createdChangeRecord, await dateCreatedChangeTasks(changeSysId, changeSubmissionTarget, state.ctaskTimelinePlan));
        Object.assign(createdChangeRecord, await createOutageForProductionChange(
          changeSysId,
          changeSubmissionTarget,
          String(chgPayload.short_description ?? ''),
        ));

        latestSubmissionDebug = buildSubmissionDebugData(
          'create',
          changeNumber,
          chgPayload,
          responseData,
          null,
          [],
        );
      }

      const problemNote = await linkProblemsToCreatedChanges(createdChangeRecords, [...state.selectedIssueKeys]);
      const creationSummary = `${formatCreatedChangeSummary(createdChangeRecords, state.changeTasks.length)}${problemNote}`;
      useCrgSubmissionDebugStore.getState().updateLastSubmissionDebug(latestSubmissionDebug);
      isDraftKeptAfterCreateRef.current = Boolean(options?.shouldKeepDraft);
      if (options?.shouldKeepDraft) {
        setState((previousState) => ({ ...previousState, isSubmitting: false, submitResult: creationSummary, submissionDebug: latestSubmissionDebug }));
        return;
      }
      // Clear persisted progress after a successful submission — the next change starts fresh.
      justResetRef.current = true;
      try { localStorage.removeItem(draftStorageKey); } catch { /* non-fatal */ }
      setState(() => ({
        ...createDefaultCrgState(),
        isSubmitting: false,
        submitResult: creationSummary,
        currentStep:  6 as CrgStep,
        submissionDebug: latestSubmissionDebug,
      }));
    } catch (unknownError) {
      const errorMessage = unknownError instanceof Error ? unknownError.message : 'CHG creation failed';
      useCrgSubmissionDebugStore.getState().updateLastSubmissionDebug(latestSubmissionDebug);
      const partialFailureSummary = createdChangeRecords.length === 1 && changeSubmissionTargets.length === 1
        ? errorMessage
        : `${formatCreatedChangeSummary(createdChangeRecords, state.changeTasks.length)}; then a later submission failed: ${errorMessage}`;
      setState((previousState) => ({
        ...previousState,
        isSubmitting: false,
        submitResult: createdChangeRecords.length > 0 ? partialFailureSummary : 'Error: ' + errorMessage,
        submissionDebug: latestSubmissionDebug,
      }));
    }
  }, [state, draftStorageKey]);

  const actions = useMemo<CrgActions>(() => {
    return {
      setFetchMode,
      setProjectKey,
      setFixVersion,
      setCustomJql,
      fetchIssues,
      addIssues,
      toggleIssueSelection,
      selectAllIssues,
      generateDocs,
      updateGeneratedField,
      setShortDescriptionConfig,
      setChgBasicInfo,
      setChgPlanningAssessment,
      setChgPlanningContent,
      pinCustomSnowField,
      removeCustomSnowField,
      setCloneChgNumber,
      cloneFromChg,
      loadChgSnapshot,
      applyTemplate,
      addChangeTask,
      adoptIssues,
      removeChangeTask,
      updateChangeTask,
      duplicateChangeTask,
      moveChangeTask,
      setLinkedCtaskTemplateIds,
      setReconcileAutoCtasks,
      setCtaskTimelinePlan,
      appendTasksToExistingChg,
      updateExistingChg,
      cloneCtaskTemplate,
      updateEnvironment,
      goToStep,
      reset,
      createChg,
    };
  }, [
    setFetchMode, setProjectKey, setFixVersion, setCustomJql, fetchIssues, addIssues,
    toggleIssueSelection, selectAllIssues, generateDocs, updateGeneratedField,
    setShortDescriptionConfig,
    setChgBasicInfo, setChgPlanningAssessment, setChgPlanningContent,
    pinCustomSnowField, removeCustomSnowField,
    setCloneChgNumber, cloneFromChg, loadChgSnapshot, applyTemplate, addChangeTask, adoptIssues, removeChangeTask,
    updateChangeTask, duplicateChangeTask, moveChangeTask,
    setLinkedCtaskTemplateIds, setReconcileAutoCtasks, setCtaskTimelinePlan,
    appendTasksToExistingChg, cloneCtaskTemplate, updateEnvironment, goToStep, reset, createChg,
    updateExistingChg,
  ]);

  return { state, actions };
}
