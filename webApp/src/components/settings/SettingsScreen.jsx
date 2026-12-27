import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { User, Check, Plus, ArrowUp, ArrowDown, Edit2, Trash2, Camera, Loader2, Package, Wind, Moon, Square, Columns2, LayoutGrid, AlertTriangle, Download } from 'lucide-react';
import { updateProfile, EmailAuthProvider, GoogleAuthProvider, reauthenticateWithCredential, reauthenticateWithPopup, reauthenticateWithRedirect } from 'firebase/auth';
import { deleteAuthUserAfterWipe, DELETE_INCOMPLETE_MESSAGE } from '../../utils/deleteAuthUserAfterWipe';
import { auth } from '../../firebase';
import { RegistryService, MAX_TRACKERS } from '../../services/registryService';
import { Input, Button, Card } from '../Common';
import { buildJson, buildCsv } from '../../utils/ExportBuilder';
import { cn } from '../../utils/utils';
import { sanitizeString, compressAvatarFile } from '../../utils/security';
import { SmokingCalculator } from '../../utils/smokingCalculator';
import { mapAuthError } from '../../utils/errorHandlers';
import { AUTH_INTENT_KEY, prefersAuthRedirect } from '../../utils/platform';
import { useKeyboardInset } from '../../hooks/useKeyboardInset';
import { ConfirmModal } from '../modals/ConfirmModal';
import { AlertOverlay } from '../modals/Modals';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { ACCENTS } from '../../constants/ui';

const TRACKER_CAP = MAX_TRACKERS ?? 8;

const hasPasswordProvider = (u) =>
  !!u?.providerData?.some((p) => p.providerId === 'password');
const hasGoogleProvider = (u) =>
  !!u?.providerData?.some((p) => p.providerId === 'google.com');

const DENSITY_OPTIONS = [
  { id: 'SMALL', label: 'Compact', icon: LayoutGrid },
  { id: 'MEDIUM', label: 'Comfortable', icon: Columns2 },
  { id: 'LARGE', label: 'Spacious', icon: Square },
];

/**
 * Pouch price shown in the editor. A POUCH account's saved price — including
 * a deliberate 0 — is authoritative; 6.50 is only a starting suggestion for an
 * account that has never saved POUCH economics (a PACK save writes pouchPrice 0).
 * Exported for tests.
 */
export const defaultPouchPrice = (settings) => (
  settings?.purchaseType === 'POUCH' && Number.isFinite(settings?.pouchPrice) ? settings.pouchPrice : 6.50
);

/**
 * Clamp economics fields to Firestore security rule bounds (parity with Android
 * costSettingsFromInput — audit TABAK-009):
 *   unitPrice: 0..1000, unitsPerPack: 1..1000, pouchPrice: 0..10000, estimatedYield: 1..10000.
 * Exported for tests.
 */
export const clampEconomicsInput = ({ ecoMode, packPrice, packQty, pouchPrice, estimatedYield }) => {
  const parseDecimal = (v) => {
    const n = parseFloat(String(v ?? '').replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  };
  if (ecoMode === 'POUCH') {
    const bp = Math.min(10000, Math.max(0, parseDecimal(pouchPrice)));
    const by = Math.min(10000, Math.max(1, parseInt(estimatedYield, 10) || 1));
    const unitPrice = Math.min(1000, Math.max(0, bp / by));
    return { purchaseType: 'POUCH', pouchPrice: bp, estimatedYield: by, unitPrice };
  }
  const rq = Math.min(1000, Math.max(1, parseInt(packQty, 10) || 1));
  const rp = Math.max(0, parseDecimal(packPrice));
  const unitPrice = Math.min(1000, Math.max(0, rp / rq));
  return { purchaseType: 'PACK', unitPrice, unitsPerPack: rq, pouchPrice: 0, estimatedYield: 0 };
};

/** User-facing copy of an online-guard refusal, or null for any other error. */
const offlineMessage = (err) => (err?.code === 'offline' ? err.message : null);

const formatDayStart = (hour) => {
  if (hour === 0) return '12:00 AM';
  if (hour < 12) return `${hour}:00 AM`;
  if (hour === 12) return '12:00 PM';
  return `${hour - 12}:00 PM`;
};

const TYPE_LABELS = {
  CIGARETTE: 'Cigarette',
  RYO_ROLL: 'RYO',
  JOINT_KING: 'Cigarette',
  SIMPLE: 'Custom',
};

export const ProtocolListItem = React.memo(({ config, idx, total, onReo, onEdit, onDel }) => {
  const typeLabel = TYPE_LABELS[config.type] || 'Tracker';
  return (
    <div className="flex items-center gap-1.5 sm:gap-2.5 w-full px-2 sm:px-3 py-2.5 rounded-xl bg-bg-elevated/60 border border-white/[0.07] hover:border-white/[0.12] transition-colors">
      <div className="flex flex-col shrink-0">
        <button
          type="button"
          onClick={() => onReo(config.id, 'up')}
          disabled={idx === 0}
          aria-label={`Move ${config.name} up`}
          className="min-w-9 min-h-11 w-9 h-11 sm:min-w-11 sm:w-11 flex items-center justify-center rounded-md text-neutral-400 hover:text-white hover:bg-white/[0.07] outline-hidden focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-20 disabled:pointer-events-none transition-colors touch-manipulation"
        >
          <ArrowUp size={14} strokeWidth={2.25} />
        </button>
        <button
          type="button"
          onClick={() => onReo(config.id, 'down')}
          disabled={idx === total - 1}
          aria-label={`Move ${config.name} down`}
          className="min-w-9 min-h-11 w-9 h-11 sm:min-w-11 sm:w-11 flex items-center justify-center rounded-md text-neutral-400 hover:text-white hover:bg-white/[0.07] outline-hidden focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-20 disabled:pointer-events-none transition-colors touch-manipulation"
        >
          <ArrowDown size={14} strokeWidth={2.25} />
        </button>
      </div>

      {/* Two-line stack gives the full tracker name room without truncating. The
          controls are a little narrower below `sm` (still 36-40 x 44 px targets)
          because at 320px the name column was ~70px and "Cigarettes" broke mid-word. */}
      <div className="flex flex-col gap-1 min-w-0 flex-1">
        <span className="text-sm font-semibold text-white leading-snug break-words" title={config.name}>
          {config.name}
        </span>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-neutral-400 min-w-0">
          <span className="tabular-nums font-medium text-neutral-200 leading-none">
            {config.limit}
            <span className="ml-1 text-xs font-normal text-neutral-400">/ day</span>
          </span>
          <span
            title={typeLabel}
            className="min-w-0 truncate inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-medium text-neutral-300 bg-white/[0.06] border border-white/[0.08] leading-none"
          >
            {typeLabel}
          </span>
          {config.baseline != null && (
            <span className="tabular-nums text-neutral-400">
              · Baseline {config.baseline}
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          onClick={() => onEdit(config)}
          aria-label={`Edit ${config.name}`}
          className="flex items-center justify-center min-w-10 min-h-11 w-10 h-11 sm:min-w-11 sm:w-11 rounded-lg text-neutral-400 hover:text-white hover:bg-white/[0.08] outline-hidden focus-visible:ring-2 focus-visible:ring-accent transition-colors touch-manipulation"
        >
          <Edit2 size={15} strokeWidth={2.2} />
        </button>
        <button
          type="button"
          onClick={() => onDel(config.id)}
          aria-label={`Delete ${config.name}`}
          className="flex items-center justify-center min-w-10 min-h-11 w-10 h-11 sm:min-w-11 sm:w-11 rounded-lg text-neutral-400 hover:text-rose-400 hover:bg-rose-500/12 outline-hidden focus-visible:ring-2 focus-visible:ring-accent transition-colors touch-manipulation"
        >
          <Trash2 size={15} strokeWidth={2.2} />
        </button>
      </div>
    </div>
  );
});

export const SettingsScreen = ({ configs, user, settings, onAdd, onReo, onEditP, onUpd, onDel, onUpdAvatar }) => {
  const keyboardInset = useKeyboardInset();
  const [displayName, setDisplayName] = useState(user?.displayName || settings.name || '');
  const [isUploading, setIsUploading] = useState(false);
  const [previewUrl, setPreviewUrl] = useState(settings.avatar || null);
  const [showRemoveConfirm, setShowRemoveConfirm] = useState(false);
  const [showDeleteAccount, setShowDeleteAccount] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [notification, setNotification] = useState(null);
  const [nameError, setNameError] = useState('');
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState(null);
  const fileInputRef = useRef(null);
  const deleteDialogRef = useDialogA11y(showDeleteAccount, () => setShowDeleteAccount(false), { disabled: isDeletingAccount });

  const initialMode = (settings.purchaseType === 'POUCH') ? 'POUCH' : 'PACK';
  const [ecoMode, setEcoMode] = useState(initialMode);
  const [packQty, setPackQty] = useState(settings.unitsPerPack || 20);
  const [packPrice, setPackPrice] = useState(
    settings.purchaseType === 'PACK' && settings.unitPrice
      ? Number((settings.unitPrice * (settings.unitsPerPack || 20)).toFixed(2))
      : 8.00
  );
  const packQtyRef = useRef(packQty);
  packQtyRef.current = packQty;
  const [pouchPrice, setPouchPrice] = useState(defaultPouchPrice(settings));
  const [estimatedYield, setEstimatedYield] = useState(settings.estimatedYield || 60);
  const [pendingDayStart, setPendingDayStart] = useState(settings.dayStartHour ?? 6);
  // Slider hour that still waits for its delay before it is sent, or null.
  const waitingDayStartRef = useRef(null);

  useEffect(() => {
    setDisplayName(user?.displayName || settings.name || '');
  }, [user?.displayName, settings.name]);

  useEffect(() => {
    setPreviewUrl(settings.avatar || null);
  }, [settings.avatar]);

  useEffect(() => {
    const saved = settings.dayStartHour ?? 6;
    // An earlier save can still be rolled back here; that must not drop a newer choice.
    if (waitingDayStartRef.current !== null && waitingDayStartRef.current !== saved) return;
    waitingDayStartRef.current = null;
    setPendingDayStart(saved);
  }, [settings.dayStartHour]);

  useEffect(() => {
    const mode = settings.purchaseType === 'POUCH' ? 'POUCH' : 'PACK';
    setEcoMode(mode);
    if (mode === 'POUCH') {
      setPouchPrice(defaultPouchPrice({ purchaseType: settings.purchaseType, pouchPrice: settings.pouchPrice }));
      setEstimatedYield(settings.estimatedYield || 60);
    } else if (settings.unitPrice != null) {
      const qty = settings.unitsPerPack || packQtyRef.current || 20;
      setPackQty(qty);
      setPackPrice(Number((settings.unitPrice * qty).toFixed(2)));
    }
  }, [settings.purchaseType, settings.pouchPrice, settings.estimatedYield, settings.unitPrice, settings.unitsPerPack]);

  const sortedConfigs = useMemo(
    () => [...configs].sort((a, b) => a.order - b.order),
    [configs]
  );

  const clampedEco = useMemo(
    () => clampEconomicsInput({ ecoMode, packPrice, packQty, pouchPrice, estimatedYield }),
    [ecoMode, packPrice, packQty, pouchPrice, estimatedYield]
  );

  const safeUpd = useCallback(async (patch, { successTitle, successMessage } = {}) => {
    try {
      await onUpd(patch);
      if (successTitle) {
        setNotification({ title: successTitle, message: successMessage || 'Saved.', type: 'success' });
      }
      return true;
    } catch (err) {
      console.error(err);
      setNotification({ title: successTitle || 'Settings', message: offlineMessage(err) || 'Could not save. Try again.', type: 'error' });
      return false;
    }
  }, [onUpd]);

  const handleSaveEco = async () => {
    try {
      const payload = clampEconomicsInput({ ecoMode, packPrice, packQty, pouchPrice, estimatedYield });
      await onUpd(payload);
      setNotification({ title: 'Economics', message: 'Unit price saved.', type: 'success' });
    } catch (err) {
      console.error(err);
      setNotification({ title: 'Economics', message: offlineMessage(err) || 'Could not save economics.', type: 'error' });
    }
  };

  const savedDayStartRef = useRef(settings.dayStartHour ?? 6);
  savedDayStartRef.current = settings.dayStartHour ?? 6;

  const chooseDayStart = (hour) => {
    waitingDayStartRef.current = hour === savedDayStartRef.current ? null : hour;
    setPendingDayStart(hour);
  };

  const commitDayStart = async (nextHour = pendingDayStart) => {
    waitingDayStartRef.current = null;
    const hour = Math.max(0, Math.min(23, Number(nextHour) || 0));
    if (hour === (settings.dayStartHour ?? 6)) return;
    try {
      await onUpd({ dayStartHour: hour });
      setNotification({ title: 'Day start', message: `Resets at ${formatDayStart(hour)}.`, type: 'success' });
    } catch (err) {
      console.error(err);
      // Undo only the refused hour: a newer choice may be waiting for its own save.
      if (waitingDayStartRef.current === hour) waitingDayStartRef.current = null;
      setPendingDayStart((pending) => (pending === hour ? savedDayStartRef.current : pending));
      setNotification({ title: 'Day start', message: offlineMessage(err) || 'Could not update day start.', type: 'error' });
    }
  };

  const commitDayStartRef = useRef(commitDayStart);
  commitDayStartRef.current = commitDayStart;
  useEffect(() => {
    if (pendingDayStart === (settings.dayStartHour ?? 6)) return undefined;
    const timer = setTimeout(() => commitDayStartRef.current(pendingDayStart), 600);
    return () => clearTimeout(timer);
  }, [pendingDayStart, settings.dayStartHour]);

  const handleApplyName = async () => {
    const name = sanitizeString(displayName);
    if (!name) {
      setNameError('Enter a display name.');
      return;
    }
    setNameError('');
    try {
      await onUpd({ name });
      if (auth.currentUser) {
        try { await updateProfile(auth.currentUser, { displayName: name }); } catch (err) { console.error(err); }
      }
      setNotification({ title: 'Profile', message: 'Display name saved.', type: 'success' });
    } catch (err) {
      console.error(err);
      setNotification({ title: 'Profile', message: offlineMessage(err) || 'Could not save name.', type: 'error' });
    }
  };

  const handleAvatarPick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !user) return;
    const previousPreview = previewUrl;
    setIsUploading(true);
    try {
      const dataUrl = await compressAvatarFile(file);
      setPreviewUrl(dataUrl);
      await onUpdAvatar(dataUrl);
      if (auth.currentUser?.photoURL?.startsWith('data:')) {
        try { await updateProfile(auth.currentUser, { photoURL: null }); } catch { /* ignore */ }
      }
      setNotification({ title: 'Profile', message: 'Photo updated.', type: 'success' });
    } catch (err) {
      console.error(err);
      setPreviewUrl(previousPreview);
      const saveFailed = err?.code === 'permission-denied' || err?.message?.includes?.('PERMISSION_DENIED');
      setNotification({
        title: 'Avatar',
        message: offlineMessage(err) || (err?.message === 'AVATAR_TOO_LARGE'
          ? 'Image still too large after compression.'
          : err?.message === 'DECODE_FAILED'
            ? 'Could not read that photo. Try a JPEG or PNG from your library.'
            : err?.message === 'INVALID_IMAGE'
              ? 'Choose a photo (JPEG, PNG, or WebP).'
              : saveFailed
                ? 'Could not save avatar.'
                : 'Could not process image.'),
        type: 'error'
      });
    } finally {
      setIsUploading(false);
    }
  };

  const handleDeleteAccount = async (method = 'password') => {
    if (!user || !auth.currentUser || isDeletingAccount) return;
    if (method === 'password' && !deletePassword) return;
    setIsDeletingAccount(true);
    try {
      if (method === 'google') {
        if (prefersAuthRedirect()) {
          sessionStorage.setItem(AUTH_INTENT_KEY, 'google-delete');
          await reauthenticateWithRedirect(auth.currentUser, new GoogleAuthProvider());
          return;
        }
        await reauthenticateWithPopup(auth.currentUser, new GoogleAuthProvider());
      } else {
        const cred = EmailAuthProvider.credential(user.email, deletePassword);
        await reauthenticateWithCredential(auth.currentUser, cred);
      }
      await RegistryService.deleteAllUserData(user.uid);
      try {
        await deleteAuthUserAfterWipe(auth, auth.currentUser);
      } catch (authErr) {
        console.error(authErr);
        setNotification({
          title: 'Delete incomplete',
          message: DELETE_INCOMPLETE_MESSAGE,
          type: 'error'
        });
        return;
      }
      setShowDeleteAccount(false);
    } catch (err) {
      console.error(err);
      if (err?.code === 'auth/popup-closed-by-user' || err?.code === 'auth/cancelled-popup-request') {
        setNotification({ title: 'Delete cancelled', message: 'Deletion cancelled.', type: 'error' });
      } else {
        setNotification({
          title: 'Delete failed',
          message: mapAuthError(err, 'delete'),
          type: 'error'
        });
      }
    } finally {
      setIsDeletingAccount(false);
    }
  };

  const canPasswordDelete = hasPasswordProvider(auth.currentUser || user);
  const canGoogleDelete = hasGoogleProvider(auth.currentUser || user);

  const handleExport = async (format) => {
    if (!user) return;
    setIsExporting(true);
    setExportError(null);
    try {
      const snapshot = await RegistryService.readCompleteExportSnapshot(user.uid);
      let content, filename, mimeType;
      if (format === 'json') {
        content = buildJson(snapshot);
        filename = `tabakpp-data-${new Date().toISOString().slice(0, 10)}.json`;
        mimeType = 'application/json';
      } else {
        content = buildCsv(snapshot, settings.unitPrice ?? 0.5);
        filename = `tabakpp-history-${new Date().toISOString().slice(0, 10)}.csv`;
        mimeType = 'text/csv';
      }
      const blob = new Blob([content], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      if (snapshot.consistency && snapshot.consistency.stable === false) {
        setNotification({ title: 'Export', message: `${filename} downloaded, but your data changed while exporting. Export again for a consistent copy.`, type: 'error' });
      } else {
        setNotification({ title: 'Export', message: `${filename} downloaded.`, type: 'success' });
      }
    } catch (err) {
      console.error(err);
      setExportError(err?.message || 'Could not export your data. Try again.');
      setNotification({ title: 'Export', message: 'Could not export your data.', type: 'error' });
    } finally {
      setIsExporting(false);
    }
  };

  const atTrackerCap = sortedConfigs.length >= TRACKER_CAP;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        {/* Left column: Profile, Appearance, Schedule */}
        <div className="space-y-5">
          <Card className="p-5 sm:p-6 bg-bg-card">
            <div className="flex items-baseline justify-between gap-4 mb-5">
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">Profile</span>
                <h2 className="text-lg sm:text-xl font-bold tracking-[-0.015em] text-white leading-tight">
                  Identity
                </h2>
              </div>
              {user?.email && (
                <span className="text-xs text-neutral-400 truncate max-w-[55%] text-right">
                  {user.email}
                </span>
              )}
            </div>

            <input type="file" ref={fileInputRef} onChange={handleAvatarPick} className="hidden" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/*" />

            <div className="flex flex-col sm:flex-row sm:items-start gap-5">
              <div className="relative shrink-0 self-center sm:self-start">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isUploading}
                  className="group relative flex items-center justify-center w-22 h-22 rounded-full bg-bg-elevated border border-white/[0.1] overflow-hidden transition-colors hover:border-accent/50 focus-visible:ring-2 focus-visible:ring-accent/60 outline-hidden disabled:opacity-60"
                >
                  {isUploading && (
                    <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/55">
                      <Loader2 className="animate-spin text-accent" size={20} />
                    </div>
                  )}
                  {previewUrl ? (
                    <img src={previewUrl} alt="" className="object-cover w-full h-full" />
                  ) : (() => {
                    const raw = (displayName || user?.email || '').trim();
                    const parts = raw.split(/\s+/).filter(Boolean);
                    const initials = parts.length >= 2
                      ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
                      : raw.slice(0, 2).toUpperCase();
                    return initials ? (
                      <span className="text-xl font-bold tracking-tight text-accent">{initials}</span>
                    ) : (
                      <User aria-hidden="true" size={28} className="text-neutral-500" strokeWidth={1.75} />
                    );
                  })()}
                  <span className="sr-only">Change avatar</span>
                  <span className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors" />
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isUploading}
                  aria-label="Upload photo"
                  className="absolute -bottom-1 -right-1 flex items-center justify-center min-w-9 min-h-9 w-9 h-9 rounded-full bg-accent text-black ring-2 ring-bg-card hover:brightness-110 active:scale-95 transition-all disabled:opacity-50 touch-manipulation"
                >
                  <Camera size={14} strokeWidth={2.5} />
                </button>
              </div>

              <div className="flex-1 w-full space-y-3.5 min-w-0">
                <p className="text-xs text-neutral-400 leading-relaxed">
                  Photo stays in your profile. Tap the camera to replace it
                  {previewUrl ? ', or remove it below.' : '.'}
                  {' '}JPEG and PNG work best; HEIC is converted automatically.
                </p>
                <Input
                  label="Display name"
                  value={displayName}
                  onChange={(value) => { setDisplayName(value); if (nameError) setNameError(''); }}
                  isDark
                  placeholder="Your name"
                />
                {nameError && <p role="alert" className="text-xs font-medium text-rose-400">{nameError}</p>}
                <div className="flex flex-col sm:flex-row gap-2">
                  <Button className="flex-1" onClick={handleApplyName}>
                    Save name
                  </Button>
                  {previewUrl && (
                    <Button
                      variant="secondary"
                      className="sm:px-3.5"
                      onClick={() => setShowRemoveConfirm(true)}
                      title="Remove avatar"
                    >
                      <Trash2 size={16} className="text-rose-400" />
                      <span className="sm:hidden">Remove photo</span>
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </Card>

          <Card className="p-5 sm:p-6 bg-bg-card">
            <div className="flex flex-col gap-0.5 mb-5">
              <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">Appearance</span>
              <h2 className="text-lg sm:text-xl font-bold tracking-[-0.015em] text-white leading-tight">
                Look &amp; density
              </h2>
            </div>

            <div className="space-y-5">
              <div className="space-y-2.5">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-xs font-medium text-neutral-400">Accent</span>
                  <span className="text-xs font-semibold text-accent">
                    {ACCENTS.find((a) => a.v.toUpperCase() === (settings.accent || '').toUpperCase())?.n || 'Custom'}
                  </span>
                </div>

                {/* Symmetrical 5×2 grid on >=380px for the 10 swatches */}
                <div
                  role="radiogroup"
                  aria-label="Accent color"
                  className="grid grid-cols-2 min-[380px]:grid-cols-5 gap-1.5 p-2 rounded-xl bg-bg-elevated border border-white/[0.07]"
                >
                  {ACCENTS.map((x) => {
                    const selected = (settings.accent || '').toUpperCase() === x.v.toUpperCase();
                    return (
                      <button
                        key={x.v}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-label={x.n}
                        title={x.n}
                        onClick={() => {
                          if (!selected) safeUpd({ accent: x.v });
                        }}
                        className={cn(
                          'group relative flex flex-col items-center gap-2 py-2.5 px-1 rounded-lg outline-hidden transition-colors touch-manipulation',
                          'focus-visible:ring-2 focus-visible:ring-accent/60',
                          selected
                            ? 'bg-white/[0.08] ring-1 ring-inset ring-white/20'
                            : 'hover:bg-white/[0.04]'
                        )}
                      >
                        <span
                          className={cn(
                            'relative flex items-center justify-center w-7 h-7 rounded-full transition-transform duration-150',
                            'ring-2 ring-offset-2 ring-offset-bg-elevated',
                            selected ? 'ring-white scale-105' : 'ring-transparent group-hover:scale-105'
                          )}
                          style={{ backgroundColor: x.v }}
                        >
                          {selected && (
                            <Check size={13} className="text-black" strokeWidth={3} />
                          )}
                        </span>
                        <span
                          className={cn(
                            'text-[10.5px] sm:text-[11px] font-medium leading-none whitespace-nowrap',
                            selected ? 'text-white' : 'text-neutral-400 group-hover:text-neutral-200'
                          )}
                        >
                          {x.n}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2 px-0.5">
                  <span className="w-2 h-2 rounded-full bg-accent shrink-0" />
                  <span className="text-xs text-neutral-400">
                    Applied to buttons, gauges, and highlights
                  </span>
                </div>
              </div>

              <div className="space-y-2.5 pt-4 border-t border-white/[0.07]">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-xs font-medium text-neutral-400">Card density</span>
                  <span className="text-xs font-medium text-neutral-300">
                    {DENSITY_OPTIONS.find((d) => d.id === settings.widgetSize)?.label || 'Comfortable'}
                  </span>
                </div>
                <div
                  role="radiogroup"
                  aria-label="Card density"
                  className="grid grid-cols-3 p-1 gap-1 rounded-xl bg-bg-elevated border border-white/[0.07]"
                >
                  {DENSITY_OPTIONS.map((sz) => {
                    const selected = (settings.widgetSize || 'MEDIUM') === sz.id;
                    return (
                      <button
                        key={sz.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-label={sz.label}
                        title={sz.label}
                        onClick={() => {
                          if (!selected) safeUpd({ widgetSize: sz.id });
                        }}
                        className={cn(
                          'min-h-10 h-10 flex items-center justify-center gap-1.5 px-2 rounded-lg text-xs font-semibold outline-hidden transition-colors touch-manipulation',
                          'focus-visible:ring-2 focus-visible:ring-accent/60',
                          selected ? 'bg-white text-black' : 'text-neutral-400 hover:text-white hover:bg-white/[0.05]'
                        )}
                      >
                        <sz.icon size={14} strokeWidth={selected ? 2.4 : 2} className="shrink-0" />
                        <span className="hidden sm:inline truncate">{sz.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </Card>

          <Card className="p-5 sm:p-6 bg-bg-card">
            <div className="flex items-end justify-between gap-4 mb-4">
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">
                  <Moon size={11} className="text-accent" strokeWidth={2.5} aria-hidden="true" />
                  Schedule
                </span>
                <h2 className="text-lg sm:text-xl font-bold tracking-[-0.015em] text-white leading-tight">
                  Day start
                </h2>
              </div>
              <div className="flex flex-col items-end gap-0.5 shrink-0">
                <span className="text-[11px] font-medium text-neutral-400">Resets at</span>
                <span className="text-xl sm:text-2xl font-bold text-accent tabular-nums leading-none">
                  {formatDayStart(pendingDayStart)}
                </span>
              </div>
            </div>

            <p className="text-xs text-neutral-400 leading-relaxed mb-4">
              Your tracking day rolls over at this hour — useful if nights run past midnight.
            </p>

            <div className="space-y-3">
              <input
                type="range"
                min={0}
                max={23}
                step={1}
                value={pendingDayStart}
                aria-label="Day start hour"
                aria-valuetext={formatDayStart(pendingDayStart)}
                onChange={(e) => chooseDayStart(Number(e.target.value))}
                className="w-full h-11 bg-transparent rounded-full appearance-none cursor-pointer touch-manipulation accent-(--accent) outline-hidden focus-visible:ring-2 focus-visible:ring-accent
                  [&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:rounded-full
                  [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:-mt-[5px]
                  [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-accent [&::-webkit-slider-thumb]:shadow-[0_0_0_3px_rgba(0,0,0,0.6)]
                  [&::-moz-range-track]:h-1.5 [&::-moz-range-track]:rounded-full
                  [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:rounded-full
                  [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-accent"
                style={{
                  backgroundImage: `linear-gradient(to right, var(--accent) ${(pendingDayStart / 23) * 100}%, rgba(255,255,255,0.1) ${(pendingDayStart / 23) * 100}%)`,
                  backgroundSize: '100% 0.375rem',
                  backgroundPosition: 'center',
                  backgroundRepeat: 'no-repeat',
                }}
              />
              <div className="flex justify-between px-0.5 text-[11px] font-medium text-neutral-400 tabular-nums">
                {[0, 6, 12, 18, 23].map((hour) => (
                  <span key={hour} className={cn(pendingDayStart === hour && 'text-accent font-semibold')}>
                    {String(hour).padStart(2, '0')}:00
                  </span>
                ))}
              </div>
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              {[
                { hour: 0, label: 'Midnight' },
                { hour: 4, label: '4 AM' },
                { hour: 6, label: '6 AM' },
                { hour: 12, label: 'Noon' },
              ].map((preset) => {
                const selected = pendingDayStart === preset.hour;
                return (
                  <button
                    key={preset.hour}
                    type="button"
                    onClick={() => {
                      setPendingDayStart(preset.hour);
                      commitDayStart(preset.hour);
                    }}
                    className={cn(
                      'min-h-10 h-10 px-3.5 rounded-lg text-xs font-semibold transition-colors touch-manipulation border outline-hidden focus-visible:ring-2 focus-visible:ring-accent/60',
                      selected
                        ? 'bg-accent text-black border-accent'
                        : 'bg-bg-elevated text-neutral-300 border-white/[0.08] hover:text-white hover:bg-white/[0.06]'
                    )}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </Card>
        </div>

        {/* Right column: Trackers, Economics, Privacy/Export, Danger Zone */}
        <div className="space-y-5">
          <Card className="flex flex-col p-5 sm:p-6 bg-bg-card">
            <div className="flex items-center justify-between gap-4 mb-4">
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">Trackers</span>
                <h2 className="text-lg sm:text-xl font-bold tracking-[-0.015em] text-white leading-tight">
                  {sortedConfigs.length} / {TRACKER_CAP} {sortedConfigs.length === 1 ? 'counter' : 'counters'}
                </h2>
              </div>
              <button
                type="button"
                disabled={atTrackerCap}
                onClick={onAdd}
                title={atTrackerCap ? `Maximum ${TRACKER_CAP} trackers reached` : 'Add tracker'}
                className="inline-flex items-center gap-1.5 min-h-11 h-11 px-4 rounded-[10px] bg-accent text-black text-xs font-semibold hover:brightness-110 active:scale-[0.98] disabled:opacity-40 disabled:pointer-events-none transition-all outline-hidden focus-visible:ring-2 focus-visible:ring-accent touch-manipulation"
              >
                <Plus size={15} strokeWidth={2.75} />
                {atTrackerCap ? 'Max reached' : 'Add'}
              </button>
            </div>

            <div className="space-y-2">
              {sortedConfigs.length > 0 ? sortedConfigs.map((c, idx) => (
                <ProtocolListItem
                  key={c.id}
                  config={c}
                  idx={idx}
                  total={sortedConfigs.length}
                  onReo={onReo}
                  onEdit={onEditP}
                  onDel={onDel}
                />
              )) : (
                <div className="py-10 px-4 text-center rounded-xl border border-dashed border-white/[0.08]">
                  <p className="text-sm font-semibold text-neutral-200">No counters yet</p>
                  <p className="mt-1 text-xs text-neutral-400">Add a tracker to start counting.</p>
                  <button
                    type="button"
                    onClick={onAdd}
                    className="mt-4 inline-flex items-center gap-1.5 min-h-11 h-11 px-4 rounded-[10px] bg-white/[0.07] border border-white/[0.1] text-white text-xs font-semibold hover:bg-white/[0.11] transition-colors touch-manipulation"
                  >
                    <Plus size={14} strokeWidth={2.5} />
                    Add counter
                  </button>
                </div>
              )}
            </div>
          </Card>

          <Card className="p-5 sm:p-6 bg-bg-card">
            <div className="flex flex-col gap-0.5 mb-4">
              <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">Economics</span>
              <h2 className="text-lg sm:text-xl font-bold tracking-[-0.015em] text-white leading-tight">
                Unit price
              </h2>
            </div>

            <div className="grid grid-cols-2 p-1 bg-bg-elevated rounded-xl border border-white/[0.07] mb-4" role="radiogroup" aria-label="Purchase type">
              <button
                type="button"
                role="radio"
                aria-checked={ecoMode === 'PACK'}
                onClick={() => setEcoMode('PACK')}
                className={cn(
                  'min-h-10 h-10 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-2 outline-hidden focus-visible:ring-2 focus-visible:ring-accent/60',
                  ecoMode === 'PACK' ? 'bg-white text-black' : 'text-neutral-400 hover:text-white'
                )}
              >
                <Package size={14} /> Pack
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={ecoMode === 'POUCH'}
                onClick={() => setEcoMode('POUCH')}
                className={cn(
                  'min-h-10 h-10 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-2 outline-hidden focus-visible:ring-2 focus-visible:ring-accent/60',
                  ecoMode === 'POUCH' ? 'bg-white text-black' : 'text-neutral-400 hover:text-white'
                )}
              >
                <Wind size={14} /> Pouch
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Input
                label={ecoMode === 'PACK' ? 'Pack price (€)' : 'Pouch price (€)'}
                type="number"
                step="0.01"
                min="0"
                max={ecoMode === 'PACK' ? '1000000' : '10000'}
                inputMode="decimal"
                value={ecoMode === 'PACK' ? packPrice : pouchPrice}
                onChange={ecoMode === 'PACK' ? setPackPrice : setPouchPrice}
                isDark
              />
              <Input
                label={ecoMode === 'PACK' ? 'Units per pack' : 'Units per pouch'}
                type="number"
                min="1"
                max={ecoMode === 'PACK' ? '1000' : '10000'}
                inputMode="numeric"
                value={ecoMode === 'PACK' ? packQty : estimatedYield}
                onChange={ecoMode === 'PACK' ? setPackQty : setEstimatedYield}
                isDark
              />
            </div>

            <p className="mt-3 text-xs text-neutral-400 leading-relaxed">
              Default spend and savings are derived from this unit price unless overridden per tracker.
            </p>

            <div className="mt-4 pt-4 border-t border-white/[0.07] space-y-3.5">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-xs font-medium text-neutral-400">Cost per unit</span>
                <span className="text-xl sm:text-2xl font-bold text-white tabular-nums leading-none">
                  {SmokingCalculator.formatCurrency(clampedEco.unitPrice)}
                </span>
              </div>
              <Button className="w-full" onClick={handleSaveEco}>Save economics</Button>
            </div>
          </Card>

          <Card className="p-5 sm:p-6 bg-bg-card">
            <div className="flex flex-col gap-0.5 mb-3">
              <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">Privacy</span>
              <h2 className="text-lg sm:text-xl font-bold tracking-[-0.015em] text-white leading-tight">
                Export data
              </h2>
            </div>

            <p className="text-xs text-neutral-400 leading-relaxed mb-4">
              Download a copy of your profile, counters, daily counts, and historical entries. JSON preserves raw structure; CSV is a flat analysis log. This is a data copy, not a restorable backup.
            </p>

            {exportError && (
              <p role="alert" className="mb-3 text-xs font-medium text-rose-400">{exportError}</p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Button
                className="w-full"
                disabled={isExporting || !user}
                onClick={() => handleExport('json')}
              >
                {isExporting ? (
                  <>
                    <Loader2 className="animate-spin" size={15} strokeWidth={2.5} />
                    Exporting…
                  </>
                ) : (
                  <>
                    <Download size={15} strokeWidth={2.25} />
                    JSON export
                  </>
                )}
              </Button>
              <Button
                variant="secondary"
                className="w-full"
                disabled={isExporting || !user}
                onClick={() => handleExport('csv')}
              >
                {isExporting ? 'Exporting…' : (
                  <>
                    <Download size={15} strokeWidth={2.25} />
                    CSV export
                  </>
                )}
              </Button>
            </div>
          </Card>

          <Card danger className="p-5 sm:p-6">
            <div className="flex items-start gap-3 mb-3.5">
              <div className="flex items-center justify-center w-9 h-9 shrink-0 rounded-lg bg-rose-500/12 border border-rose-500/25 text-rose-400">
                <AlertTriangle size={16} strokeWidth={2.25} />
              </div>
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-rose-400/90">Danger zone</span>
                <h2 className="text-lg font-bold tracking-[-0.015em] text-white leading-tight">
                  Delete account
                </h2>
              </div>
            </div>

            <p className="text-xs text-neutral-300 leading-relaxed mb-2">
              This permanently removes your data and sign-in. It cannot be undone.
            </p>
            <a
              href="/privacy.html"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center min-h-11 mb-2 text-xs font-medium text-neutral-300 underline underline-offset-4 hover:text-white outline-hidden focus-visible:ring-2 focus-visible:ring-accent/60 rounded-sm"
            >
              Privacy and data handling
            </a>
            <ul className="mb-4 space-y-1.5 text-xs text-neutral-400">
              {['Trackers and daily limits', 'History and session logs', 'Profile settings and login'].map((item) => (
                <li key={item} className="flex items-center gap-2">
                  <span className="w-1 h-1 rounded-full bg-rose-400/75 shrink-0" />
                  {item}
                </li>
              ))}
            </ul>

            <Button
              variant="dangerOutline"
              className="w-full"
              onClick={() => { setDeletePassword(''); setShowDeleteAccount(true); }}
            >
              Delete account
            </Button>
          </Card>
        </div>
      </div>

      <ConfirmModal
        isOpen={showRemoveConfirm}
        onClose={() => setShowRemoveConfirm(false)}
        onConfirm={async () => {
          try {
            await onUpdAvatar(null);
            if (auth.currentUser?.photoURL) {
              try { await updateProfile(auth.currentUser, { photoURL: null }); } catch { /* ignore */ }
            }
            setPreviewUrl(null);
            setShowRemoveConfirm(false);
          } catch (err) {
            console.error(err);
            setNotification({ title: 'Avatar', message: offlineMessage(err) || 'Could not remove avatar.', type: 'error' });
          }
        }}
        title="Delete photo?"
        message="Your profile photo will be permanently deleted."
        confirmText="Delete"
      />

      <AnimatePresence>
        {showDeleteAccount && (
          <div className="fixed inset-0 z-9999 flex items-end sm:items-center justify-center p-0 sm:p-6 isolate">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => !isDeletingAccount && setShowDeleteAccount(false)}
              className="absolute inset-0 bg-black/85 backdrop-blur-md"
            />
            <motion.div
              ref={deleteDialogRef}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-labelledby="delete-account-title"
              aria-describedby="delete-account-description"
              initial={{ opacity: 0, scale: 0.97, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 12 }}
              transition={{ duration: 0.16 }}
              className="custom-scrollbar relative w-full max-w-[400px] z-10000 max-h-[min(92dvh,92vh)] overflow-y-auto sm:pb-0"
              style={{ paddingBottom: `max(1.25rem, env(safe-area-inset-bottom), ${Math.max(keyboardInset, 16)}px)` }}
            >
              <Card className="p-6 border-danger/30 bg-[#140B0C] space-y-5 rounded-b-none sm:rounded-card">
                <div className="space-y-1.5 text-center">
                  <h3 id="delete-account-title" className="text-lg font-bold tracking-tight text-white">Delete account?</h3>
                  <p id="delete-account-description" className="text-xs text-neutral-300 leading-relaxed">
                    {!canPasswordDelete && !canGoogleDelete
                      ? 'This account has no password or Google sign-in linked. Use a supported method, then retry deletion.'
                      : canPasswordDelete && canGoogleDelete
                        ? 'Confirm with password or Google to permanently wipe your data and sign-in.'
                        : canGoogleDelete
                          ? 'Confirm with Google to permanently wipe your data and sign-in.'
                          : 'Enter your password to permanently wipe your data and sign-in.'}
                  </p>
                </div>
                {canPasswordDelete && (
                  <Input
                    label="Password"
                    type="password"
                    value={deletePassword}
                    onChange={setDeletePassword}
                    isDark
                    placeholder="Current password"
                    autoComplete="current-password"
                    name="delete-password"
                    enterKeyHint="go"
                  />
                )}
                <div className="flex flex-col gap-2.5">
                  {!canPasswordDelete && !canGoogleDelete ? (
                    <Button variant="secondary" onClick={() => setShowDeleteAccount(false)}>Close</Button>
                  ) : (
                    <>
                      {canPasswordDelete && (
                        <Button
                          variant="danger"
                          disabled={isDeletingAccount || !deletePassword}
                          onClick={() => handleDeleteAccount('password')}
                        >
                          {isDeletingAccount ? 'Deleting…' : 'Delete forever'}
                        </Button>
                      )}
                      {canGoogleDelete && (
                        <Button
                          variant="danger"
                          disabled={isDeletingAccount}
                          onClick={() => handleDeleteAccount('google')}
                        >
                          {isDeletingAccount
                            ? 'Deleting…'
                            : canPasswordDelete
                              ? 'Confirm with Google'
                              : 'Delete with Google'}
                        </Button>
                      )}
                      <Button variant="secondary" disabled={isDeletingAccount} onClick={() => setShowDeleteAccount(false)}>
                        Cancel
                      </Button>
                    </>
                  )}
                </div>
              </Card>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AlertOverlay
        isOpen={!!notification}
        onClose={() => setNotification(null)}
        title={notification?.title}
        message={notification?.message}
        type={notification?.type || 'error'}
      />
    </div>
  );
};
