import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { isIPv4 } from 'node:net';

const run = promisify(execFile);
const port = Number(process.env.LAB_GPU_PORT || 8765);
const origin = 'http://127.0.0.1:' + port;
const page = await readFile(new URL('./index.html', import.meta.url));
const windows = process.platform === 'win32';
const setupScript = windows ? await readFile(new URL('./setup-ssh.ps1', import.meta.url), 'utf8') : '';
let setupRunning = false;
const sshUser = process.env.LAB_GPU_SSH_USER;
const configuredAliases = JSON.parse(await readFile(new URL('./ssh-aliases.json', import.meta.url), 'utf8')
  .catch(error => {
    if (error.code === 'ENOENT') return '{}';
    throw error;
  }));
const availableAliases = await Promise.all(Object.entries(configuredAliases).map(async ([ip, alias]) => {
  try {
    const { stdout } = await run('ssh', ['-G', '--', alias], { timeout: 2500, windowsHide: true });
    return stdout.split(/\r?\n/).includes('hostname ' + ip) ? [ip, alias] : null;
  } catch {
    return null;
  }
}));
const sshAliases = Object.fromEntries(availableAliases.filter(Boolean));

async function ping(ip) {
  try {
    const { stdout } = await run('ping', windows ? ['-n', '1', '-w', '1500', ip] : ['-c', '1', ip],
      { timeout: 2500, windowsHide: true });
    return windows && !/\bTTL\s*=/i.test(stdout) ? 'no_reply' : 'ok';
  } catch (error) {
    return error.code === 'ENOENT' ? 'unavailable' : 'no_reply';
  }
}

function sshConnection(ip, settings) {
  const alias = settings.alias || sshAliases[ip];
  const args = ['-T', '-o', 'ConnectTimeout=4', '-o', 'ClearAllForwardings=yes'];
  const user = settings.user || (!alias ? sshUser : undefined);
  if (user) args.push('-l', user);
  if (settings.port) args.push('-p', settings.port);
  const target = alias || ip;
  const connection = (user ? user + '@' : '') + target + (settings.port ? ':' + settings.port : '');
  return { args: [...args, '--', target], connection, hasLogin: Boolean(alias || user) };
}

const batch = ['-n', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes'];

async function queryGpu(ip, settings) {
  const { args, connection } = sshConnection(ip, settings);
  const command = 'nvidia-smi --query-gpu=index,name,utilization.gpu,memory.used,memory.total --format=csv,noheader,nounits';
  try {
    const { stdout } = await run('ssh', [...batch, ...args, command],
      { timeout: 9000, windowsHide: true, maxBuffer: 128 * 1024 });
    const gpus = stdout.trim().split(/\r?\n/).filter(Boolean).map(line => {
      const [index, name, utilization, used, total] = line.split(',').map(value => value.trim());
      if (!/^\d+$/.test(index) || !name || total === undefined) {
        throw new Error('无法解析 nvidia-smi 输出');
      }
      return { index, name, utilization, used, total };
    });
    return { status: 'ok', gpus, connection };
  } catch (error) {
    if (error.code === 'ENOENT') return { status: 'unavailable', connection, detail: '本机找不到 OpenSSH 客户端' };
    if (error.killed) return { status: 'timeout', connection, detail: 'SSH 登录或显卡查询超时' };
    return {
      status: error.code === 255 ? 'ssh_error' : 'query_error',
      connection,
      detail: (error.stderr?.trim() || error.stdout?.trim() || error.message).slice(0, 500)
    };
  }
}

async function setupSsh(response, ip, settings) {
  if (!windows) return json(response, 501, { error: '一键免密配置需要在 Windows 上运行后端。' });
  const { args, connection, hasLogin } = sshConnection(ip, settings);
  if (!hasLogin) return json(response, 400, { error: '请输入实验室分配的 SSH 用户名，或填写已有别名。' });
  if (setupRunning) return json(response, 409, { error: '另一个 SSH 配置窗口正在运行。请完成或关闭它后再试。' });
  setupRunning = true;
  try {
    let remoteWindows = false;
    try {
      await run('ssh', ['-v', ...batch, ...args, 'exit 0'], { timeout: 8000, windowsHide: true });
      return json(response, 200, { ready: true });
    } catch (error) {
      if (error.code === 'ENOENT') return json(response, 503, { error: '本机找不到 OpenSSH 客户端。' });
      if (/host identification has changed|offending .* key/i.test(error.stderr || '')) {
        return json(response, 409, { error: 'SSH 主机指纹已变化，请先联系实验室管理员核对。' });
      }
      if (/connection refused|timed out|no route to host|could not resolve hostname/i.test(error.stderr || '') || error.killed) {
        return json(response, 503, { error: '无法连接 SSH，请检查实验室网络、端口和别名。' });
      }
      remoteWindows = /remote software version OpenSSH_for_Windows/i.test(error.stderr || '');
    }

    const command = Buffer.from(setupScript, 'utf16le').toString('base64');
    const shell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const launcher = '$ErrorActionPreference = "Stop"; ' +
      '$terminal = Start-Process -FilePath (Join-Path $PSHOME "powershell.exe") ' +
      '-ArgumentList @("-NoLogo", "-NoProfile", "-EncodedCommand", $env:LAB_GPU_SETUP_SCRIPT) ' +
      '-WindowStyle Normal -PassThru -Wait; exit $terminal.ExitCode';
    try {
      await run(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', launcher], {
        windowsHide: true,
        env: {
          ...process.env,
          LAB_GPU_SETUP_ARGS: JSON.stringify(args),
          LAB_GPU_SETUP_LABEL: connection,
          LAB_GPU_SETUP_WINDOWS: remoteWindows ? '1' : '0',
          LAB_GPU_SETUP_SCRIPT: command
        }
      });
    } catch (error) {
      if (error.code !== 1 || error.stderr?.trim()) throw error;
      return json(response, 422, { error: '免密配置未完成。请检查终端反馈，或请管理员安装公钥后再检测。' });
    }
    return json(response, 200, { ready: true });
  } catch {
    return json(response, 500, { error: '无法打开 Windows 终端进行 SSH 配置。' });
  } finally {
    setupRunning = false;
  }
}

function json(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  if (request.headers.host !== '127.0.0.1:' + port) {
    return json(response, 403, { error: '请使用 ' + origin + ' 打开页面' });
  }
  if (request.method === 'GET' && request.url === '/') {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return response.end(page);
  }
  if (request.method === 'GET' && request.url === '/api/hosts') {
    return json(response, 200, { aliases: sshAliases });
  }
  if (request.method !== 'POST' || !['/api/check', '/api/setup'].includes(request.url)) {
    return json(response, 404, { error: '页面不存在' });
  }
  if (request.headers.origin !== origin || request.headers['content-type'] !== 'application/json') {
    return json(response, 403, { error: '请求来源无效' });
  }
  try {
    let body = '';
    for await (const chunk of request) {
      body += chunk.toString();
      if (body.length > 256) return json(response, 413, { error: '请求过长' });
    }
    const { ip, alias = '', user = '', port = '' } = JSON.parse(body) || {};
    if (typeof ip !== 'string' || !isIPv4(ip)) {
      return json(response, 400, { error: '请输入有效的 IPv4 地址' });
    }
    if (typeof alias !== 'string' || (alias && !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(alias))) {
      return json(response, 400, { error: 'SSH 别名格式无效' });
    }
    if (typeof user !== 'string' || (user && !/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/.test(user))) {
      return json(response, 400, { error: 'SSH 用户名格式无效' });
    }
    if (typeof port !== 'string' || (port && (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535))) {
      return json(response, 400, { error: 'SSH 端口应为 1 到 65535' });
    }
    if (request.url === '/api/setup') return await setupSsh(response, ip, { alias, user, port });
    const [network, gpu] = await Promise.all([ping(ip), queryGpu(ip, { alias, user, port })]);
    json(response, 200, { network, gpu, checkedAt: new Date().toISOString() });
  } catch {
    json(response, 400, { error: '请求格式无效' });
  }
}).listen(port, '127.0.0.1', () => console.log(origin));
