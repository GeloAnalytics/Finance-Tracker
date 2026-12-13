// One icon set (Lucide) used everywhere. Only the icons listed here are bundled.
import {
  createElement,
  ArrowLeftRight,
  BookOpen,
  CalendarClock,
  CalendarDays,
  Calculator,
  Check,
  ChartPie,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Download,
  Ellipsis,
  File,
  Info,
  LayoutDashboard,
  ListChecks,
  LogOut,
  MessageCircle,
  Paperclip,
  Pencil,
  Pin,
  Plus,
  ReceiptText,
  Send,
  ShoppingCart,
  SlidersHorizontal,
  Star,
  StickyNote,
  Tags,
  Target,
  Trash2,
  TrendingUp,
  UserRound,
  Wallet,
  X,
} from 'lucide';

const ICONS = {
  account: UserRound,
  activity: ArrowLeftRight,
  add: Plus,
  advisor: MessageCircle,
  attach: Paperclip,
  bills: ReceiptText,
  budget: ChartPie,
  calculator: Calculator,
  check: Check,
  close: X,
  cookbook: BookOpen,
  debts: CreditCard,
  download: Download,
  edit: Pencil,
  file: File,
  groceries: ShoppingCart,
  info: Info,
  logout: LogOut,
  meals: CalendarDays,
  more: Ellipsis,
  next: ChevronRight,
  notes: StickyNote,
  overview: LayoutDashboard,
  pin: Pin,
  planner: CalendarClock,
  previous: ChevronLeft,
  savings: Target,
  send: Send,
  sliders: SlidersHorizontal,
  star: Star,
  tags: Tags,
  tasks: ListChecks,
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
