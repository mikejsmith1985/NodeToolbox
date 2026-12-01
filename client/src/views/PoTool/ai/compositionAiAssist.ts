// compositionAiAssist.ts — The optional AI accelerator for Feature Composition.
//
// Same contract as the splitter's: prompt out, strictly-validated reply in, nothing written to Jira, and
// every proposal editable before it counts.
//
// What is different is the input. A composition already has everything the assistant needs — the PO's own
// words about the Feature, plus the Confluence page, the spreadsheet, the tickets and the notes they
// gathered. The prompt's job is to hand all of that over at once, which is exactly the context-switching
// the tab exists to remove.
//
// The answer is asked for as a labelled document plus a fill-in table for Jira fields, because Google's AI Mode — the
// team's only assistant — ignores JSON instructions and writes documents (GH #499). compositionReplySections.ts reads
// that document back into the JSON shape validated here; a JSON reply from any other assistant is still read.
//
// See specs/017-po-feature-tools/contracts/ai-assist-json.md.

import { extractJsonPayload } from '../../../utils/extractJsonPayload.ts';
import type { ReadinessCriterion } from '../coaching/definitionOfReady';
import type { CompositionDraft } from '../drafts/draftModel';
import { describeSourceOrigin, describeSourceTitle, readSourceText } from '../sources/sourceModel';
import { stripAiAttribution, VALIDATION_MARKER } from './featureDocSections.ts';
import { mergeEnrichedDescription } from './featureEnrichMerge.ts';
import { buildCompositionAnswerLayout, buildCompositionSectionsFollowUp, readCompositionReplySections } from './compositionReplySections.ts';
import type { AiIngestResult } from './splitAiAssist';
import { describeEnterpriseFeatureRules } from '../../../domain/featureStateGates.ts';

/** The fixed discriminator the assistant must echo. */
const COMPOSITION_INGEST_KIND = 'featureCompositionIngest';

/** A proposed Feature draft. Every field is editable, and none of it is applied until accepted. */
export interface CompositionProposal {
  summary: string;
  description: string;
  acceptanceCriteria: string;
  /** Only field ids the prompt whitelisted; anything invented is dropped and reported. */
  fields: Record<string, unknown>;
  rationale: string;
}

/** How much of one source to include, so a long page cannot crowd out everything else. */
const MAX_SOURCE_TEXT_LENGTH = 4000;

/** Trims one source's text and says plainly when it has been cut. */
function readTrimmedSourceText(sourceText: string): string {
  if (sourceText.length <= MAX_SOURCE_TEXT_LENGTH) {
    return sourceText;
  }
  return `${sourceText.slice(0, MAX_SOURCE_TEXT_LENGTH)}\n… (truncated — open the source for the rest)`;
}

/**
 * What the prompt says when an existing Feature is being enriched rather than a new one written.
 *
 * The Feature's own description is included WHOLE — never trimmed — and marked as text to keep. A Feature already
 * carrying a requirements document must come back with that document intact plus what was missing, not a summary
 * of it (GH #387). Toolbox merges the answer into the existing text either way, so this is the polite version of a
 * guarantee the code already enforces.
 */
function buildExistingFeatureBlock(draft: CompositionDraft): string[] {
  const existingDescription = draft.description.trim();
  if (draft.existingIssueKey === null || existingDescription === '') {
    return [];
  }
  return [
    `This Feature already exists as ${draft.existingIssueKey}, and it already says the following.`,
    'KEEP every line of it. Do not rewrite it, shorten it, summarise it, or re-order it.',
    'Return ONLY what should be ADDED: sections it is missing, and detail it does not yet state.',
    'Anything already below will be kept automatically, so you do not need to repeat it.',
    '--- the Feature as it stands ---',
    existingDescription,
    '--- end of the Feature as it stands ---',
    '',
  ];
}

/**
 * Builds the prompt a PO copies into their assistant.
 *
 * The PO's own words lead, deliberately: the gathered material is evidence, but their explanation is the
 * intent, and an assistant handed only documents will write a summary of the documents (FR-031).
 */
export function buildCompositionPrompt(
  draft: CompositionDraft,
  readinessCriteria: readonly ReadinessCriterion[],
  writableFieldNamesById: Readonly<Record<string, string>>,
  /** For select fields (e.g. Initiative Type), the allowed option labels so the AI picks a real one. */
  allowedValuesByFieldId: Readonly<Record<string, string[]>> = {},
): string {
  const sourceBlocks = draft.sources.map((source) => [
    `--- ${describeSourceTitle(source)} (${describeSourceOrigin(source)}) ---`,
    readTrimmedSourceText(readSourceText(source)),
  ].join('\n'));

  const readinessLines = readinessCriteria
    .map((criterion) => `  - ${criterion.name}: ${criterion.description}`)
    .join('\n');

  const writableFieldEntries = Object.entries(writableFieldNamesById);
  const fieldLines = writableFieldEntries.length > 0
    ? writableFieldEntries.map(([fieldId, fieldName]) => {
      const options = allowedValuesByFieldId[fieldId];
      // For a select field, hand the AI the real option labels so it never invents an invalid value.
      const optionsHint = options && options.length > 0 ? ` — choose exactly one of: ${options.join(', ')}` : '';
      return `  - "${fieldId}" (${fieldName})${optionsHint}`;
    }).join('\n')
    : '  (none — do not include a "fields" object or a Jira fields table)';

  return [
    'You are helping a Product Owner write a Jira Feature so their team can understand and commit to it.',
    '',
    'The Product Owner describes it like this:',
    draft.poNarrative.trim() || '(they have not written this yet — work from the material below)',
    '',
    draft.summary.trim() !== '' ? `Their current draft summary: ${draft.summary}` : 'They have no draft summary yet.',
    '',
    ...buildExistingFeatureBlock(draft),
    sourceBlocks.length > 0
      ? `They have gathered the following material:\n\n${sourceBlocks.join('\n\n')}`
      : 'They have not gathered any supporting material.',
    '',
    'A Feature is ready when:',
    readinessLines,
    '',
    // Read from the one module that encodes the org's published table, so the AI writes toward
    // exactly the criteria the Feature is later measured against by the readiness checks.
    describeEnterpriseFeatureRules(),
    '',
    'Write the Feature so it meets that bar. Lead the description with the problem and who has it, not the',
    'solution. Make every acceptance criterion something a tester could check without asking a question.',
    '',
    'Structure the description as these nine sections, in this exact order, each on its own line as a "Label:" heading:',
    '  Description, Benefit Hypothesis, Acceptance Criteria, Assumptions, Dependencies, In Scope, Out of Scope, Risks,',
    '  Non-Functional Requirements (NFR).',
    'Populate every section from the material. Where the material does not give you enough to be sure, still propose',
    'content but BEGIN that section with one of these exact markers, chosen by the section\'s nature:',
    `  ${VALIDATION_MARKER.business}  |  ${VALIDATION_MARKER.technical}  |  ${VALIDATION_MARKER.both}`,
    'Write the FULL acceptance criteria in the ACCEPTANCE_CRITERIA section — it goes BOTH into the description AND into',
    'Jira\'s own Acceptance Criteria field, so do not shorten it.',
    'In the Risks section, include any existing Jira issue key the material references for a risk — do not invent keys.',
    'Never state or imply that any of this was written, generated, or drafted by AI. A validation marker means the',
    'information is missing — it is never a disclaimer about AI authorship.',
    '',
    'You may set ONLY these Jira fields, using the exact ids given. Do not invent field ids:',
    fieldLines,
    '',
    'Do not invent facts that are not in the material or the Product Owner\'s description. Do not choose the',
    'project or the issue type — the Product Owner does that.',
    '',
    buildCompositionAnswerLayout(COMPOSITION_INGEST_KIND, writableFieldNamesById),
  ].join('\n');
}

/** Coerces anything to a trimmed string. */
function readTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** What reading a reply produced: the payload to validate, or the error and follow-up to show instead. */
interface PayloadReading {
  payload?: Record<string, unknown>;
  error?: string;
  followUpPrompt?: string;
}

const NO_PAYLOAD_ERROR = 'No JSON object found in the assistant response.';
const INVALID_JSON_ERROR = 'The assistant response was not valid JSON.';

/** A JSON reply's object, 'invalid' when a JSON-looking block would not parse, or null when there is none. */
function readJsonReplyObject(responseText: string): Record<string, unknown> | 'invalid' | null {
  let jsonText: string;
  try {
    jsonText = extractJsonPayload(responseText);
  } catch {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(jsonText);
    return typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : 'invalid';
  } catch {
    return 'invalid';
  }
}

/**
 * Reads the payload object. A JSON reply (any assistant but AI Mode) is read as before; otherwise the reply is read as
 * the labelled document the prompt asks for. A document missing required sections is NOT read — nothing missing is
 * ever filled in — and a follow-up asks for only those sections.
 */
function readPayloadObject(responseText: string, isEnrichingExisting: boolean): PayloadReading {
  const jsonReply = readJsonReplyObject(responseText);
  if (jsonReply !== null && jsonReply !== 'invalid') {
    return { payload: jsonReply };
  }
  const reading = readCompositionReplySections(responseText, COMPOSITION_INGEST_KIND, isEnrichingExisting);
  const followUpPrompt = buildCompositionSectionsFollowUp(reading);
  if (reading.payloadText === null) {
    return { error: jsonReply === 'invalid' ? INVALID_JSON_ERROR : NO_PAYLOAD_ERROR, followUpPrompt };
  }
  if (reading.missingSections.length > 0) {
    const missingNames = reading.missingSections.map((section) => section.marker).join(', ');
    return {
      error: `The reply left out ${missingNames}. Copy the follow-up below into the same Copilot chat, add its reply under this one, then read it again.`,
      followUpPrompt,
    };
  }
  return { payload: JSON.parse(reading.payloadText) as Record<string, unknown> };
}

/**
 * Ingests a composed-Feature proposal.
 *
 * Never throws. A field the prompt did not whitelist is dropped WITH an error rather than passed
 * through — an assistant must not be able to steer a write at a field nobody offered it (FR-037).
 */
export function parseCompositionIngest(
  responseText: string,
  writableFieldIds: readonly string[],
  /**
   * The Feature's description as it stands, when an existing Feature is being enriched. The proposal is MERGED
   * into it — every existing line survives and only new lines are added — so enriching can never quietly rewrite
   * a Feature that already carries a full requirements document (GH #387). Empty for a new Feature.
   */
  existingDescription = '',
): AiIngestResult<CompositionProposal> {
  const { payload, error, followUpPrompt } = readPayloadObject(responseText, existingDescription.trim() !== '');
  if (!payload) {
    return { items: [], errors: [error!], followUpPrompt };
  }

  if (payload.kind !== COMPOSITION_INGEST_KIND) {
    return {
      items: [],
      errors: [`Response kind "${String(payload.kind)}" is not ${COMPOSITION_INGEST_KIND}.`],
    };
  }
  if (typeof payload.feature !== 'object' || payload.feature === null) {
    return { items: [], errors: ['The "feature" field is missing or is not an object.'] };
  }

  const candidate = payload.feature as Record<string, unknown>;
  const summary = readTrimmedString(candidate.summary);
  if (summary === '') {
    return { items: [], errors: ['The proposed Feature is missing a summary.'] };
  }

  const errors: string[] = [];
  const fields: Record<string, unknown> = {};
  const allowedFieldIds = new Set(writableFieldIds);

  if (typeof candidate.fields === 'object' && candidate.fields !== null) {
    Object.entries(candidate.fields as Record<string, unknown>).forEach(([fieldId, fieldValue]) => {
      if (!allowedFieldIds.has(fieldId)) {
        errors.push(`Field "${fieldId}" is not a known field for this project, so it was ignored.`);
        return;
      }
      fields[fieldId] = fieldValue;
    });
  }

  // Guarantee the description is the complete nine-section document (missing sections flagged for validation),
  // carries no AI self-attribution (FR-003, FR-004), and — when enriching — still contains every line the Feature
  // already had. The merge is what protects the existing text; the prompt only asks nicely (GH #387).
  const description = stripAiAttribution(mergeEnrichedDescription(existingDescription, readTrimmedString(candidate.description)));

  return {
    items: [{
      summary,
      description,
      acceptanceCriteria: readTrimmedString(candidate.acceptanceCriteria),
      fields,
      rationale: readTrimmedString(candidate.rationale),
    }],
    errors,
  };
}
