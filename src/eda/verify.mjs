import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';

const run = promisify(execFile);
const options = { timeout: 20000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 };
const sources = [
  'WishPCB/sch/Schematic1/Schematic1.ecfg',
  'WishPCB/sch/Schematic1/P1.esch2',
  'WishPCB/pcb/PCB1.epcb2',
];

async function validate(cli, directory, path) {
  try {
    const { stdout } = await run(cli, [
      'format', 'validate', '--file', join(directory, path), '--max-problems', '20',
    ], options);
    const { ok, value, error } = JSON.parse(stdout);
    const summary = value?.summary;
    const passed = ok === true && value?.ok === true && summary?.error === 0;
    const problem = value?.problems?.find(p => p.severity === 'error');
    const reason = problem ? `第 ${problem.fileLine} 行 ${problem.message}` : error?.message;
    return {
      path, ok: passed, errors: summary?.error ?? 1, warnings: summary?.warning ?? 0,
      ...(passed ? {} : { detail: reason || '校验器未返回有效的通过结果' }),
    };
  } catch (error) {
    return {
      path, ok: false, errors: 1, warnings: 0,
      detail: error.killed ? '校验超时' : '校验进程出错或未返回有效 JSON',
    };
  }
}

/** 只执行离线文件格式校验，无需打开工程、切换模式或使用账号。 */
export async function verifyEda(directory) {
  for (const cli of ['lceda-pro', 'easyeda-pro']) {
    let version = '';
    try {
      const { stdout } = await run(cli, ['--help'], options);
      version = stdout.match(/(?:JLCEDA|EasyEDA) Pro\s+([\w.-]+)/i)?.[1] ?? '';
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      return { available: true, ok: false, version, files: [], detail: `${cli} 无法启动或响应超时` };
    }
    const files = await Promise.all(sources.map(path => validate(cli, directory, path)));
    const failures = files.filter(f => !f.ok);
    return {
      available: true, version, files, ok: !failures.length,
      detail: failures.length
        ? failures.map(f => `${f.path} · ${f.detail}`).join('；')
        : 'EDA 源文件格式通过，含原理图配置、图页和 PCB。电气与制造规则需另行检查。',
    };
  }
  return {
    available: false, ok: false, version: '', files: [],
    detail: 'PATH 中未找到嘉立创 EDA 专业版 CLI，尚未验证工程格式。',
  };
}
