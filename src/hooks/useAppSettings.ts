import { useState, useCallback, useEffect } from 'react';
import {
  loadSettings,
  saveSettings,
  resetSettings,
  sanitizeSettings,
  type MetaMergeSettings,
} from '../utils/settingsStorage';

export function useAppSettings() {
  const [settings, setSettings] = useState<MetaMergeSettings>(() => loadSettings());

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  const updateGeneral = useCallback((patch: Partial<MetaMergeSettings['general']>) => {
    setSettings((prev) =>
      sanitizeSettings({
        ...prev,
        general: { ...prev.general, ...patch },
      })
    );
  }, []);

  const updateCompare = useCallback((patch: Partial<MetaMergeSettings['compare']>) => {
    setSettings((prev) =>
      sanitizeSettings({
        ...prev,
        compare: { ...prev.compare, ...patch },
      })
    );
  }, []);

  const updateFolder = useCallback((patch: Partial<MetaMergeSettings['folder']>) => {
    setSettings((prev) =>
      sanitizeSettings({
        ...prev,
        folder: { ...prev.folder, ...patch },
      })
    );
  }, []);

  const updatePrediff = useCallback((patch: Partial<MetaMergeSettings['prediff']>) => {
    setSettings((prev) =>
      sanitizeSettings({
        ...prev,
        prediff: { ...prev.prediff, ...patch },
      })
    );
  }, []);

  const updatePlugins = useCallback((patch: Partial<MetaMergeSettings['plugins']>) => {
    setSettings((prev) =>
      sanitizeSettings({
        ...prev,
        plugins: { ...prev.plugins, ...patch },
      })
    );
  }, []);

  const updateEditor = useCallback((patch: Partial<MetaMergeSettings['editor']>) => {
    setSettings((prev) =>
      sanitizeSettings({
        ...prev,
        editor: { ...prev.editor, ...patch },
      })
    );
  }, []);

  const replaceSettings = useCallback((next: MetaMergeSettings) => {
    setSettings(sanitizeSettings(next));
  }, []);

  const handleResetSettings = useCallback(() => {
    const defaults = resetSettings();
    setSettings(defaults);
  }, []);

  return {
    settings,
    updateGeneral,
    updateCompare,
    updateFolder,
    updatePrediff,
    updatePlugins,
    updateEditor,
    replaceSettings,
    resetSettings: handleResetSettings,
  };
}
