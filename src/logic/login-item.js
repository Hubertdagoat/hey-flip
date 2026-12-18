/**
 * How Flip registers itself to start at Windows login.
 *
 * The app is launched unpackaged: electron.exe, working directory not
 * guaranteed, and the project folder passed as the app path. The Run key
 * must be the electron executable plus that folder, not a bare "electron .".
 */

export function loginItemOptions({ openAtLogin, execPath, appPath, packaged = false }) {
  if (packaged) {
    return {
      openAtLogin: Boolean(openAtLogin),
      path: execPath,
      args: [],
    };
  }
  return {
    openAtLogin: Boolean(openAtLogin),
    path: execPath,
    args: [appPath],
  };
}

function quoteArg(value) {
  const text = String(value ?? "");
  if (text.length === 0 || /[\s"]/.test(text)) return `"${text.replace(/"/g, '\\"')}"`;
  return text;
}

/** The command line Windows stores under HKCU\\...\\Run. */
export function windowsRunCommand({ path, args }) {
  return [quoteArg(path), ...(args || []).map(quoteArg)].join(" ");
}

/**
 * True when that command would start this unpackaged app: electron.exe
 * inside the project, and the project folder as the only argument.
 */
export function loginLaunchLooksRight({ path, args }) {
  const exe = String(path || "").replace(/\//g, "\\");
  const appPath = Array.isArray(args) ? args[0] : "";
  if (!Array.isArray(args) || args.length !== 1 || !appPath) return false;
  if (!/\\electron\.exe$/i.test(exe)) return false;
  const folder = String(appPath).replace(/\//g, "\\").replace(/\\+$/, "");
  const expected = `${folder}\\node_modules\\electron\\dist\\electron.exe`;
  return exe.toLowerCase() === expected.toLowerCase();
}
