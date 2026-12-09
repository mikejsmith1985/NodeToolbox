// ExportAllTemplates.test.tsx — Proves the Wizard can download all its templates as one Toolbox-format library file.

import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as ctaskTemplateShare from '../../views/SnowHub/ctaskTemplateShare.ts';
import type { CrgTemplate, CtaskTemplate } from '../../views/SnowHub/hooks/useCrgState.ts';
import ExportAllTemplates from './ExportAllTemplates.tsx';
import { TEMPLATE_LIBRARY_FILE_NAME, decodeTemplateLibraryShare } from './templateLibraryShare.ts';

const REFERENCE = { sysId: 'grp-1', displayName: 'Payments' };
const BLANK = { sysId: '', displayName: '' };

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

afterEach(() => vi.restoreAllMocks());

describe('ExportAllTemplates', () => {
  it('shows nothing when there are no templates', () => {
    const { container } = render(<ExportAllTemplates library={{ templates: [], ctaskTemplates: [] }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('downloads every change and task template, links kept, as one library file', async () => {
    const downloadSpy = vi.spyOn(ctaskTemplateShare, 'downloadShareFile').mockImplementation(() => undefined);
    render(<ExportAllTemplates library={{ templates: [buildTemplate('tpl-1', 'Monthly', ['task-1'])], ctaskTemplates: [buildTask('task-1', 'Deploy')] }} />);

    fireEvent.click(screen.getByRole('button', { name: 'Download all templates' }));

    const downloadedFile = downloadSpy.mock.calls[0][0];
    expect(downloadedFile.fileName).toBe(TEMPLATE_LIBRARY_FILE_NAME);
    const decoded = decodeTemplateLibraryShare(await downloadedFile.blob.text());
    expect(decoded.isValid && decoded.payload.templates[0].ctaskTemplateIds).toEqual(['task-1']);
    expect(screen.getByRole('status').textContent).toContain('1 change template and 1 task template');
  });
});
