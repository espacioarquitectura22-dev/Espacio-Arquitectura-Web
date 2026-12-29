import { useState } from 'react';
import { ThemeProvider } from '@/src/context/ThemeContext';
import { ToastProvider } from '@/src/context/ToastContext';
import { AuthProvider, useAuth } from '@/src/context/AuthContext';
import { LoginScreen } from '@/src/components/auth/LoginScreen';
import { AppShell } from '@/src/components/layout/AppShell';
import { DashboardModule } from '@/src/modules/DashboardModule';
import { ConfigRolesModule } from '@/src/modules/ConfigRolesModule';
import { ProjectsModule } from '@/src/modules/ProjectsModule';
import { RequisitionsModule } from '@/src/modules/RequisitionsModule';
import { PurchasesModule } from '@/src/modules/PurchasesModule';
import { PayablesModule } from '@/src/modules/PayablesModule';
import { PersonnelModule } from '@/src/modules/PersonnelModule';
import { InventoryModule } from '@/src/modules/InventoryModule';
import { ProgressModule } from '@/src/modules/ProgressModule';
import { TasksNoticesModule } from '@/src/modules/TasksNoticesModule';
import { DirectoryModule } from '@/src/modules/DirectoryModule';
import { DocumentsModule } from '@/src/modules/DocumentsModule';
import { AuditModule } from '@/src/modules/AuditModule';
import { ReportsModule } from '@/src/modules/ReportsModule';
import { DropboxModule } from '@/src/modules/DropboxModule';
import type { NavSectionId } from '@/src/types/ea';

function AdminWorkspace() {
  const { status } = useAuth();
  const [section, setSection] = useState<NavSectionId>('dashboard');

  if (status !== 'authorized') {
    return <LoginScreen />;
  }

  return (
    <AppShell active={section} onNavigate={setSection}>
      {section === 'dashboard' && <DashboardModule onNavigate={setSection} />}
      {section === 'config' && <ConfigRolesModule />}
      {section === 'projects' && <ProjectsModule />}
      {section === 'requisitions' && <RequisitionsModule />}
      {section === 'purchases' && <PurchasesModule />}
      {section === 'payables' && <PayablesModule />}
      {section === 'personnel' && <PersonnelModule />}
      {section === 'inventory' && <InventoryModule />}
      {section === 'progress' && <ProgressModule />}
      {section === 'tasks' && <TasksNoticesModule />}
      {section === 'directory' && <DirectoryModule />}
      {section === 'documents' && <DocumentsModule />}
      {section === 'audit' && <AuditModule />}
      {section === 'reports' && <ReportsModule />}
      {section === 'dropbox' && <DropboxModule />}
    </AppShell>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <AdminWorkspace />
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
