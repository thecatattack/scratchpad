import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Kanban,
  LayoutGrid,
  Moon,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sun,
  Table2,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  AppMode,
  DEFAULT_USER_PREFERENCES,
  PRIORITIES,
  PartPriority,
  ProjectTab,
  UserActivityAction,
  UserActivityEntry,
  UserLandingMode,
  UserPathwayDefault,
  UserPreferences,
} from '../../types';
import { formatTimestamp } from '../../utils/dateFormat';
import { Modal } from '../ui/Modal';

interface ProfileModalProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (mode: AppMode, projectId?: string | null) => void;
}

type ProfileTab = 'defaults' | 'activity';
type ActivityFilter = 'all' | 'created' | 'updated' | 'requested' | 'deleted' | 'settings';

const ACTION_LABEL: Record<UserActivityAction, string> = {
  created: 'Created',
  updated: 'Updated',
  requested: 'Requested',
  deleted: 'Deleted',
  restored: 'Restored',
  settings: 'Settings',
};

const ACTION_COLOR: Record<UserActivityAction, string> = {
  created: 'text-emerald-600 dark:text-emerald-400',
  updated: 'text-sky-600 dark:text-sky-400',
  requested: 'text-amber-600 dark:text-amber-400',
  deleted: 'text-red-600 dark:text-red-400',
  restored: 'text-violet-600 dark:text-violet-400',
  settings: 'text-zinc-600 dark:text-zinc-300',
};

const TARGET_LABEL: Record<UserActivityEntry['targetType'], string> = {
  part: 'Part',
  subassembly: 'Subassembly',
  project: 'Project',
  settings: 'Shop Settings',
  preferences: 'Preferences',
};

export const ProfileModal: React.FC<ProfileModalProps> = ({
  open,
  onClose,
  onNavigate,
}) => {
  const {
    user,
    projects,
    teamUnlocked,
    unlockedProjectIds,
    userPreferences,
    saveUserPreferences,
    fetchUserActivity,
    clearUserActivity,
  } = useApp();

  const [activeTab, setActiveTab] = useState<ProfileTab>('defaults');
  const [avatarFailed, setAvatarFailed] = useState(false);

  // Defaults form state
  const [draft, setDraft] = useState<UserPreferences>(userPreferences);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefsError, setPrefsError] = useState('');

  // Activity log state
  const [entries, setEntries] = useState<UserActivityEntry[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityLoadedOnce, setActivityLoadedOnce] = useState(false);
  const [activityError, setActivityError] = useState('');
  const [activitySearch, setActivitySearch] = useState('');
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>('all');
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearingLog, setClearingLog] = useState(false);

  useEffect(() => {
    setAvatarFailed(false);
  }, [user?.photoURL]);

  useEffect(() => {
    if (!open) return;
    setDraft(userPreferences);
    setPrefsError('');
    setConfirmClear(false);
  }, [open, userPreferences]);

  const loadActivity = useCallback(async () => {
    if (!user || !user.emailVerified) return;
    setActivityLoading(true);
    setActivityError('');
    try {
      const list = await fetchUserActivity(100);
      setEntries(list);
      setActivityLoadedOnce(true);
    } catch (err) {
      setActivityError(
        err instanceof Error ? err.message : 'Unable to load activity log.'
      );
    } finally {
      setActivityLoading(false);
    }
  }, [user, fetchUserActivity]);

  useEffect(() => {
    if (!open) {
      setActivityLoadedOnce(false);
      return;
    }
    if (activeTab === 'activity' && !activityLoadedOnce) {
      void loadActivity();
    }
  }, [open, activeTab, activityLoadedOnce, loadActivity]);

  const isDirty = useMemo(
    () =>
      draft.darkMode !== userPreferences.darkMode ||
      draft.defaultWorkspaceView !== userPreferences.defaultWorkspaceView ||
      draft.defaultQueueView !== userPreferences.defaultQueueView ||
      draft.defaultProjectTab !== userPreferences.defaultProjectTab ||
      draft.defaultLandingMode !== userPreferences.defaultLandingMode ||
      draft.defaultPartPathway !== userPreferences.defaultPartPathway ||
      draft.defaultPartPriority !== userPreferences.defaultPartPriority,
    [draft, userPreferences]
  );

  const handleSavePrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPrefs(true);
    setPrefsError('');
    try {
      await saveUserPreferences(draft);
      setActivityLoadedOnce(false);
    } catch (err) {
      setPrefsError(
        err instanceof Error ? err.message : 'Failed to save default preferences.'
      );
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleResetDefaults = () => {
    setDraft(DEFAULT_USER_PREFERENCES);
    setPrefsError('');
  };

  const handleClearActivity = async () => {
    setClearingLog(true);
    setActivityError('');
    try {
      await clearUserActivity();
      setEntries([]);
      setConfirmClear(false);
    } catch (err) {
      setActivityError(
        err instanceof Error ? err.message : 'Failed to clear activity log.'
      );
    } finally {
      setClearingLog(false);
    }
  };

  const filteredEntries = useMemo(() => {
    const q = activitySearch.trim().toLowerCase();
    return entries.filter((item) => {
      if (activityFilter !== 'all') {
        if (activityFilter === 'created') {
          if (item.action !== 'created' && item.action !== 'restored') return false;
        } else if (item.action !== activityFilter) {
          return false;
        }
      }
      if (!q) return true;
      return (
        item.targetName.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.projectName.toLowerCase().includes(q) ||
        ACTION_LABEL[item.action].toLowerCase().includes(q) ||
        TARGET_LABEL[item.targetType].toLowerCase().includes(q)
      );
    });
  }, [entries, activityFilter, activitySearch]);

  if (!user) return null;

  const displayName =
    user.displayName?.trim() || user.email?.trim() || 'Team Member';
  const projectMap = new Map(projects.map((p) => [p.id, p]));

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="User Profile & Preferences"
      subtitle="Manage your personal workspace defaults and review your recent Scratchpad activity."
      maxWidth="2xl"
    >
      <div className="space-y-5">
        {/* Account Summary */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-zinc-200 dark:border-zinc-800">
          <div className="flex items-center gap-3 min-w-0">
            {user.photoURL && !avatarFailed ? (
              <img
                src={user.photoURL}
                alt={displayName}
                referrerPolicy="no-referrer"
                onError={() => setAvatarFailed(true)}
                className="w-11 h-11 rounded-full object-cover shrink-0 border border-zinc-300 dark:border-zinc-700"
              />
            ) : (
              <span className="w-11 h-11 rounded-full bg-red-600/15 text-red-600 dark:text-red-400 border border-red-500/30 flex items-center justify-center text-sm font-bold shrink-0">
                {user.displayName ? (
                  user.displayName.trim().charAt(0).toUpperCase()
                ) : (
                  <UserIcon className="w-5 h-5" />
                )}
              </span>
            )}
            <div className="min-w-0">
              <div className="text-base font-bold text-zinc-900 dark:text-white truncate">
                {displayName}
              </div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                {user.email || 'Signed-in Google Account'}
                {' · '}
                {user.emailVerified ? 'Verified Account' : 'Unverified'}
                {' · '}
                FRC #451
              </div>
            </div>
          </div>

          {/* Section Switcher */}
          <div className="flex items-center gap-1 p-1 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-[#09090B]">
            <button
              type="button"
              onClick={() => setActiveTab('defaults')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'defaults'
                  ? 'bg-red-600 text-white'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Defaults</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('activity')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'activity'
                  ? 'bg-red-600 text-white'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              <Activity className="w-3.5 h-3.5" />
              <span>Activity Log</span>
            </button>
          </div>
        </div>

        {/* TAB 1: DEFAULTS */}
        {activeTab === 'defaults' ? (
          <form onSubmit={(e) => void handleSavePrefs(e)} className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Theme Default */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Color Theme
                </label>
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-[#09090B]">
                  <button
                    type="button"
                    onClick={() => setDraft((p) => ({ ...p, darkMode: true }))}
                    className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-md text-xs font-semibold transition-colors ${
                      draft.darkMode
                        ? 'bg-red-600 text-white'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                    }`}
                  >
                    <Moon className="w-3.5 h-3.5" />
                    <span>Dark Mode</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDraft((p) => ({ ...p, darkMode: false }))}
                    className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-md text-xs font-semibold transition-colors ${
                      !draft.darkMode
                        ? 'bg-red-600 text-white'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                    }`}
                  >
                    <Sun className="w-3.5 h-3.5" />
                    <span>Light Mode</span>
                  </button>
                </div>
              </div>

              {/* BOM & Parts Manager Default View */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Parts Manager / BOM Default View
                </label>
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-[#09090B]">
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((p) => ({ ...p, defaultWorkspaceView: 'table' }))
                    }
                    className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-md text-xs font-semibold transition-colors ${
                      draft.defaultWorkspaceView === 'table'
                        ? 'bg-red-600 text-white'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                    }`}
                  >
                    <Table2 className="w-3.5 h-3.5" />
                    <span>Table</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((p) => ({ ...p, defaultWorkspaceView: 'kanban' }))
                    }
                    className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-md text-xs font-semibold transition-colors ${
                      draft.defaultWorkspaceView === 'kanban'
                        ? 'bg-red-600 text-white'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                    }`}
                  >
                    <Kanban className="w-3.5 h-3.5" />
                    <span>Kanban</span>
                  </button>
                </div>
              </div>

              {/* Machining & Spending Queue Default View */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Machining &amp; Spending Default View
                </label>
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-[#09090B]">
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((p) => ({ ...p, defaultQueueView: 'cards' }))
                    }
                    className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-md text-xs font-semibold transition-colors ${
                      draft.defaultQueueView === 'cards'
                        ? 'bg-red-600 text-white'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    <span>Cards</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((p) => ({ ...p, defaultQueueView: 'kanban' }))
                    }
                    className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-md text-xs font-semibold transition-colors ${
                      draft.defaultQueueView === 'kanban'
                        ? 'bg-red-600 text-white'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                    }`}
                  >
                    <Kanban className="w-3.5 h-3.5" />
                    <span>Kanban</span>
                  </button>
                </div>
              </div>

              {/* Default Project Tab */}
              <div className="space-y-1.5">
                <label
                  htmlFor="pref-default-tab"
                  className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
                >
                  Default Project Tab
                </label>
                <select
                  id="pref-default-tab"
                  value={draft.defaultProjectTab}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      defaultProjectTab: e.target.value as ProjectTab,
                    }))
                  }
                  className="w-full px-3 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-xs font-medium text-zinc-900 dark:text-white"
                >
                  <option value="bom">BOM Table</option>
                  <option value="in-house">In-House Parts</option>
                  <option value="purchased">Purchased Parts</option>
                  <option value="outsourced">Outsourced Parts</option>
                  <option value="spares">Spare Parts</option>
                </select>
              </div>

              {/* Default Landing Mode */}
              <div className="space-y-1.5">
                <label
                  htmlFor="pref-landing-mode"
                  className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
                >
                  Default Startup Workspace
                </label>
                <select
                  id="pref-landing-mode"
                  value={draft.defaultLandingMode}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      defaultLandingMode: e.target.value as UserLandingMode,
                    }))
                  }
                  className="w-full px-3 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-xs font-medium text-zinc-900 dark:text-white"
                >
                  <option value="modes">App Modes Hub</option>
                  <option value="bom">BOM Viewer</option>
                  <option value="parts-manager">Parts Manager</option>
                  <option value="machining">Machining Manager</option>
                  <option value="spending">Spending Manager</option>
                </select>
              </div>

              {/* New Part Default Priority */}
              <div className="space-y-1.5">
                <label
                  htmlFor="pref-part-priority"
                  className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
                >
                  New Part Default Priority
                </label>
                <select
                  id="pref-part-priority"
                  value={draft.defaultPartPriority}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      defaultPartPriority: e.target.value as PartPriority,
                    }))
                  }
                  className="w-full px-3 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-xs font-medium text-zinc-900 dark:text-white"
                >
                  {PRIORITIES.map((pr) => (
                    <option key={pr} value={pr}>
                      {pr}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Add Part Wizard Default Pathway */}
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                Add Part Wizard Default Pathway
              </label>
              <div className="grid grid-cols-3 gap-1.5 p-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-[#09090B]">
                {(['In-House', 'Outsourced', 'COTS'] as UserPathwayDefault[]).map(
                  (pathwayOpt) => (
                    <button
                      key={pathwayOpt}
                      type="button"
                      onClick={() =>
                        setDraft((p) => ({ ...p, defaultPartPathway: pathwayOpt }))
                      }
                      className={`py-2 rounded-md text-xs font-semibold transition-colors ${
                        draft.defaultPartPathway === pathwayOpt
                          ? 'bg-red-600 text-white'
                          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                      }`}
                    >
                      {pathwayOpt}
                    </button>
                  )
                )}
              </div>
            </div>

            {prefsError ? (
              <p className="text-xs font-medium text-red-600 dark:text-red-400">
                {prefsError}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-zinc-200 dark:border-zinc-800">
              <button
                type="button"
                onClick={handleResetDefaults}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs font-semibold text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Defaults</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={savingPrefs || !isDirty}
                  className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold transition-all active:scale-[0.98] disabled:opacity-50"
                >
                  {savingPrefs ? 'Saving...' : isDirty ? 'Save Defaults' : 'Saved'}
                </button>
              </div>
            </div>
          </form>
        ) : (
          /* TAB 2: ACTIVITY LOG */
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={activitySearch}
                  onChange={(e) => setActivitySearch(e.target.value)}
                  placeholder="Filter by part, project, or action..."
                  className="w-full pl-9 pr-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-xs"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadActivity()}
                  disabled={activityLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${activityLoading ? 'animate-spin' : ''}`}
                  />
                  <span>Refresh</span>
                </button>

                {entries.length > 0 ? (
                  confirmClear ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={clearingLog}
                        onClick={() => void handleClearActivity()}
                        className="px-2.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold disabled:opacity-50"
                      >
                        {clearingLog ? 'Clearing...' : 'Confirm Clear'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClear(false)}
                        className="px-2.5 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs font-semibold text-zinc-600 dark:text-zinc-300"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClear(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-red-500/40 text-red-600 dark:text-red-400 hover:bg-red-500/10 text-xs font-semibold transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Clear Log</span>
                    </button>
                  )
                ) : null}
              </div>
            </div>

            {/* Action Filter Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-[#09090B]">
                {(
                  [
                    ['all', 'All'],
                    ['created', 'Created'],
                    ['updated', 'Updated'],
                    ['requested', 'Requests'],
                    ['deleted', 'Deleted'],
                    ['settings', 'Settings'],
                  ] as Array<[ActivityFilter, string]>
                ).map(([filterKey, label]) => (
                  <button
                    key={filterKey}
                    type="button"
                    onClick={() => setActivityFilter(filterKey)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                      activityFilter === filterKey
                        ? 'bg-red-600 text-white'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <span className="text-xs font-mono-tabular text-zinc-500 dark:text-zinc-400">
                {filteredEntries.length} of {entries.length} recent entries
              </span>
            </div>

            {activityError ? (
              <div className="p-3 rounded-lg border border-red-500/40 bg-red-500/10 text-xs text-red-600 dark:text-red-300 flex items-center justify-between gap-3">
                <span>{activityError}</span>
                <button
                  type="button"
                  onClick={() => void loadActivity()}
                  className="font-semibold underline shrink-0"
                >
                  Retry
                </button>
              </div>
            ) : null}

            {activityLoading && !activityLoadedOnce ? (
              <div className="space-y-2">
                {[1, 2, 3, 4].map((i) => (
                  <div
                    key={i}
                    className="h-14 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] animate-pulse"
                  />
                ))}
              </div>
            ) : filteredEntries.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-300 dark:border-zinc-800 p-8 text-center space-y-1">
                <p className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                  {entries.length === 0
                    ? 'No recorded activity yet'
                    : 'No entries match your filter'}
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {entries.length === 0
                    ? 'Creates, edits, requests, deletions, and default changes you perform will appear here.'
                    : 'Try clearing the search query or switching back to All actions.'}
                </p>
              </div>
            ) : (
              <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#09090B] divide-y divide-zinc-200 dark:divide-zinc-800 max-h-[380px] overflow-y-auto">
                {filteredEntries.map((entry) => {
                  const projExists =
                    Boolean(entry.projectId) && projectMap.has(entry.projectId);
                  const canJumpToProject = teamUnlocked && projExists;
                  const targetMode: AppMode =
                    unlockedProjectIds[entry.projectId]
                      ? 'parts-manager'
                      : 'bom';

                  return (
                    <div
                      key={entry.id}
                      className="px-4 py-3 flex items-start justify-between gap-3 hover:bg-white/70 dark:hover:bg-[#131317]/80 transition-colors"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          <span
                            className={`font-bold ${ACTION_COLOR[entry.action]}`}
                          >
                            {ACTION_LABEL[entry.action]}
                          </span>
                          <span className="text-zinc-400">·</span>
                          <span className="font-semibold text-zinc-900 dark:text-white truncate max-w-[340px]">
                            {entry.targetName}
                          </span>
                          <span className="text-zinc-400">·</span>
                          <span className="text-zinc-500 dark:text-zinc-400">
                            {TARGET_LABEL[entry.targetType]}
                          </span>
                        </div>

                        <div className="text-xs text-zinc-600 dark:text-zinc-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span>{entry.summary}</span>
                          {entry.projectName ? (
                            <>
                              <span className="text-zinc-400">·</span>
                              {canJumpToProject ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onNavigate(targetMode, entry.projectId);
                                    onClose();
                                  }}
                                  className="inline-flex items-center gap-0.5 font-medium text-red-600 dark:text-red-400 hover:underline"
                                >
                                  <span>{entry.projectName}</span>
                                  <ArrowUpRight className="w-3 h-3" />
                                </button>
                              ) : (
                                <span className="text-zinc-500">
                                  {entry.projectName}
                                </span>
                              )}
                            </>
                          ) : null}
                        </div>
                      </div>

                      <div className="text-[11px] font-mono-tabular text-zinc-500 dark:text-zinc-400 whitespace-nowrap shrink-0 pt-0.5">
                        {formatTimestamp(entry.createdAt)}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
};
