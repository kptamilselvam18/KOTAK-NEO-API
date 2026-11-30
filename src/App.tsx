import React, { useState, useEffect, useCallback, useRef } from 'react';
import axios from 'axios';
import { motion, AnimatePresence } from 'motion/react';
import { 
  LayoutDashboard, 
  LogIn, 
  Activity, 
  AlertCircle, 
  CheckCircle2, 
  TrendingUp, 
  TrendingDown,
  RefreshCw,
  Terminal,
  ChevronDown,
  Info
} from 'lucide-react';
import { format } from 'date-fns';
import { Signal, Quote, Scrip } from './types';

export default function App() {
  // Auth State
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [authStep, setAuthStep] = useState(1);
  const [credentials, setCredentials] = useState({
    mobileNumber: '',
    password: '',
    totp: '',
    accessToken: '',
    mpin: ''
  });
  const [viewData, setViewData] = useState({ viewToken: '', viewSid: '' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // App State
  const [scripStatus, setScripStatus] = useState({ isDownloading: false, progress: 0, isReady: false });
  const [symbol, setSymbol] = useState('NIFTY');
  const [expiries, setExpiries] = useState<string[]>([]);
  const [selectedExpiry, setSelectedExpiry] = useState('');
  const [strikeRange, setStrikeRange] = useState(10);
  const [refreshInterval, setRefreshInterval] = useState(30);
  const [isScanning, setIsScanning] = useState(false);
  
  // Market Data
  const [spotPrice, setSpotPrice] = useState<number | null>(null);
  const [optionChain, setOptionChain] = useState<any[]>([]);
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const [futuresHistory, setFuturesHistory] = useState<number[]>([]);
  const [signals, setSignals] = useState<Signal[]>([]);
  const [logs, setLogs] = useState<{ time: string, msg: string }[]>([]);
  const [notifications, setNotifications] = useState<{ id: string, msg: string, type: 'success' | 'error' | 'info' }[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const scanTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isScanningRef = useRef(false);
  const futuresHistoryRef = useRef<number[]>([]);
  const signalsRef = useRef<Signal[]>([]);
  const optionChainRef = useRef<any[]>([]);
  const quotesRef = useRef<Record<string, Quote>>({});

  useEffect(() => { isScanningRef.current = isScanning; }, [isScanning]);
  useEffect(() => { futuresHistoryRef.current = futuresHistory; }, [futuresHistory]);
  useEffect(() => { signalsRef.current = signals; }, [signals]);
  useEffect(() => { optionChainRef.current = optionChain; }, [optionChain]);
  useEffect(() => { quotesRef.current = quotes; }, [quotes]);
  useEffect(() => () => {
    if (scanTimerRef.current) clearTimeout(scanTimerRef.current);
  }, []);

  const addLog = (msg: string) => {
    setLogs(prev => [{ time: format(new Date(), 'HH:mm:ss'), msg }, ...prev].slice(0, 50));
  };

  const addNotification = (msg: string, type: 'success' | 'error' | 'info' = 'info') => {
    const id = Math.random().toString(36).substr(2, 9);
    setNotifications(prev => [{ id, msg, type }, ...prev]);
    setTimeout(() => {
      setNotifications(prev => prev.filter(n => n.id !== id));
    }, 5000);
  };

  // WebSocket Setup
  useEffect(() => {
    if (!isLoggedIn) return;

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      addLog('Connected to local WebSocket server');
      addNotification('Real-time data stream active', 'success');
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'quote') {
          const { token, ltp, atp, oi, oiChange } = msg.data;
          setQuotes(prev => ({
            ...prev,
            [token]: {
              ltp: ltp || prev[token]?.ltp || 0,
              atp: atp || prev[token]?.atp || 0,
              oi: oi || prev[token]?.oi || 0,
              oiChange: oiChange || prev[token]?.oiChange || 0,
              v: prev[token]?.v || 0
            }
          }));

          // If this is the spot price token, update spotPrice
          // (Need to know which token is spot, usually handled by subscription logic)
        }
      } catch (err) {
        console.error('Error parsing WS message:', err);
      }
    };

    ws.onclose = () => {
      addLog('Local WebSocket disconnected');
    };

    return () => ws.close();
  }, [isLoggedIn]);

  // Auth Handlers
  const handleLoginStep1 = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await axios.post('/api/login/step1', credentials);
      if (res.data?.data?.token && res.data?.data?.sid) {
        setViewData({ viewToken: res.data.data.token, viewSid: res.data.data.sid });
        setAuthStep(2);
        addLog('Step 1 Login Successful');
        addNotification('Step 1 Complete', 'success');
      } else {
        throw new Error(res.data?.message || 'Invalid response from server');
      }
    } catch (err: any) {
      setError(err.response?.data?.message || err.message);
      addLog(`Login Error: ${err.message}`);
      addNotification('Login Failed', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleLoginStep2 = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await axios.post('/api/login/step2', {
        ...credentials,
        viewToken: viewData.viewToken,
        viewSid: viewData.viewSid
      });
      if (res.data?.data?.token) {
        setIsLoggedIn(true);
        addLog('Session Authenticated Successfully');
        addNotification('Welcome to ATP-LTP Scanner', 'success');
      } else {
        throw new Error(res.data?.message || 'Validation failed');
      }
    } catch (err: any) {
      setError(err.response?.data?.message || err.message);
      addLog(`Validation Error: ${err.message}`);
      addNotification('Validation Failed', 'error');
    } finally {
      setLoading(false);
    }
  };

  // Scrip Status Polling
  useEffect(() => {
    if (!isLoggedIn) return;
    const interval = setInterval(async () => {
      try {
        const res = await axios.get('/api/scrip-status');
        setScripStatus(res.data);
        if (res.data.isReady && expiries.length === 0) {
          fetchExpiries();
        }
      } catch (err) {
        console.error('Error polling scrip status');
      }
    }, 2000);
    return () => clearInterval(interval);
  }, [isLoggedIn, expiries.length]);

  useEffect(() => {
    if (isLoggedIn && scripStatus.isReady) {
      setSelectedExpiry('');
      fetchExpiries();
    }
  }, [symbol]);

  const fetchExpiries = async () => {
    try {
      const res = await axios.get(`/api/expiries?symbol=${symbol}`);
      setExpiries(res.data);
      if (res.data.length > 0) setSelectedExpiry(res.data[0]);
    } catch (err) {
      addLog('Error fetching expiries');
    }
  };

  // Scanning Logic
  const startScanning = async () => {
    if (!selectedExpiry) {
      addNotification('Select an expiry before starting the scanner', 'error');
      return;
    }
    isScanningRef.current = true;
    setIsScanning(true);
    addLog(`Scanner started for ${symbol} - ${selectedExpiry}`);
    addNotification(`Scanning ${symbol}...`, 'info');
    
    // Initial load of chain
    try {
      const chainRes = await axios.post('/api/option-chain', { symbol, expiry: selectedExpiry });
      setOptionChain(chainRes.data);
      
      // Subscribe to tokens via WebSocket
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        const tokens = chainRes.data.map((s: any) => s.pSymbol);
        wsRef.current.send(JSON.stringify({ type: 'subscribe', tokens }));
        addLog(`Subscribed to ${tokens.length} tokens via WebSocket`);
      }
    } catch (err) {
      addLog('Error initializing scanner');
    }

    fetchData(); // Keep fetchData for spot price and initial quotes
  };

  const stopScanning = () => {
    isScanningRef.current = false;
    setIsScanning(false);
    if (scanTimerRef.current) clearTimeout(scanTimerRef.current);
    addLog('Scanner stopped');
  };

  const handleLogout = async () => {
    isScanningRef.current = false;
    if (scanTimerRef.current) clearTimeout(scanTimerRef.current);
    try {
      await axios.post('/api/logout');
    } catch {
      addLog('Logout request failed; clearing local session');
    } finally {
      wsRef.current?.close();
      setIsScanning(false);
      setIsLoggedIn(false);
      setAuthStep(1);
      setViewData({ viewToken: '', viewSid: '' });
      setCredentials({ mobileNumber: '', password: '', totp: '', accessToken: '', mpin: '' });
      setOptionChain([]);
      setQuotes({});
      setSignals([]);
      setSpotPrice(null);
      addLog('Session cleared');
    }
  };

  const fetchData = useCallback(async () => {
    if (!isScanningRef.current) return;

    try {
      // 1. Get Spot Price
      const spotRes = await axios.get(`/api/proxy/quotes/1.0/quotes/neosymbol/nse_cm|${symbol === 'NIFTY' ? 'Nifty 50' : symbol}/ltp`);
      const currentSpot = parseFloat(spotRes.data?.data?.[0]?.ltp);
      if (isNaN(currentSpot)) throw new Error('Invalid spot price');
      setSpotPrice(currentSpot);

      // 2. Update Futures History for SMA
      const nextHistory = [...futuresHistoryRef.current, currentSpot].slice(-20);
      futuresHistoryRef.current = nextHistory;
      setFuturesHistory(nextHistory);

      // 3. Run signaling logic using the latest refs, not a stale timer closure.
      const atmStrike = Math.round(currentSpot / 50) * 50;
      runSignalingLogic(currentSpot, atmStrike, optionChainRef.current, quotesRef.current);

      addLog(`Spot updated: ${currentSpot}`);
    } catch (err: any) {
      const errorMsg = err.response?.data?.message || err.message;
      const status = err.response?.status;
      
      addLog(`Error fetching spot data: ${errorMsg} (Status: ${status})`);
      
      if (status === 424 || status === 401) {
        addNotification('Session Expired. Please re-login.', 'error');
        setIsScanning(false);
        setIsLoggedIn(false);
      }
    }

    // Polling only for spot price now, quotes come via WS
    if (isScanningRef.current) {
      scanTimerRef.current = setTimeout(fetchData, Math.max(1, refreshInterval) * 1000);
    }
  }, [isScanning, symbol, selectedExpiry, strikeRange, refreshInterval, optionChain, quotes]);

  const runSignalingLogic = (spot: number, atm: number, chain: any[], currentQuotes: Record<string, Quote>) => {
    const newSignals: Signal[] = [];
    
    // Calculate SMA
    const history = futuresHistoryRef.current;
    const sma5 = history.length >= 5 ? history.slice(-5).reduce((a, b) => a + b, 0) / 5 : 0;
    const sma8 = history.length >= 8 ? history.slice(-8).reduce((a, b) => a + b, 0) / 8 : 0;

    chain.forEach(scrip => {
      const quote = currentQuotes[scrip.pSymbol];
      if (!quote || quote.ltp === 0) return;

      const strike = parseFloat(scrip.dStrikePrice);
      const isCall = scrip.pOptionType === 'CE';
      const isItm = isCall ? strike < atm : strike > atm;

      if (!isItm) return;

      const atmScrip = chain.find(s => parseFloat(s.dStrikePrice) === atm && s.pOptionType === scrip.pOptionType);
      const atmQuote = atmScrip ? currentQuotes[atmScrip.pSymbol] : null;

      if (!atmQuote || atmQuote.ltp === 0) return;

      const itmDiff = quote.atp - quote.ltp;
      const atmDiff = atmQuote.atp - atmQuote.ltp;

      const conditions = {
        spotAtp: isCall ? spot < quote.atp : spot > quote.atp,
        relativeStrength: itmDiff < atmDiff,
        momentum: isCall ? sma5 > sma8 : sma5 < sma8,
        shortCovering: quote.oiChange < 0
      };

      if (Object.values(conditions).every(v => v)) {
        const signalId = `${scrip.pSymbol}-${strike}-${scrip.pOptionType}`;
        // Only add if not already in recent signals
        if (!signalsRef.current.some(s => s.id.startsWith(signalId))) {
          const signal: Signal = {
            id: `${signalId}-${Date.now()}`,
            strike,
            type: isCall ? 'CALL' : 'PUT',
            timestamp: format(new Date(), 'HH:mm:ss'),
            conditions,
            details: { itmDiff, atmDiff, sma5, sma8 }
          };
          newSignals.push(signal);
          addNotification(`NEW SIGNAL: ${strike} ${signal.type}`, 'success');
          addLog(`Signal Triggered: ${strike} ${signal.type}`);
        }
      }
    });

    if (newSignals.length > 0) {
      const nextSignals = [...newSignals, ...signalsRef.current].slice(0, 20);
      signalsRef.current = nextSignals;
      setSignals(nextSignals);
    }
  };

  if (!isLoggedIn) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="w-full max-w-md bg-gray-900 border border-gray-800 rounded-2xl p-8 shadow-2xl"
        >
          <div className="flex items-center gap-3 mb-8">
            <div className="p-3 bg-blue-500/10 rounded-xl">
              <LogIn className="w-6 h-6 text-blue-500" />
            </div>
            <div>
              <h1 className="text-xl font-bold">Kotak Neo Login</h1>
              <p className="text-sm text-gray-400">Authenticate your session</p>
            </div>
          </div>

          {error && (
            <div className="mb-6 p-4 bg-red-500/10 border border-red-500/20 rounded-xl flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
              <p className="text-sm text-red-200">{error}</p>
            </div>
          )}

          {authStep === 1 ? (
            <form onSubmit={handleLoginStep1} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-gray-500 uppercase mb-1.5 ml-1">Access Token</label>
                <input 
                  type="password"
                  required
                  className="w-full bg-gray-950 border border-gray-800 rounded-xl px-4 py-3 focus:outline-none focus:border-blue-500 transition-colors"
                  placeholder="Paste your Neo API Access Token"
                  value={credentials.accessToken}
                  onChange={e => setCredentials({...credentials, accessToken: e.target.value})}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-500 uppercase mb-1.5 ml-1">Mobile Number</label>
                <input 
                  type="text"
                  required
                  className="w-full bg-gray-950 border border-gray-800 rounded-xl px-4 py-3 focus:outline-none focus:border-blue-500 transition-colors"
                  placeholder="Registered mobile number"
                  value={credentials.mobileNumber}
                  onChange={e => setCredentials({...credentials, mobileNumber: e.target.value})}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-500 uppercase mb-1.5 ml-1">Password / UCC</label>
                <input 
                  type="password"
                  required
                  className="w-full bg-gray-950 border border-gray-800 rounded-xl px-4 py-3 focus:outline-none focus:border-blue-500 transition-colors"
                  placeholder="Your account password"
                  value={credentials.password}
                  onChange={e => setCredentials({...credentials, password: e.target.value})}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-500 uppercase mb-1.5 ml-1">TOTP Code</label>
                <input 
                  type="text"
                  required
                  className="w-full bg-gray-950 border border-gray-800 rounded-xl px-4 py-3 focus:outline-none focus:border-blue-500 transition-colors"
                  placeholder="6-digit TOTP"
                  value={credentials.totp}
                  onChange={e => setCredentials({...credentials, totp: e.target.value})}
                />
              </div>
              <button 
                disabled={loading}
                className="w-full bg-blue-600 hover:bg-blue-500 text-white font-bold py-3 rounded-xl transition-all disabled:opacity-50 disabled:cursor-not-allowed mt-4"
              >
                {loading ? 'Authenticating...' : 'Next Step'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLoginStep2} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-gray-500 uppercase mb-1.5 ml-1">MPIN</label>
                <input 
                  type="password"
                  required
                  maxLength={6}
                  className="w-full bg-gray-950 border border-gray-800 rounded-xl px-4 py-3 focus:outline-none focus:border-blue-500 transition-colors text-center text-2xl tracking-widest"
                  placeholder="••••••"
                  value={credentials.mpin}
                  onChange={e => setCredentials({...credentials, mpin: e.target.value})}
                />
              </div>
              <button 
                disabled={loading}
                className="w-full bg-blue-600 hover:bg-blue-500 text-white font-bold py-3 rounded-xl transition-all disabled:opacity-50 disabled:cursor-not-allowed mt-4"
              >
                {loading ? 'Validating...' : 'Complete Login'}
              </button>
              <button 
                type="button"
                onClick={() => setAuthStep(1)}
                className="w-full text-sm text-gray-500 hover:text-gray-400 py-2"
              >
                Back to credentials
              </button>
            </form>
          )}
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col">
      {/* Notifications */}
      <div className="fixed top-20 right-6 z-[100] flex flex-col gap-3 w-72 pointer-events-none">
        <AnimatePresence>
          {notifications.map(n => (
            <motion.div
              key={n.id}
              initial={{ opacity: 0, x: 50, scale: 0.9 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.2 } }}
              className={`p-4 rounded-xl shadow-2xl border pointer-events-auto flex items-start gap-3 ${
                n.type === 'success' ? 'bg-green-500/10 border-green-500/20 text-green-200' :
                n.type === 'error' ? 'bg-red-500/10 border-red-500/20 text-red-200' :
                'bg-blue-500/10 border-blue-500/20 text-blue-200'
              }`}
            >
              {n.type === 'success' ? <CheckCircle2 className="w-5 h-5 shrink-0" /> :
               n.type === 'error' ? <AlertCircle className="w-5 h-5 shrink-0" /> :
               <Info className="w-5 h-5 shrink-0" />}
              <p className="text-sm font-medium">{n.msg}</p>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {/* Header */}
      <header className="h-16 border-b border-gray-800 bg-gray-900/50 backdrop-blur-md flex items-center justify-between px-6 sticky top-0 z-50">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <Activity className="w-5 h-5 text-blue-500" />
            <span className="font-bold text-lg tracking-tight">ATP-LTP Scanner</span>
          </div>
          <div className="h-4 w-px bg-gray-800 mx-2" />
          <div className="flex items-center gap-3 text-sm">
            <div className="flex items-center gap-1.5">
              <span className="text-gray-500">Spot:</span>
              <span className="font-mono font-bold text-blue-400">{spotPrice?.toFixed(2) || '---'}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-gray-500">SMA:</span>
              <div className={`w-2 h-2 rounded-full ${futuresHistory.length >= 8 ? (futuresHistory[futuresHistory.length-1] > futuresHistory[futuresHistory.length-2] ? 'bg-green-500' : 'bg-red-500') : 'bg-gray-700'}`} />
            </div>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2 px-3 py-1.5 bg-gray-950 border border-gray-800 rounded-lg text-xs">
            <span className="text-gray-500">Status:</span>
            {scripStatus.isDownloading ? (
              <span className="text-amber-500 flex items-center gap-1.5">
                <RefreshCw className="w-3 h-3 animate-spin" />
                Loading CSV ({scripStatus.progress}%)
              </span>
            ) : scripStatus.isReady ? (
              <span className="text-green-500 flex items-center gap-1.5">
                <CheckCircle2 className="w-3 h-3" />
                Ready
              </span>
            ) : (
              <span className="text-gray-500">Initializing...</span>
            )}
          </div>
          <button 
            onClick={handleLogout}
            title="Log out"
            className="p-2 hover:bg-gray-800 rounded-lg transition-colors text-gray-400"
          >
            <LogIn className="w-4 h-4" />
          </button>
        </div>
      </header>

      <main className="flex-1 p-6 grid grid-cols-12 gap-6 overflow-hidden">
        {/* Left Panel: Controls & Signals */}
        <div className="col-span-3 flex flex-col gap-6">
          {/* Controls */}
          <section className="bg-gray-900 border border-gray-800 rounded-2xl p-5">
            <h2 className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-4 flex items-center gap-2">
              <LayoutDashboard className="w-4 h-4" />
              Scanner Config
            </h2>
            <div className="space-y-4">
              <div>
                <label className="block text-[10px] font-bold text-gray-600 uppercase mb-1.5">Symbol</label>
                <select 
                  value={symbol}
                  onChange={e => setSymbol(e.target.value)}
                  className="w-full bg-gray-950 border border-gray-800 rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-blue-500"
                >
                  <option value="NIFTY">NIFTY</option>
                  <option value="BANKNIFTY">BANKNIFTY</option>
                  <option value="FINNIFTY">FINNIFTY</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-gray-600 uppercase mb-1.5">Expiry</label>
                <select 
                  value={selectedExpiry}
                  onChange={e => setSelectedExpiry(e.target.value)}
                  className="w-full bg-gray-950 border border-gray-800 rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-blue-500"
                >
                  {expiries.map(exp => (
                    <option key={exp} value={exp}>{format(new Date(parseInt(exp as string) * 1000), 'dd-MMM-yyyy')}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 uppercase mb-1.5">Range</label>
                  <input 
                    type="number"
                    value={strikeRange}
                    onChange={e => setStrikeRange(parseInt(e.target.value || '0'))}
                    className="w-full bg-gray-950 border border-gray-800 rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 uppercase mb-1.5">Refresh (s)</label>
                  <input 
                    type="number"
                    min="1"
                    value={refreshInterval}
                    onChange={e => setRefreshInterval(Math.max(1, parseInt(e.target.value || '1')))}
                    className="w-full bg-gray-950 border border-gray-800 rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>
              <button 
                onClick={isScanning ? stopScanning : startScanning}
                disabled={!scripStatus.isReady}
                className={`w-full py-3 rounded-xl font-bold transition-all mt-2 ${
                  isScanning 
                    ? 'bg-red-600/10 text-red-500 border border-red-500/20 hover:bg-red-600/20' 
                    : 'bg-blue-600 text-white hover:bg-blue-500 shadow-lg shadow-blue-600/20'
                }`}
              >
                {isScanning ? 'Stop Scanner' : 'Start Scanner'}
              </button>
            </div>
          </section>

          {/* Signals */}
          <section className="flex-1 bg-gray-900 border border-gray-800 rounded-2xl p-5 flex flex-col overflow-hidden">
            <h2 className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-4 flex items-center justify-between">
              <span className="flex items-center gap-2">
                <Activity className="w-4 h-4" />
                Active Signals
              </span>
              {isScanning && <div className="pulsing-dot" />}
            </h2>
            <div className="flex-1 overflow-y-auto space-y-3 pr-2 custom-scrollbar">
              <AnimatePresence mode="popLayout">
                {signals.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-gray-600 text-center p-4">
                    <Info className="w-8 h-8 mb-2 opacity-20" />
                    <p className="text-xs">No active signals.<br/>Monitoring market dynamics...</p>
                  </div>
                ) : (
                  signals.map(signal => (
                    <motion.div 
                      key={signal.id}
                      initial={{ opacity: 0, x: -20 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      className={`p-4 rounded-xl border ${
                        signal.type === 'CALL' 
                          ? 'bg-green-500/5 border-green-500/20' 
                          : 'bg-red-500/5 border-red-500/20'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-3">
                        <span className={`text-sm font-bold px-2 py-0.5 rounded ${
                          signal.type === 'CALL' ? 'bg-green-500 text-white' : 'bg-red-500 text-white'
                        }`}>
                          {signal.strike} {signal.type}
                        </span>
                        <span className="text-[10px] font-mono text-gray-500">{signal.timestamp}</span>
                      </div>
                      
                      <div className="grid grid-cols-4 gap-1 mb-3">
                        {Object.entries(signal.conditions).map(([key, val]) => (
                          <div 
                            key={key} 
                            title={key}
                            className={`h-1.5 rounded-full ${val ? 'bg-blue-500' : 'bg-gray-800'}`} 
                          />
                        ))}
                      </div>

                      <div className="flex items-center justify-between text-[10px] font-mono">
                        <div className="flex flex-col">
                          <span className="text-gray-500">ITM Diff</span>
                          <span className="text-blue-400">{signal.details.itmDiff.toFixed(2)}</span>
                        </div>
                        <div className="flex flex-col items-end">
                          <span className="text-gray-500">ATM Diff</span>
                          <span className="text-gray-400">{signal.details.atmDiff.toFixed(2)}</span>
                        </div>
                      </div>
                    </motion.div>
                  ))
                )}
              </AnimatePresence>
            </div>
          </section>
        </div>

        {/* Center Panel: Option Chain */}
        <div className="col-span-9 flex flex-col gap-6 overflow-hidden">
          <section className="flex-1 bg-gray-900 border border-gray-800 rounded-2xl overflow-hidden flex flex-col">
            <div className="grid grid-cols-11 bg-gray-950 border-b border-gray-800 text-[10px] font-bold text-gray-500 uppercase tracking-widest">
              <div className="col-span-5 grid grid-cols-5 text-center border-r border-gray-800">
                <div className="py-3">OI Chg</div>
                <div className="py-3">OI</div>
                <div className="py-3">ATP</div>
                <div className="py-3">LTP</div>
                <div className="py-3">Diff</div>
              </div>
              <div className="col-span-1 py-3 text-center bg-gray-900 text-blue-500">Strike</div>
              <div className="col-span-5 grid grid-cols-5 text-center border-l border-gray-800">
                <div className="py-3">Diff</div>
                <div className="py-3">LTP</div>
                <div className="py-3">ATP</div>
                <div className="py-3">OI</div>
                <div className="py-3">OI Chg</div>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto custom-scrollbar">
              {optionChain.length === 0 ? (
                <div className="h-full flex items-center justify-center text-gray-600">
                  {isScanning ? 'Loading chain data...' : 'Start scanner to view option chain'}
                </div>
              ) : (
                [...new Set(optionChain.map(s => s.dStrikePrice))]
                  .sort((a, b) => parseFloat(a as string) - parseFloat(b as string))
                  .filter(strike => {
                    const s = strike as string;
                    if (!spotPrice) return true;
                    const atm = Math.round(spotPrice / 50) * 50;
                    return Math.abs(parseFloat(s) - atm) <= strikeRange * 50;
                  })
                  .map(strike => {
                    const s = strike as string;
                    const ce = optionChain.find(item => item.dStrikePrice === s && item.pOptionType === 'CE');
                    const pe = optionChain.find(item => item.dStrikePrice === s && item.pOptionType === 'PE');
                    const ceQ = ce ? quotes[ce.pSymbol] : null;
                    const peQ = pe ? quotes[pe.pSymbol] : null;
                    const isAtm = spotPrice && Math.abs(parseFloat(s) - Math.round(spotPrice / 50) * 50) < 25;

                    return (
                      <div 
                        key={s} 
                        className={`grid grid-cols-11 border-b border-gray-800/50 hover:bg-gray-800/20 transition-colors ${isAtm ? 'bg-blue-500/5' : ''}`}
                      >
                        {/* Call Data */}
                        <div className="col-span-5 grid grid-cols-5 text-center font-mono text-[11px] border-r border-gray-800/50">
                          <div className={`py-2.5 ${ceQ?.oiChange && ceQ.oiChange < 0 ? 'text-red-400' : 'text-gray-500'}`}>
                            {ceQ?.oiChange?.toFixed(1) || '---'}
                          </div>
                          <div className="py-2.5 text-gray-400">{(ceQ?.oi ? (ceQ.oi / 1000).toFixed(1) + 'k' : '---')}</div>
                          <div className="py-2.5 text-gray-300">{ceQ?.atp?.toFixed(2) || '---'}</div>
                          <div className="py-2.5 text-green-400 font-bold">{ceQ?.ltp?.toFixed(2) || '---'}</div>
                          <div className="py-2.5 text-blue-400/70">{(ceQ ? (ceQ.atp - ceQ.ltp).toFixed(2) : '---')}</div>
                        </div>

                        {/* Strike */}
                        <div className={`col-span-1 py-2.5 text-center font-bold text-sm ${isAtm ? 'text-blue-400' : 'text-gray-400'}`}>
                          {strike}
                        </div>

                        {/* Put Data */}
                        <div className="col-span-5 grid grid-cols-5 text-center font-mono text-[11px] border-l border-gray-800/50">
                          <div className="py-2.5 text-blue-400/70">{(peQ ? (peQ.atp - peQ.ltp).toFixed(2) : '---')}</div>
                          <div className="py-2.5 text-red-400 font-bold">{peQ?.ltp?.toFixed(2) || '---'}</div>
                          <div className="py-2.5 text-gray-300">{peQ?.atp?.toFixed(2) || '---'}</div>
                          <div className="py-2.5 text-gray-400">{(peQ?.oi ? (peQ.oi / 1000).toFixed(1) + 'k' : '---')}</div>
                          <div className={`py-2.5 ${peQ?.oiChange && peQ.oiChange < 0 ? 'text-red-400' : 'text-gray-500'}`}>
                            {peQ?.oiChange?.toFixed(1) || '---'}
                          </div>
                        </div>
                      </div>
                    );
                  })
              )}
            </div>
          </section>

          {/* Logs */}
          <section className="h-40 bg-gray-950 border border-gray-800 rounded-2xl p-4 flex flex-col overflow-hidden">
            <h2 className="text-[10px] font-bold text-gray-600 uppercase tracking-widest mb-2 flex items-center gap-2">
              <Terminal className="w-3 h-3" />
              System Log
            </h2>
            <div className="flex-1 overflow-y-auto font-mono text-[10px] space-y-1 custom-scrollbar">
              {logs.map((log, i) => (
                <div key={i} className="flex gap-3">
                  <span className="text-gray-600 shrink-0">[{log.time}]</span>
                  <span className="text-gray-400">{log.msg}</span>
                </div>
              ))}
              {logs.length === 0 && <div className="text-gray-700 italic">No activity recorded...</div>}
            </div>
          </section>
        </div>
      </main>

      <style dangerouslySetInnerHTML={{ __html: `
        .custom-scrollbar::-webkit-scrollbar { width: 4px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #1f2937; border-radius: 10px; }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: #374151; }
      `}} />
    </div>
  );
}
