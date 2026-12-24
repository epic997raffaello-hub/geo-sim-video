// EP01 地点表：x=经度, y=纬度, k=city|cap, f=阵营键（决定城市点颜色）
window.PLACES = {
  // 中国（大陆）
  shanghai:   { n: '上海',     x: 121.47, y: 31.23, k: 'cap',  f: 'cn' },
  shenzhen:   { n: '深圳',     x: 114.06, y: 22.54, k: 'city', f: 'cn' },
  beijing:    { n: '北京',     x: 116.40, y: 39.90, k: 'cap',  f: 'cn' },
  wuxi:       { n: '无锡',     x: 120.30, y: 31.57, k: 'city', f: 'cn' },
  hefei:      { n: '合肥',     x: 117.27, y: 31.86, k: 'city', f: 'cn', iso: 'cn' },
  // 中国台湾地区
  hsinchu:    { n: '新竹',     x: 120.97, y: 24.80, k: 'city', f: 'cn' },
  // 欧洲
  eindhoven:  { n: '埃因霍温', x: 5.47,   y: 51.44, k: 'city', f: 'eu' },
  brussels:   { n: '布鲁塞尔', x: 4.35,   y: 50.85, k: 'cap',  f: 'eu', iso: 'eu' },
  dresden:    { n: '德累斯顿', x: 13.74,  y: 51.05, k: 'city', f: 'eu' },
  // 日本
  tokyo:      { n: '东京',     x: 139.69, y: 35.69, k: 'cap',  f: 'jp', iso: 'jp' },
  kumamoto:   { n: '熊本',     x: 130.70, y: 32.80, k: 'city', f: 'jp' },
  // 韩国
  seoul:      { n: '首尔',     x: 126.98, y: 37.57, k: 'cap',  f: 'kr' },
  pyeongtaek: { n: '平泽',     x: 127.11, y: 36.99, k: 'city', f: 'kr' },
  // 美国
  washington: { n: '华盛顿',   x: -77.04, y: 38.90, k: 'cap',  f: 'us', iso: 'us' },
  santaclara: { n: '圣克拉拉', x: -121.95, y: 37.35, k: 'city', f: 'us' },
  // 全球南方 / 中东
  newdelhi:   { n: '新德里',   x: 77.21,  y: 28.61, k: 'cap',  f: 'gs', iso: 'in' },
  bengaluru:  { n: '班加罗尔', x: 77.59,  y: 12.97, k: 'city', f: 'gs' },
  hochiminh:  { n: '胡志明市', x: 106.63, y: 10.82, k: 'city', f: 'gs' },
  penang:     { n: '槟城',     x: 100.33, y: 5.41,  k: 'city', f: 'gs' },
  singapore:  { n: '新加坡',   x: 103.82, y: 1.35,  k: 'city', f: 'gs' },
  riyadh:     { n: '利雅得',   x: 46.72,  y: 24.69, k: 'cap',  f: 'gs', iso: 'sa' },
  dubai:      { n: '迪拜',     x: 55.27,  y: 25.20, k: 'city', f: 'gs' },
  abudhabi:   { n: '阿布扎比', x: 54.37,  y: 24.45, k: 'cap',  f: 'gs', iso: 'ae' },
  nairobi:    { n: '内罗毕',   x: 36.82,  y: -1.29, k: 'cap',  f: 'gs', iso: 'ke' }
};
