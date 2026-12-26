import { useState, useRef, useEffect, useCallback } from 'react';

export interface UseQuizUndoRedoOptions {
  maxHistory?: number;
  debounceMs?: number;
}

function safeClone<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      // Fallback to JSON clone if value contains non-cloneable fields
    }
  }
  return JSON.parse(JSON.stringify(value));
}

export function useQuizUndoRedo<T>(
  currentState: T,
  onApplyState: (state: T) => void,
  options?: UseQuizUndoRedoOptions
) {
  // Cap default history to 25 snapshots to keep RAM low on image-heavy quizzes (e.g. ClickAnImage)
  const maxHistory = options?.maxHistory ?? 25;
  const debounceMs = options?.debounceMs ?? 400;

  const undoStackRef = useRef<T[]>([]);
  const redoStackRef = useRef<T[]>([]);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  const lastCommittedStateRef = useRef<T>(safeClone(currentState));
  const lastCommittedSerializedRef = useRef<string>(JSON.stringify(currentState));
  const debounceTimerRef = useRef<any>(null);
  const isApplyingHistoryRef = useRef<boolean>(false);

  // Immediately push previous state to undo stack before a major discrete action
  const recordSnapshot = useCallback((stateToRecord: T) => {
    if (isApplyingHistoryRef.current) return;
    try {
      const serialized = JSON.stringify(stateToRecord);
      if (serialized === lastCommittedSerializedRef.current) return;

      undoStackRef.current.push(lastCommittedStateRef.current);
      if (undoStackRef.current.length > maxHistory) {
        undoStackRef.current.shift();
      }
      redoStackRef.current = [];
      lastCommittedStateRef.current = safeClone(stateToRecord);
      lastCommittedSerializedRef.current = serialized;
      setCanUndo(true);
      setCanRedo(false);
    } catch {
      // ignore serialization errors
    }
  }, [maxHistory]);

  // Track state changes with debounced serialization so typing never blocks the main thread
  useEffect(() => {
    if (isApplyingHistoryRef.current) {
      isApplyingHistoryRef.current = false;
      return;
    }

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = setTimeout(() => {
      try {
        const serialized = JSON.stringify(currentState);
        if (serialized === lastCommittedSerializedRef.current) return;

        undoStackRef.current.push(lastCommittedStateRef.current);
        if (undoStackRef.current.length > maxHistory) {
          undoStackRef.current.shift();
        }
        redoStackRef.current = [];
        lastCommittedStateRef.current = safeClone(currentState);
        lastCommittedSerializedRef.current = serialized;
        setCanUndo(true);
        setCanRedo(false);
      } catch {
        // ignore serialization errors
      }
    }, debounceMs);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [currentState, debounceMs, maxHistory]);

  const handleUndo = useCallback(() => {
    if (undoStackRef.current.length === 0) return;

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    const previousState = undoStackRef.current.pop()!;
    redoStackRef.current.push(safeClone(currentState));

    lastCommittedStateRef.current = previousState;
    lastCommittedSerializedRef.current = JSON.stringify(previousState);
    isApplyingHistoryRef.current = true;

    setCanUndo(undoStackRef.current.length > 0);
    setCanRedo(true);

    onApplyState(safeClone(previousState));
  }, [currentState, onApplyState]);

  const handleRedo = useCallback(() => {
    if (redoStackRef.current.length === 0) return;

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    const nextState = redoStackRef.current.pop()!;
    undoStackRef.current.push(safeClone(currentState));

    lastCommittedStateRef.current = nextState;
    lastCommittedSerializedRef.current = JSON.stringify(nextState);
    isApplyingHistoryRef.current = true;

    setCanUndo(true);
    setCanRedo(redoStackRef.current.length > 0);

    onApplyState(safeClone(nextState));
  }, [currentState, onApplyState]);

  // Global Keyboard shortcuts: Ctrl+Z for Undo, Ctrl+Y / Ctrl+Shift+Z / ⌘Shift+Z for Redo
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isMac = typeof navigator !== 'undefined' && navigator.platform.toUpperCase().indexOf('MAC') >= 0;
      const modifier = isMac ? e.metaKey : e.ctrlKey;

      if (!modifier) return;

      if (e.key === 'z' || e.key === 'Z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      } else if (e.key === 'y' || e.key === 'Y') {
        e.preventDefault();
        handleRedo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleUndo, handleRedo]);

  return {
    canUndo,
    canRedo,
    handleUndo,
    handleRedo,
    recordSnapshot,
  };
}
