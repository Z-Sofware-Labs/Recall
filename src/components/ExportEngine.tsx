import { useState, useRef, useMemo } from 'react';
import {
  Download, CheckCircle2, Globe, FolderArchive, Play, AlertCircle,
  Award, Layers, Rocket, Sun, Moon, Monitor, Sparkles, Compass,
  ShieldCheck, Copy, Check, X, Film, BrainCircuit, Cpu, FileCode2
} from 'lucide-react';
import { ProjectData } from '../services/projectService';
import { MediaItem } from '../types/media';
import { QuizActivity } from '../types/quiz';
import { TimelineItem } from './CourseOrganizer';
import { exportCourseToSingleHtml, exportCourseToWebZip, openExportedFile } from '../services/exportService';

interface ExportEngineProps {
  currentProject?: ProjectData | null;
  mediaItems?: MediaItem[];
  quizActivities?: QuizActivity[];
  timeline?: TimelineItem[];
  isDarkMode?: boolean;
}

interface ToggleRowProps {
  icon: React.ReactNode;
  title: string;
  badge?: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}

function ToggleRow({ icon, title, badge, description, checked, onChange, disabled }: ToggleRowProps) {
  return (
    <div className="flex items-start justify-between gap-4 py-3.5 first:pt-0 last:pb-0">
      <div className="flex items-start gap-3 min-w-0">
        <div className="mt-0.5 p-2 rounded-xl bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 shrink-0">
          {icon}
        </div>
        <div className="min-w-0">
          <div className="flex items-center flex-wrap gap-2">
            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</span>
            {badge && (
              <span className="text-[10px] px-2 py-0.5 font-bold uppercase tracking-wide rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                {badge}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
            {description}
          </p>
        </div>
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500/40 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed mt-1 ${
          checked ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
            checked ? 'translate-x-6' : 'translate-x-1'
          }`}
        />
      </button>
    </div>
  );
}

export default function ExportEngine({
  currentProject,
  mediaItems = [],
  quizActivities = [],
  timeline = [],
}: ExportEngineProps) {
  const [exportType, setExportType] = useState<'single-html' | 'zip-package'>('single-html');
  const [playerTheme, setPlayerTheme] = useState<'dark' | 'light' | 'auto'>('auto');
  const [includeCertificate, setIncludeCertificate] = useState(true);
  const [allowFreeNavigation, setAllowFreeNavigation] = useState(true);
  const [optimizeMedia, setOptimizeMedia] = useState(true);

  const [isExporting, setIsExporting] = useState(false);
  const [progressStep, setProgressStep] = useState<string>('');
  const [progressPercent, setProgressPercent] = useState<number>(0);
  const [exportResult, setExportResult] = useState<{ success: boolean; filePath: string } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState(false);

  const abortControllerRef = useRef<AbortController | null>(null);

  const compiledProject: ProjectData = useMemo(() => ({
    id: currentProject?.id || `proj_${Date.now()}`,
    title: currentProject?.title || 'Interactive Course Project',
    description: currentProject?.description || '',
    createdAt: currentProject?.createdAt || Date.now(),
    lastModified: Date.now(),
    mediaItems: mediaItems || [],
    quizActivities: quizActivities || [],
    timeline: timeline || [],
    certificate: currentProject?.certificate || (() => {
      try {
        const saved = localStorage.getItem(`recall_certificate_${currentProject?.id || 'default'}`);
        if (saved) return JSON.parse(saved);
      } catch {}
      return undefined;
    })(),
  }), [currentProject, mediaItems, quizActivities, timeline]);

  const totalSteps = timeline.length || mediaItems.length;

  const quizSteps = useMemo(() => {
    const totalTimelineQuizzes = timeline.reduce((acc, item) => {
      if (item.kind === 'quiz') return acc + 1;
      if (item.kind === 'section' && item.section?.assessmentQuestions) {
        return acc + item.section.assessmentQuestions.length;
      }
      if (item.kind === 'final_assessment' && item.finalAssessment?.assessmentQuestions) {
        return acc + item.finalAssessment.assessmentQuestions.length;
      }
      return acc;
    }, 0);
    return timeline.length > 0 ? totalTimelineQuizzes : quizActivities.length;
  }, [timeline, quizActivities.length]);

  const isReadyToBuild = Boolean(currentProject && totalSteps > 0);

  const handleExport = async () => {
    if (!isReadyToBuild || isExporting) return;

    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsExporting(true);
    setProgressStep('Initializing Export Engine...');
    setProgressPercent(5);
    setErrorMessage(null);
    setExportResult(null);

    const exportOptions = {
      theme: playerTheme,
      showCertificate: includeCertificate,
      allowFreeNavigation,
      optimizeMedia,
      signal: controller.signal,
      onProgress: (step: string, percent: number) => {
        setProgressStep(step);
        setProgressPercent(Math.min(100, Math.max(0, percent)));
      },
    };

    try {
      const res =
        exportType === 'single-html'
          ? await exportCourseToSingleHtml(compiledProject, exportOptions)
          : await exportCourseToWebZip(compiledProject, exportOptions);

      if (res) {
        setExportResult(res);
      }
    } catch (err: any) {
      if (controller.signal.aborted) {
        setErrorMessage('Export was cancelled.');
      } else {
        console.error('Export failed:', err);
        setErrorMessage(err?.message || 'Export failed. Please check file permissions and try again.');
      }
    } finally {
      abortControllerRef.current = null;
      setIsExporting(false);
    }
  };

  const handleCancelExport = () => {
    abortControllerRef.current?.abort();
  };

  const handleOpenExported = async () => {
    if (exportResult?.filePath) {
      await openExportedFile(exportResult.filePath);
    }
  };

  const handleCopyPath = async () => {
    if (!exportResult?.filePath) return;
    try {
      await navigator.clipboard.writeText(exportResult.filePath);
      setCopiedPath(true);
      setTimeout(() => setCopiedPath(false), 2000);
    } catch {}
  };

  return (
    <div className="w-full max-w-6xl mx-auto space-y-6 pb-10">
      {/* Studio Engine Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-lg shadow-blue-500/20 shrink-0">
            <Rocket size={22} />
          </div>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                Export Engine
              </h1>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                <Cpu size={10} className="text-blue-500" />
                Rust-Accelerated
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Compile and package your course into a self-contained offline player or web-ready archive.
            </p>
          </div>
        </div>

        {/* Readiness Status Pill */}
        <div
          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold self-start sm:self-auto ${
            isReadyToBuild
              ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
              : 'bg-amber-500/10 border-amber-500/25 text-amber-700 dark:text-amber-300'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full ${
              isReadyToBuild ? 'bg-emerald-500' : 'bg-amber-500 animate-pulse'
            }`}
          />
          <span>
            {isReadyToBuild
              ? `Ready to Build • ${totalSteps} ${totalSteps === 1 ? 'Module' : 'Modules'}`
              : !currentProject
              ? 'No Project Open'
              : 'Add Modules to Build'}
          </span>
        </div>
      </div>

      {/* Main 2-Column Studio Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN: Target Format & Player Configuration */}
        <div className="lg:col-span-7 space-y-6">
          {/* Output Target Section */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                1. Output Target
              </h2>
              <span className="text-[11px] text-slate-400">Select distribution format</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {/* Target 1: Standalone HTML */}
              <button
                type="button"
                disabled={isExporting}
                onClick={() => setExportType('single-html')}
                className={`group p-5 rounded-2xl border text-left transition-all cursor-pointer flex flex-col gap-3.5 relative disabled:opacity-60 ${
                  exportType === 'single-html'
                    ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/35 ring-2 ring-blue-500/25 shadow-md'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between w-full">
                  <div
                    className={`p-2.5 rounded-xl transition-colors ${
                      exportType === 'single-html'
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 group-hover:text-slate-700 dark:group-hover:text-slate-200'
                    }`}
                  >
                    <Globe size={20} />
                  </div>
                  <div
                    className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors ${
                      exportType === 'single-html'
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-300 dark:border-slate-700'
                    }`}
                  >
                    {exportType === 'single-html' && <Check size={12} strokeWidth={3} />}
                  </div>
                </div>

                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm text-slate-900 dark:text-white">
                      Single-File Player
                    </span>
                    <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-600 dark:text-blue-400">
                      .html
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                    Bundles all slides, media, quizzes, and QR certificates into one portable file. Opens offline in any browser.
                  </p>
                </div>

                <div className="mt-auto pt-2 flex flex-wrap gap-1.5">
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                    100% Offline
                  </span>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                    USB / Email Ready
                  </span>
                </div>
              </button>

              {/* Target 2: Web Package ZIP */}
              <button
                type="button"
                disabled={isExporting}
                onClick={() => setExportType('zip-package')}
                className={`group p-5 rounded-2xl border text-left transition-all cursor-pointer flex flex-col gap-3.5 relative disabled:opacity-60 ${
                  exportType === 'zip-package'
                    ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/35 ring-2 ring-blue-500/25 shadow-md'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between w-full">
                  <div
                    className={`p-2.5 rounded-xl transition-colors ${
                      exportType === 'zip-package'
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 group-hover:text-slate-700 dark:group-hover:text-slate-200'
                    }`}
                  >
                    <FolderArchive size={20} />
                  </div>
                  <div
                    className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors ${
                      exportType === 'zip-package'
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-300 dark:border-slate-700'
                    }`}
                  >
                    {exportType === 'zip-package' && <Check size={12} strokeWidth={3} />}
                  </div>
                </div>

                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm text-slate-900 dark:text-white">
                      Web Package Archive
                    </span>
                    <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-purple-500/10 text-purple-600 dark:text-purple-400">
                      .zip
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                    Includes <code className="text-blue-500 font-mono">index.html</code>, structured JSON manifest, and deployment guide for web servers.
                  </p>
                </div>

                <div className="mt-auto pt-2 flex flex-wrap gap-1.5">
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                    Intranet / LMS
                  </span>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                    Streaming ZIP
                  </span>
                </div>
              </button>
            </div>
          </section>

          {/* Engine & Player Options */}
          <section className="space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              2. Runtime & Compression Settings
            </h2>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-5">
              {/* Theme Mode Segmented Control */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Default Player Theme
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Initial color scheme when learners launch the exported course.
                  </p>
                </div>
                <div className="inline-flex gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl self-start sm:self-auto">
                  {[
                    { id: 'auto' as const, label: 'System', icon: Monitor },
                    { id: 'dark' as const, label: 'Dark', icon: Moon },
                    { id: 'light' as const, label: 'Light', icon: Sun },
                  ].map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      disabled={isExporting}
                      onClick={() => setPlayerTheme(id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer disabled:opacity-50 ${
                        playerTheme === id
                          ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      <Icon size={13} />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Feature Toggles */}
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                <ToggleRow
                  icon={<Award size={16} className="text-amber-500" />}
                  title="Certificate of Completion"
                  description="Include verifiable offline QR code and Print-to-PDF award screen upon course completion."
                  checked={includeCertificate}
                  onChange={setIncludeCertificate}
                  disabled={isExporting}
                />
                <ToggleRow
                  icon={<Compass size={16} className="text-blue-500" />}
                  title="Free Stepper Navigation"
                  description="Allow learners to jump freely between unlocked lessons and modules in the sidebar."
                  checked={allowFreeNavigation}
                  onChange={setAllowFreeNavigation}
                  disabled={isExporting}
                />
                <ToggleRow
                  icon={<Sparkles size={16} className="text-emerald-500" />}
                  title="Smart Image Compression"
                  badge="Saves 50–70%"
                  description="Downscales oversized 4K images to 1080p in Rust while preserving PNG transparency and SVGs."
                  checked={optimizeMedia}
                  onChange={setOptimizeMedia}
                  disabled={isExporting}
                />
              </div>
            </div>
          </section>
        </div>

        {/* RIGHT COLUMN: Build Manifest, Pipeline & Action */}
        <div className="lg:col-span-5 space-y-4 lg:sticky lg:top-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-5">
            {/* Manifest Header */}
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div className="min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <FileCode2 size={12} className="text-blue-500" />
                  <span>Build Manifest</span>
                </div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white truncate mt-1">
                  {compiledProject.title || 'Untitled Project'}
                </h3>
                {compiledProject.description && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 mt-0.5">
                    {compiledProject.description}
                  </p>
                )}
              </div>
            </div>

            {/* Key Metric Tiles */}
            <div className="grid grid-cols-3 gap-2.5">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800">
                <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-400">
                  <Layers size={11} className="text-blue-500" />
                  <span>Steps</span>
                </div>
                <div className="text-lg font-black text-slate-900 dark:text-white mt-1">
                  {totalSteps}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800">
                <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-400">
                  <Film size={11} className="text-indigo-500" />
                  <span>Media</span>
                </div>
                <div className="text-lg font-black text-slate-900 dark:text-white mt-1">
                  {mediaItems.length}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800">
                <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-400">
                  <BrainCircuit size={11} className="text-amber-500" />
                  <span>Quizzes</span>
                </div>
                <div className="text-lg font-black text-slate-900 dark:text-white mt-1">
                  {quizSteps}
                </div>
              </div>
            </div>

            {/* Pre-flight Checklist */}
            <div className="space-y-2 pt-1">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Pre-flight Checks
              </div>
              <ul className="space-y-2 text-xs">
                <li className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                  <span className="flex items-center gap-2">
                    <CheckCircle2 size={14} className={currentProject ? 'text-emerald-500' : 'text-slate-400'} />
                    Active Course Project
                  </span>
                  <span className="font-semibold text-[11px] text-slate-400">
                    {currentProject ? 'Loaded' : 'None'}
                  </span>
                </li>
                <li className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                  <span className="flex items-center gap-2">
                    <CheckCircle2 size={14} className={totalSteps > 0 ? 'text-emerald-500' : 'text-slate-400'} />
                    Timeline Content
                  </span>
                  <span className="font-semibold text-[11px] text-slate-400">
                    {totalSteps > 0 ? `${totalSteps} ready` : 'Empty'}
                  </span>
                </li>
                <li className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                  <span className="flex items-center gap-2">
                    <ShieldCheck size={14} className="text-blue-500" />
                    Offline Runtime Bundle
                  </span>
                  <span className="font-semibold text-[11px] text-emerald-600 dark:text-emerald-400">
                    Zero CDN
                  </span>
                </li>
                <li className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                  <span className="flex items-center gap-2">
                    <Award size={14} className={includeCertificate ? 'text-amber-500' : 'text-slate-400'} />
                    QR Completion Certificate
                  </span>
                  <span className="font-semibold text-[11px] text-slate-400">
                    {includeCertificate ? 'Included' : 'Disabled'}
                  </span>
                </li>
              </ul>
            </div>

            {/* Live Progress Bar during Export */}
            {isExporting && (
              <div className="p-3.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/60 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-blue-700 dark:text-blue-300 truncate pr-2">
                    {progressStep || 'Building package...'}
                  </span>
                  <span className="font-mono font-bold text-blue-600 dark:text-blue-400 shrink-0">
                    {progressPercent}%
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-blue-200/70 dark:bg-blue-900/60 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-blue-600 to-indigo-500 rounded-full transition-all duration-300"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleCancelExport}
                    className="text-[11px] font-semibold text-slate-500 hover:text-rose-500 transition-colors cursor-pointer"
                  >
                    Cancel Build
                  </button>
                </div>
              </div>
            )}

            {/* Primary Build Button or Empty-State Callout */}
            {isReadyToBuild ? (
              <button
                type="button"
                onClick={handleExport}
                disabled={isExporting}
                className="w-full flex items-center justify-center gap-2.5 px-6 py-3.5 bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 hover:from-blue-700 hover:to-indigo-700 active:scale-[0.99] disabled:opacity-50 text-white rounded-xl font-bold text-sm shadow-lg shadow-blue-500/25 hover:shadow-blue-500/35 transition-all cursor-pointer"
              >
                {isExporting ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    <span>Compiling Course...</span>
                  </>
                ) : (
                  <>
                    <Download size={17} />
                    <span>
                      Build {exportType === 'single-html' ? 'Single-File (.html)' : 'Web Package (.zip)'}
                    </span>
                  </>
                )}
              </button>
            ) : (
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-1">
                <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  {!currentProject ? 'No active project loaded' : 'Your course timeline is empty'}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {!currentProject
                    ? 'Open or create a project from the Dashboard to enable exports.'
                    : 'Add at least one media slide or quiz in the Course Editor before building.'}
                </p>
              </div>
            )}
          </div>

          {/* Success Artifact Card */}
          {exportResult && (
            <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 space-y-3 animate-in fade-in duration-200">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-emerald-500 text-slate-950 flex items-center justify-center shrink-0">
                    <Check size={16} strokeWidth={3} />
                  </div>
                  <div className="min-w-0">
                    <h4 className="font-bold text-xs text-emerald-700 dark:text-emerald-300">
                      Build Completed Successfully
                    </h4>
                    <p
                      className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate mt-0.5"
                      title={exportResult.filePath}
                    >
                      {exportResult.filePath}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setExportResult(null)}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  aria-label="Dismiss"
                >
                  <X size={14} />
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleOpenExported}
                  className="flex-1 flex items-center justify-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-xs transition-all cursor-pointer"
                >
                  <Play size={13} />
                  <span>Open in Browser</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopyPath}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 bg-white dark:bg-slate-900 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-slate-800 text-xs font-bold rounded-xl transition-all cursor-pointer"
                  title="Copy file path"
                >
                  {copiedPath ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copiedPath ? 'Copied' : 'Copy Path'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Error Banner */}
          {errorMessage && (
            <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-semibold flex items-start justify-between gap-2.5">
              <div className="flex items-start gap-2.5">
                <AlertCircle size={16} className="shrink-0 mt-0.5" />
                <span className="leading-relaxed whitespace-pre-line">{errorMessage}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                className="p-1 rounded-lg hover:bg-rose-500/10 cursor-pointer shrink-0"
                aria-label="Dismiss error"
              >
                <X size={14} />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
