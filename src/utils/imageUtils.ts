/**
 * Utility for downloading external image URLs, optimizing image assets via Rust,
 * and generating video thumbnails.
 */
import { invoke } from '@tauri-apps/api/core';

export interface OptimizeImageRequest {
  id: string;
  input: string;
  max_width?: number;
  max_height?: number;
  quality?: number;
}

export interface OptimizeImageResult {
  id: string;
  data_url: string;
  optimized: boolean;
}

export async function downloadImageAsDataUrl(url: string): Promise<string> {
  const cleanUrl = url.trim();
  if (!cleanUrl) return '';

  if (cleanUrl.startsWith('data:image/') || cleanUrl.startsWith('blob:')) {
    return cleanUrl;
  }

  try {
    return await invoke<string>('download_remote_media_as_data_url', {
      url: cleanUrl,
      timeoutMs: 15000,
      optimize: true,
    });
  } catch (e) {
    console.warn('Rust download_remote_media_as_data_url failed:', e);
    return cleanUrl;
  }
}

/**
 * Checks whether an image context has any transparent pixels (alpha < 255).
 * Inspects 2D canvas pixel buffer using sampled or full scan.
 */
export function hasImageAlpha(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
  try {
    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;
    // Check every 4th byte (alpha channel)
    // Sample every few pixels for large images to keep performance O(n/4)
    const step = (width * height > 500000) ? 16 : 4;
    for (let i = 3; i < data.length; i += step) {
      if (data[i] < 250) {
        return true;
      }
    }
  } catch (e) {
    // If getImageData throws (e.g. cross-origin taint), assume transparent to be safe
    return true;
  }
  return false;
}

/**
 * Optimizes an image Data URL off the main UI thread using the native Rust `image` crate.
 * CRITICAL RULE: NEVER converts transparent images to JPEG. If transparency exists,
 * preserves PNG transparency.
 */
export async function optimizeImageDataUrl(
  dataUrl: string,
  maxWidth = 1920,
  maxHeight = 1080,
  quality = 0.82
): Promise<string> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) {
    return dataUrl;
  }

  // Preserve vector SVGs and animated GIFs
  if (dataUrl.startsWith('data:image/svg') || dataUrl.startsWith('data:image/gif')) {
    return dataUrl;
  }

  // If already small/compact (< 160KB base64), skip IPC and processing overhead
  if (dataUrl.length < 163840) {
    return dataUrl;
  }

  try {
    const qualityInt = Math.round(Math.min(1, Math.max(0.1, quality)) * 100);
    return await invoke<string>('optimize_image_data_url', {
      dataUrl,
      maxWidth,
      maxHeight,
      quality: qualityInt,
    });
  } catch (e) {
    console.warn('Rust optimize_image_data_url failed, keeping original:', e);
    return dataUrl;
  }
}

/**
 * Reads and optimizes a local image file directly in Rust without loading raw bytes into JS.
 */
export async function optimizeImageFile(
  filePath: string,
  maxWidth = 1920,
  maxHeight = 1080,
  quality = 0.82
): Promise<string> {
  const qualityInt = Math.round(Math.min(1, Math.max(0.1, quality)) * 100);
  return invoke<string>('optimize_image_file', {
    filePath,
    maxWidth,
    maxHeight,
    quality: qualityInt,
  });
}

/**
 * Optimizes a batch of images (local file paths or data URLs) in parallel across CPU cores via Rust Rayon.
 */
export async function optimizeImagesBatch(
  items: OptimizeImageRequest[]
): Promise<OptimizeImageResult[]> {
  if (items.length === 0) return [];
  return invoke<OptimizeImageResult[]>('optimize_images_batch', { items });
}

/**
 * Extracts a representative frame from a video file or URL and produces a lightweight WebP/PNG thumbnail.
 * Cleans up temporary video elements and object URLs immediately to prevent leaks.
 */
export async function extractVideoThumbnail(
  videoUrlOrBlob: string | Blob,
  seekTimeSeconds = 1.0,
  maxWidth = 320,
  maxHeight = 180
): Promise<string | null> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';

    let objectUrlToRevoke: string | null = null;
    if (typeof videoUrlOrBlob !== 'string') {
      objectUrlToRevoke = URL.createObjectURL(videoUrlOrBlob);
      video.src = objectUrlToRevoke;
    } else {
      video.src = videoUrlOrBlob;
    }

    let isCleanedUp = false;
    const cleanup = () => {
      if (isCleanedUp) return;
      isCleanedUp = true;
      video.pause();
      video.removeAttribute('src');
      video.load();
      if (objectUrlToRevoke) {
        URL.revokeObjectURL(objectUrlToRevoke);
      }
    };

    const timeout = setTimeout(() => {
      cleanup();
      resolve(null);
    }, 8000);

    video.onloadedmetadata = () => {
      const targetTime = Math.min(seekTimeSeconds, Math.max(0.1, video.duration / 2));
      video.currentTime = targetTime;
    };

    video.onseeked = () => {
      try {
        const width = video.videoWidth || 320;
        const height = video.videoHeight || 180;
        const scale = Math.min(maxWidth / width, maxHeight / height, 1);
        const targetWidth = Math.max(1, Math.round(width * scale));
        const targetHeight = Math.max(1, Math.round(height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        const ctx = canvas.getContext('2d');

        if (ctx) {
          ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
          // Prefer WebP thumbnail
          let thumb = canvas.toDataURL('image/webp', 0.8);
          if (!thumb || !thumb.startsWith('data:image/webp')) {
            thumb = canvas.toDataURL('image/jpeg', 0.8);
          }
          canvas.width = 0;
          canvas.height = 0;
          clearTimeout(timeout);
          cleanup();
          return resolve(thumb);
        }
      } catch (e) {
        console.warn('Failed to capture video thumbnail frame:', e);
      }
      clearTimeout(timeout);
      cleanup();
      resolve(null);
    };

    video.onerror = () => {
      clearTimeout(timeout);
      cleanup();
      resolve(null);
    };
  });
}
