export type GeneratePatternParams = {
  file: File;
  width: number;
  height: number;
  preserveAspectRatio: boolean;
  brandId: string;
  colorSetSize: number;
  mode: 'full' | 'subject';
  quality: 'clean' | 'balanced' | 'detailed';
  outlineTone: 'none' | 'dark' | 'black';
  outlineWidth: number;
  subjectBias?: 'foreground' | 'balanced' | 'background';
  subjectBox?: { x: number; y: number; w: number; h: number } | null;
};

export type GeneratePatternResult = {
  width: number;
  height: number;
  palette: number[];
  paletteCodes: string[];
  indices: number[];
  counts: Record<string, number>;
  brandId?: string;
  error?: string;
};

export async function generatePattern(params: GeneratePatternParams): Promise<GeneratePatternResult> {
  const body = new FormData();
  body.set('file', params.file);
  body.set('width', String(params.width));
  body.set('height', String(params.height));
  body.set('preserveAspectRatio', String(params.preserveAspectRatio));
  body.set('brandId', params.brandId);
  body.set('colorSetSize', String(params.colorSetSize));
  body.set('mode', params.mode);
  body.set('quality', params.quality);
  body.set('outlineTone', params.outlineTone);
  body.set('outlineWidth', String(params.outlineWidth));
  if (params.mode === 'subject') {
    body.set('subjectBias', params.subjectBias ?? 'foreground');
    if (params.subjectBox) {
      body.set('subjectBoxX', String(params.subjectBox.x));
      body.set('subjectBoxY', String(params.subjectBox.y));
      body.set('subjectBoxW', String(params.subjectBox.w));
      body.set('subjectBoxH', String(params.subjectBox.h));
    }
  }

  const res = await fetch('/api/pattern/generate', { method: 'POST', body });
  const data = (await res.json()) as GeneratePatternResult;
  if (!res.ok) {
    throw new Error(data.error ?? 'Failed to generate pattern.');
  }
  return data;
}
