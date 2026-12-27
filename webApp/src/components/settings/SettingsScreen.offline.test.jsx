import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('../../firebase', () => ({ auth: { currentUser: null }, db: null }));
vi.mock('../../utils/security', async (importOriginal) => ({
  ...(await importOriginal()),
  compressAvatarFile: vi.fn(async () => 'data:image/jpeg;base64,new'),
}));

import { SettingsScreen } from './SettingsScreen';

// The copy App.jsx and useRegistry attach to a refused offline write.
const SETTINGS_COPY = 'Connect to the internet to change your settings.';
const PHOTO_COPY = 'Connect to the internet to change your photo.';

const offlineError = (message) => Object.assign(new Error(message), { code: 'offline' });
const otherError = () => Object.assign(new Error('backend detail'), { code: 'unavailable' });

const settings = {
  name: 'Sam',
  avatar: 'data:image/jpeg;base64,old',
  accent: '',
  widgetSize: 'MEDIUM',
  dayStartHour: 6,
  purchaseType: 'PACK',
  unitPrice: 0.4,
  unitsPerPack: 20,
};

const renderSettings = (error, onUpd = vi.fn().mockRejectedValue(error)) => {
  const onUpdAvatar = vi.fn().mockRejectedValue(error);
  const screenWith = (overrides) => (
    <SettingsScreen
      configs={[]}
      user={{ uid: 'u1', email: 'sam@example.com', displayName: 'Sam' }}
      settings={{ ...settings, ...overrides }}
      onAdd={vi.fn()}
      onReo={vi.fn()}
      onEditP={vi.fn()}
      onUpd={onUpd}
      onDel={vi.fn()}
      onUpdAvatar={onUpdAvatar}
    />
  );
  const view = render(screenWith());
  const updateSettings = (overrides) => view.rerender(screenWith(overrides));
  return { ...view, onUpd, onUpdAvatar, updateSettings };
};

const daySlider = () => screen.getByRole('slider', { name: 'Day start hour' });
const moveDaySlider = (hour) => fireEvent.change(daySlider(), { target: { value: String(hour) } });
const advance = (ms) => act(() => vi.advanceTimersByTimeAsync(ms));

const expectDayStart = (hour, text) => {
  expect(daySlider()).toHaveValue(String(hour));
  expect(daySlider()).toHaveAttribute('aria-valuetext', text);
};

const expectAlert = async (title, message) => {
  const alert = await screen.findByRole('alert');
  expect(within(alert).getByText(title)).toBeInTheDocument();
  expect(within(alert).getByText(message)).toBeInTheDocument();
};

const pickPhoto = (container) => fireEvent.change(
  container.querySelector('input[type="file"]'),
  { target: { files: [new File(['x'], 'me.png', { type: 'image/png' })] } }
);

const removePhoto = () => {
  fireEvent.click(screen.getByTitle('Remove avatar'));
  const dialog = screen.getByRole('dialog', { name: 'Delete photo?' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
};

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.each([
  ['refused offline', true],
  ['failed for another reason', false],
])('Settings save %s', (_label, offline) => {
  const settingsError = () => (offline ? offlineError(SETTINGS_COPY) : otherError());
  const photoError = () => (offline ? offlineError(PHOTO_COPY) : otherError());

  it('explains the display name failure', async () => {
    const { onUpd } = renderSettings(settingsError());
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
    await expectAlert('Profile', offline ? SETTINGS_COPY : 'Could not save name.');
    expect(onUpd).toHaveBeenCalledWith({ name: 'Sam' });
  });

  it('explains the economics failure', async () => {
    const { onUpd } = renderSettings(settingsError());
    fireEvent.click(screen.getByRole('button', { name: 'Save economics' }));
    await expectAlert('Economics', offline ? SETTINGS_COPY : 'Could not save economics.');
    expect(onUpd).toHaveBeenCalledWith(expect.objectContaining({ purchaseType: 'PACK', unitsPerPack: 20 }));
  });

  it('explains the day start failure once the slider settles', async () => {
    vi.useFakeTimers();
    const { onUpd } = renderSettings(settingsError());
    fireEvent.change(screen.getByRole('slider', { name: 'Day start hour' }), { target: { value: '9' } });
    await act(() => vi.advanceTimersByTimeAsync(599));
    expect(onUpd).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(onUpd).toHaveBeenCalledWith({ dayStartHour: 9 });
    vi.useRealTimers();
    await expectAlert('Day start', offline ? SETTINGS_COPY : 'Could not update day start.');
  });

  it('puts the day start slider back', async () => {
    vi.useFakeTimers();
    const { onUpd } = renderSettings(settingsError());
    moveDaySlider(9);
    expectDayStart(9, '9:00 AM');
    await advance(600);
    expect(onUpd).toHaveBeenCalledWith({ dayStartHour: 9 });
    expectDayStart(6, '6:00 AM');
  });

  it('puts the slider back after a day start preset and does not retry', async () => {
    vi.useFakeTimers();
    const { onUpd } = renderSettings(settingsError());
    fireEvent.click(screen.getByRole('button', { name: 'Noon' }));
    await advance(0);
    expectDayStart(6, '6:00 AM');
    await advance(600);
    expectDayStart(6, '6:00 AM');
    expect(onUpd).toHaveBeenCalledOnce();
    expect(onUpd).toHaveBeenCalledWith({ dayStartHour: 12 });
  });

  it('explains the appearance failure', async () => {
    const { onUpd } = renderSettings(settingsError());
    fireEvent.click(screen.getByRole('radio', { name: 'Compact' }));
    await expectAlert('Settings', offline ? SETTINGS_COPY : 'Could not save. Try again.');
    expect(onUpd).toHaveBeenCalledWith({ widgetSize: 'SMALL' });
  });

  it('explains the photo upload failure and puts the old photo back', async () => {
    const { container, onUpdAvatar } = renderSettings(photoError());
    pickPhoto(container);
    await expectAlert('Avatar', offline ? PHOTO_COPY : 'Could not process image.');
    expect(onUpdAvatar).toHaveBeenCalledWith('data:image/jpeg;base64,new');
    await waitFor(() => expect(container.querySelector('img')).toHaveAttribute('src', settings.avatar));
  });

  it('explains the photo removal failure and keeps the photo', async () => {
    const { container, onUpdAvatar } = renderSettings(photoError());
    removePhoto();
    await expectAlert('Avatar', offline ? PHOTO_COPY : 'Could not remove avatar.');
    expect(onUpdAvatar).toHaveBeenCalledWith(null);
    expect(container.querySelector('img')).toHaveAttribute('src', settings.avatar);
  });
});

describe('Day start changes around a save', () => {
  it('keeps a newer choice when an earlier save is refused late', async () => {
    vi.useFakeTimers();
    let refuse;
    const onUpd = vi.fn()
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }))
      .mockResolvedValue(undefined);
    renderSettings(null, onUpd);
    moveDaySlider(9);
    await advance(600);
    expect(onUpd).toHaveBeenCalledWith({ dayStartHour: 9 });
    moveDaySlider(12);
    await act(async () => refuse(offlineError(SETTINGS_COPY)));
    expectDayStart(12, '12:00 PM');
    await advance(600);
    expect(onUpd).toHaveBeenCalledTimes(2);
    expect(onUpd).toHaveBeenLastCalledWith({ dayStartHour: 12 });
    expectDayStart(12, '12:00 PM');
  });

  it('goes back to the hour that is saved when the refusal arrives', async () => {
    vi.useFakeTimers();
    let refuse;
    const onUpd = vi.fn(() => new Promise((_resolve, reject) => { refuse = reject; }));
    const { updateSettings } = renderSettings(null, onUpd);
    moveDaySlider(9);
    await advance(600);
    updateSettings({ dayStartHour: 8 });
    moveDaySlider(9);
    await act(async () => refuse(offlineError(SETTINGS_COPY)));
    expectDayStart(8, '8:00 AM');
  });

  it('keeps the new hour after a successful save', async () => {
    vi.useFakeTimers();
    const onUpd = vi.fn().mockResolvedValue(undefined);
    const { updateSettings } = renderSettings(null, onUpd);
    moveDaySlider(9);
    await advance(600);
    expectDayStart(9, '9:00 AM');
    updateSettings({ dayStartHour: 9 });
    await advance(600);
    expectDayStart(9, '9:00 AM');
    expect(onUpd).toHaveBeenCalledOnce();
  });

  describe.each([
    ['settings roll back before the refusal arrives', true],
    ['the refusal arrives before settings roll back', false],
  ])('when %s', (_label, rollbackFirst) => {
    const setup = () => {
      vi.useFakeTimers();
      let refuse;
      const onUpd = vi.fn()
        .mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }))
        .mockResolvedValue(undefined);
      const { updateSettings } = renderSettings(null, onUpd);
      const steps = [
        () => updateSettings({ dayStartHour: 6 }),
        () => act(async () => refuse(offlineError(SETTINGS_COPY))),
      ];
      if (!rollbackFirst) steps.reverse();
      return { onUpd, updateSettings, steps };
    };

    it('keeps a newer slider choice and sends it once', async () => {
      const { onUpd, updateSettings, steps } = setup();
      moveDaySlider(9);
      await advance(600);
      expect(onUpd).toHaveBeenCalledWith({ dayStartHour: 9 });
      updateSettings({ dayStartHour: 9 });
      moveDaySlider(12);
      for (const step of steps) {
        await advance(100);
        await step();
        expectDayStart(12, '12:00 PM');
      }
      expect(onUpd).toHaveBeenCalledOnce();
      await advance(600);
      expect(onUpd).toHaveBeenCalledTimes(2);
      expect(onUpd).toHaveBeenLastCalledWith({ dayStartHour: 12 });
      updateSettings({ dayStartHour: 12 });
      await advance(1200);
      expectDayStart(12, '12:00 PM');
      expect(onUpd).toHaveBeenCalledTimes(2);
    });

    it('puts the slider back without a retry when nothing newer was chosen', async () => {
      const { onUpd, updateSettings, steps } = setup();
      moveDaySlider(9);
      await advance(600);
      updateSettings({ dayStartHour: 9 });
      for (const step of steps) await step();
      expectDayStart(6, '6:00 AM');
      await advance(1200);
      expectDayStart(6, '6:00 AM');
      expect(onUpd).toHaveBeenCalledOnce();
    });

    it('puts a preset back without a retry when nothing newer was chosen', async () => {
      const { onUpd, updateSettings, steps } = setup();
      fireEvent.click(screen.getByRole('button', { name: 'Noon' }));
      await advance(0);
      updateSettings({ dayStartHour: 12 });
      for (const step of steps) await step();
      expectDayStart(6, '6:00 AM');
      await advance(1200);
      expectDayStart(6, '6:00 AM');
      expect(onUpd).toHaveBeenCalledOnce();
      expect(onUpd).toHaveBeenCalledWith({ dayStartHour: 12 });
    });
  });

  it('follows an hour saved elsewhere when no choice is waiting', async () => {
    vi.useFakeTimers();
    const { onUpd, updateSettings } = renderSettings(null);
    updateSettings({ dayStartHour: 8 });
    expectDayStart(8, '8:00 AM');
    // A choice taken back before its delay is not waiting any more.
    moveDaySlider(12);
    moveDaySlider(8);
    updateSettings({ dayStartHour: 10 });
    expectDayStart(10, '10:00 AM');
    await advance(1200);
    expect(onUpd).not.toHaveBeenCalled();
  });

  it('follows an hour saved elsewhere after a refusal put a repeated choice back', async () => {
    vi.useFakeTimers();
    let refuse;
    const onUpd = vi.fn(() => new Promise((_resolve, reject) => { refuse = reject; }));
    const { updateSettings } = renderSettings(null, onUpd);
    moveDaySlider(9);
    await advance(600);
    updateSettings({ dayStartHour: 8 });
    moveDaySlider(9);
    await act(async () => refuse(offlineError(SETTINGS_COPY)));
    updateSettings({ dayStartHour: 10 });
    expectDayStart(10, '10:00 AM');
    await advance(1200);
    expect(onUpd).toHaveBeenCalledOnce();
  });
});
