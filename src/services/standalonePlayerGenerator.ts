import { ProjectData } from './projectService';
import { ExportCourseOptions } from './exportService';

function escapeHtml(str: string): string {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function sanitizeMediaUrlForStandalone(url?: string): string {
  if (!url) return '';
  const raw = String(url).trim();
  if (raw.startsWith('data:') || raw.startsWith('blob:') || /^https?:\/\//i.test(raw)) {
    return raw;
  }
  return '';
}

/**
 * Generate a complete, standalone, self-contained HTML5 Player for the given course.
 * Powered directly by the compiled React CoursePlayerEngine and local bundled Tailwind styles.
 * 100% OFFLINE: Completely free of Google Fonts, CDN Tailwind, or external scripts.
 */
export async function generateStandalonePlayerHtml(
  project: ProjectData,
  options: ExportCourseOptions = {}
): Promise<string> {
  const { STANDALONE_PLAYER_BUNDLE_JS, STANDALONE_PLAYER_BUNDLE_CSS } = await import('./playerBundle.generated');
  const courseTitle = project.title || 'Interactive Course';

  // Deduplicate large Base64 data URLs across mediaItems, timeline, and quizzes into a single
  // indexed asset pool so identical media is never serialized twice in the output HTML.
  const assetPool: string[] = [];
  const assetIndexMap = new Map<string, string>();
  const ASSET_PREFIX = '__RECALL_ASSET__:';

  const serializedProjectBody = JSON.stringify(project, (key, value) => {
    if ((key === 'url' || key === 'src' || key === 'imageUrl') && typeof value === 'string') {
      const sanitized = sanitizeMediaUrlForStandalone(value);
      if (sanitized.startsWith('data:') && sanitized.length > 512) {
        let token = assetIndexMap.get(sanitized);
        if (!token) {
          token = `${ASSET_PREFIX}${assetPool.length}`;
          assetPool.push(sanitized);
          assetIndexMap.set(sanitized, token);
        }
        return token;
      }
      return sanitized;
    }
    return value;
  });

  // Escape '<' so closing </script> tags inside content can never break the JSON script block
  const serializedPayload = (
    assetPool.length > 0
      ? `{"__assetPool":${JSON.stringify(assetPool)},"__project":${serializedProjectBody}}`
      : serializedProjectBody
  ).replace(/</g, '\\u003c');

  const initialTheme = options.theme || 'auto';

  // Minify only the small HTML/CSS shell BEFORE splicing in the large JSON payload and JS bundle
  // to avoid running global regexes across a multi-megabyte string in V8 heap.
  const minifiedShellStart = `<!DOCTYPE html>
<html lang="en" style="height: 100%; min-height: 100dvh;">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
  <meta name="mobile-web-app-capable" content="yes">
  <title>${escapeHtml(courseTitle)} - Learner Player</title>
  <script>
    (function() {
      var pref = '${initialTheme}';
      var isDark = pref === 'dark' || ((pref === 'auto' || pref === 'device') ? (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) : pref !== 'light');
      if (isDark) {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }
      window.__RECALL_INITIAL_THEME__ = pref;
    })();
  </script>
  <style>`
    .replace(/^\s+/gm, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  const minifiedCustomCss = `
    body, button, input, select, textarea {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif, "Apple Color Emoji", "Segoe UI Emoji";
    }
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    html, body, #root { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; user-select: none; }
    .custom-scrollbar::-webkit-scrollbar { width: 6px; height: 6px; }
    .custom-scrollbar::-webkit-scrollbar-track { background: rgba(15, 23, 42, 0.6); border-radius: 4px; }
    .custom-scrollbar::-webkit-scrollbar-thumb { background: #334155; border-radius: 4px; }
    .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: #475569; }
    @media print {
      * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
      html, body { margin: 0 !important; padding: 0 !important; width: 100% !important; height: 100% !important; background: #ffffff !important; }
      body * { visibility: hidden !important; }
      #printable-certificate, #printable-certificate * { visibility: visible !important; }
    }
  </style>
</head>
<body class="flex flex-col h-full w-full overflow-hidden transition-colors">
  <div id="root" class="flex flex-col h-full w-full overflow-hidden"></div>
  <script id="recall-course-data" type="application/json">`
    .replace(/^\s+/gm, '');

  return (
    minifiedShellStart +
    (STANDALONE_PLAYER_BUNDLE_CSS || '') +
    minifiedCustomCss +
    serializedPayload +
    '</script><script>' +
    STANDALONE_PLAYER_BUNDLE_JS +
    '</script></body></html>'
  );
}
