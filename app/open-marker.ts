/**
 * Whether the vault was signed into in this window since it was opened (D49).
 * sessionStorage lives as long as the tab or the installed app's window, so
 * closing the app or the browser forgets it; the cookie alone does not.
 */
const KEY = "safehouse-open";
const CHANNEL = "safehouse-tabs";

export function isOpen() {
  try {
    return window.sessionStorage.getItem(KEY) === "1";
  } catch {
    return true; // storage refused: the other locks still apply
  }
}

export function markOpen() {
  try {
    window.sessionStorage.setItem(KEY, "1");
  } catch {
    /* storage refused */
  }
  answer();
}

let answering = false;
/** Answer a new tab asking whether the vault is already open here. Once per page. */
export function answer() {
  if (answering || typeof BroadcastChannel === "undefined") return;
  answering = true;
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (e) => {
    if (e.data === "open?" && isOpen()) channel.postMessage("open");
  };
}

/** Asks the vault's other tabs; true if one that is signed in answers within 400 ms. */
export function otherTabOpen(): Promise<boolean> {
  if (typeof BroadcastChannel === "undefined") return Promise.resolve(false);
  return new Promise((done) => {
    const channel = new BroadcastChannel(CHANNEL);
    const finish = (answer: boolean) => {
      window.clearTimeout(timer);
      channel.close();
      done(answer);
    };
    const timer = window.setTimeout(() => finish(false), 400);
    channel.onmessage = (e) => e.data === "open" && finish(true);
    channel.postMessage("open?");
  });
}
