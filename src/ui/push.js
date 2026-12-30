import { addDevice, removeDevice } from "./api.js";

const REMEMBERED = "engage:device";
const SYSTEMS = [
  ["Windows", "Windows"],
  ["Mac", "macOS"],
  ["Linux", "Linux"],
];

/** Whether this browser can get Engage's notifications. Only Firefox can, because Engage uses only its push service. */
export const canNotify = () =>
  /Firefox\//.test(navigator.userAgent) && "serviceWorker" in navigator && "PushManager" in window;

export const isBlocked = () => Notification.permission === "denied";

function browserName() {
  const system = SYSTEMS.find(([sign]) => navigator.userAgent.includes(sign));
  return system ? `Firefox on ${system[1]}` : "Firefox";
}

const subscription = async () =>
  (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) ?? null;

/**
 * This browser's id among the devices, or null when it isn't getting notifications.
 * @param {{ id: string }[]} devices
 * @returns {Promise<string | null>}
 */
export async function thisDevice(devices) {
  const id = localStorage.getItem(REMEMBERED);
  if (!id || !canNotify() || !devices.some(device => device.id === id)) return null;
  return Notification.permission === "granted" && (await subscription()) ? id : null;
}

/**
 * Asks Firefox's permission, then registers this browser.
 * @param {string} pushKey
 * @returns {Promise<boolean>} false when permission wasn't given
 */
export async function turnOn(pushKey) {
  if ((await Notification.requestPermission()) !== "granted") return false;
  await navigator.serviceWorker.register("/sw.js");
  const { pushManager } = await navigator.serviceWorker.ready;
  await (await pushManager.getSubscription())?.unsubscribe();
  const made = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushKey });
  const { endpoint, keys } = made.toJSON();
  try {
    const { id } = await addDevice({
      name: browserName(),
      endpoint: String(endpoint),
      p256dh: String(keys?.p256dh),
      auth: String(keys?.auth),
    });
    localStorage.setItem(REMEMBERED, id);
  } catch (error) {
    await made.unsubscribe();
    throw error;
  }
  return true;
}

/** @param {string} id this browser's */
export async function turnOff(id) {
  await removeDevice(id);
  localStorage.removeItem(REMEMBERED);
  await (await subscription())?.unsubscribe();
}
