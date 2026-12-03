import { useState } from 'react';
import { Monitor, Tablet, Smartphone, RotateCw, X } from 'lucide-react';
import { TimelineItem } from '../CourseOrganizer';
import { QuizActivity } from '../../types/quiz';
import CoursePlayerEngine, { PlayerDeviceLayout } from './CoursePlayerEngine';

interface CoursePlayerPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  timeline: TimelineItem[];
  courseTitle: string;
  currentProject?: any;
  quizActivities?: QuizActivity[];
}

const DEVICE_PRESETS: Record<
  PlayerDeviceLayout,
  { label: string; portrait: { width: number; height: number }; landscape: { width: number; height: number } }
> = {
  desktop: {
    label: 'Desktop',
    portrait: { width: 1200, height: 800 },
    landscape: { width: 1200, height: 800 },
  },
  tablet: {
    label: 'Tablet',
    portrait: { width: 768, height: 1024 },
    landscape: { width: 1024, height: 768 },
  },
  mobile: {
    label: 'Mobile',
    portrait: { width: 390, height: 844 },
    landscape: { width: 844, height: 390 },
  },
};

export default function CoursePlayerPreviewModal({
  isOpen,
  onClose,
  timeline,
  courseTitle,
  currentProject,
  quizActivities = [],
}: CoursePlayerPreviewModalProps) {
  const [device, setDevice] = useState<PlayerDeviceLayout>('desktop');
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>('portrait');

  if (!isOpen || !timeline || timeline.length === 0) return null;

  const isDesktop = device === 'desktop';
  const preset = DEVICE_PRESETS[device][orientation];

  const frameStyle = isDesktop
    ? undefined
    : {
        width: `min(100%, ${preset.width}px)`,
        height: `min(100%, ${preset.height}px)`,
      };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/92 backdrop-blur-md flex flex-col overflow-hidden animate-in fade-in">
      {/* Studio Preview Top Toolbar */}
      <div className="w-full shrink-0 px-4 py-2.5 bg-slate-900/95 border-b border-slate-800 flex items-center justify-between gap-3">
        {/* Left: Title & Badge */}
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="px-2 py-0.5 rounded-md bg-blue-600/20 border border-blue-500/30 text-blue-400 text-[10px] font-extrabold uppercase tracking-wider shrink-0">
            Live Engine Preview
          </span>
          <span className="text-xs font-semibold text-slate-200 truncate hidden sm:inline">
            {courseTitle}
          </span>
        </div>

        {/* Center: Device Switcher + Orientation */}
        <div className="flex items-center gap-2">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-950 border border-slate-800">
            {(
              [
                { id: 'desktop', label: 'Desktop', icon: Monitor },
                { id: 'tablet', label: 'Tablet', icon: Tablet },
                { id: 'mobile', label: 'Mobile', icon: Smartphone },
              ] as const
            ).map(({ id, label, icon: Icon }) => {
              const active = device === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setDevice(id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    active
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/70'
                  }`}
                  title={`Preview ${label} layout`}
                >
                  <Icon size={14} />
                  <span className="hidden sm:inline">{label}</span>
                </button>
              );
            })}
          </div>

          {!isDesktop && (
            <button
              type="button"
              onClick={() => setOrientation((prev) => (prev === 'portrait' ? 'landscape' : 'portrait'))}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-300 hover:text-white hover:border-slate-700 text-xs font-semibold transition-colors cursor-pointer"
              title="Toggle Portrait / Landscape orientation"
            >
              <RotateCw size={13} />
              <span className="hidden md:inline capitalize">{orientation}</span>
            </button>
          )}

          <span className="hidden lg:inline-block text-[11px] font-mono text-slate-500 pl-1">
            {isDesktop ? 'Responsive Desktop' : `${preset.width} × ${preset.height}`}
          </span>
        </div>

        {/* Right: Close Button */}
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition-colors cursor-pointer shrink-0"
          title="Close Preview"
        >
          <X size={15} />
          <span className="hidden sm:inline">Close</span>
        </button>
      </div>

      {/* Centered Device Viewport Stage */}
      <div className="flex-1 min-h-0 w-full flex items-center justify-center p-3 sm:p-5 overflow-hidden">
        <div
          style={frameStyle}
          className={`transition-all duration-300 ease-out overflow-hidden flex flex-col shadow-2xl ${
            isDesktop
              ? 'w-full max-w-6xl h-full rounded-2xl border border-slate-800'
              : device === 'mobile'
                ? 'rounded-[2rem] border-[6px] border-slate-800 ring-1 ring-slate-700/80'
                : 'rounded-3xl border-[6px] border-slate-800 ring-1 ring-slate-700/80'
          }`}
        >
          <CoursePlayerEngine
            timeline={timeline}
            courseTitle={courseTitle}
            currentProject={currentProject}
            quizActivities={quizActivities}
            mode="preview"
            isStandaloneWindow={false}
            forcedViewport={device}
            fillContainer={true}
          />
        </div>
      </div>
    </div>
  );
}
