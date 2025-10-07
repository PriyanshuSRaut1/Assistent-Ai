import { globalShortcut, app } from "electron"
import { IShortcutsHelperDeps } from "./main"
import { configHelper } from "./ConfigHelper"

export class ShortcutsHelper {
  private deps: IShortcutsHelperDeps

  constructor(deps: IShortcutsHelperDeps) {
    this.deps = deps
  }

  private adjustOpacity(delta: number): void {
    const mainWindow = this.deps.getMainWindow();
    if (!mainWindow) return;
    
    let currentOpacity = mainWindow.getOpacity();
    let newOpacity = Math.max(0.1, Math.min(1.0, currentOpacity + delta));
    console.log(`Adjusting opacity from ${currentOpacity} to ${newOpacity}`);
    
    mainWindow.setOpacity(newOpacity);
    
    // Save the opacity setting to config without re-initializing the client
    try {
      const config = configHelper.loadConfig();
      config.opacity = newOpacity;
      configHelper.saveConfig(config);
    } catch (error) {
      console.error('Error saving opacity to config:', error);
    }
    
    // If we're making the window visible, also make sure it's shown and interaction is enabled
    if (newOpacity > 0.1 && !this.deps.isVisible()) {
      this.deps.toggleMainWindow();
    }
  }

  public registerGlobalShortcuts(): void {
    // Updated screenshot shortcut to Cmd+Shift+H
    globalShortcut.register("CommandOrControl+Shift+H", async () => {
      const mainWindow = this.deps.getMainWindow()
      if (mainWindow) {
        console.log("Taking screenshot...")
        try {
          const screenshotPath = await this.deps.takeScreenshot()
          const preview = await this.deps.getImagePreview(screenshotPath)
          mainWindow.webContents.send("screenshot-taken", {
            path: screenshotPath,
            preview
          })
        } catch (error) {
          console.error("Error capturing screenshot:", error)
        }
      }
    })

    // Mode switching shortcuts
    globalShortcut.register("CommandOrControl+Shift+1", () => {
      console.log("Command/Ctrl + Shift + 1 pressed. Switching to Coding Mode.")
      this.deps.setMode("coding")
    })

    globalShortcut.register("CommandOrControl+Shift+2", () => {
      console.log("Command/Ctrl + Shift + 2 pressed. Switching to MCQ Mode.")
      this.deps.setMode("mcq")
    })

    globalShortcut.register("CommandOrControl+Shift+Enter", async () => {
      console.log("Cmd+Shift+Enter pressed - starting processing...")
      try {
        if (!this.deps.processingHelper) {
          console.error("ProcessingHelper not available")
          return
        }
        await this.deps.processingHelper.processScreenshots()
        console.log("Processing completed")
      } catch (error) {
        console.error("Error during processing:", error)
      }
    })

    // Manual model selection shortcuts
    globalShortcut.register("CommandOrControl+Shift+8", async () => {
      console.log("Cmd+Shift+8 pressed - starting processing with Claude Sonnet 4...")
      try {
        if (!this.deps.processingHelper) {
          console.error("ProcessingHelper not available")
          return
        }
        await this.deps.processingHelper.processScreenshotsWithModel("claude-sonnet-4-20250514", "anthropic")
        console.log("Processing completed with Claude Sonnet 4")
      } catch (error) {
        console.error("Error during processing with Claude Sonnet 4:", error)
      }
    })

    globalShortcut.register("CommandOrControl+Shift+7", async () => {
      console.log("Cmd+Shift+7 pressed - starting processing with Claude Opus 4...")
      try {
        if (!this.deps.processingHelper) {
          console.error("ProcessingHelper not available")
          return
        }
        await this.deps.processingHelper.processScreenshotsWithModel("claude-opus-4-20250514", "anthropic")
        console.log("Processing completed with Claude Opus 4")
      } catch (error) {
        console.error("Error during processing with Claude Opus 4:", error)
      }
    })

    globalShortcut.register("CommandOrControl+Shift+R", () => {
      console.log(
        "Command + Shift + R pressed. Canceling requests and resetting queues..."
      )

      // Cancel ongoing API requests
      this.deps.processingHelper?.cancelOngoingRequests()

      // Clear both screenshot queues
      this.deps.clearQueues()

      console.log("Cleared queues.")

      // Update the view state to 'queue'
      this.deps.setView("queue")

      // Notify renderer process to switch view to 'queue'
      const mainWindow = this.deps.getMainWindow()
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("reset-view")
        mainWindow.webContents.send("reset")
      }
    })

    // New shortcuts for moving the window
    globalShortcut.register("CommandOrControl+Left", () => {
      console.log("Command/Ctrl + Left pressed. Moving window left.")
      this.deps.moveWindowLeft()
    })

    globalShortcut.register("CommandOrControl+Right", () => {
      console.log("Command/Ctrl + Right pressed. Moving window right.")
      this.deps.moveWindowRight()
    })

    globalShortcut.register("CommandOrControl+Down", () => {
      console.log("Command/Ctrl + down pressed. Moving window down.")
      this.deps.moveWindowDown()
    })

    globalShortcut.register("CommandOrControl+Up", () => {
      console.log("Command/Ctrl + Up pressed. Moving window Up.")
      this.deps.moveWindowUp()
    })

    globalShortcut.register("CommandOrControl+Shift+B", () => {
      console.log("Command/Ctrl + Shift + B pressed. Toggling window visibility.")
      this.deps.toggleMainWindow()
    })

    globalShortcut.register("CommandOrControl+Shift+Q", () => {
      console.log("Command/Ctrl + Shift + Q pressed. Resetting opacity and quitting application.")
      
      // Reset opacity to 1 in the config
      try {
        const config = configHelper.loadConfig();
        config.opacity = 1.0;
        configHelper.saveConfig(config);
        console.log("Opacity reset to 1.0 in config")
        
        // Also set the window opacity to 1 if window exists
        const mainWindow = this.deps.getMainWindow();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.setOpacity(1.0);
        }
      } catch (error) {
        console.error('Error resetting opacity before quit:', error);
      }
      
      // Quit the application
      app.quit()
    })

    // Adjust opacity shortcuts
    globalShortcut.register("CommandOrControl+[", () => {
      console.log("Command/Ctrl + [ pressed. Decreasing opacity.")
      this.adjustOpacity(-0.1)
    })

    globalShortcut.register("CommandOrControl+]", () => {
      console.log("Command/Ctrl + ] pressed. Increasing opacity.")
      this.adjustOpacity(0.1)
    })
    
    // Zoom controls
    globalShortcut.register("CommandOrControl+-", () => {
      console.log("Command/Ctrl + - pressed. Zooming out.")
      const mainWindow = this.deps.getMainWindow()
      if (mainWindow) {
        const currentZoom = mainWindow.webContents.getZoomLevel()
        mainWindow.webContents.setZoomLevel(currentZoom - 0.5)
      }
    })
    
    globalShortcut.register("CommandOrControl+0", () => {
      console.log("Command/Ctrl + 0 pressed. Resetting zoom.")
      const mainWindow = this.deps.getMainWindow()
      if (mainWindow) {
        mainWindow.webContents.setZoomLevel(0)
      }
    })
    
    globalShortcut.register("CommandOrControl+=", () => {
      console.log("Command/Ctrl + = pressed. Zooming in.")
      const mainWindow = this.deps.getMainWindow()
      if (mainWindow) {
        const currentZoom = mainWindow.webContents.getZoomLevel()
        mainWindow.webContents.setZoomLevel(currentZoom + 0.5)
      }
    })
    
    // Delete last screenshot shortcut
    globalShortcut.register("CommandOrControl+Shift+D", () => {
      console.log("Command/Ctrl + Shift + D pressed. Deleting last screenshot.")
      const mainWindow = this.deps.getMainWindow()
      if (mainWindow) {
        // Send an event to the renderer to delete the last screenshot
        mainWindow.webContents.send("delete-last-screenshot")
      }
    })
    
    // Language change shortcut
    globalShortcut.register("CommandOrControl+Shift+.", () => {
      console.log("Command/Ctrl + Shift + . pressed. Changing language.")
      const mainWindow = this.deps.getMainWindow()
      if (mainWindow) {
        // Send an event to the renderer to change language
        mainWindow.webContents.send("change-language")
      }
    })
    
    // Logout shortcut
    globalShortcut.register("CommandOrControl+Shift+L", () => {
      console.log("Command/Ctrl + Shift + L pressed. Logging out.")
      const mainWindow = this.deps.getMainWindow()
      if (mainWindow) {
        // Send an event to the renderer to logout
        mainWindow.webContents.send("logout")
      }
    })

    // Copy solution shortcut
    globalShortcut.register("CommandOrControl+Shift+C", () => {
      console.log("Command/Ctrl + Shift + C pressed. Copying solution.")
      const mainWindow = this.deps.getMainWindow()
      if (mainWindow) {
        // Send an event to the renderer to copy solution
        mainWindow.webContents.send("copy-solution")
      }
    })
    
    // Unregister shortcuts when quitting
    app.on("will-quit", () => {
      globalShortcut.unregisterAll()
    })
  }
}
