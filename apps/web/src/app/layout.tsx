import type { Metadata } from 'next';
import './globals.css';
import { AppNav } from '@/app/_components/app-nav';

export const metadata: Metadata = {
  title: 'Beannies',
  description: '拼豆图纸与库存管理',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>
        <header className="border-b">
          <AppNav />
        </header>

        <main className="mx-auto max-w-5xl p-4">{children}</main>
      </body>
    </html>
  );
}
