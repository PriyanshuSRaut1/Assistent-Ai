@echo off
echo === Interview Strike - Invisible Edition (No Paywall) ===
echo.
echo IMPORTANT: This app is designed to be INVISIBLE by default!
echo Use the keyboard shortcuts to control it:
echo.
echo - Toggle Visibility: Ctrl+Shift+B (or Cmd+Shift+B on Mac)
echo - Take Screenshot: Ctrl+Shift+H
echo - Process Screenshots: Ctrl+Shift+Enter
echo - Switch to Coding Mode: Ctrl+Shift+1
echo - Switch to MCQ Mode: Ctrl+Shift+2
echo - Move Window: Ctrl+Arrows (Left/Right/Up/Down)
echo - Adjust Opacity: Ctrl+[ (decrease) / Ctrl+] (increase)
echo - Start Over: Ctrl+Shift+R
echo - Quit App: Ctrl+Shift+Q
echo.
echo When you press Ctrl+Shift+B, the window will toggle between visible and invisible.
echo Use Ctrl+Shift+1 for Coding Mode (problem solving) or Ctrl+Shift+2 for MCQ Mode (multiple choice questions).
echo If movement shortcuts aren't working, try making the window visible first with Ctrl+Shift+B.
echo.

cd /D "%~dp0"

echo === Step 1: Creating required directories... ===
mkdir "%APPDATA%\interview-coder-v1\temp" 2>nul
mkdir "%APPDATA%\interview-coder-v1\cache" 2>nul
mkdir "%APPDATA%\interview-coder-v1\screenshots" 2>nul
mkdir "%APPDATA%\interview-coder-v1\extra_screenshots" 2>nul

echo === Step 2: Cleaning previous builds... ===
echo Removing old build files to ensure a fresh start...
rmdir /s /q dist dist-electron 2>nul
del /q .env 2>nul

echo === Step 3: Building application... ===
echo This may take a moment...
call npm run build

echo === Step 4: Launching in stealth mode... ===
echo Remember: Ctrl+Shift+B to make it visible, Ctrl+[ and Ctrl+] to adjust opacity!
echo Mode shortcuts: Ctrl+Shift+1 (Coding) | Ctrl+Shift+2 (MCQ)
echo.
set NODE_ENV=production
start /B cmd /c "npx electron ./dist-electron/main.js"

echo App is now running invisibly! Press Ctrl+Shift+B to make it visible.
echo.
echo If you encounter any issues:
echo 1. Make sure you've installed dependencies with 'npm install'
echo 2. Press Ctrl+Shift+B multiple times to toggle visibility
echo 3. Check Task Manager to verify the app is running