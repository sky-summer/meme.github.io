/* 表情包工坊 —— 对接 meme-generator 接口渲染表情包 */
(() => {
  'use strict';

  const CACHE_KEY = 'meme-studio:info:v2';
  /* 与 meme_generator 服务同源，接口直接走真实路径（/memes/*、/meme/version） */
  const API_BASE = '';
  const MAX_IMAGE_SLOTS = 4;
  const MAX_TEXT_SLOTS = 6;
  const INFO_CONCURRENCY = 4;

  /* ---------------- DOM ---------------- */
  const $ = (id) => document.getElementById(id);
  const el = {
    status: $('status'),
    search: $('search'),
    tplMeta: $('tplMeta'),
    tplList: $('tplList'),
    imageField: $('imageField'),
    imageHint: $('imageHint'),
    drop: $('drop'),
    file: $('file'),
    dropTitle: $('dropTitle'),
    dropSub: $('dropSub'),
    qqRows: $('qqRows'),
    qqBtn: $('qqBtn'),
    qqHint: $('qqHint'),
    qqTip: $('qqTip'),
    thumbs: $('thumbs'),
    textField: $('textField'),
    textRows: $('textRows'),
    argsField: $('argsField'),
    args: $('args'),
    argsHint: $('argsHint'),
    render: $('render'),
    download: $('download'),
    sheet: $('sheet'),
    reset: $('reset'),
    ph: $('ph'),
    tplPreview: $('tplPreview'),
    preview: $('preview'),
    previewVideo: $('previewVideo'),
    stageTag: $('stageTag'),
    hint: $('hint'),
    stats: $('stats'),
  };

  const state = {
    base: API_BASE,
    keys: [],
    info: new Map(),
    previews: new Map(),
    selected: null,
    params: null,
    images: [],
    pending: [],
    qqs: [],
    texts: [],
    result: null,
    busy: false,
  };

  /* ---------------- 接口层 ---------------- */
  function apiUrl(path) {
    return `${state.base}${path}`;
  }

  function readJson(text) {
    return JSON.parse(String(text).replace(/^\uFEFF+/, ''));
  }

  async function probe(base) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    try {
      const res = await fetch(`${base}/meme/version`, { signal: ctrl.signal, cache: 'no-store' });
      if (!res.ok) return null;
      const version = (await res.text()).trim();
      return { base, version };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /* 同源直连：前端由 meme_generator 的 StaticFiles 托管，无需反向代理 */
  async function resolveBase() {
    return probe(API_BASE);
  }

  const infoQueue = [];
  let infoActive = 0;

  function queueInfo(key) {
    if (state.info.has(key) || infoQueue.includes(key)) return;
    infoQueue.push(key);
    pumpInfo();
  }

  function pumpInfo() {
    while (infoActive < INFO_CONCURRENCY && infoQueue.length) {
      const key = infoQueue.shift();
      infoActive++;
      loadInfo(key)
        .then((info) => onInfoLoaded(key, info))
        .catch(() => {})
        .finally(() => {
          infoActive--;
          pumpInfo();
        });
    }
  }

  const inflight = new Map();

  function loadInfo(key) {
    const cached = state.info.get(key);
    /* 只有本次会话从接口拿到的完整信息（带 params_type）才复用；纯关键词缓存不算 */
    if (cached && cached.params_type) return Promise.resolve(cached);
    if (inflight.has(key)) return inflight.get(key);
    const task = fetch(apiUrl(`/memes/${encodeURIComponent(key)}/info`), { cache: 'no-store' })
      .then((res) => {
        if (!res.ok) throw new Error(`info ${res.status}`);
        return res.json();
      })
      .then((info) => {
        state.info.set(key, info);
        persistSoon();
        return info;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, task);
    return task;
  }

  let persistTimer = 0;
  function persistSoon() {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      const out = {};
      state.info.forEach((info, key) => {
        /* 只缓存关键词；模板参数必须每次实时取，否则改了后端参数页面也不会变 */
        if (info && info.keywords) out[key] = { keywords: info.keywords };
      });
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(out));
      } catch {
        /* 容量不足时忽略 */
      }
    }, 3000);
  }

  function restoreCache() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return;
      Object.entries(JSON.parse(raw)).forEach(([key, v]) => {
        /* 恢复出来的只有关键词，params_type 留空，等实时接口回来再填充 */
        state.info.set(key, { key, keywords: v.keywords || [] });
      });
    } catch {
      /* 忽略损坏的缓存 */
    }
  }

  /* ---------------- 模板列表 ---------------- */
  let filterTimer = 0;

  function labelOf(key) {
    const info = state.info.get(key);
    const kw = info && info.keywords && info.keywords[0];
    return kw ? `${kw} · ${key}` : key;
  }

  function matches(key) {
    const q = el.search.value.trim().toLowerCase();
    if (!q) return true;
    if (key.toLowerCase().includes(q)) return true;
    const info = state.info.get(key);
    return !!info && (info.keywords || []).some((kw) => String(kw).toLowerCase().includes(q));
  }

  function renderList() {
    const frag = document.createDocumentFragment();
    let count = 0;
    for (const key of state.keys) {
      if (!matches(key)) continue;
      count++;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tpl-item' + (key === state.selected ? ' active' : '');
      btn.dataset.key = key;
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', key === state.selected ? 'true' : 'false');
      btn.textContent = labelOf(key);
      frag.appendChild(btn);
    }
    el.tplList.replaceChildren(frag);
    el.tplMeta.textContent = count === state.keys.length ? `${count} 个模板` : `${count} / ${state.keys.length}`;
    if (!state.busy) el.sheet.textContent = `模板总览图（${count}）`;
    el.tplList.scrollTop = 0;
  }

  function onInfoLoaded(key, info) {
    const node = el.tplList.querySelector(`.tpl-item[data-key="${CSS.escape(key)}"]`);
    if (node) node.textContent = labelOf(key);
    if (key === state.selected) {
      state.params = info.params_type;
      buildForm(info);
    }
    if (el.search.value.trim()) {
      clearTimeout(filterTimer);
      filterTimer = setTimeout(renderList, 400);
    }
  }

  /* ---------------- 表单 ---------------- */
  function maxImagesOf(p) {
    if (!p || !p.max_images) return 0;
    return p.max_images < 0 ? MAX_IMAGE_SLOTS : Math.min(p.max_images, MAX_IMAGE_SLOTS);
  }

  function maxTextsOf(p) {
    if (!p || !p.max_texts) return 0;
    return p.max_texts < 0 ? MAX_TEXT_SLOTS : Math.min(p.max_texts, MAX_TEXT_SLOTS);
  }

  /* 图片位是“按位置”提交的：数组下标 = 模板图片位序号，空位用 null 占位 */
  function imageCount() {
    return state.images.reduce((n, file) => (file ? n + 1 : n), 0);
  }

  function updateDropTitle() {
    const count = imageCount();
    el.drop.classList.toggle('loaded', count > 0);
    el.dropTitle.textContent = count ? `已选 ${count} 张，点击更换` : '点击或拖入图片';
  }

  /* 模板需要几个图片位，就生成几个 QQ 输入框，一行对应一张图 */
  let qqEls = [];

  function buildQQRows(slots) {
    state.qqs = Array.from({ length: slots }, (_, i) => state.qqs[i] || '');
    const frag = document.createDocumentFragment();
    const inputs = [];
    for (let i = 0; i < slots; i++) {
      const row = document.createElement('div');
      row.className = 'qq-row';
      if (slots > 1) {
        const label = document.createElement('span');
        label.className = 'qq-slot';
        label.textContent = `第 ${i + 1} 张`;
        row.appendChild(label);
      }
      const input = document.createElement('input');
      input.type = 'text';
      input.id = `qq-${i}`;
      input.inputMode = 'numeric';
      input.maxLength = 12;
      input.autocomplete = 'off';
      input.value = state.qqs[i];
      input.placeholder =
        slots > 1 ? `QQ 号（填给第 ${i + 1} 张图片）` : 'QQ 号，可当图片用';
      input.setAttribute('aria-label', slots > 1 ? `第 ${i + 1} 张图片的 QQ 号` : 'QQ 号');
      input.title = '填 QQ 号即可把头像当作这一张图片；多行时每行填一个号';
      input.addEventListener('input', () => {
        state.qqs[i] = input.value;
        if (!el.qqTip.classList.contains('bad')) setQQTip('');
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          useOneAvatar(i);
        }
      });
      input.addEventListener('paste', (e) => {
        const text = (e.clipboardData || window.clipboardData).getData('text') || '';
        if (fillQQByPaste(text, i, slots)) e.preventDefault();
      });
      row.appendChild(input);
      inputs.push(input);
      frag.appendChild(row);
    }
    qqEls = inputs;
    el.qqRows.replaceChildren(frag);
    el.qqBtn.textContent = '取头像';
    el.qqBtn.disabled = false;
    el.qqHint.textContent = slots > 1 ? `共 ${slots} 个图片位，每行填一个 QQ 号` : '填 QQ 号后点「取头像」';
    setQQTip('');
  }

  /* 粘贴一长串 QQ 号时按顺序铺到后续图片位 */
  function fillQQByPaste(text, index, slots) {
    const parts = String(text || '')
      .split(/[\s,，、]+/)
      .filter(Boolean);
    if (parts.length <= 1) return false;
    const take = Math.min(parts.length, slots - index);
    for (let k = 0; k < take; k++) {
      const input = qqEls[index + k];
      if (!input) break;
      input.value = parts[k];
      state.qqs[index + k] = parts[k];
    }
    const skipped = parts.length - take;
    setQQTip(`已填入 ${take} 个 QQ 号${skipped > 0 ? `（超出图片位的 ${skipped} 个已忽略）` : ''}`);
    return true;
  }

  function setSlotImage(index, file) {
    const slots = maxImagesOf(state.params);
    if (!slots || index >= slots) return false;
    while (state.images.length < index) state.images.push(null);
    state.images[index] = file;
    return true;
  }

  function buildForm(info) {
    const p = info.params_type || {};
    const slots = maxImagesOf(p);
    const texts = maxTextsOf(p);
    const minImages = Math.max(0, Math.min(p.min_images || 0, slots));
    const minTexts = Math.max(0, Math.min(p.min_texts || 0, texts));

    /* 图片位固定为 slots 个，空位用 null 占位，保证下标与模板图片位一致 */
    state.images = Array.from({ length: slots }, (_, i) => state.images[i] || null);
    state.texts = Array.from({ length: texts }, (_, i) => state.texts[i] || '');

    /* 图片区 */
    el.imageField.hidden = slots === 0;
    if (slots) {
      el.imageHint.textContent =
        (minImages ? `必填 ${minImages} 张` : '可选') + (p.max_images < 0 ? '，可多张' : slots > 1 ? `，最多 ${slots} 张` : '');
      updateDropTitle();
      el.dropSub.textContent = slots > 1 ? `需要 ${minImages}~${slots} 张图片` : p.max_images < 0 ? '可上传多张' : '需要 1 张图片';
    }
    /* QQ 输入框数量与图片位一一对应 */
    buildQQRows(slots);

    /* 文字区 */
    el.textField.hidden = texts === 0;
    const rows = document.createDocumentFragment();
    for (let i = 0; i < texts; i++) {
      const wrap = document.createElement('div');
      wrap.className = 'text-row';
      const label = document.createElement('label');
      label.className = 'text-label';
      label.htmlFor = `text-${i}`;
      label.innerHTML = `<span>文字 ${i + 1}</span>${i < minTexts ? '<em>必填</em>' : '<em class="opt">可选</em>'}`;
      const input = document.createElement('input');
      input.type = 'text';
      input.id = `text-${i}`;
      input.maxLength = 200;
      input.dataset.index = String(i);
      input.value = state.texts[i] || '';
      const preset = (p.default_texts || [])[i];
      input.placeholder = preset ? String(preset).slice(0, 24) : i < minTexts ? '必填内容' : '留空则不填';
      input.addEventListener('input', () => {
        state.texts[i] = input.value;
        syncReady();
      });
      wrap.append(label, input);
      rows.appendChild(wrap);
    }
    el.textRows.replaceChildren(rows);

    /* 高级参数 */
    const argsType = p.args_type;
    el.argsField.hidden = !argsType;
    if (argsType) {
      const props = (argsType.args_model && argsType.args_model.properties) || {};
      el.argsHint.textContent = Object.keys(props).join(' / ') || 'JSON';
      el.args.placeholder = JSON.stringify(defaultArgs(props), null, 2);
    }

    renderThumbs();
    syncReady();

    /* 参数回来之前收到的图片，现在补进正式槽位 */
    const pending = state.pending;
    state.pending = [];
    if (pending.length) addFiles(pending);
  }

  function defaultArgs(props) {
    const out = {};
    Object.entries(props).forEach(([name, schema]) => {
      if (schema && schema.default !== undefined) out[name] = schema.default;
      else if (schema && schema.type === 'array') out[name] = [];
      else if (schema && schema.type === 'string') out[name] = '';
      else if (schema && schema.type === 'integer') out[name] = 0;
    });
    return out;
  }

  function renderThumbs() {
    if (!imageCount()) {
      el.thumbs.replaceChildren();
      return;
    }
    const frag = document.createDocumentFragment();
    state.images.forEach((file, i) => {
      if (!file) return;
      const box = document.createElement('div');
      box.className = 'thumb';
      const img = document.createElement('img');
      img.alt = file.name;
      img.src = URL.createObjectURL(file);
      img.onload = () => URL.revokeObjectURL(img.src);
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'thumb-del';
      del.textContent = '×';
      del.title = '移除';
      del.addEventListener('click', () => {
        state.images[i] = null;
        updateDropTitle();
        renderThumbs();
        syncReady();
      });
      box.append(img, del);
      frag.appendChild(box);
    });
    el.thumbs.replaceChildren(frag);
  }

  function syncReady(quiet) {
    const p = state.params;
    if (!state.selected || !p || state.busy) {
      el.render.disabled = true;
      return;
    }
    const minImages = Math.min(p.min_images || 0, maxImagesOf(p));
    const minTexts = Math.min(p.min_texts || 0, maxTextsOf(p));
    const count = imageCount();
    const imagesOk = count >= minImages && count <= Math.max(maxImagesOf(p), minImages);
    const textsOk = Array.from({ length: minTexts }).every((_, i) => (state.texts[i] || '').trim());
    el.render.disabled = !(imagesOk && textsOk);
    if (!imagesOk) el.hint.textContent = `这个模板需要至少 ${minImages} 张图片`;
    else if (!textsOk) el.hint.textContent = `这个模板需要填写前 ${minTexts} 个文字`;
    else if (!quiet) el.hint.textContent = '准备就绪，点击「生成表情包」';
  }

  /* ---------------- 生成 ---------------- */
  function setStatus(text, kind) {
    el.status.textContent = text;
    el.status.className = 'status' + (kind ? ` ${kind}` : '');
  }

  function showResult(blob, key) {
    if (state.result) URL.revokeObjectURL(state.result.url);
    const url = URL.createObjectURL(blob);
    const type = blob.type || 'image/png';
    const ext = type.includes('gif')
      ? 'gif'
      : type.includes('webp')
        ? 'webp'
        : type.includes('mp4')
          ? 'mp4'
          : type.includes('jpeg')
            ? 'jpg'
            : 'png';
    state.result = { url, type, ext, size: blob.size, key };

    const isVideo = type.startsWith('video');
    el.tplPreview.hidden = true;
    el.stageTag.hidden = true;
    el.preview.hidden = isVideo;
    el.previewVideo.hidden = !isVideo;
    el.ph.hidden = true;
    if (isVideo) {
      el.previewVideo.src = url;
      el.previewVideo.play().catch(() => {});
    } else {
      el.preview.src = url;
    }
    el.download.disabled = false;
    el.stats.textContent = `输出 ${type.split('/')[1]} · ${(blob.size / 1024).toFixed(0)} KB`;
  }

  function showTemplatePreview(url) {
    if (state.result) return;
    el.tplPreview.src = url;
    el.tplPreview.hidden = false;
    el.stageTag.hidden = false;
    el.ph.hidden = true;
  }

  function clearResult() {
    if (state.result) URL.revokeObjectURL(state.result.url);
    state.result = null;
    el.preview.hidden = true;
    el.preview.removeAttribute('src');
    el.previewVideo.hidden = true;
    el.previewVideo.removeAttribute('src');
    el.download.disabled = true;
    el.stats.textContent = '';

    const cached = state.selected ? state.previews.get(state.selected) : null;
    if (cached) {
      showTemplatePreview(cached);
      return;
    }
    el.tplPreview.hidden = true;
    el.tplPreview.removeAttribute('src');
    el.stageTag.hidden = true;
    el.ph.hidden = false;
  }

  /* 文档 GET /memes/{key}/preview：模板示例图 */
  function loadTemplatePreview(key) {
    if (state.previews.has(key)) {
      showTemplatePreview(state.previews.get(key));
      return;
    }
    fetch(apiUrl(`/memes/${encodeURIComponent(key)}/preview`), { cache: 'no-store' })
      .then((res) => {
        if (!res.ok) throw new Error(`preview ${res.status}`);
        return res.blob();
      })
      .then((blob) => {
        if (key !== state.selected) return;
        const url = URL.createObjectURL(blob);
        state.previews.set(key, url);
        if (state.previews.size > 8) {
          const oldest = state.previews.keys().next().value;
          URL.revokeObjectURL(state.previews.get(oldest));
          state.previews.delete(oldest);
        }
        showTemplatePreview(url);
      })
      .catch(() => {});
  }

  /* 文档 POST /memes/render_list：把当前筛选的模板（默认全部）渲染成一张总览图 */
  const SHEET_TIMEOUT = 180000;

  function sheetLabel() {
    if (!state.keys.length) return '模板总览图';
    return `模板总览图（${state.keys.filter(matches).length}）`;
  }

  async function renderSheet() {
    if (state.busy || !state.keys.length) return;
    const list = state.keys.filter(matches);
    if (!list.length) {
      el.hint.textContent = '当前筛选没有匹配的模板';
      return;
    }
    state.busy = true;
    el.sheet.disabled = true;
    el.render.disabled = true;
    el.sheet.textContent = '渲染中…';

    const started = Date.now();
    const ticker = setInterval(() => {
      const sec = Math.round((Date.now() - started) / 1000);
      el.hint.textContent = `正在渲染 ${list.length} 个模板的总览图…已用 ${sec} 秒（模板越多越慢，请稍候）`;
    }, 1000);
    el.hint.textContent = `正在渲染 ${list.length} 个模板的总览图…`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), SHEET_TIMEOUT);
    let finalHint = '';
    try {
      const res = await fetch(apiUrl('/memes/render_list'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          meme_list: list.map((key) => ({ meme_key: key, disabled: false, labels: [] })),
          text_template: '{index}.{keywords}',
          add_category_icon: true,
        }),
      });
      const type = res.headers.get('content-type') || '';
      if (!res.ok || type.includes('json')) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      showResult(blob, `list-${list.length}`);
      el.preview.title = '点击查看原图';
      finalHint = `总览图已生成，共 ${list.length} 个模板 · ${(blob.size / 1024 / 1024).toFixed(1)} MB，点击预览可看原图`;
    } catch (err) {
      const msg = String(err && err.message ? err.message : err);
      finalHint = /abort/i.test(msg)
        ? `总览图渲染超时（${SHEET_TIMEOUT / 1000} 秒），可先筛选再生成`
        : `总览图生成失败：${msg.slice(0, 120)}`;
    } finally {
      clearInterval(ticker);
      clearTimeout(timer);
      state.busy = false;
      el.sheet.disabled = false;
      el.sheet.textContent = sheetLabel();
      syncReady(true);
      if (finalHint) el.hint.textContent = finalHint;
    }
  }

  async function generate() {
    if (!state.selected || state.busy) return;
    const key = state.selected;
    const p = state.params || {};
    /* 发送前先自查一遍图片数量，避免把无效请求发给后端 */
    const slots = maxImagesOf(p);
    const minImages = Math.min(p.min_images || 0, slots);
    const picked = imageCount();
    if (picked < minImages || picked > slots) {
      el.hint.textContent =
        minImages === slots
          ? `这个模板需要 ${slots} 张图片，当前已选 ${picked} 张`
          : `这个模板需要 ${minImages}~${slots} 张图片，当前已选 ${picked} 张`;
      return;
    }
    const fd = new FormData();
    state.images
      .slice(0, slots)
      .filter(Boolean)
      .forEach((file) => fd.append('images', file, file.name));
    const textCount = maxTextsOf(p);
    const minTexts = Math.min(p.min_texts || 0, textCount);
    const vals = Array.from({ length: textCount }, (_, i) => (state.texts[i] || '').trim());
    let sendCount = textCount;
    while (sendCount > minTexts && !vals[sendCount - 1]) sendCount--;
    for (let i = 0; i < sendCount; i++) fd.append('texts', vals[i]);
    const argsRaw = el.argsField.hidden ? '' : el.args.value.trim();
    if (argsRaw) {
      try {
        JSON.parse(argsRaw);
      } catch {
        el.hint.textContent = '高级参数不是合法 JSON';
        return;
      }
      fd.append('args', argsRaw);
    }

    state.busy = true;
    el.render.disabled = true;
    el.render.textContent = '生成中…';
    el.hint.textContent = '正在请求服务端渲染…';
    let doneMsg = '';
    try {
      const res = await fetch(apiUrl(`/memes/${encodeURIComponent(key)}/`), { method: 'POST', body: fd });
      const type = res.headers.get('content-type') || '';
      if (!res.ok || type.includes('json') || type.includes('text/plain')) {
        let detail = `HTTP ${res.status}`;
        try {
          const txt = await res.text();
          try {
            const data = JSON.parse(txt);
            detail = data.detail || data.message || detail;
            if (typeof detail !== 'string') detail = JSON.stringify(detail);
          } catch {
            detail = txt || detail;
          }
        } catch {
          /* 忽略 */
        }
        throw new Error(detail);
      }
      showResult(await res.blob(), key);
      doneMsg = picked
        ? `生成成功，已使用 ${picked} 张图片`
        : '生成成功（没有选择图片，输出的是原始动画）';
    } catch (err) {
      clearResult();
      const msg = String(err && err.message ? err.message : err);
      el.hint.textContent = /Failed to fetch|NetworkError|abort/i.test(msg)
        ? '请求失败：接口不可达，或浏览器跨域被拦截（请用 node server.js 启动本地代理）'
        : `生成失败：${msg.slice(0, 160)}`;
    } finally {
      state.busy = false;
      el.render.textContent = '生成表情包';
      syncReady(true);
      if (doneMsg) el.hint.textContent = doneMsg;
    }
  }

  /* ---------------- 选择模板 ---------------- */
  function selectTemplate(key) {
    if (state.selected === key) return;
    state.selected = key;
    state.params = null;
    state.texts = [];
    el.args.value = '';
    el.tplList.querySelectorAll('.tpl-item').forEach((node) => {
      const on = node.dataset.key === key;
      node.classList.toggle('active', on);
      node.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    const node = el.tplList.querySelector(`.tpl-item[data-key="${CSS.escape(key)}"]`);
    if (node) node.scrollIntoView({ block: 'nearest' });
    clearResult();
    loadTemplatePreview(key);
    el.hint.textContent = '正在读取模板参数…';
    el.render.disabled = true;
    loadInfo(key)
      .then((info) => onInfoLoaded(key, info))
      .catch(() => {
        el.hint.textContent = '模板参数读取失败，稍后再试';
      });
  }

  /* ---------------- 事件 ---------------- */
  el.search.addEventListener('input', () => {
    clearTimeout(filterTimer);
    filterTimer = setTimeout(renderList, 120);
  });

  el.tplList.addEventListener('click', (e) => {
    const btn = e.target.closest('.tpl-item');
    if (btn) selectTemplate(btn.dataset.key);
  });

  /* 可见项懒加载模板信息（关键词） */
  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) queueInfo(entry.target.dataset.key);
      });
    },
    { root: el.tplList, rootMargin: '120px' }
  );
  const observeList = new MutationObserver(() => {
    el.tplList.querySelectorAll('.tpl-item').forEach((node) => observer.observe(node));
  });
  observeList.observe(el.tplList, { childList: true });

  el.drop.addEventListener('click', (e) => {
    if (e.target === el.file) return;
    el.file.click();
  });
  el.drop.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      el.file.click();
    }
  });
  el.file.addEventListener('change', () => {
    addFiles(el.file.files);
    el.file.value = '';
  });
  ['dragenter', 'dragover'].forEach((evt) =>
    el.drop.addEventListener(evt, (e) => {
      e.preventDefault();
      el.drop.classList.add('dragover');
    })
  );
  ['dragleave', 'drop'].forEach((evt) =>
    el.drop.addEventListener(evt, (e) => {
      e.preventDefault();
      el.drop.classList.remove('dragover');
    })
  );
  el.drop.addEventListener('drop', (e) => addFiles(filesFromTransfer(e.dataTransfer)));

  /* 从网页/聊窗拖进来的往往只有 items 没有 files，这里统一取一遍 */
  function filesFromTransfer(dt) {
    if (!dt) return [];
    if (dt.files && dt.files.length) return Array.from(dt.files);
    const out = [];
    for (const item of Array.from(dt.items || [])) {
      if (item.kind !== 'file') continue;
      const file = item.getAsFile();
      if (file) out.push(file);
    }
    return out;
  }

  /* 支持直接 Ctrl+V 粘贴截图 */
  document.addEventListener('paste', (e) => {
    const data = e.clipboardData;
    if (!data || !state.selected) return;
    const files = [];
    for (const item of Array.from(data.items || [])) {
      if (item.kind !== 'file') continue;
      const file = item.getAsFile();
      if (file) files.push(file);
    }
    if (!files.length) return;
    e.preventDefault();
    addFiles(files);
  });

  const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|avif)$/i;

  /* 有的来源（文件管理器拖拽等）拿不到 MIME，退化成按扩展名判断 */
  function isImageFile(file) {
    if (!file) return false;
    if (file.type && file.type.startsWith('image/')) return true;
    return IMAGE_EXT_RE.test(file.name || '');
  }

  function addFiles(fileList) {
    const list = Array.from(fileList || []);
    if (!list.length) return;
    const images = list.filter(isImageFile);
    /* 模板参数还没回来时先暂存，等 buildForm 完成后再补进正式槽位 */
    if (!state.params) {
      state.pending = state.pending.concat(images);
      if (state.pending.length) {
        el.hint.textContent = `已收到 ${state.pending.length} 张图片，正在等待模板参数…`;
      }
      return;
    }
    const slots = maxImagesOf(state.params);
    if (!slots) {
      el.hint.textContent = '这个模板不需要图片';
      return;
    }
    if (!images.length) {
      el.hint.textContent = '拖入的不是图片，请选择 png / jpg / gif 等格式';
      return;
    }
    /* 先补空位再往后追加，保证缩略图顺序和图片位顺序一致 */
    while (state.images.length < slots) state.images.push(null);
    let added = 0;
    for (const file of images) {
      const hole = state.images.findIndex((v) => !v);
      if (hole < 0) break;
      state.images[hole] = file;
      added += 1;
    }
    updateDropTitle();
    renderThumbs();
    syncReady();
    el.hint.textContent = added
      ? `已添加 ${added} 张图片（共 ${imageCount()} / ${slots}）`
      : `这个模板最多 ${slots} 张图片，已满，请先移除一张`;
  }

  /* ---------------- QQ 头像 ---------------- */
  const QQ_RE = /^[1-9]\d{4,11}$/;
  /* 优先走同源 /api/qq-avatar（webui.py 已实现），失败再直连头像源 */
  const QQ_SOURCES = [
    (qq) => apiUrl(`/api/qq-avatar?qq=${qq}`),
    (qq) => `https://q1.qlogo.cn/g?b=qq&nk=${qq}&s=640`,
    (qq) => `https://qlogo2.store.qq.com/qzone/${qq}/${qq}/640`,
  ];

  function setQQTip(text, bad) {
    el.qqTip.textContent = text || '';
    el.qqTip.hidden = !text;
    el.qqTip.classList.toggle('bad', !!bad);
  }

  async function fetchQQAvatar(qq) {
    for (const build of QQ_SOURCES) {
      try {
        const res = await fetch(build(qq), { cache: 'no-store' });
        if (!res.ok) continue;
        const type = res.headers.get('content-type') || '';
        if (!type.startsWith('image/')) continue;
        const blob = await res.blob();
        if (blob.size < 256) continue;
        return blob;
      } catch {
        /* 换下一个头像源 */
      }
    }
    return null;
  }

  /* 把头像 blob 包成 File，和手动上传的图片一起提交 */
  function fileFromQQ(qq, blob) {
    const type = blob.type || 'image/jpeg';
    const ext = type.includes('png')
      ? 'png'
      : type.includes('webp')
        ? 'webp'
        : type.includes('gif')
          ? 'gif'
          : 'jpg';
    return new File([blob], `qq-${qq}.${ext}`, { type });
  }

  function setQQBusy(busy) {
    el.qqBtn.disabled = busy;
    el.qqBtn.textContent = busy ? '获取中…' : '取头像';
  }

  /* 取到头像后写进对应图片位，位置和模板占位一一对应 */
  async function fetchAvatarInto(index, qq) {
    const blob = await fetchQQAvatar(qq);
    if (!blob) return false;
    return setSlotImage(index, fileFromQQ(qq, blob));
  }

  function reportQQ(ok, failed) {
    const where = ok.map((i) => `第 ${i + 1} 张`).join('、');
    if (ok.length && !failed.length) setQQTip(`已填入 ${where} 的头像`);
    else if (ok.length) setQQTip(`已填入 ${where} 的头像；QQ ${failed.join('、')} 获取失败`, true);
    else setQQTip(`头像获取失败：QQ ${failed.join('、')}`, true);
  }

  /* 只取某一个图片位的头像：输入框回车时触发 */
  async function useOneAvatar(index) {
    const slots = maxImagesOf(state.params);
    if (!slots) {
      setQQTip('当前模板不需要图片，换个模板再用头像', true);
      return;
    }
    const input = qqEls[index];
    if (!input) return;
    const qq = input.value.trim();
    if (!qq) {
      setQQTip(`先填第 ${index + 1} 张要用的 QQ 号`, true);
      input.focus();
      return;
    }
    if (!QQ_RE.test(qq)) {
      setQQTip(`第 ${index + 1} 张的「${qq}」不是有效 QQ 号（5~12 位数字）`, true);
      input.focus();
      return;
    }
    setQQBusy(true);
    setQQTip(`正在获取第 ${index + 1} 张的头像（QQ ${qq}）…`);
    const done = await fetchAvatarInto(index, qq).catch(() => false);
    setQQBusy(false);
    if (!done) {
      setQQTip(`QQ ${qq} 的头像获取失败`, true);
      return;
    }
    updateDropTitle();
    renderThumbs();
    syncReady();
    setQQTip(`第 ${index + 1} 张已填入 QQ ${qq} 的头像`);
    const next = qqEls[index + 1];
    if (next && !next.value.trim()) next.focus();
  }

  /* 一次把所有已填的 QQ 号取成头像，按行填进对应图片位 */
  async function useQQAvatars() {
    /* 模板信息可能还没回来，先等一次再判断这个模板要几张图片 */
    if (!state.params && state.selected) {
      try {
        const info = await loadInfo(state.selected);
        state.params = info.params_type;
      } catch {
        setQQTip('模板信息还没加载好，稍后再试', true);
        return;
      }
    }
    const slots = maxImagesOf(state.params);
    if (!slots) {
      setQQTip('当前模板不需要图片，换个模板再用头像', true);
      return;
    }

    const list = [];
    for (let i = 0; i < slots; i++) {
      const input = qqEls[i];
      const qq = input ? input.value.trim() : '';
      if (!qq) continue;
      if (!QQ_RE.test(qq)) {
        setQQTip(`第 ${i + 1} 张的「${qq}」不是有效 QQ 号（5~12 位数字）`, true);
        input.focus();
        return;
      }
      list.push({ index: i, qq });
    }
    if (!list.length) {
      setQQTip('先在图片位里填 QQ 号，再点「取头像」', true);
      if (qqEls[0]) qqEls[0].focus();
      return;
    }

    setQQBusy(true);
    const ok = [];
    const failed = [];
    for (let i = 0; i < list.length; i++) {
      const { index, qq } = list[i];
      setQQTip(
        list.length > 1
          ? `正在获取第 ${i + 1}/${list.length} 个头像（QQ ${qq} → 第 ${index + 1} 张）…`
          : `正在获取 QQ ${qq} 的头像…`
      );
      const done = await fetchAvatarInto(index, qq).catch(() => false);
      if (done) {
        ok.push(index);
        updateDropTitle();
        renderThumbs();
      } else {
        failed.push(qq);
      }
    }
    setQQBusy(false);
    syncReady();
    reportQQ(ok, failed);
  }

  el.qqBtn.addEventListener('click', useQQAvatars);

  el.render.addEventListener('click', generate);
  el.sheet.addEventListener('click', renderSheet);
  el.preview.addEventListener('click', () => {
    if (state.result) window.open(state.result.url, '_blank', 'noopener');
  });
  el.download.addEventListener('click', () => {
    if (!state.result) return;
    const a = document.createElement('a');
    a.href = state.result.url;
    a.download = `meme-${state.result.key}-${Date.now()}.${state.result.ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  });

  el.reset.addEventListener('click', () => {
    state.images = [];
    state.qqs = [];
    state.texts = [];
    el.args.value = '';
    el.file.value = '';
    el.drop.classList.remove('loaded');
    el.dropTitle.textContent = '点击或拖入图片';
    el.thumbs.replaceChildren();
    clearResult();
    const cached = state.selected ? state.info.get(state.selected) : null;
    if (cached && cached.params_type) {
      state.params = cached.params_type;
      buildForm(cached);
      el.hint.textContent = '已重置，重新填写内容后再生成';
    } else {
      buildQQRows(maxImagesOf(state.params));
    }
  });

  /* ---------------- 连接与启动 ---------------- */
  function resetUi() {
    state.keys = [];
    state.selected = null;
    state.params = null;
    state.texts = [];
    state.images = [];
    state.qqs = [];
    qqEls = [];
    el.qqRows.replaceChildren();
    el.thumbs.replaceChildren();
    el.textRows.replaceChildren();
    el.textField.hidden = true;
    el.imageField.hidden = true;
    el.argsField.hidden = true;
    el.dropTitle.textContent = '点击或拖入图片';
    el.drop.classList.remove('loaded');
    el.render.disabled = true;
    el.sheet.disabled = true;
    el.tplList.replaceChildren();
    state.previews.forEach((url) => URL.revokeObjectURL(url));
    state.previews.clear();
    clearResult();
  }

  async function connect(hit) {
    resetUi();
    setStatus(`已连接 · ${hit.version.replace(/"/g, '')}`, 'ok');

    try {
      /* /api/memes/keys 由 meme_generator.webui 提供，会过滤掉缺资源的表情 */
      const res = await fetch(apiUrl('/api/memes/keys'), { cache: 'no-store' });
      const keys = readJson(await res.text());
      if (!Array.isArray(keys) || !keys.length) throw new Error('模板列表为空');
      state.keys = keys.sort((a, b) => a.localeCompare(b));
      renderList();
      el.sheet.disabled = false;
      el.hint.textContent = `共 ${keys.length} 个模板，先选一个开始`;
      const preferred = ['5000choyen', 'ayachi_holdsign', 'always_like', 'mihoyo_funina_holdsign'];
      const first = preferred.find((k) => state.keys.includes(k)) || state.keys[0];
      selectTemplate(first);
      state.keys.forEach(queueInfo);
    } catch (err) {
      setStatus('模板加载失败', 'bad');
      el.tplMeta.textContent = '加载失败';
      el.hint.textContent = `读取模板列表失败：${String(err.message || err).slice(0, 120)}`;
    }
  }

  async function boot() {
    restoreCache();
    setStatus('连接中…', 'wait');
    const hit = await resolveBase();
    if (!hit) {
      setStatus('接口不可达', 'bad');
      el.tplMeta.textContent = '加载失败';
      el.hint.textContent = '无法连接接口：请确认 meme_generator 服务已启动（python webui.py）';
      return;
    }
    connect(hit);
  }

  boot();
})();
