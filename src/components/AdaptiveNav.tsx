import React from 'react';
import {
  Map as MapIcon,
  Users,
  Radio,
  Settings,
  ClipboardList,
  UserPlus,
  ShieldCheck,
  LogOut,
} from 'lucide-react';
import {ActiveTab} from '../types/evacuation';

interface AdaptiveNavProps {
  activeTab: ActiveTab;
  isOwner: boolean;
  userEmail: string;
  absentCount: number;
  uniqueLogCount: number;
  pendingApprovalCount: number;
  intercomLiveActive?: boolean;
  onSelectTab: (tab: ActiveTab) => void;
  onOpenUniqueLog: () => void;
  onOpenFieldCheckin: () => void;
  onLogout: () => void;
}

export const AdaptiveNav: React.FC<AdaptiveNavProps> = ({
  activeTab,
  isOwner,
  userEmail,
  absentCount,
  uniqueLogCount,
  pendingApprovalCount,
  intercomLiveActive = false,
  onSelectTab,
  onOpenUniqueLog,
  onOpenFieldCheckin,
  onLogout,
}) => {
  const navItems: Array<{
    id: ActiveTab;
    label: string;
    sublabel: string;
    icon: React.ComponentType<{className?: string}>;
    badge?: number;
    badgeColor?: string;
    hasLiveDot?: boolean;
  }> = [
    {
      id: 'peta',
      label: 'Peta',
      sublabel: 'Dashboard & Titik Kumpul',
      icon: MapIcon,
    },
    {
      id: 'karyawan',
      label: 'Karyawan',
      sublabel: 'Master & Status Hadir',
      icon: Users,
      badge: absentCount > 0 ? absentCount : undefined,
      badgeColor: 'text-red-700',
    },
    {
      id: 'interkom',
      label: 'Interkom',
      sublabel: 'Handy Talky Suara',
      icon: Radio,
      hasLiveDot: intercomLiveActive,
    },
    ...(isOwner
      ? [
          {
            id: 'approval' as ActiveTab,
            label: 'Approval',
            sublabel: 'Akses & Unggah File',
            icon: ShieldCheck,
            badge: pendingApprovalCount > 0 ? pendingApprovalCount : undefined,
            badgeColor: 'text-amber-700',
          },
          {
            id: 'pengaturan' as ActiveTab,
            label: 'Pengaturan',
            sublabel: 'Sheets, GPS & Reset',
            icon: Settings,
          },
        ]
      : []),
  ];

  // Mobile Android-style bottom navigation items (Peta, Karyawan, Interkom for all; + Approval & Pengaturan for Owner)
  const mobileFooterItems: Array<{
    key: string;
    label: string;
    icon: React.ComponentType<{className?: string}>;
    isActive: boolean;
    badge?: number;
    badgeTone?: 'red' | 'amber' | 'slate';
    hasLiveDot?: boolean;
    onClick: () => void;
  }> = [
    {
      key: 'peta',
      label: 'Peta',
      icon: MapIcon,
      isActive: activeTab === 'peta',
      onClick: () => onSelectTab('peta'),
    },
    {
      key: 'karyawan',
      label: 'Karyawan',
      icon: Users,
      isActive: activeTab === 'karyawan',
      badge: absentCount > 0 ? absentCount : undefined,
      badgeTone: 'red',
      onClick: () => onSelectTab('karyawan'),
    },
    {
      key: 'interkom',
      label: 'Interkom',
      icon: Radio,
      isActive: activeTab === 'interkom',
      hasLiveDot: intercomLiveActive,
      onClick: () => onSelectTab('interkom'),
    },
    ...(isOwner
      ? [
          {
            key: 'approval',
            label: 'Approval',
            icon: ShieldCheck,
            isActive: activeTab === 'approval',
            badge: pendingApprovalCount > 0 ? pendingApprovalCount : undefined,
            badgeTone: 'amber' as const,
            onClick: () => onSelectTab('approval'),
          },
          {
            key: 'pengaturan',
            label: 'Pengaturan',
            icon: Settings,
            isActive: activeTab === 'pengaturan',
            onClick: () => onSelectTab('pengaturan'),
          },
        ]
      : []),
  ];

  return (
    <>
      {/* Desktop / Computer Fixed Sidebar Navigation (permanently fixed, never scrolls with page) */}
      <aside className="hidden md:flex md:flex-col md:fixed md:inset-y-0 md:left-0 md:w-64 md:z-40 bg-white border-r border-slate-200 shadow-xs">
        <div className="h-14 px-5 flex items-center gap-3 bg-gradient-to-r from-[#0B1F4D] via-[#1E3A8A] to-[#60A5FA] border-b border-blue-900/40 shrink-0">
          <img
            src="/icon.svg"
            alt="Data Evakuasi"
            className="w-8 h-8 rounded-lg border border-white/30 bg-white shrink-0"
          />
          <div className="min-w-0">
            <div className="font-display font-extrabold text-base text-white leading-none truncate">
              Data Evakuasi
            </div>
            <div className="text-[11px] text-blue-100 mt-0.5 truncate">
              Pusat Komando Lapangan
            </div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Navigasi Utama">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 min-h-[44px] rounded-lg text-left transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="relative shrink-0">
                    <Icon
                      className={`w-5 h-5 ${isActive ? 'text-white' : 'text-slate-500'}`}
                    />
                    {item.hasLiveDot && (
                      <span
                        className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white animate-pulse"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold leading-tight truncate">{item.label}</div>
                    <div
                      className={`text-[11px] truncate ${
                        isActive ? 'text-slate-300' : 'text-slate-500'
                      }`}
                    >
                      {item.sublabel}
                    </div>
                  </div>
                </div>
                {item.badge !== undefined && (
                  <span
                    className={`font-mono text-xs font-bold tabular-nums shrink-0 ${
                      isActive ? 'text-white' : item.badgeColor
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}

          <div className="pt-4 mt-4 border-t border-slate-200 space-y-1.5">
            <button
              type="button"
              onClick={onOpenUniqueLog}
              className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 min-h-[44px] rounded-lg text-left text-slate-700 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <ClipboardList className="w-5 h-5 shrink-0 text-slate-500" />
                <span className="text-sm font-semibold truncate">Log Data Unik</span>
              </div>
              <span className="font-mono text-xs font-semibold tabular-nums text-slate-500">
                {uniqueLogCount}
              </span>
            </button>
          </div>
        </nav>

        <div className="p-3 bg-gradient-to-r from-[#0B1F4D] via-[#1E3A8A] to-[#60A5FA] border-t border-blue-900/40 space-y-2.5 shrink-0">
          <button
            type="button"
            onClick={onOpenFieldCheckin}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 min-h-[46px] bg-red-600 hover:bg-red-700 text-white text-sm font-bold rounded-xl transition-colors cursor-pointer shadow-xs"
          >
            <UserPlus className="w-4 h-4 shrink-0" />
            Check-in Lapangan
          </button>

          <div className="pt-2 border-t border-white/20 flex items-center justify-between gap-2 px-1">
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-white truncate">{userEmail}</div>
              <div className="text-[10px] font-semibold text-blue-100">
                {isOwner ? 'Owner Program' : 'Pengguna Disetujui'}
              </div>
            </div>
            <button
              type="button"
              onClick={onLogout}
              title="Keluar akun"
              className="p-2 min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg border border-white/50 bg-white/90 text-slate-900 hover:bg-white cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Fixed Android-Style Bottom Navigation Bar (all menu choices pinned at footer) */}
      <nav
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-gradient-to-b from-[#0B1F4D] via-[#1E40AF] to-[#60A5FA] border-t border-blue-900/50 pb-safe shadow-[0_-4px_16px_rgba(11,31,77,0.22)]"
        aria-label="Navigasi Bawah Android"
      >
        <div
          className={`grid min-h-[64px] px-1 py-1 ${
            mobileFooterItems.length === 5 ? 'grid-cols-5' : 'grid-cols-3'
          }`}
        >
          {mobileFooterItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                type="button"
                onClick={item.onClick}
                aria-current={item.isActive ? 'page' : undefined}
                className={`flex flex-col items-center justify-center gap-1 min-h-[52px] rounded-xl transition-colors cursor-pointer ${
                  item.isActive
                    ? 'text-white font-extrabold'
                    : 'text-blue-100/90 font-medium hover:text-white'
                }`}
              >
                <div
                  className={`relative flex items-center justify-center px-3 py-1 rounded-full transition-colors ${
                    item.isActive ? 'bg-white/25' : ''
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  {item.hasLiveDot && (
                    <span
                      className="absolute top-0.5 right-1.5 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-[#0B1F4D] animate-pulse"
                      aria-hidden="true"
                    />
                  )}
                  {item.badge !== undefined && (
                    <span
                      className={`absolute -top-1 -right-1 font-mono text-[9px] leading-none font-bold px-1 py-0.5 rounded-full bg-white shadow-2xs ${
                        item.badgeTone === 'amber'
                          ? 'text-amber-800'
                          : item.badgeTone === 'slate'
                            ? 'text-slate-900'
                            : 'text-red-700'
                      }`}
                    >
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  )}
                </div>
                <span className="text-[10px] leading-tight whitespace-nowrap truncate max-w-full px-0.5">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
};
