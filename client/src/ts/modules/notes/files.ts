// Getting a chosen file ready to upload.
import type { NewFile } from './types.js';

export const MAX_FILE_BYTES = 3 * 1024 * 1024;
export const MAX_FILES_PER_NOTE = 12;

/** Types shown as pictures. SVG is left out: it can carry scripts. */
export const isPicture = (type: string) => /^image\/(png|jpe?g|gif|webp)$/.test(type);

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const LONGEST_SIDE = 1600;

/** A photo from a phone is several megabytes; a smaller copy reads as well. */
async function shrink(file: File): Promise<NewFile | null> {
  if (!/^image\/(png|jpe?g|webp)$/.test(file.type) || file.size <= 400 * 1024) return null;
  if (typeof createImageBitmap !== 'function') return null;
  try {
    const image = await createImageBitmap(file);
    const scale = Math.min(1, LONGEST_SIDE / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    const context = canvas.getContext('2d');
    if (!context) return null;
    // JPEG has no transparency, which would otherwise come out black.
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob || blob.size >= file.size) return null;
    return { name: file.name.replace(/\.\w+$/, '') + '.jpg', type: 'image/jpeg', blob };
  } catch {
    return null;
  }
}

export async function prepareFile(file: File): Promise<NewFile> {
  const ready = (await shrink(file)) ?? { name: file.name || 'file', type: file.type || 'application/octet-stream', blob: file };
  if (ready.blob.size === 0) throw new Error(`${ready.name} is empty`);
  if (ready.blob.size > MAX_FILE_BYTES) throw new Error(`${ready.name} is larger than 3 MB`);
  return ready;
}

export const dataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});
