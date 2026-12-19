import React, { useEffect, useRef } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { consumePendingOAuthHash } from './supabase';
import { useHashRoute } from './utils/hashRouter';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { ToastContainer, TopBar } from './components/TopBar';
import { TeamGate } from './components/TeamGate';
import { ModesHub } from './components/ModesHub';
import { ProjectWorkspace } from './components/ProjectWorkspace';
import { MachiningManagerView } from './components/MachiningManagerView';
import { SpendingManagerView } from './components/SpendingManagerView';
import { AdminView } from './components/AdminView';
import { RequestFilesView } from './components/RequestFilesView';

const AppShell: React.FC = () => {
  const {
    user,
    authReady,
    teamUnlocked,
    passwordRecoveryMode,
    userPreferences,
    preferencesLoading,
  } = useApp();
  const { route, navigate } = useHashRoute();
  const appliedLandingRef = useRef(false);

  const isGateOpen =
    !authReady || !user || !user.emailVerified || !teamUnlocked || passwordRecoveryMode;

  useEffect(() => {
    if (isGateOpen) {
      appliedLandingRef.current = false;
      return;
    }
    const pendingHash = consumePendingOAuthHash();
    const rawHash = window.location.hash.replace(/^#\/?/, '').trim();
    if (pendingHash && pendingHash.startsWith('#/') && (!rawHash || rawHash === 'gate')) {
      appliedLandingRef.current = true;
      window.location.hash = pendingHash;
      return;
    }
    if (preferencesLoading || appliedLandingRef.current) return;
    appliedLandingRef.current = true;
    if (!rawHash || rawHash === 'gate') {
      if (userPreferences.defaultLandingMode !== 'modes') {
        navigate(userPreferences.defaultLandingMode);
      }
    }
  }, [
    isGateOpen,
    preferencesLoading,
    userPreferences.defaultLandingMode,
    navigate,
  ]);

  const activeMode = isGateOpen
    ? 'gate'
    : route.mode === 'gate'
    ? userPreferences.defaultLandingMode
    : route.mode;

  return (
    <div className="min-h-screen flex flex-col overflow-x-hidden bg-zinc-50 dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100">
      <TopBar currentMode={activeMode} onNavigate={navigate} />

      <div className="flex-1 min-w-0">
        {isGateOpen ? (
          <TeamGate
            onUnlocked={() => {
              const pendingHash = consumePendingOAuthHash();
              const rawHash = window.location.hash.replace(/^#\/?/, '').trim();
              if (pendingHash && pendingHash.startsWith('#/') && (!rawHash || rawHash === 'gate')) {
                window.location.hash = pendingHash;
                return;
              }
              if (route.mode === 'gate' || !rawHash) {
                navigate(userPreferences.defaultLandingMode);
              }
            }}
          />
        ) : activeMode === 'modes' ? (
          <ModesHub onSelectMode={(m) => navigate(m)} />
        ) : activeMode === 'bom' ? (
          <ProjectWorkspace
            editable={false}
            selectedProjectId={route.projectId}
            onSelectProject={(id) => navigate('bom', id)}
          />
        ) : activeMode === 'parts-manager' ? (
          <ProjectWorkspace
            editable={true}
            selectedProjectId={route.projectId}
            onSelectProject={(id) => navigate('parts-manager', id)}
          />
        ) : activeMode === 'machining' ? (
          <MachiningManagerView
            selectedProjectId={route.projectId}
            onSelectProject={(id) => navigate('machining', id)}
          />
        ) : activeMode === 'spending' ? (
          <SpendingManagerView
            selectedProjectId={route.projectId}
            onSelectProject={(id) => navigate('spending', id)}
          />
        ) : activeMode === 'admin' ? (
          <AdminView />
        ) : activeMode === 'request-files' ? (
          <RequestFilesView
            projectId={route.projectId}
            bundleId={route.bundleId}
            onNavigate={navigate}
          />
        ) : (
          <ModesHub onSelectMode={(m) => navigate(m)} />
        )}
      </div>

      <ToastContainer />
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <AppShell />
      </AppProvider>
    </ErrorBoundary>
  );
}
