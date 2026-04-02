import { GoogleGenAI } from "@google/genai";

export const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

export const KOTAK_NEO_CONFIG = {
  FIN_KEY: 'neotradeapi',
  LOGIN_URL: 'https://mis.kotaksecurities.com/login/1.0/tradeApiLogin',
  VALIDATE_URL: 'https://mis.kotaksecurities.com/login/1.0/tradeApiValidate',
};

export interface Scrip {
  pSymbol: string;
  pTrdSymbol: string;
  lExpiryDate: string;
  dStrikePrice: string;
  pOptionType: 'CE' | 'PE';
  pInstType: string;
}

export interface Quote {
  ltp: number;
  atp: number;
  oi: number;
  oiChange: number;
  v: number;
}

export interface Signal {
  id: string;
  strike: number;
  type: 'CALL' | 'PUT';
  timestamp: string;
  conditions: {
    spotAtp: boolean;
    relativeStrength: boolean;
    momentum: boolean;
    shortCovering: boolean;
  };
  details: {
    itmDiff: number;
    atmDiff: number;
    sma5: number;
    sma8: number;
  };
}
