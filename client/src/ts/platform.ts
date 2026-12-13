// What differs between the browser build and the Android app.
import { Capacitor } from '@capacitor/core';

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

/** Saves a text file: a download in the browser, the share sheet in the app. */
export async function saveTextFile(filename: string, content: string, mimeType: string): Promise<void> {
  if (isNativeApp()) {
    // Android WebViews ignore <a download>, so write the file and hand it over.
    const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([
      import('@capacitor/filesystem'),
      import('@capacitor/share'),
    ]);
    const { uri } = await Filesystem.writeFile({
      path: filename,
      data: content,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
    });
    try {
      await Share.share({ title: filename, files: [uri] });
    } catch (err) {
      // Dismissing the share sheet is not a failure.
      if (!/cancel/i.test(String((err as Error)?.message))) throw err;
    }
    return;
  }

  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

const toBase64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

/** Saves any file: a download in the browser, the share sheet in the app. */
export async function saveBlobFile(filename: string, blob: Blob): Promise<void> {
  if (isNativeApp()) {
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([
      import('@capacitor/filesystem'),
      import('@capacitor/share'),
    ]);
    // With no encoding given, the data is read as base64.
    const { uri } = await Filesystem.writeFile({ path: filename, data: await toBase64(blob), directory: Directory.Cache });
    try {
      await Share.share({ title: filename, files: [uri] });
    } catch (err) {
      if (!/cancel/i.test(String((err as Error)?.message))) throw err;
    }
    return;
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

// Closes whatever is layered over the page. Returns false if nothing was open.
function closeTopLayer(): boolean {
  const overlays = [...document.querySelectorAll<HTMLElement>('.modal-overlay:not(.hidden)')];
  const top = overlays.at(-1);
  if (top) {
    top.classList.add('hidden');
    return true;
  }
  const calculator = document.getElementById('calc-widget');
  if (calculator && !calculator.classList.contains('hidden')) {
    calculator.classList.add('hidden');
    return true;
  }
  return false;
}

/** Makes the Android back button behave like an app rather than closing it. */
export async function setupNativeShell(): Promise<void> {
  if (!isNativeApp()) return;
  const { App } = await import('@capacitor/app');
  await App.addListener('backButton', ({ canGoBack }) => {
    if (closeTopLayer()) return;
    if (canGoBack) window.history.back();
    else void App.exitApp();
  });
}
