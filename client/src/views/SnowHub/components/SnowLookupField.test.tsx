// SnowLookupField.test.tsx — Tests for the SNow reference typeahead search component.

import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { snowFetch } from '../../../services/snowApi.ts';
import { SnowLookupField } from './SnowLookupField.tsx';

vi.mock('../../../services/snowApi.ts', () => ({
  snowFetch: vi.fn(),
}));

function buildEmptyReference() {
  return { sysId: '', displayName: '' };
}

function buildResolvedReference() {
  return { sysId: 'usr-001', displayName: 'Jane Smith' };
}

function makeSuggestionResponse(records: Array<{ sys_id: string; name: string }>) {
  return {
    result: records.map((record) => ({
      sys_id: record.sys_id,
      name:   record.name,
    })),
  };
}

function makeSingleRecordResponse(record: { sys_id: string; name: string }) {
  return {
    result: {
      sys_id: record.sys_id,
      name:   record.name,
    },
  };
}

describe('SnowLookupField', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('renders the label and an empty input when no value is provided', () => {
    render(
      <SnowLookupField
        label="Assignment Group"
        tableName="sys_user_group"
        value={buildEmptyReference()}
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Assignment Group')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Search Assignment Group…')).toBeInTheDocument();
  });

  it('shows the display name in the input when a resolved reference is passed', () => {
    render(
      <SnowLookupField
        label="Assigned To"
        tableName="sys_user"
        value={buildResolvedReference()}
        onChange={vi.fn()}
      />,
    );

    const input = screen.getByLabelText('Assigned To') as HTMLInputElement;
    expect(input.value).toBe('Jane Smith');
  });

  it('resolves a cloned sys_id-only reference to a display name', async () => {
    const handleChange = vi.fn();
    vi.mocked(snowFetch).mockResolvedValueOnce(
      makeSingleRecordResponse({ sys_id: 'usr-001', name: 'Jane Smith' }) as never,
    );

    render(
      <SnowLookupField
        label="Change Manager"
        tableName="sys_user"
        value={{ sysId: 'usr-001', displayName: '' }}
        onChange={handleChange}
      />,
    );

    await act(async () => { await Promise.resolve(); });

    expect(screen.getByLabelText('Change Manager')).toHaveValue('Jane Smith');
    expect(handleChange).toHaveBeenCalledWith({ sysId: 'usr-001', displayName: 'Jane Smith' });
  });

  it('shows the checkmark badge when the reference is resolved (sysId is populated)', () => {
    render(
      <SnowLookupField
        label="Assigned To"
        tableName="sys_user"
        value={buildResolvedReference()}
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('resolved')).toBeInTheDocument();
  });

  it('does not show the checkmark when no sysId is set', () => {
    render(
      <SnowLookupField
        label="Assigned To"
        tableName="sys_user"
        value={buildEmptyReference()}
        onChange={vi.fn()}
      />,
    );

    expect(screen.queryByLabelText('resolved')).not.toBeInTheDocument();
  });

  it('does not fire the SNow search when the input is blank or whitespace only', async () => {
    // fireEvent.change is used here (instead of userEvent.type) to avoid internal
    // setTimeout delays in userEvent that conflict with vi.useFakeTimers().
    render(
      <SnowLookupField
        label="Assignment Group"
        tableName="sys_user_group"
        value={buildEmptyReference()}
        onChange={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Assignment Group'), { target: { value: ' ' } });
    await act(async () => { vi.runAllTimers(); });

    expect(vi.mocked(snowFetch)).not.toHaveBeenCalled();
  });

  it('fires a debounced SNow search after the user types one character', async () => {
    vi.mocked(snowFetch).mockResolvedValueOnce(
      makeSuggestionResponse([{ sys_id: 'grp-001', name: 'Platform Team' }]) as never,
    );

    render(
      <SnowLookupField
        label="Assignment Group"
        tableName="sys_user_group"
        value={buildEmptyReference()}
        onChange={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Assignment Group'), { target: { value: 'P' } });
    // act(async) flushes the debounce timer AND awaits the resulting snowFetch promise.
    await act(async () => { vi.runAllTimers(); });

    expect(vi.mocked(snowFetch)).toHaveBeenCalledWith(
      expect.stringContaining('/api/now/table/sys_user_group'),
    );
  });

  it('shows the returned suggestions in a dropdown list', async () => {
    vi.mocked(snowFetch).mockResolvedValueOnce(
      makeSuggestionResponse([
        { sys_id: 'grp-001', name: 'Platform Team' },
        { sys_id: 'grp-002', name: 'Platform Ops' },
      ]) as never,
    );

    render(
      <SnowLookupField
        label="Assignment Group"
        tableName="sys_user_group"
        value={buildEmptyReference()}
        onChange={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Assignment Group'), { target: { value: 'Pl' } });
    await act(async () => { vi.runAllTimers(); });

    expect(screen.getByText('Platform Team')).toBeInTheDocument();
    expect(screen.getByText('Platform Ops')).toBeInTheDocument();
  });

  it('shows a scroll cue when many suggestions are returned', async () => {
    vi.mocked(snowFetch).mockResolvedValueOnce(
      makeSuggestionResponse([
        { sys_id: 'grp-001', name: 'Platform Team' },
        { sys_id: 'grp-002', name: 'Platform Ops' },
        { sys_id: 'grp-003', name: 'Platform Security' },
        { sys_id: 'grp-004', name: 'Platform Reliability' },
        { sys_id: 'grp-005', name: 'Platform SRE' },
        { sys_id: 'grp-006', name: 'Platform Architecture' },
      ]) as never,
    );

    render(
      <SnowLookupField
        label="Assignment Group"
        tableName="sys_user_group"
        value={buildEmptyReference()}
        onChange={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Assignment Group'), { target: { value: 'Pl' } });
    await act(async () => { vi.runAllTimers(); });

    expect(screen.getByText('Scroll for more results')).toBeInTheDocument();
  });

  it('calls onChange with the selected reference when a suggestion is clicked', async () => {
    const handleChange = vi.fn();
    vi.mocked(snowFetch).mockResolvedValueOnce(
      makeSuggestionResponse([{ sys_id: 'grp-001', name: 'Platform Team' }]) as never,
    );

    render(
      <SnowLookupField
        label="Assignment Group"
        tableName="sys_user_group"
        value={buildEmptyReference()}
        onChange={handleChange}
      />,
    );

    fireEvent.change(screen.getByLabelText('Assignment Group'), { target: { value: 'Pl' } });
    await act(async () => { vi.runAllTimers(); });

    expect(screen.getByText('Platform Team')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByText('Platform Team'));

    expect(handleChange).toHaveBeenCalledWith({ sysId: 'grp-001', displayName: 'Platform Team' });
  });

  it('fills the input with the selected display name after picking a suggestion', async () => {
    vi.mocked(snowFetch).mockResolvedValueOnce(
      makeSuggestionResponse([{ sys_id: 'grp-001', name: 'Platform Team' }]) as never,
    );

    const { rerender } = render(
      <SnowLookupField
        label="Assignment Group"
        tableName="sys_user_group"
        value={buildEmptyReference()}
        onChange={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Assignment Group'), { target: { value: 'Pl' } });
    await act(async () => { vi.runAllTimers(); });

    expect(screen.getByText('Platform Team')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByText('Platform Team'));

    // Simulate the parent updating value after onChange fires.
    rerender(
      <SnowLookupField
        label="Assignment Group"
        tableName="sys_user_group"
        value={{ sysId: 'grp-001', displayName: 'Platform Team' }}
        onChange={vi.fn()}
      />,
    );

    const input = screen.getByLabelText('Assignment Group') as HTMLInputElement;
    expect(input.value).toBe('Platform Team');
  });

  it('clears the sysId (calls onChange with empty sysId) when the user edits the resolved input', async () => {
    const handleChange = vi.fn();

    render(
      <SnowLookupField
        label="Assigned To"
        tableName="sys_user"
        value={buildResolvedReference()}
        onChange={handleChange}
      />,
    );

    // Editing the text should immediately call onChange with sysId cleared.
    fireEvent.change(screen.getByLabelText('Assigned To'), { target: { value: 'Jane Smithx' } });

    expect(handleChange).toHaveBeenCalledWith(
      expect.objectContaining({ sysId: '' }),
    );
  });

  it('does not crash and shows no suggestions when snowFetch rejects', async () => {
    vi.mocked(snowFetch).mockRejectedValueOnce(new Error('Relay not connected') as never);

    render(
      <SnowLookupField
        label="Config Item"
        tableName="cmdb_ci"
        value={buildEmptyReference()}
        onChange={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Config Item'), { target: { value: 'Se' } });
    await act(async () => { vi.runAllTimers(); });

    // Should not throw — just silently collapse the dropdown.
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('disables the input when isDisabled is true', () => {
    render(
      <SnowLookupField
        label="Assignment Group"
        tableName="sys_user_group"
        value={buildEmptyReference()}
        onChange={vi.fn()}
        isDisabled
      />,
    );

    expect(screen.getByLabelText('Assignment Group')).toBeDisabled();
  });

  describe('when asked to warn about unpicked text (the SNow Wizard)', () => {
    function renderWarningField(onChange = vi.fn()) {
      render(<SnowLookupField label="Owner" tableName="sys_user" value={buildEmptyReference()} onChange={onChange} shouldWarnWhenUnpicked hint="The person in charge." />);
      return onChange;
    }

    it('says "Not chosen yet" when text was typed, nothing was picked and the search finds several people', async () => {
      vi.mocked(snowFetch).mockResolvedValue(makeSuggestionResponse([{ sys_id: 'a', name: 'Jane Smith' }, { sys_id: 'b', name: 'Jane Jones' }]));
      renderWarningField();
      fireEvent.change(screen.getByLabelText('Owner'), { target: { value: 'Jane' } });
      expect(screen.getByLabelText('Owner')).toHaveAttribute('data-unpicked', 'true');
      await act(async () => { fireEvent.blur(screen.getByLabelText('Owner')); });
      expect(screen.getByRole('alert')).toHaveTextContent('Not chosen yet. Pick a person from the list.');
    });

    it('says it too when the search finds nothing', async () => {
      vi.mocked(snowFetch).mockResolvedValue(makeSuggestionResponse([]));
      renderWarningField();
      fireEvent.change(screen.getByLabelText('Owner'), { target: { value: 'Zed' } });
      await act(async () => { fireEvent.blur(screen.getByLabelText('Owner')); });
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });

    it('picks the only match on its own and says so', async () => {
      vi.mocked(snowFetch).mockResolvedValue(makeSuggestionResponse([{ sys_id: 'a', name: 'Jane Smith' }]));
      const onChange = renderWarningField();
      fireEvent.change(screen.getByLabelText('Owner'), { target: { value: 'Jane Sm' } });
      await act(async () => { fireEvent.blur(screen.getByLabelText('Owner')); });
      expect(onChange).toHaveBeenCalledWith({ sysId: 'a', displayName: 'Jane Smith' });
      expect(screen.getByRole('status')).toHaveTextContent('Picked Jane Smith.');
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('stays quiet for an empty box, and clears the message when the user types again', async () => {
      vi.mocked(snowFetch).mockResolvedValue(makeSuggestionResponse([]));
      renderWarningField();
      await act(async () => { fireEvent.blur(screen.getByLabelText('Owner')); });
      expect(screen.queryByRole('alert')).toBeNull();
      fireEvent.change(screen.getByLabelText('Owner'), { target: { value: 'Zed' } });
      await act(async () => { fireEvent.blur(screen.getByLabelText('Owner')); });
      fireEvent.change(screen.getByLabelText('Owner'), { target: { value: 'Zed2' } });
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('shows its hint', () => {
      renderWarningField();
      expect(screen.getByText('The person in charge.')).toBeInTheDocument();
    });
  });

  it('does nothing on leaving an unpicked box when the option is off (Toolbox behaviour)', async () => {
    render(<SnowLookupField label="Owner" tableName="sys_user" value={buildEmptyReference()} onChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Owner'), { target: { value: 'Jane' } });
    await act(async () => { fireEvent.blur(screen.getByLabelText('Owner')); });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText('Owner')).not.toHaveAttribute('data-unpicked');
  });
});
