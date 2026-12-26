import { invoke } from '@tauri-apps/api/core';
import { openPath } from '@tauri-apps/plugin-opener';
import { save } from '@tauri-apps/plugin-dialog';
import { ProjectData, getDefaultProjectDirectory } from './projectService';
import { generateStandalonePlayerHtml } from './standalonePlayerGenerator';
import { optimizeImageDataUrl, optimizeImageFile } from '../utils/imageUtils';
import { sanitizeFilename } from '../utils/filenameSanitizer';

export interface ExportCourseOptions {
  theme?: 'dark' | 'light' | 'auto';
  allowFreeNavigation?: boolean;
  showCertificate?: boolean;
  passThresholdDefault?: number;
  optimizeMedia?: boolean;
  onProgress?: (step: string, percent: number) => void;
  signal?: AbortSignal;
}

/**
 * Helper to convert any URL or path into a canonical local OS filesystem path
 */
export function extractLocalFilesystemPath(pathOrUrl?: string): string | null {
  if (!pathOrUrl) return null;
  let raw = String(pathOrUrl).trim();

  if (raw.startsWith('data:') || raw.startsWith('blob:')) {
    return null;
  }
  if (/^https?:\/\/(?!asset\.localhost)/i.test(raw)) {
    return null;
  }

  // Strip Tauri asset protocols if present
  raw = raw.replace(/^https?:\/\/asset\.localhost\//i, '');
  raw = raw.replace(/^asset:\/\/localhost\//i, '');
  raw = raw.replace(/^asset:\/\//i, '');
  raw = raw.replace(/^tauri:\/\/localhost\//i, '');
  raw = raw.replace(/^tauri:\/\//i, '');

  // Strip file:/// or file://
  if (raw.startsWith('file:///')) {
    raw = raw.substring(8);
  } else if (raw.startsWith('file://')) {
    raw = raw.substring(7);
  }

  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }

  // If path starts with /C:/ on Windows (from file:///C:/...), strip leading /
  if (/^\/[a-zA-Z]:/.test(decoded)) {
    decoded = decoded.substring(1);
  }

  return decoded;
}

/**
 * Downloads a remote HTTP/HTTPS URL natively via Rust (reqwest) and converts it to a local Base64 data URL.
 * Bypasses browser CORS limits and avoids WebView Blob/FileReader memory spikes.
 */
export async function downloadRemoteMediaForOffline(url: string, timeoutMs = 15000, signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) {
    throw new Error('Export cancelled by user.');
  }

  return invoke<string>('download_remote_media_as_data_url', {
    url,
    timeoutMs,
    optimize: false,
  });
}

const IMAGE_EXT_REGEX = /\.(png|jpe?g|webp|bmp)$/i;

/**
 * Resolves a media item into an embedded offline resource.
 * Uses single-pass Rust optimization for local/remote images and a shared deduplication cache
 * to avoid loading or optimizing the same asset multiple times.
 */
async function resolveMediaItem(
  mediaItem: any,
  contextName: string,
  shouldOptimizeImages = true,
  signal?: AbortSignal,
  resolvedCache?: Map<string, string>
): Promise<void> {
  if (!mediaItem) return;

  if (signal?.aborted) {
    throw new Error('Export cancelled by user.');
  }

  // Remote HTTP(S) URL Handling: download + optimize in a single Rust pass
  if (typeof mediaItem.url === 'string' && /^https?:\/\/(?!asset\.localhost)/i.test(mediaItem.url)) {
    const cacheKey = `remote:${mediaItem.url}`;
    const cached = resolvedCache?.get(cacheKey);
    if (cached) {
      mediaItem.url = cached;
      delete mediaItem.filePath;
      delete mediaItem.path;
      return;
    }
    try {
      const downloaded = await invoke<string>('download_remote_media_as_data_url', {
        url: mediaItem.url,
        timeoutMs: 20000,
        optimize: shouldOptimizeImages,
        maxWidth: 1920,
        maxHeight: 1080,
        quality: 82,
      });
      resolvedCache?.set(cacheKey, downloaded);
      mediaItem.url = downloaded;
      delete mediaItem.filePath;
      delete mediaItem.path;
      return;
    } catch (e: any) {
      console.warn(`Could not download remote media "${mediaItem.url}":`, e);
      // Keep remote url as fallback and notify user
    }
  }

  // Already a base64 Data URL
  if (typeof mediaItem.url === 'string' && mediaItem.url.startsWith('data:')) {
    if (shouldOptimizeImages && mediaItem.url.startsWith('data:image/')) {
      mediaItem.url = await optimizeImageDataUrl(mediaItem.url, 1920, 1080, 0.82);
    }
    delete mediaItem.filePath;
    delete mediaItem.path;
    return;
  }

  const targetPath = mediaItem.filePath || extractLocalFilesystemPath(mediaItem.url);
  if (!targetPath) {
    return;
  }

  const pathCacheKey = `file:${targetPath}`;
  const cachedFileDataUrl = resolvedCache?.get(pathCacheKey);
  if (cachedFileDataUrl) {
    mediaItem.url = cachedFileDataUrl;
    delete mediaItem.filePath;
    delete mediaItem.path;
    return;
  }

  try {
    let dataUrl: string;
    // Single-pass Rust disk read + resize + encode for local images (avoids 2x IPC roundtrip)
    if (shouldOptimizeImages && IMAGE_EXT_REGEX.test(targetPath)) {
      dataUrl = await optimizeImageFile(targetPath, 1920, 1080, 0.82);
    } else {
      dataUrl = await invoke<string>('load_media_data_url', { filePath: targetPath });
      if (shouldOptimizeImages && dataUrl.startsWith('data:image/')) {
        dataUrl = await optimizeImageDataUrl(dataUrl, 1920, 1080, 0.82);
      }
    }

    if (!dataUrl || !dataUrl.startsWith('data:')) {
      throw new Error(`Invalid data URL returned while embedding media`);
    }

    resolvedCache?.set(pathCacheKey, dataUrl);
    mediaItem.url = dataUrl;
    delete mediaItem.filePath;
    delete mediaItem.path;
  } catch (err: any) {
    const mediaName = mediaItem.name || mediaItem.title || contextName || 'Media File';
    const errorMsg = err?.message || String(err);
    throw new Error(
      `Could not embed "${mediaName}" into the exported course.\n\nFile:\n${targetPath}\n\nError: ${errorMsg}`
    );
  }
}

/**
 * Prepares project for export by resolving media and pruning unreferenced assets.
 * Avoids deep full-object stringify where feasible.
 */
export async function prepareProjectForExport(
  project: ProjectData,
  options: ExportCourseOptions = {}
): Promise<ProjectData> {
  if (options.signal?.aborted) {
    throw new Error('Export cancelled by user.');
  }

  // Shallow clone top-level arrays to prevent mutating live React state
  const cloned: ProjectData = {
    ...project,
    mediaItems: project.mediaItems ? [...project.mediaItems.map(m => ({ ...m }))] : [],
    timeline: project.timeline ? [...project.timeline.map(t => ({ ...t, media: t.media ? { ...t.media } : undefined }))] : [],
    quizActivities: project.quizActivities ? [...project.quizActivities.map(q => ({ ...q, data: q.data ? { ...q.data } : undefined }))] : [],
  };

  const referencedMediaIds = new Set<string>();
  if (Array.isArray(cloned.timeline)) {
    cloned.timeline.forEach(step => {
      if ((step as any).mediaId) referencedMediaIds.add((step as any).mediaId);
      if (step.media?.id) referencedMediaIds.add(step.media.id);
      if (step.media?.mediaId) referencedMediaIds.add(step.media.mediaId);
    });
  }

  const shouldOptimize = options.optimizeMedia !== false;
  const resolvedCache = new Map<string, string>();
  const totalItems = (cloned.mediaItems?.length || 0) + (cloned.timeline?.length || 0);
  let processedItems = 0;

  // Helper to execute tasks with a bounded concurrency pool (2 workers keeps peak RAM low on 4GB PCs)
  const runWithConcurrency = async <T>(
    items: T[],
    concurrency: number,
    fn: (item: T, index: number) => Promise<void>
  ): Promise<void> => {
    let nextIndex = 0;
    const worker = async () => {
      while (nextIndex < items.length) {
        if (options.signal?.aborted) throw new Error('Export cancelled by user.');
        const currentIdx = nextIndex++;
        await fn(items[currentIdx], currentIdx);
      }
    };
    const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
    await Promise.all(workers);
  };

  // 1. Resolve media items with bounded concurrency (2 workers) and deduplication cache
  if (Array.isArray(cloned.mediaItems)) {
    const activeMediaItems = cloned.mediaItems.filter(
      item => referencedMediaIds.size === 0 || referencedMediaIds.has(item.id) || (item.mediaId && referencedMediaIds.has(item.mediaId))
    );

    await runWithConcurrency(activeMediaItems, 2, async (item, i) => {
      await resolveMediaItem(item, item.name || `Media Item ${i + 1}`, shouldOptimize, options.signal, resolvedCache);
      processedItems++;
      options.onProgress?.(`Processing media asset ${processedItems}/${totalItems}`, Math.round((processedItems / Math.max(1, totalItems)) * 80));
    });
    cloned.mediaItems = activeMediaItems;
  }

  // 2. Resolve timeline items (reuses deduplicated cache so assets are never read/optimized twice)
  if (Array.isArray(cloned.timeline)) {
    await runWithConcurrency(cloned.timeline, 2, async (step, i) => {
      if (step.media) {
        const stepTitle = step.media.name || (step as any).title || `Slide ${i + 1} Media`;
        await resolveMediaItem(step.media, stepTitle, shouldOptimize, options.signal, resolvedCache);
        processedItems++;
        options.onProgress?.(`Processing media asset ${processedItems}/${totalItems}`, Math.round((processedItems / Math.max(1, totalItems)) * 80));
      }
    });
  }

  // 3. Resolve quiz images (Click an image hotspots)
  if (Array.isArray(cloned.quizActivities)) {
    for (let i = 0; i < cloned.quizActivities.length; i++) {
      const quiz = cloned.quizActivities[i];
      if (quiz.data?.clickAnImage?.imageUrl) {
        const fakeMedia = { url: quiz.data.clickAnImage.imageUrl, name: `${quiz.name || 'Quiz'} Hotspot Image` };
        await resolveMediaItem(fakeMedia, `${quiz.name || 'Quiz'} Hotspot Image`, shouldOptimize, options.signal, resolvedCache);
        quiz.data.clickAnImage.imageUrl = fakeMedia.url;
      }
    }
  }

  // 4. Attach certificate if requested
  if (options.showCertificate !== false && !cloned.certificate) {
    try {
      const saved = localStorage.getItem(`recall_certificate_${project.id || 'default'}`) || localStorage.getItem('recall_certificate_default');
      if (saved) {
        cloned.certificate = JSON.parse(saved);
      }
    } catch {}
  } else if (options.showCertificate === false) {
    delete cloned.certificate;
  }

  delete (cloned as any).filePath;
  return cloned;
}

/**
 * Asserts that the prepared project contains no remaining local filesystem paths.
 */
export function assertNoLocalFileUrls(project: ProjectData): void {
  const isLocalUrl = (url?: string): boolean => {
    if (!url) return false;
    const trimmed = url.trim();
    if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return false;
    if (/^https?:\/\/(?!asset\.localhost)/i.test(trimmed)) return false;
    if (/^file:\/\//i.test(trimmed)) return true;
    if (/^[a-zA-Z]:[\\\/]/.test(trimmed)) return true;
    if (/^https?:\/\/asset\.localhost/i.test(trimmed)) return true;
    if (/^asset:\/\//i.test(trimmed)) return true;
    if (/^tauri:\/\//i.test(trimmed)) return true;
    return false;
  };

  if (Array.isArray(project.mediaItems)) {
    for (const item of project.mediaItems) {
      if (isLocalUrl(item.url) || isLocalUrl(item.filePath)) {
        throw new Error(
          `Export validation failed: A local filesystem media reference (${item.filePath || item.url}) remains in media library item "${item.name || item.id}".`
        );
      }
    }
  }

  if (Array.isArray(project.timeline)) {
    for (const step of project.timeline) {
      if (step.media) {
        if (isLocalUrl(step.media.url) || isLocalUrl(step.media.filePath)) {
          const stepTitle = step.media.name || (step as any).title || step.timelineId;
          throw new Error(
            `Export validation failed: A local filesystem media reference (${step.media.filePath || step.media.url}) remains in timeline slide "${stepTitle}".`
          );
        }
      }
    }
  }
}

/**
 * Exports the project to a single self-contained offline HTML file
 */
export async function exportCourseToSingleHtml(
  project: ProjectData,
  options: ExportCourseOptions = {}
): Promise<{ success: boolean; filePath: string } | null> {
  const defaultDir = await getDefaultProjectDirectory();
  const safeTitle = sanitizeFilename(project.title || 'Course', 'Course');
  const defaultFileName = `${safeTitle}.html`;
  const defaultPath = defaultDir ? `${defaultDir.replace(/[\\/]$/, '')}/${defaultFileName}` : defaultFileName;

  const selected = await save({
    defaultPath,
    filters: [
      {
        name: 'Single-File Webpage (*.html)',
        extensions: ['html', 'htm'],
      },
    ],
  });

  if (!selected) return null;
  const targetPath = typeof selected === 'string' ? selected : (selected as any).path || selected;
  if (!targetPath) return null;

  options.onProgress?.('Preparing course media...', 20);
  const preparedProject = await prepareProjectForExport(project, options);
  assertNoLocalFileUrls(preparedProject);

  options.onProgress?.('Generating offline player HTML...', 85);
  const htmlContent = await generateStandalonePlayerHtml(preparedProject, options);

  options.onProgress?.('Saving file to disk...', 95);
  await invoke<boolean>('save_project_file', {
    filePath: targetPath,
    content: htmlContent,
  });

  options.onProgress?.('Export complete', 100);
  return { success: true, filePath: targetPath };
}

/**
 * Exports the project to a distributable Web Package (.zip) for hosting.
 * Optimizes ZIP generation by adding pre-compressed media without redundant re-compression.
 */
export async function exportCourseToWebZip(
  project: ProjectData,
  options: ExportCourseOptions = {}
): Promise<{ success: boolean; filePath: string } | null> {
  const defaultDir = await getDefaultProjectDirectory();
  const safeTitle = sanitizeFilename(project.title || 'Course', 'Course');
  const defaultFileName = `${safeTitle}_web_package.zip`;
  const defaultPath = defaultDir ? `${defaultDir.replace(/[\\/]$/, '')}/${defaultFileName}` : defaultFileName;

  const selected = await save({
    defaultPath,
    filters: [
      {
        name: 'Web Package Archive (*.zip)',
        extensions: ['zip'],
      },
    ],
  });

  if (!selected) return null;
  const targetPath = typeof selected === 'string' ? selected : (selected as any).path || selected;
  if (!targetPath) return null;

  options.onProgress?.('Preparing course media...', 20);
  const preparedProject = await prepareProjectForExport(project, options);
  assertNoLocalFileUrls(preparedProject);

  options.onProgress?.('Generating standalone HTML...', 70);
  const htmlContent = await generateStandalonePlayerHtml(preparedProject, options);

  // Lightweight manifest without duplicating megabytes of Base64 media already embedded in index.html
  const courseDataJson = JSON.stringify(
    {
      title: preparedProject.title,
      id: preparedProject.id,
      createdAt: preparedProject.createdAt,
      lastModified: preparedProject.lastModified,
      stepCount: preparedProject.timeline?.length || 0,
      quizCount: preparedProject.quizActivities?.length || 0,
      mediaCount: preparedProject.mediaItems?.length || 0,
      steps: (preparedProject.timeline || []).map((step, idx) => ({
        index: idx + 1,
        kind: step.kind,
        title: step.media?.name || step.quiz?.name || step.section?.title || step.finalAssessment?.title || `Step ${idx + 1}`,
      })),
    },
    null,
    2
  );

  const readmeContent = `=== ${project.title || 'Recall Course'} Web Package ===\n\n` +
    `HOW TO RUN OFFLINE:\n` +
    `1. Double-click "index.html" in this folder.\n` +
    `2. The course will open and run completely locally in your default web browser.\n\n` +
    `HOW TO HOST ONLINE:\n` +
    `1. Upload the contents of this zip folder to any web server, intranet, or static hosting service.\n` +
    `2. Point learners to your domain/index.html.\n\n` +
    `Generated with Recall Course Authoring System.\n`;

  options.onProgress?.('Building ZIP package...', 85);

  // Rust-native streaming zip creation on a background thread (zero V8 heap buffer duplication)
  await invoke<boolean>('export_web_package_zip', {
    targetPath,
    files: [
      { name: 'index.html', content: htmlContent },
      { name: 'course_data.json', content: courseDataJson },
      { name: 'README.txt', content: readmeContent },
    ],
  });

  options.onProgress?.('Export complete', 100);
  return { success: true, filePath: targetPath };
}

/**
 * Open the exported file in the default system browser or file manager
 */
export async function openExportedFile(filePath: string): Promise<void> {
  try {
    await invoke('open_in_browser', { filePath });
  } catch (err) {
    try {
      await openPath(filePath);
    } catch (e) {
      console.warn('Failed to open exported file:', err, e);
    }
  }
}
