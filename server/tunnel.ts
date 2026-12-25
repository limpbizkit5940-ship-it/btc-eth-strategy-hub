import { ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TunnelStatus } from '../shared/types.js';

function getLanUrls(port: number): string[] {
  const urls: string[] = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    if (!list) continue;
    for (const info of list) {
      if (info.family === 'IPv4' && !info.internal) {
        urls.push(`http://${info.address}:${port}`);
      }
    }
  }
  return urls;
}

function findCloudflaredBin(): string {
  const localBin = path.join(os.homedir(), '.local', 'bin', 'cloudflared.exe');
  if (fs.existsSync(localBin)) return localBin;
  return 'cloudflared';
}

export class TunnelManager {
  private proc: ChildProcess | null = null;
  private publicUrl: string | null = null;
  private starting = false;
  private error: string | null = null;
  private port: number;

  constructor(port: number) {
    this.port = port;
  }

  public getStatus(): TunnelStatus {
    return {
      active: Boolean(this.proc && this.publicUrl),
      starting: this.starting,
      publicUrl: this.publicUrl,
      localUrl: `http://localhost:${this.port}`,
      lanUrls: getLanUrls(this.port),
      error: this.error
    };
  }

  public async startTunnel(): Promise<TunnelStatus> {
    if (this.proc && this.publicUrl) return this.getStatus();
    if (this.starting) return this.getStatus();

    this.starting = true;
    this.error = null;
    this.publicUrl = null;

    // 引擎 1：免费免注册 OpenSSH localhost.run（秒出 HTTPS 临时网址，兼容 Windows）
    const sshOk = await this.trySpawnTunnel(
      'ssh',
      [
        '-T',
        '-o',
        'StrictHostKeyChecking=no',
        '-o',
        'BatchMode=yes',
        '-o',
        'ConnectTimeout=10',
        '-o',
        'ServerAliveInterval=30',
        '-R',
        `80:127.0.0.1:${this.port}`,
        'nokey@localhost.run'
      ],
      /https:\/\/[a-z0-9.-]+\.lhr\.life/i,
      15_000
    );
    if (sshOk) {
      this.starting = false;
      return this.getStatus();
    }

    // 引擎 2（兜底）：Cloudflare Quick Tunnel
    const cfOk = await this.trySpawnTunnel(
      findCloudflaredBin(),
      ['tunnel', '--url', `http://127.0.0.1:${this.port}`, '--protocol', 'http2', '--no-autoupdate'],
      /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i,
      12_000
    );

    this.starting = false;
    if (!cfOk && !this.error) {
      this.error = '公网隧道生成失败（可先使用上方局域网地址供同 Wi-Fi 手机访问）';
    }
    return this.getStatus();
  }

  private trySpawnTunnel(
    bin: string,
    args: string[],
    urlRegex: RegExp,
    timeoutMs: number
  ): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(ok);
        }
      };

      const timer = setTimeout(() => {
        if (!this.publicUrl) {
          try {
            proc.kill();
          } catch {
            // ignore
          }
          finish(false);
        }
      }, timeoutMs);

      let proc: ChildProcess;
      try {
        proc = spawn(bin, args, {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true
        });
      } catch {
        finish(false);
        return;
      }

      const onData = (buf: Buffer) => {
        const text = buf.toString();
        const m = text.match(urlRegex);
        if (m && !this.publicUrl) {
          this.proc = proc;
          this.publicUrl = m[0];
          this.error = null;
          finish(true);
        }
      };

      proc.stdout?.on('data', onData);
      proc.stderr?.on('data', onData);

      proc.on('error', () => {
        finish(false);
      });

      proc.on('exit', () => {
        if (this.proc === proc) {
          this.proc = null;
          this.publicUrl = null;
        }
        finish(false);
      });
    });
  }

  public stopTunnel(): TunnelStatus {
    if (this.proc) {
      try {
        this.proc.kill();
      } catch {
        // ignore
      }
      this.proc = null;
    }
    this.publicUrl = null;
    this.starting = false;
    this.error = null;
    return this.getStatus();
  }
}
