import { describeEodhdHealth, type EodhdHealth } from "@/lib/provider-health";

/**
 * Whether EODHD answers on this server: is the key set, what plan and daily limit the account has,
 * and does a real-time currency quote come back. The key itself is never returned.
 */

const EODHD_API_ROOT = "https://eodhd.com/api";
const TIMEOUT_MS = 8_000;

const fetchWithStatus = async (url: string) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { headers: { Accept: "application/json" }, cache: "no-store", signal: controller.signal });
    const text = await response.text();
    let body: unknown = null;
    try { body = JSON.parse(text); } catch { body = null; }
    return { status: response.status, body, text: text.slice(0, 160) };
  } catch {
    return { status: null, body: null, text: "" };
  } finally {
    clearTimeout(timer);
  }
};

type EodhdUser = { subscriptionType?: string; apiRequests?: number; dailyRateLimit?: number; apiRequestsDate?: string };
type EodhdRealTime = { close?: number | string; previousClose?: number | string; timestamp?: number | string };

export const checkEodhdHealth = async (): Promise<EodhdHealth & { summary: string }> => {
  const key = process.env.EODHD_API_KEY ?? "";
  if (!key) {
    const health: EodhdHealth = { configured: false, userStatus: null, quoteStatus: null, plan: null, requests: null, dailyLimit: null, quoteWorks: false };
    return { ...health, summary: describeEodhdHealth(health) };
  }
  const token = encodeURIComponent(key);
  const [user, quote] = await Promise.all([
    fetchWithStatus(`${EODHD_API_ROOT}/user?api_token=${token}&fmt=json`),
    fetchWithStatus(`${EODHD_API_ROOT}/real-time/USDPLN.FOREX?api_token=${token}&fmt=json`),
  ]);
  const userBody = (user.body && typeof user.body === "object" ? user.body : {}) as EodhdUser;
  const quoteBody = (quote.body && typeof quote.body === "object" ? quote.body : {}) as EodhdRealTime;
  const health: EodhdHealth = {
    configured: true,
    userStatus: user.status,
    quoteStatus: quote.status,
    plan: typeof userBody.subscriptionType === "string" ? userBody.subscriptionType : null,
    requests: typeof userBody.apiRequests === "number" ? userBody.apiRequests : null,
    dailyLimit: typeof userBody.dailyRateLimit === "number" ? userBody.dailyRateLimit : null,
    quoteWorks: quote.status === 200 && Number(quoteBody.close) > 0,
  };
  return { ...health, summary: describeEodhdHealth(health) };
};
