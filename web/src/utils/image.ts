export interface CompressedImage {
  dataUrl: string;
  width: number;
  height: number;
  mimeType: 'image/webp' | 'image/png';
  blob: Blob;
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  const objectUrl = URL.createObjectURL(file);
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('图片解码失败'));
    };
    image.src = objectUrl;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), type, quality));
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('读取压缩图片失败'));
    reader.readAsDataURL(blob);
  });
}

/**
 * 上传前压缩：长边不超过 maxEdge（默认 1600px），优先输出 WebP；浏览器不支持时回退 PNG。
 */
export async function compressImageToWebp(
  file: File,
  maxEdge = 1600,
  quality = 0.86,
): Promise<CompressedImage> {
  if (!file.type.startsWith('image/')) {
    throw new Error('只能上传图片文件');
  }
  if (file.type === 'image/svg+xml') {
    throw new Error('SVG 矢量图请填写下方 SVG 源码字段，不要作为位图上传');
  }

  const image = await loadImageElement(file);
  const naturalWidth = image.naturalWidth || image.width;
  const naturalHeight = image.naturalHeight || image.height;
  if (!naturalWidth || !naturalHeight) {
    throw new Error('无法读取图片尺寸');
  }

  const scale = Math.min(1, maxEdge / Math.max(naturalWidth, naturalHeight));
  const width = Math.max(1, Math.round(naturalWidth * scale));
  const height = Math.max(1, Math.round(naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('浏览器不支持 Canvas 2D');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, width, height);

  let mimeType: 'image/webp' | 'image/png' = 'image/webp';
  let blob = await canvasToBlob(canvas, 'image/webp', quality);
  if (!blob || blob.type !== 'image/webp') {
    mimeType = 'image/png';
    blob = await canvasToBlob(canvas, 'image/png', 1);
  }
  if (!blob) throw new Error('图片压缩失败');

  const dataUrl = await blobToDataUrl(blob);
  return { dataUrl, width, height, mimeType, blob };
}
