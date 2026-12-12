const CECON_VENDOR_ID = 0x067b;
const CECON_PRODUCT_ID = 0x23a3;
const DEFAULT_BAUD_RATE = 9600;

type SerialPortLike = {
  readable: ReadableStream<Uint8Array> | null;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  getInfo(): { usbVendorId?: number; usbProductId?: number };
  writable: WritableStream<Uint8Array> | null;
};

type SerialLike = {
  getPorts(): Promise<SerialPortLike[]>;
  requestPort(options: {
    filters: Array<{ usbVendorId: number; usbProductId: number }>;
  }): Promise<SerialPortLike>;
};

declare global {
  interface Navigator {
    serial?: SerialLike;
  }
}

let activePort: SerialPortLike | null = null;
let activePathOpen = false;
let writeQueue = Promise.resolve();

const getSerial = () => {
  if (typeof navigator === 'undefined' || !navigator.serial) {
    throw new Error('Customer display setup requires Chrome or Edge with Web Serial enabled.');
  }
  return navigator.serial;
};

const isCecon = (port: SerialPortLike) => {
  const info = port.getInfo();
  return info.usbVendorId === CECON_VENDOR_ID && info.usbProductId === CECON_PRODUCT_ID;
};

const pad = (value: string) => value.slice(0, 20).padEnd(20, ' ');

const buildVfdMessage = (lines: string[]) => {
  const encoder = new TextEncoder();
  const bytes = [0x1b, 0x40, 0x0c];
  for (const [index, text] of [lines[0] || '', lines[1] || ''].entries()) {
    const encoded = encoder.encode(pad(text));
    bytes.push(0x1b, 0x51, index === 0 ? 0x41 : 0x42, ...encoded, 0x0d);
  }
  return new Uint8Array(bytes);
};

const ensureOpen = async (port: SerialPortLike) => {
  if (activePort !== port || !activePathOpen) {
    if (activePort && activePathOpen) {
      await activePort.close().catch(() => undefined);
    }
    await port.open({ baudRate: DEFAULT_BAUD_RATE });
    activePort = port;
    activePathOpen = true;
  }
  return port;
};

export const connectCustomerDisplay = async () => {
  const port = await getSerial().requestPort({
    filters: [{ usbVendorId: CECON_VENDOR_ID, usbProductId: CECON_PRODUCT_ID }],
  });
  await ensureOpen(port);
  return port.getInfo();
};

export const connectPreviouslyApprovedCustomerDisplay = async () => {
  const port = (await getSerial().getPorts()).find(isCecon);
  if (!port) return null;
  await ensureOpen(port);
  return port;
};

const writeCustomerDisplayNow = async (lines: string[]) => {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      let port = activePort;
      if (!port || !port.writable) {
        await activePort?.close().catch(() => undefined);
        activePort = null;
        activePathOpen = false;
        port = await connectPreviouslyApprovedCustomerDisplay();
      }
      if (!port) return false;
      await ensureOpen(port);
      if (!port.writable) throw new Error('The customer display USB port is not writable.');
      const writer = port.writable.getWriter();
      try {
        await writer.write(buildVfdMessage(lines));
      } finally {
        writer.releaseLock();
      }
      return true;
    } catch (error) {
      await activePort?.close().catch(() => undefined);
      activePort = null;
      activePathOpen = false;
      if (attempt === 1) throw error;
    }
  }
  return false;
};

export const writeCustomerDisplay = (lines: string[]) => {
  const operation = writeQueue.then(() => writeCustomerDisplayNow(lines));
  writeQueue = operation.then(() => undefined, () => undefined);
  return operation;
};

export const testCustomerDisplay = () => writeCustomerDisplay(['TOVAPOS DISPLAY', 'TEST SUCCESS']);

export const customerDisplaySupport = () =>
  typeof navigator !== 'undefined' && Boolean(navigator.serial);
