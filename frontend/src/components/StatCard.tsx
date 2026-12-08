import {
  ShoppingBag, Truck, PackageCheck, Wallet, Banknote, ArrowDownLeft, ArrowUpRight, ShoppingCart, Building2, Users, User,
  Hammer, Loader, ShieldCheck, CircleCheckBig, PenTool, Paintbrush, Layers, TriangleAlert, Receipt, TrendingUp, CalendarDays,
  Phone, Hash, Tag, Ruler, Activity, ShieldUser, Sparkles, Store, Boxes, type LucideIcon,
} from 'lucide-react';

const TONE = {
  default: { tile: 'from-brand-600 to-brand-800', glow: 'bg-brand-600/15', ring: 'group-hover:ring-brand-600/20' },
  warning: { tile: 'from-amber-400 to-amber-600', glow: 'bg-amber-400/20', ring: 'group-hover:ring-amber-500/25' },
  success: { tile: 'from-emerald-500 to-emerald-700', glow: 'bg-emerald-500/15', ring: 'group-hover:ring-emerald-600/20' },
} as const;

const ICONS = {
  bag: ShoppingBag, truck: Truck, packageCheck: PackageCheck, wallet: Wallet, banknote: Banknote, incoming: ArrowDownLeft,
  outgoing: ArrowUpRight, cart: ShoppingCart, building: Building2, store: Store, users: Users, user: User, hammer: Hammer,
  loader: Loader, shield: ShieldCheck, checkCircle: CircleCheckBig, chisel: PenTool, brush: Paintbrush, layers: Layers,
  alert: TriangleAlert, receipt: Receipt, trending: TrendingUp, calendar: CalendarDays, phone: Phone, hash: Hash, tag: Tag,
  ruler: Ruler, activity: Activity, shieldUser: ShieldUser, sparkle: Sparkles, boxes: Boxes,
} satisfies Record<string, LucideIcon>;

// First rule whose words appear in the label wins (order matters).
const RULES: [RegExp, keyof typeof ICONS][] = [
  [/out of stock|below minimum/, 'alert'],
  [/verification|verified|approved/, 'shield'],
  [/admin/, 'shieldUser'],
  [/pending delivery|expected delivery/, 'truck'],
  [/delivered/, 'packageCheck'],
  [/completed|finish/, 'checkCircle'],
  [/carpenter/, 'hammer'],
  [/carving/, 'chisel'],
  [/polish/, 'brush'],
  [/in progress|jobs/, 'loader'],
  [/received|money in|incoming/, 'incoming'],
  [/paid out|outgoing|money paid/, 'outgoing'],
  [/outstanding|balance|payable/, 'wallet'],
  [/paid|repaid|interest/, 'banknote'],
  [/purchase/, 'cart'],
  [/expense|cost/, 'receipt'],
  [/value|amount|total work|line total|price|^total$/, 'trending'],
  [/\bby$|created|employee|^name$|customer$/, 'user'],
  [/worker|users|supplier/, 'users'],
  [/company/, 'building'],
  [/shop/, 'store'],
  [/available|units|from stock/, 'boxes'],
  [/material|stock|product|raw|from production/, 'layers'],
  [/date|today|week|month|year|\bat$/, 'calendar'],
  [/phone/, 'phone'],
  [/model no|order id|^id$/, 'hash'],
  [/categor/, 'tag'],
  [/size|qty|unit/, 'ruler'],
  [/status|adjusted/, 'activity'],
  [/order/, 'bag'],
];

function iconFor(label: string): LucideIcon {
  const l = label.toLowerCase();
  const hit = RULES.find(([re]) => re.test(l));
  return ICONS[hit ? hit[1] : 'sparkle'];
}

export function StatCard({
  label,
  value,
  sub,
  accent = 'default',
}: {
  label: string;
  value: string;
  sub?: string;
  accent?: 'default' | 'warning' | 'success';
}) {
  const t = TONE[accent];
  const Icon = iconFor(label);
  return (
    <div
      className={`card group overflow-hidden ring-1 ring-transparent transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[0_18px_40px_-14px_rgba(60,20,30,0.28)] ${t.ring}`}
    >
      {/* soft colour glow in the corner */}
      <div className={`pointer-events-none absolute -right-8 -top-10 h-28 w-28 rounded-full blur-2xl transition-transform duration-500 group-hover:scale-125 ${t.glow}`} />
      <div className="relative flex items-start gap-3 px-4 py-4">
        <div
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-[17px] font-semibold text-white shadow-[0_6px_14px_-6px_rgba(0,0,0,0.45)] transition-transform duration-300 group-hover:scale-105 group-hover:-rotate-3 ${t.tile}`}
        >
          <Icon className="h-[19px] w-[19px]" strokeWidth={2} aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[10.5px] font-semibold uppercase tracking-[0.6px] text-ink-muted">{label}</p>
          <p className="mt-1 text-[22px] font-bold leading-tight tracking-tight text-ink tabular-nums">{value}</p>
          {sub && <p className="mt-0.5 text-[10px] text-ink-muted">{sub}</p>}
        </div>
      </div>
    </div>
  );
}
