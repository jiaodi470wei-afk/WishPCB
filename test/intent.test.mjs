import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWish } from '../src/intent.mjs';

const revise = async text => (await parseWish(text, { isRevision: true })).intent;
const demo = '做一块 USB-C 供电的温湿度监测板，尺寸 50 × 35 mm，100 套单板物料费不超过 30 元。';
const expected = { temperature: true, widthMm: 50, heightMm: 35, quantity: 100, budgetCny: 30 };

test('首版按单板报价，数字和单位归一，不补空字段', async () => {
  for (const text of [
    demo,
    '温湿度采集板，５ｃｍ＊３．５ｃｍ，按１００套报价，预算３０元以内。',
    '温湿度监测板，板宽50毫米、板高3.5厘米，单价≤30，数量100',
  ]) {
    assert.deepEqual(await parseWish(text), { intent: expected, source: 'local' });
  }
});

test('改版仅返回本轮明确改动的字段', async () => {
  assert.deepEqual(await revise('加一个光照传感器，板框、安装孔和 USB-C 接口位置不变。'),
    { light: true, moveHoles: false, moveUsb: false });
  assert.deepEqual(await revise('在温湿度监测板上加光照，外壳和接口别动'), { light: true, moveUsb: false });
  assert.deepEqual(await revise('移除光照传感器'), { light: false });
  assert.deepEqual(await revise('移除光照接口'), { light: false });
  assert.deepEqual(await revise('移除 BH1750 光照传感器'), { light: false });
  assert.deepEqual(await revise('添加 SHT30 和 BH1750'), { temperature: true, light: true, models:['BH1750','SHT30'] });
  assert.deepEqual(await revise('预算降到 10 元'), { budgetCny: 10 });
  assert.deepEqual(await revise('保留温湿度，再加光照'), { light: true });
  assert.deepEqual(await revise('光照检测不要了，单板预算提高到35.5元'), { light: false, budgetCny: 35.5 });
});

test('识别否定、保留、移位与锁定，不把保留命令误判为删除', async () => {
  for (const [text, patch] of [
    ['不要光照，温湿度保留', { light: false }],
    ['不增加光照模块，预算28元', { budgetCny: 28 }],
    ['不要移除光照，预算28元', { budgetCny: 28 }],
    ['锁定 USB-C 和安装孔，再加光照', { moveUsb: false, moveHoles: false, light: true }],
    ['移除光照但别动接口', { light: false, moveUsb: false }],
    ['把 USB-C 接口向右移动 3 mm', { moveUsb: true }],
    ['USB-C 口往右挪 2mm，安装孔不动', { moveUsb: true, moveHoles: false }],
    ['安装孔左移1毫米，USB-C原样', { moveHoles: true, moveUsb: false }],
    ['别移动 USB-C，保留安装孔，新增光照', { moveUsb: false, moveHoles: false, light: true }],
  ]) assert.deepEqual(await revise(text), patch, text);
});

test('不因否定操作删除已有模块，也不将单板预算解释为数量', async () => {
  for (const phrase of ['不要删掉光照', '不要拆除光照', '不用新增光照', '光照模块别删掉']) {
    assert.deepEqual(await revise(phrase + '，单板预算 28 块'), {budgetCny:28}, phrase);
  }
  assert.deepEqual((await parseWish('做100块温湿度板，单板物料费不超过10块')).intent,
    {quantity:100,temperature:true,budgetCny:10});
  assert.equal((await revise('批量1200')).quantity,1200);
  assert.ok((await revise('温湿度板，USB端口在右侧')).unsupported?.length);
  for (const phrase of ['温湿度板，运行频率400kHz，供电12V', '加光照，把 J1 移动 3 mm', '温湿度，使用 12V 供电']) {
    assert.ok((await revise(phrase)).unsupported?.length, phrase);
  }
});

test('不明确、未知硬件和矛盾需求不能无提示地变成可执行修改', async () => {
  for (const text of [
    '做个更智能的东西', '加蓝牙', '做个温湿度板，加空气污染传感器',
    '做个温湿度板，同时加光照和超声波传感器', '给监测板增加一个自定义模块',
    '做温湿度板，预算低一点', '温湿度板，50mm', '温湿度板，宽 0 毫米', '做 1.5 套温湿度板',
    '做温湿度板，预算 -2 元', '100套总预算3000元', '预算10元，预算20元',
    '加光照并移除光照', '先移动 USB-C，然后锁定 USB-C', '50x35mm，尺寸为30x20mm',
    '做温湿度板，要求六层板', '做 USB-C 供电的温湿度板，要求四层板', '加光照，预算 30 美元', '温湿度板配上 BME680', '加光照和红外',
  ]) assert.ok((await revise(text)).unsupported?.length, text);
});

function fakeReply(body, extra = {}) {
  return {
    ok: true,
    json: async () => ({
      model: 'runtime-release',
      choices: [{ message: { content: typeof body === 'string' ? body : JSON.stringify(body) },
        finish_reason: 'stop', ...extra }],
    }),
  };
}
const secret = 'private-local-test-value';
const providers = [
  ['openai', 'OPENAI_API_KEY', 'https://api.openai.com/v1/chat/completions'],
  ['deepseek', 'DEEPSEEK_API_KEY', 'https://api.deepseek.com/chat/completions'],
  ['qwen', 'DASHSCOPE_API_KEY', 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions'],
];
for (const [provider, keyVariable, target] of providers) {
  test(provider + ' 使用对应域名和 JSON 模式，并记录服务返回的模型标识（模拟响应）', async () => {
    let request;
    const result = await parseWish(demo, {
      provider, env: { [keyVariable]: secret, [provider.toUpperCase() + '_MODEL']: 'test-model' },
      fetchImpl: async (url, options) => {
        request = { url, ...options, body: JSON.parse(options.body) };
        return fakeReply(expected);
      },
    });
    assert.equal(request.url, target);
    assert.equal(request.redirect, 'error');
    assert.equal(request.method, 'POST');
    assert.equal(request.headers.Authorization, 'Bearer ' + secret);
    assert.equal(request.body.model, 'test-model');
    assert.deepEqual(request.body.response_format, { type: 'json_object' });
    assert.equal(request.body.messages.at(-1).content, demo);
    assert.equal(JSON.stringify(request.body).includes(secret), false);
    assert.deepEqual(result, { source: provider, intent: expected, model: 'runtime-release' });
  });
}

const options = {
  env: { OPENAI_API_KEY: secret },
  provider: 'openai', model: 'test-release', isRevision: true,
};
test('本地解析不读取环境变量、不联网；错误配置不回退或调用网络', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; };
  const env = new Proxy({}, { get() { throw new Error('读取密钥'); } });
  await parseWish(demo, { env, fetchImpl });
  for (const text of ['', '  ', null, {}, 'a'.repeat(2001)]) {
    await assert.rejects(parseWish(text, { ...options, fetchImpl }), /需求/);
  }
  for (const provider of ['other', '__proto__', 'constructor', 'qwen']) {
    await assert.rejects(parseWish(demo, { provider, env: {}, fetchImpl }), /请/);
  }
  assert.equal(calls, 0);
});

test('拒绝非白名单字段、超范围数值和类型伪装', async () => {
  for (const value of [
    null, {}, [], { code: 'return true', light: true }, { light: 'false' }, { temperature: 1 },
    { budgetCny: -1 }, { quantity: 4.5 }, { unsupported: [42] }, '{"__proto__":{}}',
    '{"light":true,"budgetCny":1e309}',
  ]) {
    await assert.rejects(parseWish('加光照', { ...options, fetchImpl: async () => fakeReply(value) }), /字段/);
  }
});

test('模型遗漏、补造或颠倒用户约束时标为待确认', async () => {
  for (const patch of [{ light: false }, { light: true }, { light: true, moveUsb: false, widthMm: 80 }]) {
    const result = await parseWish('加光照，接口别动', { ...options, fetchImpl: async () => fakeReply(patch) });
    assert.ok(result.intent.unsupported?.length);
  }
});

test('请求错误、服务返回、截断文本和拒答均不泄露密钥', async () => {
  for (const fetchImpl of [
    async () => { throw new Error('网络错误 ' + secret); },
    async () => ({ ok: false, status: 401, statusText: secret }),
    async () => fakeReply('   '),
    async () => fakeReply({ light: true }, { finish_reason: 'length' }),
    async () => fakeReply({ light: true }, { message: { refusal: secret } }),
    async () => fakeReply({ unsupported: [secret] }),
  ]) {
    await assert.rejects(parseWish('加光照', { ...options, fetchImpl }),
      error => error.message.includes('模型') && !error.message.includes(secret));
  }
});
