import type { UserRole } from '@dring/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell';
import { Alert } from './components/nodex/alert/component';
import { EmptyState } from './components/nodex/empty-state/component';
import { AnnotateQueuePage } from './features/annotate/AnnotateQueuePage';
import { AnnotateWorkspacePage } from './features/annotate/AnnotateWorkspacePage';
import { LoginPage } from './features/auth/LoginPage';
import { ReviewInspectPage } from './features/review/ReviewInspectPage';
import { ReviewQueuePage } from './features/review/ReviewQueuePage';
import { AuthProvider, useAuth } from './lib/auth-context';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

function ProtectedRoute({
  roles,
  children,
}: {
  roles: UserRole[];
  children: ReactNode;
}) {
  const { user, isLoading, hasRole } = useAuth();
  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper text-muted">
        Loading session...
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (!hasRole(...roles)) {
    return (
      <AppShell>
        <Alert severity="important" title="Role access required">
          Your account does not hold one of the required roles ({roles.join(', ')}) for this workspace.
        </Alert>
      </AppShell>
    );
  }
  return <AppShell>{children}</AppShell>;
}

function DefaultRedirect() {
  const { user, isLoading } = useAuth();
  if (isLoading) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (user.roles.includes('annotator')) return <Navigate to="/annotate" replace />;
  if (user.roles.includes('reviewer')) return <Navigate to="/review" replace />;
  if (user.roles.includes('admin')) return <Navigate to="/admin" replace />;
  return <Navigate to="/benchmark" replace />;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/" element={<DefaultRedirect />} />

            <Route
              path="/annotate"
              element={
                <ProtectedRoute roles={['annotator', 'admin']}>
                  <AnnotateQueuePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/annotate/:ticketId"
              element={
                <ProtectedRoute roles={['annotator', 'admin']}>
                  <AnnotateWorkspacePage />
                </ProtectedRoute>
              }
            />

            <Route
              path="/review"
              element={
                <ProtectedRoute roles={['reviewer', 'admin']}>
                  <ReviewQueuePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/review/:ticketId"
              element={
                <ProtectedRoute roles={['reviewer', 'admin']}>
                  <ReviewInspectPage />
                </ProtectedRoute>
              }
            />

            <Route
              path="/benchmark"
              element={
                <ProtectedRoute roles={['viewer', 'admin']}>
                  <EmptyState
                    title="Model Benchmark Dashboard"
                    hint="Loading in Phase 1C alongside Bradley-Terry/Elo and Mono Editorial charts."
                  />
                </ProtectedRoute>
              }
            />
            <Route
              path="/gallery"
              element={
                <ProtectedRoute roles={['viewer', 'admin']}>
                  <EmptyState
                    title="Artifact Gallery"
                    hint="Loading in Phase 1C with domain/model filters and source download."
                  />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin"
              element={
                <ProtectedRoute roles={['admin']}>
                  <EmptyState
                    title="Admin Console"
                    hint="Loading in Phase 1C with match management, agreement analytics, and users."
                  />
                </ProtectedRoute>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}
