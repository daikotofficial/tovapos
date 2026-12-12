#!/usr/bin/env node
import http from 'node:http';
import crypto from 'node:crypto';
import { SerialPort } from 'serialport';

const port = Number(process.env.TOVAPOS_DISPLAY_PORT || 4320);
const baudRate = Number(process.env.TOVAPOS_DISPLAY_BAUD || 9600);
const vendorId = String(process.env.TOVAPOS_DISPLAY_VENDOR_ID || '067b').toLowerCase();
const productId = String(process.env.TOVAPOS_DISPLAY_PRODUCT_ID || '23a3').toLowerCase();
const token = process.env.TOVAPOS_DISPLAY_TOKEN || crypto.randomBytes(24).toString('hex');
const allowedOrigin = process.env.TOVAPOS_WEB_ORIGIN || '';

const esc = 0x1b;
const command = (line, text) =>
  Buffer.concat([
    Buffer.from([esc, 0x51, line === 1 ? 0x41 : 0x42]),
    Buffer.from(text.slice(0, 20).padEnd(20, ' '), 'ascii'),
    Buffer.from([0x0d]),
  ]);

const profiles = {
  'cecon-vfd-esc-q': (lines) =>
    Buffer.concat([
      Buffer.from([esc, 0x40, 0x0c]),
      command(1, lines[0] || ''),
      command(2, lines[1] || ''),
    ]),
};

const getDevices = async () =>
  (await SerialPort.list()).map((device) => ({
    path: device.path,
    manufacturer: device.manufacturer || null,
    serialNumber: device.serialNumber || null,
    vendorId: device.vendorId || null,
    productId: device.productId || null,
    isCandidate:
      String(device.vendorId || '').toLowerCase() === vendorId &&
      String(device.productId || '').toLowerCase() === productId,
  }));

const findDevice = async (requestedPath) => {
  const devices = await getDevices();
  return (
    devices.find((device) =>
      requestedPath ? device.path === requestedPath : device.isCandidate
    ) || null
  );
};

const readBody = (request) =>
  new Promise((resolve, reject) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
      if (body.length > 64 * 1024) reject(new Error('Request too large'));
    });
    request.on('end', () => resolve(body ? JSON.parse(body) : {}));
    request.on('error', reject);
  });

const reply = (response, status, body, origin = '') => {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  if (origin && (!allowedOrigin || origin === allowedOrigin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Headers'] = 'Content-Type, X-TOVAPOS-Display-Token';
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers.Vary = 'Origin';
  }
  response.writeHead(status, headers);
  response.end(JSON.stringify(body));
};

const authorize = (request) => {
  const provided = Buffer.from(String(request.headers['x-tovapos-display-token'] || ''));
  const expected = Buffer.from(token);
  return provided.length === expected.length && crypto.timingSafeEqual(provided, expected);
};

const sendToDisplay = async (payload) => {
  const device = await findDevice(payload.path);
  if (!device) throw new Error('No supported customer display was found. Run the setup wizard.');
  const selectedProfile = profiles[payload.profile || 'cecon-vfd-esc-q'];
  if (!selectedProfile) throw new Error('Unsupported customer display profile.');
  const display = new SerialPort({ path: device.path, baudRate, autoOpen: false });
  await new Promise((resolve, reject) =>
    display.open((error) => (error ? reject(error) : resolve()))
  );
  try {
    const lines = Array.isArray(payload.lines)
      ? payload.lines.map((line) => String(line || ''))
      : [];
    await new Promise((resolve, reject) =>
      display.write(selectedProfile(lines), (error) => (error ? reject(error) : resolve()))
    );
    await new Promise((resolve, reject) =>
      display.drain((error) => (error ? reject(error) : resolve()))
    );
  } finally {
    await new Promise((resolve) => display.close(() => resolve()));
  }
  return { device, profile: payload.profile || 'cecon-vfd-esc-q' };
};

http
  .createServer(async (request, response) => {
    const origin = String(request.headers.origin || '');
    try {
      if (request.method === 'OPTIONS') return reply(response, 204, {}, origin);
      if (request.method === 'GET' && request.url === '/health') {
        return reply(
          response,
          200,
          { ok: true, service: 'tovapos-customer-display', version: 1, port, baudRate },
          origin
        );
      }
      if (request.method === 'GET' && request.url === '/devices') {
        return reply(response, 200, { ok: true, devices: await getDevices() }, origin);
      }
      if (request.method !== 'POST' || !['/pair', '/display'].includes(request.url))
        return reply(response, 404, { ok: false }, origin);
      if (!authorize(request))
        return reply(
          response,
          401,
          { ok: false, error: 'Invalid display connector token.' },
          origin
        );
      const payload = await readBody(request);
      if (request.url === '/pair') {
        const device = await findDevice(payload.path);
        if (!device)
          return reply(
            response,
            404,
            { ok: false, error: 'No supported customer display found.' },
            origin
          );
        return reply(
          response,
          200,
          { ok: true, device, profile: 'cecon-vfd-esc-q', baudRate },
          origin
        );
      }
      return reply(response, 200, { ok: true, ...(await sendToDisplay(payload)) }, origin);
    } catch (error) {
      return reply(
        response,
        500,
        { ok: false, error: error instanceof Error ? error.message : 'Display connector failed.' },
        origin
      );
    }
  })
  .listen(port, '127.0.0.1', () => {
    console.log(`TOVAPOS customer-display connector listening on 127.0.0.1:${port}`);
    console.log(`Pairing token: ${token}`);
  });
