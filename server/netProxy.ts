import { execSync } from 'node:child_process';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { ProxyAgent, setGlobalDispatcher } from 'undici';

let detectedProxyUrl: string | null = null;

function readWindowsSystemProxy(): string | null {
  if (process.platform !== 'win32') return null;
  try {
    const out = execSync(
      'reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" /v ProxyEnable & reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" /v ProxyServer',
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    );
    const enabled = /ProxyEnable\s+REG_DWORD\s+0x1/i.test(out);
    if (!enabled) return null;
    const m = out.match(/ProxyServer\s+REG_SZ\s+([^\r\n]+)/i);
    if (!m) return null;
    let raw = m[1].trim();
    if (!raw) return null;
    // 处理形如 "http=127.0.0.1:7890;https=127.0.0.1:7890" 的多协议写法
    if (raw.includes('=')) {
      const httpsPart = raw
        .split(';')
        .map((s) => s.trim())
        .find((s) => s.toLowerCase().startsWith('https=') || s.toLowerCase().startsWith('http='));
      if (httpsPart) raw = httpsPart.split('=')[1].trim();
    }
    if (!/^https?:\/\//i.test(raw)) {
      raw = `http://${raw}`;
    }
    return raw;
  } catch {
    return null;
  }
}

export function setupSystemProxy(): string | null {
  const envProxy =
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    null;

  detectedProxyUrl = envProxy || readWindowsSystemProxy();

  if (detectedProxyUrl) {
    try {
      setGlobalDispatcher(new ProxyAgent(detectedProxyUrl));
      console.log(`[网络] 已自动启用系统代理: ${detectedProxyUrl}`);
    } catch (err) {
      console.warn('[网络] 配置全局代理失败，将使用直连:', err);
    }
  }
  return detectedProxyUrl;
}

export function getDetectedProxyUrl(): string | null {
  return detectedProxyUrl;
}

export function getWsProxyAgent(): HttpsProxyAgent<string> | undefined {
  if (!detectedProxyUrl) return undefined;
  return new HttpsProxyAgent(detectedProxyUrl);
}
