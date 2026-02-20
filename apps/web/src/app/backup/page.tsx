'use client';

import { useState } from 'react';

export default function BackupPage() {
  const [importText, setImportText] = useState('');

  function downloadJson() {
    // V0: 先导出一个示例结构，后面接入真实数据（项目/图纸/库存）
    const data = {
      version: '0.1',
      exportedAt: new Date().toISOString(),
      projects: [],
      patterns: [],
      inventory: [],
    };

    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = 'beannies-backup.json';
    a.click();

    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">Export / Import</h1>

      <section className="rounded border p-4 space-y-3">
        <h2 className="font-medium">Export</h2>
        <p className="text-sm text-gray-600">
          这里未来会导出你所有项目、图纸、库存数据。现在先提供一个示例文件，确保流程打通。
        </p>
        <button
          className="rounded border px-3 py-1 text-sm hover:bg-gray-50"
          onClick={downloadJson}
        >
          Download JSON
        </button>
      </section>

      <section className="rounded border p-4 space-y-3">
        <h2 className="font-medium">Import (placeholder)</h2>
        <p className="text-sm text-gray-600">先用粘贴 JSON 的方式模拟导入，后面再接文件上传。</p>
        <textarea
          className="h-40 w-full rounded border p-2 text-sm"
          value={importText}
          onChange={(e) => setImportText(e.target.value)}
          placeholder="Paste backup JSON here..."
        />
        <button
          className="rounded border px-3 py-1 text-sm hover:bg-gray-50"
          onClick={() => {
            try {
              const parsed = JSON.parse(importText);
              alert(`Parsed OK. version=${parsed.version ?? 'unknown'}`);
            } catch {
              alert('JSON 格式不正确');
            }
          }}
        >
          Validate JSON
        </button>
      </section>
    </div>
  );
}
