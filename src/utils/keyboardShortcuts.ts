// Utility functions for handling keyboard shortcuts in the renderer process

/**
 * Sets up listeners for global keyboard shortcuts sent from the main process
 * @param currentLanguage Current selected language
 * @param setLanguage Function to update language state
 * @param handleSignOut Function to handle logout
 */
export const setupKeyboardShortcutListeners = (
  currentLanguage: string,
  setLanguage: (language: string) => void,
  handleSignOut: () => void
) => {
  // List of supported languages - Curated selection
  const languages = [
    "python",
    "javascript", 
    "java", 
    "golang", 
    "cpp", 
    "swift", 
    "kotlin", 
    "ruby",
    "sql",
    "mysql",
    "postgresql",
    "pandas",
    "mongodb"
  ];

  // Handle language change shortcut (Cmd+Shift+.)
  const handleLanguageChange = () => {
    const currentIndex = languages.indexOf(currentLanguage);
    const nextIndex = (currentIndex + 1) % languages.length;
    const newLanguage = languages[nextIndex];
    
    // Update language in state
    setLanguage(newLanguage);
    
    // Save to config
    window.electronAPI.updateConfig({ language: newLanguage })
      .then(() => {
        // Update global language variable
        window.__LANGUAGE__ = newLanguage;
        console.log(`Language changed to ${newLanguage}`);
      })
      .catch((error: any) => {
        console.error("Error updating language:", error);
      });
  };

  // Set up listeners
  const unsubscribeLanguageChange = window.electronAPI.onChangeLanguage(handleLanguageChange);
  const unsubscribeLogout = window.electronAPI.onLogout(handleSignOut);

  // Return cleanup function
  return () => {
    unsubscribeLanguageChange();
    unsubscribeLogout();
  };
};
