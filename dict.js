// 解析 words/w1.js ~ w7.js 中的词库
// 每行格式：english|词性|中文释义|例句(目标词用 *星号* 标出)|例句中文翻译
const TOEIC_WORDS = (() => {
  const seen = new Set();
  const list = [];
  const parts = window.TOEIC_PARTS || [];
  parts.join('\n').split('\n').forEach(line => {
    line = line.trim();
    if (!line) return;
    const f = line.split('|').map(s => s.trim());
    const [en, pos, zh, ex, exZh] = f;
    if (!en || !zh || seen.has(en.toLowerCase())) return;
    seen.add(en.toLowerCase());
    list.push({ en, pos: pos || '', zh, ex: ex || '', exZh: exZh || '' });
  });
  list.sort((a, b) => a.en.localeCompare(b.en));
  return list;
})();
