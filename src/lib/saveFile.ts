// Saves a generated file. Inside a hosted Claude artifact, the frame cannot start downloads itself,
// so we use the platform's `downloads` capability; everywhere else a normal <a download> is used.

type DownloadsNs = { save(req: { filename: string; data: Blob }): Promise<{ status: string }> };
type ClaudeHost = { use(name: string): Promise<unknown> };

let nsPromise: Promise<DownloadsNs | null> | null = null;

function downloadsNs(): Promise<DownloadsNs | null> {
  const host = (window as unknown as { claude?: ClaudeHost }).claude;
  if (!host || typeof host.use !== 'function') return Promise.resolve(null);
  nsPromise ??= host.use('downloads').then((ns) => (ns as DownloadsNs | null) ?? null, () => null);
  return nsPromise;
}

/** Resolves true if saved (or handed to the browser), false if the viewer declined. Throws on other failures. */
export async function saveFile(filename: string, blob: Blob): Promise<boolean> {
  const ns = await downloadsNs();
  if (ns) {
    try {
      await ns.save({ filename, data: blob });
      return true;
    } catch (e) {
      const code = (e as { code?: string })?.code;
      if (code === 'declined') return false;
      if (code === 'rate_limited') throw new Error('Another download is waiting for confirmation — try again in a moment.');
      if (code === 'host_unavailable') throw new Error('This app cannot save files — open the page in a browser to download.');
      throw new Error((e as { message?: string })?.message ?? 'The file could not be saved here.');
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
