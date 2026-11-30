// 高德 Web 服务 Key 配置。
// 浏览器直连高德时 Key 会出现在网络请求中，请在高德控制台限制允许的域名/IP。
window.BUS_DATA_CONFIG = {
  geocoderOrder: ['amap'],
  plannerOrder: ['amap'],
  stationProvider: 'amap',
  amap: {
    enabled: true,
    key: '6feb4c0dd6437b129beadac5319dca1a',
    city: '厦门市',
    // 公交站点/线路接口使用不带“市”的城市名称，否则会返回 INVALID_PARAMS。
    busCity: '厦门',
    // 如果高德控制台启用了 Web 服务安全密钥，在这里填写 jscode。
    securityCode: ''
  }
};

window.AMAP_JS_API_KEY = window.BUS_DATA_CONFIG.amap.key;

