/**
 * The recorder window needs the microphone. Flip grants that to its own
 * windows and refuses everything else. On Windows you also have to allow
 * desktop apps under Settings > Privacy & security > Microphone.
 */

import { session } from "electron";

const ALLOWED = new Set(["media", "audioCapture", "mediaKeySystem", "display-capture"]);

export function installPermissions() {
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => {
    callback(ALLOWED.has(permission));
  });
  session.defaultSession.setPermissionCheckHandler((_contents, permission) => ALLOWED.has(permission));
}
