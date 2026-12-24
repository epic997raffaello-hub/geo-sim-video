// 把 timeline.js / places.js 导出为 JSON，供音频脚本使用，保证音画同步
const path = require('path');
global.window = {};
require(path.join(__dirname, '..', 'engine', 'timeline.js'));
require(path.join(__dirname, '..', 'engine', 'places.js'));
const out = process.argv[2] || path.join(__dirname, '..', 'build', 'timeline.json');
require('fs').mkdirSync(path.dirname(out), { recursive: true });
require('fs').writeFileSync(out, JSON.stringify({ TL: window.TL, PLACES: window.PLACES }));
console.log('wrote', out);
