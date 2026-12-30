/**
 * What the Android app says about the phone it's on. `isLimited` means Android ends the connection while it sleeps.
 * @typedef {{ id: string | null, isBlocked: boolean, isLimited: boolean, error: string | null }} Phone
 */

/** @type {{ read(): Promise<Phone>, turnOn(): Promise<Phone>, turnOff(): Promise<Phone> } | undefined} */
const app = Reflect.get(window, "engagePhone");

/** Whether this page is open in Engage's Android app. */
export const isApp = app !== undefined;

/** @param {Promise<Phone> | undefined} answer @param {string} otherwise */
async function answered(answer, otherwise) {
  const phone = await answer;
  if (!phone || phone.error) throw new Error(otherwise);
  return phone;
}

/**
 * This phone, or null outside the app. Its id is null unless Engage still has it among the devices.
 * @param {{ id: string }[]} devices
 */
export async function thisPhone(devices) {
  if (!app) return null;
  const phone = await app.read();
  return { ...phone, id: devices.some(({ id }) => id === phone.id) ? phone.id : null };
}

/**
 * Registers this phone if it isn't already, and asks Android for whatever is still missing.
 * @param {boolean} isRegistered
 */
export async function turnOnPhone(isRegistered) {
  if (!isRegistered) await turnOffPhone();
  return answered(app?.turnOn(), "Couldn't turn them on: check the phone's connection, then try again.");
}

export const turnOffPhone = () =>
  answered(app?.turnOff(), "Couldn't turn them off: check the phone's connection, then try again.");
