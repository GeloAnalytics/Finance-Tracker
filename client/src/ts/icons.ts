// One icon set (Lucide) used everywhere. Only the icons listed here are bundled.
import {
  createElement,
  ArrowLeftRight,
  Calculator,
  Check,
  ChartPie,
  CreditCard,
  Download,
  Ellipsis,
  Info,
  LayoutDashboard,
  LogOut,
  MessageCircle,
  Pencil,
  Plus,
  ReceiptText,
  Send,
  SlidersHorizontal,
  Target,
  Trash2,
  TrendingUp,
  Wallet,
  X,
} from 'lucide';

const ICONS = {
  activity: ArrowLeftRight,
  add: Plus,
  advisor: MessageCircle,
  bills: ReceiptText,
  budget: ChartPie,
  calculator: Calculator,
  check: Check,
  close: X,
  debts: CreditCard,
  download: Download,
  edit: Pencil,
  info: Info,
  logout: LogOut,
  more: Ellipsis,
  overview: LayoutDashboard,
  savings: Target,
  send: Send,
  sliders: SlidersHorizontal,
  trash: Trash2,
  trend: TrendingUp,
  wallet: Wallet,
};

export type IconName = keyof typeof ICONS;

export function icon(name: IconName, size = 18): string {
  return createElement(ICONS[name], { width: size, height: size, 'aria-hidden': 'true' }).outerHTML;
}

/** Fills every <span data-icon="name"> in static markup. */
export function hydrateIcons(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-icon]').forEach((el) => {
    el.innerHTML = icon(el.dataset.icon as IconName, Number(el.dataset.size) || 18);
  });
}
