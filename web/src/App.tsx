import { Component, ReactNode } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { useMe } from './lib/hooks';
import { Shell } from './components/Layout';
import { ErrorBox, Spinner } from './components/ui';
import { Forgot, Invite, Login, Reset, Signup } from './pages/Auth';
import { Dashboard } from './pages/Dashboard';
import { Team } from './pages/Team';
import { Settings } from './pages/Settings';
import { Overview, ProjectLayout, TeamSharing } from './pages/Project';
import { DocumentList, DocumentPage } from './pages/Documents';
import { LocationDetail, LocationList } from './pages/Locations';
import { Schedule } from './pages/Schedule';
import { CallSheetEditor, CallSheetList } from './pages/CallSheets';
import { PublicCallSheet } from './pages/PublicCallSheet';
import { ShotList } from './pages/ShotList';
import { Storyboard } from './pages/Storyboard';
import { BeatSheet } from './pages/BeatSheet';
import { CastCrewPage } from './pages/CastCrew';

function Protected() {
  const { data, isLoading, error } = useMe();
  const location = useLocation();
  if (isLoading) return <Spinner />;
  if (error && (error as { status?: number }).status !== 401) return <ErrorBox error={error} />;
  if (!data) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />;
  return <Outlet />;
}

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="p-8 text-center">
        <p className="mb-3">Something went wrong on this page.</p>
        <button className="btn-primary" onClick={() => location.reload()}>Reload</button>
      </div>
    );
  }
}

export function App() {
  const location = useLocation();
  return (
    <Boundary key={location.pathname}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/forgot-password" element={<Forgot />} />
        <Route path="/reset-password/:token" element={<Reset />} />
        <Route path="/invite/:token" element={<Invite />} />
        <Route path="/cs/:token" element={<PublicCallSheet />} />
        <Route element={<Protected />}>
          <Route element={<Shell />}>
            <Route index element={<Dashboard />} />
            <Route path="team" element={<Team />} />
            <Route path="settings" element={<Settings />} />
          </Route>
          <Route path="projects/:projectId" element={<ProjectLayout />}>
            <Route index element={<Overview />} />
            <Route path="story" element={<DocumentList />} />
            <Route path="screenplay" element={<DocumentList screenplay />} />
            <Route path="documents/:documentId" element={<DocumentPage />} />
            <Route path="locations" element={<LocationList />} />
            <Route path="locations/:locationId" element={<LocationDetail />} />
            <Route path="schedule" element={<Schedule />} />
            <Route path="call-sheets" element={<CallSheetList />} />
            <Route path="call-sheets/:sheetId" element={<CallSheetEditor />} />
            <Route path="shots" element={<ShotList />} />
            <Route path="storyboard" element={<Storyboard />} />
            <Route path="beats" element={<BeatSheet />} />
            <Route path="cast-crew" element={<CastCrewPage />} />
            <Route path="team" element={<TeamSharing />} />
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Boundary>
  );
}
