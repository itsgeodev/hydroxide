import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileAction } from './agent-files.mjs';
import { ApiError } from './providers.mjs';

const exec = promisify(execFile);

function runProcess(program, args, { cwd, env, input, signal, timeout, limit = 24_000 } = {}) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, {
      cwd, env, windowsHide: true, detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let failure;
    function killTree() {
      if (!child.pid) return;
      if (process.platform === 'win32') {
        exec('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true })
          .catch(() => child.kill());
      } else {
        try { process.kill(-child.pid, 'SIGKILL'); } catch {}
      }
    }
    const stop = () => { failure = signal.reason; killTree(); };
    signal?.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(() => {
      failure = new ApiError('The tool timed out.', 504);
      killTree();
    }, timeout || 120_000);
    timer.unref();
    const capture = (stream) => {
      let output = '';
      let truncated = false;
      stream.setEncoding('utf8').on('data', (chunk) => {
        truncated ||= output.length + chunk.length > limit;
        output += chunk.slice(0, Math.max(0, limit - output.length));
      });
      return () => output + (truncated ? '\n[Output truncated]' : '');
    };
    const output = capture(child.stdout);
    const errors = capture(child.stderr);
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    child.once('error', (error) => { failure = error; });
    child.once('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      if (failure) reject(failure);
      else resolve({ code, output: output(), stderr: errors() });
    });
  });
}

export function createToolRuntime(project, signal) {
  const scoped = project.scope === 'project';
  return {
    directory: project.directory,
    async files(action, args) {
      signal.throwIfAborted();
      return fileAction(project.directory, scoped, action, args, signal);
    },
    shell(command, cwd, timeout) {
      if (scoped) throw new ApiError('Terminal commands require Full Access.');
      const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
        /^(path|pathext|systemroot|windir|comspec|temp|tmp|tmpdir|home|userprofile|appdata|localappdata|username|user|lang|lc_.*|programfiles.*|programdata)$/i.test(key),
      ));
      const windows = process.platform === 'win32';
      const shell = windows ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : '/bin/sh';
      const args = windows
        ? ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')]
        : ['-c', command];
      return runProcess(shell, args, { cwd, env, signal, timeout });
    },
  };
}
