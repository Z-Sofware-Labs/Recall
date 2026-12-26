import { createRoot } from 'react-dom/client';
import CoursePlayerEngine from '../components/course/CoursePlayerEngine';

declare global {
  interface Window {
    __RECALL_COURSE_DATA__?: any;
  }
}

const ASSET_PREFIX = '__RECALL_ASSET__:';

function hydrateAssetPool(node: any, pool: string[]): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      const val = node[i];
      if (typeof val === 'string' && val.startsWith(ASSET_PREFIX)) {
        const idx = Number(val.slice(ASSET_PREFIX.length));
        if (idx >= 0 && idx < pool.length) node[i] = pool[idx];
      } else if (val && typeof val === 'object') {
        hydrateAssetPool(val, pool);
      }
    }
    return;
  }
  for (const key of Object.keys(node)) {
    const val = node[key];
    if (typeof val === 'string' && val.startsWith(ASSET_PREFIX)) {
      const idx = Number(val.slice(ASSET_PREFIX.length));
      if (idx >= 0 && idx < pool.length) node[key] = pool[idx];
    } else if (val && typeof val === 'object') {
      hydrateAssetPool(val, pool);
    }
  }
}

function loadCourseData(): any {
  const scriptEl = document.getElementById('recall-course-data');
  if (scriptEl && scriptEl.textContent) {
    try {
      const parsed = JSON.parse(scriptEl.textContent);
      // Free the raw JSON text from DOM immediately to lower peak RAM on low-memory devices
      scriptEl.textContent = '';
      if (parsed && Array.isArray(parsed.__assetPool) && parsed.__project) {
        hydrateAssetPool(parsed.__project, parsed.__assetPool);
        return parsed.__project;
      }
      return parsed;
    } catch (e) {
      console.error('Failed to parse embedded course data:', e);
    }
  }
  return window.__RECALL_COURSE_DATA__ || {};
}

function initPlayer() {
  const data = loadCourseData();
  const container = document.getElementById('root');
  if (container) {
    createRoot(container).render(
      <CoursePlayerEngine
        timeline={data.timeline || []}
        courseTitle={data.title || 'Interactive Course'}
        currentProject={data}
        quizActivities={data.quizActivities || []}
        mode="standalone"
        isStandaloneWindow={true}
      />
    );
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initPlayer);
} else {
  initPlayer();
}
