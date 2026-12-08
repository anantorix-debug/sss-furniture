'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard, Hammer, Boxes, IndianRupee, Store, Package, ShoppingCart, Factory, Gauge, CreditCard, Receipt, Landmark,
  BarChart3, Users, ScrollText, Settings, LogOut, type LucideIcon,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import type { Role } from '@/types';

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  minRole?: Role | Role[];
  // When true, membership is checked literally against the roles list -
  // Super Admin's usual "bypasses every check" behavior does not apply.
  // Used for employee-only items like My Work, which are meaningless for
  // Super Admin/Admin (no linked worker profile to show jobs for).
  exact?: boolean;
  // Extra path prefixes that should also highlight this item - used for
  // "Purchasing" which links to /suppliers but should stay active while
  // on /purchase-orders too (the two are still separate route trees, just
  // presented as one module via PurchasingTabs).
  alsoActiveOn?: string[];
}

const NAV_ITEMS: NavItem[] = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, minRole: 'ADMIN' },
  { href: '/my-work', label: 'My Work', icon: Hammer, minRole: ['CARPENTER', 'CARVER', 'POLISHER'], exact: true },
  { href: '/material-usage', label: 'Material Usage', icon: Boxes, minRole: ['CARPENTER', 'CARVER', 'POLISHER'], exact: true },
  { href: '/customer-orders', label: 'Customer Orders', icon: IndianRupee, minRole: 'ADMIN' },
  { href: '/party-orders', label: 'Party Orders', icon: Store, minRole: 'ADMIN' },
  { href: '/inventory', label: 'Inventory', icon: Package },
  { href: '/suppliers', label: 'Purchasing', icon: ShoppingCart, minRole: 'ADMIN', alsoActiveOn: ['/purchase-orders'] },
  { href: '/carpenters', label: 'Production', icon: Factory, minRole: 'ADMIN' },
  { href: '/production-control', label: 'Production Control', icon: Gauge, minRole: 'ADMIN' },
  { href: '/payments', label: 'Payments', icon: CreditCard, minRole: 'SUPERADMIN' },
  { href: '/expenses', label: 'Expenses', icon: Receipt, minRole: 'SUPERADMIN' },
  { href: '/investors', label: 'Investors', icon: Landmark, minRole: 'SUPERADMIN' },
  { href: '/reports', label: 'Reports', icon: BarChart3, minRole: 'SUPERADMIN' },
  { href: '/users', label: 'Users & Roles', icon: Users, minRole: 'SUPERADMIN' },
  { href: '/audit-log', label: 'Audit Log', icon: ScrollText, minRole: 'SUPERADMIN' },
  { href: '/settings/whatsapp', label: 'Settings', icon: Settings, minRole: 'SUPERADMIN' },
];

const ROLE_LABEL: Record<Role, string> = {
  SUPERADMIN: 'Super Admin',
  ADMIN: 'Admin',
  CARPENTER: 'Carpenter Team',
  CARVER: 'Carving Team',
  POLISHER: 'Polish Team',
};

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { user, hasRole, logout } = useAuth();
  const pathname = usePathname();

  if (!user) return null;

  return (
    <aside className="relative w-[240px] shrink-0 flex flex-col h-full overflow-hidden text-white bg-gradient-to-b from-[#5c0117] via-[#4a0113] to-[#2a000b] shadow-[8px_0_30px_-12px_rgba(40,0,10,0.45)]">
      {/* soft light glows for a glassy, premium feel */}
      <div className="pointer-events-none absolute -top-24 -left-16 h-64 w-64 rounded-full bg-[#ff453a]/20 blur-3xl" />
      <div className="pointer-events-none absolute bottom-10 -right-20 h-56 w-56 rounded-full bg-brand-400/15 blur-3xl" />
      <div className="pointer-events-none absolute inset-y-0 right-0 w-px bg-white/10" />
      <div className="relative flex items-center gap-[11px] px-4 py-[16px]">
        <div className="min-w-0 flex-1">
          <Image src="/brand/sss-furniture-white.png" alt="SSS Furniture" width={600} height={195} className="h-10 w-auto" priority />
        </div>
        <button onClick={onNavigate} className="md:hidden text-white/60 hover:text-white text-lg leading-none px-1" aria-label="Close menu">
          &times;
        </button>
      </div>
      <div className="relative h-px bg-gradient-to-r from-transparent via-white/15 to-transparent mx-4" />

      <nav className="sidebar-scroll relative flex-1 min-h-0 px-2.5 py-3.5 space-y-0.5 overflow-y-auto overscroll-contain">
        <p className="text-[9px] font-semibold text-white/35 tracking-[1.4px] px-2 pb-1">MENU</p>
        {NAV_ITEMS.filter((item) => {
          if (!item.minRole) return true;
          const roles = Array.isArray(item.minRole) ? item.minRole : [item.minRole];
          return item.exact ? roles.includes(user.role) : hasRole(...roles);
        }).map((item) => {
          const active =
            pathname === item.href ||
            pathname?.startsWith(item.href + '/') ||
            item.alsoActiveOn?.some((p) => pathname === p || pathname?.startsWith(p + '/'));
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              className={`group flex items-center gap-2.5 h-[38px] rounded-xl px-2 transition-all duration-200 ${
                active
                  ? 'bg-white/[0.14] backdrop-blur-md ring-1 ring-white/20 shadow-[0_1px_0_rgba(255,255,255,0.15)_inset,0_8px_20px_-10px_rgba(0,0,0,0.6)] animate-nav-pill'
                  : 'hover:bg-white/[0.07] hover:translate-x-0.5'
              }`}
            >
              <span
                className={`flex items-center justify-center h-[26px] w-[26px] rounded-lg text-[15px] leading-none shrink-0 transition-transform duration-200 group-hover:scale-110 ${
                  active ? 'bg-gradient-to-br from-[#ff6b5f] to-[#e3261c] text-white shadow-[0_4px_10px_-3px_rgba(227,38,28,0.7)]' : 'bg-white/[0.06] text-white/75 group-hover:text-white'
                }`}
              >
                <item.icon className="h-[15px] w-[15px]" strokeWidth={2.2} aria-hidden="true" />
              </span>
              <span className={`flex-1 text-[12.5px] truncate ${active ? 'text-white font-semibold' : 'text-white/75 group-hover:text-white'}`}>
                {item.label}
              </span>
            </Link>
          );
        })}
      </nav>

      <div className="relative px-3 pt-3.5 pb-4 space-y-2.5">
        <div className="h-px bg-gradient-to-r from-transparent via-white/15 to-transparent" />
        <div className="flex items-center gap-2.5 bg-white/[0.07] border border-white/10 rounded-2xl p-2.5">
          <div className="h-8 w-8 rounded-full bg-gradient-to-br from-brand-400 to-[#a4733a] flex items-center justify-center text-white text-xs font-medium shrink-0">
            {user.name
              .split(' ')
              .map((p) => p[0])
              .slice(0, 2)
              .join('')
              .toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-white truncate">{user.name}</p>
            <p className="text-brand-400 text-[9.5px] truncate">{ROLE_LABEL[user.role]}</p>
          </div>
          <button onClick={() => logout()} className="text-white/60 hover:text-white text-xs" title="Sign out">
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </aside>
  );
}
