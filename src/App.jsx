import React, { useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { DashboardProvider, useDashboard } from './context/DashboardContext';
import { LoginPage } from './components/LoginPage';
import { ExecutiveDashboard } from './components/ExecutiveDashboard';
import { ConversationsCrm } from './components/ConversationsCrm';
import { MediaVault } from './components/MediaVault';
import { RulesConfig } from './components/RulesConfig';
import { StaffRegistry } from './components/StaffRegistry';
import { ChangePasswordDialog } from './components/ChangePasswordDialog';
import { AutomationStudio } from './components/AutomationStudio';
import { LiveSimulatorModal } from './components/LiveSimulatorModal';
import { ToastContainer } from './components/ToastContainer';
import {
  LayoutDashboard,
  MessageSquare,
  FolderArchive,
  BarChart3,
  Zap,
  Settings,
  FlaskConical,
  LogOut,
  KeyRound,
  ShieldCheck,
  Users,
  BriefcaseBusiness,
  PanelLeftClose,
  PanelLeftOpen
} from 'lucide-react';

const AnalyticsStudio = React.lazy(() => import('./components/AnalyticsStudio'));

const navigation = [
  { id: 'cockpit', icon: LayoutDashboard, label: 'Overview' },
  { id: 'crm', icon: MessageSquare, label: 'Conversations' },
  { id: 'vault', icon: FolderArchive, label: 'Files & Attachments' },
  { id: 'analytics', icon: BarChart3, label: 'Reports' },
  { id: 'automation', icon: Zap, label: 'Automation Engine', title: 'Automation Engine & Diagnostics' },
  { id: 'staff', icon: Users, label: 'Staff Registry' },
  { id: 'config', icon: Settings, label: 'System Settings' }
];

/* ═══════════════════════════════════════════════════════════════════
   SIDEBAR NAVIGATION
   DMH Hospital-branded sidebar with role-based tab visibility
   ═══════════════════════════════════════════════════════════════════ */
function canOpen(tab, hasPermission) {
  return hasPermission(tab === 'staff' ? 'manage_staff' : tab);
}

function Sidebar({ collapsed, onToggle, onNavigate, onOpenSimulator }) {
  const { currentUser, logout, hasPermission } = useAuth();
  const { activeTab, overdueCount, pendingCount, isLocalPreview } = useDashboard();
  const [showChangePassword, setShowChangePassword] = useState(false);

  const badges = { cockpit: overdueCount, crm: pendingCount };
  const toggleLabel = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  const ToggleIcon = collapsed ? PanelLeftOpen : PanelLeftClose;

  return (
    <aside className="sidebar" id="main-sidebar">
      {/* Brand Header */}
      <div className="sidebar-brand">
        <img src="/logo-dmh.png" alt="DMH" />
        <div className="sidebar-brand-text">
          <h2>Deenanath Mangeshkar</h2>
          <p>Command Center</p>
        </div>
      </div>

      {/* Navigation */}
      <nav className="sidebar-nav">
        <div className="sidebar-nav-header">
          <div className="sidebar-section-label">Navigation</div>
          <button
            type="button"
            className="sidebar-toggle"
            onClick={onToggle}
            aria-controls="main-sidebar"
            aria-expanded={!collapsed}
            aria-label={toggleLabel}
            title={toggleLabel}
          >
            <ToggleIcon size={18} aria-hidden="true" />
          </button>
        </div>
        {navigation.filter(({ id }) => canOpen(id, hasPermission)).map(({ id, icon: Icon, label }) => (
            <button
              key={id}
              className={`sidebar-item ${activeTab === id ? 'active' : ''}`}
              onClick={() => onNavigate(id)}
              aria-label={badges[id] > 0 ? `${label} (${badges[id]})` : label}
              title={collapsed ? label : undefined}
            >
              <span className="icon"><Icon size={18} /></span>
              <span className="sidebar-item-label">{label}</span>
              {badges[id] > 0 && <span className="badge">{badges[id]}</span>}
            </button>
        ))}

        {isLocalPreview && hasPermission('simulator') && (
          <>
            <div className="sidebar-section-label">Tools</div>
            <button className="sidebar-item" onClick={onOpenSimulator} aria-label="Tele-Triage Sim" title={collapsed ? 'Tele-Triage Sim' : undefined}>
              <span className="icon"><FlaskConical size={18} /></span>
              <span className="sidebar-item-label">Tele-Triage Sim</span>
            </button>
          </>
        )}
      </nav>

      {/* User Profile */}
      <div className="sidebar-user">
        <div className="sidebar-user-avatar">
          {currentUser?.initials || '??'}
        </div>
        <div className="sidebar-user-info">
          <div className="name">{currentUser?.name}</div>
          <div className="role">{currentUser?.roleLabel}</div>
        </div>
        <button type="button" className="sidebar-logout-btn sidebar-password-btn" aria-label="Change Password"
          title="Change Password" onClick={() => setShowChangePassword(true)}>
          <KeyRound size={16} aria-hidden="true" />
        </button>
        <button className="sidebar-logout-btn" onClick={logout} title="Sign Out">
          <LogOut size={16} />
        </button>
      </div>
      {showChangePassword && <ChangePasswordDialog onClose={() => setShowChangePassword(false)} />}
    </aside>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   TOP HEADER BAR
   Emergency strip, search, and system status
   ═══════════════════════════════════════════════════════════════════ */
function TopHeader() {
  const { activeTab } = useDashboard();
  const { currentUser } = useAuth();
  const RoleIcon = currentUser?.role === 'admin' ? ShieldCheck : BriefcaseBusiness;
  const page = navigation.find(({ id }) => id === activeTab);

  const now = new Date();
  const greeting = now.getHours() < 12 ? 'Good Morning' : now.getHours() < 17 ? 'Good Afternoon' : 'Good Evening';

  return (
    <header className="top-header">
      <div className="header-left">
        <div>
          <div className="header-title">
            {page?.title || page?.label || 'Dashboard'}
            <span>— {greeting}, {currentUser?.name?.split(' ')[0]}</span>
          </div>
        </div>
      </div>
      <div className="header-right">
        <div className="header-role">
          <RoleIcon size={14} aria-hidden="true" />
          <span>{currentUser?.roleLabel}</span>
          {currentUser?.department && <span className="header-department">{currentUser.department}</span>}
        </div>
      </div>
    </header>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   MAIN DASHBOARD CONTENT
   Authenticated view with sidebar + content routing
   ═══════════════════════════════════════════════════════════════════ */
const compactSidebarQuery = '(max-width: 768px)';

function DashboardContent() {
  const { activeTab, setActiveTab, isLocalPreview } = useDashboard();
  const { hasPermission } = useAuth();
  const [isSimulatorOpen, setIsSimulatorOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => window.matchMedia(compactSidebarQuery).matches);

  React.useEffect(() => {
    const compactViewport = window.matchMedia(compactSidebarQuery);
    const updateSidebar = event => setSidebarCollapsed(event.matches);
    compactViewport.addEventListener('change', updateSidebar);
    return () => compactViewport.removeEventListener('change', updateSidebar);
  }, []);

  React.useEffect(() => {
    if (!canOpen(activeTab, hasPermission)) {
      const firstAllowed = navigation.find(({ id }) => canOpen(id, hasPermission));
      if (firstAllowed) setActiveTab(firstAllowed.id);
    }
  }, [activeTab, hasPermission, setActiveTab]);

  function closeSidebarOnMobile() {
    if (window.matchMedia(compactSidebarQuery).matches) setSidebarCollapsed(true);
  }

  return (
    <div className={`app-layout${sidebarCollapsed ? ' sidebar-is-collapsed' : ''}`}>
      {/* Sidebar */}
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggle={() => setSidebarCollapsed(collapsed => !collapsed)}
        onNavigate={id => {
          setActiveTab(id);
          closeSidebarOnMobile();
        }}
        onOpenSimulator={() => {
          setIsSimulatorOpen(true);
          closeSidebarOnMobile();
        }}
      />

      {/* Main Content Area */}
      <div className="main-area">
        <TopHeader />

        <div className="content-shell">
          {activeTab === 'cockpit' && hasPermission('cockpit') && (
            <ExecutiveDashboard />
          )}
          {activeTab === 'crm' && hasPermission('crm') && <ConversationsCrm />}
          {activeTab === 'vault' && hasPermission('vault') && <MediaVault />}
          {activeTab === 'analytics' && hasPermission('analytics') && (
            <React.Suspense fallback={<p role="status">Loading Reports…</p>}>
              <AnalyticsStudio />
            </React.Suspense>
          )}
          {activeTab === 'automation' && hasPermission('automation') && <AutomationStudio />}
          {activeTab === 'config' && hasPermission('config') && <RulesConfig />}
          {activeTab === 'staff' && canOpen('staff', hasPermission) && <StaffRegistry />}
        </div>

        {/* Footer */}
        <footer className="app-footer">
          <div>
            © 2026 <strong>Deenanath Mangeshkar Hospital & Research Center</strong> • Pune, India
          </div>

        </footer>
      </div>

      {/* Simulator Modal */}
      {isLocalPreview && hasPermission('simulator') && (
        <LiveSimulatorModal isOpen={isSimulatorOpen} onClose={() => setIsSimulatorOpen(false)} />
      )}

      {/* Toast Notification Stack */}
      <ToastContainer />
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   APP ROOT
   Auth gate: shows Login or Dashboard based on authentication
   ═══════════════════════════════════════════════════════════════════ */
function AppRouter() {
  const { isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'var(--bg-app)',
        flexDirection: 'column',
        gap: '1rem'
      }}>
        <img src="/logo-dmh.png" alt="DMH" style={{ width: 64, height: 64, opacity: 0.7 }} />
        <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Loading DMH Command Center...</div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <LoginPage />;
  }

  return (
    <DashboardProvider>
      <DashboardContent />
    </DashboardProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppRouter />
    </AuthProvider>
  );
}
