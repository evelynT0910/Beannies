function clampInt(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, Math.floor(v)));
}

export function computeAspectFitSize(
  srcWidth: number,
  srcHeight: number,
  maxWidth: number,
  maxHeight: number,
) {
  if (srcWidth <= 0 || srcHeight <= 0) {
    return { width: maxWidth, height: maxHeight };
  }

  const scale = Math.min(maxWidth / srcWidth, maxHeight / srcHeight);
  const width = clampInt(Math.max(1, Math.round(srcWidth * scale)), 1, 256);
  const height = clampInt(Math.max(1, Math.round(srcHeight * scale)), 1, 256);
  return { width, height };
}

export async function readImageDimensions(file: File) {
  const bitmap = await createImageBitmap(file);
  const dims = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return dims;
}

export async function pixelizeImageFile(
  file: File,
  width: number,
  height: number,
  opts?: { preserveAspectRatio?: boolean },
) {
  const bitmap = await createImageBitmap(file);

  const maxW = clampInt(width, 1, 256);
  const maxH = clampInt(height, 1, 256);

  const target = opts?.preserveAspectRatio
    ? computeAspectFitSize(bitmap.width, bitmap.height, maxW, maxH)
    : { width: maxW, height: maxH };

  const canvas = document.createElement('canvas');
  canvas.width = target.width;
  canvas.height = target.height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('Canvas 2D context not available');
  }

  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(bitmap, 0, 0, target.width, target.height);

  const imageData = ctx.getImageData(0, 0, target.width, target.height);
  bitmap.close();

  return {
    width: target.width,
    height: target.height,
    rgba: imageData.data,
  };
}
