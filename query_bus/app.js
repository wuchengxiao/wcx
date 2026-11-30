(() => {
  'use strict';

  /**
   * 高德开放平台数据配置：
   *
   * ./config.js 注入高德 Web 服务 Key。浏览器直连时 Key 必然会出现在请求
   * 中，请在高德控制台为 Key 配置允许的域名/IP；生产环境建议改由服务端
   * 代理高德接口。高德开放平台目前不提供本页面所需的车辆级实时位置，
   * 因此车辆接口仍只接受使用方自行提供的已授权公开 JSON 接口。接口为空时，
   * 页面会明确显示“未接入”，不会创建模拟车辆或虚构到站时间。
   *
   * 可在 app.js 之前增加：
   * window.BUS_REALTIME_CONFIG = {
   *   arrivalsUrl: 'https://your-authorized-host/arrivals',
   *   vehiclesUrl: 'https://your-authorized-host/vehicles',
   *   refreshMs: 20000,
   *   staleAfterMs: 120000
   * };
   *
   * URL 支持以下查询占位符：
   * {cityId} {stopId} {lat} {lon} {lineRef} {lineId} {direction}
   *
   * 可选运行时配置（默认已由 config.js 配置为高德）：
   * window.BUS_DATA_CONFIG = {
   *   geocoderOrder: ['amap'],
   *   plannerOrder: ['amap'],
   *   stationProvider: 'amap',
   *   amap: { enabled: true, key: 'your-amap-key' }
   * };
   */
  const runtimeRealtimeConfig = window.BUS_REALTIME_CONFIG || {};
  const runtimeDataConfig = window.BUS_DATA_CONFIG || {};
  const CONFIG = {
    city: {
      id: 'xiamen',
      name: '厦门市',
      center: [24.4798, 118.0894],
      bounds: {
        minLat: 23.95,
        maxLat: 24.9,
        minLon: 117.85,
        maxLon: 118.55
      }
    },
    geocoder: {
      limit: 6,
      timeoutMs: 12000,
      order: ['amap'],
      providers: {
        amap: {
          enabled: true,
          allowWithoutKey: false,
          key: '',
          securityCode: '',
          city: '厦门市',
          busCity: '厦门',
          coordinateSystem: 'gcj02',
          url: 'https://restapi.amap.com/v3/geocode/geo',
          placeSearchUrl: 'https://restapi.amap.com/v3/place/text',
          stopSearchUrl: 'https://restapi.amap.com/v3/bus/stopname',
          lineSearchUrl: 'https://restapi.amap.com/v3/bus/linename',
          reverseUrl: 'https://restapi.amap.com/v3/geocode/regeo',
          transitUrl: 'https://restapi.amap.com/v3/direction/transit/integrated',
          stopOffset: 20
        }
      }
    },
    stationProvider: 'amap',
    planner: {
      timeoutMs: 18000,
      itineraries: 5
    },
    realtime: {
      arrivalsUrl: '',
      vehiclesUrl: '',
      timeoutMs: 18000,
      refreshMs: 20000,
      staleAfterMs: 120000,
      offlineAfterMs: 360000
    }
  };
  const runtimeGeocoderConfig = runtimeDataConfig.geocoder || {};
  const runtimeProviderOverrides = runtimeDataConfig.providers || {};
  const configuredGeocoderOrder = runtimeDataConfig.geocoderOrder || runtimeGeocoderConfig.order;
  if (Array.isArray(configuredGeocoderOrder) && configuredGeocoderOrder.length) {
    const validOrder = configuredGeocoderOrder
      .map((provider) => String(provider).toLowerCase())
      .filter((provider) => provider === 'amap');
    if (validOrder.length) CONFIG.geocoder.order = [...new Set(validOrder)];
  }
  ['amap'].forEach((providerName) => {
    Object.assign(
      CONFIG.geocoder.providers[providerName],
      runtimeProviderOverrides[providerName] || {},
      runtimeDataConfig[providerName] || {},
      runtimeGeocoderConfig.providers?.[providerName] || {},
      runtimeGeocoderConfig[providerName] || {}
    );
  });
  CONFIG.stationProvider = String(runtimeDataConfig.stationProvider || CONFIG.stationProvider).toLowerCase();
  Object.assign(CONFIG.realtime, runtimeRealtimeConfig);

  const state = {
    locations: {
      origin: { query: '', place: null, debounce: null, requestId: 0 },
      destination: { query: '', place: null, debounce: null, requestId: 0 },
      stop: { query: '', place: null, debounce: null, requestId: 0 }
    },
    plans: [],
    selectedPlan: null,
    selectedStop: null,
    stopData: null,
    selectedLine: null,
    lineGeometry: [],
    vehicleData: null,
    map: null,
    routeLayer: null,
    stopMarker: null,
    vehicleMarkers: new Map(),
    stopRefreshTimer: null,
    vehicleRefreshTimer: null,
    stopRequestId: 0,
    vehicleRequestId: 0,
    lastError: null
  };

  const dom = {
    form: document.getElementById('search-form'),
    searchButton: document.getElementById('search-button'),
    refreshButton: document.getElementById('refresh-button'),
    citySelect: document.getElementById('city-select'),
    swapButton: document.getElementById('swap-button'),
    globalStatus: document.getElementById('global-status'),
    originInput: document.getElementById('origin-input'),
    destinationInput: document.getElementById('destination-input'),
    stopInput: document.getElementById('stop-search-input'),
    originSuggestions: document.getElementById('origin-suggestions'),
    destinationSuggestions: document.getElementById('destination-suggestions'),
    stopSuggestions: document.getElementById('stop-search-suggestions'),
    stopSearchForm: document.getElementById('stop-search-form'),
    stopSearchButton: document.getElementById('stop-search-button'),
    lineSearchForm: document.getElementById('line-search-form'),
    lineSearchInput: document.getElementById('line-search-input'),
    lineDirectionInput: document.getElementById('line-direction-input'),
    lineSearchButton: document.getElementById('line-search-button'),
    geocoderSource: document.getElementById('geocoder-source'),
    plannerSource: document.getElementById('planner-source'),
    realtimeSource: document.getElementById('realtime-source'),
    planMeta: document.getElementById('plan-meta'),
    planList: document.getElementById('plan-list'),
    stopPanel: document.getElementById('stop-panel'),
    stopName: document.getElementById('stop-name'),
    stopSubtitle: document.getElementById('stop-subtitle'),
    stopContext: document.getElementById('stop-context'),
    stopStatus: document.getElementById('stop-status'),
    directionFilter: document.getElementById('direction-filter'),
    lineFilter: document.getElementById('line-filter'),
    refreshStopButton: document.getElementById('refresh-stop-button'),
    arrivalList: document.getElementById('arrival-list'),
    vehiclePanel: document.getElementById('vehicle-panel'),
    selectedLineName: document.getElementById('selected-line-name'),
    selectedLineDirection: document.getElementById('selected-line-direction'),
    vehicleFreshness: document.getElementById('vehicle-freshness'),
    refreshVehicleButton: document.getElementById('refresh-vehicle-button'),
    vehicleMap: document.getElementById('vehicle-map'),
    mapNote: document.getElementById('map-note'),
    vehicleCount: document.getElementById('vehicle-count'),
    vehicleList: document.getElementById('vehicle-list')
  };

  class DataError extends Error {
    constructor(message, code = 'data_error') {
      super(message);
      this.name = 'DataError';
      this.code = code;
    }
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function firstValue(...values) {
    return values.find((value) => value !== undefined && value !== null && String(value).trim() !== '') ?? '';
  }

  function setGlobalStatus(message = '', type = 'error') {
    if (!message) {
      dom.globalStatus.hidden = true;
      dom.globalStatus.textContent = '';
      dom.globalStatus.className = 'status-banner';
      return;
    }
    dom.globalStatus.hidden = false;
    dom.globalStatus.textContent = message;
    dom.globalStatus.className = `status-banner${type === 'info' ? ' is-info' : ''}`;
  }

  function setInlineStatus(message, type = '') {
    dom.stopStatus.textContent = message;
    dom.stopStatus.className = `inline-status${type ? ` is-${type}` : ''}`;
  }

  function setSourceChip(source, message, muted = false) {
    const chip = dom[`${source}Source`];
    if (!chip) return;
    chip.className = `source-chip${muted ? ' source-chip-muted' : ''}`;
    chip.innerHTML = `<i></i>${escapeHtml(message)}`;
  }

  function providerLabel(providerName) {
    return providerName === 'amap' ? '高德' : providerName;
  }

  function getStationProvider() {
    return String(CONFIG.stationProvider || '').trim().toLowerCase();
  }

  function isProviderConfigured(providerName) {
    const provider = CONFIG.geocoder.providers[providerName];
    return Boolean(provider?.enabled && (provider.key || provider.allowWithoutKey));
  }

  function getLocationElements(field) {
    if (field === 'origin') return { input: dom.originInput, target: dom.originSuggestions };
    if (field === 'destination') return { input: dom.destinationInput, target: dom.destinationSuggestions };
    return { input: dom.stopInput, target: dom.stopSuggestions };
  }

  function setLoading(button, loading) {
    if (!button) return;
    button.classList.toggle('is-loading', loading);
    button.disabled = loading;
  }

  function assertXiamen(place) {
    const [lon, lat] = place.coordinates;
    const withinBounds = lat >= CONFIG.city.bounds.minLat
      && lat <= CONFIG.city.bounds.maxLat
      && lon >= CONFIG.city.bounds.minLon
      && lon <= CONFIG.city.bounds.maxLon;
    const cityText = `${place.city || ''}${place.state || ''}${place.label || ''}`;
    if (!withinBounds && !cityText.includes('厦门')) {
      throw new DataError('目前只支持厦门市范围，请选择厦门市内的地点或公交站。', 'outside_city');
    }
  }

  function formatPlace(properties, coordinates) {
    const name = firstValue(properties.name, properties.street, properties.locality, '未命名地点');
    const detail = [
      properties.street && properties.street !== name ? properties.street : '',
      properties.district,
      properties.city,
      properties.state
    ].filter(Boolean).filter((value, index, list) => list.indexOf(value) === index).join(' · ');
    return {
      id: `${properties.osm_type || 'place'}-${properties.osm_id || `${coordinates[0]}-${coordinates[1]}`}`,
      name,
      label: name,
      detail: detail || '厦门市',
      city: firstValue(properties.city, properties.county, ''),
      state: firstValue(properties.state, ''),
      type: firstValue(properties.type, properties.osm_value, '地点'),
      coordinates: [Number(coordinates[0]), Number(coordinates[1])],
      coordinateOrder: 'lonlat'
    };
  }

  function showSuggestions(field, items, message = '') {
    const { input, target } = getLocationElements(field);
    if (!input || !target) return;
    if (message) {
      target.innerHTML = `<div class="suggestion-item" role="status"><span class="suggestion-icon" aria-hidden="true">!</span><span class="suggestion-copy"><strong>${escapeHtml(message)}</strong><small>请修改关键词后重试</small></span></div>`;
    } else {
      target.innerHTML = items.map((place, index) => `
        <button class="suggestion-item" type="button" role="option" data-field="${field}" data-index="${index}">
          <span class="suggestion-icon" aria-hidden="true">${place.type === 'bus_stop' || place.type === 'platform' ? '●' : '⌖'}</span>
          <span class="suggestion-copy">
            <strong>${escapeHtml(place.name)}</strong>
            <small>${escapeHtml(place.detail)}</small>
          </span>
        </button>
      `).join('');
      target._items = items;
    }
    target.classList.add('is-visible');
    input.setAttribute('aria-expanded', 'true');
  }

  function hideSuggestions(field) {
    const { input, target } = getLocationElements(field);
    if (!input || !target) return;
    target.classList.remove('is-visible');
    target.innerHTML = '';
    input.setAttribute('aria-expanded', 'false');
  }

  function setLocationValue(field, place) {
    const locationState = state.locations[field];
    const { input } = getLocationElements(field);
    if (!locationState || !input || !place) return;
    const label = firstValue(place.label, place.name, '未命名地点');
    locationState.place = { ...place, label };
    locationState.query = label;
    input.value = label;
    hideSuggestions(field);
  }

  async function geocode(query, options = {}) {
    const trimmed = String(query || '').trim();
    if (trimmed.length < 2) {
      throw new DataError('请输入至少 2 个字符的地点或站点名称。', 'short_query');
    }
    if (options.stationOnly) {
      const stationProvider = getStationProvider();
      if (!stationProvider || !CONFIG.geocoder.providers[stationProvider]) {
        throw new DataError(`当前不支持站点数据源“${stationProvider || '未配置'}”。`, 'station_provider_unsupported');
      }
      if (!isProviderConfigured(stationProvider)) {
        throw new DataError(`站点数据源“${providerLabel(stationProvider)}”尚未完成配置。`, 'station_provider_unconfigured');
      }
    }
    let hadResponse = false;
    let lastError = null;
    const providerOrder = options.stationOnly ? [getStationProvider()] : CONFIG.geocoder.order;
    for (const providerName of providerOrder) {
      if (!isProviderConfigured(providerName)) continue;
      try {
        const places = await queryGeocoderProvider(providerName, trimmed, options);
        hadResponse = true;
        if (places.length) {
          setSourceChip('geocoder', `地点搜索 · ${providerLabel(providerName)}`);
          return places;
        }
      } catch (error) {
        lastError = error;
      }
    }
    if (!hadResponse && lastError) {
      setSourceChip('geocoder', '地点搜索 · 暂不可用', true);
      throw lastError;
    }
    return [];
  }

  async function reverseGeocode(lat, lon) {
    let lastError = null;
    for (const providerName of CONFIG.geocoder.order) {
      if (!isProviderConfigured(providerName)) continue;
      try {
        const place = await reverseGeocodeWithProvider(providerName, lat, lon);
        if (place) {
          setSourceChip('geocoder', `地点搜索 · ${providerLabel(providerName)}`);
          return place;
        }
      } catch (error) {
        lastError = error;
      }
    }
    if (lastError) {
      setSourceChip('geocoder', '地点搜索 · 暂不可用', true);
      throw lastError;
    }
    throw new DataError('无法把当前位置解析为地点，请手动输入出发地。', 'reverse_geocode_empty');
  }

  async function queryGeocoderProvider(providerName, query, options = {}) {
    if (providerName !== 'amap') throw new DataError('当前仅支持高德地点搜索。', 'geocoder_provider_unsupported');
    if (options.stationOnly) return queryStationProvider(providerName, query, options);
    const provider = CONFIG.geocoder.providers[providerName];
    const poiPlaces = await queryAmapPlaces(query, options);
    if (poiPlaces.length) return poiPlaces.slice(0, options.limit || CONFIG.geocoder.limit);
    const url = buildProviderUrl(providerName, provider.url, {
      address: query,
      city: provider.city || CONFIG.city.name,
      output: 'json'
    });
    const payload = await requestJson(url, CONFIG.geocoder.timeoutMs, '高德地点搜索');
    assertProviderResponse(providerName, payload, '高德地点搜索');
    return (Array.isArray(payload?.geocodes) ? payload.geocodes : [])
      .map((item) => formatAmapPlace(item))
      .filter(Boolean)
      .slice(0, options.limit || CONFIG.geocoder.limit);
  }

  async function queryAmapPlaces(query, options = {}) {
    const provider = CONFIG.geocoder.providers.amap;
    if (!provider.placeSearchUrl) return [];
    const url = buildProviderUrl('amap', provider.placeSearchUrl, {
      keywords: query,
      city: provider.city || CONFIG.city.name,
      citylimit: 'true',
      offset: options.limit || CONFIG.geocoder.limit,
      page: '1',
      extensions: 'all',
      ...(options.types ? { types: options.types } : {})
    });
    const payload = await requestJson(url, CONFIG.geocoder.timeoutMs, '高德地点搜索');
    assertProviderResponse('amap', payload, '高德地点搜索');
    return (Array.isArray(payload?.pois) ? payload.pois : [])
      .map((item) => formatAmapPoi(item))
      .filter(Boolean);
  }

  async function queryAmapBusStops(query, options = {}) {
    const provider = CONFIG.geocoder.providers.amap;
    if (!provider.stopSearchUrl) return [];
    const url = buildProviderUrl('amap', provider.stopSearchUrl, {
      keywords: query,
      city: provider.busCity || provider.city || CONFIG.city.name,
      offset: options.limit || CONFIG.geocoder.limit,
      page: '1'
    });
    const payload = await requestJson(url, CONFIG.geocoder.timeoutMs, '高德公交站点搜索');
    assertProviderResponse('amap', payload, '高德公交站点搜索');
    return asObjectArray(payload?.busstops)
      .map((item) => formatAmapBusStop(item))
      .filter(Boolean);
  }

  async function queryStationProvider(providerName, query, options = {}) {
    if (providerName !== 'amap') {
      throw new DataError(`当前不支持站点搜索数据源“${providerName || '未配置'}”。`, 'station_provider_unsupported');
    }
    return queryAmapBusStops(query, options);
  }

  async function queryAmapBusLines(query, direction = '') {
    const provider = CONFIG.geocoder.providers.amap;
    if (!provider.lineSearchUrl) return [];
    const url = buildProviderUrl('amap', provider.lineSearchUrl, {
      keywords: query,
      city: provider.busCity || provider.city || CONFIG.city.name,
      extensions: 'all'
    });
    const payload = await requestJson(url, CONFIG.geocoder.timeoutMs, '高德公交线路搜索');
    assertProviderResponse('amap', payload, '高德公交线路搜索');
    const buslines = asObjectArray(payload?.buslines);
    const normalizedQuery = normalizeRouteKeyword(query);
    const normalizedDirection = normalizeRouteKeyword(direction);
    const matches = buslines.filter((item) => {
      const name = normalizeRouteKeyword(item?.name);
      return !normalizedQuery || name.startsWith(normalizedQuery) || name.includes(normalizedQuery);
    });
    const ordered = normalizedDirection
      ? [
        ...matches.filter((item) => normalizeRouteKeyword(item?.end_stop).includes(normalizedDirection)),
        ...matches.filter((item) => !normalizeRouteKeyword(item?.end_stop).includes(normalizedDirection))
      ]
      : matches;
    return ordered.map((item) => normalizeAmapLine(item)).filter(Boolean);
  }

  function normalizeAmapLine(item) {
    if (!item) return null;
    const name = firstValue(item.name, '公交');
    return {
      id: `amap-line-${firstValue(item.id, name)}`,
      ref: extractAmapLineRef(name),
      name,
      direction: firstValue(item.end_stop, item.direction, '方向未提供'),
      operator: firstValue(item.company, ''),
      source: '高德开放平台',
      arrivals: [],
      realtimeStatus: CONFIG.realtime.vehiclesUrl ? 'unknown' : 'unavailable',
      amapLineId: firstValue(item.id, ''),
      amapDirectionId: firstValue(item.direc, ''),
      status: firstValue(item.status, ''),
      stops: normalizeAmapLineStops(item.busstops),
      geometry: firstValue(item.polyline, '')
    };
  }

  async function reverseGeocodeWithProvider(providerName, lat, lon) {
    if (providerName !== 'amap') throw new DataError('当前仅支持高德反向地理编码。', 'reverse_geocoder_provider_unsupported');
    const provider = CONFIG.geocoder.providers[providerName];
    const providerCoordinates = convertWgs84ToProvider(lon, lat, provider.coordinateSystem);
    const url = buildProviderUrl(providerName, provider.reverseUrl, {
      location: `${providerCoordinates[0]},${providerCoordinates[1]}`,
      extensions: 'all',
      output: 'json'
    });
    const payload = await requestJson(url, CONFIG.geocoder.timeoutMs, '高德当前位置解析');
    assertProviderResponse(providerName, payload, '高德当前位置解析');
    return payload?.regeocode ? formatAmapPlace(payload.regeocode, [lon, lat]) : null;
  }

  function buildProviderUrl(providerName, endpoint, params) {
    const provider = CONFIG.geocoder.providers[providerName];
    const url = new URL(endpoint, window.location.href);
    Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, String(value ?? '')));
    if (providerName === 'amap') {
      if (provider.key) url.searchParams.set('key', provider.key);
      if (provider.securityCode) url.searchParams.set('jscode', provider.securityCode);
    }
    return url.toString();
  }

  function assertProviderResponse(providerName, payload, label) {
    if (providerName === 'amap' && payload?.status !== undefined && String(payload.status) !== '1') {
      throw new DataError(`${label}返回失败：${payload.info || '服务未返回有效数据'}。`, 'provider_error');
    }
  }

  function formatAmapPlace(item, fallbackCoordinates = null) {
    const component = item?.addressComponent || {};
    const coordinates = normalizeProviderCoordinates(item?.location, 'gcj02') || fallbackCoordinates;
    if (!coordinates) return null;
    return formatExternalPlace('amap', item, coordinates, {
      id: firstValue(item?.adcode, item?.id, item?.formatted_address),
      name: firstValue(
        componentValue(component.neighborhood),
        componentValue(component.building),
        componentValue(component.township),
        item?.formatted_address
      ),
      detail: firstValue(item?.formatted_address, ''),
      street: firstValue(componentValue(component.street), componentValue(component.streetNumber), ''),
      district: componentValue(component.district),
      city: componentValue(component.city),
      state: componentValue(component.province)
    });
  }

  function formatAmapPoi(item) {
    const coordinates = normalizeProviderCoordinates(item?.location, 'gcj02');
    if (!coordinates) return null;
    const isBusStop = String(item?.typecode || '').startsWith('1507');
    return formatExternalPlace('amap', item, coordinates, {
      id: firstValue(item?.id, item?.navi_poiid, item?.name),
      name: firstValue(item?.name, item?.alias, '未命名地点'),
      detail: [item?.address, item?.adname, item?.cityname].filter(Boolean).join(' · '),
      street: item?.address || '',
      district: item?.adname || '',
      city: item?.cityname || '',
      state: item?.pname || '',
      type: isBusStop ? 'bus_stop' : '地点'
    });
  }

  function formatAmapBusStop(item) {
    const coordinates = normalizeAmapCoordinates(item);
    if (!coordinates) return null;
    const name = firstValue(item?.name, '未命名公交站').replace(/\(公交站\)$/, '');
    return formatExternalPlace('amap', item, coordinates, {
      id: firstValue(item?.id, name),
      name,
      detail: [item?.adname, item?.cityname, item?.address].filter(Boolean).join(' · '),
      district: item?.adname || '',
      city: item?.cityname || CONFIG.city.name,
      state: item?.pname || '',
      type: 'bus_stop'
    });
  }

  function formatExternalPlace(providerName, item, coordinates, fields) {
    const place = formatPlace({
      name: fields.name,
      street: fields.street,
      district: fields.district,
      city: fields.city,
      state: fields.state,
      type: fields.type || '地点',
      osm_type: providerName,
      osm_id: fields.id
    }, coordinates);
    place.id = `${providerName}-${firstValue(fields.id, coordinates.join('-'))}`;
    place.provider = providerLabel(providerName);
    place.detail = firstValue(fields.detail, place.detail, CONFIG.city.name);
    return place;
  }

  function componentValue(value) {
    if (!value || typeof value !== 'object') return value || '';
    return firstValue(value.name, value.title, value.text, '');
  }

  function normalizeAmapCoordinates(item) {
    return normalizeProviderCoordinates(item?.location || item?.position || item?.coord || item, 'gcj02');
  }

  function asObjectArray(value) {
    if (Array.isArray(value)) return value.filter((item) => item && typeof item === 'object');
    if (!value || typeof value !== 'object') return [];
    if (value.location || value.position || value.coord || value.lat !== undefined || value.latitude !== undefined
      || value.lng !== undefined || value.lon !== undefined || value.longitude !== undefined || value.name || value.id) {
      return [value];
    }
    return Object.values(value).flatMap((entry) => asObjectArray(entry));
  }

  function normalizeProviderCoordinates(value, coordinateSystem) {
    let pair = null;
    if (Array.isArray(value)) pair = [Number(value[0]), Number(value[1])];
    if (typeof value === 'string') {
      const parts = value.split(',').map(Number);
      if (parts.length >= 2) pair = [parts[0], parts[1]];
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      pair = [
        Number(firstValue(value.lng, value.lon, value.longitude, value.x)),
        Number(firstValue(value.lat, value.latitude, value.y))
      ];
    }
    if (!pair || !pair.every(Number.isFinite) || Math.abs(pair[0]) > 180 || Math.abs(pair[1]) > 90) return null;
    return convertProviderToWgs84(pair[0], pair[1], coordinateSystem);
  }

  function convertWgs84ToProvider(lon, lat, coordinateSystem) {
    if (coordinateSystem === 'gcj02') return wgs84ToGcj02(lon, lat);
    return [lon, lat];
  }

  function convertProviderToWgs84(lon, lat, coordinateSystem) {
    if (coordinateSystem === 'gcj02') return gcj02ToWgs84(lon, lat);
    return [lon, lat];
  }

  function outOfChina(lon, lat) {
    return lon < 72.004 || lon > 137.8347 || lat < 0.8293 || lat > 55.8271;
  }

  function transformLat(x, y) {
    let ret = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    ret += (20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2 / 3;
    ret += (20 * Math.sin(y * Math.PI) + 40 * Math.sin(y / 3 * Math.PI)) * 2 / 3;
    ret += (160 * Math.sin(y / 12 * Math.PI) + 320 * Math.sin(y * Math.PI / 30)) * 2 / 3;
    return ret;
  }

  function transformLon(x, y) {
    let ret = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    ret += (20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2 / 3;
    ret += (20 * Math.sin(x * Math.PI) + 40 * Math.sin(x / 3 * Math.PI)) * 2 / 3;
    ret += (150 * Math.sin(x / 12 * Math.PI) + 300 * Math.sin(x / 30 * Math.PI)) * 2 / 3;
    return ret;
  }

  function wgs84ToGcj02(lon, lat) {
    if (outOfChina(lon, lat)) return [lon, lat];
    const a = 6378245;
    const ee = 0.006693421622965943;
    const dLat = transformLat(lon - 105, lat - 35);
    const dLon = transformLon(lon - 105, lat - 35);
    const radLat = lat / 180 * Math.PI;
    const magic = 1 - ee * Math.sin(radLat) ** 2;
    const sqrtMagic = Math.sqrt(magic);
    return [
      lon + (dLon * 180) / (a / sqrtMagic * Math.cos(radLat) * Math.PI),
      lat + (dLat * 180) / (a * (1 - ee) / (magic * sqrtMagic) * Math.PI)
    ];
  }

  function gcj02ToWgs84(lon, lat) {
    if (outOfChina(lon, lat)) return [lon, lat];
    const [gcjLon, gcjLat] = wgs84ToGcj02(lon, lat);
    return [lon * 2 - gcjLon, lat * 2 - gcjLat];
  }

  async function requestJson(url, timeoutMs, label) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal
      });
      if (!response.ok) {
        throw new DataError(`${label}服务返回 HTTP ${response.status}。`, 'http_error');
      }
      let payload;
      try {
        payload = await response.json();
      } catch {
        throw new DataError(`${label}服务返回的数据不是有效 JSON。`, 'invalid_json');
      }
      return payload;
    } catch (error) {
      if (error.name === 'AbortError') {
        throw new DataError(`${label}请求超时，请稍后重试。`, 'timeout');
      }
      if (error instanceof DataError) throw error;
      throw new DataError(`${label}请求失败。请检查网络或浏览器跨域限制。`, 'network_error');
    } finally {
      window.clearTimeout(timeout);
    }
  }


  function wireLocationInput(field) {
    const { input } = getLocationElements(field);
    const locationState = state.locations[field];
    if (!input || !locationState) return;
    input.addEventListener('input', () => {
      locationState.query = input.value;
      locationState.place = null;
      window.clearTimeout(locationState.debounce);
      if (input.value.trim().length < 2) {
        hideSuggestions(field);
        return;
      }
      showSuggestions(field, [], '正在搜索…');
      locationState.debounce = window.setTimeout(async () => {
        const requestId = ++locationState.requestId;
        try {
          const places = await geocode(input.value, field === 'stop' ? { stationOnly: true } : {});
          if (requestId !== locationState.requestId) return;
          if (!places.length) {
            showSuggestions(field, [], '没有找到匹配地点');
            return;
          }
          showSuggestions(field, places);
        } catch (error) {
          if (requestId !== locationState.requestId) return;
          showSuggestions(field, [], error.message);
        }
      }, 320);
    });

    input.addEventListener('focus', () => {
      if (input.value.trim().length >= 2 && input.value !== locationState.place?.label) {
        input.dispatchEvent(new Event('input'));
      }
    });
  }

  function wireSuggestionClicks() {
    [dom.originSuggestions, dom.destinationSuggestions, dom.stopSuggestions].filter(Boolean).forEach((list) => {
      list.addEventListener('click', (event) => {
        const button = event.target.closest('.suggestion-item[data-field]');
        if (!button) return;
        const field = button.dataset.field;
        const items = list._items || [];
        const place = items[Number(button.dataset.index)];
        if (place) setLocationValue(field, place);
      });
    });
  }

  function useCurrentLocation() {
    if (!navigator.geolocation) {
      setGlobalStatus('当前浏览器不支持定位，请手动输入出发地。');
      return;
    }
    const action = document.querySelector('[data-location-action="origin"]');
    setLoading(action, true);
    setGlobalStatus('正在获取当前位置…', 'info');
    navigator.geolocation.getCurrentPosition(async (position) => {
      try {
        const place = await reverseGeocode(position.coords.latitude, position.coords.longitude);
        assertXiamen(place);
        place.label = `当前位置 · ${place.name}`;
        setLocationValue('origin', place);
        setGlobalStatus('已使用当前位置作为出发地。', 'info');
      } catch (error) {
        setGlobalStatus(error.message);
      } finally {
        setLoading(action, false);
      }
    }, () => {
      setLoading(action, false);
      setGlobalStatus('无法获取当前位置，请允许定位权限或手动输入出发地。');
    }, {
      enableHighAccuracy: false,
      timeout: 10000,
      maximumAge: 60000
    });
  }

  function swapLocations() {
    const origin = state.locations.origin;
    const destination = state.locations.destination;
    state.locations.origin = { ...destination, debounce: null, requestId: 0 };
    state.locations.destination = { ...origin, debounce: null, requestId: 0 };
    dom.originInput.value = state.locations.origin.query || '';
    dom.destinationInput.value = state.locations.destination.query || '';
    hideSuggestions('origin');
    hideSuggestions('destination');
  }

  async function resolveLocation(field) {
    const locationState = state.locations[field];
    const { input } = getLocationElements(field);
    if (!input || !locationState) {
      throw new DataError('地点输入框不可用，请刷新页面后重试。', 'location_input_missing');
    }
    if (locationState.place && input.value === locationState.place.label) {
      assertXiamen(locationState.place);
      return locationState.place;
    }
    const places = await geocode(input.value, {
      limit: 1,
      ...(field === 'stop' ? { stationOnly: true } : {})
    });
    if (!places.length) {
      throw new DataError(`无法识别${field === 'origin' ? '出发地' : field === 'destination' ? '目的地' : '站点'}，请选择候选地点。`, 'place_not_found');
    }
    assertXiamen(places[0]);
    setLocationValue(field, places[0]);
    return places[0];
  }

  async function planTrip() {
    setLoading(dom.searchButton, true);
    setGlobalStatus('正在读取真实公交规划数据…', 'info');
    try {
      const [origin, destination] = await Promise.all([
        resolveLocation('origin'),
        resolveLocation('destination')
      ]);
      if (origin.id === destination.id || origin.coordinates.join(',') === destination.coordinates.join(',')) {
        throw new DataError('出发地和目的地不能相同。', 'same_place');
      }
      let plans = [];
      let plannerSource = '';
      let plannerFailure = null;
      for (const providerName of getPlannerProviderOrder()) {
        if (!isProviderConfigured(providerName)) continue;
        try {
          plans = await queryPlannerProvider(providerName, origin, destination);
          if (plans.length) {
            plannerSource = `${providerLabel(providerName)}公交规划`;
            setSourceChip('planner', `方案规划 · ${plannerSource}`);
            break;
          }
          plannerFailure = new DataError(`${providerLabel(providerName)}当前没有返回公交方案。`, 'no_transit_plan');
        } catch (error) {
          plannerFailure = error;
        }
      }
      if (!plans.length) {
        setSourceChip('planner', '方案规划 · 高德暂无结果', true);
        throw plannerFailure || new DataError('高德当前没有返回公交方案，请修改起终点后重试。', 'no_transit_plan');
      }
      state.plans = plans;
      state.selectedPlan = null;
      state.selectedStop = null;
      state.stopData = null;
      state.selectedLine = null;
      clearRefreshTimers();
      renderPlans();
      resetStopPanel();
      dom.planMeta.textContent = `${plans.length} 个方案 · ${formatNow()}`;
      setGlobalStatus(`方案来源：${plannerSource}。${plans.some((plan) => plan.isStatic) ? '基础线路方案不含实时到站预测。' : '预计时间请以数据更新时间为准。'}`, 'info');
      dom.planPanel?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    } catch (error) {
      state.lastError = error;
      state.plans = [];
      renderPlansError(error.message);
      setGlobalStatus(error.message);
    } finally {
      setLoading(dom.searchButton, false);
    }
  }

  function getPlannerProviderOrder() {
    const configured = Array.isArray(runtimeDataConfig.plannerOrder) ? runtimeDataConfig.plannerOrder : [];
    const order = configured.length ? configured : ['amap'];
    const validOrder = order
      .map((provider) => String(provider).toLowerCase())
      .filter((provider) => provider === 'amap');
    return validOrder.length ? [...new Set(validOrder)] : ['amap'];
  }

  async function queryPlannerProvider(providerName, origin, destination) {
    if (providerName !== 'amap') throw new DataError('当前仅支持高德公交规划。', 'planner_provider_unsupported');
    const provider = CONFIG.geocoder.providers[providerName];
    const originProviderCoordinates = convertWgs84ToProvider(origin.coordinates[0], origin.coordinates[1], provider.coordinateSystem);
    const destinationProviderCoordinates = convertWgs84ToProvider(destination.coordinates[0], destination.coordinates[1], provider.coordinateSystem);
    let url;
    url = buildProviderUrl(providerName, provider.transitUrl, {
      origin: `${originProviderCoordinates[0]},${originProviderCoordinates[1]}`,
      destination: `${destinationProviderCoordinates[0]},${destinationProviderCoordinates[1]}`,
      city: provider.city || CONFIG.city.name,
      cityd: provider.city || CONFIG.city.name,
      strategy: '0',
      nightflag: '0',
      date: formatDateParam(new Date()),
      time: formatClockParam(new Date())
    });
    const payload = await requestJson(url, CONFIG.planner.timeoutMs, `${providerLabel(providerName)}公交规划`);
    assertProviderResponse(providerName, payload, `${providerLabel(providerName)}公交规划`);
    const routes = payload?.route?.transits || [];
    return (Array.isArray(routes) ? routes : [])
      .map((route, index) => normalizeProviderPlan(route, providerName, origin, destination, index))
      .filter(Boolean)
      .slice(0, CONFIG.planner.itineraries);
  }

  function normalizeProviderPlan(route, providerName, origin, destination, index) {
    const legs = [];
    const segments = Array.isArray(route.segments) ? route.segments : [];
    segments.forEach((segment) => {
      const walking = segment.walking || null;
      const walkingDistance = Number(walking?.distance || walking?.distance_m || 0);
      if (walking && walkingDistance > 0) {
        legs.push(createExternalWalkLeg(walkingDistance, Number(walking.duration) || 0));
      }
      const transitItems = asObjectArray(segment.bus?.buslines || segment.transit?.buslines);
      transitItems.forEach((item) => {
        const from = normalizeProviderStop(item.departure_stop || item.departureStop || item.from, providerName, origin);
        const to = normalizeProviderStop(item.arrival_stop || item.arrivalStop || item.to, providerName, destination);
        const middle = asObjectArray(item.via_stops || item.viaStops || item.pass_stops || item.passStops)
          .map((stop) => normalizeProviderStop(stop, providerName, null))
          .filter(Boolean);
        const stops = [from, ...middle, to].filter(Boolean);
        if (stops.length < 2) return;
        legs.push({
          type: 'transit',
          mode: 'BUS',
          label: firstValue(item.name, item.line_name, item.lineName, item.route_name, item.routeName, '公交'),
          direction: firstValue(item.end_stop, item.direction, item.terminal, item.destination, item.arrival_stop?.name, item.arrivalStop?.name, '方向未提供'),
          duration: Number(item.duration) || 0,
          distance: Number(item.distance) || 0,
          from: stops[0],
          to: stops[stops.length - 1],
          stops,
          routeRef: extractAmapLineRef(firstValue(item.name, item.line_name, item.lineName, item.route_name, item.routeName, '')),
          routeId: firstValue(item.id, item.uid, ''),
          realTime: false,
          geometry: firstValue(item.polyline, ''),
          source: providerLabel(providerName)
        });
      });
    });
    const transitLegs = legs.filter((leg) => leg.type === 'transit');
    if (!transitLegs.length) return null;
    if (!transitLegs[0].from.coordinates) transitLegs[0].from = { ...transitLegs[0].from, coordinates: origin.coordinates.slice().reverse() };
    const lastTransit = transitLegs[transitLegs.length - 1];
    if (!lastTransit.to.coordinates) lastTransit.to = { ...lastTransit.to, coordinates: destination.coordinates.slice().reverse() };
    const routeDuration = Number(route.duration) || legs.reduce((sum, leg) => sum + Number(leg.duration || 0), 0);
    return {
      id: `${providerName}-plan-${index}`,
      index,
      duration: routeDuration,
      transfers: Math.max(0, transitLegs.length - 1),
      startTime: '',
      endTime: '',
      legs,
      transitLegs,
      boardStop: transitLegs[0].from,
      alightStop: lastTransit.to,
      source: providerLabel(providerName),
      isStatic: false
    };
  }

  function extractAmapLineRef(value) {
    const text = String(value || '').trim();
    return firstValue(text.split(/[（(]/)[0].trim(), text, '公交');
  }

  function normalizeProviderStop(stop, providerName, fallbackPlace) {
    if (!stop && !fallbackPlace) return null;
    const provider = CONFIG.geocoder.providers[providerName] || {};
    const providerCoordinates = normalizeProviderCoordinates(stop?.location || stop?.position || stop?.coord || stop, provider.coordinateSystem);
    const coordinates = providerCoordinates
      ? [providerCoordinates[1], providerCoordinates[0]]
      : fallbackPlace?.coordinates
        ? [fallbackPlace.coordinates[1], fallbackPlace.coordinates[0]]
        : null;
    return {
      id: firstValue(stop?.id, stop?.uid, stop?.stop_id, stop?.stopId, stop?.name, fallbackPlace?.id, ''),
      name: firstValue(stop?.name, stop?.title, stop?.station_name, stop?.stationName, fallbackPlace?.name, '未命名站点'),
      description: firstValue(stop?.address, stop?.description, ''),
      coordinates,
      coordinateOrder: 'latlon',
      arrival: '',
      departure: ''
    };
  }

  function createExternalWalkLeg(distance, duration = 0) {
    return {
      type: 'walk',
      mode: 'WALK',
      label: '步行',
      direction: '',
      duration: duration || Math.max(0, Math.round(Number(distance || 0) / 1.3)),
      distance: Number(distance) || 0,
      from: null,
      to: null,
      stops: [],
      routeRef: '',
      routeId: '',
      realTime: false,
      geometry: '',
      source: '路线规划服务'
    };
  }

  function formatDateParam(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function formatClockParam(date) {
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  }


  function renderPlans() {
    if (!state.plans.length) {
      renderPlansEmpty();
      return;
    }
    dom.planList.innerHTML = state.plans.map((plan, index) => {
      const chips = plan.legs.map((leg, legIndex) => {
        const chip = leg.type === 'walk'
          ? `<span class="segment-chip walk">步行 ${formatDistance(leg.distance)}</span>`
          : `<span class="segment-chip">${escapeHtml(leg.label)} <small>→ ${escapeHtml(leg.direction)}</small></span>`;
        const arrow = legIndex < plan.legs.length - 1 ? '<span class="segment-arrow" aria-hidden="true">›</span>' : '';
        return chip + arrow;
      }).join('');
      return `
        <article class="plan-card" data-plan-index="${index}">
          <div class="plan-card-header">
            <div class="plan-summary">
              <strong class="plan-duration">${formatDuration(plan.duration)}</strong>
              <span class="plan-transfers">${plan.transfers === 0 ? '无需换乘' : `${plan.transfers} 次换乘`}</span>
            </div>
            <span class="plan-badge">${plan.isStatic ? '基础线路' : index === 0 ? '优先方案' : '可选方案'}</span>
          </div>
          <div class="plan-segments">${chips}</div>
          <div class="plan-foot">
            <div class="plan-foot-copy">
              <span>步行 ${formatDistance(plan.legs.filter((leg) => leg.type === 'walk').reduce((sum, leg) => sum + leg.distance, 0))}</span>
              <span>上车 · ${escapeHtml(plan.boardStop.name)}</span>
              <span>下车 · ${escapeHtml(plan.alightStop.name)}</span>
            </div>
            <button class="plan-select-button" type="button" data-select-plan="${index}">${state.selectedPlan?.index === index ? '已选择' : '查看详情'}</button>
          </div>
          <div class="plan-detail">
            <p class="detail-title">乘坐步骤 · ${escapeHtml(plan.boardStop.name)} → ${escapeHtml(plan.alightStop.name)}</p>
            ${renderPlanTimeline(plan)}
          </div>
        </article>
      `;
    }).join('');

    dom.planList.querySelectorAll('[data-select-plan]').forEach((button) => {
      button.addEventListener('click', () => selectPlan(Number(button.dataset.selectPlan)));
    });
  }

  function renderPlanTimeline(plan) {
    return plan.transitLegs.map((leg) => `
      <div class="timeline-block">
        <p class="detail-title">${escapeHtml(leg.label)} · ${escapeHtml(leg.direction)}</p>
        <ol class="stop-timeline">
          ${leg.stops.map((stop, index) => `
            <li class="timeline-item">
              <span class="timeline-dot" aria-hidden="true"></span>
              <strong>${escapeHtml(stop.name)}</strong>
              <small>${index === 0 ? '上车' : index === leg.stops.length - 1 ? '下车' : `${index} 站`}</small>
            </li>
          `).join('')}
        </ol>
      </div>
    `).join('');
  }

  function selectPlan(index) {
    const plan = state.plans[index];
    if (!plan) return;
    state.selectedPlan = plan;
    state.selectedLine = null;
    clearRefreshTimers();
    dom.planList.querySelectorAll('.plan-card').forEach((card, cardIndex) => {
      card.classList.toggle('is-selected', cardIndex === index);
    });
    dom.planList.querySelectorAll('[data-select-plan]').forEach((button, buttonIndex) => {
      button.textContent = buttonIndex === index ? '已选择' : '查看详情';
    });
    loadStopData(plan.boardStop);
    dom.stopPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function loadStopData(boardStop) {
    const normalizedBoardStop = normalizeStopForDisplay(boardStop);
    if (!normalizedBoardStop?.coordinates || normalizedBoardStop.coordinates.length < 2) {
      setInlineStatus('该站点缺少坐标，无法查询周边线路。', 'error');
      return false;
    }
    const requestId = ++state.stopRequestId;
    state.selectedStop = normalizedBoardStop;
    state.stopData = null;
    state.selectedLine = null;
    clearRefreshTimers();
    dom.stopName.textContent = normalizedBoardStop.name;
    dom.stopSubtitle.textContent = '正在读取附近真实站点和线路基础数据…';
    dom.stopContext.classList.remove('is-empty');
    dom.refreshStopButton.disabled = true;
    dom.directionFilter.disabled = true;
    dom.lineFilter.disabled = true;
    dom.directionFilter.innerHTML = '<option value="all">全部方向</option>';
    dom.lineFilter.value = '';
    dom.arrivalList.innerHTML = '<div class="empty-state"><h3>正在读取站点</h3><p>数据来自高德开放平台。</p></div>';
    setInlineStatus('正在读取站点周边线路…');
    hideVehiclePanel();

    try {
      const stopResult = await loadStationLines(normalizedBoardStop);
      if (requestId !== state.stopRequestId) return false;
      let lines = stopResult.lines;
      const resolvedStop = stopResult.stop || boardStop;
      state.selectedStop = resolvedStop;
      lines = await loadArrivals(lines, resolvedStop);
      if (requestId !== state.stopRequestId) return false;
      state.stopData = {
        lines,
        sourceTimestamp: stopResult.timestamp,
        source: '高德开放平台'
      };
      if (resolvedStop?.name) {
        dom.stopName.textContent = resolvedStop.name;
      }
      dom.stopSubtitle.textContent = `${lines.length} 条基础线路 · ${state.stopData.source}`;
      dom.refreshStopButton.disabled = false;
      dom.directionFilter.disabled = lines.length === 0;
      dom.lineFilter.disabled = lines.length === 0;
      populateDirectionFilter(lines);
      renderArrivals();
      setInlineStatus(lines.length ? `基础线路更新于 ${formatTimestamp(state.stopData.sourceTimestamp)}` : '高德未返回该站点的线路关联。', lines.length ? 'fresh' : '');
      scheduleStopRefresh();
      return true;
    } catch (error) {
      if (requestId !== state.stopRequestId) return false;
      state.stopData = { lines: [], sourceTimestamp: '', source: '高德开放平台', error: error.message };
      dom.stopSubtitle.textContent = '站点基础数据读取失败';
      dom.refreshStopButton.disabled = false;
      dom.arrivalList.innerHTML = `<div class="empty-state"><h3>无法读取站点数据</h3><p>${escapeHtml(error.message)}</p></div>`;
      setInlineStatus(error.message, 'error');
      return false;
    }
  }

  function normalizeStopForDisplay(stop) {
    if (!stop?.coordinates || stop.coordinateOrder !== 'lonlat') return stop;
    return {
      ...stop,
      coordinates: [stop.coordinates[1], stop.coordinates[0]],
      coordinateOrder: 'latlon'
    };
  }

  async function loadStationLines(stop) {
    const providerName = getStationProvider();
    if (providerName === 'amap') return loadAmapStopLines(stop);
    throw new DataError(`当前不支持站点数据源“${providerName || '未配置'}”。`, 'station_provider_unsupported');
  }

  async function loadAmapStopLines(stop) {
    if (!stop.coordinates) throw new DataError('该上车站缺少坐标，无法查询高德站点数据。', 'stop_without_coordinates');
    const provider = CONFIG.geocoder.providers.amap;
    const url = buildProviderUrl('amap', provider.stopSearchUrl, {
      keywords: stop.name,
      city: provider.busCity || provider.city || CONFIG.city.name,
      offset: provider.stopOffset || 20,
      page: '1'
    });
    const payload = await requestJson(url, CONFIG.geocoder.timeoutMs, '高德站点查询');
    assertProviderResponse('amap', payload, '高德站点查询');
    const candidates = asObjectArray(payload?.busstops)
      .map((item) => ({ item, place: formatAmapBusStop(item) }))
      .filter(({ place }) => place)
      .map(({ item, place }) => ({ item, place, distance: distanceMeters(stop.coordinates, [place.coordinates[1], place.coordinates[0]]) }))
      .sort((a, b) => a.distance - b.distance);
    const selected = candidates.find(({ item }) => Array.isArray(item?.buslines) && item.buslines.length > 0) || candidates[0];
    if (!selected) throw new DataError('高德未找到附近公交站，请换一个站点名称重试。', 'amap_stop_not_found');
    const resolvedStop = {
      ...selected.place,
      coordinates: [selected.place.coordinates[1], selected.place.coordinates[0]],
      coordinateOrder: 'latlon',
      id: firstValue(selected.item.id, selected.place.id),
      name: selected.place.name,
      description: firstValue(selected.item.address, selected.place.detail, ''),
      amapStopId: firstValue(selected.item.id, '')
    };
    return {
      stop: resolvedStop,
      lines: parseAmapStopLines(selected.item, resolvedStop),
      timestamp: new Date().toISOString()
    };
  }

  function parseAmapStopLines(stopRecord, stop) {
    const buslines = asObjectArray(stopRecord?.buslines);
    return buslines
      .map((busline, index) => {
        const name = firstValue(busline?.name, '公交');
        return {
          id: `amap-stop-line-${stopRecord?.id || stop.id}-${busline?.id || index}-${index}`,
          ref: extractAmapLineRef(name),
          name,
          direction: firstValue(busline?.end_stop, busline?.direction, '方向未提供'),
          operator: '',
          source: '高德开放平台',
          arrivals: [],
          realtimeStatus: 'unavailable',
          stopName: stop.name,
          amapLineId: firstValue(busline?.id, ''),
          amapDirectionId: firstValue(busline?.direc, '')
        };
      })
      .sort((a, b) => a.ref.localeCompare(b.ref, 'zh-CN', { numeric: true }));
  }

  async function loadArrivals(lines, stop) {
    if (!CONFIG.realtime.arrivalsUrl) {
      setSourceChip('realtime', '车辆实时 · 高德未提供车辆级接口', true);
      return lines;
    }
    try {
      const payload = await requestJson(buildRealtimeUrl(CONFIG.realtime.arrivalsUrl, {
        stopId: stop.id,
        lat: stop.coordinates?.[0],
        lon: stop.coordinates?.[1]
      }), CONFIG.realtime.timeoutMs, '站点实时到站');
      return mergeArrivals(lines, normalizeArrivalCollection(payload));
    } catch (error) {
      lines.forEach((line) => {
        line.realtimeStatus = 'unavailable';
        line.realtimeError = error.message;
      });
      return lines;
    }
  }

  function normalizeArrivalCollection(payload) {
    const collection = Array.isArray(payload)
      ? payload
      : payload?.items || payload?.arrivals || payload?.data || payload?.results || [];
    if (!Array.isArray(collection)) return [];
    return collection.map((item) => {
      const timestamp = parseTimestamp(firstValue(item.timestamp, item.updatedAt, item.updateTime, item.arrivalTime, item.etaTime));
      const minutes = parseMinutes(firstValue(item.minutes, item.etaMinutes, item.eta, item.arrivalMinutes));
      return {
        lineRef: firstValue(item.lineRef, item.routeShortName, item.route, item.line, item.routeName, item.route_id),
        direction: firstValue(item.direction, item.headsign, item.destination, item.to),
        minutes,
        timestamp,
        vehicleId: firstValue(item.vehicleId, item.vehicle_id, item.id),
        status: timestamp ? getFreshness(timestamp) : 'unknown'
      };
    }).filter((arrival) => arrival.lineRef || arrival.minutes !== null);
  }

  function mergeArrivals(lines, arrivals) {
    const output = [...lines];
    arrivals.forEach((arrival) => {
      let line = output.find((item) => item.ref === arrival.lineRef || item.name === arrival.lineRef);
      if (!line) {
        line = {
          id: `realtime-${arrival.lineRef || Math.random().toString(36).slice(2)}`,
          osmRelationId: null,
          ref: arrival.lineRef || '未知线路',
          name: arrival.lineRef || '未知线路',
          direction: arrival.direction || '方向未提供',
          operator: '',
          source: '授权实时接口',
          arrivals: [],
          realtimeStatus: 'unknown'
        };
        output.push(line);
      }
      if (arrival.direction && line.direction === '方向未提供') line.direction = arrival.direction;
      line.arrivals.push(arrival);
      line.realtimeStatus = arrival.status;
    });
    output.forEach((line) => {
      line.arrivals.sort((a, b) => (a.minutes ?? Number.MAX_SAFE_INTEGER) - (b.minutes ?? Number.MAX_SAFE_INTEGER));
    });
    return output;
  }

  function populateDirectionFilter(lines) {
    const directions = [...new Set(lines.map((line) => line.direction).filter(Boolean))];
    dom.directionFilter.innerHTML = '<option value="all">全部方向</option>' + directions.map((direction) => `<option value="${escapeHtml(direction)}">${escapeHtml(direction)}</option>`).join('');
  }

  function renderArrivals() {
    const lines = state.stopData?.lines || [];
    const direction = dom.directionFilter.value;
    const keyword = dom.lineFilter.value.trim().toLowerCase();
    const filtered = lines.filter((line) => {
      const directionMatch = direction === 'all' || line.direction === direction;
      const keywordMatch = !keyword || `${line.ref} ${line.name} ${line.direction}`.toLowerCase().includes(keyword);
      return directionMatch && keywordMatch;
    });
    if (!filtered.length) {
      dom.arrivalList.innerHTML = '<div class="empty-state"><h3>没有匹配线路</h3><p>尝试清除筛选条件，或重新选择上车站。</p></div>';
      return;
    }
    dom.arrivalList.innerHTML = filtered.map((line) => {
      const arrival = line.arrivals?.[0];
      const arrivalText = arrival ? formatArrival(arrival) : '暂无实时到站';
      const arrivalSubtext = arrival ? `更新于 ${formatTimestamp(arrival.timestamp)}` : line.realtimeError ? '实时接口暂不可用' : '当前仅有基础线路数据';
      return `
        <article class="arrival-card">
          <span class="line-number">${escapeHtml(line.ref)}</span>
          <div class="arrival-copy">
            <strong>${escapeHtml(line.name)}</strong>
            <small>${escapeHtml(line.direction)}${line.operator ? ` · ${escapeHtml(line.operator)}` : ''}</small>
          </div>
          <div class="arrival-time">
            <strong>${escapeHtml(arrivalText)}</strong>
            <small>${escapeHtml(arrivalSubtext)}</small>
          </div>
          <button class="arrival-link" type="button" data-line-id="${escapeHtml(line.id)}">查看该线路车辆 →</button>
        </article>
      `;
    }).join('');
    dom.arrivalList.querySelectorAll('[data-line-id]').forEach((button) => {
      button.addEventListener('click', () => {
        const line = lines.find((item) => item.id === button.dataset.lineId);
        if (line) selectLine(line);
      });
    });
  }

  async function refreshStopData() {
    if (!state.selectedStop || !state.stopData) return;
    if (!CONFIG.realtime.arrivalsUrl) {
      setInlineStatus('当前未配置授权实时到站接口，页面仅显示真实基础线路数据。');
      return;
    }
    const requestId = state.stopRequestId;
    dom.refreshStopButton.disabled = true;
    try {
      const lines = await loadArrivals(state.stopData.lines, state.selectedStop);
      if (requestId !== state.stopRequestId) return;
      state.stopData.lines = lines;
      renderArrivals();
      setInlineStatus(`实时到站刷新于 ${formatNow()}`, 'fresh');
    } catch (error) {
      setInlineStatus(error.message, 'error');
    } finally {
      dom.refreshStopButton.disabled = false;
      scheduleStopRefresh();
    }
  }

  function scheduleStopRefresh() {
    window.clearTimeout(state.stopRefreshTimer);
    if (CONFIG.realtime.arrivalsUrl && state.selectedStop) {
      state.stopRefreshTimer = window.setTimeout(() => refreshStopData(), Number(CONFIG.realtime.refreshMs) || 20000);
    }
  }

  function selectLine(line) {
    if (!line) return;
    state.selectedLine = line;
    const requestId = ++state.vehicleRequestId;
    state.lineGeometry = [];
    state.vehicleData = null;
    clearTimeout(state.vehicleRefreshTimer);
    dom.vehiclePanel.hidden = false;
    dom.selectedLineName.textContent = line.name || line.ref;
    dom.selectedLineDirection.textContent = line.direction || '方向未提供';
    dom.vehicleFreshness.textContent = '读取中';
    dom.vehicleFreshness.className = 'freshness-badge';
    dom.vehicleList.innerHTML = '<div class="empty-state"><h3>正在读取线路数据</h3><p>线路几何和车辆位置只使用真实接口返回值。</p></div>';
    dom.vehicleCount.textContent = '读取中';
    setMapMessage('正在读取线路几何…');
    dom.vehiclePanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    Promise.allSettled([
      loadLineGeometry(line),
      loadVehicles(line, requestId)
    ]).then((results) => {
      if (state.selectedLine !== line || requestId !== state.vehicleRequestId) return;
      if (results[0].status === 'fulfilled') state.lineGeometry = results[0].value;
      renderVehicleVisuals();
    });
  }

  async function loadLineGeometry(line) {
    const detail = await loadAmapLineDetails(line);
    if (!detail?.polyline) return [];
    return parseAmapPolyline(detail.polyline);
  }

  async function loadAmapLineDetails(line) {
    const provider = CONFIG.geocoder.providers.amap;
    if (!provider.lineSearchUrl || !line?.ref) return null;
    const url = buildProviderUrl('amap', provider.lineSearchUrl, {
      keywords: line.ref,
      city: provider.busCity || provider.city || CONFIG.city.name,
      extensions: 'all'
    });
    const payload = await requestJson(url, CONFIG.geocoder.timeoutMs, '高德线路详情');
    assertProviderResponse('amap', payload, '高德线路详情');
    const buslines = asObjectArray(payload?.buslines);
    if (!buslines.length) return null;
    const normalizedRef = normalizeRouteKeyword(line.ref);
    const normalizedDirection = normalizeRouteKeyword(line.direction);
    const detail = buslines.find((item) => String(item.id || '') === String(line.amapLineId || '')
        && (!normalizedDirection || normalizedDirection === '方向未提供' || normalizeRouteKeyword(item.end_stop) === normalizedDirection))
      || buslines.find((item) => String(item.id || '') === String(line.amapLineId || ''))
      || buslines.find((item) => normalizeRouteKeyword(item.name).startsWith(normalizedRef)
        && (!normalizedDirection || normalizedDirection === '方向未提供' || normalizeRouteKeyword(item.end_stop) === normalizedDirection))
      || buslines.find((item) => normalizeRouteKeyword(item.name).includes(normalizedRef)
        && (!normalizedDirection || normalizedDirection === '方向未提供' || normalizeRouteKeyword(item.end_stop) === normalizedDirection))
      || buslines[0];
    line.name = firstValue(detail.name, line.name, line.ref);
    line.direction = firstValue(detail.end_stop, detail.destination, detail.direction, line.direction === '方向未提供' ? '' : line.direction, '方向未提供');
    line.operator = firstValue(detail.company, line.operator, '');
    line.amapLineId = firstValue(detail.id, '');
    line.amapDirectionId = firstValue(detail.direc, '');
    line.status = firstValue(detail.status, '');
    line.stops = normalizeAmapLineStops(detail.busstops);
    line.source = '高德开放平台';
    if (dom.selectedLineName && state.selectedLine === line) {
      dom.selectedLineName.textContent = line.name || line.ref;
      dom.selectedLineDirection.textContent = line.direction || '方向未提供';
    }
    return detail;
  }

  function normalizeRouteKeyword(value) {
    return String(value || '').replace(/\s+/g, '').replace(/[（(].*?[）)]/g, '').toLowerCase();
  }

  function normalizeAmapLineStops(stops) {
    return asObjectArray(stops).map((stop) => {
      const coordinates = normalizeAmapCoordinates(stop);
      return {
        id: firstValue(stop?.id, stop?.name, ''),
        name: firstValue(stop?.name, '未命名站点'),
        description: '',
        coordinates: coordinates ? [coordinates[1], coordinates[0]] : null,
        coordinateOrder: 'latlon',
        arrival: '',
        departure: ''
      };
    }).filter((stop) => stop.coordinates);
  }

  function parseAmapPolyline(polyline) {
    return String(polyline || '').split(';').map((point) => {
      const [lon, lat] = point.split(',').map(Number);
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
      const coordinates = convertProviderToWgs84(lon, lat, 'gcj02');
      return [coordinates[1], coordinates[0]];
    }).filter(Boolean);
  }

  function buildRealtimeUrl(template, context) {
    const replacements = {
      cityId: CONFIG.city.id,
      stopId: context.stopId || '',
      lat: context.lat ?? '',
      lon: context.lon ?? '',
      lineRef: context.lineRef || '',
      lineId: context.lineId || '',
      direction: context.direction || ''
    };
    let url = String(template);
    Object.entries(replacements).forEach(([key, value]) => {
      url = url.replaceAll(`{${key}}`, encodeURIComponent(String(value)));
    });
    const parsed = new URL(url, window.location.href);
    if (!parsed.searchParams.has('cityId')) parsed.searchParams.set('cityId', CONFIG.city.id);
    if (context.stopId && !parsed.searchParams.has('stopId')) parsed.searchParams.set('stopId', context.stopId);
    if (context.lineRef && !parsed.searchParams.has('lineRef')) parsed.searchParams.set('lineRef', context.lineRef);
    if (context.direction && !parsed.searchParams.has('direction')) parsed.searchParams.set('direction', context.direction);
    return parsed.toString();
  }

  async function loadVehicles(line, requestId = ++state.vehicleRequestId) {
    clearTimeout(state.vehicleRefreshTimer);
    if (state.selectedLine !== line || requestId !== state.vehicleRequestId) return;
    const previousVehicles = state.vehicleData?.vehicles || [];
    if (!CONFIG.realtime.vehiclesUrl) {
      if (state.selectedLine !== line || requestId !== state.vehicleRequestId) return;
      state.vehicleData = {
        status: 'unavailable',
        vehicles: [],
        timestamp: '',
        message: '未配置车辆级实时接口'
      };
      renderVehicleList();
      scheduleVehicleRefresh();
      return;
    }
    try {
      const payload = await requestJson(buildRealtimeUrl(CONFIG.realtime.vehiclesUrl, {
        stopId: state.selectedStop?.id,
        lat: state.selectedStop?.coordinates?.[0],
        lon: state.selectedStop?.coordinates?.[1],
        lineRef: line.ref,
        lineId: line.id,
        direction: line.direction
      }), CONFIG.realtime.timeoutMs, '线路车辆');
      if (state.selectedLine !== line || requestId !== state.vehicleRequestId) return;
      const vehicles = validateVehicleCollection(normalizeVehicleCollection(payload), line, previousVehicles);
      const freshVehicles = vehicles.filter((vehicle) => vehicle.freshness === 'fresh');
      state.vehicleData = {
        status: vehicles.length === 0 ? 'empty' : freshVehicles.length ? 'fresh' : 'delayed',
        vehicles,
        timestamp: new Date().toISOString(),
        message: vehicles.length === 0 ? '接口返回当前无可用车辆' : ''
      };
      renderVehicleList();
      scheduleVehicleRefresh();
    } catch (error) {
      if (state.selectedLine !== line || requestId !== state.vehicleRequestId) return;
      const preservedVehicles = previousVehicles.map((vehicle) => ({
        ...vehicle,
        refreshFailed: true,
        freshness: vehicle.freshness === 'fresh' ? 'delayed' : vehicle.freshness
      }));
      state.vehicleData = {
        status: 'error',
        vehicles: preservedVehicles,
        timestamp: state.vehicleData?.timestamp || '',
        message: preservedVehicles.length ? `${error.message} 已保留上次数据。` : error.message
      };
      renderVehicleList();
      scheduleVehicleRefresh();
    }
  }

  function normalizeVehicleCollection(payload) {
    const collection = Array.isArray(payload)
      ? payload
      : payload?.vehicles || payload?.items || payload?.data || payload?.results || [];
    if (!Array.isArray(collection)) return [];
    return collection.map((item, index) => {
      const lat = Number(firstValue(item.lat, item.latitude, item.y, item.position?.lat, item.location?.lat));
      const lon = Number(firstValue(item.lon, item.lng, item.longitude, item.x, item.position?.lon, item.position?.lng));
      const timestamp = parseTimestamp(firstValue(item.timestamp, item.updatedAt, item.updateTime, item.positionTime, item.gpsTime));
      const freshness = getFreshness(timestamp);
      return {
        id: String(firstValue(item.vehicleId, item.vehicle_id, item.busId, item.bus_id, item.id, `vehicle-${index + 1}`)),
        lineRef: firstValue(item.lineRef, item.routeShortName, item.route, item.line, item.routeName, item.route_id),
        direction: firstValue(item.direction, item.headsign, item.destination, item.to),
        lat: Number.isFinite(lat) ? lat : null,
        lon: Number.isFinite(lon) ? lon : null,
        timestamp,
        freshness,
        status: firstValue(item.status, item.state, freshness === 'fresh' ? '运行中' : freshness === 'delayed' ? '数据延迟' : '暂无位置'),
        nextStop: firstValue(item.nextStop, item.next_stop, item.nextStation, ''),
        currentStop: firstValue(item.currentStop, item.current_stop, item.station, ''),
        etaMinutes: parseMinutes(firstValue(item.etaMinutes, item.eta, item.arrivalMinutes)),
        refreshFailed: false
      };
    }).filter((vehicle) => vehicle.lat !== null && vehicle.lon !== null && vehicle.lat >= -90 && vehicle.lat <= 90 && vehicle.lon >= -180 && vehicle.lon <= 180);
  }

  function validateVehicleCollection(vehicles, line, previousVehicles) {
    return vehicles.filter((vehicle) => {
      const lineMatches = !vehicle.lineRef
        || [line.ref, line.name, line.id].filter(Boolean).some((value) => String(value) === String(vehicle.lineRef));
      const directionMatches = !vehicle.direction
        || !line.direction
        || vehicle.direction === line.direction;
      if (!lineMatches || !directionMatches) return false;

      const previous = previousVehicles.find((item) => item.id === vehicle.id);
      if (!previous || !previous.timestamp || !vehicle.timestamp) return true;
      if (vehicle.timestamp < previous.timestamp) return false;
      const elapsedSeconds = Math.max(1, (vehicle.timestamp - previous.timestamp) / 1000);
      const movedMeters = distanceMeters([previous.lat, previous.lon], [vehicle.lat, vehicle.lon]);
      const maximumPlausibleDistance = Math.max(1000, elapsedSeconds * 45);
      return movedMeters <= maximumPlausibleDistance;
    });
  }

  let amapMapPromise = null;

  function loadAmapMapSdk() {
    if (window.AMap) return Promise.resolve(window.AMap);
    if (amapMapPromise) return amapMapPromise;
    const key = window.AMAP_JS_API_KEY || CONFIG.geocoder.providers.amap.key;
    if (!key) return Promise.reject(new DataError('未配置高德 JS API Key，地图暂不可用。', 'amap_map_key_missing'));
    amapMapPromise = new Promise((resolve, reject) => {
      const callbackName = `__queryBusAmapReady_${Date.now()}`;
      const script = document.createElement('script');
      const provider = CONFIG.geocoder.providers.amap;
      const security = provider.securityCode ? `&securityJsCode=${encodeURIComponent(provider.securityCode)}` : '';
      window[callbackName] = () => {
        delete window[callbackName];
        resolve(window.AMap);
      };
      script.async = true;
      script.onerror = () => {
        delete window[callbackName];
        reject(new DataError('高德地图脚本加载失败，请检查 JS API Key 的域名白名单。', 'amap_map_load_error'));
      };
      script.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(key)}&callback=${callbackName}${security}`;
      document.head.appendChild(script);
    }).catch((error) => {
      amapMapPromise = null;
      throw error;
    });
    return amapMapPromise;
  }

  function ensureMap() {
    if (state.map) return true;
    if (!window.AMap) return false;
    try {
      const [lon, lat] = wgs84ToGcj02(CONFIG.city.center[1], CONFIG.city.center[0]);
      state.map = new window.AMap.Map(dom.vehicleMap, {
        zoom: 13,
        center: [lon, lat],
        viewMode: '2D',
        resizeEnable: true
      });
      dom.vehicleMap.classList.remove('is-unavailable');
      return true;
    } catch {
      state.map = null;
      return false;
    }
  }

  function setMapMessage(message) {
    if (ensureMap()) return;
    dom.vehicleMap.classList.add('is-unavailable');
    dom.vehicleMap.innerHTML = `<div><strong>${escapeHtml(message)}</strong><br><span>地图资源不可用时仍会保留车辆列表。</span></div>`;
    loadAmapMapSdk().then(() => {
      if (state.selectedLine) renderVehicleVisuals();
    }).catch((error) => {
      dom.vehicleMap.innerHTML = `<div><strong>${escapeHtml(error.message)}</strong><br><span>车辆列表仍可查看。</span></div>`;
    });
  }

  function toAmapCoordinate(coordinates) {
    if (!Array.isArray(coordinates) || coordinates.length < 2) return null;
    const [lon, lat] = wgs84ToGcj02(Number(coordinates[1]), Number(coordinates[0]));
    return Number.isFinite(lon) && Number.isFinite(lat) ? [lon, lat] : null;
  }

  function removeMapOverlay(overlay) {
    if (!overlay) return;
    overlay.setMap?.(null);
    overlay.remove?.();
  }

  function renderVehicleVisuals() {
    if (!state.selectedLine) return;
    if (!ensureMap()) {
      setMapMessage('正在加载高德地图…');
      return;
    }
    dom.vehicleMap.classList.remove('is-unavailable');
    window.setTimeout(() => state.map?.resize(), 50);
    removeMapOverlay(state.routeLayer);
    removeMapOverlay(state.stopMarker);
    state.vehicleMarkers.forEach((marker) => removeMapOverlay(marker));
    state.vehicleMarkers.clear();

    const boundsPoints = [];
    if (state.lineGeometry.length > 1) {
      state.routeLayer = new window.AMap.Polyline({
        path: state.lineGeometry.map(toAmapCoordinate).filter(Boolean),
        strokeColor: '#e9754d',
        strokeWeight: 5,
        strokeOpacity: 0.75,
        lineJoin: 'round',
        lineCap: 'round'
      });
      state.routeLayer.setMap(state.map);
      boundsPoints.push(...state.lineGeometry);
    }
    if (state.selectedStop?.coordinates) {
      const stopPosition = toAmapCoordinate(state.selectedStop.coordinates);
      if (stopPosition) {
        state.stopMarker = new window.AMap.CircleMarker({
          center: stopPosition,
          radius: 7,
          strokeColor: '#122329',
          strokeWeight: 2,
          fillColor: '#c9efdf',
          fillOpacity: 1,
          title: '当前站点'
        });
        state.stopMarker.setMap(state.map);
      }
      boundsPoints.push(state.selectedStop.coordinates);
    }

    const vehicles = state.vehicleData?.vehicles || [];
    vehicles.filter((vehicle) => vehicle.freshness === 'fresh' && !vehicle.refreshFailed).forEach((vehicle) => {
      const position = toAmapCoordinate([vehicle.lat, vehicle.lon]);
      if (!position) return;
      const marker = new window.AMap.Marker({
        position,
        title: `${vehicle.id} · ${vehicle.status}`,
        anchor: 'center'
      });
      marker.setMap(state.map);
      state.vehicleMarkers.set(vehicle.id, marker);
      boundsPoints.push([vehicle.lat, vehicle.lon]);
    });

    const mapPoints = boundsPoints.map(toAmapCoordinate).filter(Boolean);
    if (mapPoints.length > 1) {
      const lngs = mapPoints.map(([lng]) => lng);
      const lats = mapPoints.map(([, lat]) => lat);
      state.map.setBounds(new window.AMap.Bounds([Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]), false, [24, 24, 24, 24]);
    } else if (mapPoints.length === 1) {
      state.map.setZoomAndCenter(14, mapPoints[0]);
    }
    const vehicleSource = CONFIG.realtime.vehiclesUrl ? '授权车辆接口' : '车辆级实时接口未接入';
    dom.mapNote.textContent = `线路几何与地图：高德开放平台 · 车辆数据：${vehicleSource}。过期位置不会显示为实时点位。`;
  }

  function renderVehicleList() {
    const vehicleData = state.vehicleData || { status: 'unavailable', vehicles: [] };
    const vehicles = vehicleData.vehicles || [];
    dom.vehicleCount.textContent = `${vehicles.length} 辆`;
    const badge = dom.vehicleFreshness;
    badge.className = 'freshness-badge';
    if (vehicleData.status === 'fresh') {
      badge.textContent = `实时 · ${formatNow()}`;
      badge.classList.add('is-live');
    } else if (vehicleData.status === 'delayed') {
      badge.textContent = '数据延迟';
      badge.classList.add('is-delayed');
    } else if (vehicleData.status === 'empty') {
      badge.textContent = '当前无车辆';
    } else if (vehicleData.status === 'error') {
      badge.textContent = '接口异常';
      badge.classList.add('is-error');
    } else {
      badge.textContent = '未接入';
      badge.classList.add('is-error');
    }

    if (!vehicles.length) {
      const title = vehicleData.status === 'unavailable' ? '未配置车辆级实时接口' : vehicleData.status === 'error' ? '车辆接口读取失败' : '当前没有可用车辆';
      const message = vehicleData.message || '数据源没有返回可展示的位置，不显示模拟车辆。';
      dom.vehicleList.innerHTML = `<div class="empty-state"><h3>${escapeHtml(title)}</h3><p>${escapeHtml(message)}</p></div>`;
      renderVehicleVisuals();
      return;
    }

    dom.vehicleList.innerHTML = vehicles.map((vehicle) => `
      <button class="vehicle-card" type="button" data-vehicle-id="${escapeHtml(vehicle.id)}">
        <span class="vehicle-marker-dot" aria-hidden="true">●</span>
        <span class="vehicle-copy">
          <strong>${escapeHtml(vehicle.id)}</strong>
          <small>${escapeHtml(vehicle.currentStop || vehicle.nextStop || '位置已返回，站点信息未提供')} · 更新于 ${escapeHtml(formatTimestamp(vehicle.timestamp))}</small>
        </span>
        <span class="vehicle-state ${vehicle.refreshFailed || vehicle.freshness === 'delayed' ? 'is-delayed' : vehicle.freshness === 'offline' ? 'is-offline' : vehicle.freshness === 'unknown' ? 'is-unavailable' : ''}">${escapeHtml(vehicle.refreshFailed ? '刷新失败' : vehicle.status)}</span>
      </button>
    `).join('');
    dom.vehicleList.querySelectorAll('[data-vehicle-id]').forEach((button) => {
      button.addEventListener('click', () => {
        const vehicle = vehicles.find((item) => item.id === button.dataset.vehicleId);
        const marker = state.vehicleMarkers.get(button.dataset.vehicleId);
        dom.vehicleList.querySelectorAll('.vehicle-card').forEach((card) => card.classList.remove('is-selected'));
        button.classList.add('is-selected');
        if (marker && vehicle) {
          const position = toAmapCoordinate([vehicle.lat, vehicle.lon]);
          if (position) state.map?.setZoomAndCenter(15, position);
        }
      });
    });
    renderVehicleVisuals();
  }

  function scheduleVehicleRefresh() {
    window.clearTimeout(state.vehicleRefreshTimer);
    if (CONFIG.realtime.vehiclesUrl && state.selectedLine) {
      state.vehicleRefreshTimer = window.setTimeout(() => loadVehicles(state.selectedLine), Number(CONFIG.realtime.refreshMs) || 20000);
    }
  }

  function hideVehiclePanel() {
    state.vehicleRequestId += 1;
    dom.vehiclePanel.hidden = true;
    state.selectedLine = null;
    state.vehicleData = null;
    state.lineGeometry = [];
    window.clearTimeout(state.vehicleRefreshTimer);
  }

  function resetStopPanel() {
    state.stopRequestId += 1;
    state.selectedStop = null;
    state.stopData = null;
    dom.stopPanel.querySelector('.stop-context').classList.add('is-empty');
    dom.stopName.textContent = '选择一个方案';
    dom.stopSubtitle.textContent = '方案中的第一处上车站会显示在这里';
    setInlineStatus('尚未选择上车站');
    dom.directionFilter.disabled = true;
    dom.lineFilter.disabled = true;
    dom.refreshStopButton.disabled = true;
    dom.directionFilter.innerHTML = '<option value="all">全部方向</option>';
    dom.lineFilter.value = '';
    dom.arrivalList.innerHTML = '<div class="empty-state"><h3>等待站点</h3><p>选择上方公交方案后，读取站点附近的真实线路基础数据。</p></div>';
    hideVehiclePanel();
  }

  async function searchIndependentStop() {
    setLoading(dom.stopSearchButton, true);
    setGlobalStatus('正在读取独立站点数据…', 'info');
    try {
      const stop = await resolveLocation('stop');
      assertXiamen(stop);
      const loaded = await loadStopData(stop);
      if (!loaded) return;
      setGlobalStatus(`已查询站点：${stop.name}。站点查询不依赖公交方案。`, 'info');
      dom.stopPanel?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    } catch (error) {
      setGlobalStatus(error.message);
      setInlineStatus(error.message, 'error');
    } finally {
      setLoading(dom.stopSearchButton, false);
    }
  }

  async function searchIndependentLine() {
    const lineRef = String(dom.lineSearchInput?.value || '').trim();
    const direction = String(dom.lineDirectionInput?.value || '').trim();
    if (!lineRef) {
      setGlobalStatus('请输入线路编号或线路名称。');
      dom.lineSearchInput?.focus?.();
      return;
    }
    setLoading(dom.lineSearchButton, true);
    setGlobalStatus('正在读取高德公交线路数据…', 'info');
    try {
      const lines = await queryAmapBusLines(lineRef, direction);
      const line = lines[0];
      if (!line) {
        throw new DataError('高德未找到匹配线路，请检查线路编号或方向。', 'amap_line_not_found');
      }
      selectLine(line);
      setGlobalStatus(`已查询线路：${line.name}。车辆位置仍只来自已授权车辆接口。`, 'info');
      dom.vehiclePanel?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    } catch (error) {
      setGlobalStatus(error.message);
    } finally {
      setLoading(dom.lineSearchButton, false);
    }
  }

  function renderPlansEmpty() {
    dom.planMeta.textContent = '等待查询';
    dom.planList.innerHTML = `
      <div class="empty-state empty-state-large">
        <span class="empty-number">01</span>
        <h3>输入起点和目的地</h3>
        <p>规划结果会显示预计耗时、步行、换乘和上车站。</p>
      </div>
    `;
  }

  function renderPlansError(message) {
    dom.planMeta.textContent = '查询失败';
    dom.planList.innerHTML = `<div class="empty-state empty-state-large"><span class="empty-number">!</span><h3>暂时没有方案</h3><p>${escapeHtml(message)}</p></div>`;
    resetStopPanel();
  }

  function clearRefreshTimers() {
    window.clearTimeout(state.stopRefreshTimer);
    window.clearTimeout(state.vehicleRefreshTimer);
    state.stopRefreshTimer = null;
    state.vehicleRefreshTimer = null;
  }

  function parseTimestamp(value) {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value === 'number' || /^\d+(\.\d+)?$/.test(String(value))) {
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) return null;
      return new Date(numeric < 100000000000 ? numeric * 1000 : numeric).getTime();
    }
    const parsed = Date.parse(String(value));
    return Number.isFinite(parsed) ? parsed : null;
  }

  function parseMinutes(value) {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, Math.round(value));
    const text = String(value).trim();
    const match = text.match(/-?\d+(?:\.\d+)?/);
    if (!match) return null;
    const number = Number(match[0]);
    return Number.isFinite(number) ? Math.max(0, Math.round(number)) : null;
  }

  function getFreshness(timestamp) {
    if (!timestamp) return 'unknown';
    const age = Date.now() - timestamp;
    if (age <= Number(CONFIG.realtime.staleAfterMs)) return 'fresh';
    if (age <= Number(CONFIG.realtime.offlineAfterMs)) return 'delayed';
    return 'offline';
  }

  function formatArrival(arrival) {
    if (arrival.minutes !== null && arrival.minutes !== undefined) {
      return arrival.minutes <= 0 ? '即将到站' : `约 ${arrival.minutes} 分钟`;
    }
    if (arrival.timestamp) return formatTime(arrival.timestamp);
    return '时间未知';
  }

  function formatDuration(seconds) {
    const minutes = Math.max(1, Math.round(Number(seconds || 0) / 60));
    return minutes < 60 ? `${minutes} 分钟` : `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`;
  }

  function formatDistance(meters) {
    const value = Number(meters || 0);
    if (!value) return '—';
    return value < 1000 ? `${Math.round(value)}m` : `${(value / 1000).toFixed(1)}km`;
  }

  function formatTime(value) {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return '时间未知';
    return new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' }).format(date);
  }

  function formatTimestamp(value) {
    if (!value) return '时间未知';
    const timestamp = typeof value === 'number' ? value : parseTimestamp(value);
    if (!timestamp) return '时间未知';
    const age = Date.now() - timestamp;
    if (age >= 0 && age < 60000) return '刚刚';
    if (age >= 0 && age < 3600000) return `${Math.max(1, Math.floor(age / 60000))} 分钟前`;
    return formatTime(timestamp);
  }

  function formatNow() {
    return formatTime(Date.now());
  }

  function distanceMeters(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b)) return Number.MAX_SAFE_INTEGER;
    const [lat1, lon1] = a.map(Number);
    const [lat2, lon2] = b.map(Number);
    const earthRadius = 6371000;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const x = Math.sin(dLat / 2) ** 2
      + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
    return 2 * earthRadius * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
  }

  function handleCityChange() {
    if (dom.citySelect.value !== CONFIG.city.id) {
      dom.citySelect.value = CONFIG.city.id;
      setGlobalStatus('目前仅支持厦门市。更多城市暂未开放。');
    }
  }

  function wireEvents() {
    wireLocationInput('origin');
    wireLocationInput('destination');
    wireLocationInput('stop');
    wireSuggestionClicks();
    dom.form.addEventListener('submit', (event) => {
      event.preventDefault();
      planTrip();
    });
    dom.swapButton.addEventListener('click', swapLocations);
    document.querySelector('[data-location-action="origin"]').addEventListener('click', useCurrentLocation);
    dom.citySelect.addEventListener('change', handleCityChange);
    dom.directionFilter.addEventListener('change', renderArrivals);
    dom.lineFilter.addEventListener('input', renderArrivals);
    dom.refreshStopButton.addEventListener('click', refreshStopData);
    dom.stopSearchForm?.addEventListener('submit', (event) => {
      event.preventDefault();
      searchIndependentStop();
    });
    dom.lineSearchForm?.addEventListener('submit', (event) => {
      event.preventDefault();
      searchIndependentLine();
    });
    dom.refreshVehicleButton.addEventListener('click', () => {
      if (state.selectedLine) loadVehicles(state.selectedLine);
    });
    dom.refreshButton.addEventListener('click', () => {
      if (state.selectedLine) {
        loadVehicles(state.selectedLine);
      } else if (state.selectedStop) {
        refreshStopData();
      } else if (dom.originInput.value && dom.destinationInput.value) {
        planTrip();
      } else {
        setGlobalStatus('请先输入出发地和目的地，或选择一个方案。', 'info');
      }
    });
    document.addEventListener('click', (event) => {
      if (!event.target.closest('.location-field')) {
        hideSuggestions('origin');
        hideSuggestions('destination');
        hideSuggestions('stop');
      }
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        hideSuggestions('origin');
        hideSuggestions('destination');
        hideSuggestions('stop');
      }
    });
  }

  function init() {
    wireEvents();
    if (!CONFIG.realtime.vehiclesUrl) {
      dom.mapNote.textContent = '车辆级实时接口尚未配置；没有真实车辆数据时不显示模拟车辆。';
    }
    window.QueryBusApp = {
      config: CONFIG,
      state,
      refresh: () => dom.refreshButton.click(),
      searchStop: searchIndependentStop,
      searchLine: searchIndependentLine,
      loadStop: loadStopData,
      loadLine: selectLine
    };
  }

  init();
})();


