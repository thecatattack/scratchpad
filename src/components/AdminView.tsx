import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Bell,
  Check,
  Copy,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  Layers,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  User as UserIcon,
  Wrench,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  AdminPasswordVault,
  CatalogLists,
  DEFAULT_CATALOG_LISTS,
  DEFAULT_MACHINES,
  DEFAULT_MODE_PASSKEYS,
  DEFAULT_WEBHOOK_SETTINGS,
  MAX_TOTAL_STORAGE_BYTES,
  NO_PING_ROLE_VALUE,
  Project,
  UserActivityAction,
  UserActivityEntry,
  UserActivityTargetType,
  WebhookPingRole,
  WebhookSettings,
} from '../types';
import { formatFileSize } from '../supabase';
import { formatTimestamp } from '../utils/dateFormat';
import {
  buildWebhookPingOptions,
  normalizeDiscordRoleId,
  resolveDefaultWebhookSelection,
} from '../utils/discordWebhook';
import { CustomSelect } from './ui/CustomSelect';
import { Modal } from './ui/Modal';
import { UndoRedoButtons } from './ui/UndoRedoButtons';

type CatalogTabKey = keyof CatalogLists;

const CATALOG_TABS: Array<{
  key: CatalogTabKey;
  label: string;
  placeholder: string;
  noun: string;
}> = [
  {
    key: 'vendors',
    label: 'Vendors',
    placeholder: 'Add vendor (e.g., Thrifty Bot)',
    noun: 'vendor',
  },
  {
    key: 'outsourcers',
    label: 'Outsourcers',
    placeholder: 'Add outsourcer (e.g., OSH Cut)',
    noun: 'outsourcer',
  },
  {
    key: 'stockMaterials',
    label: 'Stock Material',
    placeholder: 'Add stock material (e.g., Delrin)',
    noun: 'stock material',
  },
  {
    key: 'filamentMaterials',
    label: '3D Filaments',
    placeholder: 'Add filament (e.g., ASA)',
    noun: 'filament',
  },
  {
    key: 'resinMaterials',
    label: 'Resin',
    placeholder: 'Add resin (e.g., Tough 2000)',
    noun: 'resin',
  },
];

const ACTIVITY_ACTION_LABEL: Record<UserActivityAction, string> = {
  created: 'Created',
  updated: 'Updated',
  requested: 'Requested',
  deleted: 'Deleted',
  restored: 'Restored',
  settings: 'Settings',
};

const ACTIVITY_ACTION_COLOR: Record<UserActivityAction, string> = {
  created: 'text-emerald-600 dark:text-emerald-400',
  updated: 'text-sky-600 dark:text-sky-400',
  requested: 'text-amber-600 dark:text-amber-400',
  deleted: 'text-red-600 dark:text-red-400',
  restored: 'text-violet-600 dark:text-violet-400',
  settings: 'text-zinc-600 dark:text-zinc-300',
};

const ACTIVITY_TARGET_LABEL: Record<UserActivityTargetType, string> = {
  part: 'Part',
  subassembly: 'Subassembly',
  project: 'Project',
  settings: 'Shop Settings',
  preferences: 'Preferences',
};

function getActivityActorLabel(entry: UserActivityEntry): string {
  if (entry.actorName && entry.actorName.trim()) {
    return entry.actorName.trim();
  }
  if (entry.uid && entry.uid.trim()) {
    return `Member (${entry.uid.trim().slice(0, 8)})`;
  }
  return 'Team Member';
}

function reorderArray(items: string[], fromIndex: number, toIndex: number): string[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return items;
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export const AdminView: React.FC = () => {
  const {
    adminUnlocked,
    unlockAdmin,
    unlockAdminVault,
    projects,
    deleteProject,
    snapshotProjectTree,
    restoreProjectTree,
    updateProjectPassword,
    machines,
    saveMachinesRoster,
    catalogLists,
    saveCatalogLists,
    webhookSettings,
    saveWebhookSettings,
    adminVault,
    adminVaultUnlocked,
    revealedModePasswords,
    revealedProjectPasswords,
    saveModePasskeys,
    storageUsage,
    recalculateStorageUsage,
    fetchAllActivity,
    recordUndo,
    pushToast,
  } = useApp();

  const [passInput, setPassInput] = useState('');
  const [passError, setPassError] = useState('');
  const [vaultUnlockInput, setVaultUnlockInput] = useState('');
  const [vaultUnlockError, setVaultUnlockError] = useState('');
  const [vaultUnlocking, setVaultUnlocking] = useState(false);

  // Mode Passwords editor & current-password viewer state
  const [passkeyDrafts, setPasskeyDrafts] = useState<{
    teamPasskey: string;
    spendingPasskey: string;
    adminPasskey: string;
  }>({
    teamPasskey: '',
    spendingPasskey: '',
    adminPasskey: '',
  });
  const [showPasskeyDrafts, setShowPasskeyDrafts] = useState<{
    teamPasskey: boolean;
    spendingPasskey: boolean;
    adminPasskey: boolean;
  }>({
    teamPasskey: false,
    spendingPasskey: false,
    adminPasskey: false,
  });
  const [showSavedModePasswords, setShowSavedModePasswords] = useState<{
    teamPasskey: boolean;
    spendingPasskey: boolean;
    adminPasskey: boolean;
  }>({
    teamPasskey: false,
    spendingPasskey: false,
    adminPasskey: false,
  });
  const [passkeyFormError, setPasskeyFormError] = useState('');

  // Machines & Catalog lists editor state
  const [newMachine, setNewMachine] = useState('');
  const [activeCatalogTab, setActiveCatalogTab] =
    useState<CatalogTabKey>('vendors');
  const [newCatalogItem, setNewCatalogItem] = useState('');

  // Discord Webhook roles editor state
  const [newWebhookRoleName, setNewWebhookRoleName] = useState('');
  const [newWebhookRoleId, setNewWebhookRoleId] = useState('');
  const [webhookFormError, setWebhookFormError] = useState('');
  const [editingWebhookRoleId, setEditingWebhookRoleId] = useState<string | null>(
    null
  );
  const [editWebhookRoleName, setEditWebhookRoleName] = useState('');
  const [editWebhookRoleIdInput, setEditWebhookRoleIdInput] = useState('');

  // Project editor passwords state
  const [editingProjId, setEditingProjId] = useState<string | null>(null);
  const [editingProjPassword, setEditingProjPassword] = useState('');
  const [showProjPasswordDraft, setShowProjPasswordDraft] = useState(false);
  const [revealedProjRows, setRevealedProjRows] = useState<Record<string, boolean>>({});
  const [confirmProject, setConfirmProject] = useState<Project | null>(null);
  const [busy, setBusy] = useState(false);

  // Admin App Activity Log state
  const [activityEntries, setActivityEntries] = useState<UserActivityEntry[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState('');
  const [activitySearch, setActivitySearch] = useState('');
  const [activityActorFilter, setActivityActorFilter] = useState<string>('ALL');
  const [activityActionFilter, setActivityActionFilter] = useState<
    'ALL' | UserActivityAction
  >('ALL');
  const [activityTargetFilter, setActivityTargetFilter] = useState<
    'ALL' | UserActivityTargetType
  >('ALL');
  const [activityProjectFilter, setActivityProjectFilter] =
    useState<string>('ALL');

  const loadActivityLog = useCallback(async () => {
    setActivityLoading(true);
    setActivityError('');
    try {
      const list = await fetchAllActivity(250);
      setActivityEntries(list);
    } catch (err) {
      setActivityError(
        err instanceof Error ? err.message : 'Unable to load app activity log.'
      );
    } finally {
      setActivityLoading(false);
    }
  }, [fetchAllActivity]);

  useEffect(() => {
    if (!adminUnlocked) return;
    void loadActivityLog();
  }, [adminUnlocked, loadActivityLog]);

  const activityActorOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of activityEntries) {
      const key = entry.uid || getActivityActorLabel(entry);
      const label = getActivityActorLabel(entry);
      if (!map.has(key) || (entry.actorName && entry.actorName.trim())) {
        map.set(key, label);
      }
    }
    return Array.from(map.entries())
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [activityEntries]);

  const activityProjectOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of activityEntries) {
      if (entry.projectId || entry.projectName) {
        const key = entry.projectId || entry.projectName;
        const label =
          entry.projectName ||
          projects.find((p) => p.id === entry.projectId)?.name ||
          entry.projectId;
        if (!map.has(key)) map.set(key, label);
      }
    }
    return Array.from(map.entries())
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [activityEntries, projects]);

  const filteredActivityEntries = useMemo(() => {
    const q = activitySearch.trim().toLowerCase();
    return activityEntries.filter((entry) => {
      if (activityActorFilter !== 'ALL') {
        const actorKey = entry.uid || getActivityActorLabel(entry);
        if (actorKey !== activityActorFilter) return false;
      }
      if (
        activityActionFilter !== 'ALL' &&
        entry.action !== activityActionFilter
      ) {
        return false;
      }
      if (
        activityTargetFilter !== 'ALL' &&
        entry.targetType !== activityTargetFilter
      ) {
        return false;
      }
      if (activityProjectFilter !== 'ALL') {
        if (activityProjectFilter === '__global__') {
          if (entry.projectId || entry.projectName) return false;
        } else {
          const projKey = entry.projectId || entry.projectName;
          if (projKey !== activityProjectFilter) return false;
        }
      }
      if (!q) return true;
      const actor = getActivityActorLabel(entry).toLowerCase();
      return (
        entry.targetName.toLowerCase().includes(q) ||
        entry.summary.toLowerCase().includes(q) ||
        entry.projectName.toLowerCase().includes(q) ||
        actor.includes(q) ||
        entry.action.toLowerCase().includes(q) ||
        entry.targetType.toLowerCase().includes(q)
      );
    });
  }, [
    activityEntries,
    activitySearch,
    activityActorFilter,
    activityActionFilter,
    activityTargetFilter,
    activityProjectFilter,
  ]);

  const hasActivityFilters =
    activitySearch.trim() !== '' ||
    activityActorFilter !== 'ALL' ||
    activityActionFilter !== 'ALL' ||
    activityTargetFilter !== 'ALL' ||
    activityProjectFilter !== 'ALL';

  const clearActivityFilters = () => {
    setActivitySearch('');
    setActivityActorFilter('ALL');
    setActivityActionFilter('ALL');
    setActivityTargetFilter('ALL');
    setActivityProjectFilter('ALL');
  };

  if (!adminUnlocked) {
    return (
      <div className="min-h-[calc(100vh-3.5rem)] flex items-center justify-center p-4">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!(await unlockAdmin(passInput))) {
              setPassError('Incorrect Admin passkey.');
            }
          }}
          className="w-full max-w-sm rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] p-6 space-y-4 shadow-xl"
        >
          <div className="flex items-center gap-2.5">
            <Lock className="w-5 h-5 text-red-500" />
            <h1 className="text-xl font-bold">Admin Console Access</h1>
          </div>
          <p className="text-xs text-zinc-500">
            Enter the Admin passkey to manage workspace passwords, shop
            machines, materials, vendors, outsourcers, activity logs, or Projects.
          </p>
          <input
            type="password"
            autoFocus
            value={passInput}
            onChange={(e) => {
              setPassInput(e.target.value);
              setPassError('');
            }}
            placeholder="Enter admin passkey"
            className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm"
          />
          {passError ? (
            <p className="text-xs font-medium text-red-500">{passError}</p>
          ) : null}
          <button
            type="submit"
            className="w-full py-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
          >
            Unlock Admin Console
          </button>
        </form>
      </div>
    );
  }

  const passkeysDirty =
    passkeyDrafts.teamPasskey.trim() !== '' ||
    passkeyDrafts.spendingPasskey.trim() !== '' ||
    passkeyDrafts.adminPasskey.trim() !== '';

  const handleSaveModePasskeys = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasskeyFormError('');
    const teamPlain = passkeyDrafts.teamPasskey.trim().slice(0, 64);
    const spendingPlain = passkeyDrafts.spendingPasskey.trim().slice(0, 64);
    const adminPlain = passkeyDrafts.adminPasskey.trim().slice(0, 64);
    if (!teamPlain && !spendingPlain && !adminPlain) {
      setPasskeyFormError('Enter at least one new passkey to save.');
      return;
    }
    setBusy(true);
    try {
      const { prevHashes, nextHashes, prevVault, nextVault } =
        await saveModePasskeys({
          teamPasskey: teamPlain || undefined,
          spendingPasskey: spendingPlain || undefined,
          adminPasskey: adminPlain || undefined,
        });
      setPasskeyDrafts({
        teamPasskey: '',
        spendingPasskey: '',
        adminPasskey: '',
      });
      setShowPasskeyDrafts({
        teamPasskey: false,
        spendingPasskey: false,
        adminPasskey: false,
      });
      recordUndo('admin', {
        label: 'Update workspace mode passkeys',
        undo: async () => {
          await saveModePasskeys(
            { hashesOverride: prevHashes, vaultOverride: prevVault },
            { silent: true }
          );
        },
        redo: async () => {
          await saveModePasskeys(
            { hashesOverride: nextHashes, vaultOverride: nextVault },
            { silent: true }
          );
        },
      });
    } catch (err) {
      setPasskeyFormError(
        err instanceof Error ? err.message : 'Failed to update passkeys.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleResetModePasskeys = async () => {
    setPasskeyFormError('');
    const clearedModeVault: AdminPasswordVault | null = adminVault
      ? {
          ...adminVault,
          modeSecrets: {},
        }
      : null;
    setBusy(true);
    try {
      const { prevHashes, nextHashes, prevVault, nextVault } =
        await saveModePasskeys({
          hashesOverride: { ...DEFAULT_MODE_PASSKEYS },
          vaultOverride: clearedModeVault,
        });
      setPasskeyDrafts({
        teamPasskey: '',
        spendingPasskey: '',
        adminPasskey: '',
      });
      setShowPasskeyDrafts({
        teamPasskey: false,
        spendingPasskey: false,
        adminPasskey: false,
      });
      setShowSavedModePasswords({
        teamPasskey: false,
        spendingPasskey: false,
        adminPasskey: false,
      });
      recordUndo('admin', {
        label: 'Reset mode passkeys to defaults',
        undo: async () => {
          await saveModePasskeys(
            { hashesOverride: prevHashes, vaultOverride: prevVault },
            { silent: true }
          );
        },
        redo: async () => {
          await saveModePasskeys(
            { hashesOverride: nextHashes, vaultOverride: nextVault },
            { silent: true }
          );
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to reset passkeys.';
      setPasskeyFormError(msg);
      pushToast('error', msg);
    } finally {
      setBusy(false);
    }
  };

  // Machine handlers
  const handleAddMachine = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newMachine.trim();
    if (!trimmed) return;
    if (machines.includes(trimmed)) {
      pushToast('info', `"${trimmed}" is already in the machine roster.`);
      return;
    }
    const prevMachines = [...machines];
    const nextMachines = [...machines, trimmed];
    setBusy(true);
    try {
      await saveMachinesRoster(nextMachines);
      setNewMachine('');
      recordUndo('admin', {
        label: `Add machine "${trimmed}"`,
        undo: () => saveMachinesRoster(prevMachines, { silent: true }),
        redo: () => saveMachinesRoster(nextMachines, { silent: true }),
      });
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to add machine.');
    } finally {
      setBusy(false);
    }
  };

  const handleMoveMachine = async (index: number, delta: -1 | 1) => {
    const prevMachines = [...machines];
    const next = reorderArray(machines, index, index + delta);
    if (next === machines) return;
    const movedName = machines[index];
    setBusy(true);
    try {
      await saveMachinesRoster(next);
      recordUndo('admin', {
        label: `Reorder machine "${movedName}"`,
        undo: () => saveMachinesRoster(prevMachines, { silent: true }),
        redo: () => saveMachinesRoster(next, { silent: true }),
      });
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to reorder machine.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveMachine = async (name: string) => {
    const prevMachines = [...machines];
    const nextMachines = machines.filter((m) => m !== name);
    setBusy(true);
    try {
      await saveMachinesRoster(nextMachines);
      recordUndo('admin', {
        label: `Remove machine "${name}"`,
        undo: () => saveMachinesRoster(prevMachines, { silent: true }),
        redo: () => saveMachinesRoster(nextMachines, { silent: true }),
      });
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to remove machine.');
    } finally {
      setBusy(false);
    }
  };

  const handleResetMachines = async () => {
    const prevMachines = [...machines];
    const nextMachines = [...DEFAULT_MACHINES];
    setBusy(true);
    try {
      await saveMachinesRoster(nextMachines);
      recordUndo('admin', {
        label: 'Reset machines roster',
        undo: () => saveMachinesRoster(prevMachines, { silent: true }),
        redo: () => saveMachinesRoster(nextMachines, { silent: true }),
      });
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to reset machines.');
    } finally {
      setBusy(false);
    }
  };

  // Catalog lists handlers (vendors, outsourcers, materials)
  const activeCatalogMeta =
    CATALOG_TABS.find((t) => t.key === activeCatalogTab) || CATALOG_TABS[0];
  const activeCatalogItems = catalogLists[activeCatalogTab];

  const handleAddCatalogItem = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCatalogItem.trim();
    if (!trimmed) return;
    if (activeCatalogItems.includes(trimmed)) {
      pushToast(
        'info',
        `"${trimmed}" is already in the ${activeCatalogMeta.label.toLowerCase()} list.`
      );
      return;
    }
    const prevCatalog: CatalogLists = { ...catalogLists };
    const nextCatalog: CatalogLists = {
      ...catalogLists,
      [activeCatalogTab]: [...activeCatalogItems, trimmed],
    };
    setBusy(true);
    try {
      await saveCatalogLists(nextCatalog);
      setNewCatalogItem('');
      recordUndo('admin', {
        label: `Add ${activeCatalogMeta.noun} "${trimmed}"`,
        undo: () => saveCatalogLists(prevCatalog, { silent: true }),
        redo: () => saveCatalogLists(nextCatalog, { silent: true }),
      });
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to add catalog item.');
    } finally {
      setBusy(false);
    }
  };

  const handleMoveCatalogItem = async (index: number, delta: -1 | 1) => {
    const nextList = reorderArray(activeCatalogItems, index, index + delta);
    if (nextList === activeCatalogItems) return;
    const movedItem = activeCatalogItems[index];
    const prevCatalog: CatalogLists = { ...catalogLists };
    const nextCatalog: CatalogLists = {
      ...catalogLists,
      [activeCatalogTab]: nextList,
    };
    setBusy(true);
    try {
      await saveCatalogLists(nextCatalog);
      recordUndo('admin', {
        label: `Reorder ${activeCatalogMeta.noun} "${movedItem}"`,
        undo: () => saveCatalogLists(prevCatalog, { silent: true }),
        redo: () => saveCatalogLists(nextCatalog, { silent: true }),
      });
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to reorder item.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveCatalogItem = async (item: string) => {
    const prevCatalog: CatalogLists = { ...catalogLists };
    const nextCatalog: CatalogLists = {
      ...catalogLists,
      [activeCatalogTab]: activeCatalogItems.filter((x) => x !== item),
    };
    setBusy(true);
    try {
      await saveCatalogLists(nextCatalog);
      recordUndo('admin', {
        label: `Remove ${activeCatalogMeta.noun} "${item}"`,
        undo: () => saveCatalogLists(prevCatalog, { silent: true }),
        redo: () => saveCatalogLists(nextCatalog, { silent: true }),
      });
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to remove item.');
    } finally {
      setBusy(false);
    }
  };

  const handleResetCatalogTab = async () => {
    const prevCatalog: CatalogLists = { ...catalogLists };
    const nextCatalog: CatalogLists = {
      ...catalogLists,
      [activeCatalogTab]: [...DEFAULT_CATALOG_LISTS[activeCatalogTab]],
    };
    setBusy(true);
    try {
      await saveCatalogLists(nextCatalog);
      recordUndo('admin', {
        label: `Reset ${activeCatalogMeta.label} list`,
        undo: () => saveCatalogLists(prevCatalog, { silent: true }),
        redo: () => saveCatalogLists(nextCatalog, { silent: true }),
      });
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to reset list.');
    } finally {
      setBusy(false);
    }
  };

  // Discord Webhook role & default selection handlers
  const handleAddWebhookRole = async (e: React.FormEvent) => {
    e.preventDefault();
    setWebhookFormError('');
    const cleanName = newWebhookRoleName.trim().slice(0, 40);
    const cleanRoleId = normalizeDiscordRoleId(newWebhookRoleId);
    if (!cleanName) {
      setWebhookFormError('Enter a role name (e.g., Budget Lead).');
      return;
    }
    if (cleanName.toLowerCase() === 'no ping') {
      setWebhookFormError('"No ping" is already included as a built-in option.');
      return;
    }
    if (!cleanRoleId) {
      setWebhookFormError(
        'Enter a valid Discord Role ID (15–25 digits, or paste <@&roleId>).'
      );
      return;
    }
    if (
      webhookSettings.roles.some(
        (r) => r.name.toLowerCase() === cleanName.toLowerCase()
      )
    ) {
      setWebhookFormError(`A role named "${cleanName}" already exists.`);
      return;
    }
    if (webhookSettings.roles.some((r) => r.roleId === cleanRoleId)) {
      setWebhookFormError(`Discord Role ID ${cleanRoleId} is already added.`);
      return;
    }

    const prevSettings: WebhookSettings = {
      roles: [...webhookSettings.roles],
      defaultSelection: webhookSettings.defaultSelection,
      freeDefaultSelection: webhookSettings.freeDefaultSelection,
    };
    const nextRole: WebhookPingRole = {
      id: `role_${cleanRoleId}`,
      name: cleanName,
      roleId: cleanRoleId,
    };
    const nextSettings: WebhookSettings = {
      roles: [...webhookSettings.roles, nextRole],
      defaultSelection: webhookSettings.defaultSelection,
      freeDefaultSelection: webhookSettings.freeDefaultSelection,
    };

    setBusy(true);
    try {
      await saveWebhookSettings(nextSettings);
      setNewWebhookRoleName('');
      setNewWebhookRoleId('');
      recordUndo('admin', {
        label: `Add webhook role "${cleanName}"`,
        undo: () => saveWebhookSettings(prevSettings, { silent: true }),
        redo: () => saveWebhookSettings(nextSettings, { silent: true }),
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to add Discord role.';
      setWebhookFormError(msg);
      pushToast('error', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditWebhookRole = async (roleEntryId: string) => {
    setWebhookFormError('');
    const cleanName = editWebhookRoleName.trim().slice(0, 40);
    const cleanRoleId = normalizeDiscordRoleId(editWebhookRoleIdInput);
    if (!cleanName) {
      setWebhookFormError('Role name cannot be empty.');
      return;
    }
    if (cleanName.toLowerCase() === 'no ping') {
      setWebhookFormError('"No ping" is reserved as a built-in option.');
      return;
    }
    if (!cleanRoleId) {
      setWebhookFormError('Enter a valid Discord Role ID (15–25 digits).');
      return;
    }
    if (
      webhookSettings.roles.some(
        (r) =>
          r.id !== roleEntryId &&
          r.name.toLowerCase() === cleanName.toLowerCase()
      )
    ) {
      setWebhookFormError(`Another role is already named "${cleanName}".`);
      return;
    }
    if (
      webhookSettings.roles.some(
        (r) => r.id !== roleEntryId && r.roleId === cleanRoleId
      )
    ) {
      setWebhookFormError(`Discord Role ID ${cleanRoleId} is already in use.`);
      return;
    }

    const prevSettings: WebhookSettings = {
      roles: [...webhookSettings.roles],
      defaultSelection: webhookSettings.defaultSelection,
      freeDefaultSelection: webhookSettings.freeDefaultSelection,
    };
    const nextSettings: WebhookSettings = {
      roles: webhookSettings.roles.map((r) =>
        r.id === roleEntryId
          ? { ...r, name: cleanName, roleId: cleanRoleId }
          : r
      ),
      defaultSelection: webhookSettings.defaultSelection,
      freeDefaultSelection: webhookSettings.freeDefaultSelection,
    };

    setBusy(true);
    try {
      await saveWebhookSettings(nextSettings);
      setEditingWebhookRoleId(null);
      setEditWebhookRoleName('');
      setEditWebhookRoleIdInput('');
      recordUndo('admin', {
        label: `Update webhook role "${cleanName}"`,
        undo: () => saveWebhookSettings(prevSettings, { silent: true }),
        redo: () => saveWebhookSettings(nextSettings, { silent: true }),
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to update Discord role.';
      setWebhookFormError(msg);
      pushToast('error', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleMoveWebhookRole = async (index: number, delta: -1 | 1) => {
    const toIndex = index + delta;
    if (
      index < 0 ||
      toIndex < 0 ||
      index >= webhookSettings.roles.length ||
      toIndex >= webhookSettings.roles.length
    ) {
      return;
    }
    const prevSettings: WebhookSettings = {
      roles: [...webhookSettings.roles],
      defaultSelection: webhookSettings.defaultSelection,
      freeDefaultSelection: webhookSettings.freeDefaultSelection,
    };
    const nextRoles = [...webhookSettings.roles];
    const [moved] = nextRoles.splice(index, 1);
    nextRoles.splice(toIndex, 0, moved);
    const nextSettings: WebhookSettings = {
      roles: nextRoles,
      defaultSelection: webhookSettings.defaultSelection,
      freeDefaultSelection: webhookSettings.freeDefaultSelection,
    };
    setBusy(true);
    try {
      await saveWebhookSettings(nextSettings);
      recordUndo('admin', {
        label: `Reorder webhook role "${moved.name}"`,
        undo: () => saveWebhookSettings(prevSettings, { silent: true }),
        redo: () => saveWebhookSettings(nextSettings, { silent: true }),
      });
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to reorder role.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveWebhookRole = async (role: WebhookPingRole) => {
    const prevSettings: WebhookSettings = {
      roles: [...webhookSettings.roles],
      defaultSelection: webhookSettings.defaultSelection,
      freeDefaultSelection: webhookSettings.freeDefaultSelection,
    };
    const nextRoles = webhookSettings.roles.filter((r) => r.id !== role.id);
    const nextSettings: WebhookSettings = {
      roles: nextRoles,
      defaultSelection:
        webhookSettings.defaultSelection === role.id
          ? NO_PING_ROLE_VALUE
          : webhookSettings.defaultSelection,
      freeDefaultSelection:
        webhookSettings.freeDefaultSelection === role.id
          ? NO_PING_ROLE_VALUE
          : webhookSettings.freeDefaultSelection,
    };
    setBusy(true);
    try {
      await saveWebhookSettings(nextSettings);
      if (editingWebhookRoleId === role.id) {
        setEditingWebhookRoleId(null);
      }
      recordUndo('admin', {
        label: `Remove webhook role "${role.name}"`,
        undo: () => saveWebhookSettings(prevSettings, { silent: true }),
        redo: () => saveWebhookSettings(nextSettings, { silent: true }),
      });
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to remove role.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleChangeDefaultWebhookRole = async (
    nextDefault: string,
    variant: 'paid' | 'free' = 'paid'
  ) => {
    const currentPaid = resolveDefaultWebhookSelection(webhookSettings, 'paid');
    const currentFree = resolveDefaultWebhookSelection(webhookSettings, 'free');
    if (variant === 'paid' && nextDefault === currentPaid) return;
    if (variant === 'free' && nextDefault === currentFree) return;

    const prevSettings: WebhookSettings = {
      roles: [...webhookSettings.roles],
      defaultSelection: currentPaid,
      freeDefaultSelection: currentFree,
    };
    const nextSettings: WebhookSettings = {
      roles: [...webhookSettings.roles],
      defaultSelection: variant === 'paid' ? nextDefault : currentPaid,
      freeDefaultSelection: variant === 'free' ? nextDefault : currentFree,
    };
    setBusy(true);
    try {
      await saveWebhookSettings(nextSettings);
      recordUndo('admin', {
        label:
          variant === 'free'
            ? 'Change default free outsourced webhook ping role'
            : 'Change default paid webhook ping role',
        undo: () => saveWebhookSettings(prevSettings, { silent: true }),
        redo: () => saveWebhookSettings(nextSettings, { silent: true }),
      });
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error
          ? err.message
          : 'Failed to update default webhook ping role.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleResetWebhookSettings = async () => {
    const prevSettings: WebhookSettings = {
      roles: [...webhookSettings.roles],
      defaultSelection: webhookSettings.defaultSelection,
      freeDefaultSelection: webhookSettings.freeDefaultSelection,
    };
    const nextSettings: WebhookSettings = {
      roles: [...DEFAULT_WEBHOOK_SETTINGS.roles],
      defaultSelection: DEFAULT_WEBHOOK_SETTINGS.defaultSelection,
      freeDefaultSelection: DEFAULT_WEBHOOK_SETTINGS.freeDefaultSelection,
    };
    setBusy(true);
    setWebhookFormError('');
    setEditingWebhookRoleId(null);
    try {
      await saveWebhookSettings(nextSettings);
      recordUndo('admin', {
        label: 'Reset Discord webhook settings',
        undo: () => saveWebhookSettings(prevSettings, { silent: true }),
        redo: () => saveWebhookSettings(nextSettings, { silent: true }),
      });
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to reset webhook settings.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCopyPassword = async (label: string, secret: string) => {
    try {
      await navigator.clipboard.writeText(secret);
      pushToast('success', `Copied ${label} to clipboard.`);
    } catch {
      pushToast('error', 'Clipboard copy failed in this browser.');
    }
  };

  const handleUnlockVaultSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vaultUnlockInput.trim() || vaultUnlocking) return;
    setVaultUnlocking(true);
    setVaultUnlockError('');
    try {
      const ok = await unlockAdminVault(vaultUnlockInput);
      if (ok) {
        setVaultUnlockInput('');
        pushToast('success', 'Admin password viewer unlocked for this session.');
      } else {
        setVaultUnlockError('Incorrect Admin Console password.');
      }
    } finally {
      setVaultUnlocking(false);
    }
  };

  const handleSaveProjectPassword = async (projectId: string) => {
    const trimmed = editingProjPassword.trim();
    if (!trimmed) {
      pushToast('error', 'Project editor password cannot be empty.');
      return;
    }
    const targetProj = projects.find((p) => p.id === projectId);
    const prevHash = targetProj?.editorPasswordHash || '';
    const prevCipher = adminVault?.projectSecrets?.[projectId] || '';
    const projName = targetProj?.name || 'project';
    setBusy(true);
    try {
      const nextHash = await updateProjectPassword(projectId, trimmed);
      setEditingProjId(null);
      setEditingProjPassword('');
      setShowProjPasswordDraft(false);
      if (prevHash) {
        recordUndo('admin', {
          label: `Change password for "${projName}"`,
          undo: async () => {
            await updateProjectPassword(projectId, prevHash, {
              silent: true,
              isPreHashed: true,
              vaultCipherOverride: prevCipher,
            });
          },
          redo: async () => {
            await updateProjectPassword(projectId, trimmed, {
              silent: true,
            });
          },
        });
      }
      void nextHash;
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to update password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8 space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-zinc-900 dark:text-white">
            Team #451 Admin Console
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-0.5">
            Manage mode passkeys, reorder shop machines, customize materials,
            vendors &amp; outsourcers, update Project passwords, review team
            activity logs, and monitor Supabase storage limits.
          </p>
        </div>
        <UndoRedoButtons scope="admin" />
      </div>

      {/* Supabase Free-Tier Storage Guard */}
      {(() => {
        const bytesUsed = storageUsage?.totalBytesUsed || 0;
        const pctBytes = Math.min(
          100,
          Math.round((bytesUsed / MAX_TOTAL_STORAGE_BYTES) * 100)
        );

        return (
          <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-500" />
                <div>
                  <h2 className="text-lg font-bold">
                    Team Storage Guard
                  </h2>
                  <p className="text-xs text-zinc-500">
                    Automatic caps track your team against Supabase Free plan
                    limits (1 GB total storage, 50 MB max per file) and
                    auto-compress uploaded images.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await recalculateStorageUsage();
                  } catch (err) {
                    pushToast(
                      'error',
                      err instanceof Error ? err.message : 'Failed to recalculate storage.'
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-semibold hover:border-zinc-400"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Recalculate Usage</span>
              </button>
            </div>

            <div className="p-4 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <HardDrive className="w-3.5 h-3.5 text-red-500" />
                  <span>Stored Files Safety Cap</span>
                </span>
                <span className="font-mono-tabular font-semibold">
                  {formatFileSize(bytesUsed)} / 1 GB
                </span>
              </div>
              <div className="h-2 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    pctBytes > 85 ? 'bg-red-600' : 'bg-emerald-500'
                  }`}
                  style={{ width: `${pctBytes}%` }}
                />
              </div>
              <div className="text-[11px] text-zinc-500 font-mono-tabular">
                {storageUsage?.fileCount || 0} tracked files · 1 GB Supabase
                Free plan storage limit · 50 MB max per file
              </div>
            </div>
          </section>
        );
      })()}

      {/* Workspace Mode Passwords */}
      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] p-5 space-y-4">
        {!adminVaultUnlocked ? (
          <form
            onSubmit={handleUnlockVaultSession}
            className="p-3.5 rounded-lg border border-amber-500/40 bg-amber-500/10 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="min-w-[220px] flex-1">
              <div className="text-xs font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5" />
                <span>Verify Admin Password to View Current Saved Passwords</span>
              </div>
              <p className="text-[11px] text-amber-700/90 dark:text-amber-300/80 mt-0.5">
                Passwords stay encrypted in the database. Enter your Admin Console password once for this session to decrypt and reveal them.
              </p>
              {vaultUnlockError ? (
                <p className="text-[11px] font-semibold text-red-600 dark:text-red-400 mt-1">
                  {vaultUnlockError}
                </p>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="password"
                value={vaultUnlockInput}
                onChange={(e) => {
                  setVaultUnlockInput(e.target.value);
                  setVaultUnlockError('');
                }}
                placeholder="Admin Console password"
                className="px-3 py-1.5 rounded-lg border border-amber-500/40 bg-white dark:bg-[#09090B] text-xs w-48"
              />
              <button
                type="submit"
                disabled={vaultUnlocking || !vaultUnlockInput.trim()}
                className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-xs font-semibold"
              >
                {vaultUnlocking ? 'Unlocking...' : 'Unlock Viewer'}
              </button>
            </div>
          </form>
        ) : null}

        <form onSubmit={handleSaveModePasskeys} className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-red-500" />
              <div>
                <h2 className="text-lg font-bold">Workspace Mode Passwords</h2>
                <p className="text-xs text-zinc-500">
                  Authentication uses one-way PBKDF2 hashes while encrypted Admin Vault copies let you inspect or copy saved passkeys when unlocked.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleResetModePasskeys()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-semibold hover:border-zinc-400"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Defaults</span>
              </button>
              <button
                type="submit"
                disabled={busy || !passkeysDirty}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-45 text-white text-xs font-semibold transition-colors"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save Passwords</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {(
              [
                {
                  key: 'teamPasskey',
                  label: 'Team Gate Password',
                  hint: 'Required before signing in or creating an account to enter Scratchpad.',
                },
                {
                  key: 'spendingPasskey',
                  label: 'Spending Manager Password',
                  hint: 'Required to open Spending Manager and approve orders.',
                },
                {
                  key: 'adminPasskey',
                  label: 'Admin Console Password',
                  hint: 'Required to access this Admin Console.',
                },
              ] as const
            ).map((item) => {
              const value = passkeyDrafts[item.key];
              const isDraftVisible = showPasskeyDrafts[item.key];
              const savedPlain = revealedModePasswords[item.key] || '';
              const isSavedVisible = showSavedModePasswords[item.key];
              return (
                <div
                  key={item.key}
                  className="p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] space-y-2.5"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor={`mode-pass-${item.key}`}
                        className="block text-xs font-semibold text-zinc-900 dark:text-zinc-100"
                      >
                        {item.label}
                      </label>
                      <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                        Hashed + Vaulted
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-500 mt-0.5">
                      {item.hint}
                    </p>
                  </div>

                  {/* Current Saved Password Viewer */}
                  <div className="rounded-md border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-[#131317] px-2.5 py-1.5 flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <span className="block text-[10px] uppercase tracking-wider text-zinc-400">
                        Current Password
                      </span>
                      {!adminVaultUnlocked ? (
                        <span className="text-[11px] text-zinc-500">
                          Locked — verify above to view
                        </span>
                      ) : savedPlain ? (
                        <span className="block text-xs font-mono-tabular text-zinc-900 dark:text-zinc-100 truncate">
                          {isSavedVisible
                            ? savedPlain
                            : '•'.repeat(Math.min(Math.max(savedPlain.length, 6), 14))}
                        </span>
                      ) : (
                        <span className="text-[11px] text-zinc-500">
                          Not recorded yet — set or enter once to save
                        </span>
                      )}
                    </div>
                    {adminVaultUnlocked && savedPlain ? (
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setShowSavedModePasswords((prev) => ({
                              ...prev,
                              [item.key]: !prev[item.key],
                            }))
                          }
                          aria-label={
                            isSavedVisible
                              ? `Hide current ${item.label}`
                              : `Show current ${item.label}`
                          }
                          title={isSavedVisible ? 'Hide current password' : 'View current password'}
                          className="p-1 rounded text-zinc-400 hover:text-zinc-900 dark:hover:text-white"
                        >
                          {isSavedVisible ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyPassword(item.label, savedPlain)
                          }
                          aria-label={`Copy current ${item.label}`}
                          title="Copy current password"
                          className="p-1 rounded text-zinc-400 hover:text-zinc-900 dark:hover:text-white"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : null}
                  </div>

                  {/* Replacement Draft Input */}
                  <div className="relative">
                    <input
                      id={`mode-pass-${item.key}`}
                      type={isDraftVisible ? 'text' : 'password'}
                      maxLength={64}
                      autoComplete="new-password"
                      placeholder="New password (blank = keep current)"
                      value={value}
                      onChange={(e) => {
                        setPasskeyDrafts((prev) => ({
                          ...prev,
                          [item.key]: e.target.value,
                        }));
                        setPasskeyFormError('');
                      }}
                      className="w-full pl-3 pr-9 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#131317] text-xs font-mono-tabular"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setShowPasskeyDrafts((prev) => ({
                          ...prev,
                          [item.key]: !prev[item.key],
                        }))
                      }
                      aria-label={
                        isDraftVisible
                          ? `Hide new ${item.label} draft`
                          : `Show new ${item.label} draft`
                      }
                      title={isDraftVisible ? 'Hide draft' : 'Show draft'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                    >
                      {isDraftVisible ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {passkeyFormError ? (
            <p className="text-xs font-medium text-red-500">
              {passkeyFormError}
            </p>
          ) : null}
        </form>
      </section>

      {/* Lists Editors: Machines Roster + Materials / Vendors / Outsourcers */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Panel 1: Shop Machines Roster */}
        <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Wrench className="w-4 h-4 text-red-500" />
              <div>
                <h2 className="text-lg font-bold">
                  Shop Machines Roster ({machines.length})
                </h2>
                <p className="text-[11px] text-zinc-500">
                  Add, remove, or reorder machines shown in the Parts Wizard.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleResetMachines()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-semibold hover:border-zinc-400 shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Defaults</span>
            </button>
          </div>

          <form onSubmit={handleAddMachine} className="flex gap-2">
            <input
              type="text"
              maxLength={60}
              value={newMachine}
              onChange={(e) => setNewMachine(e.target.value)}
              placeholder="Add new machine (e.g., Waterjet)"
              className="flex-1 px-3.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#09090B] text-sm"
            />
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
            >
              <Plus className="w-4 h-4" />
              <span>Add</span>
            </button>
          </form>

          {machines.length === 0 ? (
            <p className="text-xs text-zinc-500 py-8 text-center">
              No machines in roster. Add one above or reset defaults.
            </p>
          ) : (
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800 max-h-96 overflow-y-auto">
              {machines.map((m, idx) => (
                <div
                  key={m}
                  className="py-2 flex items-center justify-between gap-2 text-sm"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-xs font-mono-tabular text-zinc-400 w-5 text-right shrink-0">
                      {idx + 1}.
                    </span>
                    <span className="font-medium truncate">{m}</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={busy || idx === 0}
                      onClick={() => void handleMoveMachine(idx, -1)}
                      title={`Move ${m} up`}
                      className="p-1.5 rounded border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 disabled:opacity-30 disabled:pointer-events-none text-zinc-600 dark:text-zinc-300"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busy || idx === machines.length - 1}
                      onClick={() => void handleMoveMachine(idx, 1)}
                      title={`Move ${m} down`}
                      className="p-1.5 rounded border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 disabled:opacity-30 disabled:pointer-events-none text-zinc-600 dark:text-zinc-300"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRemoveMachine(m)}
                      title={`Remove ${m}`}
                      className="p-1.5 rounded hover:bg-red-500/15 text-red-500"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Panel 2: Materials, Vendors & Outsourcers */}
        <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-red-500" />
              <div>
                <h2 className="text-lg font-bold">
                  Materials, Vendors &amp; Outsourcers
                </h2>
                <p className="text-[11px] text-zinc-500">
                  Add, remove, or reorder dropdown options used across part
                  creation and bulk editing.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleResetCatalogTab()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-semibold hover:border-zinc-400 shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset {activeCatalogMeta.label}</span>
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {CATALOG_TABS.map((tab) => {
              const active = activeCatalogTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setActiveCatalogTab(tab.key);
                    setNewCatalogItem('');
                  }}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                    active
                      ? 'border-red-600 bg-red-600 text-white'
                      : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] text-zinc-700 dark:text-zinc-300 hover:border-zinc-400'
                  }`}
                >
                  {tab.label} ({catalogLists[tab.key].length})
                </button>
              );
            })}
          </div>

          <form onSubmit={handleAddCatalogItem} className="flex gap-2">
            <input
              type="text"
              maxLength={60}
              value={newCatalogItem}
              onChange={(e) => setNewCatalogItem(e.target.value)}
              placeholder={activeCatalogMeta.placeholder}
              className="flex-1 px-3.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#09090B] text-sm"
            />
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
            >
              <Plus className="w-4 h-4" />
              <span>Add</span>
            </button>
          </form>

          {activeCatalogItems.length === 0 ? (
            <p className="text-xs text-zinc-500 py-8 text-center">
              No {activeCatalogMeta.noun} entries yet. Add one above or reset
              defaults.
            </p>
          ) : (
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800 max-h-80 overflow-y-auto">
              {activeCatalogItems.map((item, idx) => (
                <div
                  key={item}
                  className="py-2 flex items-center justify-between gap-2 text-sm"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-xs font-mono-tabular text-zinc-400 w-5 text-right shrink-0">
                      {idx + 1}.
                    </span>
                    <span className="font-medium truncate">{item}</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={busy || idx === 0}
                      onClick={() => void handleMoveCatalogItem(idx, -1)}
                      title={`Move ${item} up`}
                      className="p-1.5 rounded border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 disabled:opacity-30 disabled:pointer-events-none text-zinc-600 dark:text-zinc-300"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busy || idx === activeCatalogItems.length - 1}
                      onClick={() => void handleMoveCatalogItem(idx, 1)}
                      title={`Move ${item} down`}
                      className="p-1.5 rounded border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 disabled:opacity-30 disabled:pointer-events-none text-zinc-600 dark:text-zinc-300"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRemoveCatalogItem(item)}
                      title={`Remove ${item}`}
                      className="p-1.5 rounded hover:bg-red-500/15 text-red-500"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {!activeCatalogItems.includes('Other') ? (
            <p className="text-[11px] text-amber-600 dark:text-amber-400">
              Note: Adding &ldquo;Other&rdquo; allows students to type custom
              one-off entries in the Parts Wizard.
            </p>
          ) : null}
        </section>
      </div>

      {/* Discord Purchase Webhook Configuration */}
      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-red-500" />
            <div>
              <h2 className="text-lg font-bold">
                Discord Purchase Webhook ({webhookSettings.roles.length} Role
                {webhookSettings.roles.length === 1 ? '' : 's'})
              </h2>
              <p className="text-xs text-zinc-500">
                Manage Discord roles available in the purchase request ping
                dropdown and choose which option is selected by default.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleResetWebhookSettings()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-semibold hover:border-zinc-400 shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Defaults</span>
          </button>
        </div>

        {/* Default Selections + Add Role Form */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-5 p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] space-y-3">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                Default Role Ping (Paid Requests)
              </label>
              <CustomSelect
                ariaLabel="Default Discord webhook ping role for paid requests"
                value={resolveDefaultWebhookSelection(webhookSettings, 'paid')}
                onChange={(val) => void handleChangeDefaultWebhookRole(val, 'paid')}
                disabled={busy}
                size="sm"
                surface="card"
                className="w-full"
                options={buildWebhookPingOptions(webhookSettings.roles)}
              />
            </div>

            <div className="space-y-1.5 pt-2 border-t border-zinc-200/70 dark:border-zinc-800">
              <label className="block text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                Default Role Ping (Free Outsourced Parts)
              </label>
              <CustomSelect
                ariaLabel="Default Discord webhook ping role for free outsourced parts"
                value={resolveDefaultWebhookSelection(webhookSettings, 'free')}
                onChange={(val) => void handleChangeDefaultWebhookRole(val, 'free')}
                disabled={busy}
                size="sm"
                surface="card"
                className="w-full"
                options={buildWebhookPingOptions(webhookSettings.roles)}
              />
            </div>

            <p className="text-[11px] text-zinc-500">
              Request dialogs pre-select the matching default while still
              allowing members to switch roles or uncheck the webhook.
            </p>
          </div>

          <form
            onSubmit={handleAddWebhookRole}
            className="lg:col-span-7 p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] space-y-2.5"
          >
            <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              Add Discord Ping Role
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <input
                type="text"
                maxLength={40}
                value={newWebhookRoleName}
                onChange={(e) => {
                  setNewWebhookRoleName(e.target.value);
                  setWebhookFormError('');
                }}
                placeholder="Role name (e.g., Budget Lead)"
                className="sm:col-span-5 px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#131317] text-xs"
              />
              <input
                type="text"
                maxLength={32}
                value={newWebhookRoleId}
                onChange={(e) => {
                  setNewWebhookRoleId(e.target.value);
                  setWebhookFormError('');
                }}
                placeholder="Discord Role ID (e.g., 123456789012345678)"
                className="sm:col-span-5 px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#131317] text-xs font-mono-tabular"
              />
              <button
                type="submit"
                disabled={busy}
                className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add</span>
              </button>
            </div>
            {webhookFormError ? (
              <p className="text-[11px] font-medium text-red-500">
                {webhookFormError}
              </p>
            ) : (
              <p className="text-[11px] text-zinc-500">
                Enable Discord Developer Mode, right-click a role -&gt; Copy Role
                ID (15–25 digits, or paste <code className="font-mono-tabular">&lt;@&amp;ID&gt;</code>).
              </p>
            )}
          </form>
        </div>

        {/* Configured Roles List */}
        <div className="divide-y divide-zinc-100 dark:divide-zinc-800 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/40 dark:bg-[#09090B]">
          {/* Built-in No ping option */}
          <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="font-mono-tabular text-zinc-400 w-5 text-right shrink-0">
                —
              </span>
              <div className="min-w-0">
                <div className="font-semibold text-zinc-900 dark:text-zinc-100 flex flex-wrap items-center gap-2">
                  <span>No ping</span>
                  {resolveDefaultWebhookSelection(webhookSettings, 'paid') ===
                  NO_PING_ROLE_VALUE ? (
                    <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-red-600/15 text-red-600 dark:text-red-400">
                      Paid Default
                    </span>
                  ) : null}
                  {resolveDefaultWebhookSelection(webhookSettings, 'free') ===
                  NO_PING_ROLE_VALUE ? (
                    <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-emerald-600/15 text-emerald-600 dark:text-emerald-400">
                      Free Default
                    </span>
                  ) : null}
                </div>
                <div className="text-[11px] text-zinc-500">
                  Built-in option — posts request embed without mentioning a role
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {resolveDefaultWebhookSelection(webhookSettings, 'paid') !==
              NO_PING_ROLE_VALUE ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void handleChangeDefaultWebhookRole(NO_PING_ROLE_VALUE, 'paid')
                  }
                  className="px-2 py-1 rounded border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 text-[11px] font-semibold text-zinc-600 dark:text-zinc-300"
                >
                  Set Paid Default
                </button>
              ) : null}
              {resolveDefaultWebhookSelection(webhookSettings, 'free') !==
              NO_PING_ROLE_VALUE ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void handleChangeDefaultWebhookRole(NO_PING_ROLE_VALUE, 'free')
                  }
                  className="px-2 py-1 rounded border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 text-[11px] font-semibold text-zinc-600 dark:text-zinc-300"
                >
                  Set Free Default
                </button>
              ) : null}
            </div>
          </div>

          {webhookSettings.roles.length === 0 ? (
            <div className="px-3.5 py-5 text-center text-xs text-zinc-500">
              No custom Discord roles added yet. Add a role name and Role ID above
              to enable role pings.
            </div>
          ) : (
            webhookSettings.roles.map((role, idx) => {
              const isEditing = editingWebhookRoleId === role.id;
              const isPaidDefault =
                resolveDefaultWebhookSelection(webhookSettings, 'paid') === role.id;
              const isFreeDefault =
                resolveDefaultWebhookSelection(webhookSettings, 'free') === role.id;

              return (
                <div
                  key={role.id}
                  className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  {isEditing ? (
                    <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                      <input
                        type="text"
                        maxLength={40}
                        value={editWebhookRoleName}
                        onChange={(e) => {
                          setEditWebhookRoleName(e.target.value);
                          setWebhookFormError('');
                        }}
                        placeholder="Role name"
                        className="px-2.5 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#131317] text-xs min-w-[140px] flex-1"
                      />
                      <input
                        type="text"
                        maxLength={32}
                        value={editWebhookRoleIdInput}
                        onChange={(e) => {
                          setEditWebhookRoleIdInput(e.target.value);
                          setWebhookFormError('');
                        }}
                        placeholder="Discord Role ID"
                        className="px-2.5 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#131317] text-xs font-mono-tabular min-w-[180px] flex-1"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleSaveEditWebhookRole(role.id)}
                        title="Save role"
                        className="p-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setEditingWebhookRoleId(null);
                          setEditWebhookRoleName('');
                          setEditWebhookRoleIdInput('');
                          setWebhookFormError('');
                        }}
                        title="Cancel"
                        className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-500"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <span className="font-mono-tabular text-zinc-400 w-5 text-right shrink-0">
                          {idx + 1}.
                        </span>
                        <div className="min-w-0">
                          <div className="font-semibold text-zinc-900 dark:text-zinc-100 flex flex-wrap items-center gap-2">
                            <span className="truncate">{role.name}</span>
                            {isPaidDefault ? (
                              <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-red-600/15 text-red-600 dark:text-red-400">
                                Paid Default
                              </span>
                            ) : null}
                            {isFreeDefault ? (
                              <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-emerald-600/15 text-emerald-600 dark:text-emerald-400">
                                Free Default
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[11px] font-mono-tabular text-zinc-500 truncate">
                            ID: {role.roleId}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {!isPaidDefault ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void handleChangeDefaultWebhookRole(role.id, 'paid')
                            }
                            className="px-2 py-1 rounded border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 text-[11px] font-semibold text-zinc-600 dark:text-zinc-300"
                          >
                            Set Paid
                          </button>
                        ) : null}
                        {!isFreeDefault ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void handleChangeDefaultWebhookRole(role.id, 'free')
                            }
                            className="px-2 py-1 rounded border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 text-[11px] font-semibold text-zinc-600 dark:text-zinc-300 mr-1"
                          >
                            Set Free
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={busy || idx === 0}
                          onClick={() => void handleMoveWebhookRole(idx, -1)}
                          title={`Move ${role.name} up`}
                          className="p-1.5 rounded border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 disabled:opacity-30 disabled:pointer-events-none text-zinc-600 dark:text-zinc-300"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={
                            busy || idx === webhookSettings.roles.length - 1
                          }
                          onClick={() => void handleMoveWebhookRole(idx, 1)}
                          title={`Move ${role.name} down`}
                          className="p-1.5 rounded border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 disabled:opacity-30 disabled:pointer-events-none text-zinc-600 dark:text-zinc-300"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setEditingWebhookRoleId(role.id);
                            setEditWebhookRoleName(role.name);
                            setEditWebhookRoleIdInput(role.roleId);
                            setWebhookFormError('');
                          }}
                          title={`Edit ${role.name}`}
                          className="p-1.5 rounded border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 text-zinc-600 dark:text-zinc-300"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRemoveWebhookRole(role)}
                          title={`Remove ${role.name}`}
                          className="p-1.5 rounded hover:bg-red-500/15 text-red-500"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Team Projects & Editor Passwords */}
      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] p-5 space-y-4">
        <div>
          <h2 className="text-lg font-bold">
            Team Projects &amp; Editor Passwords ({projects.length})
          </h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            Project editor passwords are verified via one-way PBKDF2 hashes and
            stored encrypted in the Admin Vault so you can view or update them.
          </p>
        </div>

        {projects.length === 0 ? (
          <p className="text-sm text-zinc-500 py-8 text-center">
            No team Projects created yet.
          </p>
        ) : (
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {projects.map((proj) => {
              const isEditing = editingProjId === proj.id;
              const savedProjPassword = revealedProjectPasswords[proj.id] || '';
              const isProjRevealed = Boolean(revealedProjRows[proj.id]);
              return (
                <div
                  key={proj.id}
                  className="py-3 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-sm truncate">
                      {proj.name}
                    </div>
                    {isEditing ? (
                      <div className="mt-1.5 flex items-center gap-1.5 max-w-sm">
                        <div className="relative flex-1 min-w-0">
                          <input
                            type={showProjPasswordDraft ? 'text' : 'password'}
                            maxLength={64}
                            autoComplete="new-password"
                            autoFocus
                            value={editingProjPassword}
                            onChange={(e) =>
                              setEditingProjPassword(e.target.value)
                            }
                            placeholder="New editor password"
                            className="w-full pl-2.5 pr-8 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#09090B] text-xs font-mono-tabular"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setShowProjPasswordDraft((prev) => !prev)
                            }
                            aria-label={
                              showProjPasswordDraft
                                ? 'Hide new password draft'
                                : 'Show new password draft'
                            }
                            title={
                              showProjPasswordDraft
                                ? 'Hide draft'
                                : 'Show draft'
                            }
                            className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                          >
                            {showProjPasswordDraft ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handleSaveProjectPassword(proj.id)
                          }
                          title="Save project password"
                          className="p-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setEditingProjId(null);
                            setEditingProjPassword('');
                            setShowProjPasswordDraft(false);
                          }}
                          title="Cancel"
                          className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-500"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="text-xs text-zinc-500 mt-0.5 flex flex-wrap items-center gap-2">
                        <span>Editor Password:</span>
                        {!adminVaultUnlocked ? (
                          <span className="text-zinc-500">
                            Locked (verify Admin password above to view)
                          </span>
                        ) : savedProjPassword ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B]">
                            <span className="font-mono-tabular text-zinc-900 dark:text-zinc-100">
                              {isProjRevealed
                                ? savedProjPassword
                                : '•'.repeat(
                                    Math.min(
                                      Math.max(savedProjPassword.length, 6),
                                      14
                                    )
                                  )}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setRevealedProjRows((prev) => ({
                                  ...prev,
                                  [proj.id]: !prev[proj.id],
                                }))
                              }
                              aria-label={
                                isProjRevealed
                                  ? `Hide password for ${proj.name}`
                                  : `Show password for ${proj.name}`
                              }
                              title={isProjRevealed ? 'Hide password' : 'View password'}
                              className="p-0.5 rounded text-zinc-400 hover:text-zinc-900 dark:hover:text-white"
                            >
                              {isProjRevealed ? (
                                <EyeOff className="w-3.5 h-3.5" />
                              ) : (
                                <Eye className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopyPassword(
                                  `${proj.name} editor password`,
                                  savedProjPassword
                                )
                              }
                              aria-label={`Copy password for ${proj.name}`}
                              title="Copy password"
                              className="p-0.5 rounded text-zinc-400 hover:text-zinc-900 dark:hover:text-white"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                          </span>
                        ) : proj.editorPasswordHash ? (
                          <span className="text-zinc-500">
                            Not in vault yet — edit or unlock project once to record
                          </span>
                        ) : (
                          <span className="text-zinc-500">Not set</span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingProjId(proj.id);
                        setEditingProjPassword('');
                        setShowProjPasswordDraft(false);
                      }}
                      title="Change project editor password"
                      className="p-2 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 text-zinc-600 dark:text-zinc-300"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmProject(proj)}
                      title="Delete Project & BOM"
                      className="p-2 rounded-lg border border-red-500/30 text-red-500 hover:bg-red-500/15"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* App-Wide Activity Log */}
      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-red-500" />
            <div>
              <h2 className="text-lg font-bold">
                App Activity Log ({filteredActivityEntries.length}
                {hasActivityFilters ? ` of ${activityEntries.length}` : ''})
              </h2>
              <p className="text-xs text-zinc-500">
                Audit team edits, requests, deletions, and configuration updates
                across Scratchpad.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={activityLoading}
            onClick={() => void loadActivityLog()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-semibold hover:border-zinc-400 disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${activityLoading ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>
        </div>

        {/* Search bar + Dropdown Filters */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={activitySearch}
              onChange={(e) => setActivitySearch(e.target.value)}
              placeholder="Search part, project, member, or summary..."
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] text-xs"
            />
          </div>

          <CustomSelect
            ariaLabel="Filter activity by member"
            value={activityActorFilter}
            onChange={setActivityActorFilter}
            size="sm"
            options={[
              { value: 'ALL', label: 'All Members' },
              ...activityActorOptions,
            ]}
          />

          <CustomSelect
            ariaLabel="Filter activity by action"
            value={activityActionFilter}
            onChange={(val) =>
              setActivityActionFilter(val as 'ALL' | UserActivityAction)
            }
            size="sm"
            options={[
              { value: 'ALL', label: 'All Actions' },
              { value: 'created', label: 'Created' },
              { value: 'updated', label: 'Updated' },
              { value: 'requested', label: 'Requested' },
              { value: 'deleted', label: 'Deleted' },
              { value: 'restored', label: 'Restored' },
              { value: 'settings', label: 'Settings' },
            ]}
          />

          <CustomSelect
            ariaLabel="Filter activity by category"
            value={activityTargetFilter}
            onChange={(val) =>
              setActivityTargetFilter(val as 'ALL' | UserActivityTargetType)
            }
            size="sm"
            options={[
              { value: 'ALL', label: 'All Categories' },
              { value: 'part', label: 'Part' },
              { value: 'subassembly', label: 'Subassembly' },
              { value: 'project', label: 'Project' },
              { value: 'settings', label: 'Shop Settings' },
              { value: 'preferences', label: 'Preferences' },
            ]}
          />

          <CustomSelect
            ariaLabel="Filter activity by project"
            value={activityProjectFilter}
            onChange={setActivityProjectFilter}
            size="sm"
            options={[
              { value: 'ALL', label: 'All Projects' },
              { value: '__global__', label: 'Workspace / Global' },
              ...activityProjectOptions,
            ]}
          />

          {hasActivityFilters ? (
            <button
              type="button"
              onClick={clearActivityFilters}
              className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] text-xs font-semibold text-red-600 dark:text-red-400 hover:border-red-500 transition-colors whitespace-nowrap"
            >
              Clear Filters
            </button>
          ) : null}
        </div>

        {activityError ? (
          <div className="p-3 rounded-lg border border-red-500/30 bg-red-500/10 text-xs text-red-600 dark:text-red-400">
            {activityError}
          </div>
        ) : activityLoading && activityEntries.length === 0 ? (
          <div className="space-y-2">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-14 rounded-lg bg-zinc-100 dark:bg-zinc-800/60 animate-pulse"
              />
            ))}
          </div>
        ) : filteredActivityEntries.length === 0 ? (
          <div className="rounded-lg border border-dashed border-zinc-300 dark:border-zinc-800 p-8 text-center space-y-2 text-xs text-zinc-500">
            {activityEntries.length === 0 ? (
              <p>
                No activity entries recorded yet. Actions across Projects, BOMs,
                shop floor, and settings will appear here.
              </p>
            ) : (
              <>
                <p>No activity entries match the current search and filters.</p>
                <button
                  type="button"
                  onClick={clearActivityFilters}
                  className="font-semibold text-red-600 dark:text-red-400 hover:underline"
                >
                  Clear all filters
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800 max-h-[480px] overflow-y-auto rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-[#09090B]">
            {filteredActivityEntries.map((entry) => (
              <div
                key={entry.id}
                className="px-4 py-3 flex flex-wrap items-start justify-between gap-3 text-xs"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`font-semibold uppercase tracking-wide text-[11px] ${
                        ACTIVITY_ACTION_COLOR[entry.action]
                      }`}
                    >
                      {ACTIVITY_ACTION_LABEL[entry.action]}
                    </span>
                    <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      · {ACTIVITY_TARGET_LABEL[entry.targetType]}
                    </span>
                    <span className="font-semibold text-zinc-900 dark:text-white truncate">
                      {entry.targetName}
                    </span>
                  </div>
                  <p className="text-zinc-600 dark:text-zinc-300">
                    {entry.summary}
                  </p>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-500 dark:text-zinc-400">
                    <span className="inline-flex items-center gap-1 font-medium text-zinc-700 dark:text-zinc-300">
                      <UserIcon className="w-3 h-3" />
                      <span>{getActivityActorLabel(entry)}</span>
                    </span>
                    {entry.projectName ? (
                      <span>Project: {entry.projectName}</span>
                    ) : null}
                  </div>
                </div>
                <div className="text-[11px] font-mono-tabular text-zinc-500 dark:text-zinc-400 whitespace-nowrap shrink-0">
                  {formatTimestamp(entry.createdAt)}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <Modal
        open={confirmProject !== null}
        onClose={() => setConfirmProject(null)}
        title="Delete Project & All BOMs"
        subtitle={confirmProject?.name}
        maxWidth="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-zinc-600 dark:text-zinc-300">
            This will permanently delete <strong>{confirmProject?.name}</strong>
            , all Subassemblies, and all Parts inside it.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmProject(null)}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-zinc-300 dark:border-zinc-700"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                if (!confirmProject) return;
                const targetProj = confirmProject;
                setBusy(true);
                try {
                  const treeSnapshot = await snapshotProjectTree(targetProj.id);
                  await deleteProject(targetProj.id, { preserveStorage: true });
                  setConfirmProject(null);
                  if (treeSnapshot) {
                    recordUndo('admin', {
                      label: `Delete project "${targetProj.name}"`,
                      undo: () => restoreProjectTree(treeSnapshot),
                      redo: () =>
                        deleteProject(targetProj.id, {
                          preserveStorage: true,
                          silent: true,
                        }),
                    });
                  }
                } catch (err) {
                  pushToast(
                    'error',
                    err instanceof Error ? err.message : 'Failed to delete project.'
                  );
                } finally {
                  setBusy(false);
                }
              }}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-500 text-white"
            >
              {busy ? 'Deleting...' : 'Delete Permanently'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
