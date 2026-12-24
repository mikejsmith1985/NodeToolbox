// RcpRulesEditor.test.tsx — The dates, rules and email are changed, filled in from Copilot or a teammate, and saved only when asked.

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BUILT_IN_RCP_POLICY, readRcpPolicy } from '../../views/SnowHub/rcp/rcpPolicy.ts';
import { writeRcpPolicyText } from '../../views/SnowHub/rcp/rcpPolicyText.ts';
import { RCP_RULES_FILE_NAME, ShareRules } from './RcpRulesExchange.tsx';
import RcpRulesEditor from './RcpRulesEditor.tsx';

const saveButton = () => screen.getByRole('button', { name: 'Save the rules' });
const pasteInto = (field: HTMLElement, text: string) => fireEvent.paste(field, { clipboardData: { getData: () => text } });

describe('RcpRulesEditor', () => {
  beforeEach(() => localStorage.clear());

  it('changes the last day only once it is saved, and says what will change', () => {
    const onSaved = vi.fn();
    render(<RcpRulesEditor onSaved={onSaved} />);
    expect(saveButton()).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Last day'), { target: { value: '2027-03-31' } });
    expect(within(screen.getByLabelText('What will change')).getByText('Last day: 2027-01-19 → 2027-03-31')).toBeInTheDocument();
    expect(readRcpPolicy().lastDayIso).toBe('2027-01-19');

    fireEvent.click(saveButton());
    expect(readRcpPolicy().lastDayIso).toBe('2027-03-31');
    expect(onSaved).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Put the built-in rules back' }));
    expect(readRcpPolicy()).toEqual(BUILT_IN_RCP_POLICY);
  });

  it('switches a rule off, and edits a list with commas as it is typed', () => {
    render(<RcpRulesEditor />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Director listed as Requested By' }));
    const riskField = screen.getByLabelText(/risk levels/);
    fireEvent.change(riskField, { target: { value: 'High,' } });
    expect(riskField).toHaveValue('High,');
    fireEvent.change(riskField, { target: { value: 'High, Critical' } });
    fireEvent.click(saveButton());
    expect(readRcpPolicy().director.isOn).toBe(false);
    expect(readRcpPolicy().leadTime.riskLevels).toEqual(['High', 'Critical']);
  });

  it('adds an extra rule, and will not save it half filled in', () => {
    render(<RcpRulesEditor />);
    fireEvent.click(screen.getByRole('button', { name: 'Add another rule' }));
    expect(saveButton()).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Name of the rule'), { target: { value: 'War room' } });
    fireEvent.change(screen.getByLabelText('What it asks for'), { target: { value: 'A war room is booked.' } });
    fireEvent.click(saveButton());
    expect(readRcpPolicy().extraRules).toEqual([{ title: 'War room', isOn: true, field: null, words: [], instruction: 'A war room is booked.' }]);
  });

  it('will not save an email that lost the director or manager', () => {
    render(<RcpRulesEditor />);
    fireEvent.change(screen.getByLabelText('The email'), { target: { value: 'Subject: {{change number}}\nHello' } });
    expect(screen.getByText('The approval email must use {{director or manager}}.')).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });

  it('fills the boxes from Copilot\'s answer as it is pasted, lists what it could not use, and waits for the save', () => {
    render(<RcpRulesEditor />);
    fireEvent.change(screen.getByLabelText('Paste the new rules from Change Management'), { target: { value: 'The freeze now ends March 31.' } });
    pasteInto(screen.getByLabelText(/Paste Copilot.s answer here/), '```\n=== PERIOD ===\nLast day: 2027-03-31\nFirst day: soon\n=== END ===\n```');
    expect(screen.getByLabelText('Last day')).toHaveValue('2027-03-31');
    expect(screen.getByRole('alert')).toHaveTextContent('First day: soon');
    expect(readRcpPolicy().lastDayIso).toBe('2027-01-19');
  });

  it('says so when a pasted text holds no rules', () => {
    render(<RcpRulesEditor />);
    pasteInto(screen.getByLabelText('Paste rules a teammate sent you'), 'hello');
    expect(screen.getByRole('status')).toHaveTextContent('No rules were found');
  });
});

describe('ShareRules', () => {
  it('saves the rules to a file a teammate can bring in', async () => {
    const saveFile = vi.fn();
    const onReadText = vi.fn(() => 'Filled in');
    render(<ShareRules policy={BUILT_IN_RCP_POLICY} onReadText={onReadText} saveFile={saveFile} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save the rules to a file' }));
    const savedFile = saveFile.mock.calls[0][0] as { fileName: string; blob: Blob };
    expect(savedFile.fileName).toBe(RCP_RULES_FILE_NAME);

    fireEvent.change(screen.getByLabelText('Or choose the file they sent'), { target: { files: [new File([savedFile.blob], savedFile.fileName)] } });
    await waitFor(() => expect(onReadText).toHaveBeenCalledWith(writeRcpPolicyText(BUILT_IN_RCP_POLICY)));
  });
});
