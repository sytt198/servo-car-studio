export async function askMotionProvider({endpoint, model, apiKey, prompt, previous, signal}) {
  const url = new URL(endpoint);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw new Error('模型地址请使用 HTTPS 或本机 HTTP。');
  if (url.username || url.password || url.hash || url.search) throw new Error('模型地址请填写不含凭据和查询参数的完整接口路径。');
  if (!model.trim()) throw new Error('请填写模型名。');
  const response = await fetch(url, {
    method: 'POST', signal, redirect: 'error', credentials: 'omit',
    headers: {'Content-Type': 'application/json', ...(apiKey ? {Authorization: `Bearer ${apiKey}`} : {})},
    body: JSON.stringify({ model: model.trim(), messages: [
      {role: 'system', content: '把用户需求改写成双连续舵机小车的有限动作序列。只输出 JSON 对象 {"steps":[{"left":0.4,"right":0.4,"ms":1000}]}。left/right 为 -1 到 1 的左右轮逻辑方向与功率。前进双正，左转左轮较慢或逆转。ms 为整数毫秒。最多 12 段，每段不超过 5000ms，总时长不超过 20000ms，最后停车。不得输出脚本、GPIO、串口或额外功能。'},
      {role: 'user', content: JSON.stringify({intent: prompt.slice(0, 1400), currentSteps: previous})},
    ]}),
  });
  if (!response.ok) throw new Error(`模型请求返回 HTTP ${response.status}。`);
  const result = await response.json();
  const content = result.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || content.length > 16000) throw new Error('模型未返回有效的动作内容。');
  const payload = JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
  if (!Array.isArray(payload.steps)) throw new Error('模型返回缺少 steps。');
  return payload.steps.map(({left, right, ms}) => ({left, right, ms}));
}
