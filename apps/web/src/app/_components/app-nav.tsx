'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const NAV_ITEMS = [
  { href: '/projects', label: '项目' },
  { href: '/inventory', label: '库存' },
  { href: '/backup', label: '高级备份' },
];

function isActivePath(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AppNav() {
  const pathname = usePathname();

  return (
    <nav className="mx-auto flex max-w-5xl items-center gap-6 p-4">
      <Link href="/projects" className="font-semibold">
        Beannies
      </Link>

      {NAV_ITEMS.map((item) => {
        const active = isActivePath(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`border-b-2 pb-1 text-sm transition-colors ${
              active
                ? 'border-black text-black'
                : 'border-transparent text-gray-700 hover:border-gray-300 hover:text-black'
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
