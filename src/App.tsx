import { useState, useEffect, lazy, Suspense } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Menu, Sun, Moon, Loader2 } from 'lucide-react';
import Sidebar from './components/Sidebar';
import Dashboard from './components/Dashboard';
import type { TimelineItem } from './components/CourseOrganizer';

// Lazy-load heavier auxiliary route views to drastically improve app initial load & startup performance
const CourseOrganizer = lazy(() => import('./components/CourseOrganizer'));
const QuizBuilder = lazy(() => import('./components/QuizBuilder'));
const CertificateBuilder = lazy(() => import('./components/CertificateBuilder'));
const ExportEngine = lazy(() => import('./components/ExportEngine'));
const SystemSettings = lazy(() => import('./components/SystemSettings'));
const Help = lazy(() => import('./components/Help'));
import AboutDialog from './components/AboutDialog';
import UpdateModal from './components/common/UpdateModal';
import { ProjectData, loadProjectFromPath, saveProject, clearAllMediaRegistries } from './services/projectService';
import { checkForAppUpdate, UpdateCheckResult } from './services/updateService';
import { MediaItem } from './types/media';
import { QuizActivity } from './types/quiz';

const initialSampleMedia: MediaItem[] = [];

const initialSampleQuizzes: QuizActivity[] = [];

const initialProject: ProjectData = {
  id: `proj_${Date.now()}`,
  title: 'Untitled Course Project',
  description: '',
  createdAt: Date.now(),
  lastModified: Date.now(),
  mediaItems: [],
};

const initialSampleTimeline: TimelineItem[] = [];

export default function App() {
  const [activeTab, setActiveTab] = useState('Dashboard');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('theme');
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  });
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [mediaItems, setMediaItems] = useState<MediaItem[]>(initialSampleMedia);
  const [quizActivities, setQuizActivities] = useState<QuizActivity[]>(initialSampleQuizzes);
  const [timeline, setTimeline] = useState<TimelineItem[]>(initialSampleTimeline);
  const [editingQuiz, setEditingQuiz] = useState<QuizActivity | null>(null);
  const [currentProject, setCurrentProject] = useState<ProjectData | null>(null);
  const [isDirty, setIsDirty] = useState<boolean>(false);

  // Track unsaved changes warning before page/window unload
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  // Update Engine State
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [isUpdateModalOpen, setIsUpdateModalOpen] = useState(false);
  const [isCheckingUpdates, setIsCheckingUpdates] = useState(false);

  const handleCheckForUpdates = async () => {
    setIsCheckingUpdates(true);
    try {
      const result = await checkForAppUpdate();
      setUpdateInfo(result);
      setIsUpdateModalOpen(true);
    } catch (err: any) {
      console.warn('Check update error:', err);
      setUpdateInfo({
        available: false,
        error: err?.message || 'Failed to check for updates',
      });
      setIsUpdateModalOpen(true);
    } finally {
      setIsCheckingUpdates(false);
    }
  };

  const handleStartNewProject = () => {
    clearAllMediaRegistries();
    const newProject: ProjectData = {
      id: `proj_${Date.now()}`,
      title: 'New Interactive Lesson Module',
      description: '',
      createdAt: Date.now(),
      lastModified: Date.now(),
      mediaItems: [],
    };
    setCurrentProject(newProject);
    setMediaItems([]);
    setQuizActivities([]);
    setTimeline([]);
    setEditingQuiz(null);
    setActiveTab('Course Editor');
  };

  // Guard active tab if project is closed
  useEffect(() => {
    const projectRequiredTabs = ['Quiz Builder', 'Certificate Builder', 'Course Editor', 'Course Organizer'];
    if (!currentProject && projectRequiredTabs.includes(activeTab)) {
      setActiveTab('Dashboard');
    }
  }, [currentProject, activeTab]);

  // Check if Recall was launched with a .recall project file (e.g. double-clicked in File Explorer)
  useEffect(() => {
    async function checkStartupFile() {
      try {
        const startupPath = await invoke<string | null>('get_cli_startup_file');
        if (startupPath) {
          const loaded = await loadProjectFromPath(startupPath);
          if (loaded) {
            clearAllMediaRegistries();
            setCurrentProject(loaded);
            if (loaded.mediaItems) setMediaItems(loaded.mediaItems);
            if (loaded.quizActivities) setQuizActivities(loaded.quizActivities);
            if (loaded.timeline) setTimeline(loaded.timeline);
            setActiveTab('Course Editor');
          }
        }
      } catch (e) {
        console.warn('Failed to inspect startup file:', e);
      }
    }
    checkStartupFile();
  }, []);

  // Sync dark class on root document and persist
  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [isDarkMode]);

  // Show window only when the React App has mounted and loaded the theme
  useEffect(() => {
    const showWindow = async () => {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        const win = getCurrentWindow();
        await win.show();
      } catch (e) {
        console.warn('Tauri window API not available (not running under Tauri):', e);
      }
    };
    showWindow();
  }, []);

  // Listen to OS / device theme preference changes (if user hasn't explicitly saved a preference)
  useEffect(() => {
    if (!window.matchMedia) return;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleSystemThemeChange = (e: MediaQueryListEvent) => {
      const saved = localStorage.getItem('theme');
      if (!saved) {
        setIsDarkMode(e.matches);
      }
    };
    mediaQuery.addEventListener('change', handleSystemThemeChange);
    return () => mediaQuery.removeEventListener('change', handleSystemThemeChange);
  }, []);

  // Global contextmenu safeguard for WebView2 in desktop environment to prevent native menu freezes
  useEffect(() => {
    const handleGlobalContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput = target && (
        target.tagName === 'INPUT' || 
        target.tagName === 'TEXTAREA' || 
        target.isContentEditable
      );
      if (!isInput) {
        // Prevent default native context menu which causes WebView2 UI freezes
        e.preventDefault();
      }
    };
    window.addEventListener('contextmenu', handleGlobalContextMenu);
    return () => window.removeEventListener('contextmenu', handleGlobalContextMenu);
  }, []);

  const toggleTheme = () => {
    setIsDarkMode(prev => {
      const next = !prev;
      try {
        localStorage.setItem('theme', next ? 'dark' : 'light');
      } catch {}
      return next;
    });
  };

  const handleSaveQuiz = (savedQuiz: QuizActivity) => {
    setQuizActivities(prev => {
      const idx = prev.findIndex(q => q.id === savedQuiz.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = savedQuiz;
        return next;
      }
      return [...prev, savedQuiz];
    });

    // Immediately propagate edits to every occurrence on the timeline
    // (standalone quiz steps, section checkpoints, and final assessments)
    setTimeline(prev => {
      let changed = false;
      const newPoints = savedQuiz.type === 'Essay' ? 0 : (savedQuiz.totalPoints || 10);

      const nextTimeline = prev.map(item => {
        if (item.kind === 'quiz' && item.quiz?.id === savedQuiz.id) {
          changed = true;
          return { ...item, quiz: savedQuiz };
        }

        if (item.kind === 'section' && item.section?.assessmentQuestions) {
          let sectionChanged = false;
          const updatedQuestions = item.section.assessmentQuestions.map(qItem => {
            if (qItem.quizId === savedQuiz.id) {
              sectionChanged = true;
              return {
                ...qItem,
                quizName: savedQuiz.name,
                quizType: savedQuiz.type,
                points: newPoints,
                prompt: savedQuiz.prompt,
              };
            }
            return qItem;
          });
          if (sectionChanged) {
            changed = true;
            const questionTypes = Array.from(new Set<string>(updatedQuestions.map(q => q.quizType)));
            const totalPoints = updatedQuestions.reduce((sum, q) => sum + q.points, 0);
            return {
              ...item,
              section: {
                ...item.section,
                assessmentQuestions: updatedQuestions,
                questionTypes,
                totalAssessmentPoints: totalPoints || 30,
              },
            };
          }
        }

        if (item.kind === 'final_assessment' && item.finalAssessment?.assessmentQuestions) {
          let finalChanged = false;
          const updatedQuestions = item.finalAssessment.assessmentQuestions.map(qItem => {
            if (qItem.quizId === savedQuiz.id) {
              finalChanged = true;
              return {
                ...qItem,
                quizName: savedQuiz.name,
                quizType: savedQuiz.type,
                points: newPoints,
                prompt: savedQuiz.prompt,
              };
            }
            return qItem;
          });
          if (finalChanged) {
            changed = true;
            const questionTypes = Array.from(new Set<string>(updatedQuestions.map(q => q.quizType)));
            const totalPoints = updatedQuestions.reduce((sum, q) => sum + q.points, 0);
            return {
              ...item,
              finalAssessment: {
                ...item.finalAssessment,
                assessmentQuestions: updatedQuestions,
                questionTypes,
                totalAssessmentPoints: totalPoints || 50,
              },
            };
          }
        }

        return item;
      });

      return changed ? nextTimeline : prev;
    });

    setIsDirty(true);
    if (currentProject) {
      setCurrentProject(prev => prev ? ({
        ...prev,
        lastModified: Date.now(),
      }) : null);
    }
  };

  const handleOpenQuizEditor = (quiz: QuizActivity) => {
    setEditingQuiz(quiz);
    setActiveTab('Quiz Builder');
  };

  const renderContent = () => {
    switch (activeTab) {
      case 'Dashboard':
        return (
          <Dashboard 
            currentProject={currentProject} 
            setCurrentProject={setCurrentProject}
            mediaItems={mediaItems}
            setMediaItems={setMediaItems}
            quizActivities={quizActivities}
            setQuizActivities={setQuizActivities}
            timeline={timeline}
            setTimeline={setTimeline}
            onStartNewProject={handleStartNewProject}
            onNavigateToTab={(tab) => setActiveTab(tab)}
          />
        );
      case 'Course Editor':
      case 'Course Organizer':
        return (
          <CourseOrganizer 
            mediaItems={mediaItems} 
            setMediaItems={setMediaItems}
            quizActivities={quizActivities}
            setQuizActivities={setQuizActivities}
            timeline={timeline}
            setTimeline={setTimeline}
            onOpenQuizEditor={handleOpenQuizEditor}
            courseTitle={currentProject?.title}
            courseId={currentProject?.id}
            currentProject={currentProject}
            setCurrentProject={setCurrentProject}
            onNavigateToExport={() => setActiveTab('Export Engine')}
          />
        );
      case 'Quiz Builder':
        return (
          <QuizBuilder 
            editingQuiz={editingQuiz}
            onSaveQuiz={handleSaveQuiz}
            onClearEditingQuiz={() => setEditingQuiz(null)}
            onNavigateToCourse={() => setActiveTab('Course Editor')}
          />
        );
      case 'Certificate Builder':
        return (
          <CertificateBuilder 
            currentProject={currentProject} 
            onUpdateProject={setCurrentProject} 
          />
        );
      case 'Export Engine':
        return (
          <ExportEngine 
            currentProject={currentProject} 
            mediaItems={mediaItems} 
            quizActivities={quizActivities} 
            timeline={timeline} 
            isDarkMode={isDarkMode}
          />
        );
      case 'System Settings':
        return (
          <SystemSettings 
            isDarkMode={isDarkMode} 
            toggleTheme={toggleTheme} 
            onCheckForUpdates={handleCheckForUpdates}
            isCheckingUpdates={isCheckingUpdates}
          />
        );
      case 'Help':
        return <Help />;
      default:
        return (
          <div className="border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl p-12 text-center text-slate-500 dark:text-slate-400">
            <p>This is the {activeTab} view.</p>
          </div>
        );
    }
  };

  return (
    <div className="flex flex-col md:flex-row h-screen bg-white dark:bg-slate-950 transition-colors duration-300 overflow-x-auto overflow-y-hidden">
      {/* Mobile Top Navigation Header */}
      <header className="flex md:hidden items-center justify-between px-4 py-3 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0 z-30">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setIsMobileMenuOpen(true)}
            className="p-2 -ml-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 transition cursor-pointer"
            aria-label="Open menu"
          >
            <Menu size={22} />
          </button>
          <div className="flex flex-col">
            <div className="flex items-center gap-1.5">
              <span className="font-bold text-slate-900 dark:text-white text-base tracking-tight leading-tight">Recall</span>
              {isDirty && (
                <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" title="Unsaved changes" />
              )}
            </div>
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{activeTab}</span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={toggleTheme}
            className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 transition cursor-pointer"
            aria-label="Toggle theme"
          >
            {isDarkMode ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </div>
      </header>

      {/* Sidebar (Desktop persistent, Mobile sliding drawer) */}
      <Sidebar 
        activeTab={activeTab} 
        setActiveTab={setActiveTab} 
        isDarkMode={isDarkMode}
        toggleTheme={toggleTheme}
        onOpenAbout={() => setIsAboutOpen(true)}
        hasActiveProject={!!currentProject}
        isMobileOpen={isMobileMenuOpen}
        onCloseMobile={() => setIsMobileMenuOpen(false)}
      />

      {/* Main View Area */}
      <main className={`flex-1 h-full p-3 sm:p-4 lg:p-6 overflow-auto flex flex-col min-w-0 transition-colors duration-300 ${
        activeTab === 'Dashboard'
          ? 'bg-linear-to-r from-white via-blue-50/70 to-sky-200/90 dark:from-slate-950 dark:via-slate-900 dark:to-[#0c1a30]'
          : ''
      }`}>
        <div className="flex-1 h-full flex flex-col min-h-0">
          <Suspense fallback={
            <div className="flex-1 flex items-center justify-center p-8 text-slate-400">
              <Loader2 className="w-8 h-8 animate-spin text-blue-500" />
            </div>
          }>
            {renderContent()}
          </Suspense>
        </div>
      </main>

      <AboutDialog 
        isOpen={isAboutOpen} 
        onClose={() => setIsAboutOpen(false)} 
        onCheckForUpdates={handleCheckForUpdates}
      />

      <UpdateModal
        isOpen={isUpdateModalOpen}
        onClose={() => setIsUpdateModalOpen(false)}
        updateInfo={updateInfo}
        onCheckAgain={handleCheckForUpdates}
      />
    </div>
  );
}

