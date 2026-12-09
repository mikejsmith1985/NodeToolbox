// templateEditorDraft.ts — What the template editor saves, and whether its name can be used (pure).
//
// A template keeps the picks, never the writing (templatePicks.ts). The editor follows that rule, with one care: a
// task card still exactly as its saved task left it keeps linking to that saved task, so saving a template again
// never piles up copies of its tasks.

import type { CrgTemplate, CtaskTemplate } from '../../views/SnowHub/hooks/useCrgState.ts';
import type { CrgDraftState } from './changeDraft.ts';
import { buildPicksOnlyDraft, keepTaskPicks } from './templatePicks.ts';
import { planStagedTaskLinks } from './templateSave.ts';
import type { TemplateDraft } from './useTemplateLibrary.ts';

/** The draft to save: picks only, with every unchanged linked task left whole so it is reused, not copied. */
export function buildTemplateEditorSaveDraft(draft: CrgDraftState, ctaskTemplates: readonly CtaskTemplate[]): TemplateDraft {
  const taskLinks = planStagedTaskLinks(draft.changeTasks, ctaskTemplates);
  return {
    ...buildPicksOnlyDraft(draft),
    changeTasks: draft.changeTasks.map((task, taskIndex) => (taskLinks[taskIndex].kind === 'reuse' ? task : keepTaskPicks(task))),
  };
}

/** How many new task templates saving this draft would add (tasks that are not an unchanged saved task). */
export function countNewTaskTemplates(draft: Pick<CrgDraftState, 'changeTasks'>, ctaskTemplates: readonly CtaskTemplate[]): number {
  return planStagedTaskLinks(draft.changeTasks, ctaskTemplates).filter((taskLink) => taskLink.kind === 'create').length;
}

/**
 * What is wrong with the name, or null when it can be used: it must not be blank, and must not be another
 * template's name (ignoring case and outer spaces). The template being edited may keep its own name.
 */
export function readTemplateNameProblem(name: string, templates: readonly Pick<CrgTemplate, 'id' | 'name'>[], editingTemplateId: string | null): string | null {
  const wantedName = name.trim().toLowerCase();
  if (wantedName === '') return 'Give the template a name.';
  const clashingTemplate = templates.find((template) => template.id !== editingTemplateId && template.name.trim().toLowerCase() === wantedName);
  return clashingTemplate ? `“${clashingTemplate.name}” is already a template. Pick another name.` : null;
}
