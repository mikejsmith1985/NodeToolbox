// ResumedJobNotice.test.tsx — Proves the notice appears only for a picked-up job and offers Start over.

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import ResumedJobNotice from './ResumedJobNotice.tsx';

describe('ResumedJobNotice', () => {
  it('says when the job was last used and offers Start over', () => {
    const onStartOver = vi.fn();
    render(<ResumedJobNotice resumedAgeText="5 minutes ago" onStartOver={onStartOver} />);
    expect(screen.getByRole('note').textContent).toContain('Picked up where you left off (last used 5 minutes ago).');
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    expect(onStartOver).toHaveBeenCalled();
  });

  it('shows nothing for a fresh job', () => {
    render(<ResumedJobNotice resumedAgeText={null} onStartOver={vi.fn()} />);
    expect(screen.queryByRole('note')).toBeNull();
  });
});
