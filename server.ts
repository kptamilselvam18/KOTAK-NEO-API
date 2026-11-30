import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import axios from 'axios';
import csv from 'csv-parser';
import compression from 'compression';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import http from 'http';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const server = http.createServer(app);
  const PORT = Number(process.env.PORT ?? 3000);

  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use(compression());
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  // In-memory store
  let scripMaster: any[] = [];
  let isDownloading = false;
  let downloadProgress = 0;
  let sessionData: any = null;
  let neoWsReconnectTimer: NodeJS.Timeout | null = null;

  // WebSocket Server for Frontend
  const wss = new WebSocketServer({ noServer: true });
  let neoWs: WebSocket | null = null;
  const frontendClients = new Set<WebSocket>();

  server.on('upgrade', (request, socket, head) => {
    if (request.url === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    }
  });

  wss.on('connection', (ws) => {
    frontendClients.add(ws);
    console.log('Frontend client connected');

    ws.on('message', (message) => {
      try {
        const data = JSON.parse(message.toString());
        if (data.type === 'subscribe' && neoWs && neoWs.readyState === WebSocket.OPEN) {
          // Relay subscription to Kotak Neo
          const inputtoken = data.tokens
            .map((token: string) => token.includes('|') ? token : `nse_fo|${token}`)
            .join(',');
          neoWs.send(JSON.stringify({
            event: 'subscribeScripsLite',
            inputtoken
          }));
          console.log(`Subscribed to ${data.tokens.length} tokens`);
        }
      } catch (err) {
        console.error('Error handling frontend message:', err);
      }
    });

    ws.on('close', () => {
      frontendClients.delete(ws);
      console.log('Frontend client disconnected');
    });
  });

  // Kotak Neo WebSocket Client
  function connectToNeoWs(session: any) {
    if (neoWs) neoWs.close();

    // V2 WebSocket URL (usually static or provided in login)
    const rawFeedUrl = session.feedUrl || process.env.KOTAK_NEO_WS_URL;
    if (!rawFeedUrl) {
      console.error('Kotak Neo login did not return feedUrl');
      return;
    }
    const wsUrl = rawFeedUrl.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:');
    
    neoWs = new WebSocket(wsUrl);

    neoWs.on('open', () => {
      console.log('Connected to Kotak Neo WebSocket');
      neoWs?.send(JSON.stringify({
        user: session.ucc,
        auth: session.sid,
        format: 'native_batch',
        source: 'NEOTRADEAPI',
        sdk_version: 1.1,
        sdk_date: new Date().toISOString().slice(0, 10)
      }));
    });

    neoWs.on('message', (data) => {
      // Handle binary or JSON data from Kotak Neo
      // For V2, it's often binary. We'll parse and relay as JSON.
      if (Buffer.isBuffer(data)) {
        const parsedData = parseNeoBinaryPacket(data);
        if (parsedData) {
          const msg = JSON.stringify({ type: 'quote', data: parsedData });
          frontendClients.forEach(client => {
            if (client.readyState === WebSocket.OPEN) {
              client.send(msg);
            }
          });
        }
      } else {
        // Handle JSON messages (e.g., error or success responses)
        console.log('Neo WS JSON:', data.toString());
      }
    });

    neoWs.on('error', (err) => {
      console.error('Neo WS Error:', err);
    });

    neoWs.on('close', () => {
      console.log('Neo WS Closed.');
      if (sessionData) {
        if (neoWsReconnectTimer) clearTimeout(neoWsReconnectTimer);
        neoWsReconnectTimer = setTimeout(() => connectToNeoWs(session), 5000);
      }
    });
  }

  function parseNeoBinaryPacket(buffer: Buffer) {
    // Simplified V2 Binary Parser (Example offsets)
    // Type 1 (LTP): [1 byte type, 4 bytes token, 4 bytes LTP]
    // Type 2 (Quotes): [1 byte type, 4 bytes token, 4 bytes LTP, 4 bytes ATP, 4 bytes OI, ...]
    if (buffer.length < 9) return null;
    const type = buffer.readUInt8(0);
    if (type === 1) {
      return {
        token: buffer.readUInt32LE(1).toString(),
        ltp: buffer.readInt32LE(5) / 100
      };
    } else if (type === 2) {
      if (buffer.length < 21) return null;
      return {
        token: buffer.readUInt32LE(1).toString(),
        ltp: buffer.readInt32LE(5) / 100,
        atp: buffer.readInt32LE(9) / 100,
        oi: buffer.readInt32LE(13),
        oiChange: buffer.readInt32LE(17) // Example offset
      };
    }
    return null;
  }

  // API Routes
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      authenticated: Boolean(sessionData),
      scripMasterReady: scripMaster.length > 0,
    });
  });

  app.post('/api/login/step1', async (req, res) => {
    const { mobileNumber, ucc, totp, accessToken } = req.body;
    if (!mobileNumber || !ucc || !totp || !accessToken) {
      return res.status(400).json({ message: 'mobileNumber, ucc, totp, and accessToken are required' });
    }
    try {
      const response = await axios.post('https://mis.kotaksecurities.com/login/1.0/tradeApiLogin', {
        mobileNumber,
        ucc,
        totp
      }, {
        headers: {
          'Authorization': accessToken,
          'neo-fin-key': 'neotradeapi',
          'Content-Type': 'application/json'
        }
      });
      res.json(response.data);
    } catch (error: any) {
      res.status(error.response?.status || 500).json(error.response?.data || { message: 'Login failed' });
    }
  });

  app.post('/api/login/step2', async (req, res) => {
    const { mpin, viewToken, viewSid, accessToken } = req.body;
    if (!mpin || !viewToken || !viewSid || !accessToken) {
      return res.status(400).json({ message: 'mpin and temporary login tokens are required' });
    }
    try {
      const response = await axios.post('https://mis.kotaksecurities.com/login/1.0/tradeApiValidate', {
        mpin
      }, {
        headers: {
          'Auth': viewToken,
          'sid': viewSid,
          'Authorization': accessToken,
          'neo-fin-key': 'neotradeapi',
          'Content-Type': 'application/json'
        }
      });

      if (response.data?.data) {
        sessionData = {
          token: response.data.data.token,
          sid: response.data.data.sid,
          baseUrl: response.data.data.baseUrl,
          feedUrl: response.data.data.feedUrl,
          accessToken,
          ucc: req.body.ucc
        };
        
        // Start background download of scrip master
        startScripMasterDownload(sessionData);
        // Connect to WebSocket
        connectToNeoWs(sessionData);
      }

      res.json(response.data);
    } catch (error: any) {
      res.status(error.response?.status || 500).json(error.response?.data || { message: 'Validation failed' });
    }
  });

  app.get('/api/scrip-status', (req, res) => {
    res.json({
      isDownloading,
      progress: downloadProgress,
      isReady: scripMaster.length > 0
    });
  });

  app.post('/api/option-chain', async (req, res) => {
    const { symbol, expiry } = req.body;
    if (!scripMaster.length) return res.status(400).json({ message: 'Scrip master not ready' });

    const filtered = scripMaster.filter(s => 
      s.pTrdSymbol.includes(symbol) && 
      s.lExpiryDate === expiry &&
      (s.pInstType === 'OPTIDX' || s.pInstType === 'OPTSTK')
    );

    res.json(filtered);
  });

  app.get('/api/expiries', (req, res) => {
    const { symbol } = req.query;
    if (!scripMaster.length) return res.status(400).json({ message: 'Scrip master not ready' });

    const expiries = [...new Set(scripMaster
      .filter(s => s.pTrdSymbol.includes(symbol))
      .map(s => s.lExpiryDate))]
      .sort((a: any, b: any) => a - b);

    res.json(expiries);
  });

  async function startScripMasterDownload(session: any) {
    if (isDownloading) return;
    isDownloading = true;
    downloadProgress = 0;
    scripMaster = [];

    try {
      const pathsResponse = await axios.get(`${session.baseUrl}/script-details/1.0/masterscrip/file-paths`, {
        headers: {
          'Authorization': session.accessToken,
          'sid': session.sid,
          'neo-fin-key': 'neotradeapi'
        }
      });

      const nseFoUrl = pathsResponse.data?.data?.find((f: any) => f.file_name === 'nse_fo.csv')?.file_path;
      if (!nseFoUrl) throw new Error('NSE FO CSV path not found');

      const response = await axios.get(nseFoUrl, { responseType: 'stream' });
      
      const results: any[] = [];
      response.data
        .pipe(csv({
          mapHeaders: ({ header }) => header.trim().replace(/;$/, '')
        }))
        .on('data', (data: any) => {
          results.push(data);
        })
        .on('error', (error: Error) => {
          isDownloading = false;
          downloadProgress = 0;
          console.error('Scrip master stream error:', error);
        })
        .on('end', () => {
          scripMaster = results;
          isDownloading = false;
          downloadProgress = 100;
          console.log(`Scrip master loaded: ${scripMaster.length} records`);
        });

    } catch (error: any) {
      const status = error.response?.status;
      const message = error.response?.data?.message || error.message || 'unknown error';
      console.error(`Error downloading scrip master [${status ?? 'network'}]: ${message}`);
      isDownloading = false;
      downloadProgress = 0;
    }
  }

  app.post('/api/logout', (_req, res) => {
    if (neoWsReconnectTimer) {
      clearTimeout(neoWsReconnectTimer);
      neoWsReconnectTimer = null;
    }
    if (neoWs) {
      neoWs.close();
      neoWs = null;
    }
    sessionData = null;
    scripMaster = [];
    isDownloading = false;
    downloadProgress = 0;
    res.json({ ok: true });
  });

  // Proxy for Kotak Neo APIs to avoid CORS
  app.all('/api/proxy/*', async (req, res) => {
    if (!sessionData) return res.status(401).json({ message: 'No active session' });

    const targetPath = req.params[0];
    const url = `${sessionData.baseUrl}/${targetPath}`;
    
    try {
      const response = await axios({
        method: req.method,
        url,
        data: req.body,
        params: req.query,
        headers: {
          'Authorization': sessionData.accessToken,
          'Auth': sessionData.token,
          'sid': sessionData.sid,
          'neo-fin-key': 'neotradeapi',
          'Content-Type': 'application/json'
        }
      });
      res.json(response.data);
    } catch (error: any) {
      const status = error.response?.status;
      const data = error.response?.data;
      
      console.error(`Proxy Error [${status}] for ${url}: ${data?.message || 'upstream request failed'}`);
      
      // If 424 or 401, it might mean session expired
      if (status === 424 || status === 401) {
        console.warn('Session might be invalid or expired. User needs to re-authenticate.');
      }

      res.status(status || 500).json(data || { message: 'Proxy request failed' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
