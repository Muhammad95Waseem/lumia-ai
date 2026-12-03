import type { LucideIcon } from "lucide-react";
import {
  Bell,
  BookOpen,
  Calendar,
  Check,
  ChartColumn,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Code,
  Copy,
  Flame,
  Info,
  LayoutDashboard,
  ListChecks,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  Sparkles,
  Square,
  Sun,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";

export type IconProps = { size?: number; className?: string; title?: string };

/** Lucide, one icon per import so unused icons are not shipped. Stroke 1.75, 20 px by default.
 * Decorative unless a title is given; a titled icon is exposed as an image with that name. */
function make(Icon: LucideIcon, name: string) {
  function Wrapped({ size = 20, className, title }: IconProps) {
    return (
      <Icon
        size={size}
        strokeWidth={1.75}
        absoluteStrokeWidth
        {...(className ? { className } : {})}
        {...(title ? { role: "img", "aria-label": title } : { "aria-hidden": true })}
      />
    );
  }
  Wrapped.displayName = name;
  return Wrapped;
}

export const IconSend = make(Send, "IconSend");
export const IconStop = make(Square, "IconStop");
export const IconPlus = make(Plus, "IconPlus");
export const IconTrash = make(Trash2, "IconTrash");
export const IconEdit = make(Pencil, "IconEdit");
export const IconCheck = make(Check, "IconCheck");
export const IconX = make(X, "IconX");
export const IconChevronLeft = make(ChevronLeft, "IconChevronLeft");
export const IconChevronRight = make(ChevronRight, "IconChevronRight");
export const IconChevronDown = make(ChevronDown, "IconChevronDown");
export const IconCopy = make(Copy, "IconCopy");
export const IconPlay = make(Play, "IconPlay");
export const IconSparkles = make(Sparkles, "IconSparkles");
export const IconCode = make(Code, "IconCode");
export const IconQuiz = make(ListChecks, "IconQuiz");
export const IconBook = make(BookOpen, "IconBook");
export const IconChat = make(MessageSquare, "IconChat");
export const IconDashboard = make(LayoutDashboard, "IconDashboard");
export const IconChart = make(ChartColumn, "IconChart");
export const IconCalendar = make(Calendar, "IconCalendar");
export const IconBell = make(Bell, "IconBell");
export const IconClock = make(Clock, "IconClock");
export const IconRefresh = make(RefreshCw, "IconRefresh");
export const IconWarning = make(TriangleAlert, "IconWarning");
export const IconInfo = make(Info, "IconInfo");
export const IconLock = make(Lock, "IconLock");
export const IconSettings = make(Settings, "IconSettings");
export const IconLogout = make(LogOut, "IconLogout");
export const IconSun = make(Sun, "IconSun");
export const IconMoon = make(Moon, "IconMoon");
export const IconMenu = make(Menu, "IconMenu");
export const IconSearch = make(Search, "IconSearch");
export const IconFlame = make(Flame, "IconFlame");
