// Raster's main process: one instance, one window. Files passed on the
// command line (double-clicked .raster files, "Open with") go to that window.
// `Raster.exe --export …` instead runs the command-line export and exits.
import { app } from 'electron';
import { runCli } from './cli';
import { isCliInvocation } from './cliArgs';
import { queueOpens, registerFileHandlers } from './files';
import { registerFontHandlers } from './fonts';
import { registerStoreHandlers } from './store';
import { setupUpdates } from './updater';
import { createMainWindow, focusMainWindow, getMainWindow, registerWindowHandlers } from './window';

// `electron .` in development adds the app path to argv.
const args = process.argv.slice(app.isPackaged ? 1 : 2);

if (isCliInvocation(args)) {
  // No window, no single-instance lock (build scripts may export in parallel),
  // no dock or taskbar entry.
  void runCli(args).then(
    (code) => app.exit(code),
    () => app.exit(2),
  );
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    queueOpens(argv.slice(1));
    focusMainWindow();
  });

  app.setAppUserModelId('io.github.jisaac007.raster');
  registerFileHandlers();
  registerStoreHandlers();
  registerFontHandlers();
  registerWindowHandlers();

  void app.whenReady().then(() => {
    queueOpens(args);
    setupUpdates(getMainWindow);
    createMainWindow();
  });

  app.on('window-all-closed', () => app.quit());
}
