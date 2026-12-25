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

const renderSettings = (error) => {
  const onUpd = vi.fn().mockRejectedValue(error);
  const onUpdAvatar = vi.fn().mockRejectedValue(error);
  const view = render(
    <SettingsScreen
      configs={[]}
      user={{ uid: 'u1', email: 'sam@example.com', displayName: 'Sam' }}
      settings={settings}
      onAdd={vi.fn()}
      onReo={vi.fn()}
      onEditP={vi.fn()}
      onUpd={onUpd}
      onDel={vi.fn()}
      onUpdAvatar={onUpdAvatar}
    />
  );
  return { ...view, onUpd, onUpdAvatar };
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
