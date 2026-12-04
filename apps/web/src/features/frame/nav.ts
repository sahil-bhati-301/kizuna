import { BarChart3, BookOpen, Home, Lightbulb, User, type LucideIcon } from 'lucide-react';

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
}

/** The five destinations, in tab order (web.md 7.1). */
export const navItems: readonly NavItem[] = [
  { href: '/home', label: 'Home', icon: Home },
  { href: '/study', label: 'Study', icon: BookOpen },
  { href: '/insights', label: 'Insights', icon: Lightbulb },
  { href: '/progress', label: 'Progress', icon: BarChart3 },
  { href: '/profile', label: 'Profile', icon: User },
];
