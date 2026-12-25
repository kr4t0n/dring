import type { UserRole } from '@dring/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell';
import { Alert } from './components/nodex/alert/component';
import { AdminPage } from './features/admin/AdminPage';
import { AnnotateQueuePage } from './features/annotate/AnnotateQueuePage';
import { AnnotateWorkspacePage } from './features/annotate/AnnotateWorkspacePage';
import { LoginPage } from './features/auth/LoginPage';
import { RegisterPage } from './features/auth/RegisterPage';
import { BenchmarkPage } from './features/benchmark/BenchmarkPage';
import { GalleryPage } from './features/gallery/GalleryPage';
import { GalleryPromptPage } from './features/gallery/GalleryPromptPage';
import { ManagerDashboardPage } from './features/manager/ManagerDashboardPage';
import { ReviewInspectPage } from './features/review/ReviewInspectPage';
import { ReviewQueuePage } from './features/review/ReviewQueuePage';
import { AuthProvider, useAuth } from './lib/auth-context';
import { I18nProvider, useI18n } from './lib/i18n';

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
  const { t, tRole } = useI18n();
  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper text-muted">
        {t('app.loadingSession')}
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (!hasRole(...roles)) {
    return (
      <AppShell>
        <Alert severity="important" title={t('app.roleAccessRequiredTitle')}>
          {t('app.roleAccessRequiredBody', {
            roles: roles.map((r) => tRole(r)).join(', '),
          })}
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
  if (user.roles.includes('manager')) return <Navigate to="/manager" replace />;
  if (user.roles.includes('admin')) return <Navigate to="/admin" replace />;
  return <Navigate to="/benchmark" replace />;
}

export function App() {
  return (
    <I18nProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterPage />} />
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
                  <ProtectedRoute roles={['reviewer', 'manager', 'admin']}>
                    <ReviewInspectPage />
                  </ProtectedRoute>
                }
              />

              <Route
                path="/manager"
                element={
                  <ProtectedRoute roles={['manager', 'admin']}>
                    <ManagerDashboardPage />
                  </ProtectedRoute>
                }
              />

              <Route
                path="/benchmark"
                element={
                  <ProtectedRoute roles={['viewer', 'admin']}>
                    <BenchmarkPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/gallery"
                element={
                  <ProtectedRoute roles={['viewer', 'admin']}>
                    <GalleryPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/gallery/prompts/:promptId"
                element={
                  <ProtectedRoute roles={['viewer', 'admin']}>
                    <GalleryPromptPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin"
                element={
                  <ProtectedRoute roles={['admin']}>
                    <AdminPage />
                  </ProtectedRoute>
                }
              />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </AuthProvider>
      </QueryClientProvider>
    </I18nProvider>
  );
}
