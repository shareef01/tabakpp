import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ProtocolFormOverlay } from './ProtocolFormOverlay';

vi.mock('../../hooks/useKeyboardInset', () => ({
  useKeyboardInset: () => 0,
}));

describe('ProtocolFormOverlay accessibility', () => {
  // Regression: these were <span> labels with no htmlFor, so a screen reader
  // announced both fields as an unnamed edit box.
  it('associates a real label with every field', () => {
    render(<ProtocolFormOverlay isOpen onClose={vi.fn()} onApply={vi.fn()} title="Create Counter" />);
    expect(screen.getByLabelText(/counter name/i)).toBeTruthy();
    expect(screen.getByLabelText(/daily quota/i)).toBeTruthy();
    expect(screen.getByLabelText(/unit price/i)).toBeTruthy();
  });
});

describe('ProtocolFormOverlay', () => {
  it('shows inline validation for blank counter names', async () => {
    const onApply = vi.fn();
    render(
      <ProtocolFormOverlay
        isOpen
        onClose={vi.fn()}
        onApply={onApply}
        title="Create Counter"
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /save|create|deploy|apply/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/enter a counter name/i);
    expect(onApply).not.toHaveBeenCalled();
  });

  it('exposes dialog semantics and close control', () => {
    render(
      <ProtocolFormOverlay
        isOpen
        onClose={vi.fn()}
        onApply={vi.fn()}
        title="Create Counter"
      />
    );

    expect(screen.getByRole('dialog', { name: /create counter/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /close counter form/i })).toBeInTheDocument();
  });

  it('offers cigarette, RYO, and custom only', () => {
    render(
      <ProtocolFormOverlay
        isOpen
        onClose={vi.fn()}
        onApply={vi.fn()}
        title="Create Counter"
      />
    );

    expect(screen.getByText('Cigarette')).toBeInTheDocument();
    expect(screen.getByText('RYO')).toBeInTheDocument();
    expect(screen.getByText('Custom')).toBeInTheDocument();
    expect(screen.queryByText('Joint')).not.toBeInTheDocument();
  });

  it('preserves a deliberate zero daily quota on save', async () => {
    const onApply = vi.fn().mockResolvedValue(undefined);
    render(
      <ProtocolFormOverlay
        isOpen
        onClose={vi.fn()}
        onApply={onApply}
        title="Create Counter"
        initialData={{ name: 'Abstain', limit: 0 }}
      />
    );

    fireEvent.change(screen.getByLabelText(/daily quota/i), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: /save counter/i }));

    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ limit: 0 }));
  });

  describe('baseline (item 3 — optional, never blocks onboarding)', () => {
    it('defaults to no baseline — "just track for now" needs no extra input', async () => {
      const onApply = vi.fn().mockResolvedValue(undefined);
      render(<ProtocolFormOverlay isOpen onClose={vi.fn()} onApply={onApply} title="Create Counter" />);

      fireEvent.change(screen.getByLabelText(/counter name/i), { target: { value: 'Cigarettes' } });
      fireEvent.click(screen.getByRole('button', { name: /save counter/i }));

      await waitFor(() => expect(onApply).toHaveBeenCalled());
      expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ baseline: null }));
    });

    it('saves a baseline once the toggle is enabled and a value entered', async () => {
      const onApply = vi.fn().mockResolvedValue(undefined);
      render(<ProtocolFormOverlay isOpen onClose={vi.fn()} onApply={onApply} title="Create Counter" />);

      fireEvent.change(screen.getByLabelText(/counter name/i), { target: { value: 'Cigarettes' } });
      fireEvent.click(screen.getByLabelText(/set a baseline to track reduction/i));
      fireEvent.change(screen.getByLabelText(/baseline \(before/i), { target: { value: '20' } });
      fireEvent.click(screen.getByRole('button', { name: /save counter/i }));

      await waitFor(() => expect(onApply).toHaveBeenCalled());
      expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ baseline: 20 }));
    });

    it('pre-fills an existing baseline when editing a tracker', () => {
      render(
        <ProtocolFormOverlay
          isOpen
          onClose={vi.fn()}
          onApply={vi.fn()}
          title="Configure Counter"
          initialData={{ name: 'Cigarettes', limit: 10, baseline: 25 }}
        />
      );
      expect(screen.getByLabelText(/baseline \(before/i)).toHaveValue(25);
    });

    it('dismisses modal on Escape key press', () => {
      const onClose = vi.fn();
      render(
        <ProtocolFormOverlay
          isOpen
          onClose={onClose}
          onApply={vi.fn()}
          title="Configure Counter"
        />
      );

      fireEvent.keyDown(document, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});

describe('ProtocolFormOverlay — F-09 rejected save', () => {
  it('stays open and shows the tracker-cap reason when onApply rejects with TRACKER_LIMIT', async () => {
    const onClose = vi.fn();
    const onApply = vi.fn().mockRejectedValue(new Error('TRACKER_LIMIT'));
    render(<ProtocolFormOverlay isOpen onClose={onClose} onApply={onApply} title="Create Counter" />);
    fireEvent.change(screen.getByLabelText(/counter name/i), { target: { value: 'Ninth' } });
    fireEvent.click(screen.getByRole('button', { name: /save|create|deploy|apply/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/up to 8 trackers/i);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('rejects out-of-range unit prices inline before submitting', async () => {
    const onApply = vi.fn();
    render(<ProtocolFormOverlay isOpen onClose={vi.fn()} onApply={onApply} title="Create Counter" />);
    fireEvent.change(screen.getByLabelText(/counter name/i), { target: { value: 'Cigarettes' } });
    fireEvent.change(screen.getByLabelText(/unit price/i), { target: { value: '1500' } });
    fireEvent.submit(screen.getByLabelText(/counter name/i).closest('form'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/unit price must be between 0 and 1,000/i);
    expect(onApply).not.toHaveBeenCalled();
  });
});
