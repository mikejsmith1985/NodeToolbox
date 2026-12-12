// FixSaveStatus.test.tsx — Proves each fix's save is reported in plain words: saving, saved to which changes, not saved
// with Try again, and a conflict with both values and the user's choice.

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { CreatedChangeSaver, FixSaveStatus as FixSaveStatusValue } from '../useCreatedChangeSaver.ts';
import FixSaveStatus from './FixSaveStatus.tsx';

function buildSaver(status?: FixSaveStatusValue): CreatedChangeSaver {
  return {
    isActive: true, unsavedChangeNumbers: [], statusByFix: status ? { writing: status } : {},
    requestSave: vi.fn(), saveMineAnyway: vi.fn(), keepTheirs: vi.fn(),
  };
}

describe('FixSaveStatus', () => {
  it('shows nothing before the fix is saved, then saving, then where it was saved', () => {
    const { rerender, container } = render(<FixSaveStatus fixId="writing" saver={buildSaver()} />);
    expect(container.textContent).toBe('');
    rerender(<FixSaveStatus fixId="writing" saver={buildSaver({ kind: 'saving' })} />);
    expect(screen.getByRole('status').textContent).toBe('Saving to ServiceNow…');
    rerender(<FixSaveStatus fixId="writing" saver={buildSaver({ kind: 'saved', changeNumbers: ['CHG0012345', 'CHG0012346'] })} />);
    expect(screen.getByRole('status').textContent).toBe('✓ Saved to CHG0012345 and CHG0012346');
  });

  it('says why a save failed and tries again on request', () => {
    const saver = buildSaver({ kind: 'failed', reason: 'CHG1 refused it (HTTP 403)' });
    render(<FixSaveStatus fixId="writing" saver={saver} />);
    expect(screen.getByText('✗ Not saved: CHG1 refused it (HTTP 403)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(saver.requestSave).toHaveBeenCalledWith('writing');
  });

  it('shows both values when someone else changed the change, and lets the user choose', () => {
    const saver = buildSaver({ kind: 'conflicts', changeNumber: 'CHG1', conflicts: [{ fieldLabel: 'Backout plan', stepId: 'planning', loadedValue: '1. Roll back', serviceNowValue: 'Edited in ServiceNow', isEditedHere: false }] });
    render(<FixSaveStatus fixId="writing" saver={saver} />);
    expect(screen.getByRole('alertdialog', { name: 'Changed in ServiceNow' })).toBeTruthy();
    expect(screen.getByText('Edited in ServiceNow')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save mine anyway' }));
    expect(saver.saveMineAnyway).toHaveBeenCalledWith('writing');
    fireEvent.click(screen.getByRole('button', { name: "Don't save" }));
    expect(saver.keepTheirs).toHaveBeenCalledWith('writing');
  });
});
